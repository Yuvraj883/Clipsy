from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from urllib.parse import urlencode

import httpx
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token
from sqlalchemy.orm import Session

from app.config import get_config
from app.models import AppSetting
from app.security.crypto import decrypt_string
from app.security.hosts import safe_next_path

SIGNIN_STATE_COOKIE = "cleepsy_signin"
SIGNIN_SCOPES = "openid email profile"
STATE_MAX_AGE_MS = 10 * 60 * 1000


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    pad = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + pad)


def _state_mac(body: str, secret: str) -> str:
    return _b64url(hmac.new(secret.encode("utf-8"), f"signin.{body}".encode("utf-8"), hashlib.sha256).digest())


def create_signin_state(secret: str, next_path: str, now_ms: int | None = None) -> str:
    now = int(time.time() * 1000) if now_ms is None else now_ms
    payload = {"n": _b64url(secrets.token_bytes(16)), "t": now, "next": safe_next_path(next_path)}
    body = _b64url(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    return f"{body}.{_state_mac(body, secret)}"


def read_signin_state(token: str | None, secret: str, now_ms: int | None = None) -> dict[str, str] | None:
    if not token or "." not in token or not secret:
        return None
    body, sig = token.split(".", 1)
    if not hmac.compare_digest(_state_mac(body, secret), sig):
        return None
    now = int(time.time() * 1000) if now_ms is None else now_ms
    try:
        parsed = json.loads(_b64url_decode(body).decode("utf-8"))
        t = parsed.get("t")
        if not isinstance(t, (int, float)):
            return None
        if now - t > STATE_MAX_AGE_MS or now < t - 60_000:
            return None
        return {"next": safe_next_path(parsed.get("next"))}
    except Exception:
        return None


def google_credentials(db: Session) -> tuple[str, str]:
    cfg = get_config()
    if cfg.google_client_id and cfg.google_client_secret:
        return cfg.google_client_id, cfg.google_client_secret
    row = db.get(AppSetting, "default")
    client_id = cfg.google_client_id or (row.googleClientId if row else "")
    client_secret = cfg.google_client_secret
    if not client_secret and row and row.googleClientSecretEnc and len(cfg.token_encryption_key) >= 16:
        try:
            client_secret = decrypt_string(row.googleClientSecretEnc, cfg.token_encryption_key)
        except Exception:
            client_secret = ""
    return client_id, client_secret


def signin_redirect_uri() -> str:
    cfg = get_config()
    return f"{cfg.backend_url}/api/auth/google/callback"


def google_signin_url(db: Session, state: str) -> str:
    client_id, client_secret = google_credentials(db)
    if not client_id or not client_secret:
        raise ValueError("google-not-configured")
    params = {
        "client_id": client_id,
        "redirect_uri": signin_redirect_uri(),
        "response_type": "code",
        "scope": SIGNIN_SCOPES,
        "state": state,
        "prompt": "select_account",
        "include_granted_scopes": "true",
    }
    return f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"


def google_profile_from_code(db: Session, code: str) -> dict[str, str]:
    client_id, client_secret = google_credentials(db)
    if not client_id or not client_secret:
        raise ValueError("Google sign-in is not configured.")
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": signin_redirect_uri(),
                "grant_type": "authorization_code",
            },
        )
        resp.raise_for_status()
        tokens = resp.json()
    raw_id_token = tokens.get("id_token")
    if not raw_id_token:
        raise ValueError("Google did not return an ID token.")
    payload = id_token.verify_oauth2_token(raw_id_token, google_requests.Request(), client_id)
    sub = payload.get("sub")
    email = payload.get("email")
    if not sub or not email:
        raise ValueError("Google did not share an email address.")
    if not payload.get("email_verified"):
        raise ValueError("Verify your Google email address, then try again.")
    return {
        "googleSub": str(sub),
        "email": str(email).lower(),
        "name": str(payload.get("name") or ""),
        "image": str(payload.get("picture") or ""),
    }

