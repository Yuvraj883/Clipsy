from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body, Depends
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.security.deps import get_optional_user, require_user
from app.services.ai import list_ollama_models, server_ai_summary
from app.services.doctor import run_doctor
from app.services.settings import get_merged_settings, public_settings, update_settings

router = APIRouter(prefix="/api", tags=["settings"])


@router.get("/settings")
def get_settings(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    merged = get_merged_settings(db, user.id if user else None)
    return {
        "settings": public_settings(merged),
        "isAdmin": bool(user and user.role == "admin"),
        "guest": user is None,
        "ai": server_ai_summary(str(merged.get("ollamaModel") or "")),
    }


@router.put("/settings")
@router.patch("/settings")
def patch_settings(
    patch: dict[str, Any] = Body(...),
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    updated = update_settings(db, user.id, user.role == "admin", patch)
    return {"settings": updated}


@router.get("/ollama/models")
def ollama_models(user: User = Depends(require_user), db: Session = Depends(get_db)):
    _ = user
    merged = get_merged_settings(db, None)
    try:
        models = list_ollama_models(str(merged.get("ollamaBaseUrl") or ""))
        return {"models": models}
    except Exception as exc:
        return {"models": [], "error": str(exc)}


@router.get("/system/doctor")
def system_doctor(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    _ = user
    merged = get_merged_settings(db, None)
    return run_doctor(
        ollama_base_url=str(merged.get("ollamaBaseUrl") or ""),
        ollama_model=str(merged.get("ollamaModel") or ""),
        whisper_bin=str(merged.get("whisperBinaryPath") or ""),
        whisper_model=str(merged.get("whisperModelPath") or ""),
    )

