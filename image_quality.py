"""Photo quality gate that runs before any skin, hair, or nail model.

Sharpness is the variance of the Laplacian (edge response) of a grayscale copy
of the photo. A blurry photo has weak edges, so the variance is low. Exposure
is the mean grayscale brightness on a 0-255 scale.

Steps:
1. Resize so the longest side is ``max_dimension`` (512) pixels, so scores are
   comparable between a 12 MP phone photo and a small webcam frame.
2. Convert to grayscale and apply a light 3x3 Gaussian blur. Low-light phone
   photos carry sensor grain, and grain alone gives a high Laplacian variance
   even when the subject is badly blurred. The light blur removes the grain
   but keeps real skin, hair, and nail detail.
3. Measure sharpness on the whole photo (``full_blur_score``) and on the
   middle 50% x 50% crop (``center_blur_score``). The subject is usually in
   the middle, so a sharp collar or background edge cannot pass a blurry
   subject.

Thresholds can be tuned without code changes through environment variables
(see ``QualityThresholds.from_env``). Every check logs its measured scores so
they can be compared against real test photos.
"""

from __future__ import annotations

import logging
import os
from dataclasses import asdict, dataclass

import numpy as np
from PIL import Image

try:  # OpenCV is the preferred backend; NumPy keeps the gate working without it.
    import cv2
except ImportError:  # pragma: no cover - exercised only when OpenCV is absent
    cv2 = None

logger = logging.getLogger(__name__)

BLURRY_MESSAGE = (
    "This photo is too blurry for accurate analysis. "
    "Please hold the camera steady in good lighting and try again."
)
TOO_DARK_MESSAGE = (
    "This photo is too dark for accurate analysis. "
    "Please move to brighter, even lighting and try again."
)
TOO_BRIGHT_MESSAGE = (
    "This photo is too bright or washed out for accurate analysis. "
    "Please avoid direct flash or strong light on the area and try again."
)
TOO_SMALL_MESSAGE = (
    "This photo is too small to assess. "
    "Please upload a larger, clearer photo of the skin, scalp, or nail area."
)


@dataclass(frozen=True)
class QualityThresholds:
    """Limits used by ``assess_image_quality``.

    ``min_center_blur`` is the main sharpness gate for the subject.
    ``min_full_blur`` is a lower floor for the whole frame; it is kept low so
    close-ups with a soft, out-of-focus background still pass.

    Calibration (Dec 2026, scores after the 3x3 denoise blur at 512 px):
    smooth skin has few edges, so these limits are far below the 100+ often
    quoted for general photos. On 600 photos from ``dataset/``:

    - Pass rate of the original photos: about 91% facial skin, 99% lesion,
      100% scalp, 63% nail. Many nail photos are soft 416 px images that are
      enlarged to 512 px, which lowers their score; sharp phone close-ups
      score far higher.
    - Rejection rate of a Gaussian blur with sigma 3: 97-99%.
    - A real motion-blurred, grainy phone photo of a neck scored 2.74 in the
      centre and 3.13 overall. Without the denoise step its grain lifted it
      to 14.7 and it would have passed.

    Retune from the scores logged for real uploads.
    """

    max_dimension: int = 512
    min_side: int = 96
    center_fraction: float = 0.5
    denoise_kernel: int = 3
    min_center_blur: float = 3.5
    min_full_blur: float = 2.0
    min_brightness: float = 35.0
    max_brightness: float = 235.0

    @classmethod
    def from_env(cls) -> "QualityThresholds":
        """Defaults, overridden by any SKINWISE_QUALITY_* variables that are set."""
        defaults = cls()
        names = {
            "max_dimension": ("SKINWISE_QUALITY_MAX_DIMENSION", int),
            "min_side": ("SKINWISE_QUALITY_MIN_SIDE", int),
            "center_fraction": ("SKINWISE_QUALITY_CENTER_FRACTION", float),
            "denoise_kernel": ("SKINWISE_QUALITY_DENOISE_KERNEL", int),
            "min_center_blur": ("SKINWISE_QUALITY_MIN_CENTER_BLUR", float),
            "min_full_blur": ("SKINWISE_QUALITY_MIN_FULL_BLUR", float),
            "min_brightness": ("SKINWISE_QUALITY_MIN_BRIGHTNESS", float),
            "max_brightness": ("SKINWISE_QUALITY_MAX_BRIGHTNESS", float),
        }
        values = {}
        for field, (env_name, cast) in names.items():
            raw = os.getenv(env_name, "").strip()
            if not raw:
                continue
            try:
                values[field] = cast(raw)
            except ValueError:
                logger.warning("Ignoring invalid %s=%r; using %s.", env_name, raw, getattr(defaults, field))
        thresholds = cls(**{**asdict(defaults), **values})
        if (
            not 0 < thresholds.center_fraction <= 1
            or thresholds.max_dimension < 32
            or thresholds.denoise_kernel not in {0, 1, 3, 5}
        ):
            logger.warning("Photo quality settings are out of range; using defaults.")
            return defaults
        return thresholds


@dataclass(frozen=True)
class QualityReport:
    passed: bool
    reason: str | None
    message: str | None
    center_blur_score: float
    full_blur_score: float
    brightness: float
    width: int
    height: int

    @property
    def blur_score(self) -> float:
        """The score the blur decision mainly rests on: the subject in the centre."""
        return self.center_blur_score

    def as_dict(self) -> dict:
        return {
            "passed": self.passed,
            "reason": self.reason,
            "blur_score": round(self.center_blur_score, 2),
            "center_blur_score": round(self.center_blur_score, 2),
            "full_blur_score": round(self.full_blur_score, 2),
            "brightness": round(self.brightness, 2),
        }


