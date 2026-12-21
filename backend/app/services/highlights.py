from __future__ import annotations

import json
import re
from typing import Any

from app.services.ai import JsonModel

SCORE_WEIGHTS = {
    "hook": 0.28,
    "payoff": 0.22,
    "commentary": 0.15,
    "energy": 0.15,
    "scene": 0.08,
    "fit": 0.07,
    "boundary": 0.05,
}

_HOOK_RE = re.compile(
    r"\b(wait|look|no|oh|what|watch|stop|why|how|secret|truth|mistake|nobody|actually|never|imagine|most)\b",
    re.IGNORECASE,
)
_PAYOFF_RE = re.compile(
    r"\b(won|win|let's go|lets go|finish|clutch|because|therefore|result|exactly|difference|learn|build|matters|changed)\b",
    re.IGNORECASE,
)


def _clamp(value: float, low: float, high: float) -> float:
    return min(high, max(low, value))


def _text_between(segments: list[dict[str, Any]], start: float, end: float) -> str:
    return " ".join(str(s.get("text", "")) for s in segments if float(s["end"]) > start and float(s["start"]) < end)


def _word_count(segments: list[dict[str, Any]], start: float, end: float) -> float:
    count = 0.0
    for seg in segments:
        s_start, s_end = float(seg["start"]), float(seg["end"])
        if s_end <= start or s_start >= end:
            continue
        words = seg.get("words") or []
        if words:
            count += sum(1 for w in words if float(w["end"]) > start and float(w["start"]) < end)
            continue
        total_words = len(str(seg.get("text", "")).split())
        overlap = max(0.0, min(s_end, end) - max(s_start, start))
        length = max(0.001, s_end - s_start)
        count += total_words * (overlap / length)
    return count


def score_candidate(
    start: float,
    end: float,
    segments: list[dict[str, Any]],
    min_dur: float,
    max_dur: float,
    snapped: bool,
    hook_strength: float | None = None,
    payoff_strength: float | None = None,
    energy_db: float | None = None,
    scene_times: list[float] | None = None,
) -> dict[str, Any]:
    duration = max(0.001, end - start)
    early = _text_between(segments, start, min(end, start + 4.0))
    late = _text_between(segments, max(start, end - 5.0), end)

    hook = (
        _clamp((70.0 if _HOOK_RE.search(early) else 35.0) + (20.0 if ("?" in early or "!" in early) else 0.0), 0, 100)
        if hook_strength is None
        else _clamp(hook_strength * 100.0, 0, 100)
    )
    payoff = (
        _clamp((70.0 if _PAYOFF_RE.search(late) else 40.0) + (15.0 if "!" in late else 0.0), 0, 100)
        if payoff_strength is None
        else _clamp(payoff_strength * 100.0, 0, 100)
    )
    wps = _word_count(segments, start, end) / duration
    commentary = _clamp((wps / 3.2) * 100.0, 0, 100)
    energy = 50.0 if energy_db is None else _clamp(((energy_db + 35.0) / 25.0) * 100.0, 0, 100)

    if scene_times is None:
        scene = 50.0
    else:
        cuts = sum(1 for t in scene_times if start <= t <= end)
        scene = _clamp((cuts / max(1.0, duration / 4.0)) * 60.0 + 25.0, 0, 100)

    midpoint = (min_dur + max_dur) / 2.0
    half_span = max(1.0, (max_dur - min_dur) / 2.0)
    fit = _clamp(100.0 - (abs(duration - midpoint) / half_span) * 35.0, 0, 100) if min_dur <= duration <= max_dur else 35.0
    boundary = 100.0 if snapped else 55.0

    total = round(
        hook * SCORE_WEIGHTS["hook"]
        + payoff * SCORE_WEIGHTS["payoff"]
        + commentary * SCORE_WEIGHTS["commentary"]
        + energy * SCORE_WEIGHTS["energy"]
        + scene * SCORE_WEIGHTS["scene"]
        + fit * SCORE_WEIGHTS["fit"]
        + boundary * SCORE_WEIGHTS["boundary"],
        1,
    )
    return {
        "hook": round(hook, 1),
        "payoff": round(payoff, 1),
        "commentary": round(commentary, 1),
        "energy": round(energy, 1),
        "scene": round(scene, 1),
        "fit": round(fit, 1),
        "boundary": round(boundary, 1),
        "total": total,
    }


