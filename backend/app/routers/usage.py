from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.security.deps import require_user
from app.services.billing import usage_summary

router = APIRouter(prefix="/api", tags=["usage"])


@router.get("/usage")
def get_usage(user: User = Depends(require_user), db: Session = Depends(get_db)):
    return usage_summary(db, user.id)

