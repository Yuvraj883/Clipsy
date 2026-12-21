from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any

from app.config import get_config
from app.services.ai import list_ollama_models, server_ai_summary
from app.services.ffmpeg import ffmpeg_bin, ffprobe_bin
from app.services.storage import disk_free_bytes
from app.services.whisper import resolve_whisper_paths, whisper_provider
from app.services.ytdlp import ytdlp_cmd


def _check_cmd(cmd: list[str]) -> tuple[bool, str]:
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=5)
        first = (res.stdout or res.stderr or "").strip().splitlines()
        return res.returncode == 0, first[0] if first else ""
    except Exception as exc:
        return False, str(exc)


def run_doctor(ollama_base_url: str = "", ollama_model: str = "", whisper_bin: str = "", whisper_model: str = "") -> dict[str, Any]:
    cfg = get_config()
    ff_ok, ff_ver = _check_cmd([ffmpeg_bin(), "-version"])
    fp_ok, fp_ver = _check_cmd([ffprobe_bin(), "-version"])
    yt_ok, yt_ver = _check_cmd([*ytdlp_cmd(), "--version"])
    if whisper_provider() == "groq":
        w_ok = bool(cfg.groq_api_key)
        w_detail = f"Groq Cloud ({cfg.groq_whisper_model})" if w_ok else "GROQ_API_KEY not set"
    else:
        w_bin, w_model = resolve_whisper_paths(whisper_bin, whisper_model)
        w_ok = Path(w_bin).exists() and Path(w_model).exists()
        w_detail = f"bin={w_bin}, model={w_model}"

    ollama_ok = False
    ollama_models: list[str] = []
    try:
        ollama_models = list_ollama_models(ollama_base_url or cfg.ollama_base_url)
        ollama_ok = True
    except Exception:
        pass

    free_bytes = disk_free_bytes()
    return {
        "checks": [
            {"name": "ffmpeg", "ok": ff_ok, "detail": ff_ver or "Not found"},
            {"name": "ffprobe", "ok": fp_ok, "detail": fp_ver or "Not found"},
            {"name": "yt-dlp", "ok": yt_ok, "detail": yt_ver or shutil.which("yt-dlp") or "Not found"},
            {"name": "whisper", "ok": w_ok, "detail": w_detail},
            {"name": "ollama", "ok": ollama_ok, "detail": f"{len(ollama_models)} model(s)" if ollama_ok else "Unreachable"},
        ],
        "ai": server_ai_summary(ollama_model or cfg.ollama_model),
        "disk": {"freeBytes": free_bytes, "freeGb": round(free_bytes / (1024 ** 3), 1)},
    }

