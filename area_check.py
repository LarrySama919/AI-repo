"""Checks that an uploaded photo shows the body area the user chose to scan.

Each scan model only knows its own area: the hair model will name a hair
condition for any photo, including a face or a pet. This check runs before
those models and compares the photo against short text descriptions of each
area using CLIP (contrastive image-text model), which needs no extra training.

Model: ``Xenova/clip-vit-base-patch16`` (ONNX export of OpenAI's CLIP ViT-B/16),
fetched once from Hugging Face and cached. Runs on CPU through ONNX Runtime.

How a decision is made:
1. The photo is scored against every description in ``AREA_PROMPTS``.
   Scores become probabilities with a softmax; each area's probability is the
   sum over its descriptions.
2. The photo is a mismatch only when one clear area wins that the selected
   scan does not accept (``MODE_ACCEPTS``): the winner needs at least
   ``mismatch_confidence`` and the accepted areas together stay below
   ``accept_floor``. Anything unclear passes, so a close call never blocks a
   real photo.

If the model cannot be loaded (no network on first run, missing package),
the check is skipped and the scan continues as before; a warning is logged.
Set ``SKINWISE_AREA_CHECK=0`` to turn the check off.
"""

from __future__ import annotations

import logging
import os
import threading
from dataclasses import dataclass, field

import numpy as np
from PIL import Image

logger = logging.getLogger(__name__)

MODEL_REPO = "Xenova/clip-vit-base-patch16"
MODEL_FILES = {
    "vision": "onnx/vision_model.onnx",
    "text": "onnx/text_model.onnx",
    "tokenizer": "tokenizer.json",
}
IMAGE_SIZE = 224
CLIP_MEAN = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
CLIP_STD = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
# CLIP's learned logit scale (exp of the trained temperature) is 100.
LOGIT_SCALE = 100.0

# Several wordings per area; each one is a separate candidate.
AREA_PROMPTS: dict[str, list[str]] = {
    "face": [
        "a photo of a person's face",
        "a close-up photo of a face showing facial skin",
        "a photo of a cheek, forehead or chin with acne or wrinkles",
        "a close-up photo of facial skin with pores or dark spots",
    ],
    "skin_mark": [
        "a dermoscopy image of a mole",
        "a close-up photo of a mole or skin lesion",
        "a close-up photo of a spot or patch on the skin",
    ],
    "hair_scalp": [
        "a photo of hair and scalp",
        "a close-up photo of a scalp with hair loss",
        "a photo of the top of a head showing a bald patch",
        "a photo of hair with dandruff",
        "a close-up photo of a red, scaly or flaky rash on the scalp between hairs",
        "a photo of a hairline with a rash or bumps",
        "a close-up photo of hair roots and scalp skin",
    ],
    "nail": [
        "a close-up photo of fingernails",
        "a photo of toenails",
        "a close-up photo of a fingernail with discoloration",
    ],
    "other": [
        "a photo of an animal",
        "a photo of food",
        "a photo of a room or furniture",
        "a photo of a building or a street",
        "a photo of a landscape",
        "a photo of a car",
        "a screenshot of a phone or computer screen",
        "a photo of a document with text",
        "a drawing or cartoon",
        "a cartoon character or mascot",
        "a chart or graph",
        "a logo or icon",
        "a photo of an everyday object",
        "a photo of clothing",
    ],
}

# Areas each scan category accepts. Facial skin also accepts skin-mark
# close-ups: measured on the facial dataset, about 1 in 10 close-ups of a cheek
# or forehead scores as a skin mark. The reverse is rare (a mole close-up
# scored at most 0.10 as a face), so a full-face photo in the Skin mark scan
# is flagged and pointed to Facial skin.
MODE_ACCEPTS: dict[str, frozenset[str]] = {
    "skincare": frozenset({"face", "skin_mark"}),
    "condition": frozenset({"skin_mark"}),
    "hair": frozenset({"hair_scalp"}),
    "nail": frozenset({"nail"}),
}

# Which scan to suggest for a detected area.
AREA_TO_MODE = {
    "face": "skincare",
    "skin_mark": "condition",
    "hair_scalp": "hair",
    "nail": "nail",
}

MODE_NAMES = {
    "skincare": "Facial skin",
    "condition": "Skin mark",
    "hair": "Hair & scalp",
    "nail": "Nails",
}

AREA_NAMES = {
    "face": "a face",
    "skin_mark": "a skin mark close-up",
    "hair_scalp": "hair or a scalp",
    "nail": "nails",
}

