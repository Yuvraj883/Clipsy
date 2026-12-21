# Clipsy

**Clipsy** turns long podcasts, interviews, gameplay, commentary, and creator videos into captioned 1080×1920 vertical Shorts/Reels—built with a **Next.js** frontend (`frontend/`) and a **Python FastAPI** backend (`backend/`) backed by **Neon Postgres**, **Groq** (Whisper + Qwen LLM, with Hindi/Hinglish support), and **FFmpeg**.

- **Live demo:** [https://clipsy-n18n.vercel.app](https://clipsy-n18n.vercel.app) *(landing page at [`/welcome`](https://clipsy-n18n.vercel.app/welcome))*
- **Legal pages:** [`/privacy`](https://clipsy-n18n.vercel.app/privacy) · [`/terms`](https://clipsy-n18n.vercel.app/terms) · [`/cookies`](https://clipsy-n18n.vercel.app/cookies)
- **Repository:** [https://github.com/Yuvraj883/Clipsy](https://github.com/Yuvraj883/Clipsy)

> Scores explain why a moment was selected. They are not a prediction of views. Clipsy never tries to bypass DRM, access controls, or platform bot protections.

---

## Key Features

- **Guest-explorable studio** — All studio views (`/`, `/create`, `/styles`, `/library`, `/publishing`, `/settings`, `/billing`) are browsable without signing in (zero private user data returned). Critical actions (uploads, AI/Whisper calls, style edits, OAuth, billing, settings writes) return `401` and redirect to `/login?next=<path>`.
- **Production-ready ingestion (Direct Upload + Google Drive)** — Browser-direct file uploads are the primary workflow. When Google Drive is connected (non-sensitive `drive.file` scope), large source videos upload straight from the browser to the user's Google Drive via the official Drive resumable upload API and are fetched by the worker via the Drive API—avoiding serverless body limits and datacenter IP restrictions. YouTube URL import (`python -m yt_dlp`) remains available for **local / self-hosted workers**.
- **Multilingual AI pipeline (English, Hindi & Hinglish)** — Powered by **Groq** (`whisper-large-v3` cloud transcription with a Hindi-over-Urdu script guard and `qwen/qwen3.8-27b` highlight ranking). Optional support for NVIDIA NIM, Anthropic Claude, or local Ollama + `whisper.cpp`.
- **Custom Styles & 9:16 Preview** — Built-in presets (`Podcast Pop`, `Punch Caps`, `Clean Editorial`, `Creator Highlights`) plus editable captions, hook bars, overlays, logos, layout modes, and live 9:16 preview.
- **Publishing & Safety** — Official YouTube Data API integration (`youtube.upload`, `youtube.readonly`) with private-by-default uploads, first-public confirmation, scheduling, quota tracking, and `cleepsy:<clip_id>` idempotency markers.
- **Billing** — Free tier (`1` video, `1` reel, `60` source minutes) and Pro tier (**₹1,799 / \$20 per month** via **PayU**, `300` source minutes/period). Stripe fields are also supported if configured.
- **Emerald & Teal UI** — Light & dark themes (`#059669 → #14b8a6 → #22d3ee`) with custom logo and icon assets.

---

## Architecture

```text
Clipsy/
├── frontend/                  Next.js 16 (App Router, Turbopack, Tailwind v4)
│   ├── public/                Logo and static assets
│   └── src/
│       ├── app/               Pages (/welcome, /login, /create, /library, /styles, /publishing, /billing, /settings, /privacy, /terms, /cookies, /dmca, /data-deletion)
│       ├── components/        Dashboard UI, guest preview shell, ImportForm, live style preview
│       └── lib/               API client, upload flow (Drive / Blob / proxy), presets, site metadata
├── backend/                   Python FastAPI + SQLAlchemy + psycopg v3
│   ├── app/
│   │   ├── config.py          Env configuration & Vercel /tmp storage fallback
│   │   ├── db.py              Postgres (Neon) / SQLite engine setup
│   │   ├── models.py          12 SQLAlchemy ORM tables
│   │   ├── routers/           auth, billing, clips, jobs, media, overview, settings, storage, styles, usage, videos, worker, youtube
│   │   ├── security/          HMAC sessions, AES encryption, host allowlist, Google OAuth
│   │   └── services/          Groq AI & Whisper, FFmpeg, highlights, subtitles, Google Drive & YouTube, queue, PayU, storage, doctor
│   ├── tests/                 pytest suite (sessions, hosts, highlights, ASS, PayU, Groq)
│   ├── Dockerfile             Container image with ffmpeg + Python for self-hosted/worker deploys
│   └── run_worker.py          Standalone background worker entrypoint
├── neon.ts                    Neon config
└── docs/                      OAuth and troubleshooting notes
```

The Next.js frontend proxies `/api/*` requests to FastAPI (`BACKEND_URL`), keeping session cookies (`HttpOnly`, `SameSite=Lax`, `Secure` on HTTPS) and OAuth callbacks on the frontend origin (`APP_URL`).

---

## Local Development

### Prerequisites

- **Node.js 20+** and **npm**
- **Python 3.11+**
- **FFmpeg** (with `ffprobe`) for real audio extraction and 1080×1920 rendering:
  ```bash
  brew install ffmpeg
  ```
- **Database:** [Neon Postgres](https://neon.tech) (`DATABASE_URL`), or omit `DATABASE_URL` locally to fall back to SQLite.

### 1. Backend (`backend/`)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Create `backend/.env` with your local values (never commit `.env` files):

```env
ENVIRONMENT="development"
APP_URL="http://127.0.0.1:43123"
BACKEND_URL="http://127.0.0.1:8001"
FRONTEND_ORIGINS="http://127.0.0.1:43123,http://localhost:43123"
DATABASE_URL="postgresql://..."
SESSION_SECRET="<random-16+-char-secret>"
TOKEN_ENCRYPTION_KEY="<random-16+-char-key>"
GOOGLE_CLIENT_ID="..."
GOOGLE_CLIENT_SECRET="..."
GOOGLE_REDIRECT_URI="http://127.0.0.1:43123/api/youtube/callback"
AI_PROVIDER="groq"
AI_MODEL="qwen/qwen3.8-27b"
WHISPER_PROVIDER="groq"
GROQ_WHISPER_MODEL="whisper-large-v3"
GROQ_API_KEY="gsk_..."
```

Start FastAPI:

```bash
uvicorn app.main:app --host 127.0.0.1 --port 8001 --reload
```

### 2. Frontend (`frontend/`)

```bash
cd frontend
npm install
```

Create `frontend/.env.local`:

```env
APP_URL="http://127.0.0.1:43123"
BACKEND_URL="http://127.0.0.1:8001"
NEXT_PUBLIC_API_URL=""
```

Start Next.js:

```bash
npx next dev -H 127.0.0.1 -p 43123
```

Open [http://127.0.0.1:43123](http://127.0.0.1:43123).

---

## Ingestion & Worker Strategy

| Method | Best for | Notes |
| :--- | :--- | :--- |
| **Direct Upload + Google Drive** | **Production / cloud (recommended)** | Browser uploads directly to Google Drive (`drive.file` scope). Zero datacenter IP blocks and bypasses Vercel body/disk limits. |
| **Streaming Proxy Upload** | Local / container backends | Streams straight to `/api/videos/upload` (`STORAGE_DIR` or Cloudflare R2). |
| **YouTube URL Import** | **Local / self-hosted workers only** | Uses `sys.executable -m yt_dlp` when available. Cloud datacenter IPs are commonly restricted by YouTube, so direct upload/Drive is recommended for hosted apps. |

### Running the worker on a container or locally

Set `CLEEPSY_WORKER="external"` on the Vercel backend project so the API serves requests cleanly without showing local `/tmp` disk warnings, and run the worker wherever `ffmpeg` is installed:

```bash
docker build -t clipsy-backend ./backend
docker run --env-file backend/.env clipsy-backend python run_worker.py
```

Or run locally with the same Neon `DATABASE_URL` and encryption keys:

```bash
backend/.venv/bin/python backend/run_worker.py
```

---

## Deployment (Vercel + Neon)

Clipsy deploys as two Vercel projects connected to the same GitHub repository:

1. **Backend (`clipsy`):** Root directory `backend`, `ENVIRONMENT=production`, `CLEEPSY_WORKER=external`, `ALLOWED_HOSTS=*.vercel.app`, `DATABASE_URL` (Neon pooled URL), `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `GROQ_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APP_URL=https://clipsy-n18n.vercel.app`, `GOOGLE_REDIRECT_URI=https://clipsy-n18n.vercel.app/api/youtube/callback`.
   - On Vercel, default writable temp storage automatically falls back to `/tmp/clipsy/library`.
2. **Frontend (`clipsy-n18n`):** Root directory `frontend`, `BACKEND_URL=https://clipsy-psi.vercel.app`, `APP_URL=https://clipsy-n18n.vercel.app`, `NEXT_PUBLIC_API_URL=""`, `ALLOWED_HOSTS=*.vercel.app`, and matching `SESSION_SECRET`.

### Google OAuth Setup

Add both frontend callback URLs to your Google Cloud OAuth 2.0 Client ID (**Authorized redirect URIs**):

```text
https://clipsy-n18n.vercel.app/api/auth/google/callback
https://clipsy-n18n.vercel.app/api/youtube/callback
```

And under **Google Auth platform → Branding**:
- **Home page:** `https://clipsy-n18n.vercel.app/welcome`
- **Privacy policy:** `https://clipsy-n18n.vercel.app/privacy`
- **Terms of service:** `https://clipsy-n18n.vercel.app/terms`
- **Authorized domain:** `vercel.app`
- **Support email:** `devyuvraj883@gmail.com`

---

## Checks & Tests

```bash
# Backend unit tests
backend/.venv/bin/pytest backend/tests/test_core.py -v

# Frontend typecheck, lint & production build
frontend/node_modules/.bin/tsc -p frontend/tsconfig.json --noEmit
npm --prefix frontend run lint
npm --prefix frontend run build
```

---

## More Documentation

- [docs/google-oauth.md](docs/google-oauth.md)
- [docs/setup-other-systems.md](docs/setup-other-systems.md)
- [docs/troubleshooting.md](docs/troubleshooting.md)
- [backend/README.md](backend/README.md)
