import io
import json
import asyncio
import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
import re
import numpy as np
import pymysql
from auth_api import router as auth_router, session_hash
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, Header, Query, Request, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool
import tensorflow as tf
from pydantic import BaseModel, Field
from database import (
    database_connection,
    DatabaseConfigurationError,
    check_database,
)
from admin_api import app as admin_api_app, require_admin
import area_check
from area_check import AreaCheckResult
from image_quality import QualityReport, assess_image_quality
from ingredient_catalog import all_ingredient_tags, ingredient_tag_payload, search_terms_for, tag_for
from user_api import optional_user, record_analysis, router as user_router, store_scan_image

logger = logging.getLogger(__name__)

# Show every photo quality score in the server console (uvicorn only prints
# WARNING and above from app loggers by default) so thresholds can be tuned.
for _logger_name in ("image_quality", "area_check"):
    _quality_logger = logging.getLogger(_logger_name)
    if not _quality_logger.handlers and not logging.getLogger().handlers:
        _quality_handler = logging.StreamHandler()
        _quality_handler.setFormatter(logging.Formatter("%(levelname)s:     %(message)s"))
        _quality_logger.addHandler(_quality_handler)
        _quality_logger.setLevel(logging.INFO)
        _quality_logger.propagate = False


class ProductReviewCreate(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    review_text: str = Field(default="", max_length=2000)


def require_product_review_user(authorization: str) -> dict:
    token_hash = session_hash(authorization)
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT u.user_id, u.full_name FROM user_sessions s "
                "JOIN users u ON u.user_id = s.user_id "
                "WHERE s.token_hash = %s AND s.revoked_at IS NULL "
                "AND s.expires_at > UTC_TIMESTAMP() AND u.account_status = 'active' "
                "AND u.role = 'user' LIMIT 1",
                (token_hash,),
            )
            user = cursor.fetchone()
    if not user:
        raise HTTPException(status_code=401, detail="Please sign in again to use product reviews.")
    return user


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Probe with a short-lived read-only connection; don't prevent the API from
    # starting if TiDB is temporarily unavailable or local credentials are absent.
    try:
        await asyncio.to_thread(check_database)
        logger.info("TiDB connection verified with TLS.")
    except Exception:
        logger.warning(
            "TiDB is unavailable at startup. Check .env, the CA file, and TiDB network access."
        )
    # Load the photo area check in the background so startup is not delayed;
    # the first scan waits for it if it is still loading.
    area_check_warmup = asyncio.create_task(asyncio.to_thread(area_check.load_model))
    yield
    area_check_warmup.cancel()


app = FastAPI(title="Skinwise AI API", version="1.0", lifespan=lifespan)