def _to_gray(image: Image.Image | np.ndarray) -> np.ndarray:
    """Return a uint8 grayscale array from a PIL image or an RGB/gray array."""
    if isinstance(image, Image.Image):
        return np.asarray(image.convert("L"), dtype=np.uint8)
    array = np.asarray(image)
    if array.ndim == 3 and array.shape[2] == 4:
        array = array[:, :, :3]
    if array.ndim == 3:
        if cv2 is not None:
            return cv2.cvtColor(np.ascontiguousarray(array, dtype=np.uint8), cv2.COLOR_RGB2GRAY)
        weights = np.array([0.299, 0.587, 0.114], dtype=np.float32)
        return np.clip(array[:, :, :3].astype(np.float32) @ weights, 0, 255).astype(np.uint8)
    if array.ndim == 2:
        return array.astype(np.uint8)
    raise ValueError("Expected a grayscale or RGB image.")


def _normalize_size(gray: np.ndarray, max_dimension: int) -> np.ndarray:
    """Resize so the longest side is exactly ``max_dimension`` pixels."""
    height, width = gray.shape
    longest = max(height, width)
    if longest == max_dimension:
        return gray
    scale = max_dimension / longest
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    if cv2 is not None:
        interpolation = cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR
        return cv2.resize(gray, size, interpolation=interpolation)
    resample = Image.Resampling.BOX if scale < 1 else Image.Resampling.BILINEAR
    return np.asarray(Image.fromarray(gray).resize(size, resample), dtype=np.uint8)


def _denoise(gray: np.ndarray, kernel: int) -> np.ndarray:
    """Light Gaussian blur that removes sensor grain before measuring edges."""
    if kernel <= 1:
        return gray
    if cv2 is not None:
        return cv2.GaussianBlur(gray, (kernel, kernel), 0)
    # NumPy fallback for the 3x3 case: OpenCV's sigma-0 kernel is [1, 2, 1] / 4.
    padded = np.pad(gray.astype(np.float64), 1, mode="reflect")
    rows = (padded[:-2, :] + 2 * padded[1:-1, :] + padded[2:, :]) / 4
    smoothed = (rows[:, :-2] + 2 * rows[:, 1:-1] + rows[:, 2:]) / 4
    return np.clip(np.rint(smoothed), 0, 255).astype(np.uint8)


def laplacian_variance(gray: np.ndarray) -> float:
    """Variance of the 3x3 Laplacian; higher means sharper."""
    if cv2 is not None:
        return float(cv2.Laplacian(gray, cv2.CV_64F).var())
    padded = np.pad(gray.astype(np.float64), 1, mode="reflect")
    laplacian = (
        padded[:-2, 1:-1] + padded[2:, 1:-1] + padded[1:-1, :-2] + padded[1:-1, 2:]
        - 4 * padded[1:-1, 1:-1]
    )
    return float(laplacian.var())


def _center_crop(gray: np.ndarray, fraction: float) -> np.ndarray:
    height, width = gray.shape
    crop_h, crop_w = max(1, round(height * fraction)), max(1, round(width * fraction))
    top, left = (height - crop_h) // 2, (width - crop_w) // 2
    return gray[top:top + crop_h, left:left + crop_w]


def measure(image: Image.Image | np.ndarray, thresholds: QualityThresholds | None = None) -> tuple[float, float, float]:
    """Return (center_blur_score, full_blur_score, brightness) without judging them."""
    limits = thresholds or QualityThresholds.from_env()
    normalized = _normalize_size(_to_gray(image), limits.max_dimension)
    denoised = _denoise(normalized, limits.denoise_kernel)
    full_blur = laplacian_variance(denoised)
    center_blur = laplacian_variance(_center_crop(denoised, limits.center_fraction))
    return center_blur, full_blur, float(normalized.mean())


def assess_image_quality(
    image: Image.Image | np.ndarray,
    thresholds: QualityThresholds | None = None,
) -> QualityReport:
    """Measure sharpness and exposure and decide whether the photo can be analyzed."""
    limits = thresholds or QualityThresholds.from_env()
    gray = _to_gray(image)
    height, width = gray.shape
    center_blur, full_blur, brightness = measure(gray, limits)

    reason = message = None
    if min(width, height) < limits.min_side:
        reason, message = "too_small", TOO_SMALL_MESSAGE
    elif brightness < limits.min_brightness:
        reason, message = "too_dark", TOO_DARK_MESSAGE
    elif brightness > limits.max_brightness:
        reason, message = "too_bright", TOO_BRIGHT_MESSAGE
    elif center_blur < limits.min_center_blur or full_blur < limits.min_full_blur:
        reason, message = "blurry", BLURRY_MESSAGE

    report = QualityReport(
        passed=reason is None,
        reason=reason,
        message=message,
        center_blur_score=center_blur,
        full_blur_score=full_blur,
        brightness=brightness,
        width=width,
        height=height,
    )
    logger.info(
        "Photo quality %s: full_blur_score=%.2f center_blur_score=%.2f brightness=%.2f "
        "size=%dx%d reason=%s",
        "passed" if report.passed else "rejected",
        full_blur, center_blur, brightness, width, height, reason or "-",
    )
    return report
