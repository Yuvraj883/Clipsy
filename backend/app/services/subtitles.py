from __future__ import annotations

from typing import Any


def _ass_time(seconds: float) -> str:
    total = max(0.0, seconds)
    hours = int(total // 3600)
    minutes = int((total % 3600) // 60)
    secs = int(total % 60)
    centis = int(round((total - int(total)) * 100))
    if centis == 100:
        centis = 0
        secs += 1
    return f"{hours}:{minutes:02d}:{secs:02d}.{centis:02d}"


def hex_to_ass(color: str, alpha: int = 0) -> str:
    raw = (color or "#FFFFFF").strip().lstrip("#")
    if len(raw) == 3:
        raw = "".join(c * 2 for c in raw)
    if len(raw) != 6:
        raw = "FFFFFF"
    rr, gg, bb = raw[0:2], raw[2:4], raw[4:6]
    return f"&H{alpha:02X}{bb}{gg}{rr}".upper()


def _escape_ass(text: str) -> str:
    return text.replace("{", "(").replace("}", ")").replace("\n", " ").strip()


def generate_ass(
    segments: list[dict[str, Any]],
    clip_start: float,
    clip_end: float,
    captions: dict[str, Any] | None = None,
    hook: dict[str, Any] | None = None,
    hook_title: str = "",
) -> str:
    cap = captions or {}
    font = str(cap.get("font") or "Montserrat")
    size = int(cap.get("sizePx") or 76)
    bold = -1 if cap.get("bold", True) else 0
    primary = hex_to_ass(str(cap.get("color") or "#FFFFFF"))
    highlight = hex_to_ass(str(cap.get("highlightColor") or "#FFD400")) if cap.get("highlightColor") else primary
    outline = hex_to_ass(str(cap.get("outlineColor") or "#000000"))
    box = bool(cap.get("box", False))
    box_color = hex_to_ass(str(cap.get("boxColor") or "#000000"), alpha=0x40)
    outline_w = int(cap.get("outlineWidth") or 6)
    position = str(cap.get("position") or "bottom")
    uppercase = bool(cap.get("uppercase", True))
    words_per_line = max(1, min(8, int(cap.get("wordsPerLine") or 3)))

    alignment = 8 if position == "top" else 5 if position == "middle" else 2
    margin_v = 190 if position in ("top", "bottom") else 40
    border_style = 3 if box else 1
    back_color = box_color if box else "&H80000000"

    hook_cfg = hook or {}
    hook_size = int(hook_cfg.get("sizePx") or 58)
    hook_fg = hex_to_ass(str(hook_cfg.get("color") or "#080707"))
    hook_bg = hex_to_ass(str(hook_cfg.get("boxColor") or "#FFD400"))

    header = "\n".join(
        [
            "[Script Info]",
            "ScriptType: v4.00+",
            "PlayResX: 1080",
            "PlayResY: 1920",
            "WrapStyle: 2",
            "ScaledBorderAndShadow: yes",
            "",
            "[V4+ Styles]",
            "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
            f"Style: Default,{font},{size},{primary},{highlight},{box_color if box else outline},{back_color},{bold},0,0,0,100,100,0,0,{border_style},{outline_w},2,{alignment},70,70,{margin_v},1",
            f"Style: Hook,{font},{hook_size},{hook_fg},{hook_fg},{hook_bg},{hook_bg},-1,0,0,0,100,100,0,0,3,18,0,8,70,70,130,1",
            "",
            "[Events]",
            "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
        ]
    )

    events: list[str] = []
    if hook_cfg.get("enabled") and hook_title.strip():
        secs = min(max(0.5, float(hook_cfg.get("seconds") or 3.0)), max(0.5, clip_end - clip_start))
        events.append(f"Dialogue: 1,0:00:00.00,{_ass_time(secs)},Hook,,0,0,0,,{_escape_ass(hook_title.upper())}")

    words: list[tuple[float, float, str]] = []
    for seg in segments:
        s_start, s_end = float(seg["start"]), float(seg["end"])
        if s_end <= clip_start or s_start >= clip_end:
            continue
        seg_words = seg.get("words") or []
        if seg_words:
            for w in seg_words:
                ws, we = float(w["start"]), float(w["end"])
                if we <= clip_start or ws >= clip_end:
                    continue
                txt = _escape_ass(str(w.get("text") or ""))
                if txt:
                    words.append((max(0.0, ws - clip_start), max(0.05, min(clip_end, we) - clip_start), txt))
        else:
            raw_tokens = str(seg.get("text") or "").split()
            if not raw_tokens:
                continue
            ov_s = max(clip_start, s_start)
            ov_e = min(clip_end, s_end)
            span = max(0.1, ov_e - ov_s)
            per = span / len(raw_tokens)
            for idx, tok in enumerate(raw_tokens):
                ws = (ov_s - clip_start) + idx * per
                words.append((ws, ws + per, _escape_ass(tok)))

    for i in range(0, len(words), words_per_line):
        chunk = words[i : i + words_per_line]
        for active_idx, (ws, we, _) in enumerate(chunk):
            if we <= ws:
                continue
            parts: list[str] = []
            for j, (_, _, word_text) in enumerate(chunk):
                display = word_text.upper() if uppercase else word_text
                if j == active_idx and cap.get("highlightColor"):
                    parts.append(f"{{\\c{highlight}}}{display}{{\\c{primary}}}")
                else:
                    parts.append(display)
            events.append(f"Dialogue: 0,{_ass_time(ws)},{_ass_time(we)},Default,,0,0,0,,{' '.join(parts)}")

    return header + ("\n" + "\n".join(events) if events else "") + "\n"

