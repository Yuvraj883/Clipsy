from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urlencode, urlparse

import httpx
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload
from sqlalchemy.orm import Session

from app.config import get_config
from app.models import AppSetting, PlatformConnection
from app.security.crypto import decrypt_string, encrypt_string, require_encryption_key
from app.security.google_oauth import google_credentials
from app.security.hosts import safe_next_path

_YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
YOUTUBE_SCOPES = [
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
]
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"


def extract_youtube_video_id(value: str) -> str:
    raw = (value or "").strip()
    if not raw:
        return ""
    if _YT_ID_RE.match(raw):
        return raw
    try:
        parsed = urlparse(raw)
        qs = parse_qs(parsed.query)
        if qs.get("v") and _YT_ID_RE.match(qs["v"][0]):
            return qs["v"][0]
        parts = [p for p in parsed.path.split("/") if p]
        if parsed.hostname and parsed.hostname.lower() == "youtu.be" and parts and _YT_ID_RE.match(parts[0]):
            return parts[0]
        if len(parts) >= 2 and parts[0] in ("shorts", "embed", "live") and _YT_ID_RE.match(parts[1]):
            return parts[1]
    except Exception:
        pass
    return ""


def youtube_tags(hashtags: list[str]) -> list[str]:
    tags: list[str] = []
    for raw in hashtags:
        tag = str(raw).lstrip("#").strip()
        if not tag or any(existing.lower() == tag.lower() for existing in tags):
            continue
        tags.append(tag[:30])
        if len(",".join(tags)) > 450:
            tags.pop()
            break
    return tags[:15]


def youtube_redirect_uri() -> str:
    cfg = get_config()
    return cfg.google_redirect_uri or f"{cfg.app_url}/api/youtube/callback"


def create_oauth_state(user_id: str, scope_mode: str = "youtube", next_path: str = "/publishing") -> str:
    secret = get_config().session_secret
    payload = {
        "n": secrets.token_urlsafe(12),
        "t": int(time.time() * 1000),
        "u": user_id,
        "s": scope_mode,
        "next": safe_next_path(next_path),
    }
    body = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode("utf-8")).rstrip(b"=").decode("ascii")
    sig = base64.urlsafe_b64encode(hmac.new(secret.encode("utf-8"), f"yt.{body}".encode("utf-8"), hashlib.sha256).digest()).rstrip(b"=").decode("ascii")
    return f"{body}.{sig}"


def read_oauth_state(token: str) -> dict[str, Any] | None:
    secret = get_config().session_secret
    if not token or "." not in token or not secret:
        return None
    body, sig = token.split(".", 1)
    expected = base64.urlsafe_b64encode(hmac.new(secret.encode("utf-8"), f"yt.{body}".encode("utf-8"), hashlib.sha256).digest()).rstrip(b"=").decode("ascii")
    if not hmac.compare_digest(expected, sig):
        return None
    try:
        pad = "=" * (-len(body) % 4)
        parsed = json.loads(base64.urlsafe_b64decode(body + pad).decode("utf-8"))
        if time.time() * 1000 - float(parsed.get("t", 0)) > 10 * 60 * 1000:
            return None
        return parsed
    except Exception:
        return None


def youtube_auth_url(db: Session, state: str, include_drive: bool = False, drive_only: bool = False) -> str:
    client_id, client_secret = google_credentials(db)
    if not client_id or not client_secret:
        raise ValueError("Google OAuth client is not configured.")
    scopes = [DRIVE_SCOPE] if drive_only else list(YOUTUBE_SCOPES)
    if include_drive and DRIVE_SCOPE not in scopes:
        scopes.append(DRIVE_SCOPE)
    params = {
        "client_id": client_id,
        "redirect_uri": youtube_redirect_uri(),
        "response_type": "code",
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "scope": " ".join(scopes),
        "state": state,
    }
    return f"https://accounts.google.com/o/oauth2/v2/auth?{urlencode(params)}"


def exchange_youtube_code(db: Session, user_id: str, code: str) -> PlatformConnection:
    client_id, client_secret = google_credentials(db)
    enc_key = require_encryption_key()
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": youtube_redirect_uri(),
                "grant_type": "authorization_code",
            },
        )
        resp.raise_for_status()
        tokens = resp.json()

    access_token = str(tokens.get("access_token") or "")
    refresh_token = str(tokens.get("refresh_token") or "")
    expiry_ms = int((time.time() + float(tokens.get("expires_in") or 3600)) * 1000)
    scope = str(tokens.get("scope") or "")

    account_id = ""
    account_name = ""
    if "youtube" in scope:
        try:
            creds = Credentials(token=access_token)
            yt = build("youtube", "v3", credentials=creds, cache_discovery=False)
            ch = yt.channels().list(part="snippet", mine=True).execute()
            items = ch.get("items") or []
            if items:
                account_id = str(items[0].get("id") or "")
                account_name = str((items[0].get("snippet") or {}).get("title") or "")
        except Exception:
            pass

    conn = (
        db.query(PlatformConnection)
        .filter(PlatformConnection.userId == user_id, PlatformConnection.platform == "youtube")
        .first()
    )
    if not conn:
        conn = PlatformConnection(userId=user_id, platform="youtube", accessTokenEnc="")
        db.add(conn)
    conn.accessTokenEnc = encrypt_string(access_token, enc_key)
    if refresh_token:
        conn.refreshTokenEnc = encrypt_string(refresh_token, enc_key)
    conn.expiryEpochMs = str(expiry_ms)
    conn.scope = scope
    conn.tokenType = str(tokens.get("token_type") or "Bearer")
    if account_id:
        conn.accountId = account_id
    if account_name:
        conn.accountName = account_name
    db.commit()
    db.refresh(conn)
    return conn


