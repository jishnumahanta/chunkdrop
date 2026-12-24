# ChunkDrop

Upload videos and other files bigger than 10 MB through **Claude in Chrome**, at full quality.

> **Status: early release (0.3.0).** Tested in Chromium 156 with a stand-in for the extension's upload tool, and with the real Claude in Chrome extension on one live site, Meta Business Suite (see [Status and limits](#status-and-limits)). Reports welcome in Issues.

Claude in Chrome's `file_upload` tool sends a file's bytes to the browser in one message,
and that message is capped at 10 MB ([Claude Code docs](https://code.claude.com/docs/en/chrome):
"a single upload can include up to 10 MB of files in total"). Instagram, LinkedIn, X and
Threads accept far bigger videos, so the cap stops agents from posting ordinary 1080p
clips. A request to fix it inside the tool
([anthropics/claude-code#100103](https://github.com/anthropics/claude-code/issues/100103))
was closed for inactivity, and the cap is still there. The usual workaround is to re-encode every video under 10 MB,
which costs quality.

ChunkDrop is a skill that keeps the original file:

1. `prepare_parts.py` splits the video into parts under the cap (8 MiB by default) and
   records each part's size and SHA-256.
2. Claude adds temporary file inputs to the page, one per part, and sends each part with
   its own `file_upload` call. Every call stays under the cap and goes through the tool's
   normal checks.
3. A snippet in the page checks every part against its checksum, joins them with
   `new File([...])`, and gives the file to the site's own upload input (or drop zone).
   Some sites make that input only when their upload button is clicked; click mode handles those.
4. The site uploads the file itself, exactly as if you had picked it by hand. Claude
   stops before **Post / Share** and asks you.

## When to use something else

Other tools can upload big files too. ChunkDrop is for when you already use the official
Claude in Chrome extension and want to keep doing so: no second extension, no debugger
attached to your browser, no re-encoding.

| Tool | Big files | What it needs |
|---|---|---|
| ChunkDrop | yes, in parts under the cap | the official Claude in Chrome extension |
| [Chrome DevTools MCP](https://github.com/ChromeDevTools/chrome-devtools-mcp), [Playwright MCP](https://github.com/microsoft/playwright-mcp) | yes, by local path | its own browser or profile, or remote debugging on yours |
| [Chrome Control MCP](https://github.com/RandyNorthrup/chrome-control-mcp) | up to 2 GiB by default, in pieces | its own Chrome extension |
| Official platform APIs and schedulers | yes | API access, or an account with the scheduler |

If one of those already fits your setup, it is less work per upload than ChunkDrop.

## What it runs, and what it sends

- Two local Python 3 scripts (standard library only): `prepare_parts.py` writes the parts
  and the snippets into `./big-upload-parts/`; `fit_video.py` calls your local `ffmpeg`.
- Three JavaScript snippets run in the tab you're uploading from, through Claude in
  Chrome's `javascript_tool`: one adds the temporary inputs, one verifies and joins the
  parts and attaches the file, one removes the temporary inputs. For several videos on one
  page, `install.js` (or the smaller `install.click.js`, click mode only) adds the same functions
  once per page load and each video needs only short calls.
- In click mode the second snippet also clicks the one button you name. For up to 3 seconds it
  replaces `click` and `showPicker` on the page's inputs, so that a file input is caught
  instead of opening the system picker, then puts the originals back, also after an error.
- Nothing is sent to any server by ChunkDrop. The only upload is the one the site itself
  makes after the file is in its upload box.

## Install

- **Claude Code:** `/plugin install chunkdrop --marketplace jishnumahanta/chunkdrop`
  (or `/plugin marketplace add jishnumahanta/chunkdrop`, then `/plugin install chunkdrop@chunkdrop`).
- **Any agent that reads skills:** `npx skills add jishnumahanta/chunkdrop`, or copy
  `skills/chunkdrop/` into your skills folder (for Claude Code,
  `~/.claude/skills/chunkdrop/`).
- **Claude desktop / claude.ai:** zip `skills/chunkdrop/` and upload it as a skill.

Needs: Claude in Chrome connected to Claude Code or the Claude app, Python 3, and
optionally ffmpeg (`brew install ffmpeg`) for the fallback.

Start Claude from the folder that holds your video. `file_upload` only accepts files from
the session's own folder, and the parts are written to `./big-upload-parts/` there.

## Use

> Use the chunkdrop skill to put reel.mp4 into a new Instagram Reel with this caption: ...

Several at once: `prepare_parts.py a.mp4 b.mp4 c.mp4` makes one parts folder for each.
It isn't only for video: PDFs, images and archives work the same way.

Claude splits the file, opens the composer, sends the parts, joins them in the page,
checks the site's preview, fills in the caption and waits for your yes before posting.

### Sites that make their file input on click

Meta Business Suite's reel form has no file input until **Add video** is clicked. Name the button:

```bash
python3 skills/chunkdrop/scripts/prepare_parts.py reel.mp4 --mode click --click-text "Add video"
```

or, with the parts already sent, set the line near the top of `assemble.js` (or `assemble.call.js`):

```js
const OVERRIDES = { mode: "click", clickText: "Add video" };
```

`--click-selector` / `clickSelector` takes a CSS selector instead. It clicks only if exactly
one visible button matches, respects the input's `accept`, and asks when several inputs open.

### Try it safely first

```bash
cd tests && python3 -m http.server 8765
```

Then: *"Use the chunkdrop skill to upload myclip.mp4 on http://localhost:8765/selftest.html"*.
The test page shows the name, size, SHA-256 and whether the video plays. The SHA-256 must
match the one `prepare_parts.py` printed. Nothing leaves your computer. For click mode, open
`http://localhost:8765/selftest.html#layout=click-own`, whose button is **Add video**.

## Status and limits

- **Tested automatically:** 35 of 35 cases pass in headless Chromium 156 on macOS, with the
  DevTools protocol standing in for the extension's `file_upload`, on a 37.6 MB video (5
  parts), a second video and a 9 MB PDF: byte-identical file, correct name and type, video
  plays. They cover auto-detect, shadow roots, drop zones, refusing missing or swapped
  parts, click mode (including that the page's own `click` is put back every time), and six
  videos in a row on one page, with a new input each time and with one input reused,
  and with the page reloading after each video, and pages that wipe the staging box while loading. Run `CHROME=/path/to/chrome bash tests/run_tests.sh` to repeat it.
  The first release also passed its 8 cases on Linux (Electron 45) with a 174 MB video.
- **Tested on a live site:** two reels on Meta Business Suite's reel form with the real Claude in
  Chrome extension. With the first, a 29.6 MB video, splitting, staging, four 8 MiB `file_upload` calls,
  the checks and joining worked. The first release then found no file input; catching the input
  on click, done by hand, got the file accepted and uploaded to 100%. With the second,
  33.1 MB in 4 parts, click mode's own code did it and the reel was scheduled; that run used
  a hand-trimmed copy of `install.js`, so the files as generated have only run on the self-test.
- **Not yet tested on the live sites:** Instagram, LinkedIn, X and Threads directly. Please open an issue with what you find.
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
skills/chunkdrop/                the skill: SKILL.md, scripts/, browser/
tests/                           self-test page and the automated Chrome test
```

## License

MIT. See [LICENSE](LICENSE).
