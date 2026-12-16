"""Signed-in user endpoints: scan history stored in skin_analyses."""
import base64
import io
import hashlib
import json
import logging
import os
import re
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Header, HTTPException, Response
from pydantic import BaseModel, Field

from auth_api import session_hash
from database import database_connection
from ingredient_catalog import ingredient_tag_payload, tag_for

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/me")

SCAN_MODES = ("skincare", "condition", "hair", "nail")
MODEL_FILES = {
    "skincare": "skin_cosmetic_model.keras",
    "condition": "skin_disease_model.keras",
    "hair": "skin_hair_disease_model.keras",
    "nail": "nail_disease_model.keras",
}
# Cosmetic model labels whose skin_concerns code is not a plain slug of the label.
_CONCERN_CODE_OVERRIDES = {
    "non inflammatory acne black heads": "blackheads",
    "non inflammatory acne white heads": "whiteheads",
}
HISTORY_LIMIT = 50


def _utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _iso(value):
    return value.isoformat() + "Z" if value is not None else None


def user_from_token(cursor, authorization: str) -> dict | None:
    """Return the active user for a bearer token, or None."""
    cursor.execute(
        "SELECT u.user_id, u.full_name, u.email FROM user_sessions s "
        "JOIN users u ON u.user_id = s.user_id "
        "WHERE s.token_hash = %s AND s.revoked_at IS NULL "
        "AND (s.expires_at IS NULL OR s.expires_at > UTC_TIMESTAMP()) "
        "AND u.account_status = 'active' AND u.role = 'user' LIMIT 1",
        (session_hash(authorization),),
    )
    return cursor.fetchone()


def require_user(authorization: str) -> dict:
    with database_connection() as connection, connection.cursor() as cursor:
        user = user_from_token(cursor, authorization)
    if not user:
        raise HTTPException(status_code=401, detail="Please sign in again.")
    return user


def optional_user(authorization: str) -> dict | None:
    """Analysis still runs for an invalid/missing token; it just is not saved."""
    if not authorization:
        return None
    try:
        return require_user(authorization)
    except HTTPException:
        return None
    except Exception:
        logger.exception("Could not check the session for scan storage.")
        return None


def concern_code(label: str) -> str:
    key = label.strip().casefold()
    return _CONCERN_CODE_OVERRIDES.get(key) or re.sub(r"[^a-z0-9]+", "_", key).strip("_")


def _concern_id(cursor, mode: str, label: str):
    cursor.execute(
        "SELECT concern_id FROM skin_concerns WHERE concern_type = %s "
        "AND (model_label = %s OR code = %s) ORDER BY model_label = %s DESC LIMIT 1",
        (mode, label, concern_code(label), label),
    )
    row = cursor.fetchone()
    return row["concern_id"] if row else None


def _ingredients_text(ingredients: list[dict] | None) -> str | None:
    """Serialize recommended ingredients for skin_analyses.guidance_text."""
    cleaned = [
        {"ingredient": str(item.get("ingredient", ""))[:120], "why": str(item.get("why", ""))[:600]}
        for item in ingredients or []
        if isinstance(item, dict) and str(item.get("ingredient", "")).strip()
    ]
    return json.dumps(cleaned) if cleaned else None


def _ingredients_from_text(text: str | None) -> list[dict]:
    if not text:
        return []
    try:
        value = json.loads(text)
    except ValueError:
        return []
    if not isinstance(value, list):
        return []
    # Add the Product Guide tag and search terms on read, so scans saved
    # before tags existed still link to matching products.
    enriched = []
    for item in value:
        if isinstance(item, dict) and "tag" not in item:
            tag = tag_for(str(item.get("ingredient", "")))
            if tag is not None:
                payload = ingredient_tag_payload(tag)
                item = {**item, "tag": payload["tag"], "search_terms": payload["search_terms"]}
        enriched.append(item)
    return enriched


