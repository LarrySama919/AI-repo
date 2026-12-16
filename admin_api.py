"""Standalone, admin-only API for the Skinwise administration dashboard."""

import base64
import binascii
import hashlib
import hmac
import io
import json
import logging
import os
import time
import urllib.parse
import urllib.request
import uuid
from datetime import date, datetime, timezone
from pathlib import Path as FilePath
from typing import Literal
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, File, HTTPException, Path, Query, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pymysql.err import IntegrityError
from pydantic import BaseModel, ConfigDict, Field
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from dotenv import load_dotenv

from database import _auth_token_secret, database_connection
from ingredient_catalog import canonical_key_ingredients
from user_api import _cloudinary_settings, _cloudinary_signature, fetch_scan_image

logger = logging.getLogger(__name__)
load_dotenv(FilePath(__file__).resolve().parent / ".env", override=False, interpolate=False)
app = FastAPI(title="Skinwise Admin API", version="1.0")
bearer_auth = HTTPBearer(auto_error=False)
max_product_image_bytes = 5 * 1024 * 1024

default_origins = (
    "http://127.0.0.1:8000,http://localhost:8000,"
    "http://127.0.0.1:3000,http://localhost:3000"
)
allowed_origins = [
    origin.strip()
    for origin in os.environ.get("ADMIN_CORS_ORIGINS", default_origins).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "Accept"],
)


def verify_access_token(token: str) -> dict | None:
    secret = _auth_token_secret()
    if not token or len(token) > 4096:
        return None
    try:
        header_text, payload_text, signature_text = token.split(".")
        signing_input = f"{header_text}.{payload_text}"
        expected = base64.urlsafe_b64encode(
            hmac.new(secret, signing_input.encode("ascii"), hashlib.sha256).digest()
        ).decode("ascii").rstrip("=")
        if not hmac.compare_digest(signature_text, expected):
            return None
        decode = lambda value: base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
        header = json.loads(decode(header_text))
        payload = json.loads(decode(payload_text))
        if header != {"alg": "HS256", "typ": "JWT"}:
            return None
        if not isinstance(payload, dict) or not isinstance(payload.get("sub"), str):
            return None
        if not payload["sub"].isdecimal():
            return None
        if payload.get("session_bound") is True and payload.get("role") == "admin":
            return payload  # The admin dependency enforces expiry against the stored token hash.
        if type(payload.get("exp")) is not int:
            return None
        if payload["exp"] <= int(time.time()):
            return None
        return payload
    except (ValueError, TypeError, UnicodeError, binascii.Error, json.JSONDecodeError):
        return None


def require_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_auth),
) -> dict:
    if credentials is None:
        raise HTTPException(status_code=401, detail="Sign in with an admin account.")
    try:
        claims = verify_access_token(credentials.credentials)
        if claims is None:
            raise HTTPException(status_code=401, detail="Your session is invalid or expired.")
        user_id = int(claims["sub"])
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT user_id, full_name, email, role, account_status "
                    "FROM users WHERE user_id = %s AND role = %s AND EXISTS (SELECT 1 FROM user_sessions s "
                    "WHERE s.user_id=users.user_id AND s.token_hash=%s AND s.revoked_at IS NULL "
                    "AND s.expires_at>UTC_TIMESTAMP()) LIMIT 1",
                    (user_id, claims.get("role"), hashlib.sha256(credentials.credentials.encode()).digest()),
                )
                user = cursor.fetchone()
    except HTTPException:
        raise
    except Exception:
        logger.error("Admin authentication could not reach the database.")
        raise HTTPException(status_code=503, detail="Admin service is temporarily unavailable.") from None
    if not user or user["account_status"] != "active" or user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access is required.")
    return user


def fetch_product_reviews(
    page: int,
    page_size: int,
    date_from: date | None,
    date_to: date | None,
    status_filter: str = "public",
    product_id: int | None = None,
    product_name: str | None = None,
) -> tuple[list[dict], int]:
    filters = []
    params: list[object] = []
    if status_filter == "public":
        filters.append("r.status <> 'hidden'")
    elif status_filter == "hidden":
        filters.append("r.status = 'hidden'")
    if product_id is not None:
        filters.append("r.product_id = %s")
        params.append(product_id)
    if product_name and product_name.strip():
        filters.append(
            "EXISTS (SELECT 1 FROM products p_filter "
            "WHERE p_filter.product_id = r.product_id AND LOWER(p_filter.product_name) LIKE %s)"
        )
        params.append(f"{product_name.strip().lower()}%")
    if date_from is not None:
        filters.append("r.created_at >= %s")
        params.append(date_from)
    if date_to is not None:
        filters.append("r.created_at < DATE_ADD(%s, INTERVAL 1 DAY)")
        params.append(date_to)
    where_clause = f" WHERE {' AND '.join(filters)}" if filters else ""

    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                f"SELECT COUNT(*) AS total FROM product_reviews r{where_clause}",
                params,
            )
            total = cursor.fetchone()["total"]
            cursor.execute(
                "SELECT r.review_id, r.rating, r.review_text, r.status, r.created_at, "
                "u.full_name AS reviewer_name, p.product_name "
                "FROM product_reviews r "
                "JOIN users u ON u.user_id = r.user_id "
                "JOIN products p ON p.product_id = r.product_id "
                f"{where_clause} "
                "ORDER BY r.created_at DESC, r.review_id DESC LIMIT %s OFFSET %s",
                [*params, page_size, (page - 1) * page_size],
            )
            reviews = cursor.fetchall()
    for review in reviews:
        review["rating"] = int(review["rating"])
        review["created_at"] = review["created_at"].isoformat()
    return reviews, total


def hide_product_review(review_id: int, moderator_id: int, reason: str) -> bool:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT status FROM product_reviews WHERE review_id = %s",
                (review_id,),
            )
            review = cursor.fetchone()
            if not review or review["status"] == "hidden":
                return False
            cursor.execute(
                "UPDATE product_reviews SET status = 'hidden' "
                "WHERE review_id = %s AND status <> 'hidden'",
                (review_id,),
            )
            changed = cursor.rowcount == 1
            if changed:
                # Hiding the review settles any open user reports on it.
                cursor.execute(
                    "UPDATE review_reports SET status = 'resolved', resolved_at = UTC_TIMESTAMP() "
                    "WHERE review_id = %s AND status = 'pending'",
                    (review_id,),
                )
                write_audit_log(
                    cursor,
                    moderator_id,
                    "product_review_hidden",
                    "product_review",
                    review_id,
                    {
                        "previous_status": review["status"],
                        "reason": reason,
                        "resolved_reports": max(cursor.rowcount, 0),
                    },
                )
        connection.commit()
    return changed


def restore_product_review(review_id: int, moderator_id: int) -> bool:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT status FROM product_reviews WHERE review_id = %s",
                (review_id,),
            )
            review = cursor.fetchone()
            if not review or review["status"] != "hidden":
                return False
            cursor.execute(
                "SELECT details FROM staff_audit_logs "
                "WHERE action = 'product_review_hidden' AND target_type = 'product_review' "
                "AND target_id = %s ORDER BY log_id DESC LIMIT 1",
                (review_id,),
            )
            audit = cursor.fetchone()
            details = audit["details"] if audit else {}
            if isinstance(details, str):
                details = json.loads(details)
            previous_status = details.get("previous_status") if isinstance(details, dict) else None
            if previous_status not in {"pending", "approved", "rejected"}:
                previous_status = "approved"
            cursor.execute(
                "UPDATE product_reviews SET status = %s WHERE review_id = %s AND status = 'hidden'",
                (previous_status, review_id),
            )
            changed = cursor.rowcount == 1
            if changed:
                write_audit_log(
                    cursor,
                    moderator_id,
                    "product_review_restored",
                    "product_review",
                    review_id,
                    {"restored_status": previous_status},
                )
        connection.commit()
    return changed


def _normalize_key_ingredients(
    value: str | list[str] | None, full_ingredients: str | None = None
) -> list[str]:
    """Split key ingredients and use the canonical names scan results link to.

    See ingredient_catalog.canonical_key_ingredients: known names are written
    in canonical form, aliases gain their canonical name, and canonical
    ingredients found in the full ingredient list are added.
    """
    if isinstance(value, str):
        ingredients = value.replace(",", "\n").splitlines()
    else:
        ingredients = value or []
    cleaned = [ingredient.strip() for ingredient in ingredients if ingredient.strip()]
    return canonical_key_ingredients(cleaned, full_ingredients)


class ProductCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_name: str = Field(..., min_length=1, max_length=200)
    brand: str | None = Field(default=None, max_length=100)
    category: str = Field(..., min_length=1, max_length=100)
    description: str | None = None
    ingredients: str | None = Field(default=None, max_length=4000)
    key_ingredients: str | list[str] | None = None
    image_path: str | None = Field(default=None, max_length=500)


class ProductUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    product_name: str | None = Field(default=None, min_length=1, max_length=200)
    brand: str | None = Field(default=None, max_length=100)
    category: str | None = Field(default=None, max_length=100)
    description: str | None = None
    ingredients: str | None = Field(default=None, max_length=4000)
    key_ingredients: str | list[str] | None = None
    image_path: str | None = Field(default=None, max_length=500)
    is_active: bool | None = None


class DoctorCreate(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=160)
    specialties: str = Field(..., min_length=1, max_length=255)
    special_interests: str | None = None
    clinic_name: str = Field(..., min_length=1, max_length=200)
    city: str = Field(..., min_length=1, max_length=120)
    address: str = Field(..., min_length=1, max_length=500)
    phone: str | None = Field(default=None, max_length=40)
    consultation_hours: str | None = Field(default=None, max_length=255)
    township: str | None = Field(default=None, max_length=120)
    source_url: str | None = Field(default=None, max_length=512)
    listing_key: str | None = Field(default=None, max_length=100)
    clinic_email: str | None = Field(default=None, max_length=254)
    clinic_website: str | None = Field(default=None, max_length=512)


class DoctorUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=160)
    specialties: str | None = Field(default=None, min_length=1, max_length=255)
    special_interests: str | None = None
    clinic_name: str | None = Field(default=None, min_length=1, max_length=200)
    city: str | None = Field(default=None, min_length=1, max_length=120)
    address: str | None = Field(default=None, min_length=1, max_length=500)
    phone: str | None = Field(default=None, max_length=40)
    consultation_hours: str | None = Field(default=None, max_length=255)
    township: str | None = Field(default=None, max_length=120)
    source_url: str | None = Field(default=None, max_length=512)
    listing_key: str | None = Field(default=None, max_length=100)
    clinic_email: str | None = Field(default=None, max_length=254)
    clinic_website: str | None = Field(default=None, max_length=512)


class ProductCategorySync(BaseModel):
    categories: list[str] = Field(default_factory=list, max_length=500)


class UserUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    account_status: Literal["active", "banned"] | None = None


class ReportUpdate(BaseModel):
    status: Literal["pending", "in_progress", "resolved", "dismissed"]


class ReviewReportUpdate(BaseModel):
    status: Literal["pending", "resolved", "dismissed"]


class ReviewHideRequest(BaseModel):
    reason: Literal[
        "Spam or advertising",
        "Abusive or discriminatory language",
        "Private information",
        "Unrelated to the product or scan",
        "Other clear rule violation",
    ]


class IssueUpdate(BaseModel):
    status: Literal["open", "investigating", "waiting_user", "escalated", "resolved", "reviewed"]
    note: str = Field(..., min_length=1, max_length=1000)


class ProfileUpdate(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=100)
    email: str = Field(..., min_length=3, max_length=255)


def write_audit_log(
    cursor,
    actor_id: int,
    action: str,
    target_type: str | None,
    target_id: int | None,
    details: dict | None = None,
) -> None:
    cursor.execute(
        "INSERT INTO staff_audit_logs "
        "(actor_id, action, target_type, target_id, details) "
        "VALUES (%s, %s, %s, %s, %s)",
        (actor_id, action, target_type, target_id, json.dumps(details or {}, default=str)),
    )


def validate_product_image_path(image_path: str | None) -> str | None:
    if image_path is None:
        return None
    value = image_path.strip()
    parsed = urlsplit(value)
    if (
        not value
        or parsed.scheme.lower() not in {"", "http", "https"}
        or (parsed.scheme and not parsed.netloc)
        or (parsed.netloc and not parsed.scheme)
    ):
        raise HTTPException(status_code=422, detail="Product images must use an HTTP(S) URL or relative path.")
    return value


def validate_product_image_content(_content_type: str | None, image_data: bytes) -> str:
    try:
        with Image.open(io.BytesIO(image_data)) as image:
            image_format = image.format
            image.verify()
    except (OSError, SyntaxError, Image.DecompressionBombError):
        raise HTTPException(status_code=422, detail="Choose a valid JPG, PNG, or WebP image.")
    extensions = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp"}
    extension = extensions.get(image_format)
    if extension is None:
        raise HTTPException(status_code=422, detail="Choose a valid JPG, PNG, or WebP image.")
    return extension


def normalize_dates(rows: list[dict]) -> list[dict]:
    for row in rows:
        for key, value in row.items():
            if hasattr(value, "isoformat"):
                row[key] = value.isoformat()
    return rows


def _week_activity(cursor) -> list[dict]:
    cursor.execute(
        "SELECT DATE(created_at) AS activity_date, COUNT(*) AS total "
        "FROM skin_analyses "
        "WHERE created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) "
        "GROUP BY DATE(created_at) ORDER BY activity_date"
    )
    return normalize_dates(cursor.fetchall())


def fetch_admin_overview() -> dict:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT COALESCE(SUM(role = 'user'), 0) AS total_users, "
                "COALESCE(SUM(role = 'user' AND account_status = 'active'), 0) AS active_users, "
                "COALESCE(SUM(role = 'user' AND account_status = 'suspended'), 0) AS suspended_users, "
                "COALESCE(SUM(role = 'user' AND account_status = 'banned'), 0) AS banned_users "
                "FROM users"
            )
            users = cursor.fetchone()
            cursor.execute(
                "SELECT COUNT(*) AS total_products, "
                "COALESCE(SUM(is_active = 1), 0) AS active_products "
                "FROM products"
            )
            products = cursor.fetchone()
            cursor.execute(
                "SELECT COUNT(*) AS total_scans, "
                "COALESCE(SUM(created_at >= DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-01')), 0) "
                "AS scans_this_month, "
                "COALESCE(SUM(created_at >= DATE_FORMAT(DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 MONTH), "
                "'%Y-%m-01') AND created_at < DATE_FORMAT(UTC_TIMESTAMP(), '%Y-%m-01')), 0) "
                "AS scans_last_month, "
                "COALESCE(SUM(a.status = 'completed' AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0)), 0) AS completed_scans, "
                "COALESCE(SUM(a.status = 'failed' AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0)), 0) AS failed_scans, "
                "AVG(CASE WHEN a.status = 'completed' AND a.completed_at IS NOT NULL AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0) "
                "THEN TIMESTAMPDIFF(SECOND, a.created_at, a.completed_at) END) "
                "AS average_processing_seconds FROM skin_analyses a"
            )
            scans = cursor.fetchone()
            cursor.execute(
                "SELECT COUNT(DISTINCT user_id) AS monthly_active_users "
                "FROM skin_analyses WHERE created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)"
            )
            monthly_active = cursor.fetchone()
            cursor.execute(
                "SELECT COUNT(*) AS pending_reports FROM support_reports "
                "WHERE status IN ('pending', 'in_progress')"
            )
            support = cursor.fetchone()
            cursor.execute(
                "SELECT COUNT(*) AS pending_review_reports FROM review_reports "
                "WHERE status = 'pending'"
            )
            review_reports = cursor.fetchone()
            cursor.execute(
                "SELECT COUNT(*) AS open_issues FROM ("
                "SELECT a.analysis_id AS issue_id FROM skin_analyses a "
                "WHERE a.status = 'failed' AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0) AND COALESCE(("
                "SELECT JSON_UNQUOTE(JSON_EXTRACT(l.details, '$.status')) "
                "FROM staff_audit_logs l WHERE l.action = 'admin_issue_status' "
                "AND l.target_type = 'analysis_issue' AND l.target_id = a.analysis_id "
                "ORDER BY l.log_id DESC LIMIT 1), 'open') NOT IN ('reviewed', 'resolved') "
                "UNION ALL "
                "SELECT i.image_id AS issue_id FROM skin_images i "
                "WHERE i.quality_passed = 0 AND COALESCE(("
                "SELECT JSON_UNQUOTE(JSON_EXTRACT(l.details, '$.status')) "
                "FROM staff_audit_logs l WHERE l.action = 'admin_issue_status' "
                "AND l.target_type = 'image_issue' AND l.target_id = i.image_id "
                "ORDER BY l.log_id DESC LIMIT 1), 'open') NOT IN ('reviewed', 'resolved')"
                ") AS issues"
            )
            issues = cursor.fetchone()
            weekly = _week_activity(cursor)
            cursor.execute(
                "SELECT l.log_id, l.action, l.target_type, l.target_id, l.details, "
                "l.created_at, u.full_name AS actor_name "
                "FROM staff_audit_logs l JOIN users u ON u.user_id = l.actor_id "
                "ORDER BY l.created_at DESC, l.log_id DESC LIMIT 5"
            )
            activity = normalize_dates(cursor.fetchall())
    return {
        "users": users,
        "products": products,
        "scans": scans,
        "monthly_active_users": monthly_active["monthly_active_users"],
        "pending_reports": support["pending_reports"],
        "pending_review_reports": review_reports["pending_review_reports"],
        "open_issues": issues["open_issues"],
        "weekly_scans": weekly,
        "recent_activity": activity,
    }


