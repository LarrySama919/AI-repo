"""Transactional email challenges for registration, sign-in and password recovery."""
import hashlib
import hmac
import logging
import os
import re
import secrets
import smtplib
import ssl
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from functools import lru_cache
from html import escape
from pathlib import Path
from urllib.parse import urlencode

import pymysql
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel, Field

from database import create_access_token, database_connection, hash_password, verify_password

router = APIRouter(prefix="/api/auth")
logger = logging.getLogger(__name__)
USER_FIELDS = "user_id, full_name, email, password_hash, role, email_verified, account_status"
MINUTE = timedelta(minutes=1)
WINDOW = timedelta(minutes=15)
PASSWORD_RESET_WINDOW = timedelta(minutes=10)
TITLES = {"registration": "Verify your email", "login": "Your sign-in code",
          "reset_password": "Reset your password"}


class EmailInput(BaseModel):
    email: str = Field(min_length=3, max_length=255)


class LoginInput(EmailInput):
    password: str = Field(min_length=1, max_length=128)


class RegisterInput(LoginInput):
    full_name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8, max_length=128)


class ChallengeInput(BaseModel):
    challenge: str = Field(max_length=160)


class VerifyInput(ChallengeInput):
    remember_me: bool = False
    code: str = Field(pattern=r"^[0-9]{6}$")


class ResetPasswordInput(BaseModel):
    reset_token: str = Field(max_length=160)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(max_length=128)


