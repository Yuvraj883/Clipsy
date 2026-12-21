# Cleepsy Backend (Python FastAPI)

FastAPI backend and Postgres background worker for Cleepsy, sharing the exact table/column schema from `../prisma/schema.prisma`.

## Setup

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Edit `backend/.env` with your PostgreSQL `DATABASE_URL`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, and optional AI/OAuth/storage/billing credentials.

## Run

```bash
# API server (includes inline background worker when CLEEPSY_WORKER=inline)
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Separate external worker (set CLEEPSY_WORKER=external in .env)
python run_worker.py
```

Health check: `GET http://127.0.0.1:8000/health`  
Interactive OpenAPI docs: `http://127.0.0.1:8000/docs`

## Structure

- `app/main.py` — FastAPI app, CORS, host allowlist middleware, exception formatting, lifespan worker.
- `app/models.py` — SQLAlchemy 2.0 ORM mapping 1-to-1 to `prisma/schema.prisma`.
- `app/security/` — AES-256-GCM token encryption, HMAC v2 session cookies, host allowlist, Google OAuth, rate limiting, auth dependencies.
- `app/services/` — AI providers (Ollama / NVIDIA NIM / Claude), 7-signal highlight ranking, ASS subtitle generator, FFmpeg render/probe, whisper.cpp, yt-dlp, storage (local / R2), styles, billing (Stripe + PayU India), YouTube OAuth/upload, Postgres job queue & worker.
- `app/routers/` — All `/api/*` endpoints consumed by `../frontend`.

