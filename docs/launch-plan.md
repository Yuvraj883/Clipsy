# Cleepsy launch plan

Goal: turn Cleepsy from a single-user Mac studio into a hosted product.
Free plan: 1 reel. Pro: $20/month, capped at 300 source minutes per month.

Decisions (2026-12-13):

- **Hosting:** managed services. Next.js on Vercel, a worker on Railway or Fly.io (FFmpeg + whisper.cpp), Neon Postgres, Cloudflare R2 for video files.
- **URL policy:** users may paste links only to videos on their own connected YouTube channel. File upload covers everything else.
- **Pro limit:** 300 source minutes per month.
- **Share targets:** launch with YouTube Shorts plus "Download MP4" for Instagram and Facebook. Direct Instagram Reels and Facebook Reels posting switches on after Meta approves the app.
- **AI:** Claude API in production (`AI_PROVIDER=claude`), Ollama in local development (`AI_PROVIDER=ollama`).

## Start these today (they take weeks and block launch)

| # | What | Where | Needs |
|---|------|-------|-------|
| 1 | Buy a domain, point it at Vercel | Any registrar | — |
| 2 | Publish `/pricing`, `/terms`, `/privacy` on that domain | This repo (done in phase 1) | Domain |
| 3 | Google OAuth consent screen → production, request verification of `youtube.upload` and `youtube.readonly` | Google Cloud Console | Domain, privacy policy, a demo video of the flow |
| 4 | Meta app with Instagram Graph API + Facebook Pages; request `instagram_content_publish`, `pages_manage_posts`, `pages_read_engagement`, `business_management` | developers.facebook.com | Business verification, privacy policy, screencast |
| 5 | Stripe account, activate payments, create product "Cleepsy Pro" with a $20/month price | dashboard.stripe.com | Business details, bank account |
| 6 | Anthropic API key with a monthly spend limit | platform.claude.com | Card on file |
| 7 | Lawyer review of the terms and privacy pages | — | Drafts from phase 1 |

## Phases

### Phase 1 — AI switch and public pages (done)
- [x] `AI_PROVIDER` switch: Claude in production, Ollama locally (`src/lib/ai`).
- [x] `/pricing`, `/terms`, `/privacy` pages, reachable without logging in.

### Phase 2 — Accounts and Postgres (done)
- [x] Prisma on Postgres, fresh migration `init_postgres` (local Homebrew Postgres 16; Neon in production).
- [x] `User` with Google sign-in (`/api/auth/google`), stateless signed session carrying the user id. Dev-only email sign-in behind `AUTH_DEV_LOGIN`. Email magic links deferred: Google covers the launch audience.
- [x] `userId` on `SourceVideo`, `Clip`, `Job`, `Upload`; every API route goes through `withUser` and filters by owner (other users' ids return 404).
- [x] `AppSetting` = server config (admins only, via `ADMIN_EMAILS`); `UserSetting` = per-user preferences. YouTube quota stays server-wide (it is per Google project).
- [x] `PlatformConnection { userId, platform, accountId, accountName, tokens }` replaces `OauthToken`; ready for Instagram/Facebook.
- Scheduler runs daily auto-publish per user; one active video job per user instead of per server.

### Phase 3 — Storage and worker (done)
- [x] `BlobStore` with `local` and `r2` drivers (`src/lib/storage/blob.ts`). The DB stores keys (`sources/<user>/<video>.mp4`, `clips/<user>/<clip>.mp4`), not paths. Uploads stream multipart into R2; playback/download use 1-hour signed URLs (`?download=1` on clip media).
- [x] Workers fetch objects into a local cache (swept after 6 h) and push results back.
- [x] `npm run worker` (`src/worker.ts`) with graceful SIGTERM, plus `Dockerfile.worker` (FFmpeg with libass, whisper.cpp pinned to the local commit, yt-dlp). `CLEEPSY_WORKER=external` stops the web app from running jobs.
- [x] Worker heartbeat every minute (tools + disk) feeds the Overview health panel, with an "offline" alert.
- [x] Retention sweep in the cleanup cron: sources 24 h after processing, renders 30 days after rendering (r2 defaults, env-tunable). Privacy page updated to match.
- Not done yet: direct browser-to-R2 uploads (needed on Vercel, whose request body limit is 4.5 MB; the paste-URL flow in phase 5 avoids uploads anyway).

### Phase 4 — Billing (done)
- [x] Stripe Checkout for Pro, Customer Portal for card/invoices/cancel, signed webhook (`/api/billing/webhook`) that re-reads the subscription from Stripe on every event (safe against duplicates and out-of-order delivery). Subscription state lives on `User`.
- [x] `UsageEvent` ledger: Free = 1 reel + 60 source minutes lifetime (the minutes cap stops free transcription/AI abuse; added to pricing and terms); Pro = 300 minutes per Stripe billing period, unlimited reels. Charges are idempotent per video/clip, serialized per user with a Postgres advisory lock, and refunded when a job fails for good.
- [x] Enforced at three points: routes refuse new sources at 0 minutes (402); the worker checks length before downloading; renders reserve the reel first. Free plans auto-render only their remaining reels (best clip first).
- [x] `/billing` page with plan, usage meters, Go Pro and Manage billing. Billing is off (no limits) when `STRIPE_SECRET_KEY` is empty; admins are never limited.

### Phase 5 — Paste-URL flow and sharing
- Create page: paste a YouTube URL → check it belongs to the user's connected channel → process.
- Share sheet per clip: YouTube Shorts (direct), Instagram Reels and Facebook Reels (download now, direct after Meta approval).
- `PlatformPublisher` interface with YouTube, Instagram, Facebook implementations.

### Phase 6 — Launch
- Error tracking (Sentry), uptime checks, structured logs.
- Rate limits on signup and job creation.
- Landing page, onboarding, email receipts.
- Load test with 3–5 long videos at once.

## Costs to expect at launch (rough)

- Vercel Pro $20, Railway/Fly worker $20–40, Neon $0–19, R2 a few dollars: about $45–80/month before revenue.
- Claude API: depends on model. Opus 5.5 is the default for quality; `AI_MODEL=claude-haiku-5-5` costs about 40× less per token. Check real usage in the Anthropic Console after the first users.
