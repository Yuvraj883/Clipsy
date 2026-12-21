from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Any

from app.config import get_config


def ytdlp_bin() -> str:
    return shutil.which("yt-dlp") or "yt-dlp"


def probe_url(url: str) -> dict[str, Any]:
    cmd = [ytdlp_bin(), "--dump-single-json", "--no-playlist", url]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60, check=True)
    data = json.loads(res.stdout or "{}")
    return {
        "title": str(data.get("title") or "Untitled")[:200],
        "durationSec": float(data.get("duration") or 0.0),
        "isLive": bool(data.get("is_live")),
        "channelId": str(data.get("channel_id") or ""),
    }


def download_url(url: str, output_mp4: Path, is_live: bool = False) -> Path:
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    cfg = get_config()
    cmd = [
        ytdlp_bin(),
        "--no-playlist",
        "-f", "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/b[height<=1080]",
        "--merge-output-format", "mp4",
        "-o", str(output_mp4),
    ]
    if is_live and cfg.live_record_minutes > 0:
        seconds = cfg.live_record_minutes * 60
        cmd += ["--download-sections", f"*0-{seconds}"]
    cmd.append(url)
    subprocess.run(cmd, capture_output=True, text=True, timeout=1800, check=True)
    return output_mp4

