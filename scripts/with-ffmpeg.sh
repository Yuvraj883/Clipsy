#!/usr/bin/env bash
# Prefer Homebrew's ffmpeg-full (has libass for burned-in captions) when installed.
if [ -x /opt/homebrew/opt/ffmpeg-full/bin/ffmpeg ]; then
  export PATH="/opt/homebrew/opt/ffmpeg-full/bin:$PATH"
fi
exec "$@"
