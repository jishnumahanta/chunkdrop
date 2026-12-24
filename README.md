# ChunkDrop

Upload videos bigger than 10 MB through **Claude in Chrome**, at full quality.

> **Status: early release (0.1.0).** Tested so far only in Chromium 156 (Electron) with a stand-in for the extension's upload tool, not yet with the real Claude in Chrome extension or on the live sites. Reports welcome in Issues.

Claude in Chrome's `file_upload` tool sends a file's bytes to the browser in one message,
and that message is capped at 10 MB ([Claude Code docs](https://code.claude.com/docs/en/chrome):
"a single upload can include up to 10 MB of files in total"). Instagram, LinkedIn, X and
Threads accept far bigger videos, so the cap stops agents from posting ordinary 1080p
clips. A request to fix it inside the tool
([anthropics/claude-code#100103](https://github.com/anthropics/claude-code/issues/100103))
was closed as not planned. The usual workaround is to re-encode every video under 10 MB,
which costs quality.

ChunkDrop is a skill that keeps the original file:

1. `prepare_parts.py` splits the video into parts under the cap (8 MiB by default) and
   records each part's size and SHA-256.
2. Claude adds temporary file inputs to the page, one per part, and sends each part with
   its own `file_upload` call. Every call stays under the cap and goes through the tool's
   normal checks.
3. A snippet in the page checks every part against its checksum, joins them with
   `new File([...])`, and gives the file to the site's own upload input (or drop zone).
4. The site uploads the file itself, exactly as if you had picked it by hand. Claude
   stops before **Post / Share** and asks you.

## What it runs, and what it sends

- Two local Python 3 scripts (standard library only): `prepare_parts.py` writes the parts
  and the snippets into `./big-upload-parts/`; `fit_video.py` calls your local `ffmpeg`.
- Three JavaScript snippets run in the tab you're uploading from, through Claude in
  Chrome's `javascript_tool`: one adds the temporary inputs, one verifies and joins the
  parts and attaches the file, one removes the temporary inputs.
- Nothing is sent to any server by ChunkDrop. The only upload is the one the site itself
  makes after the file is in its upload box.

## Install

- **Claude Code:** `/plugin install chunkdrop --marketplace jishnumahanta/chunkdrop`
  (or `/plugin marketplace add jishnumahanta/chunkdrop`, then `/plugin install chunkdrop@chunkdrop`).
- **Any agent that reads skills:** `npx skills add jishnumahanta/chunkdrop`, or copy
  `skills/big-video-upload/` into your skills folder (for Claude Code,
  `~/.claude/skills/big-video-upload/`).
- **Claude desktop / claude.ai:** zip `skills/big-video-upload/` and upload it as a skill.

Needs: Claude in Chrome connected to Claude Code or the Claude app, Python 3, and
optionally ffmpeg (`brew install ffmpeg`) for the fallback.

Start Claude from the folder that holds your video. `file_upload` only accepts files from
the session's own folder, and the parts are written to `./big-upload-parts/` there.

## Use

> Use the big-video-upload skill to put reel.mp4 into a new Instagram Reel with this caption: ...

Claude splits the file, opens the composer, sends the parts, joins them in the page,
checks the site's preview, fills in the caption and waits for your yes before posting.

### Try it safely first

```bash
cd tests && python3 -m http.server 8765
```

Then: *"Use the big-video-upload skill to upload myclip.mp4 on http://localhost:8765/selftest.html"*.
The test page shows the name, size, SHA-256 and whether the video plays. The SHA-256 must
match the one `prepare_parts.py` printed. Nothing leaves your computer.

## Status and limits

- **Tested:** in Chromium 156 (Electron 45) on Linux, with the DevTools protocol standing
  in for the extension's `file_upload`. 8 of 8 cases pass on a 30 MB (9 parts) and a 174 MB
  (22 parts) video: byte-identical file, correct name and type, video plays. Auto-detect
  skips image-only inputs, works inside shadow roots and drop zones, asks when two inputs
  could match, and refuses a missing or swapped part. Run `tests/run_tests.sh` to repeat it.
- **Not yet tested with the real Claude in Chrome extension or on the live sites.** Please
  open an issue with what you find.
- **Timeouts:** some extension builds time out on large single messages
  ([#118543](https://github.com/anthropics/claude-code/issues/118543)). Use `--chunk-mb 4`
  or `--chunk-mb 1` if that happens.
- **Permission checks:** in auto mode, Claude Code's safety classifier has blocked page
  scripts that attach files to inputs before
  ([#80910](https://github.com/anthropics/claude-code/issues/80910)). If it denies a
  ChunkDrop step, the skill stops and tells you; approve the step yourself in the default
  permission mode or use a fallback.
- **Sites that need a real user action:** a page that only accepts trusted events will
  ignore a file attached by script. The skill then suggests drop mode, Google's
  [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp)
  (`upload_file` takes a local path, no size cap), or `fit_video.py`.
- **Memory:** the tab holds the whole file while the site uploads it; fine for hundreds of
  MB, not ideal for multi-GB files.
- **Platform rules still apply:** length and size limits, and each site's terms of service.
  ChunkDrop doesn't post on its own.

## Layout

```
.claude-plugin/plugin.json       plugin manifest
.claude-plugin/marketplace.json  lets the repo act as its own Claude Code marketplace
skills/big-video-upload/         the skill: SKILL.md, scripts/, browser/
tests/                           self-test page and the automated Chromium test
```

## License

MIT. See [LICENSE](LICENSE).
