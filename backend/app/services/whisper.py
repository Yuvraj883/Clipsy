from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

from app.config import REPO_ROOT, get_config

_URDU_SCRIPT_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]")
_NON_SPEECH_RE = re.compile(r"^(?:\[[^\]]+\]|\([^)]+\))$")


def normalize_whisper_language(language: str | None) -> str:
    raw = (language or "").strip().lower()
    if raw in ("ur", "urdu"):
        return "hi"
    return (language or "auto").strip() or "auto"


def is_urdu_transcript(data: dict[str, Any], segments: list[dict[str, Any]]) -> bool:
    detected = str((data.get("result") or {}).get("language") or "").strip().lower()
    if detected in ("ur", "urdu"):
        return True
    return any(_URDU_SCRIPT_RE.search(str(s.get("text") or "")) for s in segments)


def resolve_whisper_paths(binary_override: str = "", model_override: str = "") -> tuple[str, str]:
    cfg = get_config()
    bin_path = (
        binary_override
        or cfg.whisper_bin
        or shutil.which("whisper-cli")
        or str(REPO_ROOT / "vendor" / "whisper.cpp" / "build" / "bin" / "whisper-cli")
    )
    model_path = (
        model_override
        or cfg.whisper_model
        or str(REPO_ROOT / "vendor" / "whisper.cpp" / "models" / "ggml-large-v3-turbo-q5_0.bin")
    )
    return bin_path, model_path


def parse_whisper_json(data: dict[str, Any]) -> list[dict[str, Any]]:
    segments: list[dict[str, Any]] = []
    for row in data.get("transcription") or []:
        cleaned = re.sub(r"\s+", " ", re.sub(r"\[[^\]]+\]", " ", str(row.get("text") or ""))).strip()
        if not cleaned or _NON_SPEECH_RE.match(cleaned):
            continue
        offsets = row.get("offsets") or {}
        start = float(offsets.get("from", 0)) / 1000.0
        end = max(start + 0.05, float(offsets.get("to", 0)) / 1000.0)
        words: list[dict[str, Any]] = []
        for tok in row.get("tokens") or []:
            raw_text = str(tok.get("text") or "")
            if not raw_text.strip() or re.match(r"^\s*\[[^\]]*\]\s*$", raw_text):
                continue
            starts_new = raw_text[:1].isspace()
            piece = re.sub(r"\s+", " ", raw_text).strip()
            if not piece:
                continue
            t_off = tok.get("offsets") or {}
            ws = float(t_off.get("from", start * 1000)) / 1000.0
            we = max(ws + 0.05, float(t_off.get("to", end * 1000)) / 1000.0)
            if not starts_new and words:
                words[-1]["text"] = f"{words[-1]['text']}{piece}"
                words[-1]["end"] = max(words[-1]["end"], we)
            else:
                words.append({"start": round(ws, 3), "end": round(we, 3), "text": piece})
        segments.append({"start": round(start, 3), "end": round(end, 3), "text": cleaned, "words": words})
    return segments


def transcribe_wav(
    wav_path: Path,
    out_prefix: Path,
    binary_override: str = "",
    model_override: str = "",
    threads: int = 4,
    language: str = "auto",
) -> tuple[list[dict[str, Any]], str]:
    bin_path, model_path = resolve_whisper_paths(binary_override, model_override)
    if not Path(bin_path).exists() or not Path(model_path).exists():
        raise FileNotFoundError(
            "whisper.cpp binary or model not found. Configure WHISPER_BIN and WHISPER_MODEL or run scripts/setup-mac.sh."
        )
    out_prefix.parent.mkdir(parents=True, exist_ok=True)
    lang = normalize_whisper_language(language)

    def _run(use_lang: str) -> dict[str, Any]:
        cmd = [
            bin_path,
            "-m", model_path,
            "-f", str(wav_path),
            "-t", str(max(1, threads)),
            "-l", use_lang,
            "-ojf",
            "-of", str(out_prefix),
        ]
        subprocess.run(cmd, capture_output=True, text=True, timeout=1800, check=True)
        json_file = Path(f"{out_prefix}.json")
        return json.loads(json_file.read_text(encoding="utf-8"))

    data = _run(lang)
    segments = parse_whisper_json(data)
    if lang == "auto" and is_urdu_transcript(data, segments):
        data = _run("hi")
        segments = parse_whisper_json(data)
    full_text = " ".join(s["text"] for s in segments).strip()
    return segments, full_text

