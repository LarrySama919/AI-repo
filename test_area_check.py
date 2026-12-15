"""Tests for the photo area check (area_check.py) and its use in the scan API."""

import io
import unittest
from unittest import mock

import numpy as np
from PIL import Image

import area_check
from area_check import AreaThresholds, decide

THRESHOLDS = AreaThresholds(mismatch_confidence=0.60, accept_floor=0.15)


def scores(**values):
    base = {area: 0.0 for area in area_check.AREA_PROMPTS}
    base.update(values)
    return base


class DecideTests(unittest.TestCase):
    def test_scalp_photo_in_facial_scan_is_a_mismatch(self):
        result = decide("skincare", scores(hair_scalp=0.9, face=0.08, skin_mark=0.02), THRESHOLDS)
        self.assertTrue(result.is_mismatch)
        self.assertEqual(result.detected_area, "hair_scalp")
        self.assertEqual(result.suggested_mode, "hair")
        self.assertEqual(result.title, "This looks like hair or a scalp")
        self.assertIn("You chose Facial skin", result.message)
        self.assertIn("Switch to Hair & scalp", result.message)

    def test_unrelated_photo_is_a_mismatch_for_every_scan(self):
        for mode in area_check.MODE_ACCEPTS:
            with self.subTest(mode=mode):
                result = decide(mode, scores(other=0.95, face=0.05), THRESHOLDS)
                self.assertTrue(result.is_mismatch)
                self.assertIsNone(result.suggested_mode)
                self.assertEqual(result.title, "This photo doesn’t match your scan")
                self.assertTrue(result.message.startswith("We couldn’t find"))

    def test_matching_photos_pass(self):
        cases = {
            "skincare": scores(face=0.9, skin_mark=0.1),
            "condition": scores(skin_mark=0.97, face=0.03),
            "hair": scores(hair_scalp=0.85, skin_mark=0.15),
            "nail": scores(nail=0.9, other=0.1),
        }
        for mode, area_scores in cases.items():
            with self.subTest(mode=mode):
                self.assertFalse(decide(mode, area_scores, THRESHOLDS).is_mismatch)

    def test_facial_scan_accepts_skin_close_ups(self):
        # Cheek close-ups often score as a skin mark; they must not be rejected.
        result = decide("skincare", scores(skin_mark=0.9, face=0.1), THRESHOLDS)
        self.assertFalse(result.is_mismatch)

    def test_face_photo_in_skin_mark_scan_points_to_facial_skin(self):
        result = decide("condition", scores(face=0.92, skin_mark=0.05, hair_scalp=0.03), THRESHOLDS)
        self.assertTrue(result.is_mismatch)
        self.assertEqual(result.suggested_mode, "skincare")
        self.assertIn("close-up photo of the skin spot or mark", result.message)

    def test_unclear_photo_is_not_rejected(self):
        # Winner below the confidence bar.
        self.assertFalse(decide("hair", scores(face=0.55, hair_scalp=0.10, skin_mark=0.35), THRESHOLDS).is_mismatch)
        # Selected area still has a real share of the score.
        self.assertFalse(decide("hair", scores(face=0.70, hair_scalp=0.30), THRESHOLDS).is_mismatch)

    def test_unknown_mode_is_refused(self):
        with self.assertRaises(ValueError):
            decide("feet", scores(face=1.0), THRESHOLDS)

    def test_thresholds_read_from_environment(self):
        with mock.patch.dict("os.environ", {
            "SKINWISE_AREA_MISMATCH_CONFIDENCE": "0.8",
            "SKINWISE_AREA_ACCEPT_FLOOR": "0.05",
        }):
            self.assertEqual(AreaThresholds.from_env(), AreaThresholds(0.8, 0.05))
        with mock.patch.dict("os.environ", {"SKINWISE_AREA_MISMATCH_CONFIDENCE": "high"}):
            self.assertEqual(AreaThresholds.from_env().mismatch_confidence, 0.60)

    def test_every_mode_and_area_has_wording(self):
        for mode in area_check.MODE_ACCEPTS:
            self.assertIn(mode, area_check.MODE_NAMES)
            self.assertIn(mode, area_check.MODE_EXPECTS)
        for area in area_check.AREA_TO_MODE:
            self.assertIn(area, area_check.AREA_NAMES)
            self.assertIn(area, area_check.AREA_PROMPTS)


class PreprocessAndFallbackTests(unittest.TestCase):
    def test_preprocess_returns_normalized_224_crop(self):
        image = Image.new("RGB", (640, 320), (255, 255, 255))
        pixels = area_check.preprocess(image)
        self.assertEqual(pixels.shape, (1, 3, 224, 224))
        self.assertEqual(pixels.dtype, np.float32)
        expected = (1.0 - area_check.CLIP_MEAN) / area_check.CLIP_STD
        np.testing.assert_allclose(pixels[0, :, 0, 0], expected, rtol=1e-5)

    def test_check_is_skipped_when_model_is_unavailable(self):
        with mock.patch.object(area_check, "load_model", return_value=None):
            self.assertIsNone(area_check.check_area(Image.new("RGB", (64, 64)), "skincare"))

    def test_check_is_skipped_when_scoring_fails(self):
        broken = mock.Mock()
        broken.area_scores.side_effect = RuntimeError("onnx failure")
        with mock.patch.object(area_check, "load_model", return_value=broken):
            self.assertIsNone(area_check.check_area(Image.new("RGB", (64, 64)), "hair"))

    def test_check_can_be_turned_off(self):
        with mock.patch.dict("os.environ", {"SKINWISE_AREA_CHECK": "0"}):
            self.assertFalse(area_check.is_enabled())


