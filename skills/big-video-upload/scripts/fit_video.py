#!/usr/bin/env python3
"""Fallback: re-encode a video so it fits a size, or cut it into pieces.

Use this only when the chunked upload can't be used (for example the site has
no reachable file input), or when the video is over a platform's own length or
size limit. Re-encoding costs some quality; the chunked upload does not.

  python3 fit_video.py IN.mp4 OUT.mp4 --max-mb 9.5          # fit under a size (two-pass H.264)
  python3 fit_video.py IN.mov OUT.mp4 --crf 20              # platform-safe H.264/AAC, size not fixed
  python3 fit_video.py IN.mp4 OUTDIR --segment-seconds 140  # cut into pieces without re-encoding

Options: --max-height 1080 (short side cap), --max-seconds N (trim the end),
--audio-kbps 128. Needs ffmpeg and ffprobe (brew install ffmpeg).
"""
import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


def run(cmd):
    print("+", " ".join(str(c) for c in cmd), file=sys.stderr)
    subprocess.run(cmd, check=True)


def duration(path: Path) -> float:
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return float(json.loads(out)["format"]["duration"])


def has_audio(path: Path) -> bool:
    out = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a", "-show_entries", "stream=index",
                          "-of", "csv=p=0", str(path)], capture_output=True, text=True, check=True).stdout
    return bool(out.strip())


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("src")
    ap.add_argument("dst")
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--max-mb", type=float, help="target size in MB (1 MB = 1,000,000 bytes)")
    g.add_argument("--crf", type=int, help="quality-based H.264 encode (18 best .. 28 small)")
    g.add_argument("--segment-seconds", type=float, help="cut into pieces of this length, no re-encode")
    ap.add_argument("--max-height", type=int, default=1080, help="cap the short side (default 1080)")
    ap.add_argument("--max-seconds", type=float, help="keep only the first N seconds")
    ap.add_argument("--audio-kbps", type=int, default=128)
    a = ap.parse_args()

    for tool in ("ffmpeg", "ffprobe"):
        if not shutil.which(tool):
            sys.exit(f"{tool} not found (macOS: brew install ffmpeg)")
    src, dst = Path(a.src).expanduser(), Path(a.dst).expanduser()
    if not src.is_file():
        sys.exit(f"not a file: {src}")

    if a.segment_seconds:
        dst.mkdir(parents=True, exist_ok=True)
        pattern = dst / f"{src.stem}_%02d{src.suffix}"
        run(["ffmpeg", "-hide_banner", "-y", "-i", src, "-map", "0", "-c", "copy", "-f", "segment",
             "-segment_time", str(a.segment_seconds), "-reset_timestamps", "1", pattern])
        for p in sorted(dst.glob(f"{src.stem}_*{src.suffix}")):
            print(f"{p}  {p.stat().st_size / 1e6:.1f} MB  {duration(p):.1f}s")
        print("note: cuts land on keyframes, so pieces can run a little over or under the length asked.")
        return

    dur = duration(src)
    if a.max_seconds:
        dur = min(dur, a.max_seconds)
    audio = has_audio(src)
    h = a.max_height
    vf = (f"scale='if(gte(iw,ih),-2,min(iw,{h}))':'if(gte(iw,ih),min(ih,{h}),-2)',"
          "format=yuv420p")
    common_in = ["ffmpeg", "-hide_banner", "-y", "-i", src] + (["-t", str(a.max_seconds)] if a.max_seconds else [])
    audio_args = ["-c:a", "aac", "-b:a", f"{a.audio_kbps}k", "-ar", "48000"] if audio else ["-an"]
    tail = ["-movflags", "+faststart", dst]

    if a.crf is not None:
        run(common_in + ["-vf", vf, "-c:v", "libx264", "-preset", "slow", "-crf", str(a.crf),
                         "-profile:v", "high"] + audio_args + tail)
    else:
        target_bits = a.max_mb * 1_000_000 * 8 * 0.96          # 4% room for the container
        audio_bps = a.audio_kbps * 1000 if audio else 0
        v_bps = int(target_bits / dur - audio_bps)
        if v_bps < 150_000:
            sys.exit(f"{a.max_mb} MB is too small for {dur:.0f}s of video (would be {v_bps // 1000} kbps). "
                     "Trim it with --max-seconds, lower --max-height, or use the chunked upload instead.")
        if v_bps < 600_000:
            print(f"warning: only {v_bps // 1000} kbps for video; expect visible quality loss", file=sys.stderr)
        with tempfile.TemporaryDirectory() as td:
            log = str(Path(td) / "pass")
            base = common_in + ["-vf", vf, "-c:v", "libx264", "-preset", "medium", "-b:v", str(v_bps),
                                "-maxrate", str(int(v_bps * 1.5)), "-bufsize", str(int(v_bps * 2)),
                                "-profile:v", "high", "-passlogfile", log]
            run(base + ["-pass", "1", "-an", "-f", "mp4", "/dev/null"])
            run(base + ["-pass", "2"] + audio_args + tail)
        size_mb = dst.stat().st_size / 1e6
        print(f"{dst}  {size_mb:.2f} MB (target {a.max_mb} MB)  video {v_bps // 1000} kbps")
        if size_mb > a.max_mb:
            sys.exit("over target: run again with a slightly lower --max-mb")
        return
    print(f"{dst}  {dst.stat().st_size / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
