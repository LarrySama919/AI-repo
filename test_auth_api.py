"""Exercise the auth routes with a local SQL store, a controlled clock and a mock mailbox."""
import os
import sqlite3
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta
from unittest.mock import patch

from fastapi import HTTPException
import auth_api as auth
from auth_api import send_code as original_send_code


class Cursor:
    def __init__(self, db):
        self.cur = db.cursor()

    def execute(self, sql, args=()):
        sql = sql.replace(" FOR UPDATE", "").replace("%s", "?")
        sql = sql.replace("UTC_TIMESTAMP() - INTERVAL 15 MINUTE", "cutoff()")
        self.cur.execute(sql, args)

    @property
    def lastrowid(self):
        return self.cur.lastrowid

    def fetchone(self):
        row = self.cur.fetchone()
        return dict(row) if row else None

    def fetchall(self):
        return [dict(row) for row in self.cur.fetchall()]


class AuthTests(unittest.TestCase):
    def setUp(self):
        self.clock = datetime(2026, 1, 1)
        sqlite3.register_adapter(datetime, lambda v: v.isoformat(" "))
        sqlite3.register_converter("timestamp", lambda b: datetime.fromisoformat(b.decode()))
        self.db = sqlite3.connect(":memory:", detect_types=sqlite3.PARSE_DECLTYPES)
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.create_function("clock", 0, lambda: self.clock.isoformat(" "))
        self.db.create_function("cutoff", 0, lambda: (self.clock-auth.WINDOW).isoformat(" "))
        self.db.executescript("""
        CREATE TABLE users(user_id INTEGER PRIMARY KEY,full_name,email UNIQUE,password_hash,
            role DEFAULT 'user',email_verified DEFAULT 0,account_status DEFAULT 'active');
        CREATE TABLE user_sessions(user_id, token_hash BLOB UNIQUE, device_label, remember_me,
            created_at timestamp, last_active_at timestamp, expires_at timestamp, revoked_at timestamp);
        CREATE TABLE otps(otp_id INTEGER PRIMARY KEY,user_id,email,otp_hash,action_type,is_used DEFAULT 0,
            attempt_count DEFAULT 0,resend_count,created_at timestamp,expires_at timestamp);
        CREATE TABLE login_logs(log_id INTEGER PRIMARY KEY,user_id,result,failure_reason,created_at timestamp DEFAULT (clock()));
        """)
        self.enterContext(patch.object(auth, "transaction", self.transaction))
        self.enterContext(patch.object(auth, "now", side_effect=lambda: self.clock))
        self.mail = self.enterContext(patch.object(auth, "send_code"))
        self.enterContext(patch.dict(os.environ, OTP_SECRET="test"*10, AUTH_TOKEN_SECRET="test"*12))
        self.req = auth.RegisterInput(full_name="Example",email="test@example.com",password="my test password")
        self.reg = auth.register(self.req)
        self.verify(self.reg)

    @contextmanager
    def transaction(self):
        with self.db:
            yield self.db, Cursor(self.db)

    def verify(self, challenge, code=None, password=None):
        return auth.verify(auth.VerifyInput(challenge=challenge["challenge"],
            code=code or self.mail.call_args.args[2], new_password=password), "Test browser")

    def test_login_issues_token_once_after_verification(self):
        challenge = auth.login(self.req)
        self.assertNotIn("access_token", challenge)
        self.assertIn("access_token", self.verify(challenge))
        with self.assertRaises(HTTPException):
            self.verify(challenge)
        self.assertEqual(self.db.execute("SELECT result FROM login_logs").fetchone()[0], "success")

    def test_remember_me_expiry_and_logout(self):
        for role, remembered, lifetime in (
            ("user", True, timedelta(days=7)), ("admin", False, timedelta(minutes=30)),
            ("moderator", False, timedelta(minutes=30)),
        ):
            with self.subTest(role=role):
                self.clock += timedelta(minutes=1)
                self.db.execute("UPDATE users SET role=?", (role,))
                challenge = auth.login(self.req)
                result = auth.verify(auth.VerifyInput(challenge=challenge["challenge"],
                    code=self.mail.call_args.args[2], remember_me=True), "Test browser")
                self.assertEqual(result["remember_me"], remembered)
                bearer = "Bearer " + result["access_token"]
                self.assertEqual(auth.current_session(bearer)["expires_at"], auth.iso(self.clock + lifetime))
                if remembered:
                    auth.logout(bearer)
                else:
                    self.clock += timedelta(minutes=29)
                    self.assertEqual(auth.current_session(bearer)["expires_at"], auth.iso(self.clock + lifetime))
                    self.clock += lifetime
                with self.assertRaises(HTTPException) as error:
                    auth.current_session(bearer)
                self.assertEqual(error.exception.status_code, 401)

    def test_three_mixed_failures_lock_for_full_window(self):
        wrong = auth.LoginInput(email=self.req.email,password="wrong")
        for _ in range(2):
            with self.assertRaises(HTTPException):
                auth.login(wrong)
        self.clock += timedelta(minutes=12)
        challenge = auth.login(self.req)
        wrong_code = "111111" if self.mail.call_args.args[2] != "111111" else "222222"
        with self.assertRaises(HTTPException) as caught:
            self.verify(challenge, wrong_code)
        self.assertEqual(caught.exception.status_code, 429)
        self.clock += timedelta(minutes=14,seconds=59)
        with self.assertRaises(HTTPException) as blocked:
            auth.login(self.req)
        self.assertEqual(blocked.exception.status_code, 429)
        self.clock += timedelta(seconds=1)
        self.assertIn("challenge", auth.login(self.req))

    def test_expiry_and_resend(self):
        old = auth.login(self.req)
        self.clock += timedelta(seconds=60)
        with self.assertRaisesRegex(HTTPException, "expired"):
            self.verify(old)
        new = auth.resend(auth.ChallengeInput(challenge=old["challenge"]))
        with self.assertRaises(HTTPException):
            self.verify(old)
        self.assertIn("access_token", self.verify(new))
        self.assertEqual([r[0] for r in self.db.execute("SELECT failure_reason FROM login_logs")], ["expired_otp",None])

    def test_password_reset_invalidates_pending_login(self):
        old = auth.login(self.req)
        reset = auth.forgot(self.req)
        self.verify(reset,password="another password")
        with self.assertRaises(HTTPException):
            self.verify(old)
        row = self.db.execute("SELECT password_hash FROM users").fetchone()
        self.assertTrue(auth.verify_password("another password",row[0]))

    def test_success_resets_count_and_resend_does_not(self):
        wrong = auth.LoginInput(email=self.req.email, password="wrong")
        with self.assertRaises(HTTPException):
            auth.login(wrong)
        first = auth.login(self.req)
        self.clock += timedelta(seconds=60)
        second = auth.resend(auth.ChallengeInput(challenge=first["challenge"]))
        with self.transaction() as (_, cur):
            self.assertEqual(auth.recent_attempts(cur, 1), 1)
        self.verify(second)
        with self.transaction() as (_, cur):
            self.assertEqual(auth.recent_attempts(cur, 1), 0)

    def test_mail_failure_rolls_back_registration(self):
        self.mail.side_effect = OSError("Mailbox unavailable")
        req = auth.RegisterInput(full_name="Example", email="other@example.com", password="another password")
        with self.assertRaises(OSError):
            auth.register(req)
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM users WHERE email=?", (req.email,)).fetchone()[0], 0)

    def test_resend_cooldown_and_limit(self):
        current = auth.login(self.req)
        with self.assertRaises(HTTPException) as early:
            auth.resend(auth.ChallengeInput(challenge=current["challenge"]))
        self.assertEqual(early.exception.status_code, 429)
        for _ in range(3):
            self.clock += timedelta(minutes=1)
            current = auth.resend(auth.ChallengeInput(challenge=current["challenge"]))
        self.clock += timedelta(minutes=1)
        with self.assertRaises(HTTPException) as limited:
            auth.resend(auth.ChallengeInput(challenge=current["challenge"]))
        self.assertEqual(limited.exception.status_code, 429)

    def test_email_contains_text_html_and_inline_logo(self):
        with patch.dict(os.environ,GMAIL_ADDRESS="sender@example.com",GMAIL_APP_PASSWORD="mock"), patch.object(auth.smtplib,"SMTP_SSL") as smtp:
            # Use the real message builder while retaining an offline SMTP transport.
            original_send_code("recipient@example.com", "login", "012345")
            msg = smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
        self.assertIn("012345", msg.get_body(preferencelist=("plain",)).get_content())
        self.assertIn("cid:skinwise-logo", msg.get_body(preferencelist=("html",)).get_content())
        self.assertIn("image/png", [part.get_content_type() for part in msg.walk()])