# (what the photo should show, what to upload instead) for each scan.
MODE_EXPECTS = {
    "skincare": ("a face or facial skin", "a clear photo of your face or facial skin"),
    "condition": ("a skin spot or mark", "a close-up photo of the skin spot or mark"),
    "hair": ("hair or a scalp", "a clear photo of your hair or scalp"),
    "nail": ("nails", "a close-up photo of your nails"),
}


@dataclass(frozen=True)
class AreaThresholds:
    """Measured with scripts/evaluate_area_check.py (400 photos per dataset):
    real photos rejected 2.5% facial, 1.0% skin mark, 0.2% hair; photos from
    another category caught about 78% of the time, unrelated photos 92-94%.
    A rejected photo cannot be analyzed in that scan, so these lean toward
    letting unclear photos through. Raising accept_floor to 0.15 catches more
    (81-83%, unrelated 97-99%) but rejects more real photos (2.8%, 2.2%, 0.5%)."""

    mismatch_confidence: float = 0.60
    accept_floor: float = 0.10

    @classmethod
    def from_env(cls) -> "AreaThresholds":
        defaults = cls()
        def read(name: str, default: float) -> float:
            try:
                value = float(os.environ.get(name, default))
            except ValueError:
                return default
            return value if 0.0 <= value <= 1.0 else default
        return cls(
            mismatch_confidence=read("SKINWISE_AREA_MISMATCH_CONFIDENCE", defaults.mismatch_confidence),
            accept_floor=read("SKINWISE_AREA_ACCEPT_FLOOR", defaults.accept_floor),
        )


@dataclass(frozen=True)
class AreaCheckResult:
    selected_mode: str
    detected_area: str
    confidence: float
    accepted_score: float
    is_mismatch: bool
    area_scores: dict[str, float] = field(default_factory=dict)

    @property
    def suggested_mode(self) -> str | None:
        return AREA_TO_MODE.get(self.detected_area) if self.is_mismatch else None

    @property
    def title(self) -> str:
        if self.detected_area == "other":
            return "This photo doesn’t match your scan"
        return f"This looks like {AREA_NAMES[self.detected_area]}"

    @property
    def message(self) -> str:
        selected = MODE_NAMES[self.selected_mode]
        shows, upload = MODE_EXPECTS[self.selected_mode]
        if self.detected_area == "other":
            return (
                f"We couldn’t find {shows} in this photo. "
                f"Upload {upload} to run the {selected} scan."
            )
        return (
            f"You chose {selected}, but this photo looks like {AREA_NAMES[self.detected_area]}. "
            f"Switch to {MODE_NAMES[AREA_TO_MODE[self.detected_area]]}, or upload {upload}."
        )

    def as_dict(self) -> dict:
        return {
            "selected_mode": self.selected_mode,
            "detected_area": self.detected_area,
            "suggested_mode": self.suggested_mode,
            "area_confidence": round(self.confidence, 4),
            "title": self.title,
        }


def decide(
    selected_mode: str,
    area_scores: dict[str, float],
    thresholds: AreaThresholds | None = None,
) -> AreaCheckResult:
    """Turn per-area probabilities into a match or mismatch for the chosen scan."""
    if selected_mode not in MODE_ACCEPTS:
        raise ValueError(f"Unknown scan mode: {selected_mode}")
    thresholds = thresholds or AreaThresholds.from_env()
    accepted = MODE_ACCEPTS[selected_mode]
    detected = max(area_scores, key=area_scores.get)
    confidence = float(area_scores[detected])
    accepted_score = float(sum(area_scores.get(area, 0.0) for area in accepted))
    is_mismatch = (
        detected not in accepted
        and confidence >= thresholds.mismatch_confidence
        and accepted_score < thresholds.accept_floor
    )
    return AreaCheckResult(
        selected_mode=selected_mode,
        detected_area=detected,
        confidence=confidence,
        accepted_score=accepted_score,
        is_mismatch=is_mismatch,
        area_scores=dict(area_scores),
    )


def preprocess(image: Image.Image) -> np.ndarray:
    """CLIP preprocessing: shortest side to 224 (bicubic), center crop, normalize."""
    image = image.convert("RGB")
    width, height = image.size
    scale = IMAGE_SIZE / min(width, height)
    resized = image.resize(
        (max(IMAGE_SIZE, round(width * scale)), max(IMAGE_SIZE, round(height * scale))),
        Image.Resampling.BICUBIC,
    )
    left = (resized.width - IMAGE_SIZE) // 2
    top = (resized.height - IMAGE_SIZE) // 2
    cropped = resized.crop((left, top, left + IMAGE_SIZE, top + IMAGE_SIZE))
    pixels = np.asarray(cropped, dtype=np.float32) / 255.0
    pixels = (pixels - CLIP_MEAN) / CLIP_STD
    return np.ascontiguousarray(pixels.transpose(2, 0, 1)[np.newaxis])


