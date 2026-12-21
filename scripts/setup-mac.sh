#!/usr/bin/env bash
# Idempotent setup for Cleepsy (local development) on an Apple Silicon Mac.
# It uses Homebrew only. It does not call sudo and it does not change system Python.

set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

say() { printf "\n== %s\n" "$1"; }

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This script is for macOS. On this machine, install node, ffmpeg, and yt-dlp with your package manager,"
  echo "then build whisper.cpp without Metal. The app itself still runs anywhere Node 20+ and FFmpeg exist."
  exit 1
fi

arch="$(uname -m)"
if [ "$arch" != "arm64" ]; then
  echo "This Mac is ${arch}. The script targets Apple Silicon. Homebrew packages still work, but Metal is not assumed."
fi

say "Checking free disk space"
avail_kb="$(df -Pk "$HOME" | awk 'NR==2 {print $4}')"
avail_gb="$((avail_kb / 1024 / 1024))"
echo "About ${avail_gb} GB free under ${HOME}."
if [ "$avail_gb" -lt 8 ]; then
  echo "Stop: under 8 GB free. Whisper, Postgres, and one gameplay file will not fit safely."
  exit 1
fi
if [ "$avail_gb" -lt 20 ]; then
  echo "Warning: under 20 GB free. A 256 GB Mac fills up fast once VODs land. Set an external storage directory in Settings."
fi

if ! command -v brew >/dev/null 2>&1; then
  echo "Homebrew is not installed. Install it from https://brew.sh and run this script again."
  echo "Cleepsy will not install Homebrew for you, because that installer asks for your password."
  exit 1
fi

say "Homebrew packages"
echo "node runs the app. postgresql@16 stores accounts and jobs. ffmpeg-full cuts, encodes and burns captions."
echo "yt-dlp and deno download videos you own. cmake builds whisper.cpp. espeak-ng is used by the test suite."
echo "The Stripe CLI forwards billing webhooks to this Mac."
brew install node postgresql@16 ffmpeg-full yt-dlp deno cmake espeak-ng stripe/stripe-cli/stripe

say "Postgres"
bash "$root/scripts/db.sh" start
for db in cleepsy cleepsy_test; do
  if ! psql -h 127.0.0.1 -d postgres -tAc "select 1 from pg_database where datname='$db'" | grep -q 1; then
    createdb -h 127.0.0.1 "$db"
    echo "Created database $db."
  else
    echo "Database $db already exists."
  fi
done

say "whisper.cpp with Metal"
whisper_dir="$root/vendor/whisper.cpp"
mkdir -p "$root/vendor"
if [ ! -d "$whisper_dir/.git" ]; then
  git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git "$whisper_dir"
else
  git -C "$whisper_dir" pull --ff-only || true
fi
cmake -S "$whisper_dir" -B "$whisper_dir/build" -DGGML_METAL=ON
cmake --build "$whisper_dir/build" -j"$(sysctl -n hw.ncpu)"
if [ ! -x "$whisper_dir/build/bin/whisper-cli" ] && [ ! -x "$whisper_dir/build/bin/main" ]; then
  echo "The whisper.cpp build finished without whisper-cli or main. Check the cmake log above."
  exit 1
fi
echo "Metal is enabled for this build. Confirm later with: scripts/doctor"

say "Whisper large-v3-turbo model (multilingual: English, Hindi, Hinglish and more)"
# English-only (.en) models invent English sentences over Hindi speech, so the
# multilingual model is the default.
model="$whisper_dir/models/ggml-large-v3-turbo-q5_0.bin"
if [ ! -f "$model" ]; then
  (cd "$whisper_dir" && bash ./models/download-ggml-model.sh large-v3-turbo-q5_0)
else
  echo "Model already present: $model"
fi

say "Silero voice activity model (skips silence and music)"
vad="$whisper_dir/models/ggml-silero-v5.1.2.bin"
if [ ! -f "$vad" ]; then
  (cd "$whisper_dir" && bash ./models/download-vad-model.sh silero-v5.1.2)
else
  echo "VAD model already present: $vad"
fi

say "AI ranking"
echo "Cleepsy ranks moments with Claude when AI_PROVIDER=claude and ANTHROPIC_API_KEY are set in .env.local."
echo "Without a key it falls back to a built-in heuristic. Ollama is optional: brew install ollama && ollama pull llama3.2:3b"

say "App dependencies and database"
if [ ! -f "$root/.env.local" ]; then
  cp "$root/.env.example" "$root/.env.local"
  echo "Created .env.local from .env.example."
fi
# Fill in secrets and the database URL only where they are still empty or placeholders.
# Values are generated here and never printed.
CLEEPSY_TOKEN_KEY="$(openssl rand -base64 32)" CLEEPSY_SESSION="$(openssl rand -base64 48)" CLEEPSY_USER="$(id -un)" python3 - <<'PY'
import os, re
from pathlib import Path
path = Path(".env.local")
text = path.read_text()
def fill(name, value, placeholder=lambda v: v in ("", "replace-with-at-least-16-characters") or "YOUR_MAC_USER" in v):
    global text
    pattern = re.compile(rf'^{name}=(.*)$', re.M)
    match = pattern.search(text)
    current = match.group(1).strip().strip('"').strip("'") if match else ""
    if match and not placeholder(current):
        return False
    line = f'{name}="{value}"'
    text = pattern.sub(lambda _: line, text, count=1) if match else text.rstrip() + "\n" + line + "\n"
    return True
user = os.environ["CLEEPSY_USER"]
changed = [
    name for name, value in [
        ("TOKEN_ENCRYPTION_KEY", os.environ["CLEEPSY_TOKEN_KEY"]),
        ("SESSION_SECRET", os.environ["CLEEPSY_SESSION"]),
        ("DATABASE_URL", f"postgresql://{user}@127.0.0.1:5432/cleepsy?schema=public"),
    ] if fill(name, value)
]
path.write_text(text)
print("Set in .env.local: " + (", ".join(changed) if changed else "nothing (already configured)"))
PY
npm install
# The Prisma CLI only reads .env, but Cleepsy keeps settings in .env.local.
# Export DATABASE_URL from .env.local so migrate finds the database.
if [ -z "${DATABASE_URL:-}" ]; then
  DATABASE_URL="$(grep -E '^[[:space:]]*DATABASE_URL=' "$root/.env.local" | tail -n 1 | cut -d= -f2- | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
fi
export DATABASE_URL
npx prisma migrate deploy
mkdir -p "$root/data/library"

say "Done"
echo "Next:"
echo "  bash scripts/doctor"
echo "  npm run dev"
echo "Open http://127.0.0.1:43123"
echo "Sign in needs a Google OAuth client (GOOGLE_CLIENT_ID/SECRET) or AUTH_DEV_LOGIN=true for local testing."
echo "After a reboot, start Postgres again with: npm run db:start"
echo "See docs/google-oauth.md."