class ChangePasswordInput(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
    confirm_password: str = Field(max_length=128)


CHANGE_PASSWORD_ATTEMPTS = 5
PASSWORD_MIN_LENGTH = 8
PASSWORD_RULES = (
    (re.compile(r"[a-z]"), "a lowercase letter"),
    (re.compile(r"[A-Z]"), "an uppercase letter"),
    (re.compile(r"[0-9]"), "a number"),
    (re.compile(r"[^A-Za-z0-9\s]"), "a special character"),
)


def password_problems(password):
    """List what a new password is missing; an empty list means it is accepted."""
    missing = [f"at least {PASSWORD_MIN_LENGTH} characters"] if len(password) < PASSWORD_MIN_LENGTH else []
    return missing + [label for pattern, label in PASSWORD_RULES if not pattern.search(password)]


def require_strong_password(password):
    missing = password_problems(password)
    if missing:
        listed = missing[0] if len(missing) == 1 else ", ".join(missing[:-1]) + " and " + missing[-1]
        raise HTTPException(422, f"Your password needs {listed}.")


def now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def iso(value):
    return value.isoformat() + "Z"


def normalize(value):
    email = value.strip().casefold()
    if (len(email) > 255 or any(ord(c) < 32 or ord(c) == 127 for c in value)
            or not re.fullmatch(r"[^\s@<>,;:]+@[^\s@<>,;:]+\.[^\s@<>,;:]+", email)):
        raise HTTPException(422, "Enter a valid email address.")
    return email


@contextmanager
def transaction():
    try:
        with database_connection() as db, db.cursor() as cur:
            # Serialize challenges and login attempts for each account. The
            # pessimistic mode applies to this transaction only, so the pooled
            # connection goes back unchanged.
            cur.execute("BEGIN PESSIMISTIC")
            yield db, cur
            db.commit()
    except pymysql.err.IntegrityError as exc:
        if exc.args[0] == 1062:
            raise HTTPException(409, "This email is registered. Sign in or reset your password.") from None
        logger.exception("Authentication request failed because a backend dependency is unavailable.")
        raise HTTPException(503, "Authentication is temporarily unavailable.") from None
    except (pymysql.MySQLError, OSError, smtplib.SMTPException, ValueError):
        logger.exception("Authentication request failed because a backend dependency is unavailable.")
        raise HTTPException(503, "Authentication is temporarily unavailable. Please try again.") from None


def otp_key():
    key = os.getenv("OTP_SECRET", "").encode()
    if len(key) < 32:
        raise ValueError("Configure OTP_SECRET")
    return key


def digest(text):
    return hmac.new(otp_key(), text.encode(), hashlib.sha256).hexdigest()


def reset_token_hash(nonce):
    return "reset." + digest(f"reset-password:{nonce}")


@lru_cache(maxsize=1)
def email_logo_gif():
    return (Path(__file__).parent / "frontend/assets/skinwise-otp-logo.gif").read_bytes()


BUTTON_LABELS = {"registration": "Verify email", "login": "Verify and sign in",
                 "reset_password": "Reset password"}


def verify_link(purpose, code, challenge, expires):
    """One-tap link: the login page reads the fragment, fills the code and verifies.
    The fragment (after #) is never sent to any server, so the code stays out of logs."""
    base = os.getenv("APP_BASE_URL", "http://localhost:8000").rstrip("/")
    fragment = urlencode({"c": challenge, "code": code, "p": purpose, "e": iso(expires)})
    return f"{base}/frontend/login/login.html#{fragment}"


def send_code(email, purpose, code, challenge=None, expires=None):
    sender = os.getenv("GMAIL_ADDRESS")
    password = os.getenv("GMAIL_APP_PASSWORD")
    if not sender or not password:
        raise ValueError("Configure Gmail")
    title = TITLES[purpose]
    link = verify_link(purpose, code, challenge, expires) if challenge and expires else None
    button = (f"""<a href="{escape(link)}" style="display:inline-block;margin:6px 0 22px;padding:14px 30px;border-radius:999px;
    background:#324f43;color:#ffffff;font-size:16px;font-weight:bold;text-decoration:none">{BUTTON_LABELS[purpose]}</a>
    <p style="margin:0 0 4px;font-size:13px;color:#5f6e64">Or enter this code:</p>""" if link else "")
    msg = EmailMessage()
    # Leading with the code lets Gmail, iOS Mail and Safari detect it and offer
    # "Copy code" / keyboard autofill without opening the message.
    msg["Subject"] = f"{code} is your Skinwise {'sign-in' if purpose == 'login' else 'verification'} code"
    msg["From"] = f"Skinwise <{sender}>"
    msg["To"] = email
    msg.set_content(f"Your Skinwise code is {code}\n\n{title}. This code expires in 1 minute."
                    + (f"\n\n{BUTTON_LABELS[purpose]}: {link}" if link else ""))
    msg.add_alternative(f"""<html><body style="margin:0;color:#203829;font-family:Arial,sans-serif">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#e4ece4"
    style="background-image:repeating-radial-gradient(circle at top left,transparent 0 22px,#cbdccf 23px 24px,transparent 25px 40px),linear-gradient(135deg,#e1eee4,#ece5f4)">
    <tr><td align="center" style="padding:32px 14px">
    <table role="presentation" width="100%" bgcolor="#ffffff" style="max-width:440px;border-radius:18px">
    <tr><td align="center" style="padding:36px 18px"><img src="cid:skinwise-logo" width="160" alt="SkinWise" style="display:block;margin:0 auto 12px;max-width:100%;height:auto;color:#42634c">
    <h1 style="font-size:24px">{title}</h1>
    {button}
    <p style="font-size:32px;letter-spacing:6px;font-weight:bold;margin:4px 0 18px">{code}</p>
    <p>This code expires in 1 minute.</p></td></tr></table></td></tr></table></body></html>""", subtype="html")
    msg.get_payload()[-1].add_related(email_logo_gif(), maintype="image", subtype="gif", cid="<skinwise-logo>", disposition="inline")
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=10, context=ssl.create_default_context()) as smtp:
        smtp.login(sender, password.replace(" ", ""))
        smtp.send_message(msg)


def account(cur, column, value):
    # column is supplied only by the two internal call sites.
    cur.execute(f"SELECT {USER_FIELDS} FROM users WHERE {column}=%s FOR UPDATE", (value,))
    return cur.fetchone()


def log(cur, uid, reason=None):
    cur.execute("INSERT INTO login_logs (user_id,result,failure_reason) VALUES (%s,%s,%s)",
                (uid, "failure" if reason else "success", reason))


def recent_attempts(cur, uid):
    cur.execute("""SELECT result,failure_reason,created_at FROM login_logs
        WHERE user_id=%s AND created_at > UTC_TIMESTAMP() - INTERVAL 15 MINUTE
        AND (result='success' OR failure_reason IN ('invalid_credentials','invalid_otp','locked_invalid_otp','locked_invalid_credentials'))
        ORDER BY created_at DESC,log_id DESC LIMIT 3 FOR UPDATE""", (uid,))
    failures = 0
    for row in cur.fetchall():
        if row["result"] == "success":
            break
        if row["failure_reason"].startswith("locked_"):
            locked(row["created_at"] + WINDOW)
        failures += 1
    return failures


def locked(until):
    raise HTTPException(429, {"message": "Too many failed attempts.", "locked_until": iso(until)})