def _normalize(vectors: np.ndarray) -> np.ndarray:
    return vectors / np.linalg.norm(vectors, axis=-1, keepdims=True)


class _ClipAreaModel:
    def __init__(self) -> None:
        import onnxruntime as ort  # noqa: PLC0415 - optional dependency
        from huggingface_hub import hf_hub_download  # noqa: PLC0415
        from tokenizers import Tokenizer  # noqa: PLC0415

        def fetch(filename: str) -> str:
            try:  # Use the local cache first so startup works offline.
                return hf_hub_download(MODEL_REPO, filename, local_files_only=True)
            except Exception:
                return hf_hub_download(MODEL_REPO, filename)

        paths = {key: fetch(name) for key, name in MODEL_FILES.items()}
        options = ort.SessionOptions()
        options.log_severity_level = 3
        providers = ["CPUExecutionProvider"]
        self.vision = ort.InferenceSession(paths["vision"], options, providers=providers)
        self.vision_input = self.vision.get_inputs()[0].name
        self.vision_output = self._output_named(self.vision, "image_embeds")

        tokenizer = Tokenizer.from_file(paths["tokenizer"])
        text = ort.InferenceSession(paths["text"], options, providers=providers)
        text_inputs = {item.name for item in text.get_inputs()}
        text_output = self._output_named(text, "text_embeds")
        self.prompt_areas: list[str] = []
        embeddings = []
        for area, prompts in AREA_PROMPTS.items():
            for prompt in prompts:
                ids = np.asarray([tokenizer.encode(prompt).ids], dtype=np.int64)
                feed = {"input_ids": ids}
                if "attention_mask" in text_inputs:
                    feed["attention_mask"] = np.ones_like(ids)
                embeddings.append(text.run([text_output], feed)[0][0])
                self.prompt_areas.append(area)
        # The text model is only needed once; drop it to free memory.
        del text
        self.text_embeddings = _normalize(np.asarray(embeddings, dtype=np.float32))
        self.area_index = {
            area: np.asarray([i for i, a in enumerate(self.prompt_areas) if a == area])
            for area in AREA_PROMPTS
        }

    @staticmethod
    def _output_named(session, name: str) -> str:
        names = [item.name for item in session.get_outputs()]
        return name if name in names else names[0]

    def area_scores(self, image: Image.Image) -> dict[str, float]:
        image_embedding = self.vision.run(
            [self.vision_output], {self.vision_input: preprocess(image)}
        )[0]
        similarities = _normalize(image_embedding.astype(np.float32))[0] @ self.text_embeddings.T
        logits = LOGIT_SCALE * similarities
        probabilities = np.exp(logits - logits.max())
        probabilities /= probabilities.sum()
        return {area: float(probabilities[idx].sum()) for area, idx in self.area_index.items()}


_model: _ClipAreaModel | None = None
_load_failed = False
_lock = threading.Lock()


def is_enabled() -> bool:
    return os.environ.get("SKINWISE_AREA_CHECK", "1").strip().lower() not in {"0", "false", "off", "no"}


def load_model() -> _ClipAreaModel | None:
    """Load once; returns None (and stops retrying) if loading fails."""
    global _model, _load_failed
    if _model is not None or _load_failed or not is_enabled():
        return _model
    with _lock:
        if _model is None and not _load_failed:
            try:
                _model = _ClipAreaModel()
                logger.info("Photo area check model loaded (%s).", MODEL_REPO)
            except Exception:
                _load_failed = True
                logger.warning(
                    "Photo area check is off: the CLIP model could not be loaded. "
                    "Scans continue without checking the photo's body area.",
                    exc_info=True,
                )
    return _model


def check_area(image: Image.Image, selected_mode: str) -> AreaCheckResult | None:
    """Score the photo for the chosen scan; None when the check is unavailable."""
    model = load_model()
    if model is None:
        return None
    try:
        scores = model.area_scores(image)
    except Exception:
        logger.warning("Photo area check failed for this photo; continuing without it.", exc_info=True)
        return None
    result = decide(selected_mode, scores)
    logger.info(
        "Area check mode=%s detected=%s confidence=%.3f accepted=%.3f mismatch=%s scores=%s",
        selected_mode, result.detected_area, result.confidence, result.accepted_score,
        result.is_mismatch, {k: round(v, 3) for k, v in scores.items()},
    )
    return result