def record_analysis(user_id: int, mode: str, result: dict, ingredients: list[dict] | None = None) -> int:
    """Insert a completed analysis and the selected model's result; returns analysis_id.

    result: {"label": str, "confidence": float, "is_known": bool|None} for the
    model that matches `mode`. ingredients: the server's ingredient
    recommendations, stored as JSON in guidance_text (None when withheld).
    """
    if mode not in SCAN_MODES:
        raise ValueError("Unsupported scan mode.")
    now = _utcnow()
    with database_connection() as connection, connection.cursor() as cursor:
        cursor.execute(
            "INSERT INTO skin_analyses (user_id, analysis_type, status, model_name, guidance_text, "
            "created_at, completed_at) VALUES (%s, %s, 'completed', %s, %s, %s, %s)",
            (user_id, mode, MODEL_FILES[mode], _ingredients_text(ingredients), now, now),
        )
        analysis_id = cursor.lastrowid
        concern_id = _concern_id(cursor, mode, result["label"])
        if concern_id is None:
            logger.warning("No skin_concerns row for %s label %r.", mode, result["label"])
        else:
            confidence = min(max(float(result["confidence"]), 0.0), 1.0)
            is_known = result.get("is_known")
            cursor.execute(
                "INSERT INTO analysis_results (analysis_id, concern_id, confidence, uncertainty_score, is_uncertain, created_at) "
                "VALUES (%s, %s, %s, %s, %s, %s)",
                (analysis_id, concern_id, round(confidence, 4), round(1 - confidence, 4),
                 None if is_known is None else (not is_known), now),
            )
        connection.commit()
    return analysis_id


# ---------------- image storage (Cloudinary, private delivery) ----------------

def _cloudinary_settings():
    names = ("CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET")
    values = [os.environ.get(name, "") for name in names]
    return values if all(values) else None


def _cloudinary_signature(params: dict, api_secret: str) -> str:
    to_sign = "&".join(f"{key}={params[key]}" for key in sorted(params))
    return hashlib.sha1((to_sign + api_secret).encode()).hexdigest()


_AUTHENTICATED_URL = re.compile(
    r"/image/authenticated/(?:s--[^/]+--/)?(?:v[0-9]+/)?(?P<public_id>.+)\.(?P<format>[A-Za-z0-9]+)$"
)
_IMAGE_TYPES = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


def fetch_scan_image(image_url: str) -> tuple[bytes, str]:
    """Download a private scan photo through Cloudinary's signed download API.

    The photo stays non-public; only the server can fetch it.
    """
    settings = _cloudinary_settings()
    if not settings:
        raise RuntimeError("Cloudinary is not configured.")
    cloud_name, api_key, api_secret = settings
    match = _AUTHENTICATED_URL.search(urllib.parse.urlsplit(image_url).path)
    if not match:
        raise ValueError("The stored image URL is not a private Cloudinary image.")
    image_format = match["format"].lower()
    params = {
        "format": image_format,
        "public_id": urllib.parse.unquote(match["public_id"]),
        "timestamp": str(int(time.time())),
        "type": "authenticated",
    }
    params["signature"] = _cloudinary_signature(params, api_secret)
    params["api_key"] = api_key
    url = (f"https://api.cloudinary.com/v1_1/{urllib.parse.quote(cloud_name)}/image/download?"
           + urllib.parse.urlencode(params))
    with urllib.request.urlopen(url, timeout=20) as response:
        data = response.read(15 * 1024 * 1024 + 1)
    if len(data) > 15 * 1024 * 1024:
        raise ValueError("The stored image is too large.")
    return data, _IMAGE_TYPES.get(image_format, "image/jpeg")


