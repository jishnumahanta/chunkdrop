<p align="center"><img src="docs/hero.svg" width="100%" alt="ChunkDrop: a 47 MB video is taken apart into six pieces, each goes through a gap labelled 10 MB per call, and the same file is rebuilt inside the web page"></p>

<p align="center"><b>Claude in Chrome can upload 10 MB per call. Your video is bigger. ChunkDrop carries it over in pieces and rebuilds the exact original inside the page.</b></p>

<p align="center"><a href="#install">Install</a> · <a href="#how-it-works">How it works</a> · <a href="#where-it-works">Where it works</a> · <a href="#status-and-limits">Status and limits</a></p>

- **Full quality.** No re-encoding. The site gets the same file, byte for byte.
- **Checked.** Every piece is matched against its SHA-256 before the file is handed over.
- **Your normal browser.** It works with the official Claude in Chrome extension: no second extension, no debugger, no extra server.
- **You press Post.** Claude stops and asks before anything is published.

```
/plugin install chunkdrop --marketplace jishnumahanta/chunkdrop
```

> **12 of 12 real reels** (29 to 47 MB, 1080x1920) went into Meta Business Suite at full size
> with this method. Version 0.3.0's own files have passed 35 of 35 local tests and are waiting for
> their first live run. [Details](#status-and-limits).

## Why it was needed

Claude can open a site, write the post and pick the time. Then it reaches the video, and stops.

Its `file_upload` tool sends a file to the browser in one message, capped at 10 MB
([Claude Code docs](https://code.claude.com/docs/en/chrome): "a single upload can include up
to 10 MB of files in total"). My own 1080p reels are 30 to 72 MB. The websites
accept files that size; only the trip from Claude to the browser is limited.

The usual workaround is to squash the video under 10 MB, which costs quality. A request to
fix it in the tool ([anthropics/claude-code#100103](https://github.com/anthropics/claude-code/issues/100103))
was closed for inactivity, and the cap is still there.

## How it works

Think of a wardrobe that won't fit through the door. You don't buy a smaller wardrobe. You
take it apart, carry the pieces through, and put it back together inside.

<p align="center"><img src="docs/demo.gif" width="720" alt="Frames from the local test page: five pieces of a 38.7 MB video are added one by one, then the page shows the rebuilt video playing, with its size and SHA-256"></p>
<p align="center"><sub>Frames from a real run on this repo's test page, with captions added and Chrome's DevTools standing in for Claude's upload tool. The pink box is what ChunkDrop adds; it is removed afterwards.</sub></p>

1. **Take it apart.** `prepare_parts.py` splits the file into parts under the cap (8 MiB by
   default) and records each part's size and SHA-256.
2. **Carry it over.** Claude adds one temporary file input per part to the page, and sends
   each part with its own `file_upload` call. Every call stays under the cap and goes
   through the tool's normal checks.
3. **Check and rebuild.** A script in the page checks every part, joins them with
   `new File([...])`, and gives the file to the site's own upload box or drop zone.
4. **Hand over.** The site uploads the file itself, as if you had picked it by hand. Claude
   stops before **Post / Share** and asks you.

## Where it works

It isn't tied to one site. It is built for the ways websites usually take a file:

| The site has | ChunkDrop | Local tests | Live |
|---|---|---|---|
| A normal upload box, also in a dialog or shadow root | finds it by itself | pass | not yet |
| An upload box that appears only after a click | clicks the button you name and catches it | pass | Meta Business Suite, 11 of 11 |
| A drag-and-drop area | drops the file on it | pass | not yet |

That is how sites such as Instagram, LinkedIn, X, Threads and YouTube are meant to be covered,
but only Meta Business Suite has been tested live so far. Tried another one?
[Tell me how it went](https://github.com/jishnumahanta/chunkdrop/issues), working or not. Videos,
PDFs, images and archives all go the same way.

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

## Status and limits

- **Tested automatically:** 35 of 35 cases pass in headless Chromium 156 on macOS, with the
  DevTools protocol standing in for the extension's `file_upload`, on a 37.6 MB video (5
  parts), a second video and a 9 MB PDF: byte-identical file, correct name and type, video
  plays. They cover auto-detect, shadow roots, drop zones, refusing missing or swapped
  parts, click mode (including that the page's own `click` is put back every time), and six
  videos in a row on one page, with a new input each time and with one input reused,
  with the page reloading after each video, and pages that wipe the staging box while
  loading. Run `CHROME=/path/to/chrome bash tests/run_tests.sh` to repeat it.
  The first release also passed its 8 cases on Linux (Electron 45) with a 174 MB video.
- **Tested on a live site:** 12 of 12 reels (29 to 47 MB, 1080x1920) went into Meta Business
  Suite at full size with the real Claude in Chrome extension, in 8 MiB parts. The first was
  finished by hand; the other 11 used a hand-trimmed copy of click mode's code. The files as
  generated by this version have only run on the self-test.
- **Sites have their own limits:** after those 12 uploads in a day, Meta refused new
  ones, which on screen only looks like an upload stuck at 0%. ChunkDrop doesn't change
  or get around a site's limits.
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
docs/                            pictures for this page
```

## License

MIT. See [LICENSE](LICENSE).
