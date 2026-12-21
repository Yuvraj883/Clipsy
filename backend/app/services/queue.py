from __future__ import annotations

import json
import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.config import get_config
from app.models import Clip, Job, SourceVideo, Style, Transcript, Upload
from app.schemas import iso, safe_json
from app.services.ai import resolve_ranking_model
from app.services.billing import charge_source_minutes, refund_usage, reserve_reel
from app.services.ffmpeg import detect_scene_changes, extract_audio_wav, probe_video, render_vertical_clip
from app.services.highlights import detect_highlights
from app.services.settings import get_merged_settings, get_server_settings
from app.services.storage import disk_free_bytes, is_drive_key, local_root, put_file, resolve_local_file
from app.services.styles import parse_profile
from app.services.subtitles import generate_ass
from app.services.whisper import transcribe_wav, whisper_provider
from app.services.youtube import download_drive_file, upload_video_to_youtube
from app.services.ytdlp import download_url, probe_url

logger = logging.getLogger("cleepsy.queue")


def enqueue_job(
    db: Session,
    job_type: str,
    user_id: str | None = None,
    payload: dict[str, Any] | None = None,
    source_video_id: str | None = None,
    clip_id: str | None = None,
    max_attempts: int = 3,
) -> Job:
    job = Job(
        userId=user_id,
        type=job_type,
        status="pending",
        payloadJson=json.dumps(payload or {}),
        sourceVideoId=source_video_id,
        clipId=clip_id,
        maxAttempts=max_attempts,
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


def update_heartbeat(db: Session) -> None:
    row = get_server_settings(db)
    row.workerHeartbeatAt = datetime.now(timezone.utc)
    row.workerReportJson = json.dumps({"diskFreeGb": round(disk_free_bytes() / (1024 ** 3), 1), "runtime": "python-fastapi"})
    db.commit()


def worker_health(db: Session) -> dict[str, Any]:
    cfg = get_config()
    row = get_server_settings(db)
    hb = row.workerHeartbeatAt
    online = False
    if hb is not None:
        ref = hb if hb.tzinfo else hb.replace(tzinfo=timezone.utc)
        online = (datetime.now(timezone.utc) - ref).total_seconds() < 180
    mode = "inline" if cfg.cleepsy_worker != "external" else "external"
    state = "online" if online else "offline"
    free_bytes = disk_free_bytes()
    warn_bytes = max(1, int(row.diskWarnThresholdGb)) * (1024 ** 3)
    return {
        "tools": None,
        "worker": {
            "mode": mode,
            "state": state,
            "online": online,
            "lastHeartbeatAt": iso(hb),
            "lastSeenAt": iso(hb),
            "host": "fastapi-local" if mode == "inline" else None,
            "report": safe_json(row.workerReportJson, {}),
        },
        "disk": {
            "freeBytes": free_bytes,
            "warnThresholdGb": row.diskWarnThresholdGb,
            "warnBytes": warn_bytes,
            "warn": free_bytes < warn_bytes,
            "blocked": free_bytes < 2 * (1024 ** 3),
            "path": str(cfg.default_storage_dir),
        },
    }


def requeue_orphaned_jobs(db: Session) -> int:
    rows = db.query(Job).filter(Job.status == "running").all()
    for job in rows:
        job.status = "pending"
        job.lockedAt = None
        job.lockToken = ""
        job.message = "Requeued after worker restart."
    db.commit()
    return len(rows)


def claim_next_job(db: Session) -> Job | None:
    now = datetime.now(timezone.utc)
    job = (
        db.query(Job)
        .filter(Job.status == "pending", Job.nextRunAt <= now)
        .order_by(Job.createdAt.asc())
        .first()
    )
    if not job:
        return None
    token = secrets.token_hex(8)
    job.status = "running"
    job.attempts += 1
    job.lockedAt = now
    job.lockToken = token
    job.error = ""
    db.commit()
    db.refresh(job)
    return job


def _set_progress(db: Session, job: Job, progress: int, message: str) -> None:
    job.progress = max(0, min(100, progress))
    job.message = message
    db.commit()


def _resolve_source_file(db: Session, video: SourceVideo) -> Any:
    if is_drive_key(video.sourceKey):
        file_id = video.sourceKey.removeprefix("gdrive:").strip()
        cache = local_root() / "_cache" / f"drive-{video.id}.mp4"
        if not cache.exists():
            download_drive_file(db, video.userId, file_id, cache)
        return cache
    return resolve_local_file(video.sourceKey)


def _handle_process_video(db: Session, job: Job) -> None:
    video = db.get(SourceVideo, job.sourceVideoId) if job.sourceVideoId else None
    if not video:
        raise ValueError("Source video not found.")
    settings = get_merged_settings(db, video.userId)
    work_dir = local_root() / "tmp" / video.id
    work_dir.mkdir(parents=True, exist_ok=True)

    if video.sourceType == "youtube" and not video.sourceKey:
        _set_progress(db, job, 10, "Reading video info from YouTube...")
        meta = probe_url(video.sourceUrl)
        video.title = meta["title"]
        video.durationSec = meta["durationSec"]
        video.status = "downloading"
        db.commit()
        if video.durationSec > 0:
            charge_source_minutes(db, video.userId, video.id, video.durationSec)
        _set_progress(db, job, 25, "Downloading video (up to 1080p)...")
        local_mp4 = work_dir / "source.mp4"
        download_url(video.sourceUrl, local_mp4, is_live=bool(meta["isLive"]))
        key = put_file(f"sources/{video.userId}/{video.id}.mp4", local_mp4, "video/mp4")
        video.sourceKey = key
        db.commit()

    src_path = _resolve_source_file(db, video)
    if not src_path or not src_path.exists():
        raise FileNotFoundError("Source video file is missing from storage.")

    info = probe_video(src_path)
    video.durationSec = info["durationSec"] or video.durationSec
    video.width = info["width"]
    video.height = info["height"]
    video.status = "processing"
    db.commit()
    if video.durationSec > 0:
        charge_source_minutes(db, video.userId, video.id, video.durationSec)

    _set_progress(db, job, 45, "Extracting 16 kHz audio...")
    wav_path = work_dir / "audio.wav"
    extract_audio_wav(src_path, wav_path)

    tx_label = "Groq Whisper" if whisper_provider() == "groq" else "whisper.cpp"
    _set_progress(db, job, 60, f"Transcribing with {tx_label}...")
    segments, full_text = transcribe_wav(
        wav_path,
        work_dir / "transcript",
        binary_override=str(settings.get("whisperBinaryPath") or ""),
        model_override=str(settings.get("whisperModelPath") or ""),
        threads=int(settings.get("whisperThreads") or 4),
    )
    if wav_path.exists():
        wav_path.unlink(missing_ok=True)

    tx_engine = "groq-whisper" if whisper_provider() == "groq" else "whisper.cpp"
    existing_tx = db.query(Transcript).filter(Transcript.sourceVideoId == video.id).first()
    if existing_tx:
        existing_tx.segmentsJson = json.dumps(segments)
        existing_tx.text = full_text
        existing_tx.engine = tx_engine
    else:
        db.add(Transcript(sourceVideoId=video.id, segmentsJson=json.dumps(segments), text=full_text, engine=tx_engine))
    db.commit()

    _set_progress(db, job, 78, "Ranking highlight moments...")
    style_profile = None
    if video.styleId:
        style = db.get(Style, video.styleId)
        if style:
            style_profile = parse_profile(style.profileJson)

    min_dur = int(style_profile["clip"]["minSec"]) if style_profile else int(settings["minDurationSec"])
    max_dur = int(style_profile["clip"]["maxSec"]) if style_profile else int(settings["maxDurationSec"])
    scene_times = detect_scene_changes(src_path)
    model = resolve_ranking_model(str(settings["ollamaBaseUrl"]), str(settings["ollamaModel"]))
    picks = detect_highlights(
        segments=segments,
        video_duration=video.durationSec,
        clips_per_video=int(settings["clipsPerVideo"]),
        min_dur=min_dur,
        max_dur=max_dur,
        model=model,
        brief=str(style_profile.get("brief", "")) if style_profile else "",
        title_style=str(style_profile.get("titleStyle", "")) if style_profile else "",
        scene_times=scene_times,
    )

    for pick in picks:
        clip = Clip(
            userId=video.userId,
            sourceVideoId=video.id,
            startSec=float(pick["startSec"]),
            endSec=float(pick["endSec"]),
            title=str(pick["title"]),
            description=str(pick["description"]),
            hashtagsJson=json.dumps(pick["hashtags"]),
            confidence=float(pick["confidence"]),
            scoreJson=json.dumps(pick["scores"]),
            reason=str(pick["reason"]),
            engine=str(pick["engine"]),
            status="candidate",
        )
        db.add(clip)
        db.commit()
        db.refresh(clip)
        enqueue_job(db, "render_clip", user_id=video.userId, source_video_id=video.id, clip_id=clip.id)

    video.status = "ready"
    video.error = ""
    db.commit()
    _set_progress(db, job, 100, f"Found {len(picks)} highlight clip(s).")


def _handle_render_clip(db: Session, job: Job) -> None:
    clip = db.get(Clip, job.clipId) if job.clipId else None
    if not clip:
        raise ValueError("Clip not found.")
    video = db.get(SourceVideo, clip.sourceVideoId)
    if not video:
        raise ValueError("Source video not found.")
    reserve_reel(db, clip.userId, clip.id)

    settings = get_merged_settings(db, clip.userId)
    src_path = _resolve_source_file(db, video)
    if not src_path or not src_path.exists():
        raise FileNotFoundError("Source video file is unavailable for rendering.")

    profile = None
    logo_path = None
    overlay_path = None
    if video.styleId:
        style = db.get(Style, video.styleId)
        if style:
            profile = parse_profile(style.profileJson)
            for asset in style.assets:
                resolved = resolve_local_file(asset.key)
                if asset.kind == "logo" and resolved:
                    logo_path = resolved
                elif asset.kind == "overlay" and resolved:
                    overlay_path = resolved

    _set_progress(db, job, 30, "Generating ASS captions...")
    tx = db.query(Transcript).filter(Transcript.sourceVideoId == video.id).first()
    segments = safe_json(tx.segmentsJson if tx else "[]", [])
    work_dir = local_root() / "tmp" / f"render-{clip.id}"
    work_dir.mkdir(parents=True, exist_ok=True)
    ass_path = None
    if settings["subtitlesEnabled"] and (not profile or profile["captions"].get("enabled", True)):
        ass_text = generate_ass(
            segments=segments,
            clip_start=clip.startSec,
            clip_end=clip.endSec,
            captions=profile["captions"] if profile else None,
            hook=profile["hook"] if profile else None,
            hook_title=clip.title,
        )
        ass_path = work_dir / "captions.ass"
        ass_path.write_text(ass_text, encoding="utf-8")

    _set_progress(db, job, 60, "Rendering 1080×1920 vertical clip...")
    out_mp4 = work_dir / f"{clip.id}.mp4"
    render_vertical_clip(
        source=src_path,
        output_mp4=out_mp4,
        start_sec=clip.startSec,
        end_sec=clip.endSec,
        crop_mode=str(profile["layout"] if profile else settings["cropMode"]),
        ass_path=ass_path,
        overlay_path=overlay_path,
        logo_path=logo_path,
        logo_position=str(profile["logo"]["position"]) if profile else "top-right",
        logo_width_pct=int(profile["logo"]["widthPct"]) if profile else 16,
        logo_opacity=float(profile["logo"]["opacity"]) if profile else 0.9,
        crf=int(settings["ffmpegCrf"]),
        preset=str(settings["ffmpegPreset"]),
        encoder=str(settings["videoEncoder"]),
        normalize_audio=bool(profile["edit"]["normalizeAudio"]) if profile else True,
    )
    key = put_file(f"renders/{clip.userId}/{clip.id}.mp4", out_mp4, "video/mp4")
    clip.outputKey = key
    clip.renderedAt = datetime.now(timezone.utc)
    clip.status = "ready"
    clip.error = ""
    db.commit()
    _set_progress(db, job, 100, "Clip rendered.")


def _handle_analyze_style(db: Session, job: Job) -> None:
    payload = safe_json(job.payloadJson, {})
    style_id = str(payload.get("styleId") or "")
    style = db.get(Style, style_id)
    if not style:
        raise ValueError("Style not found.")
    style.status = "analyzing"
    db.commit()

    notes: list[str] = []
    profile = parse_profile(style.profileJson)
    durations: list[float] = []
    for asset in style.assets:
        if asset.kind == "sample":
            path = resolve_local_file(asset.key)
            if path and path.exists():
                info = probe_video(path)
                asset.durationSec = info["durationSec"]
                asset.width = info["width"]
                asset.height = info["height"]
                if info["durationSec"] > 0:
                    durations.append(info["durationSec"])
    if durations:
        avg = sum(durations) / len(durations)
        profile["clip"]["minSec"] = max(10, int(avg * 0.7))
        profile["clip"]["maxSec"] = min(180, max(profile["clip"]["minSec"] + 5, int(avg * 1.25)))
        notes.append(f"Measured {len(durations)} sample(s), average duration {avg:.1f}s.")
    else:
        notes.append("No sample videos found; kept current clip length settings.")

    style.profileJson = json.dumps(profile)
    style.notes = " ".join(notes)
    style.status = "ready"
    style.error = ""
    style.analyzedAt = datetime.now(timezone.utc)
    db.commit()
    _set_progress(db, job, 100, "Style analysis complete.")


def _handle_upload_youtube(db: Session, job: Job) -> None:
    payload = safe_json(job.payloadJson, {})
    upload_id = str(payload.get("uploadId") or "")
    upload = db.get(Upload, upload_id)
    if not upload:
        raise ValueError("Upload record not found.")
    clip = db.get(Clip, upload.clipId)
    if not clip or not clip.outputKey:
        raise ValueError("Rendered clip file is missing.")
    local_mp4 = resolve_local_file(clip.outputKey)
    if not local_mp4 or not local_mp4.exists():
        raise FileNotFoundError("Rendered MP4 not found in storage.")
    _set_progress(db, job, 40, "Uploading to YouTube Shorts...")
    yt_id = upload_video_to_youtube(
        db=db,
        user_id=upload.userId,
        file_path=local_mp4,
        title=upload.title,
        description=f"{upload.description}\n\ncleepsy:{clip.id}".strip(),
        tags=safe_json(upload.tagsJson, []),
        privacy=upload.privacy,
        publish_at_iso=iso(upload.publishAt),
    )
    upload.youtubeVideoId = yt_id
    upload.status = "uploaded"
    upload.quotaUnits = 1600
    upload.error = ""
    clip.status = "published"
    db.commit()
    _set_progress(db, job, 100, f"Uploaded ({yt_id}).")


def run_job(db: Session, job: Job) -> None:
    try:
        if job.type in ("import_video", "process_video"):
            _handle_process_video(db, job)
        elif job.type == "render_clip":
            _handle_render_clip(db, job)
        elif job.type == "analyze_style":
            _handle_analyze_style(db, job)
        elif job.type == "upload_youtube":
            _handle_upload_youtube(db, job)
        else:
            raise ValueError(f"Unknown job type: {job.type}")
        job.status = "completed"
        job.progress = 100
        job.lockedAt = None
        job.lockToken = ""
        db.commit()
    except Exception as exc:
        logger.exception("Job %s (%s) failed", job.id, job.type)
        db.rollback()
        job = db.get(Job, job.id)
        if not job:
            return
        job.error = str(exc)[:1000]
        job.lockedAt = None
        job.lockToken = ""
        if job.attempts >= job.maxAttempts:
            job.status = "failed"
            if job.type in ("import_video", "process_video") and job.sourceVideoId:
                video = db.get(SourceVideo, job.sourceVideoId)
                if video:
                    video.status = "failed"
                    video.error = job.error
                refund_usage(db, source_video_id=job.sourceVideoId)
            if job.type == "render_clip" and job.clipId:
                clip = db.get(Clip, job.clipId)
                if clip:
                    clip.status = "failed"
                    clip.error = job.error
                refund_usage(db, clip_id=job.clipId)
        else:
            delay = min(300, 10 * (2 ** job.attempts))
            job.status = "pending"
            job.nextRunAt = datetime.now(timezone.utc) + timedelta(seconds=delay)
        db.commit()

