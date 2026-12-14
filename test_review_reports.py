"""User review reports and admin moderation against a SQLite stand-in for TiDB.

Run: python -m unittest test_review_reports -v
"""
import hashlib
import sqlite3
import typing
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError

import admin_api
import user_api
from test_user_api import Connection, Cursor, bearer


class RowCountCursor(Cursor):
    @property
    def rowcount(self):
        return self.cur.rowcount


class RowCountConnection(Connection):
    def cursor(self):
        return RowCountCursor(self.db)


class ReviewReportTests(unittest.TestCase):
    def setUp(self):
        sqlite3.register_adapter(datetime, lambda v: v.isoformat(" "))
        sqlite3.register_converter("timestamp", lambda b: datetime.fromisoformat(b.decode()))
        self.db = sqlite3.connect(":memory:", detect_types=sqlite3.PARSE_DECLTYPES)
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
        CREATE TABLE users(user_id INTEGER PRIMARY KEY, full_name, email, role DEFAULT 'user',
            account_status DEFAULT 'active');
        CREATE TABLE user_sessions(user_id, token_hash BLOB, expires_at timestamp, revoked_at timestamp);
        CREATE TABLE products(product_id INTEGER PRIMARY KEY, product_name);
        CREATE TABLE product_reviews(review_id INTEGER PRIMARY KEY, product_id, user_id, rating,
            review_text, status DEFAULT 'approved', created_at timestamp DEFAULT CURRENT_TIMESTAMP);
        CREATE TABLE review_reports(report_id INTEGER PRIMARY KEY AUTOINCREMENT, review_id, reporter_id,
            reason, details, status DEFAULT 'pending', created_at timestamp, resolved_at timestamp,
            UNIQUE(review_id, reporter_id));
        -- Mirrors the live TiDB schema: there is no review_moderations table,
        -- so any write to it fails here just as it does in production.
        CREATE TABLE staff_audit_logs(log_id INTEGER PRIMARY KEY AUTOINCREMENT, actor_id, action,
            target_type, target_id, details, created_at timestamp DEFAULT CURRENT_TIMESTAMP);
        INSERT INTO users(user_id, full_name, email) VALUES
            (1, 'Author', 'a@example.com'), (2, 'Reader', 'b@example.com'), (3, 'Other', 'c@example.com');
        INSERT INTO users(user_id, full_name, email, role) VALUES (9, 'Staff', 's@example.com', 'admin');
        INSERT INTO products VALUES (5, 'Barrier Cream');
        INSERT INTO product_reviews(review_id, product_id, user_id, rating, review_text, status) VALUES
            (10, 5, 1, 1, 'Buy cheap pills at example dot com', 'approved'),
            (11, 5, 1, 4, 'Already hidden', 'hidden');
        """)
        future = user_api._utcnow() + timedelta(days=1)
        for user_id, token in ((1, "author"), (2, "reader"), (3, "other")):
            self.db.execute("INSERT INTO user_sessions VALUES (?, ?, ?, NULL)",
                            (user_id, hashlib.sha256(token.encode()).digest(), future))
        self.db.commit()
        self.enterContext(patch.object(user_api, "database_connection", self.connection))
        self.enterContext(patch.object(admin_api, "database_connection", self.connection))

    @contextmanager
    def connection(self, **_kwargs):
        yield RowCountConnection(self.db)

    def report(self, token="reader", review_id=10, reason="Spam or advertising", details=""):
        return user_api.report_product_review(
            review_id, user_api.ReviewReportCreate(reason=reason, details=details), bearer(token),
        )

    def assert_http(self, status, call):
        with self.assertRaises(HTTPException) as raised:
            call()
        self.assertEqual(raised.exception.status_code, status)

    def report_rows(self):
        return [dict(row) for row in self.db.execute(
            "SELECT review_id, reporter_id, reason, details, status FROM review_reports ORDER BY report_id")]

    def test_report_is_saved_and_shows_in_admin_queue(self):
        result = self.report(details="  Links to an outside shop.  ")
        self.assertEqual(result, {"report_id": 1, "review_id": 10, "status": "pending"})
        self.assertEqual(self.report_rows(), [{
            "review_id": 10, "reporter_id": 2, "reason": "Spam or advertising",
            "details": "Links to an outside shop.", "status": "pending",
        }])
        queue = admin_api.fetch_review_reports()
        self.assertEqual(len(queue), 1)
        self.assertEqual(
            {key: queue[0][key] for key in ("review_id", "reason", "status", "reporter_name",
                                            "reviewer_name", "product_name")},
            {"review_id": 10, "reason": "Spam or advertising", "status": "pending",
             "reporter_name": "Reader", "reviewer_name": "Author", "product_name": "Barrier Cream"},
        )

    def test_blank_details_are_stored_as_null(self):
        self.report(details="   ")
        self.assertIsNone(self.report_rows()[0]["details"])

    def test_users_cannot_report_their_own_review(self):
        self.assert_http(403, lambda: self.report(token="author"))
        self.assertEqual(self.report_rows(), [])

    def test_duplicate_pending_report_is_rejected(self):
        self.report()
        self.assert_http(409, lambda: self.report(reason="Private information"))
        rows = self.report_rows()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["reason"], "Spam or advertising")
        # A different user can still report the same review.
        self.report(token="other")
        self.assertEqual(len(self.report_rows()), 2)

    def test_closed_report_can_be_reopened_with_a_new_reason(self):
        self.report()
        self.db.execute("UPDATE review_reports SET status = 'dismissed', resolved_at = CURRENT_TIMESTAMP")
        result = self.report(reason="Private information", details="Shows a phone number.")
        self.assertEqual(result["report_id"], 1)
        row = self.db.execute("SELECT reason, details, status, resolved_at FROM review_reports").fetchone()
        self.assertEqual(tuple(row), ("Private information", "Shows a phone number.", "pending", None))

    def test_unique_key_race_is_reported_as_duplicate(self):
        original_execute = RowCountCursor.execute

        def execute(cursor, sql, args=()):
            # Another request inserts its report between our SELECT and INSERT.
            if sql.startswith("INSERT INTO review_reports"):
                cursor.cur.execute(
                    "INSERT INTO review_reports(review_id, reporter_id, reason, status) "
                    "VALUES (10, 2, 'Spam or advertising', 'pending')")
            return original_execute(cursor, sql, args)

        with patch.object(RowCountCursor, "execute", execute):
            self.assert_http(409, self.report)

    def test_hidden_missing_and_signed_out_cases(self):
        self.assert_http(404, lambda: self.report(review_id=11))
        self.assert_http(404, lambda: self.report(review_id=999))
        with self.assertRaises(HTTPException) as raised:
            user_api.report_product_review(
                10, user_api.ReviewReportCreate(reason="Spam or advertising"), "")
        self.assertEqual(raised.exception.status_code, 401)
        self.assertEqual(self.report_rows(), [])

    def test_report_reasons_match_admin_moderation_reasons(self):
        admin_reasons = typing.get_args(admin_api.ReviewHideRequest.model_fields["reason"].annotation)
        self.assertEqual(admin_reasons, user_api.REVIEW_REPORT_REASONS)
        with self.assertRaises(ValidationError):
            user_api.ReviewReportCreate(reason="I disagree with this rating")
        with self.assertRaises(ValidationError):
            user_api.ReviewReportCreate(reason="Spam or advertising", details="x" * 1001)

    def test_hiding_a_reported_review_resolves_open_reports(self):
        self.report()
        self.report(token="other", reason="Private information")
        self.db.execute("UPDATE review_reports SET status = 'dismissed' WHERE reporter_id = 3")
        self.db.commit()

        self.assertTrue(admin_api.hide_product_review(10, 9, "Spam or advertising"))

        self.assertEqual(
            self.db.execute("SELECT status FROM product_reviews WHERE review_id = 10").fetchone()[0], "hidden")
        statuses = {row["reporter_id"]: row["status"] for row in self.report_rows()}
        self.assertEqual(statuses, {2: "resolved", 3: "dismissed"})
        audit = self.db.execute("SELECT actor_id, action, target_id, details FROM staff_audit_logs").fetchone()
        self.assertEqual((audit["actor_id"], audit["action"], audit["target_id"]), (9, "product_review_hidden", 10))
        self.assertIn('"reason": "Spam or advertising"', audit["details"])
        self.assertIn('"resolved_reports": 1', audit["details"])

        # Once hidden, nobody else can report it.
        self.db.execute("DELETE FROM review_reports WHERE reporter_id = 3")
        self.assert_http(404, lambda: self.report(token="other"))

    def test_restore_returns_review_to_public_listing(self):
        self.assertTrue(admin_api.hide_product_review(10, 9, "Other clear rule violation"))
        self.assertTrue(admin_api.restore_product_review(10, 9))
        self.assertEqual(
            self.db.execute("SELECT status FROM product_reviews WHERE review_id = 10").fetchone()[0], "approved")
        actions = [row[0] for row in self.db.execute(
            "SELECT action FROM staff_audit_logs ORDER BY log_id")]
        self.assertEqual(actions, ["product_review_hidden", "product_review_restored"])
        # Restoring something that is not hidden is a no-op.
        self.assertFalse(admin_api.restore_product_review(10, 9))

    def update_report(self, status, report_id=1):
        return admin_api.admin_update_review_report(
            admin_api.ReviewReportUpdate(status=status), report_id=report_id,
            admin={"user_id": 9, "role": "admin"},
        )

    def report_state(self, report_id=1):
        row = self.db.execute(
            "SELECT status, resolved_at FROM review_reports WHERE report_id = ?", (report_id,)).fetchone()
        return row["status"], row["resolved_at"]

    def test_admin_can_resolve_a_report(self):
        self.report()
        self.assertEqual(self.update_report("resolved"), {"report_id": 1, "status": "resolved"})
        status, resolved_at = self.report_state()
        self.assertEqual(status, "resolved")
        self.assertIsNotNone(resolved_at)
        queue = admin_api.fetch_review_reports()
        self.assertEqual([r["status"] for r in queue if r["status"] == "pending"], [])
        self.assertIsNotNone(queue[0]["resolved_at"])
        audit = self.db.execute("SELECT actor_id, action, target_type, target_id, details FROM staff_audit_logs").fetchone()
        self.assertEqual(
            (audit["actor_id"], audit["action"], audit["target_type"], audit["target_id"]),
            (9, "review_report_status_changed", "review_report", 1),
        )
        self.assertEqual(
            audit["details"], '{"status": "resolved", "previous_status": "pending", "review_id": 10}')
        # Resolving a report leaves the review itself public.
        self.assertEqual(
            self.db.execute("SELECT status FROM product_reviews WHERE review_id = 10").fetchone()[0], "approved")

    def test_admin_can_dismiss_and_reopen_a_report(self):
        self.report()
        self.assertEqual(self.update_report("dismissed")["status"], "dismissed")
        status, resolved_at = self.report_state()
        self.assertEqual(status, "dismissed")
        self.assertIsNotNone(resolved_at)

        self.assertEqual(self.update_report("pending")["status"], "pending")
        self.assertEqual(self.report_state(), ("pending", None))
        # Reopened reports block a repeat report from the same user again.
        self.assert_http(409, self.report)

    def test_updating_a_missing_report_is_404(self):
        with self.assertRaises(HTTPException) as raised:
            self.update_report("resolved", report_id=404)
        self.assertEqual(raised.exception.status_code, 404)

    def test_report_status_update_rejects_unknown_values(self):
        with self.assertRaises(ValidationError):
            admin_api.ReviewReportUpdate(status="closed")


if __name__ == "__main__":
    unittest.main()
