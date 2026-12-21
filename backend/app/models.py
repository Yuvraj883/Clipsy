from __future__ import annotations

import secrets
import string
from datetime import datetime, timezone

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

_ALPHABET = string.ascii_lowercase + string.digits


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    """Generate a compact alphanumeric ID compatible with the session cookie regex."""
    return "c" + "".join(secrets.choice(_ALPHABET) for _ in range(24))


class AppSetting(Base):
    __tablename__ = "AppSetting"

    id: Mapped[str] = mapped_column(String, primary_key=True, default="default")
    ollamaModel: Mapped[str] = mapped_column(String, default="llama3.2:3b")
    ollamaBaseUrl: Mapped[str] = mapped_column(String, default="http://127.0.0.1:11434")
    whisperModelPath: Mapped[str] = mapped_column(String, default="")
    whisperBinaryPath: Mapped[str] = mapped_column(String, default="")
    whisperThreads: Mapped[int] = mapped_column(Integer, default=4)
    ffmpegCrf: Mapped[int] = mapped_column(Integer, default=23)
    ffmpegPreset: Mapped[str] = mapped_column(String, default="veryfast")
    videoEncoder: Mapped[str] = mapped_column(String, default="auto")
    maxFfmpegConcurrency: Mapped[int] = mapped_column(Integer, default=1)
    storageDir: Mapped[str] = mapped_column(String, default="")
    deleteSourcesAfterSuccess: Mapped[bool] = mapped_column(Boolean, default=False)
    diskWarnThresholdGb: Mapped[int] = mapped_column(Integer, default=10)
    googleClientId: Mapped[str] = mapped_column(String, default="")
    googleClientSecretEnc: Mapped[str] = mapped_column(Text, default="")
    quotaUnitsUsed: Mapped[int] = mapped_column(Integer, default=0)
    quotaDay: Mapped[str] = mapped_column(String, default="")
    quotaLimit: Mapped[int] = mapped_column(Integer, default=10000)
    workerHeartbeatAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    workerReportJson: Mapped[str] = mapped_column(Text, default="")
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class User(Base):
    __tablename__ = "User"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String, default="")
    image: Mapped[str] = mapped_column(String, default="")
    googleSub: Mapped[str | None] = mapped_column(String, unique=True, nullable=True)
    role: Mapped[str] = mapped_column(String, default="user")
    lastLoginAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    stripeCustomerId: Mapped[str | None] = mapped_column(String, unique=True, nullable=True)
    stripeSubscriptionId: Mapped[str | None] = mapped_column(String, unique=True, nullable=True)
    subscriptionStatus: Mapped[str] = mapped_column(String, default="")
    currentPeriodStart: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    currentPeriodEnd: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cancelAtPeriodEnd: Mapped[bool] = mapped_column(Boolean, default=False)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    settings: Mapped[UserSetting | None] = relationship(back_populates="user", uselist=False, cascade="all, delete-orphan")
    connections: Mapped[list[PlatformConnection]] = relationship(back_populates="user", cascade="all, delete-orphan")
    videos: Mapped[list[SourceVideo]] = relationship(back_populates="user", cascade="all, delete-orphan")
    clips: Mapped[list[Clip]] = relationship(back_populates="user", cascade="all, delete-orphan")
    jobs: Mapped[list[Job]] = relationship(back_populates="user", cascade="all, delete-orphan")
    uploads: Mapped[list[Upload]] = relationship(back_populates="user", cascade="all, delete-orphan")
    styles: Mapped[list[Style]] = relationship(back_populates="user", cascade="all, delete-orphan")
    usage: Mapped[list[UsageEvent]] = relationship(back_populates="user", cascade="all, delete-orphan")


class UserSetting(Base):
    __tablename__ = "UserSetting"

    userId: Mapped[str] = mapped_column(String, ForeignKey("User.id", ondelete="CASCADE"), primary_key=True)
    clipsPerVideo: Mapped[int] = mapped_column(Integer, default=5)
    minDurationSec: Mapped[int] = mapped_column(Integer, default=20)
    maxDurationSec: Mapped[int] = mapped_column(Integer, default=45)
    cropMode: Mapped[str] = mapped_column(String, default="blur")
    subtitlesEnabled: Mapped[bool] = mapped_column(Boolean, default=True)
    autoMetadata: Mapped[bool] = mapped_column(Boolean, default=True)
    publishFrequency: Mapped[str] = mapped_column(String, default="manual")
    scheduleTime: Mapped[str] = mapped_column(String, default="18:00")
    defaultPrivacy: Mapped[str] = mapped_column(String, default="private")
    manualReview: Mapped[bool] = mapped_column(Boolean, default=True)
    allowUnattendedPublic: Mapped[bool] = mapped_column(Boolean, default=False)
    unattendedPublicConfirmedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    hasConfirmedFirstPublic: Mapped[bool] = mapped_column(Boolean, default=False)
    youtubeCategoryId: Mapped[str] = mapped_column(String, default="20")
    lastAutoPublishDay: Mapped[str] = mapped_column(String, default="")
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="settings")


