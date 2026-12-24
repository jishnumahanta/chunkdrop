#!/usr/bin/env bash
# Re-run the automated browser test (run on macOS so far; written for Linux too). Needs Python 3, Node 22+ and any
# Chrome or Chromium that plays H.264; it runs headless with a throwaway profile.
#   CHROME=/path/to/chrome bash run_tests.sh [video] [chunk-mb]
# Without a video it makes a sample with ffmpeg (FFMPEG=/path/to/ffmpeg to choose which).
set -euo pipefail
: "${CHROME:?set CHROME to a Chrome or Chromium binary}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SKILL="$(dirname "$HERE")/skills/chunkdrop"
VIDEO="${1:-}"
if [[ -n "$VIDEO" ]]; then VIDEO="$(cd "$(dirname "$VIDEO")" && pwd)/$(basename "$VIDEO")"; fi
if [[ -z "${WORK:-}" ]]; then WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT; fi
cd "$WORK"
if [[ -z "$VIDEO" ]]; then
  VIDEO="$WORK/sample.mp4"
  "${FFMPEG:-ffmpeg}" -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=1920x1080:rate=30,noise=alls=40:allf=t" \
    -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 20 -c:v libx264 -preset veryfast -b:v 12M \
    -pix_fmt yuv420p -c:a aac -movflags +faststart "$VIDEO"
fi
# A second, different video for the several-in-a-row test: the same clip plus an
# empty "free" box, which players skip.
SECOND="$WORK/second clip.${VIDEO##*.}"
cp "$VIDEO" "$SECOND"
printf '\x00\x00\x00\x0cfreeBVU2' >> "$SECOND"
# And something that isn't a video.
{ printf '%%PDF-1.4\n'; head -c 9000000 /dev/urandom; } > "$WORK/scan.pdf"
python3 "$SKILL/scripts/prepare_parts.py" "$VIDEO" "$SECOND" "$WORK/scan.pdf" --chunk-mb "${2:-3.5}" > /dev/null
name="$(basename "$VIDEO")"
node "$HERE/chrome_runner.js" "big-upload-parts/${name%.*}" "big-upload-parts/second clip" "big-upload-parts/scan"
