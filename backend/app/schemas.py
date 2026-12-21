from __future__ import annotations

import json
from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from app.models import Clip, Job, SourceVideo, Upload, User


def iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return value.isoformat().replace("+00:00", "Z")


def safe_json(raw: str | None, fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except Exception:
        return fallback


def serialize_user(user: User) -> dict[str, Any]:
    return {
        "id": user.id,
        "email": user.email,
        "name": user.name,
        "image": user.image,
        "role": user.role,
    }


def serialize_job(job: Job) -> dict[str, Any]:
    return {
        "id": job.id,
        "userId": job.userId,
        "type": job.type,
        "status": job.status,
        "payloadJson": job.payloadJson,
        "resultJson": job.resultJson,
        "error": job.error,
        "progress": job.progress,
        "message": job.message,
        "attempts": job.attempts,
        "maxAttempts": job.maxAttempts,
        "nextRunAt": iso(job.nextRunAt),
        "lockedAt": iso(job.lockedAt),
        "sourceVideoId": job.sourceVideoId,
        "clipId": job.clipId,
        "createdAt": iso(job.createdAt),
        "updatedAt": iso(job.updatedAt),
    }


def serialize_upload(upload: Upload) -> dict[str, Any]:
    return {
        "id": upload.id,
        "userId": upload.userId,
        "clipId": upload.clipId,
        "platform": upload.platform,
        "idempotencyKey": upload.idempotencyKey,
        "youtubeVideoId": upload.youtubeVideoId,
        "privacy": upload.privacy,
        "title": upload.title,
        "description": upload.description,
        "tagsJson": upload.tagsJson,
        "scheduledAt": iso(upload.scheduledAt),
        "publishAt": iso(upload.publishAt),
        "status": upload.status,
        "error": upload.error,
        "quotaUnits": upload.quotaUnits,
        "createdAt": iso(upload.createdAt),
        "updatedAt": iso(upload.updatedAt),
    }


def serialize_clip(clip: Clip, include_relations: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": clip.id,
        "userId": clip.userId,
        "sourceVideoId": clip.sourceVideoId,
        "startSec": clip.startSec,
        "endSec": clip.endSec,
        "title": clip.title,
        "description": clip.description,
        "hashtagsJson": clip.hashtagsJson,
        "hashtags": safe_json(clip.hashtagsJson, []),
        "confidence": clip.confidence,
        "scoreJson": clip.scoreJson,
        "scores": safe_json(clip.scoreJson, {}),
        "reason": clip.reason,
        "engine": clip.engine,
        "outputKey": clip.outputKey,
        "renderedAt": iso(clip.renderedAt),
        "status": clip.status,
        "error": clip.error,
        "createdAt": iso(clip.createdAt),
        "updatedAt": iso(clip.updatedAt),
    }
    if include_relations:
        data["sourceTitle"] = clip.sourceVideo.title if clip.sourceVideo else ""
        data["uploads"] = [serialize_upload(u) for u in sorted(clip.uploads, key=lambda x: x.createdAt, reverse=True)[:1]]
        active_jobs = [j for j in clip.jobs if j.status in ("pending", "running")]
        active_jobs.sort(key=lambda x: x.createdAt, reverse=True)
        data["jobs"] = [
            {"id": j.id, "type": j.type, "status": j.status, "progress": j.progress, "message": j.message}
            for j in active_jobs[:2]
        ]
    return data


def serialize_video(video: SourceVideo, include_details: bool = False) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": video.id,
        "userId": video.userId,
        "title": video.title,
        "sourceType": video.sourceType,
        "sourceUrl": video.sourceUrl,
        "sourceKey": video.sourceKey,
        "sourceDeletedAt": iso(video.sourceDeletedAt),
        "styleId": video.styleId,
        "durationSec": video.durationSec,
        "width": video.width,
        "height": video.height,
        "permissionConfirmed": video.permissionConfirmed,
        "permissionText": video.permissionText,
        "permissionConfirmedAt": iso(video.permissionConfirmedAt),
        "status": video.status,
        "error": video.error,
        "createdAt": iso(video.createdAt),
        "updatedAt": iso(video.updatedAt),
    }
    if include_details:
        data["clips"] = [serialize_clip(c) for c in sorted(video.clips, key=lambda x: x.createdAt, reverse=True)]
        data["jobs"] = [serialize_job(j) for j in sorted(video.jobs, key=lambda x: x.createdAt, reverse=True)]
        data["transcript"] = (
            {
                "id": video.transcript.id,
                "text": video.transcript.text,
                "engine": video.transcript.engine,
                "segments": safe_json(video.transcript.segmentsJson, []),
            }
            if video.transcript
            else None
        )
    return data


class DevLoginRequest(BaseModel):
    email: str


class InviteRequest(BaseModel):
    code: str


class HackCodeRequest(BaseModel):
    code: str


class VideoImportRequest(BaseModel):
    url: str
    title: str = ""
    styleId: str | None = None
    permissionConfirmed: bool = False


class UploadInitRequest(BaseModel):
    filename: str
    contentType: str = "video/mp4"
    sizeBytes: int = 0
    styleId: str | None = None
    permissionConfirmed: bool = False


class UploadCompleteRequest(BaseModel):
    videoId: str
    key: str


class UploadAbortRequest(BaseModel):
    videoId: str


class ClipPatchRequest(BaseModel):
    title: str | None = None
    description: str | None = None
    hashtags: list[str] | None = None
    startSec: float | None = None
    endSec: float | None = None


class ManualPublishRequest(BaseModel):
    youtubeUrl: str = ""
    privacy: str = "public"
    title: str | None = None
    description: str | None = None


class StyleCreateRequest(BaseModel):
    name: str
    presetId: str | None = None
    isDefault: bool = False
    profile: dict[str, Any] | None = None


class StylePatchRequest(BaseModel):
    name: str | None = None
    isDefault: bool | None = None
    profile: dict[str, Any] | None = None


class YoutubeUploadRequest(BaseModel):
    clipId: str
    privacy: str = "private"
    title: str | None = None
    description: str | None = None
    hashtags: list[str] | None = None
    scheduledAt: str | None = None
    confirmFirstPublic: bool = False
    confirmPublic: bool = False


class CleanupRequest(BaseModel):
    publishedRenders: bool = False
    maxTempAgeHours: float = Field(default=6.0, ge=0.0)