def fail_login(db, cur, uid, reason, failures):
    if uid and failures >= 2:
        log(cur, uid, "locked_" + reason)
        db.commit()
        locked(now().replace(microsecond=0) + WINDOW)
    log(cur, uid, reason)
    db.commit()
    raise HTTPException(401, "Incorrect code." if reason == "invalid_otp" else "Invalid email or password.")


def response(challenge, expires):
    return {"challenge": challenge, "expires_at": iso(expires)}


def issue(cur, user, purpose):
    uid = user["user_id"]
    cur.execute("""SELECT created_at FROM otps WHERE user_id=%s AND action_type=%s
        AND created_at > UTC_TIMESTAMP() - INTERVAL 15 MINUTE ORDER BY created_at DESC LIMIT 4 FOR UPDATE""",
                (uid, purpose))
    rows = cur.fetchall()
    start = now().replace(microsecond=0)
    if rows and rows[0]["created_at"] + MINUTE > start:
        raise HTTPException(429, "A code was recently sent. Try again after one minute.")
    if len(rows) >= 4:
        raise HTTPException(429, "Email limit reached. Try again in 15 minutes.")
    expires = start + MINUTE
    nonce = secrets.token_urlsafe(32)
    code = f"{secrets.randbelow(1000000):06d}"
    stored = digest(nonce) + "." + digest(f"{purpose}:{nonce}:{code}")
    cur.execute("UPDATE otps SET is_used=1 WHERE user_id=%s AND action_type=%s AND is_used=0", (uid, purpose))
    cur.execute("""INSERT INTO otps (user_id,email,otp_hash,action_type,created_at,expires_at,resend_count)
        VALUES (%s,%s,%s,%s,%s,%s,%s)""", (uid, user["email"], stored, purpose, start, expires, len(rows)))
    challenge = f"{uid}.{cur.lastrowid}.{nonce}"
    send_code(user["email"], purpose, code, challenge, expires)
    return response(challenge, expires)


@router.post("/register", status_code=201)
def register(req: RegisterInput):
    email = normalize(req.email)
    name = req.full_name.strip()
    if not name or any(ord(c) < 32 for c in name):
        raise HTTPException(422, "Enter a valid full name.")
    require_strong_password(req.password)
    with transaction() as (_, cur):
        cur.execute("INSERT INTO users (full_name,email,password_hash) VALUES (%s,%s,%s)",
                    (name, email, hash_password(req.password)))
        return issue(cur, {"user_id": cur.lastrowid, "email": email}, "registration")


@router.post("/login")
def login(req: LoginInput):
    with transaction() as (db, cur):
        user = account(cur, "email", normalize(req.email))
        uid = user["user_id"] if user else None
        failures = recent_attempts(cur, uid) if uid else 0
        if not user or not verify_password(req.password, user["password_hash"]):
            fail_login(db, cur, uid, "invalid_credentials", failures)
        if user["account_status"] != "active":
            banned = user["account_status"] == "banned"
            log(cur, uid, "account_banned" if banned else "account_suspended")
            db.commit()
            if banned:
                raise HTTPException(403, "This account has been banned. Contact support if you think this is a mistake.")
            raise HTTPException(401, "Invalid email or password.")
        return issue(cur, user, "login")


@router.post("/forgot-password")
def forgot(req: EmailInput):
    with transaction() as (_, cur):
        user = account(cur, "email", normalize(req.email))
        if user and user["account_status"] == "active":
            try:
                return issue(cur, user, "reset_password")
            except HTTPException as exc:
                if exc.status_code != 429:
                    raise
        return response(f"0.0.{secrets.token_urlsafe(32)}", now() + MINUTE)


def challenge_row(cur, challenge, *, for_password_reset=False):
    match = re.fullmatch(r"([0-9]{1,19})\.([0-9]{1,19})\.([A-Za-z0-9_-]{43})", challenge)
    if match:
        uid, oid, nonce = match.groups()
        uid, oid = int(uid), int(oid)
        user = account(cur, "user_id", uid)
        cur.execute("SELECT * FROM otps WHERE otp_id=%s AND user_id=%s FOR UPDATE", (oid, uid))
        row = cur.fetchone()
        if user and user["account_status"] == "active" and row and not row["is_used"]:
            stored = row["otp_hash"]
            if for_password_reset:
                valid = row["action_type"] == "reset_password" and hmac.compare_digest(stored, reset_token_hash(nonce))
            else:
                valid = hmac.compare_digest(stored.partition(".")[0], digest(nonce))
            if valid:
                return user, row, nonce
    if for_password_reset:
        raise HTTPException(400, "This password reset is no longer active. Request a new code.")
    raise HTTPException(400, "This request is no longer active. Start again.")


