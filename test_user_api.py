"""Exercise the user scan-history API against a local SQLite stand-in for TiDB."""
import hashlib
import json
import os
import sqlite3
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta
from unittest.mock import patch

from fastapi import HTTPException

import user_api


class Cursor:
    def __init__(self, db):
        self.cur = db.cursor()

    def execute(self, sql, args=()):
        sql = sql.replace("%s", "?").replace("UTC_TIMESTAMP()", "CURRENT_TIMESTAMP")
        self.cur.execute(sql, tuple(bytes(a) if isinstance(a, bytes) else a for a in args))

    @property
    def lastrowid(self):
        return self.cur.lastrowid

    def fetchone(self):
        row = self.cur.fetchone()
        return dict(row) if row else None

    def fetchall(self):
        return [dict(row) for row in self.cur.fetchall()]

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


class Connection:
    def __init__(self, db):
        self.db = db

    def cursor(self):
        return Cursor(self.db)

    def commit(self):
        self.db.commit()

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def bearer(token):
    return f"Bearer {token}"


class UserScanApiTests(unittest.TestCase):
    def setUp(self):
        sqlite3.register_adapter(datetime, lambda v: v.isoformat(" "))
        sqlite3.register_converter("timestamp", lambda b: datetime.fromisoformat(b.decode()))
        self.db = sqlite3.connect(":memory:", detect_types=sqlite3.PARSE_DECLTYPES)
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        CREATE TABLE users(user_id INTEGER PRIMARY KEY, full_name, email, role DEFAULT 'user', scan_photos_private DEFAULT 0,
            account_status DEFAULT 'active');
        CREATE TABLE user_sessions(user_id, token_hash BLOB, expires_at timestamp, revoked_at timestamp);
        CREATE TABLE support_reports(
            report_id INTEGER PRIMARY KEY AUTOINCREMENT, reporter_id, category, subject, description,
            status DEFAULT 'pending', created_at timestamp DEFAULT CURRENT_TIMESTAMP, updated_at timestamp
        );
        CREATE TABLE notifications(
            notification_id INTEGER PRIMARY KEY AUTOINCREMENT, user_id, type, title, message,
            target_type, target_id, is_read DEFAULT 0, read_at timestamp,
            created_at timestamp DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE skin_concerns(concern_id INTEGER PRIMARY KEY, code, concern_name, concern_type, model_label);
        CREATE TABLE skin_analyses(analysis_id INTEGER PRIMARY KEY, user_id, analysis_type, status,
            model_name, guidance_text, created_at timestamp, completed_at timestamp, image_url,
            is_tracked DEFAULT 0, parent_analysis_id, result_details);
        CREATE TABLE analysis_results(result_id INTEGER PRIMARY KEY, analysis_id, concern_id,
            confidence, uncertainty_score, is_uncertain, created_at timestamp);
        CREATE TABLE skin_images(image_id INTEGER PRIMARY KEY, analysis_id, image_path, image_type, quality_passed);
        INSERT INTO skin_concerns VALUES
            (3, 'blackheads', 'Blackheads', 'skincare', NULL),
            (7, 'redness', 'Redness', 'skincare', NULL),
            (13, 'mel', 'Melanoma', 'condition', NULL),
            (14, 'nv', 'Melanocytic nevi', 'condition', NULL),
            (30002, 'alopecia_areata', 'Alopecia areata', 'hair', 'Alopecia Areata'),
            (30012, 'acral_lentiginous_melanoma', 'Acral lentiginous melanoma', 'nail', 'Acral_Lentiginous_Melanoma');
        INSERT INTO users(user_id, full_name, email) VALUES (1, 'First', 'a@example.com'), (2, 'Second', 'b@example.com');
        INSERT INTO users(user_id, full_name, email, role) VALUES (3, 'Staff', 'c@example.com', 'admin');
        """)
        future = user_api._utcnow() + timedelta(days=1)
        for user_id, token in ((1, "first"), (2, "second"), (3, "staff")):
            self.db.execute("INSERT INTO user_sessions VALUES (?, ?, ?, NULL)",
                            (user_id, hashlib.sha256(token.encode()).digest(), future))
        self.db.commit()
        self.enterContext(patch.object(user_api, "database_connection", self.connection))

    @contextmanager
    def connection(self, **_kwargs):
        yield Connection(self.db)

    def details(self, **overrides):
        values = dict(label="Blackheads", guidance_title="General skincare tips",
                      guidance_note="Use a gentle cleanser.", skincare_tips=["Avoid squeezing."],
                      symptoms={"change": "Stable", "duration": "under_2_weeks"})
        values.update(overrides)
        return user_api.ScanDetails(**values)

    def run_scan(self, user_id=1, mode="skincare", label="non inflammatory acne black heads",
                 confidence=0.83, ingredients=None):
        return user_api.record_analysis(
            user_id, mode, {"label": label, "confidence": confidence, "is_known": True}, ingredients,
        )

    def test_only_one_result_row_per_analysis(self):
        analysis_id = self.run_scan()
        rows = self.db.execute(
            "SELECT concern_id FROM analysis_results WHERE analysis_id = ?", (analysis_id,)).fetchall()
        self.assertEqual([row[0] for row in rows], [3])

    def test_ingredients_are_stored_in_guidance_text(self):
        ingredients = [{"ingredient": "Salicylic acid", "why": "Helps clear clogged pores."}]
        analysis_id = self.run_scan(ingredients=ingredients)
        stored = self.db.execute(
            "SELECT guidance_text FROM skin_analyses WHERE analysis_id = ?", (analysis_id,)).fetchone()[0]
        self.assertEqual(json.loads(stored), ingredients)

        saved = user_api.save_scan(analysis_id, self.details(), bearer("first"))["scan"]
        self.assertEqual(saved["ingredients"], ingredients)
        self.assertEqual(saved["guidanceNote"], "Use a gentle cleanser.")
        self.assertEqual(json.loads(self.db.execute(
            "SELECT guidance_text FROM skin_analyses WHERE analysis_id = ?", (analysis_id,)).fetchone()[0]),
            ingredients)

    def test_withheld_ingredients_leave_guidance_text_empty(self):
        analysis_id = self.run_scan(mode="condition", label="mel", ingredients=[])
        self.assertIsNone(self.db.execute(
            "SELECT guidance_text FROM skin_analyses WHERE analysis_id = ?", (analysis_id,)).fetchone()[0])

    def test_record_analysis_maps_model_labels_to_concerns(self):
        cases = (
            ("skincare", "non inflammatory acne black heads", 3),
            ("skincare", "Redness", 7),
            ("condition", "mel", 13),
            ("hair", "Alopecia Areata", 30002),
            ("nail", "Acral_Lentiginous_Melanoma", 30012),
        )
        for mode, label, concern_id in cases:
            with self.subTest(label=label):
                analysis_id = self.run_scan(mode=mode, label=label)
                row = self.db.execute(
                    "SELECT a.analysis_type, a.status, a.model_name, r.concern_id, r.is_uncertain "
                    "FROM skin_analyses a JOIN analysis_results r USING(analysis_id) WHERE analysis_id = ?",
                    (analysis_id,),
                ).fetchone()
                self.assertEqual(tuple(row), (mode, "completed", user_api.MODEL_FILES[mode], concern_id, 0))

    def test_unknown_label_still_records_the_analysis(self):
        analysis_id = self.run_scan(mode="hair", label="Not A Real Class")
        self.assertIsNotNone(self.db.execute(
            "SELECT 1 FROM skin_analyses WHERE analysis_id = ?", (analysis_id,)).fetchone())
        self.assertIsNone(self.db.execute(
            "SELECT 1 FROM analysis_results WHERE analysis_id = ?", (analysis_id,)).fetchone())

    def test_history_lists_only_saved_scans_in_dashboard_shape(self):
        abandoned = self.run_scan()
        saved = self.run_scan(confidence=0.83)
        self.assertEqual(user_api.list_scans(bearer("first"))["scans"], [])

        user_api.save_scan(saved, self.details(), bearer("first"))
        scans = user_api.list_scans(bearer("first"))["scans"]
        self.assertEqual([scan["id"] for scan in scans], [str(saved)])
        scan = scans[0]
        self.assertEqual(scan["mode"], "skincare")
        self.assertEqual(scan["label"], "Blackheads")
        self.assertEqual(scan["confidence"], 83)
        self.assertEqual(scan["guidanceNote"], "Use a gentle cleanser.")
        self.assertEqual(scan["skincareTips"], ["Avoid squeezing."])
        self.assertFalse(scan["tracked"])
        self.assertIsNone(scan["followUpOf"])
        self.assertNotIn(str(abandoned), [s["id"] for s in scans])

    def test_users_cannot_see_or_change_other_users_scans(self):
        analysis_id = self.run_scan(user_id=1)
        user_api.save_scan(analysis_id, self.details(), bearer("first"))
        self.assertEqual(user_api.list_scans(bearer("second"))["scans"], [])
        for call in (
            lambda: user_api.save_scan(analysis_id, self.details(), bearer("second")),
            lambda: user_api.set_scan_tracked(analysis_id, user_api.ScanTrackUpdate(tracked=True), bearer("second")),
        ):
            with self.assertRaises(HTTPException) as error:
                call()
            self.assertEqual(error.exception.status_code, 404)

    def test_follow_up_links_only_to_own_tracked_scan_of_same_mode(self):
        parent = self.run_scan()
        user_api.save_scan(parent, self.details(), bearer("first"))

        untracked_child = self.run_scan()
        result = user_api.save_scan(untracked_child, self.details(follow_up_of=parent), bearer("first"))
        self.assertIsNone(result["scan"]["followUpOf"])

        user_api.set_scan_tracked(parent, user_api.ScanTrackUpdate(tracked=True), bearer("first"))
        other_mode = self.run_scan(mode="condition", label="nv")
        result = user_api.save_scan(other_mode, self.details(follow_up_of=parent), bearer("first"))
        self.assertIsNone(result["scan"]["followUpOf"])

        child = self.run_scan()
        result = user_api.save_scan(child, self.details(follow_up_of=parent), bearer("first"))
        self.assertEqual(result["scan"]["followUpOf"], str(parent))

        with self.assertRaises(HTTPException) as error:
            user_api.set_scan_tracked(child, user_api.ScanTrackUpdate(tracked=True), bearer("first"))
        self.assertEqual(error.exception.status_code, 422)

    def test_tracking_round_trip(self):
        analysis_id = self.run_scan()
        user_api.save_scan(analysis_id, self.details(), bearer("first"))
        user_api.set_scan_tracked(analysis_id, user_api.ScanTrackUpdate(tracked=True), bearer("first"))
        self.assertTrue(user_api.list_scans(bearer("first"))["scans"][0]["tracked"])
        user_api.set_scan_tracked(analysis_id, user_api.ScanTrackUpdate(tracked=False), bearer("first"))
        self.assertFalse(user_api.list_scans(bearer("first"))["scans"][0]["tracked"])

    def test_session_rules(self):
        self.db.execute("UPDATE user_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = 2")
        self.db.commit()
        for header in ("", "Bearer nope", bearer("second"), bearer("staff")):
            with self.subTest(header=header):
                with self.assertRaises(HTTPException) as error:
                    user_api.list_scans(header)
                self.assertEqual(error.exception.status_code, 401)
                self.assertIsNone(user_api.optional_user(header))
        self.assertEqual(user_api.optional_user(bearer("first"))["user_id"], 1)

    def test_photo_privacy_setting_round_trip(self):
        self.assertEqual(user_api.get_settings(bearer("first")), {"scan_photos_private": False})
        user_api.update_settings(user_api.SettingsUpdate(scan_photos_private=True), bearer("first"))
        self.assertEqual(user_api.get_settings(bearer("first")), {"scan_photos_private": True})
        self.assertEqual(user_api.get_settings(bearer("second")), {"scan_photos_private": False})
        with self.assertRaises(HTTPException) as error:
            user_api.update_settings(user_api.SettingsUpdate(scan_photos_private=True), "")
        self.assertEqual(error.exception.status_code, 401)

    def test_support_report_creates_admin_notification(self):
        response = user_api.create_support_report(
            user_api.SupportReportCreate(
                category="privacy",
                subject="  Scan photo visibility  ",
                description="  Please explain who can see my saved photos.  ",
            ),
            bearer("first"),
        )
        self.assertEqual(response, {"report_id": 1, "status": "pending"})
        report = self.db.execute(
            "SELECT reporter_id, category, subject, description FROM support_reports"
        ).fetchone()
        self.assertEqual(
            tuple(report),
            (1, "privacy", "Scan photo visibility", "Please explain who can see my saved photos."),
        )
        notification = self.db.execute(
            "SELECT user_id, type, title, target_type, target_id, is_read FROM notifications"
        ).fetchone()
        self.assertEqual(tuple(notification), (3, "support_report", "New user report", "support_report", 1, 0))

    def test_support_report_requires_user_and_active_admin(self):
        report = user_api.SupportReportCreate(
            category="other", subject="A problem", description="Some details"
        )
        with self.assertRaises(HTTPException) as error:
            user_api.create_support_report(report, "")
        self.assertEqual(error.exception.status_code, 401)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM support_reports").fetchone()[0], 0)

        self.db.execute("UPDATE users SET account_status = 'suspended' WHERE user_id = 3")
        with self.assertRaises(HTTPException) as error:
            user_api.create_support_report(report, bearer("first"))
        self.assertEqual(error.exception.status_code, 503)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM support_reports").fetchone()[0], 0)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM notifications").fetchone()[0], 0)

    def test_private_photo_download_uses_signed_cloudinary_request(self):
        class Response:
            def read(self, _limit):
                return b"jpeg-bytes"

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        settings = {"CLOUDINARY_CLOUD_NAME": "demo", "CLOUDINARY_API_KEY": "key",
                    "CLOUDINARY_API_SECRET": "secret"}
        url = "https://res.cloudinary.com/demo/image/authenticated/v1700000000/skinwise/scans/analysis-5.jpg"
        with patch.dict(os.environ, settings), patch.object(user_api.time, "time", return_value=1700000000), \
             patch("urllib.request.urlopen", return_value=Response()) as urlopen:
            data, media_type = user_api.fetch_scan_image(url)
        self.assertEqual((data, media_type), (b"jpeg-bytes", "image/jpeg"))
        requested = urlopen.call_args.args[0]
        self.assertTrue(requested.startswith("https://api.cloudinary.com/v1_1/demo/image/download?"))
        expected = hashlib.sha1(
            b"format=jpg&public_id=skinwise/scans/analysis-5&timestamp=1700000000&type=authenticatedsecret"
        ).hexdigest()
        self.assertIn(f"signature={expected}", requested)
        with self.assertRaises(ValueError):
            with patch.dict(os.environ, settings):
                user_api.fetch_scan_image("https://example.com/public.jpg")

    def test_image_upload_is_skipped_without_cloudinary_settings(self):
        analysis_id = self.run_scan()
        with patch.dict(os.environ, {}, clear=True), patch("urllib.request.urlopen") as urlopen:
            user_api.store_scan_image(analysis_id, b"image", "image/jpeg")
        urlopen.assert_not_called()

    def test_image_upload_is_private_and_recorded(self):
        analysis_id = self.run_scan()
        url = "https://res.cloudinary.com/demo/image/authenticated/v1/skinwise/scans/analysis-1.jpg"

        class Response:
            def read(self):
                return json.dumps({"secure_url": url}).encode()

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                return False

        settings = {"CLOUDINARY_CLOUD_NAME": "demo", "CLOUDINARY_API_KEY": "key",
                    "CLOUDINARY_API_SECRET": "secret"}
        with patch.dict(os.environ, settings), patch("urllib.request.urlopen", return_value=Response()) as urlopen:
            user_api.store_scan_image(analysis_id, b"image", "image/png")
        body = urlopen.call_args.args[0].data.decode()
        self.assertIn("type=authenticated", body)
        self.assertIn("signature=", body)
        self.assertEqual(self.db.execute(
            "SELECT image_url FROM skin_analyses WHERE analysis_id = ?", (analysis_id,)).fetchone()[0], url)
        self.assertEqual(tuple(self.db.execute(
            "SELECT image_path, image_type FROM skin_images WHERE analysis_id = ?", (analysis_id,)).fetchone()),
            (url, "original"))

    def test_support_reports_are_saved_and_listed_per_user(self):
        report = user_api.SupportReport(category="product", subject="  Missing   price ",
                                        description="The sunscreen card shows no price.")
        saved = user_api.create_report(report, bearer("first"))["report"]
        self.assertEqual((saved["subject"], saved["status"]), ("Missing price", "pending"))
        self.assertEqual([r["id"] for r in user_api.list_reports(bearer("first"))["reports"]], [saved["id"]])
        self.assertEqual(user_api.list_reports(bearer("second"))["reports"], [])
        with self.assertRaises(HTTPException) as denied:
            user_api.create_report(report, bearer("staff"))
        self.assertEqual(denied.exception.status_code, 401)

    def test_support_reports_are_rate_limited(self):
        report = user_api.SupportReport(category="other", subject="Scan froze",
                                        description="The camera preview stopped responding.")
        for _ in range(user_api.REPORTS_PER_HOUR):
            user_api.create_report(report, bearer("first"))
        with self.assertRaises(HTTPException) as limited:
            user_api.create_report(report, bearer("first"))
        self.assertEqual(limited.exception.status_code, 429)

    def test_delete_all_scans_removes_only_the_callers_scans_and_photos(self):
        from fastapi import BackgroundTasks
        self.db.execute("CREATE TABLE recommendation_requests(request_id INTEGER PRIMARY KEY, user_id, analysis_id)")
        parent = self.run_scan()
        user_api.save_scan(parent, self.details(), bearer("first"))
        user_api.set_scan_tracked(parent, user_api.ScanTrackUpdate(tracked=True), bearer("first"))
        child = self.run_scan()
        user_api.save_scan(child, self.details(follow_up_of=parent), bearer("first"))
        other = self.run_scan(user_id=2)
        user_api.save_scan(other, self.details(), bearer("second"))
        url = "https://res.cloudinary.com/demo/image/authenticated/v1/skinwise/scans/analysis-1.png"
        self.db.execute("UPDATE skin_analyses SET image_url = ? WHERE analysis_id = ?", (url, parent))
        self.db.execute("INSERT INTO skin_images(analysis_id, image_path) VALUES (?, ?)", (parent, url))
        self.db.execute("INSERT INTO recommendation_requests(user_id, analysis_id) VALUES (1, ?)", (parent,))
        self.db.commit()

        tasks = BackgroundTasks()
        result = user_api.delete_all_scans(tasks, bearer("first"))

        self.assertEqual(result, {"deleted": 2})
        self.assertEqual(user_api.list_scans(bearer("first"))["scans"], [])
        self.assertEqual([s["id"] for s in user_api.list_scans(bearer("second"))["scans"]], [str(other)])
        for table in ("analysis_results", "skin_images"):
            self.assertEqual(self.db.execute(
                f"SELECT COUNT(*) FROM {table} WHERE analysis_id IN (?, ?)", (parent, child)).fetchone()[0], 0)
        self.assertIsNone(self.db.execute("SELECT analysis_id FROM recommendation_requests").fetchone()[0])
        self.assertEqual([(t.func, t.args) for t in tasks.tasks], [(user_api.delete_scan_images, ([url],))])

        settings = {"CLOUDINARY_CLOUD_NAME": "demo", "CLOUDINARY_API_KEY": "key",
                    "CLOUDINARY_API_SECRET": "secret"}
        with patch.dict(os.environ, settings), patch("urllib.request.urlopen") as urlopen:
            user_api.delete_scan_images([url])
        request = urlopen.call_args.args[0]
        self.assertTrue(request.full_url.endswith("/image/destroy"))
        self.assertIn("public_id=skinwise%2Fscans%2Fanalysis-1", request.data.decode())

    def test_scan_photo_is_served_only_to_its_owner(self):
        import io
        from PIL import Image
        big = io.BytesIO()
        Image.new("RGB", (2000, 1500), (200, 120, 90)).save(big, "PNG")
        analysis_id = self.run_scan()
        self.db.execute("UPDATE skin_analyses SET image_url = ? WHERE analysis_id = ?",
                        ("https://res.cloudinary.com/demo/image/authenticated/v1/skinwise/scans/a.png", analysis_id))
        self.db.commit()
        with patch.object(user_api, "fetch_scan_image", return_value=(big.getvalue(), "image/png")):
            response = user_api.get_scan_photo(analysis_id, bearer("first"))
            with self.assertRaises(HTTPException) as other:
                user_api.get_scan_photo(analysis_id, bearer("second"))
        self.assertEqual(response.media_type, "image/jpeg")
        self.assertEqual(max(Image.open(io.BytesIO(response.body)).size), user_api.SCAN_PHOTO_MAX_SIDE)
        self.assertEqual(other.exception.status_code, 404)

        no_photo = self.run_scan()
        with self.assertRaises(HTTPException) as missing:
            user_api.get_scan_photo(no_photo, bearer("first"))
        self.assertEqual(missing.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
