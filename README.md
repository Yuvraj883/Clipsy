# Cleepsy

Cleepsy is a local studio for turning long gameplay, commentary, reactions, and livestreams into YouTube Shorts. It is meant to run on Suraj's MacBook Air (Apple Silicon, 16 GB) with no paid APIs and no hosting. Transcription is whisper.cpp, ranking is a local Ollama model, cuts are FFmpeg, and the database is Postgres.

The app listens on `127.0.0.1` only. YouTube tokens are encrypted with a key that stays in `.env.local`. Downloads require a checkbox that you own the video or have permission to reuse it. Cleepsy does not try to bypass DRM or access controls.

Scores explain why a moment was kept. They are not a prediction of views.

## What you need

- macOS on Apple Silicon
- [Homebrew](https://brew.sh)
- About 20 GB free if you also pull a small Ollama model and keep a couple of VODs. The setup script stops below 8 GB and warns below 20 GB.

## From clone to the first clip

```bash
git clone <your-repo-url> cleepsy
cd cleepsy
bash scripts/setup-mac.sh
bash scripts/doctor
npm run dev
```

Open [http://127.0.0.1:43123](http://127.0.0.1:43123).

`scripts/setup-mac.sh` is safe to run again. It explains each install, uses Homebrew only, and does not call sudo. It will:

1. Install `node`, `ffmpeg`, `yt-dlp`, `ollama`, and `cmake`.
2. Clone and build whisper.cpp with Metal (`-DGGML_METAL=ON`).
3. Download the multilingual `ggml-large-v3-turbo-q5_0.bin` model (English, Hindi, Hinglish and more) and the Silero VAD model.
4. Pull `llama3.2:3b` when the local Ollama server is up.
5. Create `.env.local` with a random `TOKEN_ENCRYPTION_KEY` if you do not already have one.
6. Install npm packages and apply the Prisma migrations.

Then:

1. On **Create**, either paste a YouTube URL you have rights to and check the permission box, or choose a local file and check the same box.
2. Wait for the job. One video is processed at a time. Audio is extracted to a 16 kHz mono WAV and deleted after transcription.
3. Open **Library**, edit the title or the in and out points, regenerate if you changed the cut, and approve the clips you want.
4. For YouTube, follow [docs/google-oauth.md](docs/google-oauth.md), then connect on **Publishing**. The default privacy is private, and the first public upload asks you to confirm.

If a YouTube download fails, the job tells you to upload the file. That is the path for private or protected videos.

## Day to day

```bash
npm run dev          # http://127.0.0.1:43123, worker included
npm test             # unit tests plus a real FFmpeg render
npm run db:deploy    # apply migrations
bash scripts/doctor
```

`npm run build && npm start` serves the production build on the same host and port. The queue starts with the server.

## Pages

- **Overview** — source videos, clips, reviews waiting, scheduled uploads, published uploads, disk warning, active jobs.
- **Create** — URL or file, a style to edit like, required permission checkbox, live job progress.
- **Styles** — teach Cleepsy your editing look (see below).
- **Library** — preview, score breakdown, editable times and metadata, regenerate, approve, delete.
- **Publishing** — connect or disconnect, quota units, upload now, schedule, history.
- **Settings** — Ollama model from the local daemon, Whisper paths and threads, encoder, CRF, crop, storage directory, cleanup, OAuth client, automation.

## How a clip is chosen

1. FFmpeg writes 16 kHz mono audio without loading the video into Node.
2. whisper.cpp writes timestamped JSON, including word offsets when the model file provides them.
3. Long transcripts are sent to Ollama in overlapping windows. The model must return JSON.
4. Optional loudness (`astats`) and scene-change passes score the candidates. Each component is shown in the library.
5. In and out points snap to transcript segments, inside your min and max duration (20–45 seconds by default, 3–10 clips).
6. FFmpeg renders 1080×1920 H.264/AAC. Blurred-background fit is the default for horizontal gameplay. Captions are burned in as short bold ASS cues. FFmpeg concurrency defaults to 1.

If Ollama is down, the same screen shows a speech-density fallback and labels the clip `heuristic`.

## Styles

A style is your editing look, learned from Shorts you've already made. Each one holds:

- **Sample Shorts** (up to 3, 3 minutes each) and **reference images** (up to 6: caption screenshots, thumbnails).
- **Brand files**: a logo (placed in a corner, with size and opacity), a 1080×1920 transparent PNG frame drawn over the whole clip, and a TTF/OTF caption font.
- **The look**: caption font, size, colours, outline or solid box, position, words at once, ALL CAPS, the spoken word in a highlight colour, and a hook title shown at the top for the first seconds.
- **Cutting**: framing (fill, blurred background, follow the action), clip length, what moments to look for, and how titles read.

**Analyze** runs as a worker job. It always measures each sample with FFmpeg: length (which sets the clip range), cuts per minute and orientation. When `ANTHROPIC_API_KEY` is set (or `AI_PROVIDER=claude`), it also sends a few frames per sample, the reference images and a little of the speech to Claude, which fills in the caption look, framing, moment brief and title style. Without a key, only length and pace are learned and you set the rest by hand. The editor's 9:16 preview updates as you change things.

Pick a style on Create, or mark one as your default. The video's style then sets the clip length, the ranking focus and title guidance, the crop mode, and how the clip is rendered (captions, hook, frame, logo, font). Videos without a style use Settings as before. Style files are stored under `styles/<user>/` with the rest of the library and removed with the style.

## Jobs

Jobs live in Postgres. The worker inside `npm run dev` claims one at a time, retries with exponential backoff, and on startup requeues anything left `running` after a sleep or a crash. Upload retries search your channel for a `cleepsy:<clip id>` marker before calling `videos.insert` again, and the database has a unique key per rendered file so the same file cannot be inserted twice.

Automation defaults: manual review on, privacy private. Unattended public publishing stays off until Settings makes you confirm it. The first public upload still needs a confirmation dialog.

## Layout

```
src/app                  pages and API routes
src/components           dashboard
src/lib/highlights       scoring, snapping, JSON parsing
src/lib/ffmpeg           command builder and render
src/lib/subtitles        ASS captions
src/lib/whisper          whisper.cpp
src/lib/ollama           local model client
src/lib/queue            Postgres job queue
src/lib/youtube          OAuth, quota, upload policy
src/lib/pipeline         import, transcribe, render, upload
prisma                   schema and migrations
scripts/setup-mac.sh     Homebrew setup
scripts/doctor           dependency check
docs                     OAuth and troubleshooting
tests                    vitest
```

More detail: [docs/google-oauth.md](docs/google-oauth.md), [docs/setup-other-systems.md](docs/setup-other-systems.md), and [docs/troubleshooting.md](docs/troubleshooting.md).

## Accounts and sign-in

Every page except `/login`, `/pricing`, `/terms` and `/privacy` needs a signed-in user, on localhost too. Each user sees only their own videos, clips, jobs, uploads and YouTube channel.

- **Sign-in:** "Continue with Google" (`openid email profile`). Use the same Google OAuth client as YouTube and add `$APP_URL/api/auth/google/callback` as an authorized redirect URI.
- **Local shortcut:** `AUTH_DEV_LOGIN="true"` adds an email-only sign-in for development. It never works when `NODE_ENV=production`.
- **Admins:** emails in `ADMIN_EMAILS` get the admin role at each sign-in. Only admins change server settings (models, encoding, storage, Google OAuth client). Everyone else changes their own clip and publishing preferences.
- **Sessions:** an HMAC-signed, HttpOnly, SameSite=Lax cookie (Secure over https) carrying the user id, valid for 30 days. Rotating `SESSION_SECRET` signs everyone out. A deleted user's cookie stops working at once.
- **Hosts:** the host of `APP_URL` plus anything in `ALLOWED_HOSTS` is allowed; other hosts get 403, and API calls must come from the same origin as the page.

## Storage and the worker

Locally nothing changes: files live in `STORAGE_DIR` and the worker runs inside `npm run dev`.

For hosting, split the two:

- **Storage:** set `STORAGE_DRIVER="r2"` and the `R2_*` values (create the bucket and an API token with Object Read & Write in the Cloudflare dashboard). Keep the bucket private; Cleepsy hands out signed links that expire after an hour.
- **Worker:** set `CLEEPSY_WORKER="external"` on the web app, and run the worker separately, either `npm run worker` or the Docker image:

```bash
docker build -f Dockerfile.worker -t cleepsy-worker .
```

```bash
docker run --env-file .env.worker cleepsy-worker
```

The worker needs the same `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, `R2_*`, AI and Google values as the web app. It checks in every minute; the Overview shows when it's offline. On SIGTERM it finishes the current job (up to 25 s) and anything cut off is requeued on the next start.

- **Retention:** with R2, sources are deleted 24 hours after processing and renders 30 days after rendering (`SOURCE_RETENTION_HOURS`, `RENDER_RETENTION_DAYS`). Clip titles, transcripts and upload history stay.

## Billing

Billing is off until `STRIPE_SECRET_KEY` is set; then Free is 1 reel and 60 source minutes, and Pro ($20/month) is 300 source minutes per billing period. Admins are never limited.

Stripe setup (test mode first):

1. Create a product "Pro" with a recurring $20/month price; put its `price_...` id in `STRIPE_PRICE_PRO`.
2. Add a webhook endpoint at `$APP_URL/api/billing/webhook` for `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`; put its signing secret in `STRIPE_WEBHOOK_SECRET`.
3. Turn on the Customer Portal (cancel at period end, update payment method).

Locally, the Stripe CLI forwards events: `stripe listen --forward-to 127.0.0.1:43123/api/billing/webhook`.

## Remote access via Cloudflare Tunnel

Cleepsy listens only on `127.0.0.1`. To open it from your phone or another computer for free, run a Cloudflare quick tunnel (no Cloudflare account needed).

One-time setup:

```bash
brew install cloudflared
# in .env.local
ALLOWED_HOSTS="*.trycloudflare.com"
AUTH_DEV_LOGIN="false"
```

Then add the tunnel's `https://<random>.trycloudflare.com/api/auth/google/callback` to your Google OAuth client, restart `npm run dev`, and run:

```bash
npm run tunnel
```

`npm run tunnel` refuses to start without `SESSION_SECRET`, or while dev sign-in is on.

Things to know:

- The quick-tunnel URL changes every time the tunnel starts. For a fixed address, create a named tunnel on a free Cloudflare account and add its hostname to `ALLOWED_HOSTS`.
- Anyone with the URL and the password controls the app, including your connected YouTube channel. Use a long passphrase and stop the tunnel when you don't need it.
- Quick tunnels are meant for testing, have no uptime guarantee, and stop when the Mac sleeps or the window closes.
- Google OAuth: keep `GOOGLE_REDIRECT_URI` on `http://127.0.0.1:43123/api/youtube/callback` and connect YouTube from the Mac itself. Connecting through the tunnel would need the tunnel URL added as an authorized redirect URI in Google Cloud and in `GOOGLE_REDIRECT_URI`, and it changes on every restart, so connecting locally is simpler. Uploads still work from the tunnel once connected.
- `npm run dev` over a tunnel works but is slow; `npm run build && npm run start` is faster for remote use.

## Tests

`npm test` covers highlight JSON and scoring, boundary snapping, the FFmpeg command builder, ASS generation, queue retry and recovery, duplicate-upload prevention, scheduling, and an end-to-end render of a generated test video through real FFmpeg. YouTube itself is mocked. whisper.cpp and Ollama are used when they are installed; otherwise the pipeline test feeds a transcript and a fake model through the same interfaces.