@router.post("/resend")
def resend(req: ChallengeInput):
    with transaction() as (_, cur):
        user, row, _ = challenge_row(cur, req.challenge)
        if row["created_at"] + WINDOW <= now():
            raise HTTPException(400, "Start again to request a code.")
        if row["action_type"] == "login":
            recent_attempts(cur, user["user_id"])
        return issue(cur, user, row["action_type"])


@router.post("/verify")
def verify(req: VerifyInput, user_agent: str = Header(default="")):
    with transaction() as (db, cur):
        user, row, nonce = challenge_row(cur, req.challenge)
        uid, purpose = user["user_id"], row["action_type"]
        failures = recent_attempts(cur, uid) if purpose == "login" else 0
        if row["expires_at"] <= now():
            if purpose == "login":
                log(cur, uid, "expired_otp")
                db.commit()
            raise HTTPException(400, "Code expired. Request a new code.")
        if not hmac.compare_digest(row["otp_hash"].partition(".")[2], digest(f"{purpose}:{nonce}:{req.code}")):
            last_attempt = row["attempt_count"] >= 2
            cur.execute("UPDATE otps SET attempt_count=attempt_count+1,is_used=%s WHERE otp_id=%s",
                        (last_attempt, row["otp_id"]))
            if purpose == "login":
                fail_login(db, cur, uid, "invalid_otp", failures)
            db.commit()
            if last_attempt:
                raise HTTPException(400, "Too many incorrect codes. Start again to request a new code.")
            raise HTTPException(400, "Incorrect code. Check your email and try again.")
        if purpose == "reset_password":
            # Replace the OTP proof with a one-time credential for setting the password.
            reset_nonce = secrets.token_urlsafe(32)
            expires = now().replace(microsecond=0) + PASSWORD_RESET_WINDOW
            cur.execute("UPDATE otps SET otp_hash=%s,expires_at=%s WHERE otp_id=%s",
                        (reset_token_hash(reset_nonce), expires, row["otp_id"]))
            return {"verified": True, "purpose": purpose,
                    "reset_token": f"{uid}.{row['otp_id']}.{reset_nonce}", "expires_at": iso(expires)}
        cur.execute("UPDATE otps SET is_used=1 WHERE otp_id=%s", (row["otp_id"],))
        cur.execute("UPDATE users SET email_verified=1 WHERE user_id=%s", (uid,))
        if purpose == "login":
            log(cur, uid)
            user.pop("password_hash")
            user["email_verified"] = True
            remember = req.remember_me and user["role"] == "user"
            staff = user["role"] == "admin"
            # user_sessions.expires_at is NOT NULL in the database, so every
            # session needs a deadline. Staff sessions slide on activity.
            lifetime = (timedelta(minutes=30) if staff
                        else timedelta(days=7) if remember else timedelta(days=1))
            token = create_access_token(user, None)
            started = now()
            cur.execute(
                "INSERT INTO user_sessions (user_id, token_hash, device_label, remember_me, "
                "created_at, last_active_at, expires_at) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                (uid, hashlib.sha256(token.encode()).digest(), user_agent[:120] or "Unknown browser",
                 remember, started, started, started + lifetime if lifetime else None))
            return {"access_token": token, "token_type": "bearer",
                    "expires_in": int(lifetime.total_seconds()) if lifetime else None,
                    "remember_me": remember, "user": user}
        return {"verified": True, "purpose": purpose}


@router.post("/reset-password")
def reset_password(req: ResetPasswordInput):
    if req.new_password != req.confirm_password:
        raise HTTPException(422, "The passwords do not match.")
    require_strong_password(req.new_password)
    with transaction() as (_, cur):
        user, row, _ = challenge_row(cur, req.reset_token, for_password_reset=True)
        changed_at = now()
        if row["expires_at"] <= changed_at:
            raise HTTPException(400, "Your password reset expired. Request a new code.")
        uid = user["user_id"]
        cur.execute("UPDATE users SET password_hash=%s,email_verified=1 WHERE user_id=%s",
                    (hash_password(req.new_password), uid))
        cur.execute("UPDATE user_sessions SET revoked_at=%s WHERE user_id=%s AND revoked_at IS NULL", (changed_at, uid))
        cur.execute("UPDATE otps SET is_used=1 WHERE user_id=%s AND is_used=0", (uid,))
    return {"verified": True, "purpose": "reset_password"}


