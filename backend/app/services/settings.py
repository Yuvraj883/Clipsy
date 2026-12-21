from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_config
from app.models import AppSetting, PlatformConnection, UserSetting
from app.schemas import iso
from app.security.crypto import encrypt_string

PRESETS = {"ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow"}
CROP_MODES = {"blur", "fill", "smart"}
PRIVACIES = {"private", "unlisted", "public"}
FREQUENCIES = {"manual", "daily", "twice_daily", "weekly"}

SERVER_KEYS = {
    "ollamaModel",
    "ollamaBaseUrl",
    "whisperModelPath",
    "whisperBinaryPath",
    "whisperThreads",
    "ffmpegCrf",
    "ffmpegPreset",
    "videoEncoder",
    "maxFfmpegConcurrency",
    "storageDir",
    "deleteSourcesAfterSuccess",
    "diskWarnThresholdGb",
    "googleClientId",
    "googleClientSecret",
    "clearGoogleClientSecret",
    "quotaLimit",
}


def get_server_settings(db: Session) -> AppSetting:
    row = db.get(AppSetting, "default")
    if row:
        return row
    row = AppSetting(id="default")
    db.add(row)
    try:
        db.commit()
        db.refresh(row)
        return row
    except IntegrityError:
        db.rollback()
        return db.get(AppSetting, "default") or row


def get_user_settings(db: Session, user_id: str) -> UserSetting:
    row = db.get(UserSetting, user_id)
    if row:
        return row
    row = UserSetting(userId=user_id)
    db.add(row)
    try:
        db.commit()
        db.refresh(row)
        return row
    except IntegrityError:
        db.rollback()
        return db.get(UserSetting, user_id) or row


def get_merged_settings(db: Session, user_id: str | None = None) -> dict[str, Any]:
    server = get_server_settings(db)
    prefs: dict[str, Any]
    channel_id = ""
    channel_title = ""
    if user_id:
        us = get_user_settings(db, user_id)
        prefs = {
            "clipsPerVideo": us.clipsPerVideo,
            "minDurationSec": us.minDurationSec,
            "maxDurationSec": us.maxDurationSec,
            "cropMode": us.cropMode,
            "subtitlesEnabled": us.subtitlesEnabled,
            "autoMetadata": us.autoMetadata,
            "publishFrequency": us.publishFrequency,
            "scheduleTime": us.scheduleTime,
            "defaultPrivacy": us.defaultPrivacy,
            "manualReview": us.manualReview,
            "allowUnattendedPublic": us.allowUnattendedPublic,
            "unattendedPublicConfirmedAt": iso(us.unattendedPublicConfirmedAt),
            "hasConfirmedFirstPublic": us.hasConfirmedFirstPublic,
            "youtubeCategoryId": us.youtubeCategoryId,
            "lastAutoPublishDay": us.lastAutoPublishDay,
        }
        yt = (
            db.query(PlatformConnection)
            .filter(PlatformConnection.userId == user_id, PlatformConnection.platform == "youtube")
            .first()
        )
        if yt:
            channel_id = yt.accountId
            channel_title = yt.accountName
    else:
        prefs = {
            "clipsPerVideo": 5,
            "minDurationSec": 20,
            "maxDurationSec": 45,
            "cropMode": "blur",
            "subtitlesEnabled": True,
            "autoMetadata": True,
            "publishFrequency": "manual",
            "scheduleTime": "18:00",
            "defaultPrivacy": "private",
            "manualReview": True,
            "allowUnattendedPublic": False,
            "unattendedPublicConfirmedAt": None,
            "hasConfirmedFirstPublic": False,
            "youtubeCategoryId": "20",
            "lastAutoPublishDay": "",
        }

    cfg = get_config()
    return {
        "id": server.id,
        "ollamaModel": server.ollamaModel,
        "ollamaBaseUrl": server.ollamaBaseUrl,
        "whisperModelPath": server.whisperModelPath,
        "whisperBinaryPath": server.whisperBinaryPath,
        "whisperThreads": server.whisperThreads,
        "ffmpegCrf": server.ffmpegCrf,
        "ffmpegPreset": server.ffmpegPreset,
        "videoEncoder": server.videoEncoder,
        "maxFfmpegConcurrency": server.maxFfmpegConcurrency,
        "storageDir": server.storageDir,
        "deleteSourcesAfterSuccess": server.deleteSourcesAfterSuccess,
        "diskWarnThresholdGb": server.diskWarnThresholdGb,
        "googleClientId": server.googleClientId or cfg.google_client_id,
        "googleClientSecretSet": bool(server.googleClientSecretEnc or cfg.google_client_secret),
        "quotaUnitsUsed": server.quotaUnitsUsed,
        "quotaDay": server.quotaDay,
        "quotaLimit": server.quotaLimit,
        "workerHeartbeatAt": iso(server.workerHeartbeatAt),
        "workerReportJson": server.workerReportJson,
        "userId": user_id,
        "youtubeChannelId": channel_id,
        "youtubeChannelTitle": channel_title,
        **prefs,
    }


def public_settings(settings: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in settings.items() if k != "googleClientSecretEnc"}


