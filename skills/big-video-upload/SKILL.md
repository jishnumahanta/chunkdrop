---
name: big-video-upload
description: Upload a video (or any file) larger than Claude in Chrome's file_upload cap (10 MB per call in Claude Code on a computer, 3.8 MB in cloud sessions) into a web page's upload box, such as Instagram, LinkedIn, X, Threads, YouTube or any site with a file picker. Splits the file into parts under the cap, sends each part with its own file_upload call into temporary inputs on the page, checks every part's checksum, rebuilds the original file inside the page and hands it to the site's own upload input, so the site uploads the full-quality original itself. Use it whenever file_upload refuses a file as too big ("total upload size would exceed 10 MB"), times out on a big video, or the user asks to upload a large video through the browser. Includes an ffmpeg fallback to shrink or cut a video.
---

# Big video upload through Claude in Chrome

## Why this works

`file_upload` sends the file's bytes to the browser in a single message, and that
message is capped (Claude Code docs: "a single upload can include up to 10 MB of files
in total"; error text: "file_upload sends file contents over the browser bridge in a
single message"). The page itself has no such limit: a site's `<input type="file">`
takes multi-gigabyte files. So the file goes over in parts, each in its own call that
stays under the cap, and is joined back together inside the page with
`new File([part1, part2, ...])`. Nothing new is sent anywhere: the parts go from this
computer to this browser tab, and the site then uploads the joined file exactly as if
the user had picked it by hand.

## Rules that always apply

- Upload only the video the user named. Never a hidden file, a key, a credential or anything else.
- This skill only puts the video into the site's composer. Writing the caption is fine;
  pressing **Post / Share / Tweet / Publish / Schedule** is the user's call. Show them
  what will go out (account, caption, video) and wait for a clear yes in chat first.
- If the user hasn't signed in to the site in their browser, stop and ask them to sign in.
- If the extension refuses a call outright (not a timeout), stop and tell the user; do
  not look for another way past that refusal. Offer the fallbacks at the end instead.
- The same goes for a permission check: if Claude Code's auto-mode classifier or a
  permission rule denies the `javascript_tool` call for `stage.js` or `assemble.js`, stop
  and tell the user. They can approve it themselves in the default permission mode, or
  use a fallback. Never rephrase or split the snippet to get it past the check.

## Step by step

### 0. Check whether you need this

Run `ls -l "<video>"`. If it is under the cap (10 MB on a computer; 3.8 MB if your
file_upload tool description says 3.8 MB), use plain `file_upload` and stop here.

Check the platform's own limits too (table at the end). If the video is longer or
bigger than the site allows, the site will reject it however it arrives: use
`scripts/fit_video.py` first, and tell the user what you changed.

### 1. Make the parts

file_upload only takes files from the folder the session started in, so make the parts
there. From that folder run (`<skill-dir>` is the folder this SKILL.md is in):

```bash
python3 <skill-dir>/scripts/prepare_parts.py "<path to video>" --chunk-mb 8
```

- `--chunk-mb 8` is right for Claude Code / Claude desktop on a computer (cap 10 MB).
- Use `--chunk-mb 3.5` in a cloud session whose file_upload description says 3.8 MB.
- If a part upload times out or the extension disconnects ("did not respond in time",
  "connection was lost"), run it again with `--chunk-mb 4`, then `--chunk-mb 1`. Some
  extension builds time out on large single messages (GitHub issue #118543). Smaller
  parts mean more calls (a 200 MB video is 25 calls at 8 MiB, 200 at 1 MiB), so tell the
  user if it will take many calls.

It prints the video's checksum, the part paths, and writes into
`./big-upload-parts/<video name>/`: the parts, `manifest.json`, and three ready-to-run
browser snippets with the manifest already filled in: `stage.js`, `assemble.js`,
`cleanup.js`. If it warns the folder is outside the current folder, rerun with `--out`
pointing inside the session folder.

### 2. Open the site's upload dialog

In the user's Chrome, open the site and get to the point where the site would let you
pick a file, but do **not** click the "Select from computer" / media button itself
(that opens the operating system's file picker, which you can't use). Where the
upload input lives:

| Site | How to get there | Its input (for reference) |
|---|---|---|
| Instagram (instagram.com) | Click **Create** (+) then **Post** or **Reel**; the dialog says "Drag photos and videos here" | hidden `input[type=file]` inside the dialog |
| X (x.com) | Home composer or the **Post** button | `input[data-testid="fileInput"]` |
| LinkedIn | **Start a post**, then the media (photo/video) icon so the media dialog opens | `input[type=file]` in that dialog |
| Threads (threads.com) | **New thread** / the composer | `input[type=file]` in the composer |

Sites change their pages often; the assemble step finds the input by itself, so the
table is a guide, not a contract.

### 3. Stage

Read `stage.js` and run its whole contents with `javascript_tool` in that tab. It adds a
small pink box at the bottom left with one file input per part, labelled
`bvu part 1 of N`, `bvu part 2 of N`, ... It returns `{ staged: N }`.

### 4. Send the parts

Get the refs of the staging inputs with `find` ("bvu part file inputs") or
`read_page` with `filter: "interactive"`. Then, for K = 1..N, call `file_upload` once per
part: `paths: ["<path of part K>"]`, `ref: <ref of "bvu part K of N">`, `origin:` the
page's origin (for example `https://www.instagram.com`), `tabId:` the tab. One part per
call, in order, each into its own numbered input. Don't batch parts into one call.

If a call fails with a timeout, retry that part once; if it fails again, go back to
step 1 with a smaller `--chunk-mb` and start over from step 3.

### 5. Assemble

Read `assemble.js` and run its whole contents with `javascript_tool`. It checks each
part's size and SHA-256 against the manifest, joins them, and gives the file to the
site. Results:

- `ok: true` — it names the input it used. Go to step 6.
- `step: "verify-parts"` — lists which parts are missing or wrong. Send those parts
  again into the right numbered inputs and rerun assemble.
- `step: "choose-input"` — several inputs could take video; it lists them with an
  `index`. Pick the one in the composer (look at `testid`, `accept`, `inDialog`), change
  the line `const OVERRIDES = {};` near the top of `assemble.js` to
  `const OVERRIDES = { targetIndex: <index> };` (or `{ targetSelector: "<css>" }`) and run
  it again. The parts stay staged, so nothing needs sending again.
- `step: "find-input"` — no upload input on the page yet. Open the site's media dialog
  (step 2) and rerun assemble; the parts are still staged. If the site only takes
  drag-and-drop, set `const OVERRIDES = { mode: "drop", dropSelector: "<css of the drop area>" };`
  and rerun.

### 6. Check, then hand back

Take a screenshot. The site should now show its own preview, crop screen or upload
progress for the video. Wait for its upload or processing to finish (videos can take a
while; take a screenshot every few seconds). Then run `cleanup.js` to remove the pink box.

Fill in what the user asked for (caption etc.), show them the final state, and wait for
their yes before pressing the button that posts or schedules.

### 7. Tidy up

```bash
python3 <skill-dir>/scripts/prepare_parts.py --remove "./big-upload-parts/<video name>"
```

It only deletes folders it made itself.

## If it doesn't work

- **The site shows nothing after assemble said ok.** Some pages only react to a real drop.
  Try drop mode (OVERRIDES, step 5) on the visible "drag here" area. If the site still ignores it, it is
  checking for a real user action: use a fallback below.
- **The page reloaded or navigated during step 4.** The staged parts are gone; start again at step 3.
- **file_upload says the path isn't allowed.** The parts must be in the session's folder,
  not hidden, and not hard-linked. Rerun step 1 with `--out ./big-upload-parts`.
- **Very big files (over about 1 GB).** It works, but the browser tab holds the whole file
  in memory while the site uploads it. Prefer the official API route for multi-GB files.

## Fallbacks

1. **Shrink or cut the video** (costs some quality; no special access needed):
   ```bash
   python3 <skill-dir>/scripts/fit_video.py in.mp4 out.mp4 --max-mb 9.5       # fit under the cap
   python3 <skill-dir>/scripts/fit_video.py in.mov out.mp4 --crf 20            # safe H.264/AAC MP4
   python3 <skill-dir>/scripts/fit_video.py in.mp4 parts/ --segment-seconds 140 # cut into pieces
   ```
   Needs `ffmpeg` (macOS: `brew install ffmpeg`).
2. **Chrome DevTools MCP** (no size limit at all; Chrome reads the file from disk itself):
   Google's `chrome-devtools-mcp` has an `upload_file` tool that takes a local path. With
   Chrome 144+, `npx chrome-devtools-mcp@latest --autoConnect` attaches to the user's
   running Chrome after they turn on remote debugging at `chrome://inspect/#remote-debugging`
   and click Allow. That setup is the user's to do; it gives the agent their whole browser
   profile, so suggest it, don't do it.
3. **A scheduler the user already uses** (AdaptlyPost takes a local file by presigned
   upload; PostEverywhere takes a public link) or the platforms' official APIs.

## Platform limits (check before uploading; they change)

| Platform | Video size | Length | Notes |
|---|---|---|---|
| Instagram Reels / feed | up to 4 GB | Reels commonly up to 3 min from the web (longer rolling out) | 9:16 for Reels |
| LinkedIn (member post) | 75 KB to 5 GB | 3 s to 10 min in the web composer (API: up to 30 min) | MP4 |
| X | 512 MB / 2 min 20 s in older guides; X's own API docs now say up to 8 GB / 20 min for standard accounts | Premium: longer | one video per post |
| Threads | up to 1 GB | up to 5 min | |