def fetch_admin_users() -> list[dict]:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT u.user_id, u.full_name, u.email, u.role, u.account_status, "
                "u.created_at, COUNT(a.analysis_id) AS scan_count "
                "FROM users u LEFT JOIN skin_analyses a ON a.user_id = u.user_id "
                "WHERE u.role = 'user' "
                "GROUP BY u.user_id, u.full_name, u.email, u.role, u.account_status, "
                "u.created_at ORDER BY u.created_at DESC, u.user_id DESC"
            )
            return normalize_dates(cursor.fetchall())


def get_product_category_id(cursor, category_name: str) -> int:
    cursor.execute(
        "SELECT category_id FROM product_categories "
        "WHERE LOWER(TRIM(category_name)) = LOWER(TRIM(%s))",
        (category_name,),
    )
    category = cursor.fetchone()
    if category is None:
        raise HTTPException(status_code=422, detail="Choose a category that exists.")
    return category["category_id"]


def fetch_admin_products() -> list[dict]:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT p.product_id, p.product_name, p.brand, c.category_name AS category, "
                "p.description, p.full_ingredients, CAST(p.key_ingredients AS CHAR) AS key_ingredients, "
                "p.image_path, p.is_active, "
                "p.created_at, COALESCE(r.review_count, 0) AS review_count "
                "FROM products p "
                "LEFT JOIN product_categories c ON c.category_id = p.category_id "
                "LEFT JOIN (SELECT product_id, COUNT(*) AS review_count "
                "FROM product_reviews WHERE status <> 'hidden' GROUP BY product_id) r "
                "ON r.product_id = p.product_id "
                "ORDER BY p.created_at DESC, p.product_id DESC"
            )
            return normalize_dates(cursor.fetchall())


_SCAN_RESULT_COLUMNS = (
    "(SELECT c.concern_name FROM analysis_results ar "
    "JOIN skin_concerns c ON c.concern_id = ar.concern_id "
    "WHERE ar.analysis_id = a.analysis_id ORDER BY ar.result_id LIMIT 1) AS result_label, "
    "(SELECT ar.confidence FROM analysis_results ar "
    "WHERE ar.analysis_id = a.analysis_id ORDER BY ar.result_id LIMIT 1) AS result_confidence, "
)


def _photo_status(scan: dict) -> str:
    """'available', 'private' (user opted out of admin viewing) or 'none'."""
    if not scan.get("image_url"):
        return "none"
    return "private" if scan.get("scan_photos_private") else "available"


def fetch_scan_records() -> list[dict]:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT a.analysis_id, a.user_id, a.analysis_type, a.status, a.model_name, "
                + _SCAN_RESULT_COLUMNS +
                "a.error_code, a.error_message, a.created_at, "
                "a.completed_at, u.full_name AS user_name, "
                "a.image_url, u.scan_photos_private, "
                "EXISTS (SELECT 1 FROM skin_images i WHERE i.analysis_id = a.analysis_id "
                "AND i.quality_passed = 0) AS quality_rejected "
                "FROM skin_analyses a LEFT JOIN users u ON u.user_id = a.user_id "
                "ORDER BY a.created_at DESC, a.analysis_id DESC"
            )
            records = cursor.fetchall()
    for record in records:
        record["photo_status"] = _photo_status(record)
        record.pop("image_url", None)
        record.pop("scan_photos_private", None)
    return normalize_dates(records)


def fetch_scan_detail(analysis_id: int) -> dict | None:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT a.analysis_id, a.user_id, a.analysis_type, a.status, a.model_name, "
                "a.guidance_text, a.result_details, a.image_url, u.scan_photos_private, "
                "a.error_code, a.error_message, a.created_at, a.completed_at, "
                "u.full_name AS user_name "
                "FROM skin_analyses a LEFT JOIN users u ON u.user_id = a.user_id "
                "WHERE a.analysis_id = %s",
                (analysis_id,),
            )
            scan = cursor.fetchone()
            if not scan:
                return None
            cursor.execute(
                "SELECT c.concern_name AS prediction, ar.confidence, ar.severity_score, "
                "ar.is_uncertain "
                "FROM analysis_results ar JOIN skin_concerns c ON c.concern_id = ar.concern_id "
                "WHERE ar.analysis_id = %s ORDER BY ar.result_id",
                (analysis_id,),
            )
            results = cursor.fetchall()
            cursor.execute(
                "SELECT quality_passed, quality_reason, uploaded_at "
                "FROM skin_images WHERE analysis_id = %s ORDER BY uploaded_at DESC, image_id DESC",
                (analysis_id,),
            )
            images = cursor.fetchall()
    details = scan.pop("result_details")
    if isinstance(details, (str, bytes)):
        details = json.loads(details)
    details = details or {}
    try:
        ingredients = json.loads(scan.pop("guidance_text") or "[]")
    except ValueError:
        ingredients = []
    scan["photo_status"] = _photo_status(scan)
    scan.pop("image_url", None)
    scan.pop("scan_photos_private", None)
    for result in results:
        if result["confidence"] is not None:
            result["confidence"] = float(result["confidence"])
    return {
        "scan": normalize_dates([scan])[0],
        "results": normalize_dates(results),
        "images": normalize_dates(images),
        "guidance": {
            "saved_by_user": bool(details),
            "professional_review": bool(details.get("concern")),
            "symptoms": details.get("symptoms") or {},
            "guidance_title": details.get("guidanceTitle", ""),
            "guidance_note": details.get("guidanceNote", ""),
            "skincare_tips": details.get("skincareTips") or [],
            "ingredients": ingredients if isinstance(ingredients, list) else [],
        },
    }


SCAN_RESULT_TYPES = ("skincare", "condition", "hair", "nail")
SCAN_RESULTS_DAYS = 30
SCAN_RESULTS_TABLE_LIMIT = 200


