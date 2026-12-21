from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Clip, User
from app.schemas import CleanupRequest
from app.security.deps import get_optional_user, require_user
from app.security.google_oauth import google_credentials
from app.services.storage import cleanup_temp_files, delete_key
from app.services.youtube import get_connection

router = APIRouter(prefix="/api/storage", tags=["storage"])


@router.get("/drive")
def drive_status(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    client_id, client_secret = google_credentials(db)
    if user is None:
        return {
            "connected": False,
            "accountName": "",
            "oauthReady": bool(client_id and client_secret),
            "guest": True,
        }
    conn = get_connection(db, user.id)
    has_drive = bool(conn and "drive.file" in (conn.scope or ""))
    return {
        "connected": has_drive,
        "accountName": conn.accountName if conn else "",
        "oauthReady": bool(client_id and client_secret),
    }


@router.post("/cleanup")
def cleanup(body: CleanupRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    temp_removed = cleanup_temp_files(body.maxTempAgeHours)
    renders_removed = 0
    if body.publishedRenders:
        clips = (
            db.query(Clip)
            .filter(Clip.userId == user.id, Clip.status == "published", Clip.outputKey != "")
            .all()
        )
        for clip in clips:
            delete_key(clip.outputKey)
            clip.outputKey = ""
            renders_removed += 1
        db.commit()
    return {"tempRemoved": temp_removed, "rendersRemoved": renders_removed}

