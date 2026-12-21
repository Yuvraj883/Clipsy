from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Job, User
from app.schemas import serialize_job
from app.security.deps import get_optional_user, require_user

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


@router.get("")
def list_jobs(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if user is None:
        return {"jobs": [], "guest": True}
    rows = db.query(Job).filter(Job.userId == user.id).order_by(Job.createdAt.desc()).limit(40).all()
    return {"jobs": [serialize_job(j) for j in rows]}


@router.get("/{job_id}")
def get_job(job_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    job = db.query(Job).filter(Job.id == job_id, Job.userId == user.id).first()
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return {"job": serialize_job(job)}