class PlatformConnection(Base):
    __tablename__ = "PlatformConnection"
    __table_args__ = (UniqueConstraint("userId", "platform", name="PlatformConnection_userId_platform_key"),)

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    userId: Mapped[str] = mapped_column(String, ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    platform: Mapped[str] = mapped_column(String, nullable=False)
    accountId: Mapped[str] = mapped_column(String, default="")
    accountName: Mapped[str] = mapped_column(String, default="")
    accessTokenEnc: Mapped[str] = mapped_column(Text, nullable=False)
    refreshTokenEnc: Mapped[str] = mapped_column(Text, default="")
    expiryEpochMs: Mapped[str] = mapped_column(String, default="0")
    scope: Mapped[str] = mapped_column(Text, default="")
    tokenType: Mapped[str] = mapped_column(String, default="Bearer")
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="connections")


class Style(Base):
    __tablename__ = "Style"
    __table_args__ = (Index("Style_userId_createdAt_idx", "userId", "createdAt"),)

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    userId: Mapped[str] = mapped_column(String, ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    name: Mapped[str] = mapped_column(String, nullable=False)
    isDefault: Mapped[bool] = mapped_column(Boolean, default=False)
    status: Mapped[str] = mapped_column(String, default="draft")
    error: Mapped[str] = mapped_column(Text, default="")
    profileJson: Mapped[str] = mapped_column(Text, default="{}")
    notes: Mapped[str] = mapped_column(Text, default="")
    analyzedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="styles")
    assets: Mapped[list[StyleAsset]] = relationship(back_populates="style", cascade="all, delete-orphan")
    videos: Mapped[list[SourceVideo]] = relationship(back_populates="style")


class StyleAsset(Base):
    __tablename__ = "StyleAsset"
    __table_args__ = (Index("StyleAsset_styleId_kind_idx", "styleId", "kind"),)

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    styleId: Mapped[str] = mapped_column(String, ForeignKey("Style.id", ondelete="CASCADE"), nullable=False)
    userId: Mapped[str] = mapped_column(String, nullable=False)
    kind: Mapped[str] = mapped_column(String, nullable=False)
    key: Mapped[str] = mapped_column(String, nullable=False)
    filename: Mapped[str] = mapped_column(String, nullable=False)
    contentType: Mapped[str] = mapped_column(String, default="")
    sizeBytes: Mapped[int] = mapped_column(Integer, default=0)
    durationSec: Mapped[float] = mapped_column(Float, default=0.0)
    width: Mapped[int] = mapped_column(Integer, default=0)
    height: Mapped[int] = mapped_column(Integer, default=0)
    fontFamily: Mapped[str] = mapped_column(String, default="")
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    style: Mapped[Style] = relationship(back_populates="assets")


class SourceVideo(Base):
    __tablename__ = "SourceVideo"
    __table_args__ = (Index("SourceVideo_userId_createdAt_idx", "userId", "createdAt"),)

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    userId: Mapped[str] = mapped_column(String, ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    title: Mapped[str] = mapped_column(String, default="Untitled")
    sourceType: Mapped[str] = mapped_column(String, nullable=False)
    sourceUrl: Mapped[str] = mapped_column(Text, default="")
    sourceKey: Mapped[str] = mapped_column(Text, default="")
    sourceDeletedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    styleId: Mapped[str | None] = mapped_column(String, ForeignKey("Style.id", ondelete="SET NULL"), nullable=True)
    durationSec: Mapped[float] = mapped_column(Float, default=0.0)
    width: Mapped[int] = mapped_column(Integer, default=0)
    height: Mapped[int] = mapped_column(Integer, default=0)
    permissionConfirmed: Mapped[bool] = mapped_column(Boolean, nullable=False)
    permissionText: Mapped[str] = mapped_column(Text, nullable=False)
    permissionConfirmedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    status: Mapped[str] = mapped_column(String, default="imported")
    error: Mapped[str] = mapped_column(Text, default="")
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="videos")
    style: Mapped[Style | None] = relationship(back_populates="videos")
    clips: Mapped[list[Clip]] = relationship(back_populates="sourceVideo", cascade="all, delete-orphan")
    jobs: Mapped[list[Job]] = relationship(back_populates="sourceVideo", cascade="all, delete-orphan")
    transcript: Mapped[Transcript | None] = relationship(back_populates="sourceVideo", uselist=False, cascade="all, delete-orphan")


class Transcript(Base):
    __tablename__ = "Transcript"

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    sourceVideoId: Mapped[str] = mapped_column(String, ForeignKey("SourceVideo.id", ondelete="CASCADE"), unique=True, nullable=False)
    segmentsJson: Mapped[str] = mapped_column(Text, nullable=False)
    text: Mapped[str] = mapped_column(Text, default="")
    engine: Mapped[str] = mapped_column(String, default="whisper.cpp")
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    sourceVideo: Mapped[SourceVideo] = relationship(back_populates="transcript")


