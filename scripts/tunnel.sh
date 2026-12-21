#!/usr/bin/env bash
# Opens a free Cloudflare quick tunnel (no account) to Cleepsy on this Mac.
# Refuses to start unless a password is set and the running app enforces it.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
port="${APP_PORT:-43123}"
local_url="http://127.0.0.1:${port}"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed. Run: brew install cloudflared"
  exit 1
fi

env_value() {
  [ -f .env.local ] || return 0
  grep -E "^[[:space:]]*$1=" .env.local | tail -n 1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'
}

if [ -z "$(env_value SESSION_SECRET)" ]; then
  echo "SESSION_SECRET is not set in .env.local. Generate one with: openssl rand -base64 32"
  exit 1
fi

if [ "$(env_value AUTH_DEV_LOGIN)" = "true" ]; then
  echo "AUTH_DEV_LOGIN=true lets anyone sign in with just an email. Turn it off before opening a tunnel."
  exit 1
fi

if ! env_value ALLOWED_HOSTS | grep -q "trycloudflare.com"; then
  echo "ALLOWED_HOSTS in .env.local must include *.trycloudflare.com, then restart npm run dev."
  exit 1
fi

if ! curl -fsS -o /dev/null --max-time 5 "${local_url}/api/auth/session"; then
  echo "Cleepsy is not answering on ${local_url}. Start it first with: npm run dev"
  exit 1
fi

# Safety check: a tunnel-style request without a session must be refused.
code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
  -H "Host: check.trycloudflare.com" -H "X-Forwarded-For: 203.0.113.1" "${local_url}/api/overview" || true)"
if [ "$code" != "401" ]; then
  echo "The running app did not require a login (got HTTP ${code}, expected 401)."
  echo "Restart Cleepsy so it picks up the password from .env.local, then run this again."
  exit 1
fi

echo "Starting a Cloudflare quick tunnel to ${local_url} (Ctrl+C to stop)..."
echo "The public URL changes every time you start the tunnel."
cloudflared tunnel --no-autoupdate --url "${local_url}" 2>&1 | while IFS= read -r line; do
  printf '%s\n' "$line"
  if [[ "$line" =~ (https://[a-z0-9-]+\.trycloudflare\.com) ]]; then
    printf '\n==============================================================\n'
    printf '  Cleepsy is reachable at: %s\n' "${BASH_REMATCH[1]}"
    printf '  Sign in with the password you set. Keep this window open.\n'
    printf '==============================================================\n\n'
  fi
done