@app.middleware("http")
async def revalidate_frontend_assets(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith("/frontend/"):
        # Static UI files change often during development; always revalidate so
        # browsers cannot mix an old stylesheet with new markup.
        response.headers["Cache-Control"] = "no-cache"
    return response


# Enable CORS for frontend integration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(auth_router)
app.include_router(user_router)

# Define class names (Update these if your HAM10000 classes differ)
CLASS_NAMES = ['akiec', 'bcc', 'bkl', 'df', 'mel', 'nv', 'vasc']
COSMETIC_CLASS_NAMES = [
    "Redness",
    "dark spots",
    "inflammatory acne",
    "non inflammatory acne black heads",
    "non inflammatory acne white heads",
    "pigmentation",
    "pores",
    "wrinkles",
]
HAIR_CLASS_NAMES: list[str] = []
NAIL_CLASS_NAMES: list[str] = []

# Load the trained Keras model
MODEL_PATH = Path(__file__).resolve().parent / "skin_disease_model.keras"
PROJECT_DIR = Path(__file__).resolve().parent
model = None
cosmetic_model = None
hair_model = None
nail_model = None

try:
    if MODEL_PATH.is_file():
        # Load model without compiling optimizer to avoid version mismatches
        model = tf.keras.models.load_model(MODEL_PATH, compile=False)
        print(f"Successfully loaded model from {MODEL_PATH}")
    else:
        print(f"Warning: Model file not found at {MODEL_PATH}")
except Exception as e:
    print(f"Error loading model: {e}")

COSMETIC_MODEL_PATH = Path(__file__).resolve().parent / "skin_cosmetic_model.keras"
COSMETIC_THRESHOLD_PATH = Path(__file__).resolve().parent / "skin_cosmetic_threshold.json"
COSMETIC_UNKNOWN_THRESHOLD = None
DISEASE_THRESHOLD_PATH = Path(__file__).resolve().parent / "skin_disease_threshold.json"
DISEASE_UNKNOWN_THRESHOLD = None
try:
    if COSMETIC_MODEL_PATH.is_file():
        cosmetic_model = tf.keras.models.load_model(COSMETIC_MODEL_PATH, compile=False)
        labels_path = Path(__file__).resolve().parent / "skin_cosmetic_labels.json"
        if labels_path.is_file():
            COSMETIC_CLASS_NAMES = json.loads(labels_path.read_text(encoding="utf-8"))
        if COSMETIC_THRESHOLD_PATH.is_file():
            threshold_data = json.loads(COSMETIC_THRESHOLD_PATH.read_text(encoding="utf-8"))
            COSMETIC_UNKNOWN_THRESHOLD = float(threshold_data["threshold"])
            if not 0.0 <= COSMETIC_UNKNOWN_THRESHOLD <= 1.00001:
                raise ValueError("Cosmetic unknown threshold must be between 0 and 1.00001.")
        print(f"Successfully loaded cosmetic model from {COSMETIC_MODEL_PATH}")
    else:
        print(f"Cosmetic model not found at {COSMETIC_MODEL_PATH}")
except Exception as e:
    print(f"Error loading cosmetic model: {e}")

# No disease threshold is bundled currently. Keep that model's result uncertain
# until it has a threshold calibrated from separate in-distribution and OOD data.
if DISEASE_THRESHOLD_PATH.is_file():
    try:
        disease_threshold_data = json.loads(DISEASE_THRESHOLD_PATH.read_text(encoding="utf-8"))
        DISEASE_UNKNOWN_THRESHOLD = float(disease_threshold_data["threshold"])
        if not 0.0 <= DISEASE_UNKNOWN_THRESHOLD <= 1.0:
            raise ValueError("Disease threshold is out of range.")
    except Exception:
        DISEASE_UNKNOWN_THRESHOLD = None
        logger.warning("Disease threshold is invalid; disease predictions will remain uncertain.")

HAIR_MODEL_PATH = PROJECT_DIR / "skin_hair_disease_model.keras"
try:
    if HAIR_MODEL_PATH.is_file():
        hair_labels_path = PROJECT_DIR / "skin_hair_labels.json"
        if not hair_labels_path.is_file():
            raise FileNotFoundError(f"Hair model labels not found at {hair_labels_path}")
        hair_class_names = json.loads(hair_labels_path.read_text(encoding="utf-8"))
        if not isinstance(hair_class_names, list) or not all(
            isinstance(name, str) for name in hair_class_names
        ):
            raise ValueError(f"Invalid hair model labels in {hair_labels_path}")
        loaded_hair_model = tf.keras.models.load_model(HAIR_MODEL_PATH, compile=False)
        if loaded_hair_model.output_shape[-1] != len(hair_class_names):
            raise ValueError("Hair model output count does not match its label list.")
        hair_model = loaded_hair_model
        HAIR_CLASS_NAMES = hair_class_names
        print(f"Successfully loaded hair and scalp model from {HAIR_MODEL_PATH}")
    else:
        print(f"Hair and scalp model not found at {HAIR_MODEL_PATH}")
except Exception as e:
    print(f"Error loading hair and scalp model: {e}")

NAIL_MODEL_PATH = PROJECT_DIR / "nail_disease_model.keras"
NAIL_LABELS_PATH = PROJECT_DIR / "nail_disease_labels.json"
try:
    if NAIL_MODEL_PATH.is_file() and NAIL_LABELS_PATH.is_file():
        nail_labels = json.loads(NAIL_LABELS_PATH.read_text(encoding="utf-8"))
        loaded_nail_model = tf.keras.models.load_model(NAIL_MODEL_PATH, compile=False)
        if not isinstance(nail_labels, list) or not nail_labels or not all(
            isinstance(name, str) for name in nail_labels
        ):
            raise ValueError("Nail model labels are invalid.")
        if loaded_nail_model.output_shape[-1] != len(nail_labels):
            raise ValueError("Nail model output count does not match its labels.")
        nail_model, NAIL_CLASS_NAMES = loaded_nail_model, nail_labels
except Exception:
    logger.exception("Nail model could not be loaded.")


@app.get("/")
def read_root():
    return {
        "message": "Skinwise AI Backend is running!",
        "model_loaded": model is not None,
        "cosmetic_model_loaded": cosmetic_model is not None,
        "hair_model_loaded": hair_model is not None,
        "nail_model_loaded": nail_model is not None,
        "area_check_loaded": area_check._model is not None,
    }


@app.get("/api/admin/ai-model-status")
def admin_ai_model_status(_admin: dict = Depends(require_admin)):
    models = [
        ("condition", "Skin condition", model, MODEL_PATH),
        ("skincare", "Skin appearance", cosmetic_model, COSMETIC_MODEL_PATH),
        ("hair", "Hair and scalp", hair_model, HAIR_MODEL_PATH),
        ("nail", "Nail condition", nail_model, NAIL_MODEL_PATH),
    ]
    try:
        statuses = []
        for key, name, loaded_model, model_path in models:
            try:
                file_updated_at = datetime.fromtimestamp(
                    model_path.stat().st_mtime, timezone.utc
                ).isoformat()
            except FileNotFoundError:
                file_updated_at = None
            statuses.append({
                "key": key,
                "name": name,
                "status": "active" if loaded_model is not None else "unavailable",
                "version": None,
                "file_updated_at": file_updated_at,
            })
        return {"models": statuses}
    except OSError:
        logger.exception("Admin AI model metadata could not be read.")
        raise HTTPException(
            status_code=503,
            detail="AI model availability is temporarily unavailable.",
        ) from None


@app.get("/api/doctors")
def list_doctors():
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute("""
                SELECT display_name, specialties, clinic_name, city, township,
                       address, phone, clinic_email, clinic_website, source_url
                FROM doctors
                WHERE source_url IS NOT NULL
                ORDER BY city, township, display_name
            """)
            return cursor.fetchall()
    except Exception:
        raise HTTPException(status_code=503, detail="Directory unavailable.") from None


@app.get("/api/health/database")
def database_health():
    try:
        return check_database()
    except Exception:
        # Do not expose connection strings, credentials, or driver errors.
        raise HTTPException(status_code=503, detail="Database unavailable.") from None


def _predict_skin_label(active_model, class_names: list[str], input_tensor: np.ndarray, threshold):
    if active_model is None:
        raise HTTPException(status_code=503, detail="A required skin model is not loaded.")
    if len(class_names) != int(active_model.output_shape[-1]):
        raise HTTPException(status_code=503, detail="A skin model's labels do not match its output.")
    predictions = np.asarray(active_model.predict(input_tensor, verbose=0))
    if predictions.ndim != 2 or predictions.shape != (1, len(class_names)):
        raise HTTPException(status_code=503, detail="A skin model returned invalid output.")
    scores = predictions[0].astype(float)
    if not np.isfinite(scores).all() or (scores < 0).any() or (scores > 1).any():
        raise HTTPException(status_code=503, detail="A skin model returned invalid confidence scores.")
    best_index = int(np.argmax(scores))
    confidence = float(scores[best_index])
    is_known = threshold is not None and confidence >= threshold
    return {
        "label": class_names[best_index] if is_known else "Unknown / uncertain",
        "candidate_label": class_names[best_index],
        "confidence": confidence,
        "is_known": bool(is_known),
        "threshold": threshold,
        "uncertainty_reason": None if is_known else (
            "below_threshold" if threshold is not None else "no_calibrated_threshold"
        ),
    }


class PhotoQualityRejected(HTTPException):
    """422 for a photo that fails the quality gate; carries the measured scores."""

    def __init__(self, report: QualityReport):
        super().__init__(status_code=422, detail=report.message)
        self.report = report


@app.exception_handler(PhotoQualityRejected)
async def photo_quality_rejected_handler(_request: Request, exc: PhotoQualityRejected):
    # "detail" stays a plain string so existing clients keep showing the message.
    return JSONResponse(
        status_code=422,
        content={"detail": exc.detail, "error": "photo_quality", **exc.report.as_dict()},
    )


def _check_photo_quality(image: Image.Image) -> None:
    """Reject tiny, blurry, too-dark, or too-bright photos before model inference.

    Runs before any model prediction and before anything is written to
    skin_analyses or skin_images.
    """
    report = assess_image_quality(image)
    if not report.passed:
        raise PhotoQualityRejected(report)


class PhotoAreaMismatch(HTTPException):
    """422 for a photo that shows a different body area than the chosen scan."""

    def __init__(self, result: AreaCheckResult):
        super().__init__(status_code=422, detail=result.message)
        self.result = result


@app.exception_handler(PhotoAreaMismatch)
async def photo_area_mismatch_handler(_request: Request, exc: PhotoAreaMismatch):
    payload = exc.result.as_dict()
    if payload["suggested_mode"] == "nail" and nail_model is None:
        payload["suggested_mode"] = None
    return JSONResponse(
        status_code=422,
        content={"detail": exc.detail, "error": "area_mismatch", **payload},
    )


async def _check_photo_area(image: Image.Image, mode: str) -> None:
    """Reject a photo of a different body area than the chosen scan.

    Runs after the quality gate and before any scan model or database write.
    Skipped when the CLIP model is unavailable.
    """
    result = await run_in_threadpool(area_check.check_area, image, mode)
    if result is not None and result.is_mismatch:
        raise PhotoAreaMismatch(result)


_INGREDIENT_GUIDANCE = {
    "inflammatory acne": [
        ("Benzoyl peroxide", "Can help reduce acne-causing bacteria and inflammatory breakouts; start with a low strength because it can irritate and bleach fabrics."),
        ("Adapalene", "A topical retinoid commonly used to help unclog pores; introduce gradually. Avoid during pregnancy or when trying to conceive, and ask a clinician before starting."),
        ("Niacinamide", "Can support the skin barrier and help with visible redness or oiliness; patch test if sensitive."),
    ],
    "non inflammatory acne black heads": [
        ("Salicylic acid", "An oil-soluble exfoliant that can help clear clogged pores; begin infrequently and stop if irritation persists."),
        ("Adapalene", "Can help normalize pore shedding; introduce gradually. Avoid during pregnancy or when trying to conceive, and ask a clinician before starting."),
    ],
    "non inflammatory acne white heads": [
        ("Salicylic acid", "Can help loosen material in clogged pores; start slowly to limit dryness."),
        ("Adapalene", "Can help prevent clogged pores over time; introduce gradually. Avoid during pregnancy or when trying to conceive, and ask a clinician before starting."),
    ],
    "dark spots": [
        ("Broad-spectrum sunscreen SPF 30+", "Daily UV protection helps prevent dark spots from becoming more noticeable."),
        ("Azelaic acid", "May help improve the appearance of uneven tone and post-blemish marks; introduce gradually."),
        ("Niacinamide", "May support a more even-looking tone and the skin barrier; patch test first."),
    ],
    "pigmentation": [
        ("Broad-spectrum sunscreen SPF 30+", "Daily UV protection is a key step for preventing uneven tone from becoming more noticeable."),
        ("Azelaic acid", "May help improve the appearance of uneven tone; persistent or changing pigmentation should be assessed by a clinician."),
        ("Niacinamide", "May support a more even-looking tone and the skin barrier; patch test first."),
    ],
    "redness": [
        ("Ceramides", "Help support the skin barrier, which may be useful when skin looks easily irritated."),
        ("Colloidal oatmeal", "Can soothe dry, irritated-feeling skin; stop use if irritation occurs."),
    ],
    "pores": [
        ("Salicylic acid", "May help clear pore buildup and improve the look of congestion; introduce slowly to limit dryness."),
        ("Niacinamide", "May help reduce the appearance of excess oil and visible pores while supporting the skin barrier."),
    ],
    "wrinkles": [
        ("Broad-spectrum sunscreen SPF 30+", "Daily UV protection helps prevent further sun-related visible skin changes."),
        ("Retinol", "May improve the appearance of fine lines over time; introduce gradually. Avoid during pregnancy or when trying to conceive, and ask a clinician before starting."),
    ],
}


def _ingredient_recommendations(label: str) -> list[dict]:
    """Ingredient guidance for a cosmetic label.

    Each item keeps the original "ingredient" and "why" fields and adds the
    canonical "tag" and "search_terms" the Product Guide uses to find matching
    products (see ingredient_catalog.py).
    """
    recommendations = []
    for name, reason in _INGREDIENT_GUIDANCE.get(label.strip().casefold(), []):
        tag = tag_for(name)
        item = {"ingredient": name, "why": reason}
        if tag is not None:
            payload = ingredient_tag_payload(tag)
            item["tag"] = payload["tag"]
            item["search_terms"] = payload["search_terms"]
        recommendations.append(item)
    return recommendations


def _skincare_tips(label: str) -> list[str]:
    label = label.casefold()
    if "black head" in label:
        return [
            "Avoid squeezing or scraping the area.",
            "Choose non-comedogenic products and introduce new products gradually.",
            "Stop using a product if it causes persistent irritation.",
        ]
    if "pigment" in label or "dark spot" in label:
        return [
            "Use broad-spectrum SPF 30+ sunscreen daily.",
            "Avoid harsh or unverified bleaching products.",
            "Ask a clinician about new, changing, or persistent patches.",
        ]
    if "acne" in label or "redness" in label:
        return [
            "Use a gentle, fragrance-free cleanser and moisturizer.",
            "Avoid squeezing spots and stop products that cause persistent irritation.",
            "Seek professional advice for painful, worsening, or persistent symptoms.",
        ]
    return [
        "Use a gentle, fragrance-free cleanser and moisturizer.",
        "Use broad-spectrum SPF 30+ sunscreen on exposed skin each day.",
        "Avoid harsh scrubs and introduce new products one at a time.",
    ]


async def _save_user_analysis(
    authorization: str,
    background_tasks: BackgroundTasks,
    mode: str,
    result: dict,
    image_bytes: bytes,
    content_type: str,
    ingredients: list[dict] | None = None,
):
    """Store a signed-in user's analysis; returns analysis_id or None.

    Storage problems never block the user's result: the dashboard is told the
    scan was not saved instead.
    """
    user = await run_in_threadpool(optional_user, authorization)
    if not user:
        return None
    try:
        analysis_id = await run_in_threadpool(
            record_analysis, user["user_id"], mode, result, ingredients
        )
    except Exception:
        logger.exception("Analysis could not be stored for user %s.", user["user_id"])
        return None
    background_tasks.add_task(store_scan_image, analysis_id, image_bytes, content_type or "")
    return analysis_id


@app.post("/api/analyze-skin")
async def analyze_skin(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    mode: str = Form("skincare"),
    context_change: str = Form(""),
    context_duration: str = Form(""),
    authorization: str = Header(default=""),
):
    """Run both skin models and return informational, non-diagnostic results."""
    if mode not in {"skincare", "condition"}:
        raise HTTPException(status_code=422, detail="Mode must be 'skincare' or 'condition'.")
    if model is None or cosmetic_model is None:
        raise HTTPException(status_code=503, detail="Both skin analysis models must be loaded.")
    try:
        image_bytes = await file.read(10 * 1024 * 1024 + 1)
        if not image_bytes:
            raise HTTPException(status_code=422, detail="Choose an image to analyze.")
        if len(image_bytes) > 10 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Image must be 10 MB or smaller.")
        with Image.open(io.BytesIO(image_bytes)) as source:
            if source.width * source.height > 20_000_000:
                raise HTTPException(status_code=413, detail="Image dimensions are too large.")
            image = ImageOps.exif_transpose(source).convert("RGB")
        _check_photo_quality(image)
        await _check_photo_area(image, mode)
        image = image.resize((128, 128), Image.Resampling.BILINEAR)
        input_tensor = np.expand_dims(np.asarray(image, dtype=np.float32) / 255.0, axis=0)
        disease_result, cosmetic_result = await run_in_threadpool(
            lambda: (
                _predict_skin_label(model, CLASS_NAMES, input_tensor, DISEASE_UNKNOWN_THRESHOLD),
                _predict_skin_label(cosmetic_model, COSMETIC_CLASS_NAMES, input_tensor, COSMETIC_UNKNOWN_THRESHOLD),
            )
        )
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(status_code=422, detail="The uploaded file is not a supported image.") from None
    except Exception:
        logger.exception("Skin image analysis failed.")
        raise HTTPException(status_code=503, detail="Skin analysis could not be completed.") from None

    # This conservative signal floor catches some unrelated/low-signal uploads;
    # it is not an OOD calibration and cannot identify every irrelevant image.
    if mode == "condition" and disease_result["confidence"] < 0.30:
        raise HTTPException(status_code=422, detail="We could not clearly recognize a skin mark in this photo. Please re-upload a sharp, well-lit, relevant photo focused on the area.")
    if mode == "skincare" and not cosmetic_result["is_known"]:
        raise HTTPException(status_code=422, detail="We could not clearly recognize a facial skin concern in this photo. Please re-upload a sharp, well-lit, relevant photo of the area.")
    context_change = context_change if context_change in {"", "stable", "changing", "worsening"} else ""
    context_duration = context_duration if context_duration in {
        "", "under_2_weeks", "2_weeks_to_3_months", "over_3_months"
    } else ""
    context_review = context_change in {"changing", "worsening"}
    clinician_review = disease_result["candidate_label"] in {"mel", "bcc", "akiec"} or context_review
    can_recommend = mode == "skincare" and cosmetic_result["is_known"] and not clinician_review
    tips = _skincare_tips(cosmetic_result["candidate_label"]) if can_recommend else []
    ingredient_recommendations = (
        _ingredient_recommendations(cosmetic_result["candidate_label"])
        if can_recommend else []
    )
    # Store only the result for the mode the user selected (the one shown on screen).
    selected_result = cosmetic_result if mode == "skincare" else disease_result
    analysis_id = await _save_user_analysis(
        authorization, background_tasks, mode,
        {"label": selected_result["candidate_label"], "confidence": selected_result["confidence"],
         "is_known": selected_result["is_known"]},
        image_bytes, file.content_type, ingredient_recommendations,
    )
    return {
        "success": True,
        "analysis_id": analysis_id,
        "mode": mode,
        "context": {"change": context_change, "duration": context_duration},
        "disease": disease_result,
        "cosmetic": cosmetic_result,
        "skincare_tips": tips,
        "ingredient_recommendations": ingredient_recommendations,
        "recommendation_disclaimer": "Ingredient information is general and non-medical, not a diagnosis or treatment plan. Check labels, patch test new products, and consult a qualified clinician for persistent, changing, painful, or concerning symptoms.",
        "safety": {
            "professional_review_recommended": clinician_review,
            "message": (
                "A lesion-model candidate warrants professional review. This uncalibrated model signal is not a cancer probability or diagnosis; ingredient suggestions are withheld."
                if disease_result["candidate_label"] in {"mel", "bcc", "akiec"} else
                "You reported that this area is new, changing, or worsening. Consider professional assessment; image predictions are not diagnoses and ingredient suggestions are withheld."
                if context_review else
                "These image-model outputs are informational only, are not diagnoses, and do not rule out a medical condition. Contact a qualified clinician for a changing or concerning area."
            ),
        },
        "disclaimer": "AI image predictions are not medical diagnoses or a substitute for professional care.",
    }

@app.post("/api/predict")
async def predict_skin(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    mode: str = Form("condition"),
    context_change: str = Form(""),
    context_duration: str = Form(""),
    authorization: str = Header(default=""),
):
    if mode not in {"condition", "skincare", "hair", "nail"}:
        raise HTTPException(
            status_code=422,
            detail="Mode must be 'condition', 'skincare', 'hair', or 'nail'.",
        )
    if mode == "skincare":
        active_model, active_class_names = cosmetic_model, COSMETIC_CLASS_NAMES
    elif mode == "hair":
        active_model, active_class_names = hair_model, HAIR_CLASS_NAMES
    elif mode == "nail":
        if nail_model is None:
            raise HTTPException(status_code=503, detail="Nail analysis is not available yet because a trained nail model is not installed. Please choose a skin or scalp analysis.")
        active_model, active_class_names = nail_model, NAIL_CLASS_NAMES
    else:
        active_model, active_class_names = model, CLASS_NAMES
    if active_model is None:
        raise HTTPException(status_code=503, detail=f"The {mode} model is not loaded on the server.")
    if mode == "skincare" and COSMETIC_UNKNOWN_THRESHOLD is None:
        raise HTTPException(
            status_code=503,
            detail="The cosmetic model has no calibrated Unknown/Uncertain threshold. Prepare OOD calibration and test images, then retrain it.",
        )
    
    try:
        # Read image file bytes
        image_bytes = await file.read(10 * 1024 * 1024 + 1)
        if not image_bytes:
            raise HTTPException(status_code=422, detail="Choose a photo to analyze.")
        if len(image_bytes) > 10 * 1024 * 1024:
            raise HTTPException(status_code=413, detail="Image must be 10 MB or smaller.")
        with Image.open(io.BytesIO(image_bytes)) as source:
            if source.width * source.height > 20_000_000:
                raise HTTPException(status_code=413, detail="Image dimensions are too large.")
            image = ImageOps.exif_transpose(source).convert("RGB")
        _check_photo_quality(image)
        await _check_photo_area(image, mode)

        # Resize to match training configuration (128x128)
        image = image.resize((128, 128))
        image_array = np.array(image, dtype=np.float32)
        
        # Both saved Keras models include their [0, 1] to [-1, 1] rescaling layer.
        image_array = image_array / 255.0
        
        # Add batch dimension: shape (1, 128, 128, 3)
        input_tensor = np.expand_dims(image_array, axis=0)
        
        # Run inference
        predictions = active_model.predict(input_tensor)
        if predictions.ndim != 2 or predictions.shape != (1, len(active_class_names)):
            raise HTTPException(status_code=503, detail="The selected image model returned invalid output.")
        predicted_index = int(np.argmax(predictions[0]))
        confidence = float(np.max(predictions[0]))
        candidate_class = active_class_names[predicted_index] if predicted_index < len(active_class_names) else "unknown"
        minimum_signal = 0.35 if mode in {"hair", "nail"} else None
        is_known = (
            confidence >= COSMETIC_UNKNOWN_THRESHOLD
            if mode == "skincare" and COSMETIC_UNKNOWN_THRESHOLD is not None
            else confidence >= minimum_signal if minimum_signal is not None
            else None
        )
        predicted_class = candidate_class if is_known is not False else "unknown"
        analysis_id = await _save_user_analysis(
            authorization, background_tasks, mode,
            {"label": candidate_class, "confidence": confidence, "is_known": is_known},
            image_bytes, file.content_type,
        )

        return {
            "success": True,
            "analysis_id": analysis_id,
            "mode": mode,
            "context_change": context_change if context_change in {"", "stable", "changing", "worsening"} else "",
            "context_duration": context_duration if context_duration in {
                "", "under_2_weeks", "2_weeks_to_3_months", "over_3_months"
            } else "",
            "predicted_class": predicted_class,
            "candidate_class": candidate_class,
            "is_known": is_known,
            "uncertainty_reason": "below_heuristic_threshold" if is_known is False else None,
            "confidence": confidence,
            "unknown_threshold": COSMETIC_UNKNOWN_THRESHOLD if mode == "skincare" else minimum_signal,
            "all_probabilities": {active_class_names[i]: float(predictions[0][i]) for i in range(len(active_class_names))}
        }
    except HTTPException:
        raise
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(status_code=422, detail="The uploaded file is not a supported image. Please choose a clear JPG, PNG, or WEBP photo.") from None
    except Exception:
        logger.exception("Image prediction failed.")
        raise HTTPException(status_code=503, detail="Image analysis could not be completed.") from None

@app.get("/api/ingredient-tags")
def get_ingredient_tags():
    """Canonical ingredient tags and the search terms the Product Guide matches."""
    return {"ingredients": all_ingredient_tags()}


@app.get("/api/product-categories")
def get_product_categories():
    """Return the shared catalog categories used by the Admin dashboard."""
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT c.category_id, c.category_name, COUNT(p.product_id) AS product_count "
                    "FROM product_categories c "
                    "LEFT JOIN products p ON p.category_id = c.category_id "
                    "AND p.is_active = 1 "
                    "GROUP BY c.category_id, c.category_name "
                    "ORDER BY c.category_name, c.category_id"
                )
                categories = cursor.fetchall()
        return {"categories": categories}
    except Exception:
        logger.exception("Product guide categories could not be loaded.")
        raise HTTPException(status_code=503, detail="Product categories are temporarily unavailable.") from None