class Clip(Base):
    __tablename__ = "Clip"
    __table_args__ = (
        Index("Clip_sourceVideoId_idx", "sourceVideoId"),
        Index("Clip_userId_status_idx", "userId", "status"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    userId: Mapped[str] = mapped_column(String, ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    sourceVideoId: Mapped[str] = mapped_column(String, ForeignKey("SourceVideo.id", ondelete="CASCADE"), nullable=False)
    startSec: Mapped[float] = mapped_column(Float, nullable=False)
    endSec: Mapped[float] = mapped_column(Float, nullable=False)
    title: Mapped[str] = mapped_column(String, nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    hashtagsJson: Mapped[str] = mapped_column(Text, default="[]")
    confidence: Mapped[float] = mapped_column(Float, default=0.0)
    scoreJson: Mapped[str] = mapped_column(Text, default="{}")
    reason: Mapped[str] = mapped_column(Text, default="")
    engine: Mapped[str] = mapped_column(String, default="ollama")
    outputKey: Mapped[str] = mapped_column(Text, default="")
    renderedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String, default="candidate")
    error: Mapped[str] = mapped_column(Text, default="")
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="clips")
    sourceVideo: Mapped[SourceVideo] = relationship(back_populates="clips")
    uploads: Mapped[list[Upload]] = relationship(back_populates="clip", cascade="all, delete-orphan")
    jobs: Mapped[list[Job]] = relationship(back_populates="clip")


class Job(Base):
    __tablename__ = "Job"
    __table_args__ = (
        Index("Job_status_nextRunAt_idx", "status", "nextRunAt"),
        Index("Job_sourceVideoId_idx", "sourceVideoId"),
        Index("Job_userId_status_idx", "userId", "status"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    userId: Mapped[str | None] = mapped_column(String, ForeignKey("User.id", ondelete="CASCADE"), nullable=True)
    type: Mapped[str] = mapped_column(String, nullable=False)
    status: Mapped[str] = mapped_column(String, default="pending")
    payloadJson: Mapped[str] = mapped_column(Text, default="{}")
    resultJson: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    progress: Mapped[int] = mapped_column(Integer, default=0)
    message: Mapped[str] = mapped_column(Text, default="")
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    maxAttempts: Mapped[int] = mapped_column(Integer, default=3)
    nextRunAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    lockedAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    lockToken: Mapped[str] = mapped_column(String, default="")
    sourceVideoId: Mapped[str | None] = mapped_column(String, ForeignKey("SourceVideo.id", ondelete="CASCADE"), nullable=True)
    clipId: Mapped[str | None] = mapped_column(String, ForeignKey("Clip.id", ondelete="SET NULL"), nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user: Mapped[User | None] = relationship(back_populates="jobs")
    sourceVideo: Mapped[SourceVideo | None] = relationship(back_populates="jobs")
    clip: Mapped[Clip | None] = relationship(back_populates="jobs")


class Upload(Base):
    __tablename__ = "Upload"
    __table_args__ = (
        Index("Upload_clipId_idx", "clipId"),
        Index("Upload_status_scheduledAt_idx", "status", "scheduledAt"),
        Index("Upload_userId_status_idx", "userId", "status"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    userId: Mapped[str] = mapped_column(String, ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    clipId: Mapped[str] = mapped_column(String, ForeignKey("Clip.id", ondelete="CASCADE"), nullable=False)
    platform: Mapped[str] = mapped_column(String, default="youtube")
    idempotencyKey: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    youtubeVideoId: Mapped[str] = mapped_column(String, default="")
    privacy: Mapped[str] = mapped_column(String, nullable=False)
    title: Mapped[str] = mapped_column(String, nullable=False)
    description: Mapped[str] = mapped_column(Text, default="")
    tagsJson: Mapped[str] = mapped_column(Text, default="[]")
    scheduledAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    publishAt: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    status: Mapped[str] = mapped_column(String, default="pending")
    error: Mapped[str] = mapped_column(Text, default="")
    quotaUnits: Mapped[int] = mapped_column(Integer, default=0)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updatedAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    user: Mapped[User] = relationship(back_populates="uploads")
    clip: Mapped[Clip] = relationship(back_populates="uploads")


class UsageEvent(Base):
    __tablename__ = "UsageEvent"
    __table_args__ = (
        UniqueConstraint("kind", "sourceVideoId", name="UsageEvent_kind_sourceVideoId_key"),
        UniqueConstraint("kind", "clipId", name="UsageEvent_kind_clipId_key"),
        Index("UsageEvent_userId_kind_createdAt_idx", "userId", "kind", "createdAt"),
    )

    id: Mapped[str] = mapped_column(String, primary_key=True, default=new_id)
    userId: Mapped[str] = mapped_column(String, ForeignKey("User.id", ondelete="CASCADE"), nullable=False)
    kind: Mapped[str] = mapped_column(String, nullable=False)
    amount: Mapped[float] = mapped_column(Float, nullable=False)
    plan: Mapped[str] = mapped_column(String, nullable=False)
    sourceVideoId: Mapped[str | None] = mapped_column(String, nullable=True)
    clipId: Mapped[str | None] = mapped_column(String, nullable=True)
    createdAt: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    user: Mapped[User] = relationship(back_populates="usage")

