#!/usr/bin/env bash
# Starts or stops the local Homebrew Postgres 16 used in development.
# Usage: bash scripts/db.sh start|stop|status
# macOS Postgres needs a UTF-8 locale in its environment, or it refuses to start.
set -euo pipefail
export LC_ALL="${LC_ALL:-en_US.UTF-8}" LANG="${LANG:-en_US.UTF-8}"
prefix="$(brew --prefix postgresql@16 2>/dev/null || true)"
if [ -z "$prefix" ] || [ ! -x "$prefix/bin/pg_ctl" ]; then
  echo "Postgres 16 is not installed. Run: brew install postgresql@16"
  exit 1
fi
data="$(brew --prefix)/var/postgresql@16"
log="$(brew --prefix)/var/log/postgresql@16.log"
case "${1:-start}" in
  start)
    if "$prefix/bin/pg_isready" -q -h 127.0.0.1 -p 5432; then echo "Postgres is already running on 127.0.0.1:5432."; exit 0; fi
    [ -f "$data/PG_VERSION" ] || "$prefix/bin/initdb" --locale=en_US.UTF-8 -E UTF8 -D "$data"
    mkdir -p "$(dirname "$log")"
    "$prefix/bin/pg_ctl" -D "$data" -l "$log" -o "-c listen_addresses=127.0.0.1" -w start
    ;;
  stop) "$prefix/bin/pg_ctl" -D "$data" -m fast stop ;;
  status) "$prefix/bin/pg_isready" -h 127.0.0.1 -p 5432 ;;
  *) echo "Usage: bash scripts/db.sh start|stop|status"; exit 2 ;;
esac
