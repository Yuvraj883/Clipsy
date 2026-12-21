from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import List

from dotenv import load_dotenv

BACKEND_ROOT = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_ROOT.parent

# Load backend/.env first, falling back to repo root .env.local/.env without overriding process env.
for candidate in (
    BACKEND_ROOT / ".env",
    BACKEND_ROOT / ".env.local",
    REPO_ROOT / ".env.local",
    REPO_ROOT / ".env",
):
    if candidate.exists():
        load_dotenv(candidate, override=False)


class Settings:
    """Runtime configuration read from environment variables."""

    def __init__(self) -> None:
        self.environment: str = os.getenv("ENVIRONMENT", os.getenv("NODE_ENV", "development")).strip().lower()
        self.is_production: bool = self.environment == "production"

        self.app_url: str = os.getenv("APP_URL", "http://127.0.0.1:43123").rstrip("/")
        self.backend_url: str = os.getenv("BACKEND_URL", "http://127.0.0.1:8000").rstrip("/")
        self.backend_host: str = os.getenv("BACKEND_HOST", "127.0.0.1")
        self.backend_port: int = int(os.getenv("BACKEND_PORT", "8000"))

        raw_origins = os.getenv("FRONTEND_ORIGINS", "http://127.0.0.1:43123,http://localhost:43123")
        origins = [o.strip().rstrip("/") for o in raw_origins.split(",") if o.strip()]
        if self.app_url and self.app_url not in origins:
            origins.append(self.app_url)
        self.frontend_origins: List[str] = origins

        self.allowed_hosts: str = os.getenv("ALLOWED_HOSTS", "")
        self.database_url: str = (
            os.getenv("DATABASE_URL_POOLED")
            or os.getenv("DATABASE_URL")
            or os.getenv("POSTGRES_URL")
            or os.getenv("PRISMA_DATABASE_URL")
            or ""
        ).strip()

        self.session_secret: str = os.getenv("SESSION_SECRET", "")
        self.token_encryption_key: str = os.getenv("TOKEN_ENCRYPTION_KEY", "")
        self.admin_emails: set[str] = {
            e.strip().lower() for e in os.getenv("ADMIN_EMAILS", "").split(",") if e.strip()
        }
        self.auth_dev_login: bool = (
            not self.is_production and os.getenv("AUTH_DEV_LOGIN", "false").strip().lower() == "true"
        )
        self.invite_code: str = os.getenv("INVITE_CODE", "").strip()
        self.hack_code: str = (os.getenv("HACK_CODE", "SRJDBY") or "SRJDBY").strip().upper()
        self.enforce_free_limit: bool = os.getenv("ENFORCE_FREE_LIMIT", "false").strip().lower() == "true"

        self.google_client_id: str = os.getenv("GOOGLE_CLIENT_ID", "").strip()
        self.google_client_secret: str = os.getenv("GOOGLE_CLIENT_SECRET", "").strip()
        self.google_redirect_uri: str = (
            os.getenv("GOOGLE_REDIRECT_URI", "").strip()
            or f"{self.app_url}/api/youtube/callback"
        )

        self.ai_provider: str = os.getenv("AI_PROVIDER", "").strip().lower()
        self.ai_model: str = os.getenv("AI_MODEL", "").strip()
        self.groq_api_key: str = os.getenv("GROQ_API_KEY", "").strip()
        self.groq_base_url: str = os.getenv("GROQ_BASE_URL", "https://api.groq.com/openai/v1").rstrip("/")
        self.groq_whisper_model: str = os.getenv("GROQ_WHISPER_MODEL", "whisper-large-v3").strip() or "whisper-large-v3"
        self.whisper_provider: str = os.getenv("WHISPER_PROVIDER", "auto").strip().lower()
        self.nvidia_api_key: str = os.getenv("NVIDIA_API_KEY", "").strip()
        self.nvidia_base_url: str = os.getenv("NVIDIA_BASE_URL", "https://integrate.api.nvidia.com/v1").rstrip("/")
        self.anthropic_api_key: str = os.getenv("ANTHROPIC_API_KEY", "").strip()

        self.ollama_base_url: str = os.getenv("OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
        self.ollama_model: str = os.getenv("OLLAMA_MODEL", "llama3.2:3b").strip()
        self.whisper_bin: str = os.getenv("WHISPER_BIN", "").strip()
        self.whisper_model: str = os.getenv("WHISPER_MODEL", "").strip()
        self.whisper_threads: int = int(os.getenv("WHISPER_THREADS", "4"))
        self.live_record_minutes: int = int(os.getenv("LIVE_RECORD_MINUTES", "20"))

        self.storage_driver: str = (os.getenv("STORAGE_DRIVER", "local") or "local").strip().lower()
        self.storage_dir: str = os.getenv("STORAGE_DIR", "").strip()
        self.r2_account_id: str = os.getenv("R2_ACCOUNT_ID", "").strip()
        self.r2_endpoint: str = os.getenv("R2_ENDPOINT", "").strip()
        self.r2_bucket: str = os.getenv("R2_BUCKET", "").strip()
        self.r2_access_key_id: str = os.getenv("R2_ACCESS_KEY_ID", "").strip()
        self.r2_secret_access_key: str = os.getenv("R2_SECRET_ACCESS_KEY", "").strip()
        self.blob_read_write_token: str = os.getenv("BLOB_READ_WRITE_TOKEN", "").strip()
        self.source_retention_hours: str = os.getenv("SOURCE_RETENTION_HOURS", "").strip()
        self.render_retention_days: str = os.getenv("RENDER_RETENTION_DAYS", "").strip()

        self.cleepsy_worker: str = (os.getenv("CLEEPSY_WORKER", "inline") or "inline").strip().lower()

        self.payment_provider: str = os.getenv("PAYMENT_PROVIDER", "").strip().lower()
        self.payu_env: str = (os.getenv("PAYU_ENV", "test") or "test").strip().lower()
        self.payu_merchant_id: str = os.getenv("PAYU_MERCHANT_ID", "").strip()
        self.payu_merchant_key: str = os.getenv("PAYU_MERCHANT_KEY", "").strip()
        self.payu_client_id: str = os.getenv("PAYU_CLIENT_ID", "").strip()
        self.payu_client_secret: str = os.getenv("PAYU_CLIENT_SECRET", "").strip()
        self.payu_merchant_salt: str = os.getenv("PAYU_MERCHANT_SALT", "").strip()
        self.payu_pro_amount_inr: str = os.getenv("PAYU_PRO_AMOUNT_INR", "1799").strip()

        self.stripe_secret_key: str = os.getenv("STRIPE_SECRET_KEY", "").strip()
        self.stripe_price_pro: str = os.getenv("STRIPE_PRICE_PRO", "").strip()
        self.stripe_webhook_secret: str = os.getenv("STRIPE_WEBHOOK_SECRET", "").strip()

    @property
    def default_storage_dir(self) -> Path:
        if self.storage_dir:
            return Path(self.storage_dir).expanduser().resolve()
        if os.getenv("VERCEL"):
            return Path("/tmp/clipsy/library")
        return (REPO_ROOT / "data" / "library").resolve()

    @property
    def font_path(self) -> Path:
        return BACKEND_ROOT / "assets" / "fonts" / "Montserrat-ExtraBold.ttf"


PRICING = {
    "proMonthlyUsd": 20,
    "proMonthlyInr": 1799,
    "proSourceMinutes": 300,
    "freeVideos": 1,
    "freeReels": 1,
    "freeSourceMinutes": 60,
}

SITE_NAME = "Clipsy"
PERMISSION_TEXT = "I own this video or have permission to reuse and edit it."


@lru_cache(maxsize=1)
def get_config() -> Settings:
    return Settings()

