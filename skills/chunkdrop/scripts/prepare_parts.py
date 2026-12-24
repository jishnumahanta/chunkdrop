#!/usr/bin/env python3
"""Split videos (or any files) into parts small enough for Claude in Chrome's file_upload tool,
and write the browser snippets that put the parts back together inside the page.

Standard library only. ffprobe is used for a short info line if it is installed.

  python3 prepare_parts.py VIDEO [VIDEO ...] [--chunk-mb 8] [--out DIR]
                                 [--target-selector CSS | --target-index N]
                                 [--mode click --click-text LABEL | --click-selector CSS]
                                 [--mode drop --drop-selector CSS]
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
import re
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
        try:
            works = subprocess.run(["ffprobe", "-version"], capture_output=True, timeout=20).returncode == 0
        except Exception:
            works = False
        if not works:
            return ("(length not shown: the ffprobe installed on this computer does not start; "
                    "the parts are not affected. On a Mac, 'brew reinstall ffmpeg' usually fixes it)")
        return f"(ffprobe could not read this file, {e.__class__.__name__}; is it a complete video?)"


def source(name: str) -> str:
    return (BROWSER / f"{name}.fn.js").read_text().strip()


def click_only(lib: str) -> str:
    """The same code with click mode only, without comment lines and indentation."""
    lib, n = re.subn(r"^ *// <not-click>.*?^ *// </not-click>\n", "", lib, flags=re.S | re.M)
    if n != 2:
        raise SystemExit("assemble.fn.js: expected two <not-click> blocks")
    refuse = """async function bvuAssemble(BASE, OVERRIDES = {}) {
if (({ ...BASE, ...OVERRIDES }).mode !== "click") return { ok: false, step: "config", problem: "install.click.js only has click mode; run install.js for the others" };
"""
    head = "async function bvuAssemble(BASE, OVERRIDES = {}) {\n"
    if lib.count(head) != 1:
        raise SystemExit("assemble.fn.js: function header not found")
    lines = (line.strip() for line in lib.replace(head, refuse).splitlines())
    return "\n".join(line for line in lines if line and not line.startswith("//"))


def snippets(cfg: dict) -> dict:
    """The browser code. One source per step, wrapped two ways: complete snippets
    (stage.js, assemble.js), and install.js plus short *.call.js for many videos."""
    full = json.dumps(cfg, indent=2)
    small = json.dumps(cfg, separators=(",", ":"))
    lib = "\n\n".join(source(n) for n in ("page", "cleanup", "stage", "assemble"))
    rev = hashlib.sha256(lib.encode()).hexdigest()[:10]
    overrides = """  // To change the target without sending the parts again, edit this line, e.g.
  // { mode: "click", clickText: "Add video" } or { targetIndex: 1 }
  // or { targetSelector: "input[data-testid=fileInput]" } or { mode: "drop", dropSelector: "#drop-area" }
  const OVERRIDES = {};
"""
    need = f"""  const C = window.__chunkdrop;
  if (!C || C.rev !== "{rev}") return {{ ok: false, step: "install", problem: "ChunkDrop is not on this page (or is another version): run install.js, then this again" }};
"""

    def wrap(title: str, body: str) -> str:
        return f"// chunkdrop: {title}\nawait (async () => {{\n{body}}})();\n"

    register = f"""  window.__chunkdrop = {{
    rev: "{rev}",
    stage: bvuStage,
    cleanup: bvuCleanup,
    // sha256 names the video this call is for, so a call left over from another video is refused.
    assembleStaged: async (sha256, overrides) => {{
      const cfg = document.getElementById("bvu-staging")?.bvuConfig;
      if (!cfg) return {{ ok: false, step: "verify-parts", problems: ["nothing is staged on this page: run the stage step and send the parts"] }};
      if (cfg.sha256 !== sha256) return {{ ok: false, step: "wrong-video", problem: `the staged video is ${{cfg.name}}, this call is for another one` }};
      return bvuAssemble(cfg, overrides);
    }},
  }};
  return {{ ok: true, installed: "{rev}" }};
"""

    return {
        "stage.js": wrap("STAGE step. Run with javascript_tool.",
                         f"{source('page')}\n\n{source('cleanup')}\n\n{source('stage')}\n\n  return bvuStage({full});\n"),
        "assemble.js": wrap("ASSEMBLE step. Run with javascript_tool after every part has been sent with file_upload.",
                            f"{overrides}\n{source('page')}\n\n{source('assemble')}\n\n  return bvuAssemble({full}, OVERRIDES);\n"),
        "cleanup.js": wrap("CLEANUP step. Run once the site shows its own preview of the video.",
                           f"{source('cleanup')}\n\n  return bvuCleanup();\n"),
        "install.js": wrap("INSTALL, once per page load. Adds the functions only; changes nothing else on the page.",
                           f"{lib}\n\n{register}"),
        "install.click.js": wrap("INSTALL, click mode only (small), once per page load.",
                                 f"{click_only(lib)}\n{register}"),
        "stage.call.js": wrap("STAGE step (short; needs install.js).", f"{need}  return C.stage({small});\n"),
        "assemble.call.js": wrap("ASSEMBLE step (short; needs install.js).",
                                 f"  const OVERRIDES = {{}};\n{need}  return C.assembleStaged(\"{cfg['sha256']}\", OVERRIDES);\n"),
        "cleanup.call.js": wrap("CLEANUP step (short; needs install.js).", f"{need}  return C.cleanup();\n"),
    }


def remove(folder: Path) -> None:
    folder = folder.resolve()
    if not (folder / MARKER).is_file():
        raise SystemExit(f"refusing: {folder} was not made by this script (no {MARKER} file)")
    shutil.rmtree(folder)
    print(f"removed {folder}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video", nargs="*", help="path to the video; several are prepared one after another")
    ap.add_argument("--chunk-mb", type=float, default=8.0,
                    help="part size in MiB (default 8; must stay under the 10 MB per-call cap; "
                         "use 3.5 in cloud sessions, smaller if uploads time out)")
    ap.add_argument("--out", help="parts folder (default ./big-upload-parts/<video name>)")
    ap.add_argument("--mode", choices=["input", "click", "drop"], default="input",
                    help="input: the page already has a file input (default). click: the site makes it only when "
                         "its upload button is clicked. drop: the site only takes a dragged file")
    ap.add_argument("--click-text", help="click mode: the upload button's exact label, e.g. 'Add video'")
    ap.add_argument("--click-selector", help="click mode: CSS selector of the upload button")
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

    sources = [Path(v).expanduser().resolve() for v in args.video]
    for src in sources:
        if not src.is_file():
            raise SystemExit(f"not a file: {src}")
        if src.stat().st_size == 0:
            raise SystemExit(f"empty file: {src}")
    if len(sources) > 1:
        if args.out:
            raise SystemExit("--out is for one video; with several, each gets its own folder in ./big-upload-parts/")
        stems = [s.stem.lower() for s in sources]
        clash = sorted({s.name for s in sources if stems.count(s.stem.lower()) > 1})
        if clash:
            raise SystemExit(f"these would share one parts folder; rename one or prepare them separately with --out: {', '.join(clash)}")
    chunk = int(args.chunk_mb * MIB)
    if chunk <= 0 or chunk >= CAP_BYTES:
        raise SystemExit(f"--chunk-mb must be above 0 and below {CAP_BYTES / MIB:.2f} MiB")
    if args.mode == "drop" and not args.drop_selector:
        raise SystemExit("--mode drop needs --drop-selector")
    has_click = bool(args.click_text or args.click_selector)
    if args.mode == "click" and not has_click:
        raise SystemExit("--mode click needs --click-text or --click-selector")
    if has_click and args.mode != "click":
        raise SystemExit("--click-text and --click-selector need --mode click")

    for i, src in enumerate(sources):
        if i:
            print()
        prepare(src, chunk, args)


def prepare(src: Path, chunk: int, args: argparse.Namespace) -> None:
    size = src.stat().st_size
    n = max(1, math.ceil(size / chunk))
    mime = args.mime or mimetypes.guess_type(src.name)[0] or "application/octet-stream"
    if src.suffix.lower() == ".mov" and not args.mime:
        mime = "video/quicktime"

    out = Path(args.out).expanduser().resolve() if args.out else (Path.cwd() / "big-upload-parts" / src.stem).resolve()
    if out.exists():
        if (out / MARKER).is_file():
            shutil.rmtree(out)
        else:
            raise SystemExit(f"{out} exists and was not made by this script; pick another --out")
    out.mkdir(parents=True)
    (out / MARKER).write_text("made by chunkdrop prepare_parts.py\n")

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
    if args.click_text:
        cfg["clickText"] = args.click_text
    if args.click_selector:
        cfg["clickSelector"] = args.click_selector

    manifest = dict(cfg, source=str(src), chunk_bytes=chunk, parts=parts)
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2))
    for name, text in snippets(cfg).items():
        (out / name).write_text(text)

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
    print("            several videos: run install.js once per page load (install.click.js for click mode),")
    print("            then the short stage.call.js, assemble.call.js and cleanup.call.js for each video instead")
    print(f"            afterwards: python3 {Path(__file__).name} --remove {out}")


if __name__ == "__main__":
    main()
