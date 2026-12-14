"""Checks for the photo quality gate that runs before any scan model."""

import io
import unittest
from dataclasses import replace
from unittest import mock

import cv2
import numpy as np
from PIL import Image, ImageOps

import image_quality
from image_quality import QualityThresholds, assess_image_quality, laplacian_variance

DEFAULTS = QualityThresholds()
NO_DENOISE = replace(DEFAULTS, denoise_kernel=0)


def sharp_photo(size=(960, 1280), seed=7) -> np.ndarray:
    """A sharp synthetic RGB photo: skin tone with pores, fine lines, and edges."""
    rng = np.random.default_rng(seed)
    height, width = size
    photo = np.empty((height, width, 3), dtype=np.uint8)
    photo[:] = (196, 156, 134)
    scale = max(1, min(height, width) // 240)
    for _ in range(900):  # small dark "pores" and spots
        x, y = int(rng.integers(0, width)), int(rng.integers(0, height))
        cv2.circle(photo, (x, y), int(rng.integers(1, 4)) * scale, (172, 130, 112), -1)
    for _ in range(120):  # fine lines
        x1, y1 = int(rng.integers(0, width)), int(rng.integers(0, height))
        x2, y2 = x1 + int(rng.integers(-80, 80)) * scale, y1 + int(rng.integers(-80, 80)) * scale
        cv2.line(photo, (x1, y1), (x2, y2), (165, 124, 106), scale)
    grain = rng.normal(0, 3, photo.shape)
    return np.clip(photo + grain, 0, 255).astype(np.uint8)


def add_sensor_noise(photo: np.ndarray, sd: float, seed=11) -> np.ndarray:
    """Grain like a low-light phone photo, saved as a JPEG."""
    rng = np.random.default_rng(seed)
    noisy = np.clip(photo.astype(np.float32) + rng.normal(0, sd, photo.shape), 0, 255).astype(np.uint8)
    ok, encoded = cv2.imencode(".jpg", noisy, [cv2.IMWRITE_JPEG_QUALITY, 85])
    assert ok
    return cv2.imdecode(encoded, cv2.IMREAD_UNCHANGED)


class ImageQualityTests(unittest.TestCase):
    def test_sharp_photo_passes(self):
        report = assess_image_quality(sharp_photo(), DEFAULTS)
        self.assertTrue(report.passed, report)
        self.assertIsNone(report.reason)
        self.assertGreater(report.center_blur_score, DEFAULTS.min_center_blur * 3)

    def test_sharp_photo_with_light_grain_passes(self):
        self.assertTrue(assess_image_quality(add_sensor_noise(sharp_photo(), 4), DEFAULTS).passed)

    def test_gaussian_blurred_photo_is_rejected(self):
        sharp = sharp_photo()
        blurred = cv2.GaussianBlur(sharp, (0, 0), 8)
        sharp_report = assess_image_quality(sharp, DEFAULTS)
        blurred_report = assess_image_quality(blurred, DEFAULTS)
        self.assertFalse(blurred_report.passed)
        self.assertEqual(blurred_report.reason, "blurry")
        self.assertEqual(blurred_report.message, image_quality.BLURRY_MESSAGE)
        self.assertLess(blurred_report.center_blur_score, sharp_report.center_blur_score / 5)

    def test_motion_blurred_photo_is_rejected(self):
        kernel = np.zeros((61, 61), np.float32)  # about 24 px of shake at 512 px
        kernel[30, :] = 1 / 61
        blurred = cv2.filter2D(sharp_photo(), -1, kernel)
        self.assertEqual(assess_image_quality(blurred, DEFAULTS).reason, "blurry")

    def test_grain_does_not_rescue_a_blurred_photo(self):
        noisy_blur = add_sensor_noise(cv2.GaussianBlur(sharp_photo(), (0, 0), 8), 4)
        # Without the 3x3 denoise step, the grain alone would lift the score past the limit.
        self.assertGreater(
            assess_image_quality(noisy_blur, NO_DENOISE).center_blur_score, DEFAULTS.min_center_blur
        )
        report = assess_image_quality(noisy_blur, DEFAULTS)
        self.assertFalse(report.passed)
        self.assertEqual(report.reason, "blurry")

    def test_blurred_grainy_phone_upload_is_rejected(self):
        """Built in memory like a blurred, grainy low-light phone photo (JPEG upload)."""
        blurred = add_sensor_noise(cv2.GaussianBlur(sharp_photo(), (0, 0), 8), 4)
        upload = io.BytesIO()
        Image.fromarray(blurred).save(upload, format="JPEG", quality=90)
        with Image.open(io.BytesIO(upload.getvalue())) as source:
            photo = ImageOps.exif_transpose(source).convert("RGB")
        report = assess_image_quality(photo, DEFAULTS)
        self.assertFalse(report.passed, report)
        self.assertEqual(report.reason, "blurry")
        # Its sensor grain makes it look sharp when measured without denoising.
        self.assertGreater(
            assess_image_quality(photo, NO_DENOISE).center_blur_score, DEFAULTS.min_center_blur * 2
        )

    def test_sharp_background_does_not_rescue_blurry_center(self):
        photo = sharp_photo()
        height, width = photo.shape[:2]
        top, left = height // 4, width // 4
        center = photo[top:height - top, left:width - left]
        photo[top:height - top, left:width - left] = cv2.GaussianBlur(center, (0, 0), 10)
        report = assess_image_quality(photo, DEFAULTS)
        self.assertGreater(report.full_blur_score, DEFAULTS.min_full_blur)
        self.assertFalse(report.passed)
        self.assertEqual(report.reason, "blurry")

    def test_soft_background_with_sharp_center_passes(self):
        sharp = sharp_photo()
        photo = cv2.GaussianBlur(sharp, (0, 0), 8)
        height, width = photo.shape[:2]
        top, left = height // 4, width // 4
        photo[top:height - top, left:width - left] = sharp[top:height - top, left:width - left]
        self.assertTrue(assess_image_quality(photo, DEFAULTS).passed)

    def test_dark_and_bright_photos_are_rejected(self):
        photo = sharp_photo().astype(np.float32)
        dark = (photo * 0.15).astype(np.uint8)
        bright = np.clip(photo * 0.1 + 228, 0, 255).astype(np.uint8)
        self.assertLess(assess_image_quality(dark, DEFAULTS).brightness, 35)
        self.assertEqual(assess_image_quality(dark, DEFAULTS).reason, "too_dark")
        self.assertGreater(assess_image_quality(bright, DEFAULTS).brightness, 235)
        self.assertEqual(assess_image_quality(bright, DEFAULTS).reason, "too_bright")

    def test_tiny_photo_is_rejected(self):
        report = assess_image_quality(sharp_photo(size=(80, 80)), DEFAULTS)
        self.assertEqual(report.reason, "too_small")

    def test_scores_are_stable_across_resolutions(self):
        photo = sharp_photo(size=(960, 1280))
        small = cv2.resize(photo, (640, 480), interpolation=cv2.INTER_AREA)
        large = cv2.resize(photo, (4000, 3000), interpolation=cv2.INTER_CUBIC)
        scores = [assess_image_quality(p, DEFAULTS).center_blur_score for p in (small, photo, large)]
        # All three are measured at 512 px, so they land in the same range.
        self.assertLess(max(scores) / min(scores), 1.5, scores)

    def test_numpy_fallback_matches_opencv(self):
        gray = cv2.cvtColor(sharp_photo(size=(300, 400)), cv2.COLOR_RGB2GRAY)
        expected = image_quality.measure(gray, DEFAULTS)
        original = image_quality.cv2
        image_quality.cv2 = None
        try:
            fallback = image_quality.measure(gray, DEFAULTS)
            raw_fallback = laplacian_variance(gray)
        finally:
            image_quality.cv2 = original
        for got, want in zip(fallback, expected):
            self.assertAlmostEqual(got, want, delta=max(want * 0.1, 0.2))
        self.assertAlmostEqual(raw_fallback, laplacian_variance(gray), delta=laplacian_variance(gray) * 0.01)

    def test_thresholds_read_from_environment(self):
        with mock.patch.dict(
            "os.environ",
            {"SKINWISE_QUALITY_MIN_CENTER_BLUR": "42.5", "SKINWISE_QUALITY_MIN_BRIGHTNESS": "oops"},
        ):
            limits = QualityThresholds.from_env()
        self.assertEqual(limits.min_center_blur, 42.5)
        self.assertEqual(limits.min_brightness, DEFAULTS.min_brightness)

    def test_report_dict_includes_scores(self):
        payload = assess_image_quality(sharp_photo(), DEFAULTS).as_dict()
        self.assertEqual(
            set(payload),
            {"passed", "reason", "blur_score", "center_blur_score", "full_blur_score", "brightness"},
        )
        self.assertEqual(payload["blur_score"], payload["center_blur_score"])

    def test_every_check_is_logged(self):
        with self.assertLogs("image_quality", level="INFO") as logs:
            assess_image_quality(sharp_photo(), DEFAULTS)
        self.assertRegex(logs.output[0], r"full_blur_score=\S+ center_blur_score=\S+ brightness=\S+")


if __name__ == "__main__":
    unittest.main()
