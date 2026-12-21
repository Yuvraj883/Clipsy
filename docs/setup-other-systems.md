# Setting Up Cleepsy on Other Systems (Vercel + External Worker)

Cleepsy is deployed to **Vercel** for the web dashboard and API routes (`CLEEPSY_WORKER="external"`). Because Vercel Serverless Functions cannot run long-lived video jobs or bundle `ffmpeg`, `yt-dlp`, and `whisper.cpp`, a **worker** process must run on another system (macOS, Linux, Windows via WSL2, or a Docker container host such as Railway, Fly.io, or Render) connected to the **same Postgres database and object storage**.

---

## Architecture Overview

| Component | Where it runs | What it needs |
|---|---|---|
| **Web app & API** | Vercel (`Next.js`) | Postgres (`DATABASE_URL`), Google OAuth, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`, `INVITE_CODE`, `CLEEPSY_WORKER="external"`, `STORAGE_DIR="/tmp/cleepsy-storage"`, R2 credentials (`STORAGE_DRIVER="r2"`) |
| **Database** | Hosted Postgres (Prisma Postgres or Neon) | Migrations applied (`npx prisma migrate deploy`) |
| **Media storage** | Cloudflare R2 (or any S3-compatible bucket) | `STORAGE_DRIVER="r2"` + `R2_*` credentials shared by Vercel and the worker |
| **Background worker** | macOS, Linux, Windows (WSL2), or Docker (`Dockerfile.worker`) | Same `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, `R2_*`, Google OAuth creds, AI provider (`ANTHROPIC_API_KEY` or local Ollama), plus `ffmpeg`, `ffprobe`, `yt-dlp`, `whisper.cpp` |

> [!IMPORTANT]
> If Vercel and the worker run on different machines, **Cloudflare R2 (`STORAGE_DRIVER="r2"`) is required** for uploaded files and rendered clips to be playable/downloadable from the web app. With `STORAGE_DRIVER="local"`, the worker saves files only on its own local disk.

---

## 1. Required Accounts, Credentials & Tools

### Shared Cloud Services (Required for Hosted Deployments)
1. **Postgres (`DATABASE_URL`)** — Prisma Postgres or Neon connection string.
2. **Cloudflare R2 (S3-compatible object storage)** — Private bucket + API token with **Object Read & Write**:
   - `STORAGE_DRIVER="r2"`
   - `R2_ACCOUNT_ID` (or `R2_ENDPOINT`)
   - `R2_BUCKET`
   - `R2_ACCESS_KEY_ID`
   - `R2_SECRET_ACCESS_KEY`
3. **Google Cloud OAuth 2.0 Client** — Web application client with Authorized redirect URIs:
   - `https://<your-vercel-domain>/api/auth/google/callback`
   - `https://<your-vercel-domain>/api/youtube/callback`
4. **AI Highlight Ranking & Style Vision Analysis**:
   - **Cloud (free tier, recommended for headless/Docker workers):** `AI_PROVIDER="nvidia"` + `NVIDIA_API_KEY` (defaults to `moonshotai/kimi-k3.1-pro` via `https://integrate.api.nvidia.com/v1` — no local Ollama needed)
   - **Cloud (Anthropic):** `AI_PROVIDER="claude"` + `ANTHROPIC_API_KEY`
   - **Local (on a laptop/desktop):** `AI_PROVIDER="ollama"` + `OLLAMA_BASE_URL="http://127.0.0.1:11434"` + `OLLAMA_MODEL="llama3.2:3b"`
5. **Secrets** (must match across Vercel and every worker):
   - `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`)
   - `SESSION_SECRET` (`openssl rand -base64 32`)
   - `INVITE_CODE` (optional; when set, `/login` requires this code before unlocking Google sign-in)
   - `ADMIN_EMAILS` (comma-separated admin emails)

