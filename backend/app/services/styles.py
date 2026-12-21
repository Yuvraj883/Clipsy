from __future__ import annotations

import copy
import json
from typing import Any

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models import Style, StyleAsset
from app.schemas import iso

MAX_STYLES_PER_USER = 20
DEFAULT_PRESET_ID = "podcast-pop"

ASSET_RULES: dict[str, dict[str, Any]] = {
    "sample": {"exts": {"mp4", "mov", "webm", "mkv", "m4v"}, "maxBytes": 300 * 1024 * 1024, "maxCount": 3, "label": "Sample Short"},
    "reference": {"exts": {"png", "jpg", "jpeg", "webp"}, "maxBytes": 15 * 1024 * 1024, "maxCount": 6, "label": "Reference image"},
    "logo": {"exts": {"png", "webp", "jpg", "jpeg"}, "maxBytes": 10 * 1024 * 1024, "maxCount": 1, "label": "Logo"},
    "overlay": {"exts": {"png", "webp"}, "maxBytes": 15 * 1024 * 1024, "maxCount": 1, "label": "Frame overlay"},
    "font": {"exts": {"ttf", "otf"}, "maxBytes": 10 * 1024 * 1024, "maxCount": 1, "label": "Font"},
}

CONTENT_TYPES = {
    "mp4": "video/mp4",
    "m4v": "video/mp4",
    "mov": "video/quicktime",
    "webm": "video/webm",
    "mkv": "video/x-matroska",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "ttf": "font/ttf",
    "otf": "font/otf",
}

CREATOR_STYLE_PRESETS: list[dict[str, Any]] = [
    {
        "id": "podcast-pop",
        "name": "Podcast Pop",
        "profile": {
            "summary": "Podcast Pop: bold white Montserrat, yellow active word, lower-third captions, 3s hook bar, smart speaker crop.",
            "brief": "Select self-contained podcast, business, AI, tech, or money insights. Open on the first word of a bold hook sentence.",
            "titleStyle": "Punchy 4-7 word hook or takeaway in title case, specific value, Hinglish allowed",
            "clip": {"minSec": 25, "maxSec": 55},
            "layout": "smart",
            "captions": {
                "enabled": True, "font": "Montserrat", "sizePx": 80, "bold": True,
                "color": "#FFFFFF", "highlightColor": "#FFD400", "outlineColor": "#000000", "outlineWidth": 7,
                "box": False, "boxColor": "#000000", "position": "bottom", "uppercase": True, "wordsPerLine": 3,
            },
            "hook": {"enabled": True, "seconds": 3, "sizePx": 60, "color": "#080707", "boxColor": "#FFD400"},
            "edit": {"tightenPauses": True, "removeFillers": True, "zoomCuts": True, "zoomPct": 112, "normalizeAudio": True},
            "logo": {"position": "top-right", "widthPct": 16, "opacity": 0.9},
        },
    },
    {
        "id": "punch-caps",
        "name": "Punch Caps",
        "profile": {
            "summary": "Rapid 2-word uppercase captions, neon lime spoken emphasis, heavy outline & smart framing.",
            "brief": "Find contrarian opinions, tactical breakdowns, and direct advice from conversations.",
            "titleStyle": "Direct bold statement in 4-6 words",
            "clip": {"minSec": 25, "maxSec": 55},
            "layout": "smart",
            "captions": {
                "enabled": True, "font": "Montserrat", "sizePx": 82, "bold": True,
                "color": "#FFFFFF", "highlightColor": "#A6F805", "outlineColor": "#000000", "outlineWidth": 9,
                "box": False, "boxColor": "#000000", "position": "middle", "uppercase": True, "wordsPerLine": 2,
            },
            "hook": {"enabled": False, "seconds": 3, "sizePx": 60, "color": "#FFFFFF", "boxColor": "#080707"},
            "edit": {"tightenPauses": True, "removeFillers": True, "zoomCuts": True, "zoomPct": 118, "normalizeAudio": True},
            "logo": {"position": "top-right", "widthPct": 16, "opacity": 0.9},
        },
    },
    {
        "id": "clean-editorial",
        "name": "Clean Editorial",
        "profile": {
            "summary": "Clean editorial: dark caption card, readable sentence case, blurred 9:16 canvas.",
            "brief": "Pick thoughtful explanations, frameworks, and mini-stories where clarity matters.",
            "titleStyle": "Clean title case summary under 8 words",
            "clip": {"minSec": 28, "maxSec": 60},
            "layout": "blur",
            "captions": {
                "enabled": True, "font": "Montserrat", "sizePx": 58, "bold": True,
                "color": "#FFFFFF", "highlightColor": "#A6F805", "outlineColor": "#000000", "outlineWidth": 4,
                "box": True, "boxColor": "#111315", "position": "bottom", "uppercase": False, "wordsPerLine": 4,
            },
            "hook": {"enabled": False, "seconds": 3, "sizePx": 56, "color": "#FFFFFF", "boxColor": "#111315"},
            "edit": {"tightenPauses": True, "removeFillers": True, "zoomCuts": False, "zoomPct": 108, "normalizeAudio": True},
            "logo": {"position": "top-left", "widthPct": 15, "opacity": 0.85},
        },
    },
    {
        "id": "high-energy",
        "name": "Creator Highlights",
        "profile": {
            "summary": "Tight 15-40s cuts with Impact uppercase captions and vibrant spoken highlights.",
            "brief": "Pick surprising turns, big reactions, rapid jokes, and sharp one-liners.",
            "titleStyle": "Short reaction hook under 7 words",
            "clip": {"minSec": 15, "maxSec": 40},
            "layout": "fill",
            "captions": {
                "enabled": True, "font": "Impact", "sizePx": 78, "bold": True,
                "color": "#FFFFFF", "highlightColor": "#FFD400", "outlineColor": "#000000", "outlineWidth": 8,
                "box": False, "boxColor": "#000000", "position": "middle", "uppercase": True, "wordsPerLine": 2,
            },
            "hook": {"enabled": True, "seconds": 2.5, "sizePx": 58, "color": "#080707", "boxColor": "#FFD400"},
            "edit": {"tightenPauses": True, "removeFillers": True, "zoomCuts": True, "zoomPct": 115, "normalizeAudio": True},
            "logo": {"position": "top-right", "widthPct": 16, "opacity": 0.9},
        },
    },
]


