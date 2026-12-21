from __future__ import annotations

import hashlib
import hmac

from fastapi import APIRouter, HTTPException, Request

from app.config import get_config

router = APIRouter(prefix="/api/worker", tags=["worker"])


@router.post("/sandbox-idle")
async def sandbox_idle(request: Request):
    cfg = get_config()
    token = request.headers.get("x-cleepsy-idle-token", "")
    if len(cfg.token_encryption_key) < 16:
        raise HTTPException(status_code=503, detail="TOKEN_ENCRYPTION_KEY is not set.")
    expected = hmac.new(cfg.token_encryption_key.encode("utf-8"), b"sandbox-idle", hashlib.sha256).hexdigest()
    if not token or not hmac.compare_digest(expected, token):
        raise HTTPException(status_code=401, detail="Invalid sandbox token.")
    return {"ok": True}