def snap_bounds(start: float, end: float, segments: list[dict[str, Any]], video_duration: float, min_dur: float, max_dur: float) -> tuple[float, float, bool]:
    if not segments:
        s = _clamp(start, 0.0, max(0.0, video_duration - 1.0))
        e = _clamp(end, s + 1.0, video_duration)
        return round(s, 3), round(e, 3), False

    best_start = min(segments, key=lambda seg: abs(float(seg["start"]) - start))
    snapped_s = float(best_start["start"])
    eligible_ends = [seg for seg in segments if float(seg["end"]) >= snapped_s + min_dur and float(seg["end"]) <= snapped_s + max_dur]
    if eligible_ends:
        best_end = min(eligible_ends, key=lambda seg: abs(float(seg["end"]) - end))
        return round(snapped_s, 3), round(min(video_duration, float(best_end["end"])), 3), True

    best_end = min(segments, key=lambda seg: abs(float(seg["end"]) - end))
    snapped_e = _clamp(float(best_end["end"]), snapped_s + 5.0, min(video_duration, snapped_s + max_dur))
    return round(snapped_s, 3), round(snapped_e, 3), False


def _extract_json_array(raw: str) -> list[dict[str, Any]]:
    text = re.sub(r"<think>[\s\S]*?</think>", "", raw or "", flags=re.IGNORECASE).strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        match = re.search(r"(\{[\s\S]*\}|\[[\s\S]*\])", text)
        if not match:
            return []
        try:
            parsed = json.loads(match.group(1))
        except json.JSONDecodeError:
            return []
    if isinstance(parsed, dict):
        for key in ("clips", "highlights", "candidates", "results"):
            if isinstance(parsed.get(key), list):
                return [item for item in parsed[key] if isinstance(item, dict)]
        return []
    return [item for item in parsed if isinstance(item, dict)] if isinstance(parsed, list) else []


def heuristic_candidates(
    segments: list[dict[str, Any]],
    video_duration: float,
    clips_per_video: int,
    min_dur: float,
    max_dur: float,
    scene_times: list[float] | None = None,
) -> list[dict[str, Any]]:
    target = (min_dur + max_dur) / 2.0
    if video_duration <= 0 or not segments:
        end = min(video_duration or target, max_dur)
        scores = score_candidate(0.0, end, segments, min_dur, max_dur, False, scene_times=scene_times)
        return [
            {
                "startSec": 0.0,
                "endSec": round(end, 3),
                "title": "Highlight moment",
                "description": "Selected by speech-density fallback.",
                "hashtags": ["shorts", "highlight"],
                "confidence": scores["total"],
                "scores": scores,
                "reason": "Fallback window selected while AI model was unreachable.",
                "engine": "heuristic",
            }
        ]

    candidates: list[dict[str, Any]] = []
    step = max(5.0, min_dur / 2.0)
    cursor = 0.0
    while cursor + min_dur <= video_duration + 0.5:
        s, e, snapped = snap_bounds(cursor, cursor + target, segments, video_duration, min_dur, max_dur)
        if e - s >= 5.0:
            scores = score_candidate(s, e, segments, min_dur, max_dur, snapped, scene_times=scene_times)
            snippet = _text_between(segments, s, min(e, s + 8.0)).strip()
            title = " ".join(snippet.split()[:7]).strip(".,!?") or "Highlight moment"
            candidates.append(
                {
                    "startSec": s,
                    "endSec": e,
                    "title": title[:80],
                    "description": snippet[:220],
                    "hashtags": ["shorts", "viral", "clips"],
                    "confidence": scores["total"],
                    "scores": scores,
                    "reason": f"Speech-density heuristic (hook {scores['hook']:.0f}, payoff {scores['payoff']:.0f}, commentary {scores['commentary']:.0f}).",
                    "engine": "heuristic",
                }
            )
        cursor += step

    return _dedupe_top(candidates, clips_per_video)