def find_preset(preset_id: str | None) -> dict[str, Any]:
    target = preset_id or DEFAULT_PRESET_ID
    for preset in CREATOR_STYLE_PRESETS:
        if preset["id"] == target:
            return copy.deepcopy(preset)
    return copy.deepcopy(CREATOR_STYLE_PRESETS[0])


def sanitize_profile(raw: dict[str, Any] | None) -> dict[str, Any]:
    base = find_preset(DEFAULT_PRESET_ID)["profile"]
    if not isinstance(raw, dict):
        return base
    out = copy.deepcopy(base)
    for k in ("summary", "brief", "titleStyle"):
        if isinstance(raw.get(k), str):
            out[k] = raw[k][:800]
    if raw.get("layout") in ("fill", "blur", "smart"):
        out["layout"] = raw["layout"]
    for section in ("clip", "captions", "hook", "edit", "logo"):
        if isinstance(raw.get(section), dict):
            out[section].update(raw[section])
    out["clip"]["minSec"] = max(10, min(120, int(out["clip"].get("minSec", 25))))
    out["clip"]["maxSec"] = max(out["clip"]["minSec"] + 5, min(180, int(out["clip"].get("maxSec", 55))))
    return out


def parse_profile(raw: str | None) -> dict[str, Any]:
    if not raw:
        return sanitize_profile({})
    try:
        return sanitize_profile(json.loads(raw))
    except Exception:
        return sanitize_profile({})


def serialize_style(style: Style) -> dict[str, Any]:
    assets = sorted(style.assets, key=lambda a: a.createdAt)
    return {
        "id": style.id,
        "name": style.name,
        "isDefault": style.isDefault,
        "status": style.status,
        "error": style.error,
        "notes": style.notes,
        "analyzedAt": iso(style.analyzedAt),
        "createdAt": iso(style.createdAt),
        "updatedAt": iso(style.updatedAt),
        "profile": parse_profile(style.profileJson),
        "assets": [
            {
                "id": a.id,
                "kind": a.kind,
                "filename": a.filename,
                "contentType": a.contentType,
                "sizeBytes": a.sizeBytes,
                "durationSec": a.durationSec,
                "width": a.width,
                "height": a.height,
                "fontFamily": a.fontFamily,
                "url": f"/api/media/style-assets/{a.id}",
            }
            for a in assets
        ],
    }


def list_styles(db: Session, user_id: str) -> list[Style]:
    return db.query(Style).filter(Style.userId == user_id).order_by(Style.createdAt.asc()).all()


def ensure_starter_style(db: Session, user_id: str) -> list[Style]:
    existing = list_styles(db, user_id)
    if existing:
        return existing
    starter = find_preset(DEFAULT_PRESET_ID)
    style = Style(
        userId=user_id,
        name=starter["name"],
        isDefault=True,
        status="ready",
        profileJson=json.dumps(starter["profile"]),
    )
    db.add(style)
    db.commit()
    db.refresh(style)
    return [style]


def validate_asset_ext(kind: str, filename: str) -> str:
    if kind not in ASSET_RULES:
        raise HTTPException(status_code=400, detail="Unsupported style asset kind.")
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in ASSET_RULES[kind]["exts"]:
        allowed = ", ".join(sorted(ASSET_RULES[kind]["exts"]))
        raise HTTPException(status_code=400, detail=f"{ASSET_RULES[kind]['label']} must be one of: {allowed}.")
    return ext