def session_hash(authorization):
    match = re.fullmatch(r"Bearer ([\w.-]{1,2048})", authorization, re.ASCII | re.IGNORECASE)
    if not match:
        raise HTTPException(401, "Please sign in again.")
    return hashlib.sha256(match[1].encode()).digest()


@router.get("/session")
def current_session(authorization: str = Header(default="")):
    key = session_hash(authorization)
    with transaction() as (_, cur):
        cur.execute("SELECT u.user_id, u.full_name, u.email, u.role, s.expires_at FROM user_sessions s "
                    "JOIN users u ON u.user_id=s.user_id WHERE s.token_hash=%s AND s.revoked_at IS NULL "
                    "AND (s.expires_at IS NULL OR s.expires_at>%s) AND u.account_status='active' FOR UPDATE",
                    (key, now()))
        user = cur.fetchone()
        if not user:
            raise HTTPException(401, "Please sign in again.")
        active_at = now()
        expiry = user.pop("expires_at")
        if expiry is not None and expiry <= active_at:
            raise HTTPException(401, "Please sign in again.")
        if user["role"] == "admin":
            expiry = active_at + timedelta(minutes=30)
        cur.execute("UPDATE user_sessions SET last_active_at=%s, expires_at=%s WHERE token_hash=%s",
                    (active_at, expiry, key))
        return {"expires_at": iso(expiry) if expiry is not None else None, "user": user}


@router.post("/change-password")
def change_password(req: ChangePasswordInput, authorization: str = Header(default="")):
    """Change the signed-in account's password after confirming the current one.

    Other sessions are signed out; the session making the change stays signed in.
    Wrong current passwords are logged and limited to five per 15 minutes.
    """
    key = session_hash(authorization)
    if req.new_password != req.confirm_password:
        raise HTTPException(422, "The new passwords do not match.")
    if req.new_password == req.current_password:
        raise HTTPException(422, "Choose a new password that is different from your current one.")
    require_strong_password(req.new_password)
    with transaction() as (db, cur):
        cur.execute("SELECT u.user_id, u.password_hash FROM user_sessions s "
                    "JOIN users u ON u.user_id=s.user_id WHERE s.token_hash=%s AND s.revoked_at IS NULL "
                    "AND (s.expires_at IS NULL OR s.expires_at>%s) AND u.account_status='active' FOR UPDATE",
                    (key, now()))
        user = cur.fetchone()
        if not user:
            raise HTTPException(401, "Please sign in again.")
        uid = user["user_id"]
        cur.execute("""SELECT COUNT(*) AS failures FROM login_logs WHERE user_id=%s
            AND failure_reason='invalid_current_password'
            AND created_at > UTC_TIMESTAMP() - INTERVAL 15 MINUTE""", (uid,))
        if cur.fetchone()["failures"] >= CHANGE_PASSWORD_ATTEMPTS:
            raise HTTPException(429, "Too many incorrect attempts. Try again in 15 minutes.")
        if not verify_password(req.current_password, user["password_hash"]):
            log(cur, uid, "invalid_current_password")
            db.commit()
            raise HTTPException(400, "Your current password is incorrect.")
        changed_at = now()
        cur.execute("UPDATE users SET password_hash=%s WHERE user_id=%s", (hash_password(req.new_password), uid))
        cur.execute("UPDATE user_sessions SET revoked_at=%s WHERE user_id=%s AND token_hash<>%s "
                    "AND revoked_at IS NULL", (changed_at, uid, key))
        signed_out = cur.rowcount if isinstance(cur.rowcount, int) and cur.rowcount > 0 else 0
        cur.execute("UPDATE otps SET is_used=1 WHERE user_id=%s AND action_type='reset_password' AND is_used=0",
                    (uid,))
    return {"changed": True, "other_sessions_signed_out": signed_out}


@router.post("/logout")
def logout(authorization: str = Header(default="")):
    with transaction() as (_, cur):
        cur.execute("UPDATE user_sessions SET revoked_at=%s WHERE token_hash=%s AND revoked_at IS NULL",
                    (now(), session_hash(authorization)))
    return {"signed_out": True}