def fetch_scan_results(analysis_type: str) -> dict:
    """Per-type dashboard data: counts, daily volume, result mix and recent scans."""
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT analysis_type, COUNT(*) AS total FROM skin_analyses "
                "WHERE status = 'completed' GROUP BY analysis_type"
            )
            type_totals = {row["analysis_type"]: int(row["total"]) for row in cursor.fetchall()}
            cursor.execute(
                "SELECT a.analysis_id, a.user_id, u.full_name AS user_name, a.created_at, "
                "a.result_details, a.image_url, u.scan_photos_private, "
                "c.concern_name AS result_label, ar.confidence AS result_confidence, ar.is_uncertain "
                "FROM skin_analyses a "
                "LEFT JOIN users u ON u.user_id = a.user_id "
                "LEFT JOIN (SELECT analysis_id, MIN(result_id) AS result_id FROM analysis_results "
                "  GROUP BY analysis_id) first_result ON first_result.analysis_id = a.analysis_id "
                "LEFT JOIN analysis_results ar ON ar.result_id = first_result.result_id "
                "LEFT JOIN skin_concerns c ON c.concern_id = ar.concern_id "
                "WHERE a.status = 'completed' AND a.analysis_type = %s "
                "ORDER BY a.created_at DESC, a.analysis_id DESC",
                (analysis_type,),
            )
            rows = cursor.fetchall()

    today = datetime.now(timezone.utc).date()  # created_at is stored in UTC
    window_start = today.toordinal() - (SCAN_RESULTS_DAYS - 1)
    daily = {date.fromordinal(window_start + offset).isoformat(): 0 for offset in range(SCAN_RESULTS_DAYS)}
    mix: dict[str, dict] = {}
    scans = []
    confidences = []
    summary = {"total": len(rows), "last_30_days": 0, "uncertain": 0, "review_flagged": 0,
               "photos_available": 0, "photos_private": 0}
    for row in rows:
        details = row["result_details"]
        if isinstance(details, (str, bytes)):
            try:
                details = json.loads(details)
            except ValueError:
                details = None
        details = details or {}
        created = row["created_at"]
        day = created.date().isoformat() if hasattr(created, "date") else str(created)[:10]
        if day in daily:
            daily[day] += 1
            summary["last_30_days"] += 1
        confidence = float(row["result_confidence"]) if row["result_confidence"] is not None else None
        uncertain = bool(row["is_uncertain"])
        label = row["result_label"] or "Not recorded"
        bucket = mix.setdefault(label, {"label": label, "total": 0, "confidence_sum": 0.0, "scored": 0})
        bucket["total"] += 1
        if confidence is not None:
            confidences.append(confidence)
            bucket["confidence_sum"] += confidence
            bucket["scored"] += 1
        summary["uncertain"] += uncertain
        summary["review_flagged"] += bool(details.get("concern"))
        photo_status = _photo_status(row)
        if photo_status == "available":
            summary["photos_available"] += 1
        elif photo_status == "private":
            summary["photos_private"] += 1
        if len(scans) < SCAN_RESULTS_TABLE_LIMIT:
            scans.append({
                "analysis_id": row["analysis_id"],
                "user_id": row["user_id"],
                "user_name": row["user_name"],
                "created_at": created,
                "result_label": row["result_label"],
                "result_confidence": confidence,
                "is_uncertain": uncertain,
                "professional_review": bool(details.get("concern")),
                "photo_status": photo_status,
            })
    summary["average_confidence"] = sum(confidences) / len(confidences) if confidences else None
    results = sorted(
        ({"label": item["label"], "total": item["total"],
          "average_confidence": item["confidence_sum"] / item["scored"] if item["scored"] else None}
         for item in mix.values()),
        key=lambda item: (-item["total"], item["label"]),
    )
    return {
        "type": analysis_type,
        "types": [{"type": name, "total": type_totals.get(name, 0)} for name in SCAN_RESULT_TYPES],
        "summary": summary,
        "daily": [{"date": day, "total": total} for day, total in daily.items()],
        "results": results,
        "scans": normalize_dates(scans),
    }


def fetch_scan_photo_source(analysis_id: int) -> dict | None:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT a.image_url, u.scan_photos_private FROM skin_analyses a "
                "JOIN users u ON u.user_id = a.user_id WHERE a.analysis_id = %s",
                (analysis_id,),
            )
            return cursor.fetchone()


def fetch_analysis_summary() -> dict:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT COUNT(*) AS total, "
                "COALESCE(SUM(a.status = 'completed' AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0)), 0) AS completed, "
                "COALESCE(SUM(a.status = 'failed' AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0)), 0) AS failed, "
                "COALESCE(SUM(a.status IN ('pending', 'processing')), 0) AS in_progress, "
                "AVG(CASE WHEN a.status = 'completed' AND a.completed_at IS NOT NULL AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0) "
                "THEN TIMESTAMPDIFF(SECOND, a.created_at, a.completed_at) END) "
                "AS average_seconds FROM skin_analyses a"
            )
            summary = cursor.fetchone()
            cursor.execute(
                "SELECT COUNT(*) AS total, "
                "COALESCE(SUM(quality_passed = 1), 0) AS passed, "
                "COALESCE(SUM(quality_passed = 0), 0) AS failed "
                "FROM skin_images WHERE quality_passed IS NOT NULL"
            )
            images = cursor.fetchone()
            cursor.execute(
                "SELECT analysis_id, analysis_type, completed_at "
                "FROM skin_analyses a WHERE a.status = 'completed' AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0) "
                "ORDER BY completed_at DESC, analysis_id DESC LIMIT 1"
            )
            latest = cursor.fetchone()
            if latest:
                normalize_dates([latest])
            cursor.execute(
                "SELECT DATE(created_at) AS activity_date, "
                "AVG(TIMESTAMPDIFF(SECOND, created_at, completed_at)) AS average_seconds "
                "FROM skin_analyses a WHERE a.status = 'completed' AND a.completed_at IS NOT NULL "
                "AND NOT EXISTS (SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0) "
                "AND created_at >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) "
                "GROUP BY DATE(created_at) ORDER BY activity_date"
            )
            processing_trend = normalize_dates(cursor.fetchall())
            cursor.execute(
                "SELECT activity_type, analysis_id, occurred_at, status "
                "FROM ("
                "SELECT 'scan_submitted' AS activity_type, a.analysis_id, a.created_at AS occurred_at, "
                "'submitted' AS status "
                "FROM skin_analyses a "
                "UNION ALL "
                "SELECT 'analysis_completed' AS activity_type, a.analysis_id, "
                "a.completed_at AS occurred_at, 'completed' AS status "
                "FROM skin_analyses a WHERE a.status = 'completed' AND a.completed_at IS NOT NULL "
                "AND NOT EXISTS (SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0) "
                "UNION ALL "
                "SELECT 'quality_rejected' AS activity_type, i.analysis_id, "
                "i.uploaded_at AS occurred_at, 'quality_rejected' AS status "
                "FROM skin_images i WHERE i.quality_passed = 0 "
                "UNION ALL "
                "SELECT 'technical_issue' AS activity_type, a.analysis_id, "
                "COALESCE(a.completed_at, a.created_at) AS occurred_at, 'failed' AS status "
                "FROM skin_analyses a WHERE a.status = 'failed' AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0) "
                "UNION ALL "
                "SELECT 'issue_followup_updated' AS activity_type, "
                "CASE WHEN l.target_type = 'analysis_issue' THEN l.target_id "
                "ELSE i.analysis_id END AS analysis_id, l.created_at AS occurred_at, "
                "JSON_UNQUOTE(JSON_EXTRACT(l.details, '$.status')) AS status "
                "FROM staff_audit_logs l LEFT JOIN skin_images i "
                "ON l.target_type = 'image_issue' AND i.image_id = l.target_id "
                "WHERE l.action = 'admin_issue_status' "
                ") AS ai_events "
                "ORDER BY occurred_at DESC LIMIT 12"
            )
            recent_activities = normalize_dates(cursor.fetchall())
    return {
        "summary": summary,
        "images": images,
        "latest": latest,
        "processing_trend": processing_trend,
        "recent_activities": recent_activities,
    }


def fetch_admin_issues() -> list[dict]:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT 'analysis' AS issue_type, a.analysis_id AS target_id, "
                "a.analysis_id, u.full_name AS user_name, 'Analysis failed' AS issue, "
                "COALESCE(a.error_code, a.error_message, 'Analysis failed') AS details, "
                "a.created_at AS detected_at, 'High' AS severity, "
                "COALESCE((SELECT JSON_UNQUOTE(JSON_EXTRACT(l.details, '$.status')) "
                "FROM staff_audit_logs l WHERE l.action = 'admin_issue_status' "
                "AND l.target_type = 'analysis_issue' AND l.target_id = a.analysis_id "
                "ORDER BY l.log_id DESC LIMIT 1), 'open') AS review_status, "
                "(SELECT JSON_UNQUOTE(JSON_EXTRACT(l.details, '$.note')) "
                "FROM staff_audit_logs l WHERE l.action = 'admin_issue_status' "
                "AND l.target_type = 'analysis_issue' AND l.target_id = a.analysis_id "
                "ORDER BY l.log_id DESC LIMIT 1) AS review_note "
                "FROM skin_analyses a JOIN users u ON u.user_id = a.user_id "
                "WHERE a.status = 'failed' AND NOT EXISTS ("
                "SELECT 1 FROM skin_images qi WHERE qi.analysis_id = a.analysis_id "
                "AND qi.quality_passed = 0) "
                "UNION ALL "
                "SELECT 'image' AS issue_type, i.image_id AS target_id, "
                "a.analysis_id, u.full_name AS user_name, 'Image quality check failed' AS issue, "
                "COALESCE(i.quality_reason, 'Image quality check failed') AS details, "
                "i.uploaded_at AS detected_at, 'Medium' AS severity, "
                "COALESCE((SELECT JSON_UNQUOTE(JSON_EXTRACT(l.details, '$.status')) "
                "FROM staff_audit_logs l WHERE l.action = 'admin_issue_status' "
                "AND l.target_type = 'image_issue' AND l.target_id = i.image_id "
                "ORDER BY l.log_id DESC LIMIT 1), 'open') AS review_status, "
                "(SELECT JSON_UNQUOTE(JSON_EXTRACT(l.details, '$.note')) "
                "FROM staff_audit_logs l WHERE l.action = 'admin_issue_status' "
                "AND l.target_type = 'image_issue' AND l.target_id = i.image_id "
                "ORDER BY l.log_id DESC LIMIT 1) AS review_note "
                "FROM skin_images i JOIN skin_analyses a ON a.analysis_id = i.analysis_id "
                "JOIN users u ON u.user_id = a.user_id WHERE i.quality_passed = 0 "
                "ORDER BY detected_at DESC LIMIT 200"
            )
            return normalize_dates(cursor.fetchall())


