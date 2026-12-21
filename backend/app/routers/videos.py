from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import unquote

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.config import PERMISSION_TEXT
from app.db import get_db
from app.models import SourceVideo, Style, User
from app.schemas import (
    UploadAbortRequest,
    UploadCompleteRequest,
    UploadInitRequest,
    VideoImportRequest,
    serialize_video,
)
from app.security.deps import get_optional_user, require_user
from app.services.billing import assert_can_start_source
from app.services.queue import enqueue_job
from app.services.storage import delete_key, local_path_for, storage_driver
from app.services.youtube import create_drive_resumable_upload, get_connection, has_drive_scope

router = APIRouter(prefix="/api/videos", tags=["videos"])


def _resolve_style_id(db: Session, user_id: str, raw_style_id: str | None) -> str | None:
    if raw_style_id == "none":
        return None
    if raw_style_id:
        style = db.query(Style).filter(Style.id == raw_style_id, Style.userId == user_id).first()
        return style.id if style else None
    default_style = db.query(Style).filter(Style.userId == user_id, Style.isDefault.is_(True)).first()
    return default_style.id if default_style else None


@router.get("")
def list_videos(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if user is None:
        return {"videos": [], "guest": True}
    rows = db.query(SourceVideo).filter(SourceVideo.userId == user.id).order_by(SourceVideo.createdAt.desc()).all()
    return {"videos": [serialize_video(v) for v in rows]}


@router.get("/{video_id}")
def get_video(video_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    video = db.query(SourceVideo).filter(SourceVideo.id == video_id, SourceVideo.userId == user.id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found.")
    return {"video": serialize_video(video, include_details=True)}


@router.delete("/{video_id}")
def delete_video(video_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    video = db.query(SourceVideo).filter(SourceVideo.id == video_id, SourceVideo.userId == user.id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found.")
    if video.sourceKey:
        delete_key(video.sourceKey)
    for clip in video.clips:
        if clip.outputKey:
            delete_key(clip.outputKey)
    db.delete(video)
    db.commit()
    return {"ok": True}


@router.post("/import")
def import_video(body: VideoImportRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    if not body.permissionConfirmed:
        raise HTTPException(status_code=400, detail="Confirm you own or have permission to reuse this video.")
    url = body.url.strip()
    if not url.startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="Enter a valid video URL.")
    assert_can_start_source(db, user.id)

    video = SourceVideo(
        userId=user.id,
        title=body.title.strip()[:200] or "Imported video",
        sourceType="youtube",
        sourceUrl=url,
        styleId=_resolve_style_id(db, user.id, body.styleId),
        permissionConfirmed=True,
        permissionText=PERMISSION_TEXT,
        permissionConfirmedAt=datetime.now(timezone.utc),
        status="imported",
    )
    db.add(video)
    db.commit()
    db.refresh(video)
    job = enqueue_job(db, "import_video", user_id=user.id, source_video_id=video.id)
    return {"videoId": video.id, "jobId": job.id}


@router.post("/{video_id}/detect")
def redetect(video_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    video = db.query(SourceVideo).filter(SourceVideo.id == video_id, SourceVideo.userId == user.id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found.")
    job = enqueue_job(db, "process_video", user_id=user.id, source_video_id=video.id)
    return {"jobId": job.id}


@router.post("/upload/init")
def upload_init(body: UploadInitRequest, request: Request, user: User = Depends(require_user), db: Session = Depends(get_db)):
    if not body.permissionConfirmed:
        raise HTTPException(status_code=400, detail="Confirm you own or have permission to reuse this video.")
    assert_can_start_source(db, user.id)

    conn = get_connection(db, user.id)
    if has_drive_scope(conn):
        video = SourceVideo(
            userId=user.id,
            title=Path(body.filename or "video.mp4").stem[:200] or "Uploaded video",
            sourceType="upload",
            styleId=_resolve_style_id(db, user.id, body.styleId),
            permissionConfirmed=True,
            permissionText=PERMISSION_TEXT,
            permissionConfirmedAt=datetime.now(timezone.utc),
            status="uploading",
        )
        db.add(video)
        db.commit()
        db.refresh(video)
        try:
            upload_url = create_drive_resumable_upload(
                db,
                user.id,
                filename=body.filename or "video.mp4",
                content_type=body.contentType or "video/mp4",
                origin=request.headers.get("origin"),
            )
            return {"mode": "gdrive", "videoId": video.id, "uploadUrl": upload_url}
        except Exception:
            db.delete(video)
            db.commit()

    # Fallback to proxy streaming (ideal for local/container deployments).
    _ = storage_driver()
    return {"mode": "proxy"}


@router.post("/upload/complete")
def upload_complete(body: UploadCompleteRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    video = db.query(SourceVideo).filter(SourceVideo.id == body.videoId, SourceVideo.userId == user.id).first()
    if not video:
        raise HTTPException(status_code=404, detail="Video not found.")
    video.sourceKey = body.key
    video.status = "imported"
    db.commit()
    job = enqueue_job(db, "process_video", user_id=user.id, source_video_id=video.id)
    return {"videoId": video.id, "jobId": job.id}


@router.post("/upload/abort")
def upload_abort(body: UploadAbortRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    video = db.query(SourceVideo).filter(SourceVideo.id == body.videoId, SourceVideo.userId == user.id).first()
    if video:
        db.delete(video)
        db.commit()
    return {"ok": True}


@router.post("/upload")
async def upload_stream(request: Request, user: User = Depends(require_user), db: Session = Depends(get_db)):
    if request.headers.get("x-permission-confirmed") != "yes":
        raise HTTPException(status_code=400, detail="Confirm you own or have permission to reuse this video.")
    assert_can_start_source(db, user.id)

    raw_name = unquote(request.headers.get("x-filename") or "upload.mp4")
    ext = Path(raw_name).suffix.lower() or ".mp4"
    if ext not in {".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi"}:
        raise HTTPException(status_code=400, detail="Unsupported video file format.")

    style_id = _resolve_style_id(db, user.id, request.headers.get("x-style-id"))
    video = SourceVideo(
        userId=user.id,
        title=Path(raw_name).stem[:200] or "Uploaded video",
        sourceType="upload",
        styleId=style_id,
        permissionConfirmed=True,
        permissionText=PERMISSION_TEXT,
        permissionConfirmedAt=datetime.now(timezone.utc),
        status="uploading",
    )
    db.add(video)
    db.commit()
    db.refresh(video)

    key = f"sources/{user.id}/{video.id}{ext}"
    dest = local_path_for(key)
    dest.parent.mkdir(parents=True, exist_ok=True)
    written = 0
    try:
        with dest.open("wb") as fh:
            async for chunk in request.stream():
                if not chunk:
                    continue
                fh.write(chunk)
                written += len(chunk)
        if written == 0:
            raise HTTPException(status_code=400, detail="Uploaded file was empty.")
    except Exception:
        dest.unlink(missing_ok=True)
        db.delete(video)
        db.commit()
        raise

    video.sourceKey = key
    video.status = "imported"
    db.commit()
    job = enqueue_job(db, "process_video", user_id=user.id, source_video_id=video.id)
    return {"videoId": video.id, "jobId": job.id}

