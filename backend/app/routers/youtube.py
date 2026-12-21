from __future__ import annotations

import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from app.config import get_config
from app.db import get_db
from app.models import Clip, PlatformConnection, Upload, User
from app.schemas import YoutubeUploadRequest, serialize_upload
from app.security.deps import get_optional_user, require_user
from app.services.queue import enqueue_job
from app.services.settings import get_merged_settings
from app.services.youtube import (
    create_oauth_state,
    exchange_youtube_code,
    get_connection,
    read_oauth_state,
    youtube_auth_url,
    youtube_tags,
)

router = APIRouter(prefix="/api/youtube", tags=["youtube"])


@router.get("/auth")
def youtube_auth(scope: str = "youtube", next: str = "/publishing", user: User = Depends(require_user), db: Session = Depends(get_db)):
    state = create_oauth_state(user.id, scope_mode=scope, next_path=next)
    try:
        url = youtube_auth_url(db, state, include_drive=(scope == "drive"), drive_only=(scope == "drive"))
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    return {"url": url}


@router.get("/callback")
def youtube_callback(
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
):
    cfg = get_config()
    parsed = read_oauth_state(state or "")
    dest_path = str(parsed.get("next") or "/publishing") if parsed else "/publishing"
    scope_mode = str(parsed.get("s") or "youtube") if parsed else "youtube"
    if error or not code or not parsed:
        flag = "drive_error=Google%20Drive%20connection%20cancelled" if scope_mode == "drive" else "youtube=error"
        return RedirectResponse(url=f"{cfg.app_url}{dest_path}?{flag}", status_code=307)
    try:
        exchange_youtube_code(db, str(parsed["u"]), code)
    except Exception:
        flag = "drive_error=Could%20not%20connect%20Google%20Drive" if scope_mode == "drive" else "youtube=error"
        return RedirectResponse(url=f"{cfg.app_url}{dest_path}?{flag}", status_code=307)
    ok_flag = "drive_connected=1" if scope_mode == "drive" else "youtube=connected"
    return RedirectResponse(url=f"{cfg.app_url}{dest_path}?{ok_flag}", status_code=307)


@router.get("/channel")
def channel_info(user: User = Depends(require_user), db: Session = Depends(get_db)):
    conn = get_connection(db, user.id)
    if not conn:
        return {"connected": False, "channelId": "", "channelTitle": ""}
    return {"connected": True, "channelId": conn.accountId, "channelTitle": conn.accountName}


@router.post("/disconnect")
def disconnect(user: User = Depends(require_user), db: Session = Depends(get_db)):
    (
        db.query(PlatformConnection)
        .filter(PlatformConnection.userId == user.id, PlatformConnection.platform == "youtube")
        .delete()
    )
    db.commit()
    return {"ok": True}


@router.get("/status")
def youtube_status(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if user is None:
        settings = get_merged_settings(db, None)
        return {
            "connected": False,
            "guest": True,
            "channelId": "",
            "channelTitle": "",
            "quota": {
                "used": int(settings.get("quotaUnitsUsed") or 0),
                "limit": int(settings.get("quotaLimit") or 10000),
                "day": str(settings.get("quotaDay") or ""),
            },
            "settings": {
                "defaultPrivacy": settings["defaultPrivacy"],
                "manualReview": settings["manualReview"],
                "hasConfirmedFirstPublic": settings["hasConfirmedFirstPublic"],
                "publishFrequency": settings["publishFrequency"],
                "scheduleTime": settings["scheduleTime"],
            },
            "uploads": [],
        }
    conn = get_connection(db, user.id)
    settings = get_merged_settings(db, user.id)
    uploads = (
        db.query(Upload)
        .filter(Upload.userId == user.id)
        .order_by(Upload.createdAt.desc())
        .limit(40)
        .all()
    )
    return {
        "connected": bool(conn and conn.accountId),
        "channelId": conn.accountId if conn else "",
        "channelTitle": conn.accountName if conn else "",
        "quota": {
            "used": int(settings.get("quotaUnitsUsed") or 0),
            "limit": int(settings.get("quotaLimit") or 10000),
            "day": str(settings.get("quotaDay") or ""),
        },
        "settings": {
            "defaultPrivacy": settings["defaultPrivacy"],
            "manualReview": settings["manualReview"],
            "hasConfirmedFirstPublic": settings["hasConfirmedFirstPublic"],
            "publishFrequency": settings["publishFrequency"],
            "scheduleTime": settings["scheduleTime"],
        },
        "uploads": [serialize_upload(u) for u in uploads],
    }


@router.post("/upload")
def queue_upload(body: YoutubeUploadRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    clip = db.query(Clip).filter(Clip.id == body.clipId, Clip.userId == user.id).first()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found.")
    if not clip.outputKey:
        raise HTTPException(status_code=400, detail="Render the clip before uploading.")
    if body.privacy == "public":
        settings = get_merged_settings(db, user.id)
        if not settings["hasConfirmedFirstPublic"] and not (body.confirmFirstPublic or body.confirmPublic):
            raise HTTPException(status_code=409, detail="Confirm your first public YouTube upload.")
    publish_at = None
    if body.scheduledAt:
        try:
            publish_at = datetime.fromisoformat(body.scheduledAt.replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid scheduledAt timestamp.")

    import json

    tags = youtube_tags(body.hashtags or json.loads(clip.hashtagsJson or "[]"))
    upload = Upload(
        userId=user.id,
        clipId=clip.id,
        platform="youtube",
        idempotencyKey=f"yt:{clip.id}:{secrets.token_hex(6)}",
        privacy=body.privacy if body.privacy in ("private", "unlisted", "public") else "private",
        title=(body.title or clip.title)[:100],
        description=(body.description if body.description is not None else clip.description)[:5000],
        tagsJson=json.dumps(tags),
        scheduledAt=publish_at,
        publishAt=publish_at,
        status="scheduled" if publish_at and publish_at > datetime.now(timezone.utc) else "pending",
    )
    db.add(upload)
    db.commit()
    db.refresh(upload)
    job = enqueue_job(
        db,
        "upload_youtube",
        user_id=user.id,
        source_video_id=clip.sourceVideoId,
        clip_id=clip.id,
        payload={"uploadId": upload.id},
    )
    return {"upload": serialize_upload(upload), "jobId": job.id}
