from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any


def ffmpeg_bin() -> str:
    brew_full = Path("/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg")
    if brew_full.exists():
        return str(brew_full)
    return shutil.which("ffmpeg") or "ffmpeg"


def ffprobe_bin() -> str:
    brew_full = Path("/opt/homebrew/opt/ffmpeg-full/bin/ffprobe")
    if brew_full.exists():
        return str(brew_full)
    return shutil.which("ffprobe") or "ffprobe"


def probe_video(path: Path) -> dict[str, Any]:
    cmd = [
        ffprobe_bin(),
        "-v", "error",
        "-print_format", "json",
        "-show_format",
        "-show_streams",
        str(path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=60, check=True)
    data = json.loads(res.stdout or "{}")
    duration = float(data.get("format", {}).get("duration") or 0.0)
    width = 0
    height = 0
    for stream in data.get("streams") or []:
        if stream.get("codec_type") == "video":
            width = int(stream.get("width") or 0)
            height = int(stream.get("height") or 0)
            if duration <= 0:
                duration = float(stream.get("duration") or 0.0)
            break
    return {"durationSec": duration, "width": width, "height": height}


def extract_audio_wav(source: Path, dest_wav: Path) -> None:
    dest_wav.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_bin(),
        "-y",
        "-i", str(source),
        "-vn",
        "-ac", "1",
        "-ar", "16000",
        "-c:a", "pcm_s16le",
        str(dest_wav),
    ]
    subprocess.run(cmd, capture_output=True, text=True, timeout=1800, check=True)


def detect_scene_changes(source: Path, threshold: float = 0.32) -> list[float]:
    cmd = [
        ffmpeg_bin(),
        "-i", str(source),
        "-filter:v", f"select='gt(scene,{threshold})',showinfo",
        "-f", "null",
        "-",
    ]
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
        return [float(m.group(1)) for m in re.finditer(r"pts_time:([0-9.]+)", res.stderr or "")]
    except Exception:
        return []


def _escape_filter_path(path: Path) -> str:
    return str(path).replace("\\", "/").replace(":", "\\:").replace("'", "\\'")


def render_vertical_clip(
    source: Path,
    output_mp4: Path,
    start_sec: float,
    end_sec: float,
    crop_mode: str = "blur",
    ass_path: Path | None = None,
    overlay_path: Path | None = None,
    logo_path: Path | None = None,
    logo_position: str = "top-right",
    logo_width_pct: int = 16,
    logo_opacity: float = 0.9,
    crf: int = 23,
    preset: str = "veryfast",
    encoder: str = "auto",
    normalize_audio: bool = True,
) -> None:
    output_mp4.parent.mkdir(parents=True, exist_ok=True)
    duration = max(1.0, end_sec - start_sec)

    if crop_mode in ("fill", "smart"):
        base_filter = "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1"
        v_chain = f"[0:v]{base_filter}[v0]"
    else:
        v_chain = (
            "[0:v]split=2[bg][fg];"
            "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:2[bgb];"
            "[fg]scale=1080:-2:force_original_aspect_ratio=decrease[fgs];"
            "[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1[v0]"
        )

    inputs = ["-ss", f"{start_sec:.3f}", "-t", f"{duration:.3f}", "-i", str(source)]
    current = "[v0]"
    filter_parts = [v_chain]
    input_idx = 1

    if overlay_path and overlay_path.exists():
        inputs += ["-i", str(overlay_path)]
        filter_parts.append(f"[{input_idx}:v]scale=1080:1920[ovr]")
        filter_parts.append(f"{current}[ovr]overlay=0:0[vovr]")
        current = "[vovr]"
        input_idx += 1

    if logo_path and logo_path.exists():
        inputs += ["-i", str(logo_path)]
        lw = max(80, min(420, int(1080 * logo_width_pct / 100)))
        pos = {
            "top-left": "40:40",
            "top-right": "W-w-40:40",
            "bottom-left": "40:H-h-40",
            "bottom-right": "W-w-40:H-h-40",
        }.get(logo_position, "W-w-40:40")
        op = max(0.1, min(1.0, logo_opacity))
        filter_parts.append(f"[{input_idx}:v]scale={lw}:-1,format=rgba,colorchannelmixer=aa={op:.2f}[lg]")
        filter_parts.append(f"{current}[lg]overlay={pos}[vlg]")
        current = "[vlg]"
        input_idx += 1

    if ass_path and ass_path.exists():
        esc = _escape_filter_path(ass_path)
        filter_parts.append(f"{current}ass='{esc}'[vout]")
        current = "[vout]"

    vcodec = "libx264" if encoder in ("auto", "libx264", "") else encoder
    cmd = [
        ffmpeg_bin(),
        "-y",
        *inputs,
        "-filter_complex", ";".join(filter_parts),
        "-map", current,
        "-map", "0:a?",
        "-c:v", vcodec,
        "-preset", preset,
        "-crf", str(crf),
        "-pix_fmt", "yuv420p",
        "-c:a", "aac",
        "-b:a", "128k",
        *(["-af", "loudnorm=I=-16:TP=-1.5:LRA=11"] if normalize_audio else []),
        "-movflags", "+faststart",
        str(output_mp4),
    ]
    subprocess.run(cmd, capture_output=True, text=True, timeout=900, check=True)