def _photo_bytes() -> bytes:
    rng = np.random.default_rng(0)
    pixels = rng.integers(40, 220, size=(400, 400, 3), dtype=np.uint8)
    buffer = io.BytesIO()
    Image.fromarray(pixels).save(buffer, format="JPEG", quality=95)
    return buffer.getvalue()


class ScanEndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import main  # noqa: PLC0415 - loads the scan models, so imported only here
        from fastapi.testclient import TestClient  # noqa: PLC0415

        cls.main = main
        cls.client = TestClient(main.app)

    def _post(self, path, mode, **extra):
        return self.client.post(
            path,
            data={"mode": mode, **extra},
            files={"file": ("photo.jpg", _photo_bytes(), "image/jpeg")},
        )

    def _patches(self, area_result):
        passing = mock.Mock(passed=True)
        return (
            mock.patch.object(self.main, "assess_image_quality", return_value=passing),
            mock.patch.object(self.main.area_check, "check_area", return_value=area_result),
            mock.patch.object(self.main, "_save_user_analysis", new=mock.AsyncMock(return_value=None)),
        )

    def test_mismatch_is_rejected_before_any_model_or_save(self):
        hair_photo = decide("skincare", scores(hair_scalp=0.95, face=0.05), THRESHOLDS)
        quality, check, save = self._patches(hair_photo)
        cosmetic = mock.Mock()
        with quality, check, save as saved, \
                mock.patch.object(self.main, "cosmetic_model", cosmetic), \
                mock.patch.object(self.main, "model", mock.Mock()):
            response = self._post("/api/analyze-skin", "skincare")
        self.assertEqual(response.status_code, 422)
        body = response.json()
        self.assertEqual(body["error"], "area_mismatch")
        self.assertEqual(body["selected_mode"], "skincare")
        self.assertEqual(body["detected_area"], "hair_scalp")
        self.assertEqual(body["suggested_mode"], "hair")
        self.assertIn("You chose Facial skin", body["detail"])
        cosmetic.predict.assert_not_called()
        saved.assert_not_called()

    def test_hair_and_nail_endpoint_also_checks_the_area(self):
        face_photo = decide("hair", scores(face=0.93, hair_scalp=0.02, skin_mark=0.05), THRESHOLDS)
        quality, check, save = self._patches(face_photo)
        hair = mock.Mock()
        with quality, check as checked, save as saved, mock.patch.object(self.main, "hair_model", hair):
            response = self._post("/api/predict", "hair")
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["suggested_mode"], "skincare")
        checked.assert_called_once()
        self.assertEqual(checked.call_args.args[1], "hair")
        hair.predict.assert_not_called()
        saved.assert_not_called()

    def test_nail_is_not_suggested_when_the_nail_model_is_missing(self):
        nail_photo = decide("hair", scores(nail=0.95, hair_scalp=0.05), THRESHOLDS)
        quality, check, save = self._patches(nail_photo)
        with quality, check, save, \
                mock.patch.object(self.main, "hair_model", mock.Mock()), \
                mock.patch.object(self.main, "nail_model", None):
            response = self._post("/api/predict", "hair")
        self.assertEqual(response.status_code, 422)
        self.assertIsNone(response.json()["suggested_mode"])

    def test_the_check_cannot_be_skipped_by_the_client(self):
        face_photo = decide("hair", scores(face=0.93, hair_scalp=0.02, skin_mark=0.05), THRESHOLDS)
        quality, check, save = self._patches(face_photo)
        with quality, check as checked, save, mock.patch.object(self.main, "hair_model", mock.Mock()):
            response = self._post("/api/predict", "hair", skip_area_check="1")
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["error"], "area_mismatch")
        checked.assert_called_once()

    def test_matching_photo_is_analyzed(self):
        hair_photo = decide("hair", scores(hair_scalp=0.97, skin_mark=0.03), THRESHOLDS)
        quality, check, save = self._patches(hair_photo)
        class_count = len(self.main.HAIR_CLASS_NAMES)
        hair = mock.Mock()
        hair.predict.return_value = np.array([[0.9] + [0.1 / (class_count - 1)] * (class_count - 1)])
        with quality, check, save as saved, mock.patch.object(self.main, "hair_model", hair):
            response = self._post("/api/predict", "hair")
        self.assertEqual(response.status_code, 200, response.text)
        hair.predict.assert_called_once()
        saved.assert_called_once()


if __name__ == "__main__":
    unittest.main()
