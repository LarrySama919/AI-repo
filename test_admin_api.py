"""Offline tests: python -m unittest test_admin_api -v."""

import asyncio
import io
import tempfile
import unittest
from datetime import date, datetime
from pathlib import Path
from unittest.mock import MagicMock, call, patch

from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError
from starlette.datastructures import Headers, UploadFile

import admin_api
import database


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
        latest_query = cursor.execute.call_args_list[2].args[0]
        self.assertNotIn("guidance_text", latest_query)
        self.assertNotIn("guidance_text", summary["latest"])

    def test_moderator_role_is_read_from_database(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {
            "user_id": 42, "role": "moderator", "account_status": "active"
        }
        context = MagicMock()
        context.__enter__.return_value = connection
        credentials = HTTPAuthorizationCredentials(scheme="Bearer", credentials="signed-token")
        with patch.object(admin_api, "verify_access_token", return_value={"sub": "42"}), \
             patch.object(admin_api, "database_connection", return_value=context):
            self.assertEqual(admin_api.require_moderator(credentials)["role"], "moderator")

    def test_admin_token_cannot_use_moderator_only_routes(self):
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
            with self.assertRaises(HTTPException) as raised:
                admin_api.require_moderator(credentials)
        self.assertEqual(raised.exception.status_code, 403)

    def test_moderator_cannot_change_staff_account_status(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"role": "moderator", "account_status": "active"}
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            with self.assertRaises(HTTPException) as raised:
                admin_api.update_moderator_user(
                    7,
                    admin_api.ModeratorUserUpdate(account_status="suspended"),
                    42,
                )
        self.assertEqual(raised.exception.status_code, 403)
        self.assertEqual(cursor.execute.call_count, 1)

    def test_moderator_can_suspend_a_regular_user_and_audit_it(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"role": "user", "account_status": "active"}
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            result = admin_api.update_moderator_user(
                7,
                admin_api.ModeratorUserUpdate(account_status="suspended"),
                42,
            )
        self.assertEqual(result, {"user_id": 7, "account_status": "suspended"})
        update_call = cursor.execute.call_args_list[1]
        self.assertIn("UPDATE users SET account_status", update_call.args[0])
        audit_call = cursor.execute.call_args_list[2]
        self.assertIn("staff_audit_logs", audit_call.args[0])
        self.assertEqual(audit_call.args[1][1], "user_suspended")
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
                "actor_name": "Moderator",
                "actor_email": "mod@example.com",
                "actor_role": "moderator",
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

    def test_moderator_user_list_excludes_staff_roles(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertEqual(admin_api.fetch_moderator_users(), [])
        self.assertIn("WHERE u.role = 'user'", cursor.execute.call_args.args[0])

    def test_admin_user_list_excludes_admins_and_moderators(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertEqual(admin_api.fetch_admin_users(), [])
        self.assertIn("WHERE u.role = 'user'", cursor.execute.call_args.args[0])

    def test_admin_moderator_list_excludes_users_and_admins(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertEqual(admin_api.fetch_admin_moderators(), [])
        self.assertIn("WHERE u.role = 'moderator'", cursor.execute.call_args.args[0])

    def test_admin_overview_counts_users_and_moderators_separately(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.side_effect = [
            {"total_users": 4, "active_users": 3, "suspended_users": 1, "moderators": 2},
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
            "moderators": 2,
        })
        user_query = cursor.execute.call_args_list[0].args[0]
        self.assertIn("SUM(role = 'user')", user_query)
        self.assertIn("SUM(role = 'moderator')", user_query)
        issue_query = cursor.execute.call_args_list[6].args[0]
        self.assertIn("NOT IN ('reviewed', 'resolved')", issue_query)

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

    def test_hiding_a_review_records_its_previous_status(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchone.return_value = {"status": "approved"}
        cursor.rowcount = 1
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(admin_api, "database_connection", return_value=context):
            self.assertTrue(admin_api.hide_product_review(11, 42, "Spam or advertising"))
        moderation_call = cursor.execute.call_args_list[2]
        self.assertIn("review_moderations", moderation_call.args[0])
        self.assertEqual(moderation_call.args[1][-1], "Spam or advertising")
        audit_call = cursor.execute.call_args_list[-1]
        self.assertIn("staff_audit_logs", audit_call.args[0])
        self.assertEqual(
            audit_call.args[1][-1],
            '{"previous_status": "approved", "reason": "Spam or advertising"}',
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

    def test_admin_cannot_change_own_account_role(self):
        with self.assertRaises(HTTPException) as raised:
            admin_api.admin_update_user(
                admin_api.UserUpdate(role="moderator"),
                user_id=42,
                admin={"user_id": 42},
            )
        self.assertEqual(raised.exception.status_code, 403)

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
            category=" Moisturizer ",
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
        self.assertIn("category_id, description, full_ingredients, image_path", insert_call.args[0])
        self.assertEqual(insert_call.args[1], (
            "Hydra Barrier Cream", None, 25, None, None, None
        ))
        connection.commit.assert_called_once()

    def test_product_upload_accepts_supported_image_signatures(self):
        self.assertEqual(
            admin_api.validate_product_image_content("image/jpeg", b"\xff\xd8\xffdata"),
            "jpg",
        )
        self.assertEqual(
            admin_api.validate_product_image_content("image/png", b"\x89PNG\r\n\x1a\ndata"),
            "png",
        )
        self.assertEqual(
            admin_api.validate_product_image_content("image/webp", b"RIFFxxxxWEBPdata"),
            "webp",
        )
        with self.assertRaises(HTTPException) as raised:
            admin_api.validate_product_image_content("image/png", b"not an image")
        self.assertEqual(raised.exception.status_code, 422)

    def test_product_image_upload_saves_under_static_frontend_path(self):
        image_data = b"\x89PNG\r\n\x1a\nvalid-test-content"
        upload = UploadFile(
            file=io.BytesIO(image_data),
            filename="product.png",
            headers=Headers({"content-type": "image/png"}),
        )
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(admin_api, "product_image_directory", Path(directory)):
                response = asyncio.run(
                    admin_api.admin_upload_product_image(upload, {"user_id": 42})
                )
            filename = response["image_path"].rsplit("/", 1)[-1]
            self.assertTrue(response["image_path"].startswith("/frontend/Admin/uploads/"))
            self.assertEqual((Path(directory) / filename).read_bytes(), image_data)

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
