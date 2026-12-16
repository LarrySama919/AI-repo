"""Offline tests: python -m unittest test_admin_api -v."""

import asyncio
import io
import json
import unittest
from datetime import date, datetime
from unittest.mock import MagicMock, call, patch

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from PIL import Image
from pydantic import ValidationError
from starlette.datastructures import Headers, UploadFile

import admin_api
import database


def image_bytes(image_format):
    buffer = io.BytesIO()
    Image.new("RGB", (2, 2), color="white").save(buffer, format=image_format)
    return buffer.getvalue()


class AdminApiTests(unittest.TestCase):
    def test_signed_token_validation_and_expiration(self):
        secret = b"test-auth-secret-with-at-least-32-bytes"
        with patch.object(database, "_auth_token_secret", return_value=secret), \
             patch.object(admin_api, "_auth_token_secret", return_value=secret), \
             patch.object(database.time, "time", return_value=1000), \
             patch.object(admin_api.time, "time", return_value=1000):
            token = database.create_access_token({"user_id": 42, "role": "admin"})
            self.assertEqual(admin_api.verify_access_token(token)["sub"], "42")
            header, payload, signature = token.split(".")
            altered = f"{header}.{payload}.{'A' if signature[0] != 'A' else 'B'}{signature[1:]}"
            self.assertIsNone(admin_api.verify_access_token(altered))
        with patch.object(admin_api, "_auth_token_secret", return_value=secret), \
             patch.object(admin_api.time, "time", return_value=2800):
            self.assertIsNone(admin_api.verify_access_token(token))

    def test_admin_role_is_read_from_database(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {
            "user_id": 42, "role": "admin", "account_status": "active"
        }
        context = MagicMock()
        context.__enter__.return_value = connection
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials="signed-token")
        with patch.object(admin_api, "verify_access_token", return_value={"sub": "42"}), \
             patch.object(admin_api, "database_connection", return_value=context):
            self.assertEqual(admin_api.require_admin(credentials)["role"], "admin")

    def test_non_admin_is_forbidden(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {
            "user_id": 42, "role": "user", "account_status": "active"
        }
        context = MagicMock()
        context.__enter__.return_value = connection
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials="signed-token")
        with patch.object(admin_api, "verify_access_token", return_value={"sub": "42"}), \
             patch.object(admin_api, "database_connection", return_value=context):
            with self.assertRaises(HTTPException) as raised:
                admin_api.require_admin(credentials)
        self.assertEqual(raised.exception.status_code, 403)

    def test_admin_notifications_are_scoped_to_signed_in_admin(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = [{
            "notification_id": 8, "title": "New user report",
            "message": "First · Privacy · Photo access", "target_type": "support_report",
            "target_id": 12, "is_read": 0, "created_at": datetime(2026, 12, 10),
        }]
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            result = admin_api.admin_notifications({"user_id": 42})
        self.assertEqual(result["notifications"][0]["notification_id"], 8)
        query, parameters = cursor.execute.call_args.args
        self.assertIn("WHERE user_id = %s AND type = 'support_report'", query)
        self.assertEqual(parameters, (42,))

    def test_admin_marks_only_own_support_notifications_read(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            result = admin_api.admin_mark_notification_read(8, {"user_id": 42})
        self.assertEqual(result, {"notification_id": 8, "is_read": True})
        query, parameters = cursor.execute.call_args.args
        self.assertIn("WHERE notification_id = %s AND user_id = %s", query)
        self.assertEqual(parameters, (8, 42))
        connection.commit.assert_called_once()

    def test_admin_analysis_queries_do_not_return_prediction_text(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.side_effect = [
            {"total": 1, "completed": 1, "failed": 0, "in_progress": 0, "average_seconds": 2.0},
            {"total": 1, "passed": 1, "failed": 0},
            {"analysis_id": 86, "analysis_type": "condition", "completed_at": "2026-12-01T10:00:00"},
        ]
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            summary = admin_api.fetch_analysis_summary()
        scan_summary_query = cursor.execute.call_args_list[0].args[0]
        latest_query = cursor.execute.call_args_list[2].args[0]
        activity_query = cursor.execute.call_args_list[4].args[0]
        self.assertIn("NOT EXISTS", scan_summary_query)
        self.assertNotIn("guidance_text", latest_query)
        self.assertNotIn("guidance_text", summary["latest"])
        self.assertIn("quality_rejected", activity_query)
        self.assertIn("issue_followup_updated", activity_query)
        self.assertIn("recent_activities", summary)

    def test_scan_history_loads_all_rows_and_marks_quality_rejections(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertEqual(admin_api.fetch_scan_records(), [])
        query = cursor.execute.call_args.args[0]
        self.assertIn("analysis_results", query)
        self.assertIn("quality_rejected", query)
        self.assertNotIn("LIMIT 200", query)

    def scan_detail(self, **scan_overrides):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        scan = {
            "analysis_id": 86, "user_id": 7, "analysis_type": "skincare", "model_name": "skin_cosmetic_model.keras",
            "status": "completed", "user_name": "Test User",
            "guidance_text": '[{"ingredient": "Salicylic acid", "why": "Clears pores."}]',
            "result_details": '{"concern": false, "guidanceNote": "Use a gentle cleanser.", '
                              '"skincareTips": ["Avoid squeezing."], "symptoms": {"change": "Stable"}}',
            "image_url": "https://res.cloudinary.com/demo/image/authenticated/v1/skinwise/scans/analysis-86.jpg",
            "scan_photos_private": 0,
        }
        scan.update(scan_overrides)
        cursor.fetchone.return_value = scan
        cursor.fetchall.side_effect = [
            [{"prediction": "Blackheads", "confidence": 0.83, "is_uncertain": 0}],
            [{"quality_passed": 1}],
        ]
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            return admin_api.fetch_scan_detail(86)

    def test_scan_detail_returns_selected_result_guidance_and_photo_status(self):
        detail = self.scan_detail()
        self.assertEqual(detail["scan"]["model_name"], "skin_cosmetic_model.keras")
        self.assertEqual(detail["results"], [{"prediction": "Blackheads", "confidence": 0.83, "is_uncertain": 0}])
        self.assertEqual(detail["guidance"]["ingredients"], [{"ingredient": "Salicylic acid", "why": "Clears pores."}])
        self.assertEqual(detail["guidance"]["guidance_note"], "Use a gentle cleanser.")
        self.assertTrue(detail["guidance"]["saved_by_user"])
        self.assertEqual(detail["scan"]["photo_status"], "available")
        self.assertNotIn("image_url", detail["scan"])

    def test_scan_detail_hides_private_or_missing_photos(self):
        self.assertEqual(self.scan_detail(scan_photos_private=1)["scan"]["photo_status"], "private")
        self.assertEqual(self.scan_detail(image_url=None)["scan"]["photo_status"], "none")
        unsaved = self.scan_detail(result_details=None, guidance_text=None)
        self.assertFalse(unsaved["guidance"]["saved_by_user"])
        self.assertEqual(unsaved["guidance"]["ingredients"], [])

    def test_scan_results_summarize_one_type(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        now = admin_api.datetime.now(admin_api.timezone.utc).replace(tzinfo=None)
        old = now.replace(year=now.year - 1)
        scan = {"user_id": 7, "user_name": "Test User", "image_url": "https://res.cloudinary.com/x.jpg",
                "scan_photos_private": 0, "is_uncertain": 0}
        cursor.fetchall.side_effect = [
            [{"analysis_type": "skincare", "total": 3}, {"analysis_type": "hair", "total": 1}],
            [
                {**scan, "analysis_id": 3, "created_at": now, "result_label": "Blackheads",
                 "result_confidence": 0.8, "result_details": '{"concern": true}'},
                {**scan, "analysis_id": 2, "created_at": now, "result_label": "Blackheads",
                 "result_confidence": 0.6, "result_details": None, "scan_photos_private": 1},
                {**scan, "analysis_id": 1, "created_at": old, "result_label": "Redness",
                 "result_confidence": 0.7, "result_details": None, "image_url": None, "is_uncertain": 1},
            ],
        ]
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            data = admin_api.fetch_scan_results("skincare")
        self.assertEqual(data["types"], [
            {"type": "skincare", "total": 3}, {"type": "condition", "total": 0},
            {"type": "hair", "total": 1}, {"type": "nail", "total": 0},
        ])
        summary = data["summary"]
        self.assertEqual((summary["total"], summary["last_30_days"], summary["review_flagged"],
                          summary["uncertain"], summary["photos_available"], summary["photos_private"]),
                         (3, 2, 1, 1, 1, 1))
        self.assertAlmostEqual(summary["average_confidence"], 0.7)
        self.assertEqual(len(data["daily"]), 30)
        self.assertEqual(data["daily"][-1]["total"], 2)
        self.assertEqual([(r["label"], r["total"]) for r in data["results"]], [("Blackheads", 2), ("Redness", 1)])
        self.assertAlmostEqual(data["results"][0]["average_confidence"], 0.7)
        self.assertEqual([s["photo_status"] for s in data["scans"]], ["available", "private", "none"])
        self.assertNotIn("image_url", data["scans"][0])
        self.assertEqual(cursor.execute.call_args.args[1], ("skincare",))

    def test_private_scan_photo_is_never_fetched(self):
        with patch.object(admin_api, "fetch_scan_photo_source",
                          return_value={"image_url": "https://res.cloudinary.com/x.jpg", "scan_photos_private": 1}), \
             patch.object(admin_api, "fetch_scan_image") as fetch_image:
            with self.assertRaises(HTTPException) as raised:
                admin_api.admin_scan_photo(86, admin={"user_id": 1})
        self.assertEqual(raised.exception.status_code, 404)
        fetch_image.assert_not_called()

    def test_scan_photo_view_is_streamed_and_audited(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "fetch_scan_photo_source",
                          return_value={"image_url": "https://res.cloudinary.com/x.jpg", "scan_photos_private": 0}), \
             patch.object(admin_api, "fetch_scan_image", return_value=(b"jpeg-bytes", "image/jpeg")), \
             patch.object(admin_api, "database_connection", return_value=context):
            response = admin_api.admin_scan_photo(86, admin={"user_id": 1})
        self.assertEqual(response.body, b"jpeg-bytes")
        self.assertEqual(response.media_type, "image/jpeg")
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertEqual(cursor.execute.call_args.args[1][:4], (1, "scan_photo_viewed", "skin_analysis", 86))
        connection.commit.assert_called_once()

    def test_system_logs_combine_staff_changes_and_login_attempts(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.side_effect = [
            [{
                "log_id": 8,
                "action": "user_suspended",
                "target_type": "user",
                "target_id": 7,
                "details": {"account_status": "suspended"},
                "created_at": "2026-12-01T10:00:00",
                "actor_name": "Admin",
                "actor_email": "admin@example.com",
                "actor_role": "admin",
            }],
            [{
                "log_id": 2,
                "result": "failure",
                "failure_reason": "invalid_credentials",
                "created_at": "2026-12-01T11:00:00",
                "actor_name": "Unknown account",
                "actor_email": None,
                "actor_role": None,
            }],
        ]
        context = MagicMock()
        context.__enter__.return_value = connection

        with patch.object(admin_api, "database_connection", return_value=context):
            logs = admin_api.fetch_admin_logs()

        self.assertEqual([log["source"] for log in logs], ["login", "staff"])
        self.assertEqual(logs[0]["actor_name"], "Unknown account")
        self.assertIsNone(logs[0]["actor_email"])
        self.assertEqual(logs[0]["failure_reason"], "invalid_credentials")
        self.assertEqual(logs[1]["result"], "recorded")
        self.assertIn("u.email AS actor_email", cursor.execute.call_args_list[1].args[0])
        self.assertNotIn("attempted_email", cursor.execute.call_args_list[1].args[0])

    def test_admin_user_list_excludes_admins(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertEqual(admin_api.fetch_admin_users(), [])
        self.assertIn("WHERE u.role = 'user'", cursor.execute.call_args.args[0])

    def test_admin_overview_counts_regular_users(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.side_effect = [
            {"total_users": 4, "active_users": 3, "suspended_users": 1},
            {"total_products": 0, "active_products": 0},
            {"total_scans": 0, "scans_this_month": 0, "scans_last_month": 0,
             "completed_scans": 0, "failed_scans": 0, "average_processing_seconds": None},
            {"monthly_active_users": 0},
            {"pending_reports": 0},
            {"pending_review_reports": 0},
            {"open_issues": 0},
        ]
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "_week_activity", return_value=[]):
            overview = admin_api.fetch_admin_overview()

        self.assertEqual(overview["users"], {
            "total_users": 4,
            "active_users": 3,
            "suspended_users": 1,
        })
        user_query = cursor.execute.call_args_list[0].args[0]
        self.assertIn("SUM(role = 'user')", user_query)
        self.assertNotIn("moderator", user_query)
        issue_query = cursor.execute.call_args_list[6].args[0]
        self.assertIn("NOT IN ('reviewed', 'resolved')", issue_query)
        scan_query = cursor.execute.call_args_list[2].args[0]
        self.assertIn("NOT EXISTS", scan_query)

    def test_reviews_use_inclusive_dates_and_newest_first_order(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"total": 1}
        cursor.fetchall.return_value = [{
            "review_id": 9,
            "rating": 5,
            "review_text": "Great",
            "status": "approved",
            "created_at": datetime(2026, 11, 18, 12, 30),
            "reviewer_name": "Reviewer",
            "product_name": "Product",
        }]
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            reviews, total = admin_api.fetch_product_reviews(
                2, 5, date(2026, 11, 1), date(2026, 11, 18)
            )
        query = cursor.execute.call_args_list[1].args[0]
        self.assertIn("ORDER BY r.created_at DESC, r.review_id DESC", query)
        self.assertEqual(cursor.execute.call_args_list[1].args[1], [
            date(2026, 11, 1), date(2026, 11, 18), 5, 5
        ])
        self.assertEqual(total, 1)
        self.assertEqual(reviews[0]["rating"], 5)
        self.assertEqual(reviews[0]["created_at"], "2026-11-18T12:30:00")

    def test_all_reviews_filter_omits_status_where_clause(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"total": 0}
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            reviews, total = admin_api.fetch_product_reviews(1, 10, None, None, "all")
        query = cursor.execute.call_args_list[0].args[0]
        self.assertNotIn(" WHERE ", query)
        self.assertEqual((reviews, total), ([], 0))

    def test_reviews_can_be_filtered_by_product_id(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"total": 0}
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            admin_api.fetch_product_reviews(1, 10, None, None, "public", 42)

        count_query = cursor.execute.call_args_list[0]
        page_query = cursor.execute.call_args_list[1]
        self.assertIn("r.product_id = %s", count_query.args[0])
        self.assertEqual(count_query.args[1], [42])
        self.assertEqual(page_query.args[1], [42, 10, 0])

    def test_reviews_can_be_filtered_by_product_id(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"total": 1}
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            admin_api.fetch_product_reviews(1, 10, None, None, "public", 42)

        count_query = cursor.execute.call_args_list[0]
        page_query = cursor.execute.call_args_list[1]
        self.assertIn("r.product_id = %s", count_query.args[0])
        self.assertEqual(count_query.args[1], [42])
        self.assertEqual(page_query.args[1], [42, 10, 0])

    def test_reviews_can_be_filtered_by_product_name_prefix(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"total": 0}
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            admin_api.fetch_product_reviews(
                1, 10, None, None, "public", product_name="  Moisturizer  "
            )

        count_query = cursor.execute.call_args_list[0]
        page_query = cursor.execute.call_args_list[1]
        self.assertIn("p_filter.product_name) LIKE %s", count_query.args[0])
        self.assertEqual(count_query.args[1], ["moisturizer%"])
        self.assertEqual(page_query.args[1], ["moisturizer%", 10, 0])

    def test_hiding_a_review_records_its_previous_status(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"status": "approved"}
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertTrue(admin_api.hide_product_review(11, 42, "Spam or advertising"))
        # The live schema has no review_moderations table; staff_audit_logs is the history.
        self.assertFalse(any("review_moderations" in c.args[0] for c in cursor.execute.call_args_list))
        reports_call = cursor.execute.call_args_list[2]
        self.assertIn("UPDATE review_reports SET status = 'resolved'", reports_call.args[0])
        self.assertIn("status = 'pending'", reports_call.args[0])
        self.assertEqual(reports_call.args[1], (11,))
        audit_call = cursor.execute.call_args_list[-1]
        self.assertIn("staff_audit_logs", audit_call.args[0])
        self.assertEqual(
            audit_call.args[1][-1],
            '{"previous_status": "approved", "reason": "Spam or advertising", "resolved_reports": 1}',
        )
        connection.commit.assert_called_once()

    def test_review_hide_reason_is_limited_to_policy_categories(self):
        request = admin_api.ReviewHideRequest(reason="Spam or advertising")
        self.assertEqual(request.reason, "Spam or advertising")
        with self.assertRaises(ValidationError):
            admin_api.ReviewHideRequest(reason="Low rating")

    def test_restoring_a_review_returns_it_to_its_previous_status(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.side_effect = [
            {"status": "hidden"},
            {"details": {"previous_status": "approved"}},
        ]
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertTrue(admin_api.restore_product_review(11, 42))
        update_call = cursor.execute.call_args_list[2]
        self.assertIn("UPDATE product_reviews SET status = %s", update_call.args[0])
        self.assertEqual(update_call.args[1], ("approved", 11))
        connection.commit.assert_called_once()

    def test_issue_follow_up_status_and_note_are_audited(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"image_id": 9}
        context = MagicMock()
        context.__enter__.return_value = connection
        update = admin_api.IssueUpdate(
            status="waiting_user",
            note="Asked user through support to upload a clearer photo.",
        )

        with patch.object(admin_api, "database_connection", return_value=context):
            result = admin_api.admin_update_issue(
                update,
                issue_type="image",
                target_id=9,
                admin={"user_id": 42},
            )

        audit_call = cursor.execute.call_args_list[-1]
        self.assertIn("staff_audit_logs", audit_call.args[0])
        self.assertEqual(
            audit_call.args[1][-1],
            '{"status": "waiting_user", "note": "Asked user through support to upload a clearer photo."}',
        )
        self.assertEqual(result["status"], "waiting_user")
        self.assertEqual(result["note"], update.note)
        connection.commit.assert_called_once()

    def test_issue_follow_up_rejects_a_blank_note(self):
        update = admin_api.IssueUpdate(status="investigating", note=" ")
        with self.assertRaises(HTTPException) as raised:
            admin_api.admin_update_issue(
                update,
                issue_type="analysis",
                target_id=12,
                admin={"user_id": 42},
            )
        self.assertEqual(raised.exception.status_code, 422)

    def _patch_user(self, status, execute_side_effect=None):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"role": "user"}
        if execute_side_effect:
            cursor.execute.side_effect = execute_side_effect
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context), \
                patch.object(admin_api, "write_audit_log") as audit:
            result = admin_api.admin_update_user(
                admin_api.UserUpdate(account_status=status), user_id=9, admin={"user_id": 1})
        return result, cursor, audit

    def test_admin_can_ban_a_user(self):
        result, cursor, audit = self._patch_user("banned")
        self.assertEqual(result, {"user_id": 9})
        statements = [call.args for call in cursor.execute.call_args_list]
        self.assertIn(("UPDATE users SET account_status = %s WHERE user_id = %s", ["banned", 9]), statements)
        self.assertTrue(any(sql.startswith("UPDATE user_sessions SET revoked_at") and params == (9,)
                            for sql, params in statements))
        self.assertEqual(audit.call_args.args[-1], {"account_status": "banned"})

    def test_unban_does_not_touch_sessions(self):
        _, cursor, _ = self._patch_user("active")
        self.assertFalse(any("user_sessions" in call.args[0] for call in cursor.execute.call_args_list))

    def test_suspend_is_no_longer_an_admin_action(self):
        with self.assertRaises(ValidationError):
            admin_api.UserUpdate(account_status="suspended")

    def test_ban_before_migration_explains_the_missing_database_update(self):
        def execute(sql, params=None):
            if sql.startswith("UPDATE"):
                raise Exception(1265, "Data truncated for column 'account_status'")
        with self.assertRaises(HTTPException) as raised:
            self._patch_user("banned", execute)
        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("003_ban_status.sql", raised.exception.detail)

    def test_unknown_account_status_is_rejected(self):
        with self.assertRaises(ValidationError):
            admin_api.UserUpdate(account_status="deleted")

    def test_user_roles_can_no_longer_be_changed(self):
        with self.assertRaises(ValidationError):
            admin_api.UserUpdate(role="moderator")

    def test_product_image_path_rejects_executable_schemes(self):
        self.assertEqual(
            admin_api.validate_product_image_path("../images/product.jpg"),
            "../images/product.jpg",
        )
        self.assertEqual(
            admin_api.validate_product_image_path("https://example.com/product.jpg"),
            "https://example.com/product.jpg",
        )
        with self.assertRaises(HTTPException) as raised:
            admin_api.validate_product_image_path("javascript:alert(1)")
        self.assertEqual(raised.exception.status_code, 422)

    def test_product_creation_requires_a_nonblank_category(self):
        with self.assertRaises(ValidationError):
            admin_api.ProductCreate(product_name="Hydra Barrier Cream")

        with self.assertRaises(HTTPException) as raised:
            admin_api.admin_create_product(
                admin_api.ProductCreate(product_name="Hydra Barrier Cream", category="  "),
                {"user_id": 42},
            )
        self.assertEqual(raised.exception.status_code, 422)

    def test_product_models_reject_unsupported_price_fields(self):
        with self.assertRaises(ValidationError):
            admin_api.ProductCreate(
                product_name="Hydra Barrier Cream",
                category="Moisturizer",
                price=24,
            )
        with self.assertRaises(ValidationError):
            admin_api.ProductUpdate(price=24)

    def test_product_creation_saves_category_id_and_catalog_fields(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"category_id": 25}
        cursor.lastrowid = 17
        context = MagicMock()
        context.__enter__.return_value = connection
        product = admin_api.ProductCreate(
            product_name="Hydra Barrier Cream",
            brand="  Skinwise Labs  ",
            category=" Moisturizer ",
            ingredients="Water, glycerin",
            key_ingredients="Niacinamide, Ceramides\nZinc PCA",
        )

        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "write_audit_log"):
            result = admin_api.admin_create_product(product, {"user_id": 42})

        self.assertEqual(result, {"product_id": 17})
        self.assertIn(
            "WHERE LOWER(TRIM(category_name)) = LOWER(TRIM(%s))",
            cursor.execute.call_args_list[0].args[0],
        )
        insert_call = cursor.execute.call_args_list[1]
        self.assertIn("category_id, description, full_ingredients", insert_call.args[0])
        self.assertIn("key_ingredients, image_path", insert_call.args[0])
        self.assertEqual(insert_call.args[1], (
            "Hydra Barrier Cream",
            "Skinwise Labs",
            25,
            None,
            "Water, glycerin",
            '["Niacinamide", "Ceramides", "Zinc PCA"]',
            None,
        ))
        connection.commit.assert_called_once()

    def test_product_brand_can_be_changed_with_a_partial_update(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "write_audit_log"):
            result = admin_api.admin_update_product(
                admin_api.ProductUpdate(brand="  Skinwise Labs  "),
                product_id=15,
                admin={"user_id": 42},
            )

        self.assertEqual(result, {"product_id": 15})
        cursor.execute.assert_called_once_with(
            "UPDATE products SET brand = %s WHERE product_id = %s",
            ["Skinwise Labs", 15],
        )
        connection.commit.assert_called_once()

    def test_key_ingredients_can_be_changed_with_a_partial_update(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "write_audit_log"):
            result = admin_api.admin_update_product(
                admin_api.ProductUpdate(key_ingredients=["  Niacinamide  ", "Ceramides"]),
                product_id=15,
                admin={"user_id": 42},
            )

        self.assertEqual(result, {"product_id": 15})
        cursor.execute.assert_called_once_with(
            "UPDATE products SET key_ingredients = %s WHERE product_id = %s",
            ['["Niacinamide", "Ceramides"]', 15],
        )
        connection.commit.assert_called_once()

    def test_product_upload_detects_supported_formats_from_file_content(self):
        self.assertEqual(
            admin_api.validate_product_image_content("application/octet-stream", image_bytes("JPEG")),
            "jpg",
        )
        self.assertEqual(
            admin_api.validate_product_image_content("image/jpeg", image_bytes("PNG")),
            "png",
        )
        self.assertEqual(
            admin_api.validate_product_image_content("image/png", image_bytes("WEBP")),
            "webp",
        )
        with self.assertRaises(HTTPException) as raised:
            admin_api.validate_product_image_content("image/png", b"not an image")
        self.assertEqual(raised.exception.status_code, 422)

    def test_product_image_upload_returns_cloudinary_url(self):
        image_data = image_bytes("PNG")
        upload = UploadFile(
            file=io.BytesIO(image_data),
            filename="product.png",
            headers=Headers({"content-type": "image/png"}),
        )
        cloudinary_response = MagicMock()
        cloudinary_response.__enter__.return_value.read.return_value = json.dumps({
            "secure_url": "https://res.cloudinary.com/demo/image/upload/v1/skinwise/products/product-test.png",
        }).encode()
        with patch.object(
            admin_api, "_cloudinary_settings", return_value=("demo", "key", "secret")
        ), patch.object(
            admin_api.urllib.request, "urlopen", return_value=cloudinary_response
        ) as urlopen:
            response = asyncio.run(
                admin_api.admin_upload_product_image(upload, {"user_id": 42})
            )

        self.assertEqual(
            response["image_path"],
            "https://res.cloudinary.com/demo/image/upload/v1/skinwise/products/product-test.png",
        )
        request = urlopen.call_args.args[0]
        self.assertEqual(request.get_method(), "POST")
        self.assertIn("folder=skinwise%2Fproducts", request.data.decode("ascii"))

    def test_product_image_upload_requires_cloudinary_configuration(self):
        image_data = image_bytes("PNG")
        upload = UploadFile(
            file=io.BytesIO(image_data),
            filename="product.png",
            headers=Headers({"content-type": "image/png"}),
        )
        with patch.object(admin_api, "_cloudinary_settings", return_value=None):
            with self.assertRaises(HTTPException) as raised:
                asyncio.run(admin_api.admin_upload_product_image(upload, {"user_id": 42}))

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("Cloudinary", raised.exception.detail)

    def test_product_active_status_can_be_changed_with_a_partial_update(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "write_audit_log") as write_audit_log:
            result = admin_api.admin_update_product(
                admin_api.ProductUpdate(is_active=False),
                product_id=15,
                admin={"user_id": 42},
            )

        self.assertEqual(result, {"product_id": 15})
        cursor.execute.assert_called_once_with(
            "UPDATE products SET is_active = %s WHERE product_id = %s",
            [False, 15],
        )
        write_audit_log.assert_called_once()
        connection.commit.assert_called_once()

    def test_product_category_can_be_changed_with_a_partial_update(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"category_id": 31}
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "write_audit_log"):
            result = admin_api.admin_update_product(
                admin_api.ProductUpdate(category=" Treatment "),
                product_id=15,
                admin={"user_id": 42},
            )

        self.assertEqual(result, {"product_id": 15})
        self.assertIn("SELECT category_id FROM product_categories", cursor.execute.call_args_list[0].args[0])
        self.assertEqual(
            cursor.execute.call_args_list[1],
            call("UPDATE products SET category_id = %s WHERE product_id = %s", [31, 15]),
        )
        connection.commit.assert_called_once()

    def test_product_update_rejects_unknown_category(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = None
        context = MagicMock()
        context.__enter__.return_value = connection

        with patch.object(admin_api, "database_connection", return_value=context):
            with self.assertRaises(HTTPException) as raised:
                admin_api.admin_update_product(
                    admin_api.ProductUpdate(category="Unknown"),
                    product_id=15,
                    admin={"user_id": 42},
                )

        self.assertEqual(raised.exception.status_code, 422)
        self.assertEqual(cursor.execute.call_count, 1)
        connection.commit.assert_not_called()

    def test_admin_product_query_uses_the_normalized_catalog_schema(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection

        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertEqual(admin_api.fetch_admin_products(), [])

        query = cursor.execute.call_args.args[0]
        self.assertIn("c.category_name AS category", query)
        self.assertIn("p.category_id", query)
        self.assertIn("p.full_ingredients", query)
        self.assertIn("CAST(p.key_ingredients AS CHAR) AS key_ingredients", query)
        self.assertNotIn("p.price", query)
        self.assertNotIn("p.currency", query)

    def test_product_category_update_rejects_blank_name(self):
        with self.assertRaises(HTTPException) as raised:
            admin_api.admin_update_product(
                admin_api.ProductUpdate(category="  "),
                product_id=15,
                admin={"user_id": 42},
            )

        self.assertEqual(raised.exception.status_code, 422)

    def test_admin_product_categories_are_loaded_from_database(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = [{"category_name": "Moisturizer"}]
        context = MagicMock()
        context.__enter__.return_value = connection

        with patch.object(admin_api, "database_connection", return_value=context):
            result = admin_api.admin_product_categories({"user_id": 42})

        self.assertEqual(result, {"categories": [{"category_name": "Moisturizer"}]})
        cursor.execute.assert_called_once_with(
            "SELECT category_name FROM product_categories ORDER BY category_name"
        )

    def test_admin_product_category_sync_trims_and_deduplicates_before_insert(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = [
            {"category_name": "Moisturizer"},
            {"category_name": "Treatment"},
        ]
        context = MagicMock()
        context.__enter__.return_value = connection
        request = admin_api.ProductCategorySync(
            categories=[" Moisturizer ", " Treatment ", "treatment"]
        )

        with patch.object(admin_api, "database_connection", return_value=context):
            result = admin_api.admin_sync_product_categories(request, {"user_id": 42})

        self.assertEqual(
            result,
            {"categories": [{"category_name": "Moisturizer"}, {"category_name": "Treatment"}]},
        )
        self.assertEqual(
            cursor.execute.call_args_list,
            [
                call(
                    "INSERT IGNORE INTO product_categories (category_name) VALUES (%s)",
                    ("Moisturizer",),
                ),
                call(
                    "INSERT IGNORE INTO product_categories (category_name) VALUES (%s)",
                    ("Treatment",),
                ),
                call("SELECT category_name FROM product_categories ORDER BY category_name"),
            ],
        )
        connection.commit.assert_called_once()

    def test_admin_product_category_sync_rejects_blank_names(self):
        request = admin_api.ProductCategorySync(categories=["  "])
        with self.assertRaises(HTTPException) as raised:
            admin_api.admin_sync_product_categories(request, {"user_id": 42})

        self.assertEqual(raised.exception.status_code, 422)

    def test_admin_doctors_are_loaded_from_database(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = [{"doctor_id": 41, "display_name": "Dr. Example"}]
        context = MagicMock()
        context.__enter__.return_value = connection

        with patch.object(admin_api, "database_connection", return_value=context):
            result = admin_api.admin_doctors({"user_id": 42})

        self.assertEqual(result, {"doctors": [{"doctor_id": 41, "display_name": "Dr. Example"}]})
        self.assertIn("FROM doctors ORDER BY display_name, doctor_id", cursor.execute.call_args.args[0])

    def test_admin_doctor_creation_saves_database_fields(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.lastrowid = 41
        context = MagicMock()
        context.__enter__.return_value = connection
        doctor = admin_api.DoctorCreate(
            display_name=" Dr. Example ",
            specialties=" Dermatology · Acne ",
            clinic_name=" Example Clinic ",
            city=" Yangon ",
            address=" 10 Main Road ",
        )

        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "write_audit_log"):
            result = admin_api.admin_create_doctor(doctor, {"user_id": 42})

        self.assertEqual(result, {"doctor_id": 41})
        insert_call = cursor.execute.call_args
        self.assertIn("INSERT INTO doctors", insert_call.args[0])
        self.assertEqual(insert_call.args[1][0], "Dr. Example")
        self.assertEqual(insert_call.args[1][1], "Dermatology · Acne")
        connection.commit.assert_called_once()

    def test_admin_doctor_update_is_partial_and_trimmed(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"doctor_id": 41}
        context = MagicMock()
        context.__enter__.return_value = connection

        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "write_audit_log"):
            result = admin_api.admin_update_doctor(
                admin_api.DoctorUpdate(city=" Mandalay "),
                doctor_id=41,
                admin={"user_id": 42},
            )

        self.assertEqual(result, {"doctor_id": 41})
        cursor.execute.assert_any_call(
            "UPDATE doctors SET city = %s WHERE doctor_id = %s",
            ("Mandalay", 41),
        )
        connection.commit.assert_called_once()

    def test_admin_doctor_update_rejects_blank_required_values(self):
        with self.assertRaises(HTTPException) as raised:
            admin_api.admin_update_doctor(
                admin_api.DoctorUpdate(city="  "),
                doctor_id=41,
                admin={"user_id": 42},
            )

        self.assertEqual(raised.exception.status_code, 422)

    def test_admin_doctor_delete_removes_row_and_audits_it(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"display_name": "Dr. Example"}
        context = MagicMock()
        context.__enter__.return_value = connection

        with patch.object(admin_api, "database_connection", return_value=context), \
             patch.object(admin_api, "write_audit_log") as write_audit_log:
            result = admin_api.admin_delete_doctor(41, {"user_id": 42})

        self.assertEqual(result, {"doctor_id": 41})
        cursor.execute.assert_any_call("DELETE FROM doctors WHERE doctor_id = %s", (41,))
        write_audit_log.assert_called_once()
        connection.commit.assert_called_once()


if __name__ == "__main__":
    unittest.main()