### System Tools Required on Any Worker Machine
- **Node.js 22+** (Node 20+ minimum)
- **FFmpeg + FFprobe** compiled with **`libass`** (required for burning ASS captions; on macOS Homebrew use `ffmpeg-full`, on Debian/Ubuntu `apt install ffmpeg`)
- **`yt-dlp`** (latest binary recommended for YouTube imports)
- **`deno`** (used by `yt-dlp` for YouTube JS extraction when needed)
- **`cmake` + C/C++ build tools** (to build `whisper.cpp`)
- **`whisper.cpp`** (`whisper-cli`) + models:
  - `ggml-large-v3-turbo-q5_0.bin` (~547 MB, multilingual: English, Hindi, Hinglish)
  - `ggml-silero-v5.1.2.bin` (~864 KB, Silero VAD)
- **Disk space:** At least **8 GB free** (20+ GB recommended if processing long VODs)

---

## 2. Setting Up a Worker on Another macOS Machine (Apple Silicon / Intel)

1. **Install system dependencies with Homebrew:**
   ```bash
   brew install node ffmpeg-full yt-dlp deno cmake
   ```
2. **Clone and install Node dependencies:**
   ```bash
   git clone https://github.com/dubeysuraj864/cleepsy.git
   cd cleepsy
   npm ci
   ```
3. **Build `whisper.cpp` (with Metal on Apple Silicon) and download models:**
   ```bash
   mkdir -p vendor
   git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git vendor/whisper.cpp
   cmake -S vendor/whisper.cpp -B vendor/whisper.cpp/build -DGGML_METAL=ON
   cmake --build vendor/whisper.cpp/build -j"$(sysctl -n hw.ncpu)"
   (cd vendor/whisper.cpp && bash ./models/download-ggml-model.sh large-v3-turbo-q5_0 && bash ./models/download-vad-model.sh silero-v5.1.2)
   ```
