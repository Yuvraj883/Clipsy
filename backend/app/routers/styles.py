from __future__ import annotations

import json
import secrets

from urllib.parse import unquote

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import Style, StyleAsset, User
from app.schemas import StyleCreateRequest, StylePatchRequest
from app.security.deps import get_optional_user, require_user
from app.services.queue import enqueue_job
from app.services.storage import delete_key, local_path_for
from app.services.styles import (
    ASSET_RULES,
    CONTENT_TYPES,
    CREATOR_STYLE_PRESETS,
    MAX_STYLES_PER_USER,
    ensure_starter_style,
    find_preset,
    parse_profile,
    sanitize_profile,
    serialize_style,
    validate_asset_ext,
)

router = APIRouter(prefix="/api/styles", tags=["styles"])


@router.get("")
def list_user_styles(user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if user is None:
        return {
            "guest": True,
            "styles": [
                {
                    "id": p["id"],
                    "name": p["name"],
                    "isDefault": idx == 0,
                    "status": "ready",
                    "error": "",
                    "notes": "Built-in preset preview. Sign in to create or customize styles.",
                    "analyzedAt": None,
                    "createdAt": "",
                    "updatedAt": "",
                    "profile": sanitize_profile(p["profile"]),
                    "assets": [],
                }
                for idx, p in enumerate(CREATOR_STYLE_PRESETS)
            ],
        }
    styles = ensure_starter_style(db, user.id)
    return {"styles": [serialize_style(s) for s in styles]}


@router.post("")
def create_style(body: StyleCreateRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    count = db.query(Style).filter(Style.userId == user.id).count()
    if count >= MAX_STYLES_PER_USER:
        raise HTTPException(status_code=400, detail=f"Maximum {MAX_STYLES_PER_USER} styles per user.")
    name = body.name.strip()[:80]
    if not name:
        raise HTTPException(status_code=400, detail="Style name is required.")
    profile = sanitize_profile(body.profile) if body.profile else find_preset(body.presetId)["profile"]
    if body.isDefault:
        db.query(Style).filter(Style.userId == user.id).update({Style.isDefault: False})
    style = Style(
        userId=user.id,
        name=name,
        isDefault=bool(body.isDefault or count == 0),
        status="draft",
        profileJson=json.dumps(profile),
    )
    db.add(style)
    db.commit()
    db.refresh(style)
    return {"style": serialize_style(style)}


@router.get("/{style_id}")
def get_style(style_id: str, user: User | None = Depends(get_optional_user), db: Session = Depends(get_db)):
    if user is None:
        preset = next((p for p in CREATOR_STYLE_PRESETS if p["id"] == style_id), None)
        if not preset:
            raise HTTPException(status_code=401, detail="Sign in to view custom styles.")
        return {
            "guest": True,
            "style": {
                "id": preset["id"],
                "name": preset["name"],
                "isDefault": preset["id"] == CREATOR_STYLE_PRESETS[0]["id"],
                "status": "ready",
                "error": "",
                "notes": "Built-in preset preview. Sign in to save edits or upload brand assets.",
                "analyzedAt": None,
                "createdAt": "",
                "updatedAt": "",
                "profile": sanitize_profile(preset["profile"]),
                "assets": [],
            },
        }
    style = db.query(Style).filter(Style.id == style_id, Style.userId == user.id).first()
    if not style:
        raise HTTPException(status_code=404, detail="Style not found.")
    return {"style": serialize_style(style)}


@router.patch("/{style_id}")
def patch_style(style_id: str, body: StylePatchRequest, user: User = Depends(require_user), db: Session = Depends(get_db)):
    style = db.query(Style).filter(Style.id == style_id, Style.userId == user.id).first()
    if not style:
        raise HTTPException(status_code=404, detail="Style not found.")
    if body.name is not None:
        clean = body.name.strip()[:80]
        if clean:
            style.name = clean
    if body.isDefault:
        db.query(Style).filter(Style.userId == user.id).update({Style.isDefault: False})
        style.isDefault = True
    if body.profile is not None:
        merged = parse_profile(style.profileJson)
        for k, v in body.profile.items():
            if isinstance(v, dict) and isinstance(merged.get(k), dict):
                merged[k].update(v)
            else:
                merged[k] = v
        style.profileJson = json.dumps(sanitize_profile(merged))
    db.commit()
    db.refresh(style)
    return {"style": serialize_style(style)}


@router.delete("/{style_id}")
def delete_style(style_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    style = db.query(Style).filter(Style.id == style_id, Style.userId == user.id).first()
    if not style:
        raise HTTPException(status_code=404, detail="Style not found.")
    for asset in style.assets:
        delete_key(asset.key)
    db.delete(style)
    db.commit()
    return {"ok": True}


@router.post("/{style_id}/assets")
async def upload_asset(
    style_id: str,
    request: Request,
    user: User = Depends(require_user),
    db: Session = Depends(get_db),
):
    style = db.query(Style).filter(Style.id == style_id, Style.userId == user.id).first()
    if not style:
        raise HTTPException(status_code=404, detail="Style not found.")
    content_type = request.headers.get("content-type", "")
    if "multipart/form-data" in content_type:
        form = await request.form()
        kind = str(form.get("kind") or "")
        uploaded = form.get("file")
        filename = str(getattr(uploaded, "filename", None) or f"{kind}.bin")
        data = await uploaded.read() if uploaded is not None and hasattr(uploaded, "read") else b""
        file_ctype = str(getattr(uploaded, "content_type", None) or "application/octet-stream")
    else:
        kind = request.headers.get("x-asset-kind", "")
        filename = unquote(request.headers.get("x-filename") or f"{kind}.bin")
        data = await request.body()
        file_ctype = content_type or "application/octet-stream"

    ext = validate_asset_ext(kind, filename)
    rules = ASSET_RULES[kind]
    existing = [a for a in style.assets if a.kind == kind]
    if len(existing) >= rules["maxCount"]:
        raise HTTPException(status_code=400, detail=f"Maximum {rules['maxCount']} {rules['label']}(s) allowed.")
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded file was empty.")
    if len(data) > rules["maxBytes"]:
        raise HTTPException(status_code=400, detail=f"{rules['label']} exceeds max size.")

    key = f"styles/{user.id}/{style.id}/{kind}-{secrets.token_hex(6)}.{ext}"
    dest = local_path_for(key)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)

    asset = StyleAsset(
        styleId=style.id,
        userId=user.id,
        kind=kind,
        key=key,
        filename=filename[:160],
        contentType=CONTENT_TYPES.get(ext, file_ctype),
        sizeBytes=len(data),
    )
    db.add(asset)
    db.commit()
    db.refresh(style)
    return {"style": serialize_style(style)}


@router.delete("/{style_id}/assets/{asset_id}")
def delete_asset(style_id: str, asset_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    style = db.query(Style).filter(Style.id == style_id, Style.userId == user.id).first()
    if not style:
        raise HTTPException(status_code=404, detail="Style not found.")
    asset = db.query(StyleAsset).filter(StyleAsset.id == asset_id, StyleAsset.styleId == style.id).first()
    if not asset:
        raise HTTPException(status_code=404, detail="Asset not found.")
    delete_key(asset.key)
    db.delete(asset)
    db.commit()
    db.refresh(style)
    return {"style": serialize_style(style)}


@router.post("/{style_id}/analyze")
def analyze_style(style_id: str, user: User = Depends(require_user), db: Session = Depends(get_db)):
    style = db.query(Style).filter(Style.id == style_id, Style.userId == user.id).first()
    if not style:
        raise HTTPException(status_code=404, detail="Style not found.")
    style.status = "analyzing"
    db.commit()
    job = enqueue_job(db, "analyze_style", user_id=user.id, payload={"styleId": style.id})
    db.refresh(style)
    return {"style": serialize_style(style), "jobId": job.id}