def store_scan_image(analysis_id: int, image_bytes: bytes, content_type: str) -> None:
    """Upload the scan photo as an authenticated (non-public) Cloudinary asset.

    Runs as a background task after the analysis response; failures are logged
    and leave image_url empty rather than affecting the user's result.
    """
    settings = _cloudinary_settings()
    if not settings:
        return
    cloud_name, api_key, api_secret = settings
    params = {
        "folder": "skinwise/scans",
        "public_id": f"analysis-{analysis_id}",
        "timestamp": str(int(time.time())),
        "type": "authenticated",
    }
    params["signature"] = _cloudinary_signature(params, api_secret)
    params["api_key"] = api_key
    mime = content_type if content_type in {"image/jpeg", "image/png", "image/webp"} else "image/jpeg"
    params["file"] = f"data:{mime};base64," + base64.b64encode(image_bytes).decode("ascii")
    try:
        request = urllib.request.Request(
            f"https://api.cloudinary.com/v1_1/{urllib.parse.quote(cloud_name)}/image/upload",
            data=urllib.parse.urlencode(params).encode("ascii"),
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            secure_url = json.loads(response.read())["secure_url"]
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute(
                "UPDATE skin_analyses SET image_url = %s WHERE analysis_id = %s",
                (secure_url[:500], analysis_id),
            )
            cursor.execute(
                "INSERT INTO skin_images (analysis_id, image_path, image_type, quality_passed) "
                "VALUES (%s, %s, 'original', 1)",
                (analysis_id, secure_url[:500]),
            )
            connection.commit()
    except Exception:
        logger.exception("Scan image upload failed for analysis %s.", analysis_id)


def delete_scan_images(image_urls: list[str]) -> None:
    """Remove private scan photos from Cloudinary after their rows are deleted.

    Runs as a background task; a photo that cannot be removed is logged and left.
    """
    settings = _cloudinary_settings()
    if not settings:
        return
    cloud_name, api_key, api_secret = settings
    for image_url in image_urls:
        match = _AUTHENTICATED_URL.search(urllib.parse.urlsplit(image_url).path)
        if not match:
            continue
        params = {
            "public_id": urllib.parse.unquote(match["public_id"]),
            "timestamp": str(int(time.time())),
            "type": "authenticated",
        }
        params["signature"] = _cloudinary_signature(params, api_secret)
        params["api_key"] = api_key
        try:
            request = urllib.request.Request(
                f"https://api.cloudinary.com/v1_1/{urllib.parse.quote(cloud_name)}/image/destroy",
                data=urllib.parse.urlencode(params).encode("ascii"),
                method="POST",
            )
            with urllib.request.urlopen(request, timeout=20) as response:
                response.read()
        except Exception:
            logger.exception("Scan photo %s could not be deleted from storage.", params["public_id"])


# ---------------- history API ----------------

class ScanDetails(BaseModel):
    """What the dashboard shows when a saved scan is reopened."""
    label: str = Field(default="", max_length=200)
    concern: bool = False
    symptoms: dict[str, str] = Field(default_factory=dict)
    guidance_title: str = Field(default="", max_length=200)
    guidance_note: str = Field(default="", max_length=2000)
    skincare_tips: list[str] = Field(default_factory=list, max_length=20)
    product_title: str = Field(default="", max_length=200)
    product_disclaimer: str = Field(default="", max_length=1000)
    follow_up_of: int | None = None


class ScanTrackUpdate(BaseModel):
    tracked: bool


class SettingsUpdate(BaseModel):
    scan_photos_private: bool


class SupportReportCreate(BaseModel):
    category: Literal["account", "privacy", "product", "other"]
    subject: str = Field(..., min_length=1, max_length=200)
    description: str = Field(..., min_length=1, max_length=5000)


@router.get("/settings")
def get_settings(authorization: str = Header(default="")):
    user = require_user(authorization)
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute("SELECT scan_photos_private FROM users WHERE user_id = %s", (user["user_id"],))
            row = cursor.fetchone()
    except Exception:
        logger.exception("User settings could not be loaded.")
        raise HTTPException(status_code=503, detail="Your settings are temporarily unavailable.") from None
    return {"scan_photos_private": bool(row and row["scan_photos_private"])}


@router.patch("/settings")
def update_settings(update: SettingsUpdate, authorization: str = Header(default="")):
    """Private scan photos cannot be viewed from the admin dashboard."""
    user = require_user(authorization)
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute(
                "UPDATE users SET scan_photos_private = %s WHERE user_id = %s",
                (update.scan_photos_private, user["user_id"]),
            )
            connection.commit()
    except Exception:
        logger.exception("User settings could not be saved.")
        raise HTTPException(status_code=503, detail="Your settings could not be saved. Please try again.") from None
    return {"scan_photos_private": update.scan_photos_private}


@router.post("/support-reports", status_code=201)
def create_support_report(report: SupportReportCreate, authorization: str = Header(default="")):
    subject = report.subject.strip()
    description = report.description.strip()
    if not subject or not description:
        raise HTTPException(status_code=422, detail="Enter a subject and describe the issue.")

    try:
        with database_connection() as connection, connection.cursor() as cursor:
            user = user_from_token(cursor, authorization)
            if not user:
                raise HTTPException(status_code=401, detail="Please sign in again.")

            cursor.execute(
                "SELECT user_id FROM users WHERE role = 'admin' AND account_status = 'active'"
            )
            admins = cursor.fetchall()
            if not admins:
                raise HTTPException(
                    status_code=503,
                    detail="A report could not be submitted because no active admins are available.",
                )

            cursor.execute(
                "INSERT INTO support_reports (reporter_id, category, subject, description) "
                "VALUES (%s, %s, %s, %s)",
                (user["user_id"], report.category, subject, description),
            )
            report_id = cursor.lastrowid
            message = f"{user['full_name']} · {report.category.title()} · {subject}"
            for admin in admins:
                cursor.execute(
                    "INSERT INTO notifications "
                    "(user_id, type, title, message, target_type, target_id) "
                    "VALUES (%s, %s, %s, %s, %s, %s)",
                    (
                        admin["user_id"],
                        "support_report",
                        "New user report",
                        message,
                        "support_report",
                        report_id,
                    ),
                )
            connection.commit()
        return {"report_id": report_id, "status": "pending"}
    except HTTPException:
        raise
    except Exception:
        logger.exception("User support report could not be submitted.")
        raise HTTPException(
            status_code=503,
            detail="Your report could not be submitted. Please try again.",
        ) from None


def _clean_details(details: ScanDetails) -> dict:
    def text(value, limit):
        return str(value)[:limit]
    return {
        "label": text(details.label, 200),
        "concern": details.concern,
        "symptoms": {
            "change": text(details.symptoms.get("change", ""), 60),
            "duration": text(details.symptoms.get("duration", ""), 60),
        },
        "guidanceTitle": text(details.guidance_title, 200),
        "guidanceNote": text(details.guidance_note, 2000),
        "skincareTips": [text(tip, 500) for tip in details.skincare_tips],
        "productTitle": text(details.product_title, 200),
        "productDisclaimer": text(details.product_disclaimer, 1000),
    }


def _scan_entry(row: dict) -> dict:
    details = row["result_details"]
    if isinstance(details, (str, bytes)):
        details = json.loads(details)
    details = details or {}
    confidence = row["confidence"]
    return {
        "id": str(row["analysis_id"]),
        "mode": row["analysis_type"],
        "label": details.get("label") or row["concern_name"] or "Unknown / uncertain",
        "confidence": round(float(confidence) * 100) if confidence is not None else 0,
        "createdAt": _iso(row["created_at"]),
        "tracked": bool(row["is_tracked"]),
        "followUpOf": str(row["parent_analysis_id"]) if row["parent_analysis_id"] else None,
        "concern": bool(details.get("concern")),
        "symptoms": details.get("symptoms") or {"change": "", "duration": ""},
        "guidanceTitle": details.get("guidanceTitle", ""),
        "guidanceNote": details.get("guidanceNote", ""),
        "skincareTips": details.get("skincareTips") or [],
        "productTitle": details.get("productTitle", ""),
        "ingredients": _ingredients_from_text(row["guidance_text"]),
        "productDisclaimer": details.get("productDisclaimer", ""),
        "hasImage": bool(row["image_url"]),
    }


_SCAN_SELECT = (
    "SELECT a.analysis_id, a.analysis_type, a.created_at, a.is_tracked, a.parent_analysis_id, "
    "a.guidance_text, a.result_details, a.image_url, "
    "(SELECT ar.confidence FROM analysis_results ar JOIN skin_concerns c ON c.concern_id = ar.concern_id "
    " WHERE ar.analysis_id = a.analysis_id AND c.concern_type = a.analysis_type "
    " ORDER BY ar.result_id LIMIT 1) AS confidence, "
    "(SELECT c.concern_name FROM analysis_results ar JOIN skin_concerns c ON c.concern_id = ar.concern_id "
    " WHERE ar.analysis_id = a.analysis_id AND c.concern_type = a.analysis_type "
    " ORDER BY ar.result_id LIMIT 1) AS concern_name "
    "FROM skin_analyses a "
)


def _fetch_scan(cursor, user_id: int, analysis_id: int):
    cursor.execute(
        _SCAN_SELECT + "WHERE a.analysis_id = %s AND a.user_id = %s AND a.status = 'completed'",
        (analysis_id, user_id),
    )
    return cursor.fetchone()


@router.get("/scans")
def list_scans(authorization: str = Header(default="")):
    """Saved scans, newest first, in the shape the dashboard renders."""
    user = require_user(authorization)
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute(
                _SCAN_SELECT + "WHERE a.user_id = %s AND a.status = 'completed' "
                "AND a.result_details IS NOT NULL "
                "ORDER BY a.created_at DESC, a.analysis_id DESC LIMIT %s",
                (user["user_id"], HISTORY_LIMIT),
            )
            rows = cursor.fetchall()
    except Exception:
        logger.exception("Scan history could not be loaded.")
        raise HTTPException(status_code=503, detail="Your scan history is temporarily unavailable.") from None
    return {"scans": [_scan_entry(row) for row in rows]}


@router.delete("/scans")
def delete_all_scans(background_tasks: BackgroundTasks, authorization: str = Header(default="")):
    """Delete every analysis this user ran, with its results and stored photos."""
    user = require_user(authorization)
    user_id = user["user_id"]
    own = "SELECT analysis_id FROM skin_analyses WHERE user_id = %s"
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute(
                "SELECT image_url FROM skin_analyses WHERE user_id = %s AND image_url IS NOT NULL "
                "UNION SELECT image_path FROM skin_images WHERE analysis_id IN (" + own + ")",
                (user_id, user_id),
            )
            image_urls = sorted({row["image_url"] for row in cursor.fetchall() if row["image_url"]})
            cursor.execute("SELECT COUNT(*) AS n FROM skin_analyses WHERE user_id = %s", (user_id,))
            deleted = cursor.fetchone()["n"]
            # Child rows first: analysis_results and recommendation_requests use ON DELETE RESTRICT.
            cursor.execute("UPDATE skin_analyses SET parent_analysis_id = NULL WHERE user_id = %s", (user_id,))
            cursor.execute("DELETE FROM analysis_results WHERE analysis_id IN (" + own + ")", (user_id,))
            cursor.execute("DELETE FROM skin_images WHERE analysis_id IN (" + own + ")", (user_id,))
            cursor.execute(
                "UPDATE recommendation_requests SET analysis_id = NULL WHERE analysis_id IN (" + own + ")",
                (user_id,),
            )
            cursor.execute("DELETE FROM skin_analyses WHERE user_id = %s", (user_id,))
            connection.commit()
    except Exception:
        logger.exception("Scans for user %s could not be deleted.", user_id)
        raise HTTPException(status_code=503, detail="Your saved scans could not be deleted. Please try again.") from None
    if image_urls:
        background_tasks.add_task(delete_scan_images, image_urls)
    return {"deleted": deleted}


SCAN_PHOTO_MAX_SIDE = 720


def _shrink_photo(data: bytes, media_type: str) -> tuple[bytes, str]:
    """Downscale a stored photo for the history list; fall back to the original."""
    try:
        from PIL import Image, ImageOps
        with Image.open(io.BytesIO(data)) as image:
            image = ImageOps.exif_transpose(image)
            if max(image.size) <= SCAN_PHOTO_MAX_SIDE and media_type == "image/jpeg":
                return data, media_type
            image.thumbnail((SCAN_PHOTO_MAX_SIDE, SCAN_PHOTO_MAX_SIDE))
            out = io.BytesIO()
            image.convert("RGB").save(out, "JPEG", quality=80, optimize=True)
            return out.getvalue(), "image/jpeg"
    except Exception:
        logger.warning("Scan photo could not be resized; sending the original.")
        return data, media_type


@router.get("/scans/{analysis_id}/photo")
def get_scan_photo(analysis_id: int, authorization: str = Header(default="")):
    """The owner's own scan photo, fetched from private storage."""
    user = require_user(authorization)
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute(
                "SELECT image_url FROM skin_analyses WHERE analysis_id = %s AND user_id = %s",
                (analysis_id, user["user_id"]),
            )
            row = cursor.fetchone()
    except Exception:
        logger.exception("Scan photo lookup failed for analysis %s.", analysis_id)
        raise HTTPException(status_code=503, detail="The scan photo is temporarily unavailable.") from None
    if not row or not row["image_url"]:
        raise HTTPException(status_code=404, detail="No photo is stored for this scan.")
    try:
        data, media_type = fetch_scan_image(row["image_url"])
    except Exception:
        logger.exception("Scan photo %s could not be downloaded.", analysis_id)
        raise HTTPException(status_code=503, detail="The scan photo is temporarily unavailable.") from None
    data, media_type = _shrink_photo(data, media_type)
    return Response(
        content=data,
        media_type=media_type,
        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"},
    )


@router.put("/scans/{analysis_id}")
def save_scan(analysis_id: int, details: ScanDetails, authorization: str = Header(default="")):
    """Save the result details for an analysis this user ran, adding it to History."""
    user = require_user(authorization)
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            scan = _fetch_scan(cursor, user["user_id"], analysis_id)
            if not scan:
                raise HTTPException(status_code=404, detail="Scan not found.")
            parent_id = None
            if details.follow_up_of is not None:
                parent = _fetch_scan(cursor, user["user_id"], details.follow_up_of)
                if (parent and parent["analysis_id"] != analysis_id and parent["is_tracked"]
                        and parent["parent_analysis_id"] is None
                        and parent["analysis_type"] == scan["analysis_type"]):
                    parent_id = parent["analysis_id"]
            cursor.execute(
                "UPDATE skin_analyses SET result_details = %s, "
                "parent_analysis_id = %s WHERE analysis_id = %s AND user_id = %s",
                (json.dumps(_clean_details(details)),
                 parent_id, analysis_id, user["user_id"]),
            )
            connection.commit()
            saved = _fetch_scan(cursor, user["user_id"], analysis_id)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Scan %s could not be saved.", analysis_id)
        raise HTTPException(status_code=503, detail="Your scan could not be saved. Please try again.") from None
    return {"scan": _scan_entry(saved)}


@router.patch("/scans/{analysis_id}")
def set_scan_tracked(analysis_id: int, update: ScanTrackUpdate, authorization: str = Header(default="")):
    """Add a scan to, or remove it from, the progress tracker."""
    user = require_user(authorization)
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            scan = _fetch_scan(cursor, user["user_id"], analysis_id)
            if not scan or scan["result_details"] is None:
                raise HTTPException(status_code=404, detail="Scan not found.")
            if update.tracked and scan["parent_analysis_id"] is not None:
                raise HTTPException(status_code=422, detail="Follow-up scans are tracked with their original analysis.")
            cursor.execute(
                "UPDATE skin_analyses SET is_tracked = %s WHERE analysis_id = %s AND user_id = %s",
                (update.tracked, analysis_id, user["user_id"]),
            )
            connection.commit()
    except HTTPException:
        raise
    except Exception:
        logger.exception("Scan %s tracking could not be updated.", analysis_id)
        raise HTTPException(status_code=503, detail="The progress tracker could not be updated.") from None
    return {"id": str(analysis_id), "tracked": update.tracked}


REPORTS_PER_HOUR = 5


class SupportReport(BaseModel):
    category: str = Field(pattern="^(account|privacy|product|other)$")
    subject: str = Field(min_length=3, max_length=200)
    description: str = Field(min_length=10, max_length=4000)


def _report_entry(row: dict) -> dict:
    return {
        "id": str(row["report_id"]),
        "category": row["category"],
        "subject": row["subject"],
        "status": row["status"],
        "createdAt": _iso(row["created_at"]),
    }


@router.get("/reports")
def list_reports(authorization: str = Header(default="")):
    """The signed-in user's own support reports, newest first."""
    user = require_user(authorization)
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute(
                "SELECT report_id, category, subject, status, created_at FROM support_reports "
                "WHERE reporter_id = %s ORDER BY created_at DESC, report_id DESC LIMIT 20",
                (user["user_id"],),
            )
            rows = cursor.fetchall()
    except Exception:
        logger.exception("Support reports could not be loaded.")
        raise HTTPException(status_code=503, detail="Your reports are temporarily unavailable.") from None
    return {"reports": [_report_entry(row) for row in rows]}


@router.post("/reports", status_code=201)
def create_report(report: SupportReport, authorization: str = Header(default="")):
    """Send a problem report to the admin support queue."""
    user = require_user(authorization)
    subject = " ".join(report.subject.split())
    description = report.description.strip()
    if len(subject) < 3 or len(description) < 10:
        raise HTTPException(status_code=422, detail="Add a short subject and a few words about the problem.")
    now = _utcnow()
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute(
                "SELECT COUNT(*) AS recent FROM support_reports WHERE reporter_id = %s AND created_at > %s",
                (user["user_id"], now - timedelta(hours=1)),
            )
            if (cursor.fetchone() or {}).get("recent", 0) >= REPORTS_PER_HOUR:
                raise HTTPException(
                    status_code=429,
                    detail="You've sent several reports in the last hour. Please wait a bit before sending another.",
                )
            cursor.execute(
                "INSERT INTO support_reports (reporter_id, category, subject, description, status, created_at, updated_at) "
                "VALUES (%s, %s, %s, %s, 'pending', %s, %s)",
                (user["user_id"], report.category, subject, description, now, now),
            )
            report_id = cursor.lastrowid
            connection.commit()
    except HTTPException:
        raise
    except Exception:
        logger.exception("Support report could not be saved.")
        raise HTTPException(status_code=503, detail="Your report could not be sent. Please try again.") from None
    return {"report": _report_entry({
        "report_id": report_id, "category": report.category, "subject": subject,
        "status": "pending", "created_at": now,
    })}


# The same rule list the Admin moderation dialog and ReviewHideRequest use, so
# a user report and a staff decision always name the same rule.
REVIEW_REPORT_REASONS = (
    "Spam or advertising",
    "Abusive or discriminatory language",
    "Private information",
    "Unrelated to the product or scan",
    "Other clear rule violation",
)


class ReviewReportCreate(BaseModel):
    reason: Literal[REVIEW_REPORT_REASONS]
    details: str = Field(default="", max_length=1000)


@router.post("/reviews/{review_id}/report", status_code=201)
def report_product_review(review_id: int, report: ReviewReportCreate, authorization: str = Header(default="")):
    """Flag another user's public product review for the Admin review-report queue."""
    user = require_user(authorization)
    details = report.details.strip() or None
    now = _utcnow()
    try:
        with database_connection() as connection, connection.cursor() as cursor:
            cursor.execute(
                "SELECT user_id, status FROM product_reviews WHERE review_id = %s",
                (review_id,),
            )
            review = cursor.fetchone()
            if not review or review["status"] != "approved":
                raise HTTPException(status_code=404, detail="This review is no longer available.")
            if review["user_id"] == user["user_id"]:
                raise HTTPException(status_code=403, detail="You can't report your own review.")

            # review_reports keeps one row per (review, reporter). A pending row
            # blocks a repeat; a closed one is reopened with the new reason.
            cursor.execute(
                "SELECT report_id, status FROM review_reports WHERE review_id = %s AND reporter_id = %s",
                (review_id, user["user_id"]),
            )
            existing = cursor.fetchone()
            if existing and existing["status"] == "pending":
                raise HTTPException(
                    status_code=409,
                    detail="You already reported this review. An admin will check it.",
                )
            if existing:
                report_id = existing["report_id"]
                cursor.execute(
                    "UPDATE review_reports SET reason = %s, details = %s, status = 'pending', "
                    "created_at = %s, resolved_at = NULL WHERE report_id = %s",
                    (report.reason, details, now, report_id),
                )
            else:
                cursor.execute(
                    "INSERT INTO review_reports (review_id, reporter_id, reason, details, status, created_at) "
                    "VALUES (%s, %s, %s, %s, 'pending', %s)",
                    (review_id, user["user_id"], report.reason, details, now),
                )
                report_id = cursor.lastrowid
            connection.commit()
    except HTTPException:
        raise
    except Exception as error:
        # Two quick submits can race past the SELECT; the unique key catches the second.
        if type(error).__name__ == "IntegrityError":
            raise HTTPException(
                status_code=409,
                detail="You already reported this review. An admin will check it.",
            ) from None
        logger.exception("Product review report could not be saved.")
        raise HTTPException(status_code=503, detail="Your report could not be sent. Please try again.") from None
    return {"report_id": report_id, "review_id": review_id, "status": "pending"}