def _dedupe_top(items: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    ranked = sorted(items, key=lambda c: float(c.get("confidence", 0.0)), reverse=True)
    picked: list[dict[str, Any]] = []
    for cand in ranked:
        s, e = float(cand["startSec"]), float(cand["endSec"])
        overlaps = any(
            max(0.0, min(e, float(p["endSec"])) - max(s, float(p["startSec"]))) > 0.35 * min(e - s, float(p["endSec"]) - float(p["startSec"]))
            for p in picked
        )
        if not overlaps:
            picked.append(cand)
        if len(picked) >= limit:
            break
    return sorted(picked, key=lambda c: float(c["startSec"]))


def detect_highlights(
    segments: list[dict[str, Any]],
    video_duration: float,
    clips_per_video: int,
    min_dur: float,
    max_dur: float,
    model: JsonModel | None,
    brief: str = "",
    title_style: str = "",
    scene_times: list[float] | None = None,
) -> list[dict[str, Any]]:
    if not segments or model is None:
        return heuristic_candidates(segments, video_duration, clips_per_video, min_dur, max_dur, scene_times=scene_times)

    lines = [f"[{float(s['start']):.1f}-{float(s['end']):.1f}] {str(s['text']).strip()}" for s in segments]
    window_chars = 14000
    overlap_chars = 1500
    joined = "\n".join(lines)
    chunks: list[str] = []
    pos = 0
    while pos < len(joined):
        chunks.append(joined[pos : pos + window_chars])
        if pos + window_chars >= len(joined):
            break
        pos += max(1, window_chars - overlap_chars)

    found: list[dict[str, Any]] = []
    for chunk in chunks[:6]:
        prompt = (
            f"Pick up to {clips_per_video} self-contained short-form video clips between {int(min_dur)} and {int(max_dur)} seconds.\n"
            + (f"Focus: {brief}\n" if brief else "")
            + (f"Title style: {title_style}\n" if title_style else "")
            + 'Return JSON: {"clips": [{"start": number, "end": number, "title": string, "description": string, '
            '"hashtags": [string], "hook_strength": 0-1, "payoff_strength": 0-1, "reason": string}]}\n\n'
            f"Transcript:\n{chunk}"
        )
        try:
            raw = model.complete(prompt)
            for row in _extract_json_array(raw):
                raw_s = float(row.get("start", 0))
                raw_e = float(row.get("end", raw_s + min_dur))
                if raw_e <= raw_s:
                    continue
                s, e, snapped = snap_bounds(raw_s, raw_e, segments, video_duration, min_dur, max_dur)
                hook_s = float(row["hook_strength"]) if isinstance(row.get("hook_strength"), (int, float)) else None
                payoff_s = float(row["payoff_strength"]) if isinstance(row.get("payoff_strength"), (int, float)) else None
                scores = score_candidate(
                    s, e, segments, min_dur, max_dur, snapped,
                    hook_strength=hook_s, payoff_strength=payoff_s, scene_times=scene_times,
                )
                tags = [str(t).lstrip("#").strip()[:30] for t in (row.get("hashtags") or []) if str(t).strip()][:10]
                found.append(
                    {
                        "startSec": s,
                        "endSec": e,
                        "title": str(row.get("title") or "Highlight").strip()[:90],
                        "description": str(row.get("description") or "").strip()[:500],
                        "hashtags": tags or ["shorts"],
                        "confidence": scores["total"],
                        "scores": scores,
                        "reason": str(row.get("reason") or "Selected by AI highlight ranking.").strip()[:300],
                        "engine": model.name,
                    }
                )
        except Exception:
            continue

    if not found:
        return heuristic_candidates(segments, video_duration, clips_per_video, min_dur, max_dur, scene_times=scene_times)
    return _dedupe_top(found, clips_per_video)

