from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Clip, Job, SourceVideo, Upload, User
from app.schemas import serialize_job, serialize_user
from app.security.deps import get_optional_user
from app.services.ai import server_ai_summary
from app.services.queue import worker_health
from app.services.settings import get_merged_settings, public_settings
from app.services.youtube import get_connection

router = APIRouter(prefix="/api", tags=["overview"])


@router.get("/overview")
def overview(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if user is None:
        settings = get_merged_settings(db, None)
        return {
            "counts": {"sources": 0, "clips": 0, "pendingApprovals": 0, "scheduled": 0, "published": 0},
            "activeJobs": [],
            "recentClips": [],
            "youtube": {"connected": False, "channelTitle": "", "channelId": ""},
            "ai": server_ai_summary(str(settings.get("ollamaModel") or "")),
            **worker_health(db),
            "settings": public_settings(settings),
            "user": None,
            "guest": True,
        }
    settings = get_merged_settings(db, user.id)
    sources = db.query(SourceVideo).filter(SourceVideo.userId == user.id).count()
    clips = db.query(Clip).filter(Clip.userId == user.id).count()
    pending_approvals = db.query(Clip).filter(Clip.userId == user.id, Clip.status == "ready").count()
    scheduled = db.query(Upload).filter(Upload.userId == user.id, Upload.status == "scheduled").count()
    published = db.query(Upload).filter(Upload.userId == user.id, Upload.status == "uploaded").count()

    active_jobs = (
        db.query(Job)
        .filter(Job.userId == user.id, Job.status.in_(["pending", "running"]))
        .order_by(Job.createdAt.desc())
        .limit(6)
        .all()
    )
    recent_clips = (
        db.query(Clip)
        .filter(Clip.userId == user.id)
        .order_by(Clip.createdAt.desc())
        .limit(10)
        .all()
    )
    yt = get_connection(db, user.id)
    health = worker_health(db)

    return {
        "counts": {
            "sources": sources,
            "clips": clips,
            "pendingApprovals": pending_approvals,
            "scheduled": scheduled,
            "published": published,
        },
        "activeJobs": [serialize_job(j) for j in active_jobs],
        "recentClips": [
            {
                "id": c.id,
                "title": c.title,
                "status": c.status,
                "startSec": c.startSec,
                "endSec": c.endSec,
                "confidence": c.confidence,
                "sourceTitle": c.sourceVideo.title if c.sourceVideo else "",
                "rendered": bool(c.outputKey),
            }
            for c in recent_clips
        ],
        "youtube": {
            "connected": bool(yt and settings.get("youtubeChannelId")),
            "channelTitle": settings.get("youtubeChannelTitle", ""),
            "channelId": settings.get("youtubeChannelId", ""),
        },
        "ai": server_ai_summary(str(settings.get("ollamaModel") or "")),
        **health,
        "settings": public_settings(settings),
        "user": serialize_user(user),
    }