@app.get("/api/products")
def get_category_products(
    category_id: int | None = Query(default=None, ge=1),
    ingredient: str | None = Query(default=None, min_length=1, max_length=100),
):
    """Return active products in a category or matching an ingredient search."""
    if category_id is None and ingredient is None:
        raise HTTPException(status_code=422, detail="Choose a category or search for an ingredient.")

    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                conditions = ["p.is_active = 1"]
                parameters = []
                if category_id is not None:
                    conditions.append("c.category_id = %s")
                    parameters.append(category_id)
                if ingredient is not None:
                    # A canonical tag, display name or alias expands to every
                    # name products use for that ingredient.
                    terms = search_terms_for(ingredient) or [ingredient.strip()]
                    term_conditions = []
                    for term in terms:
                        ingredient_pattern = f"%{term}%"
                        term_conditions.append(
                            "LOWER(COALESCE(p.full_ingredients, '')) LIKE LOWER(%s) "
                            "OR LOWER(COALESCE(CAST(p.key_ingredients AS CHAR), '')) LIKE LOWER(%s)"
                        )
                        parameters.extend((ingredient_pattern, ingredient_pattern))
                    conditions.append("(" + " OR ".join(term_conditions) + ")")
                cursor.execute(
                    "SELECT p.product_id, p.product_name, p.brand, c.category_name AS category, "
                    "p.description, COALESCE(NULLIF(p.full_ingredients, ''), "
                    "CAST(p.key_ingredients AS CHAR)) AS ingredients, "
                    "CAST(p.key_ingredients AS CHAR) AS key_ingredients, p.image_path "
                    "FROM product_categories c JOIN products p ON p.category_id = c.category_id "
                    f"WHERE {' AND '.join(conditions)} "
                    "ORDER BY p.product_name, p.product_id",
                    tuple(parameters),
                )
                products = cursor.fetchall()
        return {"products": products}
    except Exception:
        logger.exception("Product guide items could not be loaded.")
        raise HTTPException(status_code=503, detail="Products for this category are temporarily unavailable.") from None