def update_settings(db: Session, user_id: str, is_admin: bool, patch: dict[str, Any]) -> dict[str, Any]:
    cfg = get_config()
    if any(k in SERVER_KEYS for k in patch) and not is_admin:
        raise HTTPException(status_code=403, detail="Only admins can change server settings.")

    if is_admin:
        server = get_server_settings(db)
        if "ollamaModel" in patch and isinstance(patch["ollamaModel"], str):
            server.ollamaModel = patch["ollamaModel"].strip()[:120]
        if "ollamaBaseUrl" in patch and isinstance(patch["ollamaBaseUrl"], str):
            server.ollamaBaseUrl = patch["ollamaBaseUrl"].strip().rstrip("/")[:300]
        if "whisperModelPath" in patch and isinstance(patch["whisperModelPath"], str):
            server.whisperModelPath = patch["whisperModelPath"].strip()
        if "whisperBinaryPath" in patch and isinstance(patch["whisperBinaryPath"], str):
            server.whisperBinaryPath = patch["whisperBinaryPath"].strip()
        if "whisperThreads" in patch:
            server.whisperThreads = max(1, min(32, int(patch["whisperThreads"])))
        if "ffmpegCrf" in patch:
            server.ffmpegCrf = max(14, min(35, int(patch["ffmpegCrf"])))
        if "ffmpegPreset" in patch and patch["ffmpegPreset"] in PRESETS:
            server.ffmpegPreset = str(patch["ffmpegPreset"])
        if "videoEncoder" in patch and isinstance(patch["videoEncoder"], str):
            server.videoEncoder = patch["videoEncoder"].strip()[:40]
        if "maxFfmpegConcurrency" in patch:
            server.maxFfmpegConcurrency = max(1, min(4, int(patch["maxFfmpegConcurrency"])))
        if "storageDir" in patch and isinstance(patch["storageDir"], str):
            server.storageDir = patch["storageDir"].strip()
        if "deleteSourcesAfterSuccess" in patch:
            server.deleteSourcesAfterSuccess = bool(patch["deleteSourcesAfterSuccess"])
        if "diskWarnThresholdGb" in patch:
            server.diskWarnThresholdGb = max(1, min(500, int(patch["diskWarnThresholdGb"])))
        if "googleClientId" in patch and isinstance(patch["googleClientId"], str):
            server.googleClientId = patch["googleClientId"].strip()
        if patch.get("clearGoogleClientSecret"):
            server.googleClientSecretEnc = ""
        elif "googleClientSecret" in patch and isinstance(patch["googleClientSecret"], str) and patch["googleClientSecret"].strip():
            if len(cfg.token_encryption_key) < 16:
                raise HTTPException(status_code=503, detail="Set TOKEN_ENCRYPTION_KEY before saving Google Client Secret.")
            server.googleClientSecretEnc = encrypt_string(patch["googleClientSecret"].strip(), cfg.token_encryption_key)
        if "quotaLimit" in patch:
            server.quotaLimit = max(100, min(1_000_000, int(patch["quotaLimit"])))

    us = get_user_settings(db, user_id)
    if "clipsPerVideo" in patch:
        us.clipsPerVideo = max(1, min(10, int(patch["clipsPerVideo"])))
    if "minDurationSec" in patch:
        us.minDurationSec = max(10, min(120, int(patch["minDurationSec"])))
    if "maxDurationSec" in patch:
        us.maxDurationSec = max(15, min(180, int(patch["maxDurationSec"])))
    if us.maxDurationSec < us.minDurationSec:
        us.maxDurationSec = min(180, us.minDurationSec + 5)
    if "cropMode" in patch and patch["cropMode"] in CROP_MODES:
        us.cropMode = str(patch["cropMode"])
    if "subtitlesEnabled" in patch:
        us.subtitlesEnabled = bool(patch["subtitlesEnabled"])
    if "autoMetadata" in patch:
        us.autoMetadata = bool(patch["autoMetadata"])
    if "publishFrequency" in patch and patch["publishFrequency"] in FREQUENCIES:
        us.publishFrequency = str(patch["publishFrequency"])
    if "scheduleTime" in patch and isinstance(patch["scheduleTime"], str):
        us.scheduleTime = patch["scheduleTime"].strip()[:10]
    if "defaultPrivacy" in patch and patch["defaultPrivacy"] in PRIVACIES:
        us.defaultPrivacy = str(patch["defaultPrivacy"])
    if "manualReview" in patch:
        us.manualReview = bool(patch["manualReview"])
    if "allowUnattendedPublic" in patch:
        allow = bool(patch["allowUnattendedPublic"])
        us.allowUnattendedPublic = allow
        if allow and patch.get("confirmUnattendedPublic"):
            us.unattendedPublicConfirmedAt = datetime.now(timezone.utc)
    if "hasConfirmedFirstPublic" in patch and patch["hasConfirmedFirstPublic"]:
        us.hasConfirmedFirstPublic = True
    if "youtubeCategoryId" in patch and isinstance(patch["youtubeCategoryId"], str):
        us.youtubeCategoryId = patch["youtubeCategoryId"].strip()[:10]

    db.commit()
    return public_settings(get_merged_settings(db, user_id))

