"""Exercise the auth routes with a local SQL store, a controlled clock and a mock mailbox."""
import os
import sqlite3
import unittest
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from io import BytesIO
from unittest.mock import patch

from fastapi import HTTPException
from PIL import Image
import auth_api as auth
from auth_api import send_code as original_send_code
from auth_api import transaction as original_transaction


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

    @property
    def rowcount(self):
        return self.cur.rowcount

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
        self.req = auth.RegisterInput(full_name="Example",email="test@example.com",password="MyTest#Pass1")
        self.reg = auth.register(self.req)
        self.verify(self.reg)

    @contextmanager
    def transaction(self):
        with self.db:
            yield self.db, Cursor(self.db)

    def verify(self, challenge, code=None):
        return auth.verify(auth.VerifyInput(challenge=challenge["challenge"],
            code=code or self.mail.call_args.args[2]), "Test browser")

    def reset_password(self, token, password="Another#Pass2", confirmation="Another#Pass2"):
        return auth.reset_password(auth.ResetPasswordInput(reset_token=token,
            new_password=password, confirm_password=confirmation))

    def assert_password(self, password):
        row = self.db.execute("SELECT password_hash FROM users").fetchone()
        self.assertTrue(auth.verify_password(password, row[0]))

    def test_login_issues_token_once_after_verification(self):
        challenge = auth.login(self.req)
        self.assertNotIn("access_token", challenge)
        self.assertIn("access_token", self.verify(challenge))
        with self.assertRaises(HTTPException):
            self.verify(challenge)
        self.assertEqual(self.db.execute("SELECT result FROM login_logs").fetchone()[0], "success")

    def test_banned_user_cannot_sign_in_until_unbanned(self):
        session = self.verify(auth.login(self.req))
        self.db.execute("UPDATE users SET account_status='banned'")
        with self.assertRaises(HTTPException) as raised:
            auth.login(self.req)
        self.assertEqual(raised.exception.status_code, 403)
        self.assertIn("banned", raised.exception.detail)
        with self.assertRaises(HTTPException):
            auth.current_session("Bearer " + session["access_token"])
        self.db.execute("UPDATE users SET account_status='active'")
        self.clock += auth.MINUTE * 2
        self.assertIn("access_token", self.verify(auth.login(self.req)))

    def test_ban_between_password_and_code_blocks_sign_in(self):
        challenge = auth.login(self.req)
        self.db.execute("UPDATE users SET account_status='banned'")
        with self.assertRaises(HTTPException):
            self.verify(challenge)

    def test_failed_login_without_account_records_failure_without_email(self):
        unknown = auth.LoginInput(email=" Missing@Example.com ", password="wrong password")
        with self.assertRaises(HTTPException):
            auth.login(unknown)
        row = self.db.execute(
            "SELECT user_id,result,failure_reason FROM login_logs ORDER BY log_id DESC LIMIT 1"
        ).fetchone()
        self.assertEqual(tuple(row), (None, "failure", "invalid_credentials"))

    def test_backend_auth_failures_are_logged_but_remain_generic_to_clients(self):
        failure = auth.pymysql.err.OperationalError(2003, "database unavailable")
        with patch.object(auth, "transaction", original_transaction), \
             patch.object(auth, "database_connection", side_effect=failure):
            with self.assertLogs("auth_api", level="ERROR") as captured:
                with self.assertRaises(HTTPException) as raised:
                    with auth.transaction():
                        pass

        self.assertEqual(raised.exception.status_code, 503)
        self.assertEqual(
            raised.exception.detail,
            "Authentication is temporarily unavailable. Please try again.",
        )
        self.assertIn("database unavailable", captured.output[0])

    def test_role_specific_session_expiry_and_logout(self):
        # user_sessions.expires_at is NOT NULL, so user sessions have a fixed
        # deadline; staff sessions slide 30 minutes on each session check.
        for role, request_remember, remembered, lifetime in (
            ("user", False, False, timedelta(days=1)), ("user", True, True, timedelta(days=7)),
            ("admin", True, False, timedelta(minutes=30)),
        ):
            with self.subTest(role=role):
                self.clock += timedelta(minutes=1)
                self.db.execute("UPDATE users SET role=?", (role,))
                challenge = auth.login(self.req)
                result = auth.verify(auth.VerifyInput(challenge=challenge["challenge"],
                    code=self.mail.call_args.args[2], remember_me=request_remember), "Test browser")
                self.assertEqual(result["remember_me"], remembered)
                self.assertEqual(
                    result["expires_in"],
                    int(lifetime.total_seconds()) if lifetime else None,
                )
                bearer = "Bearer " + result["access_token"]
                if role == "user":
                    deadline = auth.iso(self.clock + lifetime)
                    self.assertEqual(auth.current_session(bearer)["expires_at"], deadline)
                    self.clock += lifetime - timedelta(minutes=1)
                    self.assertEqual(auth.current_session(bearer)["expires_at"], deadline)
                    self.clock += timedelta(minutes=1)
                else:
                    self.assertEqual(auth.current_session(bearer)["expires_at"], auth.iso(self.clock + lifetime))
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

    def test_only_saving_verified_password_revokes_sessions_and_pending_login(self):
        session = self.verify(auth.login(self.req))
        bearer = "Bearer " + session["access_token"]
        self.clock += auth.MINUTE
        old = auth.login(self.req)
        login_code = self.mail.call_args.args[2]
        reset = auth.forgot(self.req)
        code = self.mail.call_args.args[2]
        with self.assertRaises(HTTPException):
            self.reset_password(reset["challenge"])

        verified = self.verify(reset, code)
        token = verified["reset_token"]
        self.assertTrue(verified["verified"])
        self.assertEqual(verified["purpose"], "reset_password")
        self.assertEqual(verified["expires_at"], auth.iso(self.clock + timedelta(minutes=10)))
        self.assert_password(self.req.password)
        self.assertEqual(auth.current_session(bearer)["user"]["email"], self.req.email)

        with self.assertRaises(HTTPException):
            self.verify(reset, code)
        with self.assertRaises(HTTPException):
            self.verify({"challenge": token}, code)
        with self.assertRaises(HTTPException):
            auth.resend(auth.ChallengeInput(challenge=token))

        self.assertEqual(self.reset_password(token), {"verified": True, "purpose": "reset_password"})
        with self.assertRaises(HTTPException):
            auth.current_session(bearer)
        with self.assertRaises(HTTPException):
            self.verify(old, login_code)
        with self.assertRaises(HTTPException):
            self.reset_password(token, "Different#Pass3", "Different#Pass3")
        self.assert_password("Another#Pass2")

    def test_reset_code_reports_incorrect_and_expired_codes(self):
        reset = auth.forgot(self.req)
        code = self.mail.call_args.args[2]
        wrong_code = "111111" if code != "111111" else "222222"
        with self.assertRaisesRegex(HTTPException, "Incorrect code"):
            self.verify(reset, wrong_code)
        self.clock += auth.MINUTE
        with self.assertRaisesRegex(HTTPException, "expired"):
            self.verify(reset, code)
        self.assert_password(self.req.password)

    def test_three_incorrect_codes_retire_the_reset_challenge(self):
        reset = auth.forgot(self.req)
        code = self.mail.call_args.args[2]
        wrong_code = "111111" if code != "111111" else "222222"
        for _ in range(2):
            with self.assertRaisesRegex(HTTPException, "Incorrect code"):
                self.verify(reset, wrong_code)
        with self.assertRaisesRegex(HTTPException, "Too many incorrect codes"):
            self.verify(reset, wrong_code)
        with self.assertRaises(HTTPException):
            self.verify(reset, code)
        self.assert_password(self.req.password)

    def test_reset_password_mismatch_can_be_corrected_after_code_expires(self):
        token = self.verify(auth.forgot(self.req))["reset_token"]
        self.clock += auth.MINUTE
        with self.assertRaises(HTTPException) as mismatch:
            self.reset_password(token, confirmation="Different#Pass3")
        self.assertEqual(mismatch.exception.status_code, 422)
        self.assertIn("match", mismatch.exception.detail)
        self.assert_password(self.req.password)
        self.reset_password(token)
        self.assert_password("Another#Pass2")

    def test_reset_token_expiry_requires_a_new_code(self):
        token = self.verify(auth.forgot(self.req))["reset_token"]
        self.clock += timedelta(minutes=10)
        with self.assertRaisesRegex(HTTPException, "expired"):
            self.reset_password(token)
        self.assert_password(self.req.password)

    def test_new_reset_request_replaces_a_verified_token(self):
        token = self.verify(auth.forgot(self.req))["reset_token"]
        self.clock += auth.MINUTE
        current = self.verify(auth.forgot(self.req))["reset_token"]
        with self.assertRaises(HTTPException):
            self.reset_password(token)
        self.reset_password(current)
        self.assert_password("Another#Pass2")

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
        req = auth.RegisterInput(full_name="Example", email="other@example.com", password="Another#Pass2")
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
            expires = datetime(2026, 1, 1, tzinfo=timezone.utc)
            original_send_code("recipient@example.com", "login", "012345", "7.9.nonce_-x", expires)
            msg = smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
        self.assertTrue(msg["Subject"].startswith("012345 "))
        self.assertIn("012345", msg.get_body(preferencelist=("plain",)).get_content())
        html = msg.get_body(preferencelist=("html",)).get_content()
        # One-tap verify button carries the code in the URL fragment only.
        self.assertIn("/frontend/login/login.html#c=7.9.nonce_-x&amp;code=012345&amp;p=login&amp;e=", html)
        self.assertIn(">Verify and sign in</a>", html)
        self.assertIn('src="cid:skinwise-logo"', html)
        self.assertIn('alt="SkinWise"', html)
        logo = next(part for part in msg.walk() if part["Content-ID"] == "<skinwise-logo>")
        self.assertEqual(logo.get_content_type(), "image/gif")
        self.assertEqual(logo.get_content_disposition(), "inline")
        with Image.open(BytesIO(logo.get_content())) as wordmark:
            self.assertGreater(wordmark.n_frames, 1)
            first_frame = wordmark.convert("RGB").tobytes()
            wordmark.seek(wordmark.n_frames - 1)
            self.assertEqual(first_frame, wordmark.convert("RGB").tobytes())

    def sign_in(self):
        self.clock += timedelta(minutes=1)
        return "Bearer " + self.verify(auth.login(self.req))["access_token"]

    def change_password(self, bearer, current="MyTest#Pass1", new="Fresh#Pass4", confirm=None):
        return auth.change_password(auth.ChangePasswordInput(current_password=current, new_password=new,
            confirm_password=new if confirm is None else confirm), bearer)

    def test_change_password_keeps_this_session_and_signs_out_others(self):
        other = self.sign_in()
        this = self.sign_in()
        self.assertEqual(self.change_password(this), {"changed": True, "other_sessions_signed_out": 1})
        self.assert_password("Fresh#Pass4")
        self.assertEqual(auth.current_session(this)["user"]["email"], "test@example.com")
        with self.assertRaises(HTTPException) as signed_out:
            auth.current_session(other)
        self.assertEqual(signed_out.exception.status_code, 401)

    def test_change_password_rejects_wrong_current_mismatch_and_reuse(self):
        bearer = self.sign_in()
        for kwargs, status in (
            ({"current": "wrong password"}, 400),
            ({"confirm": "Something#Else5"}, 422),
            ({"new": "MyTest#Pass1"}, 422),
        ):
            with self.subTest(**kwargs):
                with self.assertRaises(HTTPException) as error:
                    self.change_password(bearer, **kwargs)
                self.assertEqual(error.exception.status_code, status)
        self.assert_password("MyTest#Pass1")
        reason = self.db.execute("SELECT failure_reason FROM login_logs ORDER BY log_id DESC LIMIT 1").fetchone()[0]
        self.assertEqual(reason, "invalid_current_password")

    def test_new_passwords_must_meet_the_strength_rules(self):
        self.assertEqual(auth.password_problems("Aa1!aaaa"), [])
        self.assertEqual(auth.password_problems("short"), [
            "at least 8 characters", "an uppercase letter", "a number", "a special character"])
        weak = ("alllowercase1!", "ALLUPPERCASE1!", "NoNumbers!!", "NoSpecial123")
        for password in weak:
            with self.subTest(register=password):
                with self.assertRaises(HTTPException) as error:
                    auth.register(auth.RegisterInput(full_name="Weak", email="weak@example.com", password=password))
                self.assertEqual(error.exception.status_code, 422)
        token = self.verify(auth.forgot(self.req))["reset_token"]
        with self.assertRaisesRegex(HTTPException, "special character"):
            self.reset_password(token, "NoSpecial123", "NoSpecial123")
        bearer = self.sign_in()
        with self.assertRaisesRegex(HTTPException, "uppercase letter"):
            self.change_password(bearer, new="lowercase#123")
        self.assert_password(self.req.password)

    def test_change_password_limits_wrong_current_passwords(self):
        bearer = self.sign_in()
        for _ in range(auth.CHANGE_PASSWORD_ATTEMPTS):
            with self.assertRaises(HTTPException):
                self.change_password(bearer, current="wrong password")
        with self.assertRaises(HTTPException) as limited:
            self.change_password(bearer)
        self.assertEqual(limited.exception.status_code, 429)
        # Failed change attempts must not lock normal sign-in.
        self.clock += timedelta(minutes=1)
        self.assertIn("challenge", auth.login(self.req))
        self.clock += auth.WINDOW + timedelta(minutes=1)
        self.assertTrue(self.change_password(bearer)["changed"])

    def test_change_password_requires_a_live_session(self):
        bearer = self.sign_in()
        auth.logout(bearer)
        with self.assertRaises(HTTPException) as error:
            self.change_password(bearer)
        self.assertEqual(error.exception.status_code, 401)
