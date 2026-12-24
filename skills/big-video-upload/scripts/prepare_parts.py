#!/usr/bin/env python3
"""Split a video into parts small enough for Claude in Chrome's file_upload tool,
and write the browser snippets that put the parts back together inside the page.

Standard library only. ffprobe is used for a short info line if it is installed.

  python3 prepare_parts.py VIDEO [--chunk-mb 8] [--out DIR]
                                 [--target-selector CSS | --target-index N]
                                 [--mode input|drop --drop-selector CSS]
  python3 prepare_parts.py --remove DIR      # delete a parts folder afterwards

The parts folder must sit inside the folder Claude's session started in,
because file_upload only accepts files from there. The default
./big-upload-parts/<video name>/ does that when you run it from that folder.
"""
import argparse
import hashlib
import json
import math
import mimetypes
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BROWSER = HERE.parent / "browser"
MARKER = ".bvu-parts"          # marks folders this script made, so --remove only deletes those
MIB = 1024 * 1024
CAP_BYTES = 10 * 1000 * 1000   # documented cap is "10 MB" per call; stay under the smaller reading


def probe(path: Path) -> str:
    if not shutil.which("ffprobe"):
        return "ffprobe not installed (info skipped)"
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries",
             "format=duration:stream=codec_type,codec_name,width,height",
             "-of", "json", str(path)],
            capture_output=True, text=True, timeout=60, check=True).stdout
        data = json.loads(out)
        dur = float(data.get("format", {}).get("duration", 0) or 0)
        v = next((s for s in data.get("streams", []) if s.get("codec_type") == "video"), {})
        a = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), {})
        return (f"{int(dur // 60)}m{dur % 60:04.1f}s, video {v.get('codec_name', '?')} "
                f"{v.get('width', '?')}x{v.get('height', '?')}, audio {a.get('codec_name', 'none')}")
    except Exception as e:  # info only, never fatal
        return f"ffprobe could not read it ({e.__class__.__name__})"


def render(template: Path, cfg: dict) -> str:
    text = template.read_text()
    if "__BVU_CONFIG__" not in text:
        raise SystemExit(f"template {template} has no __BVU_CONFIG__ slot")
    return text.replace("__BVU_CONFIG__", json.dumps(cfg, indent=2))


def remove(folder: Path) -> None:
    folder = folder.resolve()
    if not (folder / MARKER).is_file():
        raise SystemExit(f"refusing: {folder} was not made by this script (no {MARKER} file)")
    shutil.rmtree(folder)
    print(f"removed {folder}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video", nargs="?", help="path to the video")
    ap.add_argument("--chunk-mb", type=float, default=8.0,
                    help="part size in MiB (default 8; must stay under the 10 MB per-call cap; "
                         "use 3.5 in cloud sessions, smaller if uploads time out)")
    ap.add_argument("--out", help="parts folder (default ./big-upload-parts/<video name>)")
    ap.add_argument("--mode", choices=["input", "drop"], default="input")
    ap.add_argument("--target-selector", help="CSS selector of the site's file input, if auto-detect picks wrong")
    ap.add_argument("--target-index", type=int, help="pick one of several candidate inputs by index")
    ap.add_argument("--drop-selector", help="CSS selector of the drop zone (drop mode)")
    ap.add_argument("--mime", help="override the MIME type (default from the file extension)")
    ap.add_argument("--remove", metavar="DIR", help="delete a parts folder made by this script")
    args = ap.parse_args()

    if args.remove:
        remove(Path(args.remove))
        return
    if not args.video:
        ap.error("give a video path")

    src = Path(args.video).expanduser().resolve()
    if not src.is_file():
        raise SystemExit(f"not a file: {src}")
    chunk = int(args.chunk_mb * MIB)
    if chunk <= 0 or chunk >= CAP_BYTES:
        raise SystemExit(f"--chunk-mb must be above 0 and below {CAP_BYTES / MIB:.2f} MiB")
    if args.mode == "drop" and not args.drop_selector:
        raise SystemExit("--mode drop needs --drop-selector")

    size = src.stat().st_size
    n = max(1, math.ceil(size / chunk))
    mime = args.mime or mimetypes.guess_type(src.name)[0] or "video/mp4"
    if src.suffix.lower() == ".mov" and not args.mime:
        mime = "video/quicktime"

    out = Path(args.out).expanduser().resolve() if args.out else (Path.cwd() / "big-upload-parts" / src.stem).resolve()
    if out.exists():
        if (out / MARKER).is_file():
            shutil.rmtree(out)
        else:
            raise SystemExit(f"{out} exists and was not made by this script; pick another --out")
    out.mkdir(parents=True)
    (out / MARKER).write_text("made by big-video-upload prepare_parts.py\n")

    whole = hashlib.sha256()
    width = max(2, len(str(n)))
    parts = []
    with src.open("rb") as fh:
        for i in range(1, n + 1):
            data = fh.read(chunk)
            whole.update(data)
            name = f"{src.stem}.part{i:0{width}d}-of-{n:0{width}d}.bin"
            (out / name).write_bytes(data)
            parts.append({"file": name, "path": str(out / name), "size": len(data),
                          "sha256": hashlib.sha256(data).hexdigest()})
    assert sum(p["size"] for p in parts) == size

    cfg = {
        "name": src.name, "size": size, "mime": mime, "sha256": whole.hexdigest(),
        "parts": [{k: p[k] for k in ("file", "size", "sha256")} for p in parts],
        "mode": args.mode, "verifyHashes": True,
    }
    if args.target_selector:
        cfg["targetSelector"] = args.target_selector
    if args.target_index is not None:
        cfg["targetIndex"] = args.target_index
    if args.drop_selector:
        cfg["dropSelector"] = args.drop_selector

    manifest = dict(cfg, source=str(src), chunk_bytes=chunk, parts=parts)
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2))
    (out / "stage.js").write_text(render(BROWSER / "stage.template.js", cfg))
    (out / "assemble.js").write_text(render(BROWSER / "assemble.template.js", cfg))
    shutil.copy(BROWSER / "cleanup.js", out / "cleanup.js")

    try:
        out.relative_to(Path.cwd().resolve())
        inside = True
    except ValueError:
        inside = False

    print(f"video     : {src.name}  {size / MIB:.1f} MiB  {probe(src)}")
    print(f"sha256    : {whole.hexdigest()}")
    print(f"parts     : {n} x up to {chunk / MIB:.2f} MiB  ->  {out}")
    if not inside:
        print("WARNING   : this folder is outside the current folder; file_upload may refuse the parts. "
              "Run from the session's folder or pass --out inside it.")
    print("next      : 1) javascript_tool: contents of stage.js")
    print("            2) file_upload each part, in order, into the input labelled 'bvu part K of N':")
    for k, p in enumerate(parts, 1):
        print(f"               part {k}: {p['path']}")
    print("            3) javascript_tool: contents of assemble.js   4) screenshot   5) cleanup.js")
    print(f"            afterwards: python3 {Path(__file__).name} --remove {out}")


if __name__ == "__main__":
    main()
