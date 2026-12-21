from __future__ import annotations

import json
import secrets
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Clip, Upload, User
from app.schemas import ClipPatchRequest, ManualPublishRequest, serialize_clip, serialize_upload
from app.security.deps import get_optional_user, require_user
from app.services.billing import can_render_reel
from app.services.queue import enqueue_job
from app.services.storage import delete_key
from app.services.youtube import extract_youtube_video_id

router = APIRouter(prefix="/api/clips", tags=["clips"])


@router.get("")
def list_clips(status: str | None = None, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if user is None:
        return {"clips": [], "guest": True}
    q = db.query(Clip).filter(Clip.userId == user.id)
    if status:
        q = q.filter(Clip.status == status)
    rows = q.order_by(Clip.createdAt.desc()).all()
    return {"clips": [serialize_clip(c, include_relations=True) for c in rows]}


@router.get("/{clip_id}")
def get_clip(clip_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    clip = db.query(Clip).filter(Clip.id == clip_id, Clip.userId == user.id).first()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found.")
    return {"clip": serialize_clip(clip, include_relations=True)}


@router.patch("/{clip_id}")
def patch_clip(clip_id: str, body: ClipPatchRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    clip = db.query(Clip).filter(Clip.id == clip_id, Clip.userId == user.id).first()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found.")
    if body.title is not None:
        clip.title = body.title.strip()[:100]
    if body.description is not None:
        clip.description = body.description.strip()[:5000]
    if body.hashtags is not None:
        cleaned = [str(t).lstrip("#").strip()[:30] for t in body.hashtags if str(t).strip()][:15]
        clip.hashtagsJson = json.dumps(cleaned)
    if body.startSec is not None:
        clip.startSec = max(0.0, float(body.startSec))
    if body.endSec is not None:
        clip.endSec = max(clip.startSec + 1.0, float(body.endSec))
    db.commit()
    db.refresh(clip)
    return {"clip": serialize_clip(clip, include_relations=True)}


@router.delete("/{clip_id}")
def delete_clip(clip_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    clip = db.query(Clip).filter(Clip.id == clip_id, Clip.userId == user.id).first()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found.")
    if clip.outputKey:
        delete_key(clip.outputKey)
    db.delete(clip)
    db.commit()
    return {"ok": True}


@router.post("/{clip_id}/render")
def render_clip(clip_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    clip = db.query(Clip).filter(Clip.id == clip_id, Clip.userId == user.id).first()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found.")
    ok, message = can_render_reel(db, user.id, clip.id)
    if not ok:
        raise HTTPException(status_code=402, detail=message)
    clip.status = "rendering"
    db.commit()
    job = enqueue_job(db, "render_clip", user_id=user.id, source_video_id=clip.sourceVideoId, clip_id=clip.id)
    return {"jobId": job.id}


@router.post("/{clip_id}/approve")
def approve_clip(clip_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    clip = db.query(Clip).filter(Clip.id == clip_id, Clip.userId == user.id).first()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found.")
    clip.status = "approved"
    db.commit()
    db.refresh(clip)
    return {"clip": serialize_clip(clip, include_relations=True)}


@router.post("/{clip_id}/manual-publish")
def manual_publish(clip_id: str, body: ManualPublishRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    clip = db.query(Clip).filter(Clip.id == clip_id, Clip.userId == user.id).first()
    if not clip:
        raise HTTPException(status_code=404, detail="Clip not found.")
    yt_id = extract_youtube_video_id(body.youtubeUrl)
    upload = Upload(
        userId=user.id,
        clipId=clip.id,
        platform="youtube",
        idempotencyKey=f"manual:{clip.id}:{secrets.token_hex(4)}",
        youtubeVideoId=yt_id,
        privacy=body.privacy if body.privacy in ("private", "unlisted", "public") else "public",
        title=(body.title or clip.title)[:100],
        description=(body.description if body.description is not None else clip.description)[:5000],
        tagsJson=clip.hashtagsJson,
        publishAt=datetime.now(timezone.utc),
        status="uploaded",
        quotaUnits=0,
    )
    clip.status = "published"
    db.add(upload)
    db.commit()
    db.refresh(upload)
    return {"upload": serialize_upload(upload)}