4. **Configure `.env.local`** (copy from `.env.example` and fill the **exact same** `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, `R2_*`, `GOOGLE_*`, and AI variables as Vercel, with `CLEEPSY_WORKER="external"` and `STORAGE_DIR=""`):
   ```bash
   cp .env.example .env.local
   ```
5. **Run the worker** (note: `tsx` does not load `.env.local` automatically, so load it explicitly):
   ```bash
   set -a && source .env.local && set +a
   npm run worker
   ```
6. **Verify:** Run `bash scripts/doctor` and confirm the Overview page on Vercel no longer says *"No worker has checked in yet"*.

---

## 3. Setting Up on Linux (Ubuntu / Debian)

1. **Install Node.js 22, FFmpeg, build tools, and `yt-dlp`:**
   ```bash
   sudo apt-get update
   sudo apt-get install -y ffmpeg build-essential cmake git curl ca-certificates python3
   curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
   sudo apt-get install -y nodejs
   sudo curl -fsSL -o /usr/local/bin/yt-dlp https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp
   sudo chmod a+rx /usr/local/bin/yt-dlp
   ```
2. **Clone, install packages, and build `whisper.cpp` (CPU / CUDA):**
   ```bash
   git clone https://github.com/dubeysuraj864/cleepsy.git
   cd cleepsy
   npm ci
   mkdir -p vendor
   git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git vendor/whisper.cpp
   cmake -S vendor/whisper.cpp -B vendor/whisper.cpp/build -DCMAKE_BUILD_TYPE=Release
   cmake --build vendor/whisper.cpp/build -j"$(nproc)" --target whisper-cli
   (cd vendor/whisper.cpp && bash ./models/download-ggml-model.sh large-v3-turbo-q5_0 && bash ./models/download-vad-model.sh silero-v5.1.2)
   ```
3. **Create `.env.local`** with your Vercel `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, `STORAGE_DRIVER="r2"`, `R2_*`, `AI_PROVIDER="claude"`, `ANTHROPIC_API_KEY`, and Google OAuth credentials, then run:
   ```bash
   set -a && source .env.local && set +a
   npm run worker
   ```

---

## 4. Setting Up on Windows

Use **either** Docker Desktop (`Dockerfile.worker`, Section 5) **or** WSL2 (Ubuntu):
1. Open PowerShell as Administrator and install WSL2:
   ```powershell
   wsl --install -d Ubuntu
   ```
2. Inside the Ubuntu WSL2 terminal, follow the **Linux (Ubuntu / Debian)** steps in Section 3 above.

---

## 5. Running 24/7 via Docker (`Dockerfile.worker`) — Railway, Fly.io, Render, or VPS

The repository includes [`Dockerfile.worker`](../Dockerfile.worker), which bundles Node 22, Debian FFmpeg (`libass`), `yt-dlp`, `whisper-cli` (pinned commit), and `ggml-large-v3-turbo-q5_0.bin`.

### Local / VPS Docker
```bash
docker build -f Dockerfile.worker -t cleepsy-worker .
docker run -d --restart unless-stopped --name cleepsy-worker --env-file .env.worker cleepsy-worker
```

### Managed Container Hosts (Railway / Render / Fly.io)
- **Dockerfile path:** `Dockerfile.worker`
- **Recommended resources:** At least **2 vCPU / 4 GB RAM** (for `whisper-cli` `large-v3-turbo-q5_0` + FFmpeg 1080×1920 encoding) and **10+ GB ephemeral disk**
- **Required environment variables on the worker service:**
  ```env
  NODE_ENV=production
  CLEEPSY_WORKER=external
  STORAGE_DIR=/data
  DATABASE_URL=postgresql://...
  TOKEN_ENCRYPTION_KEY=...
  STORAGE_DRIVER=r2
  R2_ACCOUNT_ID=...
  R2_BUCKET=...
  R2_ACCESS_KEY_ID=...
  R2_SECRET_ACCESS_KEY=...
  AI_PROVIDER=nvidia
  AI_MODEL=moonshotai/kimi-k3.1-pro
  NVIDIA_API_KEY=...
  GOOGLE_CLIENT_ID=...
  GOOGLE_CLIENT_SECRET=...
  ```

---

## 6. Deploying or Moving the Web App to a New Vercel Project

If you deploy the web frontend on another Vercel team/account:
1. Import the repo with the **Next.js** preset.
2. Add **Prisma Postgres** (or Neon) and connect it to `Production` and `Preview`.
3. Set Vercel's **Build Command** to:
   ```bash
   npx prisma generate && npx prisma migrate deploy && next build
   ```
4. Configure these Vercel environment variables:
   - `APP_URL="https://<your-domain>"`
   - `ALLOWED_HOSTS="*.vercel.app"` (plus any custom domain)
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI="https://<your-domain>/api/youtube/callback"`
   - `TOKEN_ENCRYPTION_KEY`, `SESSION_SECRET`
   - `INVITE_CODE="<your-invite-code>"` (optional)
   - `ADMIN_EMAILS="you@example.com"`
   - `CLEEPSY_WORKER="external"`
   - `STORAGE_DIR="/tmp/cleepsy-storage"`
   - `STORAGE_DRIVER="r2"` + `R2_*` (or `"local"` temporarily before R2 is set up)
   - `AI_PROVIDER="nvidia"` + `NVIDIA_API_KEY` (`AI_MODEL="moonshotai/kimi-k3.1-pro"`) or `AI_PROVIDER="claude"` + `ANTHROPIC_API_KEY`
5. Add both callback URLs in Google Cloud Console under your OAuth 2.0 Client's **Authorized redirect URIs**.

---

## 7. Quick Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| **"No worker has checked in yet"** on Overview | No worker connected to `DATABASE_URL` | Start `npm run worker` (with `.env.local` sourced) or deploy `Dockerfile.worker` |
| **"Free disk space is below 2 GB"** on Vercel | Vercel `/tmp` is ~500 MB; fixed on `/api/videos/import` when `CLEEPSY_WORKER="external"` | Redeploy latest `main`; for browser file uploads, configure `STORAGE_DRIVER="r2"` |
| **"Google sign-in isn't set up"** when clicking Google | `DATABASE_URL` missing or migrations not applied | Connect Postgres and run `npx prisma migrate deploy` |
| **`Error 400: redirect_uri_mismatch`** | Callback URL missing in Google Cloud Console | Add `https://<domain>/api/auth/google/callback` and `/api/youtube/callback` and wait ~5 min |
| **Clips render on worker but won't play on Vercel** | `STORAGE_DRIVER="local"` on Vercel/worker | Set `STORAGE_DRIVER="r2"` and matching `R2_*` credentials on both Vercel and worker |