def fetch_support_reports() -> list[dict]:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT r.report_id, r.category, r.subject, r.description, r.status, "
                "r.created_at, r.updated_at, u.full_name AS reporter_name "
                "FROM support_reports r JOIN users u ON u.user_id = r.reporter_id "
                "ORDER BY r.created_at DESC, r.report_id DESC LIMIT 200"
            )
            return normalize_dates(cursor.fetchall())


def fetch_review_reports() -> list[dict]:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT rr.report_id, rr.review_id, rr.reason, rr.details, rr.status, "
                "rr.created_at, rr.resolved_at, r.rating, r.review_text, reporter.full_name AS reporter_name, "
                "reviewer.full_name AS reviewer_name, p.product_name "
                "FROM review_reports rr "
                "JOIN product_reviews r ON r.review_id = rr.review_id "
                "JOIN users reporter ON reporter.user_id = rr.reporter_id "
                "JOIN users reviewer ON reviewer.user_id = r.user_id "
                "JOIN products p ON p.product_id = r.product_id "
                "ORDER BY rr.created_at DESC, rr.report_id DESC LIMIT 200"
            )
            return normalize_dates(cursor.fetchall())


def fetch_admin_logs() -> list[dict]:
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT l.log_id, l.action, l.target_type, l.target_id, l.details, "
                "l.created_at, u.full_name AS actor_name, u.email AS actor_email, "
                "u.role AS actor_role "
                "FROM staff_audit_logs l LEFT JOIN users u ON u.user_id = l.actor_id "
                "ORDER BY l.created_at DESC, l.log_id DESC LIMIT 200"
            )
            staff_logs = normalize_dates(cursor.fetchall())
            cursor.execute(
                "SELECT l.log_id, l.result, l.failure_reason, l.created_at, "
                "COALESCE(u.full_name, 'Unknown account') AS actor_name, "
                "u.email AS actor_email, u.role AS actor_role "
                "FROM login_logs l LEFT JOIN users u ON u.user_id = l.user_id "
                "ORDER BY l.created_at DESC, l.log_id DESC LIMIT 200"
            )
            login_logs = normalize_dates(cursor.fetchall())

    for log in staff_logs:
        log["source"] = "staff"
        log["result"] = "recorded"
    for log in login_logs:
        log["source"] = "login"
        log["action"] = "login_" + log["result"]
        log["target_type"] = "login"
        log["target_id"] = None

    logs = staff_logs + login_logs
    logs.sort(key=lambda log: (log["created_at"], int(log["log_id"])), reverse=True)
    return logs[:200]


@app.get("/api/admin/overview")
def admin_overview(_admin: dict = Depends(require_admin)):
    try:
        return fetch_admin_overview()
    except Exception:
        logger.exception("Admin overview could not be loaded.")
        raise HTTPException(status_code=503, detail="Admin overview is temporarily unavailable.") from None


@app.get("/api/admin/users")
def admin_users(_admin: dict = Depends(require_admin)):
    try:
        return {"users": fetch_admin_users()}
    except Exception:
        logger.exception("Admin user list could not be loaded.")
        raise HTTPException(status_code=503, detail="User data is temporarily unavailable.") from None


@app.get("/api/admin/product-categories")
def admin_product_categories(_admin: dict = Depends(require_admin)):
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT category_id, category_name FROM product_categories ORDER BY category_name"
                )
                categories = cursor.fetchall()
        return {"categories": categories}
    except Exception:
        logger.exception("Admin product categories could not be loaded.")
        raise HTTPException(status_code=503, detail="Product categories are temporarily unavailable.") from None


@app.post("/api/admin/product-categories")
def admin_sync_product_categories(
    sync: ProductCategorySync,
    _admin: dict = Depends(require_admin),
):
    categories = []
    seen = set()
    for raw_category in sync.categories:
        category = raw_category.strip()
        if not category or len(category) > 100:
            raise HTTPException(status_code=422, detail="Category names must contain 1 to 100 characters.")
        key = category.casefold()
        if key not in seen:
            seen.add(key)
            categories.append(category)

    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                for category in categories:
                    cursor.execute(
                        "INSERT IGNORE INTO product_categories (category_name) VALUES (%s)",
                        (category,),
                    )
                cursor.execute(
                    "SELECT category_id, category_name FROM product_categories ORDER BY category_name"
                )
                saved_categories = cursor.fetchall()
            connection.commit()
        return {"categories": saved_categories}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin product categories could not be synchronized.")
        raise HTTPException(status_code=503, detail="Product categories could not be synchronized.") from None


@app.delete("/api/admin/product-categories/{category_id}")
def admin_delete_product_category(
    category_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    """Remove a category and archive its products while retaining review history."""
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT category_name FROM product_categories WHERE category_id = %s FOR UPDATE",
                    (category_id,),
                )
                category = cursor.fetchone()
                if category is None:
                    raise HTTPException(status_code=404, detail="Product category not found.")
                cursor.execute(
                    "UPDATE products SET is_active = 0 WHERE category_id = %s",
                    (category_id,),
                )
                archived_products = cursor.rowcount
                cursor.execute(
                    "DELETE FROM product_categories WHERE category_id = %s",
                    (category_id,),
                )
                write_audit_log(
                    cursor,
                    admin["user_id"],
                    "product_category_deleted",
                    "product_category",
                    category_id,
                    {"category_name": category["category_name"], "archived_products": archived_products},
                )
            connection.commit()
        return {
            "category_id": category_id,
            "category_name": category["category_name"],
            "archived_products": archived_products,
        }
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not delete product category %s.", category_id)
        raise HTTPException(status_code=503, detail="The product category could not be deleted.") from None


@app.get("/api/admin/products")
def admin_products(_admin: dict = Depends(require_admin)):
    try:
        return {"products": fetch_admin_products()}
    except Exception:
        logger.exception("Admin product list could not be loaded.")
        raise HTTPException(status_code=503, detail="Product data is temporarily unavailable.") from None


doctor_columns = (
    "display_name",
    "specialties",
    "special_interests",
    "clinic_name",
    "city",
    "address",
    "phone",
    "consultation_hours",
    "township",
    "source_url",
    "listing_key",
    "clinic_email",
    "clinic_website",
)
required_doctor_columns = {"display_name", "specialties", "clinic_name", "city", "address"}


def normalize_doctor_fields(fields: dict, *, required_fields: set[str]) -> dict:
    for name, value in fields.items():
        if isinstance(value, str):
            value = value.strip()
        if name in required_fields and not value:
            raise HTTPException(status_code=422, detail=f"{name.replace('_', ' ').capitalize()} cannot be blank.")
        if value == "":
            value = None
        fields[name] = value
    return fields


@app.get("/api/admin/doctors")
def admin_doctors(_admin: dict = Depends(require_admin)):
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT doctor_id, display_name, specialties, special_interests, clinic_name, "
                    "city, address, phone, consultation_hours, township, source_url, listing_key, "
                    "clinic_email, clinic_website FROM doctors ORDER BY display_name, doctor_id"
                )
                doctors = cursor.fetchall()
        return {"doctors": doctors}
    except Exception:
        logger.exception("Admin doctor directory could not be loaded.")
        raise HTTPException(status_code=503, detail="Doctor data is temporarily unavailable.") from None


