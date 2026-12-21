from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import httpx

from app.config import REPO_ROOT, get_config
from app.services.ffmpeg import ffmpeg_bin

_URDU_SCRIPT_RE = re.compile(r"[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]")
_NON_SPEECH_RE = re.compile(r"^(?:\[[^\]]+\]|\([^)]+\))$")
_GROQ_MAX_BYTES = 24 * 1024 * 1024  # Leave headroom under Groq's 25 MB free-tier upload cap.


def whisper_provider() -> str:
    cfg = get_config()
    if cfg.whisper_provider == "groq":
        return "groq"
    if cfg.whisper_provider == "local":
        return "local"
    return "groq" if cfg.groq_api_key else "local"


def normalize_whisper_language(language: str | None) -> str:
    raw = (language or "").strip().lower()
    if raw in ("ur", "urdu"):
        return "hi"
    return (language or "auto").strip() or "auto"


def is_urdu_transcript(data: dict[str, Any], segments: list[dict[str, Any]]) -> bool:
    detected = str((data.get("result") or {}).get("language") or data.get("language") or "").strip().lower()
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


def parse_groq_verbose_json(data: dict[str, Any]) -> list[dict[str, Any]]:
    """Normalize Groq Whisper `verbose_json` output (segments + word timings) into Cleepsy segments."""
    all_words = [
        {
            "start": round(float(w.get("start", 0.0)), 3),
            "end": round(max(float(w.get("start", 0.0)) + 0.05, float(w.get("end", 0.0))), 3),
            "text": str(w.get("word") or "").strip(),
        }
        for w in (data.get("words") or [])
        if str(w.get("word") or "").strip()
    ]

    segments: list[dict[str, Any]] = []
    for row in data.get("segments") or []:
        text = re.sub(r"\s+", " ", str(row.get("text") or "")).strip()
        if not text or _NON_SPEECH_RE.match(text):
            continue
        start = float(row.get("start", 0.0))
        end = max(start + 0.05, float(row.get("end", start + 0.05)))
        seg_words = [w for w in all_words if w["end"] > start and w["start"] < end]
        segments.append({"start": round(start, 3), "end": round(end, 3), "text": text, "words": seg_words})

    if not segments and str(data.get("text") or "").strip():
        end_ts = all_words[-1]["end"] if all_words else 1.0
        segments.append(
            {"start": 0.0, "end": round(end_ts, 3), "text": str(data["text"]).strip(), "words": all_words}
        )
    return segments


def _prepare_groq_audio(wav_path: Path) -> tuple[Path, str]:
    """Compress WAV to 16 kHz mono 48k MP3 when over Groq's 24 MB threshold."""
    if wav_path.stat().st_size <= _GROQ_MAX_BYTES:
        return wav_path, "audio/wav"
    mp3_path = wav_path.with_suffix(".groq.mp3")
    cmd = [
        ffmpeg_bin(),
        "-y",
        "-i", str(wav_path),
        "-ac", "1",
        "-ar", "16000",
        "-b:a", "48k",
        str(mp3_path),
    ]
    subprocess.run(cmd, capture_output=True, text=True, timeout=600, check=True)
    if mp3_path.stat().st_size > 25 * 1024 * 1024:
        raise ValueError("Audio file exceeds Groq's 25 MB limit even after MP3 compression (~65 min).")
    return mp3_path, "audio/mpeg"


def _transcribe_groq(wav_path: Path, language: str = "auto") -> tuple[list[dict[str, Any]], str]:
    cfg = get_config()
    if not cfg.groq_api_key:
        raise RuntimeError("WHISPER_PROVIDER=groq but GROQ_API_KEY is not set.")
    upload_path, mime_type = _prepare_groq_audio(wav_path)
    lang = normalize_whisper_language(language)

    def _call(use_lang: str) -> dict[str, Any]:
        form: list[tuple[str, str]] = [
            ("model", cfg.groq_whisper_model),
            ("response_format", "verbose_json"),
            ("temperature", "0"),
            ("timestamp_granularities[]", "segment"),
            ("timestamp_granularities[]", "word"),
        ]
        if use_lang and use_lang != "auto":
            form.append(("language", use_lang))
        headers = {"Authorization": f"Bearer {cfg.groq_api_key}"}
        with upload_path.open("rb") as fh, httpx.Client(timeout=300.0) as client:
            resp = client.post(
                f"{cfg.groq_base_url}/audio/transcriptions",
                headers=headers,
                data=form,
                files={"file": (upload_path.name, fh, mime_type)},
            )
            resp.raise_for_status()
            return resp.json()

    try:
        data = _call(lang)
        segments = parse_groq_verbose_json(data)
        if lang == "auto" and is_urdu_transcript(data, segments):
            data = _call("hi")
            segments = parse_groq_verbose_json(data)
    finally:
        if upload_path != wav_path and upload_path.exists():
            upload_path.unlink(missing_ok=True)

    full_text = " ".join(s["text"] for s in segments).strip()
    return segments, full_text


def transcribe_wav(
    wav_path: Path,
    out_prefix: Path,
    binary_override: str = "",
    model_override: str = "",
    threads: int = 4,
    language: str = "auto",
) -> tuple[list[dict[str, Any]], str]:
    if whisper_provider() == "groq":
        return _transcribe_groq(wav_path, language=language)

    bin_path, model_path = resolve_whisper_paths(binary_override, model_override)
    if not Path(bin_path).exists() or not Path(model_path).exists():
        raise FileNotFoundError(
            "whisper.cpp binary or model not found. Configure WHISPER_BIN and WHISPER_MODEL, set GROQ_API_KEY, or run scripts/setup-mac.sh."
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
