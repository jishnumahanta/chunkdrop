#!/usr/bin/env bash
# Re-run the automated browser test (Linux, needs electron + xvfb) or just make a sample.
#   ELECTRON=/path/to/electron bash run_tests.sh [video] [chunk-mb]
# On a Mac you don't need this: open selftest.html in Chrome instead (see README.md).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
SKILL="$(dirname "$HERE")/skills/big-video-upload"
WORK="${WORK:-$(mktemp -d)}"
cd "$WORK"
VIDEO="${1:-}"
if [[ -z "$VIDEO" ]]; then
  VIDEO="$WORK/sample.mp4"
  ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=1920x1080:rate=30,noise=alls=40:allf=t" \
    -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 20 -c:v libx264 -preset veryfast -b:v 12M \
    -pix_fmt yuv420p -c:a aac -movflags +faststart "$VIDEO"
fi
python3 "$SKILL/scripts/prepare_parts.py" "$VIDEO" --chunk-mb "${2:-3.5}"
PARTS="$WORK/big-upload-parts/$(basename "${VIDEO%.*}")"
xvfb-run -a "${ELECTRON:?set ELECTRON to the electron binary}" --no-sandbox --disable-gpu \
  "$HERE/electron_runner.js" "$PARTS" 2>/dev/null | sed -n '/BVU_RESULTS/,$p'
