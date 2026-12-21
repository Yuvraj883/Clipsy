from __future__ import annotations

import mimetypes
import re
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Clip, SourceVideo, StyleAsset, User
from app.security.deps import require_user
from app.services.storage import iter_file_range, resolve_local_file

router = APIRouter(prefix="/api/media", tags=["media"])
_RANGE_RE = re.compile(r"bytes=(\d*)-(\d*)")


def _stream_file(request: Request, path: Path, content_type: str, download_name: str | None = None):
    file_size = path.stat().st_size
    headers = {"Accept-Ranges": "bytes", "Cache-Control": "private, max-age=300"}
    if download_name:
        headers["Content-Disposition"] = f'attachment; filename="{download_name}"'

    range_header = request.headers.get("range")
    if range_header:
        match = _RANGE_RE.match(range_header.strip())
        if match:
            start_s, end_s = match.groups()
            start = int(start_s) if start_s else 0
            end = int(end_s) if end_s else file_size - 1
            if start >= file_size:
                raise HTTPException(status_code=416, detail="Range not satisfiable.")
            end = min(end, file_size - 1)
            headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
            headers["Content-Length"] = str(end - start + 1)
            return StreamingResponse(
                iter_file_range(path, start, end),
                status_code=206,
                media_type=content_type,
                headers=headers,
            )

    headers["Content-Length"] = str(file_size)
    return StreamingResponse(
        iter_file_range(path, 0, max(0, file_size - 1)),
        status_code=200,
        media_type=content_type,
        headers=headers,
    )


@router.get("/clips/{clip_id}")
def stream_clip(clip_id: str, request: Request, download: int = 0, user: User = Depends(require_user), db: Session = Depends(get_db)):
    clip = db.query(Clip).filter(Clip.id == clip_id, Clip.userId == user.id).first()
    if not clip or not clip.outputKey:
        raise HTTPException(status_code=404, detail="Rendered clip not found.")
    path = resolve_local_file(clip.outputKey)
    if not path or not path.exists():
        raise HTTPException(status_code=404, detail="Clip file is unavailable.")
    safe_name = re.sub(r"[^a-zA-Z0-9_-]+", "-", clip.title).strip("-")[:60] or clip.id
    return _stream_file(request, path, "video/mp4", download_name=f"{safe_name}.mp4" if download else None)


@router.get("/sources/{video_id}")
def stream_source(video_id: str, request: Request, user: User = Depends(require_user), db: Session = Depends(get_db)):
    video = db.query(SourceVideo).filter(SourceVideo.id == video_id, SourceVideo.userId == user.id).first()
    if not video or not video.sourceKey:
        raise HTTPException(status_code=404, detail="Source video not found.")
    path = resolve_local_file(video.sourceKey)
    if not path or not path.exists():
        raise HTTPException(status_code=404, detail="Source file is unavailable.")
    ctype = mimetypes.guess_type(path.name)[0] or "video/mp4"
    return _stream_file(request, path, ctype)


@router.get("/style-assets/{asset_id}")
def stream_style_asset(asset_id: str, request: Request, user: User = Depends(require_user), db: Session = Depends(get_db)):
    asset = db.query(StyleAsset).filter(StyleAsset.id == asset_id, StyleAsset.userId == user.id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Style asset not found.")
    path = resolve_local_file(asset.key)
    if not path or not path.exists():
        raise HTTPException(status_code=404, detail="Asset file is unavailable.")
    ctype = asset.contentType or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
    return _stream_file(request, path, ctype)

