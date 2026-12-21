"""HMAC-SHA256 session cookie tokens wire-compatible with src/lib/auth/session.ts."""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import secrets
import time
from typing import TypedDict

SESSION_COOKIE = "cleepsy_session"
SESSION_TTL_SECONDS = 30 * 24 * 60 * 60
_USER_ID_RE = re.compile(r"^[a-z0-9]+$", re.IGNORECASE)


class SessionPayload(TypedDict):
    userId: str


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _mac(payload: str, secret: str) -> str:
    digest = hmac.new(secret.encode("utf-8"), payload.encode("utf-8"), hashlib.sha256).digest()
    return _b64url(digest)


def sign_session(secret: str, user_id: str, now_ms: int | None = None, ttl_seconds: int = SESSION_TTL_SECONDS) -> str:
    if not secret or len(secret) < 16:
        raise ValueError("SESSION_SECRET must be at least 16 characters.")
    if not _USER_ID_RE.match(user_id):
        raise ValueError("Invalid user id for a session.")
    now = int(time.time() * 1000) if now_ms is None else now_ms
    exp = (now // 1000) + ttl_seconds
    nonce = _b64url(secrets.token_bytes(12))
    payload = f"v2.{exp}.{user_id}.{nonce}"
    return f"{payload}.{_mac(payload, secret)}"


def verify_session(token: str | None, secret: str, now_ms: int | None = None) -> SessionPayload | None:
    if not token or not secret or len(secret) < 16:
        return None
    parts = token.split(".")
    if len(parts) != 5 or parts[0] != "v2":
        return None
    try:
        exp = int(parts[1])
    except ValueError:
        return None
    now = int(time.time() * 1000) if now_ms is None else now_ms
    if exp * 1000 <= now:
        return None
    expected = _mac(".".join(parts[:4]), secret)
    if not hmac.compare_digest(expected, parts[4]):
        return None
    return {"userId": parts[2]} if parts[2] else None


def constant_time_equal(a: str | None, b: str | None) -> bool:
    if not a or not b:
        return False
    return hmac.compare_digest(a.strip().upper().encode("utf-8"), b.strip().upper().encode("utf-8"))