@app.get("/api/products/{product_id}/reviews")
def get_product_reviews(product_id: int, authorization: str = Header(default="")):
    """Return approved reviews and the signed-in user's own pending review."""
    user = require_product_review_user(authorization)
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT product_id FROM products WHERE product_id = %s AND is_active = 1",
                    (product_id,),
                )
                if not cursor.fetchone():
                    raise HTTPException(status_code=404, detail="Product not found.")
                cursor.execute(
                    "SELECT AVG(rating) AS average_rating, COUNT(*) AS review_count "
                    "FROM product_reviews WHERE product_id = %s AND status = 'approved'",
                    (product_id,),
                )
                summary = cursor.fetchone()
                cursor.execute(
                    "SELECT r.review_id, r.rating, r.review_text, r.status, r.created_at, "
                    "r.user_id, u.full_name AS reviewer_name, "
                    "EXISTS(SELECT 1 FROM review_reports rr WHERE rr.review_id = r.review_id "
                    "AND rr.reporter_id = %s AND rr.status = 'pending') AS reported_by_me "
                    "FROM product_reviews r JOIN users u ON u.user_id = r.user_id "
                    "WHERE r.product_id = %s AND (r.status = 'approved' "
                    "OR (r.user_id = %s AND r.status = 'pending')) "
                    "ORDER BY r.created_at DESC, r.review_id DESC LIMIT 100",
                    (user["user_id"], product_id, user["user_id"]),
                )
                reviews = cursor.fetchall()
        for review in reviews:
            review["rating"] = int(review["rating"])
            review["reported_by_me"] = bool(review.get("reported_by_me"))
            review["is_own"] = review["user_id"] == user["user_id"]
            review.pop("user_id", None)
            if review["created_at"] is not None:
                review["created_at"] = review["created_at"].isoformat()
        return {
            "average_rating": float(summary["average_rating"]) if summary["average_rating"] is not None else 0,
            "review_count": int(summary["review_count"]),
            "reviews": reviews,
        }
    except HTTPException:
        raise
    except Exception:
        logger.exception("Product guide reviews could not be loaded.")
        raise HTTPException(status_code=503, detail="Product reviews are temporarily unavailable.") from None


