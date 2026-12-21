# Troubleshooting

## `scripts/doctor` says whisper.cpp is missing

`scripts/setup-mac.sh` clones whisper.cpp into `vendor/whisper.cpp`, configures it with `-DGGML_METAL=ON`, and builds `whisper-cli`. If the binary is somewhere else, set **Whisper binary** and **Whisper model file** in Settings. The model file is `ggml-large-v3-turbo-q5_0.bin` (multilingual), not the name `large-v3-turbo` by itself. Avoid the English-only `.en` models for Hindi or Hinglish videos: they write invented English sentences over the speech.

Metal applies on Apple Silicon. A Linux machine builds the CPU backend instead. The rest of the pipeline is the same.

## Download failed, or yt-dlp is missing

Cleepsy does not use browser cookies, and it does not try to bypass a private, age-restricted, or protected video. Install yt-dlp with Homebrew (`brew install yt-dlp`). If the video is yours but the download still fails, export the file yourself and use **Local file** on the Create page. The permission checkbox is required either way, and the confirmation text is stored with the video.

## Ollama is not running

Start it with `ollama serve`, then `ollama pull llama3.2:3b`. Settings lists whatever `ollama list` would show, via `http://127.0.0.1:11434`. The URL must stay on localhost.

If Ollama is down or returns junk, Cleepsy still ranks moments from speech density and labels those clips `heuristic`. That ranking is not a language-model judgment, and it is not a view prediction.

## whisper.cpp found no speech

The audio track may be music-only, or the model is too small for noisy livestream audio. Try `ggml-small.en.bin` if you have the disk space. Transcription always goes through a 16 kHz mono WAV written by FFmpeg. The WAV is deleted after whisper.cpp finishes. Node does not load the video into memory.

## The rendered file is not 1080x1920

The source has to decode in FFmpeg. HDR or unusual pixel formats are converted to yuv420p. **Blur** keeps the whole gameplay frame on a blurred background and is the default for horizontal video. **Center** fills the frame by cropping. **Smart** uses FFmpeg `cropdetect` when the picture is letterboxed, and otherwise uses the same center window. There is no face tracker.

On a Mac, set the encoder to `h264_videotoolbox` or leave it on `auto`. `auto` picks VideoToolbox on macOS and libx264 elsewhere. VideoToolbox quality is a bitrate mapped from the CRF number, because VideoToolbox does not take CRF.

## Captions are early or late

Caption times come from whisper.cpp token offsets when the JSON includes them, otherwise words are spread evenly across the segment. Boundaries snap to transcript segments so a sentence is not cut in half. If a segment itself is wrong, edit the clip start and end and regenerate.

## YouTube connect fails

- Redirect URI must be exactly `http://127.0.0.1:43123/api/youtube/callback`.
- The Google account must be a test user while the consent screen is in Testing.
- `TOKEN_ENCRYPTION_KEY` must be set and at least 16 characters. If you change it, old tokens cannot be decrypted. Disconnect and connect again.
- Cleepsy binds to `127.0.0.1` only. Opening it through a LAN hostname is rejected.

## Upload stays private, or Google says the quota is gone

An unverified OAuth app may be forced to private. That is expected until you audit the app, which this personal project does not require.

`videos.insert` costs 1,600 units. The Publishing page shows the local counter. Google's counter is the real one; the local counter is there so you stop before burning the last units on a retry. A retry of the same rendered file will not insert a second video if the first insert returned an id, or if a search finds the `cleepsy:<clip id>` marker in the description.

## Not enough disk

The overview warns when free space on the storage directory drops under the threshold (10 GB by default) and refuses new work under 2 GB. Move **Storage directory** to an external drive. **Clean temp files** deletes the temp folder. **Delete published renders** removes local MP4s that already uploaded. Source files stay unless you enable deletion after a successful render.

## A job was running when the Mac slept

On the next `npm run dev`, the worker looks for jobs left in `running`. If the lock is older than the limit for that job type, it queues the job again with backoff until the attempt limit. Upload retries search YouTube before creating another video.

## One video at a time

Import and processing jobs do not overlap. That is deliberate on a 16 GB MacBook Air. Wait for the active job, or let it fail, before starting another.

## Port 43123 is busy

`APP_PORT` in the env file is documentation for the OAuth redirect. The dev script is `next dev -H 127.0.0.1 -p 43123`. Change both the script and `GOOGLE_REDIRECT_URI` together if you move the port, and add the new redirect in Google Cloud.