@app.post("/api/admin/doctors", status_code=201)
def admin_create_doctor(doctor: DoctorCreate, admin: dict = Depends(require_admin)):
    fields = normalize_doctor_fields(doctor.model_dump(), required_fields=required_doctor_columns)
    columns = ", ".join(doctor_columns)
    placeholders = ", ".join(["%s"] * len(doctor_columns))
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    f"INSERT INTO doctors ({columns}) VALUES ({placeholders})",
                    tuple(fields.get(column) for column in doctor_columns),
                )
                doctor_id = cursor.lastrowid
                write_audit_log(
                    cursor,
                    admin["user_id"],
                    "doctor_created",
                    "doctor",
                    doctor_id,
                    {"display_name": fields["display_name"]},
                )
            connection.commit()
        return {"doctor_id": doctor_id}
    except IntegrityError as error:
        if error.args and error.args[0] == 1062:
            raise HTTPException(status_code=409, detail="That listing key is already in use.") from None
        logger.exception("Admin could not create a doctor listing.")
        raise HTTPException(status_code=503, detail="The doctor listing could not be saved.") from None
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not create a doctor listing.")
        raise HTTPException(status_code=503, detail="The doctor listing could not be saved.") from None


@app.patch("/api/admin/doctors/{doctor_id}")
def admin_update_doctor(
    update: DoctorUpdate,
    doctor_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    fields = update.model_dump(exclude_unset=True)
    if not fields:
        raise HTTPException(status_code=422, detail="Provide at least one doctor field to update.")
    fields = normalize_doctor_fields(fields, required_fields=required_doctor_columns)
    assignments = ", ".join(f"{column} = %s" for column in fields)
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT doctor_id FROM doctors WHERE doctor_id = %s FOR UPDATE",
                    (doctor_id,),
                )
                if cursor.fetchone() is None:
                    raise HTTPException(status_code=404, detail="Doctor listing not found.")
                cursor.execute(
                    f"UPDATE doctors SET {assignments} WHERE doctor_id = %s",
                    (*fields.values(), doctor_id),
                )
                write_audit_log(
                    cursor,
                    admin["user_id"],
                    "doctor_updated",
                    "doctor",
                    doctor_id,
                    {"updated_fields": list(fields)},
                )
            connection.commit()
        return {"doctor_id": doctor_id}
    except IntegrityError as error:
        if error.args and error.args[0] == 1062:
            raise HTTPException(status_code=409, detail="That listing key is already in use.") from None
        logger.exception("Admin could not update a doctor listing.")
        raise HTTPException(status_code=503, detail="The doctor listing could not be updated.") from None
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not update a doctor listing.")
        raise HTTPException(status_code=503, detail="The doctor listing could not be updated.") from None


@app.delete("/api/admin/doctors/{doctor_id}")
def admin_delete_doctor(doctor_id: int = Path(..., gt=0), admin: dict = Depends(require_admin)):
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT display_name FROM doctors WHERE doctor_id = %s FOR UPDATE",
                    (doctor_id,),
                )
                doctor = cursor.fetchone()
                if doctor is None:
                    raise HTTPException(status_code=404, detail="Doctor listing not found.")
                cursor.execute("DELETE FROM doctors WHERE doctor_id = %s", (doctor_id,))
                write_audit_log(
                    cursor,
                    admin["user_id"],
                    "doctor_deleted",
                    "doctor",
                    doctor_id,
                    {"display_name": doctor["display_name"]},
                )
            connection.commit()
        return {"doctor_id": doctor_id}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not delete a doctor listing.")
        raise HTTPException(status_code=503, detail="The doctor listing could not be deleted.") from None