def get_connection(db: Session, user_id: str) -> PlatformConnection | None:
    return (
        db.query(PlatformConnection)
        .filter(PlatformConnection.userId == user_id, PlatformConnection.platform == "youtube")
        .first()
    )


def get_access_token(db: Session, user_id: str) -> tuple[str, PlatformConnection] | tuple[None, None]:
    conn = get_connection(db, user_id)
    if not conn:
        return None, None
    enc_key = get_config().token_encryption_key
    if len(enc_key) < 16:
        return None, None
    access = decrypt_string(conn.accessTokenEnc, enc_key)
    expiry_ms = int(conn.expiryEpochMs or "0")
    if expiry_ms > int(time.time() * 1000) + 60_000:
        return access, conn
    if not conn.refreshTokenEnc:
        return access, conn
    refresh = decrypt_string(conn.refreshTokenEnc, enc_key)
    client_id, client_secret = google_credentials(db)
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            "https://oauth2.googleapis.com/token",
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "refresh_token": refresh,
                "grant_type": "refresh_token",
            },
        )
        resp.raise_for_status()
        tokens = resp.json()
    new_access = str(tokens.get("access_token") or access)
    conn.accessTokenEnc = encrypt_string(new_access, enc_key)
    conn.expiryEpochMs = str(int((time.time() + float(tokens.get("expires_in") or 3600)) * 1000))
    db.commit()
    return new_access, conn


def record_quota(db: Session, units: int) -> None:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    row = db.get(AppSetting, "default")
    if not row:
        return
    if row.quotaDay != today:
        row.quotaDay = today
        row.quotaUnitsUsed = 0
    row.quotaUnitsUsed += units
    db.commit()


def upload_video_to_youtube(
    db: Session,
    user_id: str,
    file_path: Path,
    title: str,
    description: str,
    tags: list[str],
    privacy: str,
    category_id: str = "20",
    publish_at_iso: str | None = None,
) -> str:
    token, _ = get_access_token(db, user_id)
    if not token:
        raise RuntimeError("YouTube account is not connected.")
    creds = Credentials(token=token)
    yt = build("youtube", "v3", credentials=creds, cache_discovery=False)
    status_body: dict[str, Any] = {"privacyStatus": privacy, "selfDeclaredMadeForKids": False}
    if publish_at_iso and privacy == "private":
        status_body["publishAt"] = publish_at_iso
    body = {
        "snippet": {
            "title": title[:100],
            "description": description[:5000],
            "tags": youtube_tags(tags),
            "categoryId": category_id or "20",
        },
        "status": status_body,
    }
    media = MediaFileUpload(str(file_path), mimetype="video/mp4", resumable=True)
    request = yt.videos().insert(part="snippet,status", body=body, media_body=media)
    response = None
    while response is None:
        _, response = request.next_chunk()
    record_quota(db, 1600)
    return str(response.get("id") or "")


def has_drive_scope(conn: PlatformConnection | None) -> bool:
    return bool(conn and DRIVE_SCOPE in (conn.scope or "").split())


def create_drive_resumable_upload(
    db: Session,
    user_id: str,
    filename: str,
    content_type: str = "video/mp4",
    origin: str | None = None,
) -> str:
    """Create a browser-direct Google Drive resumable upload session (drive.file scope)."""
    token, conn = get_access_token(db, user_id)
    if not token or not has_drive_scope(conn):
        raise RuntimeError("Google Drive is not connected.")
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": content_type or "video/mp4",
    }
    if origin:
        headers["Origin"] = origin
    with httpx.Client(timeout=20.0) as client:
        resp = client.post(
            "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id",
            headers=headers,
            json={"name": filename[:180] or "video.mp4"},
        )
        resp.raise_for_status()
        upload_url = resp.headers.get("location") or ""
    if not upload_url:
        raise RuntimeError("Google Drive did not return an upload URL.")
    return upload_url


def download_drive_file(db: Session, user_id: str, file_id: str, dest_path: Path) -> Path:
    """Stream a source video from the user's Google Drive using the official Drive API."""
    token, conn = get_access_token(db, user_id)
    if not token or not has_drive_scope(conn):
        raise RuntimeError("Google Drive is not connected.")
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    with httpx.Client(timeout=600.0, follow_redirects=True) as client:
        with client.stream(
            "GET",
            f"https://www.googleapis.com/drive/v3/files/{file_id}?alt=media",
            headers={"Authorization": f"Bearer {token}"},
        ) as resp:
            resp.raise_for_status()
            with dest_path.open("wb") as fh:
                for chunk in resp.iter_bytes(chunk_size=1024 * 256):
                    fh.write(chunk)
    return dest_path