@app.post("/api/products/{product_id}/reviews", status_code=201)
def create_product_review(
    review: ProductReviewCreate,
    product_id: int,
    authorization: str = Header(default=""),
):
    """Save a signed-in user's product review."""
    user = require_product_review_user(authorization)
    review_text = review.review_text.strip()
    if len(review_text) > 2000:
        raise HTTPException(status_code=422, detail="Review comments must be 2,000 characters or fewer.")
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT product_id FROM products WHERE product_id = %s AND is_active = 1",
                    (product_id,),
                )
                if not cursor.fetchone():
                    raise HTTPException(status_code=404, detail="Product not found.")
                cursor.execute(
                    "INSERT INTO product_reviews (product_id, user_id, rating, review_text, status) "
                    "VALUES (%s, %s, %s, %s, 'approved')",
                    (product_id, user["user_id"], review.rating, review_text),
                )
                review_id = cursor.lastrowid
            connection.commit()
        return {"review_id": review_id, "status": "approved"}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Product guide review could not be submitted.")
        raise HTTPException(status_code=503, detail="Your review could not be submitted. Please try again.") from None


# Optional: Serve frontend static files directly if needed
frontend_path = Path(__file__).resolve().parent / "frontend"
favicon_path = frontend_path / "assets" / "Cute_SkinWise_Skincare_Mascot_Tube-1.svg"


@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    """Serve the project favicon for browsers that request /favicon.ico implicitly."""
    if not favicon_path.is_file():
        raise HTTPException(status_code=404, detail="Favicon asset not found")
    return FileResponse(favicon_path, media_type="image/svg+xml")


if frontend_path.is_dir():
    app.mount("/frontend", StaticFiles(directory=str(frontend_path)), name="frontend")

# Keep dashboard APIs on the same origin as the frontend so the local app only
# needs the single `uvicorn main:app` server to serve every workspace.
for route in admin_api_app.routes:
    route_path = getattr(route, "path", "")
    if route_path.startswith("/api/admin/"):
        app.router.routes.append(route)