@app.post("/api/admin/product-images", status_code=201)
async def admin_upload_product_image(
    file: UploadFile = File(...),
    _admin: dict = Depends(require_admin),
):
    try:
        image_data = await file.read(max_product_image_bytes + 1)
        if not image_data:
            raise HTTPException(status_code=422, detail="Choose an image file.")
        if len(image_data) > max_product_image_bytes:
            raise HTTPException(status_code=413, detail="Product images must be 5 MB or smaller.")
        extension = validate_product_image_content(file.content_type, image_data)
        settings = _cloudinary_settings()
        if not settings:
            raise HTTPException(
                status_code=503,
                detail="Cloudinary product-image storage is not configured.",
            )
        cloud_name, api_key, api_secret = settings
        params = {
            "folder": "skinwise/products",
            "public_id": f"product-{uuid.uuid4().hex}",
            "timestamp": str(int(time.time())),
        }
        params["signature"] = _cloudinary_signature(params, api_secret)
        params["api_key"] = api_key
        mime_type = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}[extension]
        params["file"] = f"data:{mime_type};base64," + base64.b64encode(image_data).decode("ascii")
        upload_url = (
            f"https://api.cloudinary.com/v1_1/{urllib.parse.quote(cloud_name, safe='')}/image/upload"
        )
        request = urllib.request.Request(
            upload_url,
            data=urllib.parse.urlencode(params).encode("ascii"),
            method="POST",
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            result = json.loads(response.read())
        image_path = result.get("secure_url") if isinstance(result, dict) else None
        parsed_image_path = urlsplit(image_path) if isinstance(image_path, str) else None
        if (
            parsed_image_path is None
            or parsed_image_path.scheme.lower() != "https"
            or parsed_image_path.netloc.lower() != "res.cloudinary.com"
            or len(image_path) > 500
        ):
            raise RuntimeError("Cloudinary returned an invalid product image URL.")
        return {"image_path": image_path}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin product image could not be uploaded to Cloudinary.")
        raise HTTPException(status_code=503, detail="The product image could not be uploaded.") from None
    finally:
        await file.close()


@app.post("/api/admin/products", status_code=201)
def admin_create_product(product: ProductCreate, admin: dict = Depends(require_admin)):
    try:
        product_name = product.product_name.strip()
        if not product_name:
            raise HTTPException(status_code=422, detail="Product name cannot be blank.")
        brand = (product.brand or "").strip() or None
        key_ingredients = _normalize_key_ingredients(product.key_ingredients, product.ingredients)
        category = product.category.strip()
        if not category:
            raise HTTPException(status_code=422, detail="Product category cannot be blank.")
        image_path = validate_product_image_path(product.image_path)
        with database_connection() as connection:
            with connection.cursor() as cursor:
                category_id = get_product_category_id(cursor, category)
                cursor.execute(
                    "INSERT INTO products "
                    "(product_name, brand, category_id, description, full_ingredients, "
                    "key_ingredients, image_path) VALUES (%s, %s, %s, %s, %s, %s, %s)",
                    (
                        product_name,
                        brand,
                        category_id,
                        product.description,
                        product.ingredients,
                        json.dumps(key_ingredients) if key_ingredients else None,
                        image_path,
                    ),
                )
                product_id = cursor.lastrowid
                write_audit_log(cursor, admin["user_id"], "product_created", "product", product_id)
            connection.commit()
        return {"product_id": product_id}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not create a product.")
        raise HTTPException(status_code=503, detail="The product could not be saved.") from None


@app.patch("/api/admin/products/{product_id}")
def admin_update_product(
    update: ProductUpdate,
    product_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    changes = update.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Provide at least one product field to update.")
    if any(field in changes and changes[field] is None for field in ("product_name", "is_active")):
        raise HTTPException(status_code=422, detail="Product name and active status cannot be null.")
    if "product_name" in changes and changes["product_name"] is not None:
        changes["product_name"] = changes["product_name"].strip()
        if not changes["product_name"]:
            raise HTTPException(status_code=422, detail="Product name cannot be blank.")
    if "brand" in changes and changes["brand"] is not None:
        changes["brand"] = changes["brand"].strip() or None
    if "key_ingredients" in changes and (
        changes["key_ingredients"] is not None or changes.get("ingredients")
    ):
        # Admin's form sends both fields; canonical ingredients found in the
        # full list are kept even when the key ingredient box is left empty.
        key_ingredients = _normalize_key_ingredients(
            changes["key_ingredients"], changes.get("ingredients")
        )
        changes["key_ingredients"] = json.dumps(key_ingredients) if key_ingredients else None
    if "category" in changes:
        if changes["category"] is None or not changes["category"].strip():
            raise HTTPException(status_code=422, detail="Product category cannot be blank.")
        changes["category"] = changes["category"].strip()
    if "image_path" in changes:
        changes["image_path"] = validate_product_image_path(changes["image_path"])
    column_by_field = {
        "product_name": "product_name",
        "brand": "brand",
        "category": "category_id",
        "description": "description",
        "ingredients": "full_ingredients",
        "key_ingredients": "key_ingredients",
        "image_path": "image_path",
        "is_active": "is_active",
    }
    if not set(changes).issubset(column_by_field):
        raise HTTPException(status_code=422, detail="The product update contains unsupported fields.")
    audit_changes = changes.copy()
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                if "category" in changes:
                    changes["category"] = get_product_category_id(cursor, changes["category"])
                assignments = ", ".join(
                    f"{column_by_field[field]} = %s" for field in changes
                )
                values = list(changes.values())
                cursor.execute(
                    f"UPDATE products SET {assignments} WHERE product_id = %s",
                    [*values, product_id],
                )
                if cursor.rowcount == 0:
                    cursor.execute("SELECT product_id FROM products WHERE product_id = %s", (product_id,))
                    if not cursor.fetchone():
                        raise HTTPException(status_code=404, detail="Product not found.")
                write_audit_log(
                    cursor, admin["user_id"], "product_updated", "product", product_id, audit_changes
                )
            connection.commit()
        return {"product_id": product_id}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not update a product.")
        raise HTTPException(status_code=503, detail="The product could not be updated.") from None


@app.patch("/api/admin/users/{user_id}")
def admin_update_user(
    update: UserUpdate,
    user_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    changes = update.model_dump(exclude_unset=True)
    if not changes:
        raise HTTPException(status_code=422, detail="Provide an account status.")
    if any(value is None for value in changes.values()):
        raise HTTPException(status_code=422, detail="Account status cannot be null.")
    if user_id == admin["user_id"]:
        raise HTTPException(status_code=403, detail="You cannot change your own admin account here.")
    assignments = ", ".join(f"{field} = %s" for field in changes)
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute("SELECT role FROM users WHERE user_id = %s", (user_id,))
                target = cursor.fetchone()
                if not target:
                    raise HTTPException(status_code=404, detail="User not found.")
                if target["role"] == "admin":
                    raise HTTPException(status_code=403, detail="Admin accounts cannot be changed here.")
                cursor.execute(
                    f"UPDATE users SET {assignments} WHERE user_id = %s",
                    [*changes.values(), user_id],
                )
                if changes.get("account_status") == "banned":
                    # Sign the user out everywhere; they stay out until an admin unbans them.
                    cursor.execute(
                        "UPDATE user_sessions SET revoked_at = UTC_TIMESTAMP() "
                        "WHERE user_id = %s AND revoked_at IS NULL",
                        (user_id,),
                    )
                write_audit_log(cursor, admin["user_id"], "user_updated", "user", user_id, changes)
            connection.commit()
        return {"user_id": user_id}
    except HTTPException:
        raise
    except Exception as exc:
        if changes.get("account_status") == "banned" and getattr(exc, "args", (None,))[0] == 1265:
            # users.account_status has no 'banned' value until migrations/003_ban_status.sql is applied.
            raise HTTPException(
                status_code=503,
                detail="Banning needs the database update in migrations/003_ban_status.sql.",
            ) from None
        logger.exception("Admin could not update a user account.")
        raise HTTPException(status_code=503, detail="The user account could not be updated.") from None


@app.get("/api/admin/scan-records")
def admin_scan_records(_admin: dict = Depends(require_admin)):
    try:
        return {"scans": fetch_scan_records()}
    except Exception:
        logger.exception("Admin scan history could not be loaded.")
        raise HTTPException(status_code=503, detail="Scan history is temporarily unavailable.") from None


@app.get("/api/admin/scan-records/{analysis_id}")
def admin_scan_detail(
    analysis_id: int = Path(..., gt=0),
    _admin: dict = Depends(require_admin),
):
    try:
        detail = fetch_scan_detail(analysis_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="Scan record not found.")
        return detail
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin scan details could not be loaded.")
        raise HTTPException(status_code=503, detail="Scan details are temporarily unavailable.") from None


@app.get("/api/admin/scan-results")
def admin_scan_results(
    analysis_type: Literal["skincare", "condition", "hair", "nail"] = Query("skincare", alias="type"),
    _admin: dict = Depends(require_admin),
):
    try:
        return fetch_scan_results(analysis_type)
    except Exception:
        logger.exception("Admin scan results could not be loaded.")
        raise HTTPException(status_code=503, detail="Scan results are temporarily unavailable.") from None


@app.get("/api/admin/scan-records/{analysis_id}/photo")
def admin_scan_photo(
    analysis_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    """Stream a scan photo to an admin unless the user keeps photos private.

    Each view is written to the staff audit log.
    """
    try:
        source = fetch_scan_photo_source(analysis_id)
    except Exception:
        logger.exception("Admin scan photo lookup failed.")
        raise HTTPException(status_code=503, detail="The scan photo is temporarily unavailable.") from None
    if not source:
        raise HTTPException(status_code=404, detail="Scan record not found.")
    if source["scan_photos_private"]:
        raise HTTPException(status_code=404, detail="This user keeps scan photos private.")
    if not source["image_url"]:
        raise HTTPException(status_code=404, detail="No photo is stored for this scan.")
    try:
        data, media_type = fetch_scan_image(source["image_url"])
        with database_connection() as connection:
            with connection.cursor() as cursor:
                write_audit_log(cursor, admin["user_id"], "scan_photo_viewed", "skin_analysis", analysis_id)
            connection.commit()
    except Exception:
        logger.exception("Admin scan photo %s could not be loaded.", analysis_id)
        raise HTTPException(status_code=503, detail="The scan photo is temporarily unavailable.") from None
    return Response(
        content=data,
        media_type=media_type,
        headers={"Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"},
    )


@app.get("/api/admin/analysis-summary")
def admin_analysis_summary(_admin: dict = Depends(require_admin)):
    try:
        return fetch_analysis_summary()
    except Exception:
        logger.exception("Admin analysis summary could not be loaded.")
        raise HTTPException(status_code=503, detail="Analysis data is temporarily unavailable.") from None


@app.get("/api/admin/issues")
def admin_issues(_admin: dict = Depends(require_admin)):
    try:
        return {"issues": fetch_admin_issues()}
    except Exception:
        logger.exception("Admin issue queue could not be loaded.")
        raise HTTPException(status_code=503, detail="Analysis issues are temporarily unavailable.") from None


@app.patch("/api/admin/issues/{issue_type}/{target_id}")
def admin_update_issue(
    update: IssueUpdate,
    issue_type: Literal["analysis", "image"],
    target_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    note = update.note.strip()
    if not note:
        raise HTTPException(status_code=422, detail="Add a short note describing the follow-up.")
    target_table = "skin_analyses" if issue_type == "analysis" else "skin_images"
    target_column = "analysis_id" if issue_type == "analysis" else "image_id"
    issue_filter = "status = 'failed'" if issue_type == "analysis" else "quality_passed = 0"
    target_type = f"{issue_type}_issue"
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    f"SELECT {target_column} FROM {target_table} "
                    f"WHERE {target_column} = %s AND {issue_filter}",
                    (target_id,),
                )
                if not cursor.fetchone():
                    raise HTTPException(status_code=404, detail="Analysis issue not found.")
                write_audit_log(
                    cursor,
                    admin["user_id"],
                    "admin_issue_status",
                    target_type,
                    target_id,
                    {"status": update.status, "note": note},
                )
            connection.commit()
        return {
            "issue_type": issue_type,
            "target_id": target_id,
            "status": update.status,
            "note": note,
        }
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not update issue status.")
        raise HTTPException(status_code=503, detail="The issue status could not be updated.") from None


@app.get("/api/admin/support-reports")
def admin_support_reports(_admin: dict = Depends(require_admin)):
    try:
        return {"reports": fetch_support_reports()}
    except Exception:
        logger.exception("Admin support reports could not be loaded.")
        raise HTTPException(status_code=503, detail="Support reports are temporarily unavailable.") from None


@app.get("/api/admin/notifications")
def admin_notifications(admin: dict = Depends(require_admin)):
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT notification_id, title, message, target_type, target_id, "
                    "is_read, created_at FROM notifications "
                    "WHERE user_id = %s AND type = 'support_report' "
                    "ORDER BY created_at DESC, notification_id DESC LIMIT 50",
                    (admin["user_id"],),
                )
                notifications = cursor.fetchall()
        return {"notifications": notifications}
    except Exception:
        logger.exception("Admin notifications could not be loaded.")
        raise HTTPException(status_code=503, detail="Notifications are temporarily unavailable.") from None


@app.patch("/api/admin/notifications/{notification_id}/read")
def admin_mark_notification_read(
    notification_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, UTC_TIMESTAMP()) "
                    "WHERE notification_id = %s AND user_id = %s AND type = 'support_report'",
                    (notification_id, admin["user_id"]),
                )
                if cursor.rowcount == 0:
                    cursor.execute(
                        "SELECT notification_id FROM notifications "
                        "WHERE notification_id = %s AND user_id = %s AND type = 'support_report'",
                        (notification_id, admin["user_id"]),
                    )
                    if not cursor.fetchone():
                        raise HTTPException(status_code=404, detail="Notification not found.")
            connection.commit()
        return {"notification_id": notification_id, "is_read": True}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin notification could not be marked read.")
        raise HTTPException(status_code=503, detail="The notification could not be updated.") from None


@app.patch("/api/admin/notifications/read-all")
def admin_mark_all_notifications_read(admin: dict = Depends(require_admin)):
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "UPDATE notifications SET is_read = 1, read_at = COALESCE(read_at, UTC_TIMESTAMP()) "
                    "WHERE user_id = %s AND type = 'support_report' AND is_read = 0",
                    (admin["user_id"],),
                )
            connection.commit()
        return {"is_read": True}
    except Exception:
        logger.exception("Admin notifications could not be marked read.")
        raise HTTPException(status_code=503, detail="Notifications could not be updated.") from None


@app.get("/api/admin/review-reports")
def admin_review_reports(_admin: dict = Depends(require_admin)):
    try:
        return {"reports": fetch_review_reports()}
    except Exception:
        logger.exception("Admin product review reports could not be loaded.")
        raise HTTPException(status_code=503, detail="Product review reports are temporarily unavailable.") from None


@app.patch("/api/admin/review-reports/{report_id}")
def admin_update_review_report(
    update: ReviewReportUpdate,
    report_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    """Resolve, dismiss or reopen a user's report on a product review.

    The decision (who, when, previous status) is kept in staff_audit_logs; the
    live schema has no review_moderations table, so nothing is written there.
    """
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "SELECT review_id, status FROM review_reports WHERE report_id = %s",
                    (report_id,),
                )
                report = cursor.fetchone()
                if not report:
                    raise HTTPException(status_code=404, detail="Product review report not found.")
                if update.status == "pending":
                    cursor.execute(
                        "UPDATE review_reports SET status = 'pending', resolved_at = NULL "
                        "WHERE report_id = %s",
                        (report_id,),
                    )
                else:
                    cursor.execute(
                        "UPDATE review_reports SET status = %s, resolved_at = UTC_TIMESTAMP() "
                        "WHERE report_id = %s",
                        (update.status, report_id),
                    )
                write_audit_log(
                    cursor,
                    admin["user_id"],
                    "review_report_status_changed",
                    "review_report",
                    report_id,
                    {
                        "status": update.status,
                        "previous_status": report["status"],
                        "review_id": report["review_id"],
                    },
                )
            connection.commit()
        return {"report_id": report_id, "status": update.status}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not update a product review report.")
        raise HTTPException(status_code=503, detail="The product review report could not be updated.") from None


@app.patch("/api/admin/support-reports/{report_id}")
def admin_update_support_report(
    update: ReportUpdate,
    report_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    try:
        with database_connection() as connection:
            with connection.cursor() as cursor:
                cursor.execute(
                    "UPDATE support_reports SET status = %s, "
                    "resolved_at = CASE WHEN %s IN ('resolved', 'dismissed') "
                    "THEN UTC_TIMESTAMP() ELSE NULL END "
                    "WHERE report_id = %s",
                    (update.status, update.status, report_id),
                )
                if cursor.rowcount == 0:
                    cursor.execute(
                        "SELECT report_id FROM support_reports WHERE report_id = %s",
                        (report_id,),
                    )
                    if not cursor.fetchone():
                        raise HTTPException(status_code=404, detail="Support report not found.")
                write_audit_log(
                    cursor,
                    admin["user_id"],
                    "support_report_status_changed",
                    "support_report",
                    report_id,
                    {"status": update.status},
                )
            connection.commit()
        return {"report_id": report_id, "status": update.status}
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not update a support report.")
        raise HTTPException(status_code=503, detail="The support report could not be updated.") from None


@app.get("/api/admin/logs")
def admin_logs(_admin: dict = Depends(require_admin)):
    try:
        return {"logs": fetch_admin_logs()}
    except Exception:
        logger.exception("Admin audit logs could not be loaded.")
        raise HTTPException(status_code=503, detail="Audit logs are temporarily unavailable.") from None


@app.get("/api/admin/me")
def admin_profile(admin: dict = Depends(require_admin)):
    return {
        "user_id": admin["user_id"],
        "full_name": admin["full_name"],
        "email": admin["email"],
        "role": admin["role"],
    }


def update_staff_profile(update: ProfileUpdate, staff: dict) -> dict:
    full_name = update.full_name.strip()
    email = update.email.strip()
    if not full_name or "@" not in email or any(character.isspace() for character in email):
        raise HTTPException(status_code=422, detail="Enter a valid name and email address.")
    with database_connection() as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT user_id FROM users WHERE email = %s AND user_id <> %s",
                (email, staff["user_id"]),
            )
            if cursor.fetchone():
                raise HTTPException(status_code=409, detail="That email is already in use.")
            cursor.execute(
                "UPDATE users SET full_name = %s, email = %s WHERE user_id = %s",
                (full_name, email, staff["user_id"]),
            )
            write_audit_log(
                cursor,
                staff["user_id"],
                f"{staff['role']}_profile_updated",
                "user",
                staff["user_id"],
                {"full_name": full_name, "email": email},
            )
        connection.commit()
    return {
        "user_id": staff["user_id"],
        "full_name": full_name,
        "email": email,
        "role": staff["role"],
    }


@app.patch("/api/admin/me")
def admin_update_profile(update: ProfileUpdate, admin: dict = Depends(require_admin)):
    try:
        return update_staff_profile(update, admin)
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin profile could not be updated.")
        raise HTTPException(status_code=503, detail="The admin profile could not be updated.") from None


@app.get("/api/admin/product-reviews")
def admin_product_reviews(
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    date_from: date | None = None,
    date_to: date | None = None,
    status: Literal["public", "hidden", "all"] = "public",
    product_id: int | None = Query(None, gt=0),
    product_name: str | None = Query(None, max_length=120),
    _admin: dict = Depends(require_admin),
):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status_code=422, detail="Start date must be on or before end date.")
    try:
        reviews, total = fetch_product_reviews(
            page, page_size, date_from, date_to, status, product_id, product_name
        )
    except Exception:
        logger.error("Admin product reviews could not be loaded.")
        raise HTTPException(status_code=503, detail="Product reviews are temporarily unavailable.") from None
    return {
        "reviews": reviews,
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": max(1, (total + page_size - 1) // page_size),
    }


@app.post("/api/admin/product-reviews/{review_id}/hide", status_code=204)
def admin_hide_product_review(
    request: ReviewHideRequest,
    review_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    try:
        if not hide_product_review(review_id, admin["user_id"], request.reason):
            raise HTTPException(status_code=404, detail="Review not found.")
    except HTTPException:
        raise
    except Exception:
        logger.error("Admin could not remove a product review.")
        raise HTTPException(status_code=503, detail="The review could not be removed.") from None


@app.post("/api/admin/product-reviews/{review_id}/restore", status_code=204)
def admin_restore_product_review(
    review_id: int = Path(..., gt=0),
    admin: dict = Depends(require_admin),
):
    try:
        if not restore_product_review(review_id, admin["user_id"]):
            raise HTTPException(status_code=404, detail="Hidden review not found.")
    except HTTPException:
        raise
    except Exception:
        logger.exception("Admin could not restore a product review.")
        raise HTTPException(status_code=503, detail="The review could not be restored.") from None


