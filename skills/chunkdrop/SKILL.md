---
name: chunkdrop
description: Upload a video (or any file) larger than Claude in Chrome's file_upload cap (10 MB per call in Claude Code on a computer, 3.8 MB in cloud sessions) into a web page's upload box, such as Instagram, LinkedIn, X, Threads, YouTube or any site with a file picker. Splits the file into parts under the cap, sends each part with its own file_upload call into temporary inputs on the page, checks every part's checksum, rebuilds the original file inside the page and hands it to the site's own upload input, so the site uploads the full-quality original itself. Use it whenever file_upload refuses a file as too big ("total upload size would exceed 10 MB"), times out on a big video, or the user asks to upload a large video through the browser. Includes an ffmpeg fallback to shrink or cut a video.
---

# ChunkDrop: big video upload through Claude in Chrome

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
  permission rule denies the `javascript_tool` call for any of the snippets, stop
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

- Several videos: list them all in one call; each gets its own parts folder.
- `--chunk-mb 8` is right for Claude Code / Claude desktop on a computer (cap 10 MB).
- If the site makes its file input only when its upload button is clicked (Meta Business
  Suite's reel form), add `--mode click --click-text "Add video"`, with the button's exact
  label. If you don't know yet, leave it out: step 5 tells you, and nothing is sent twice.
- Use `--chunk-mb 3.5` in a cloud session whose file_upload description says 3.8 MB.
- If a part upload times out or the extension disconnects ("did not respond in time",
  "connection was lost"), run it again with `--chunk-mb 4`, then `--chunk-mb 1`. Some
  extension builds time out on large single messages (GitHub issue #118543). Smaller
  parts mean more calls (a 200 MB video is 25 calls at 8 MiB, 200 at 1 MiB), so tell the
  user if it will take many calls.

It prints the video's checksum, the part paths, and writes into
`./big-upload-parts/<video name>/`: the parts, `manifest.json`, and ready-to-run browser
snippets with the manifest already filled in: `stage.js`, `assemble.js`, `cleanup.js`
(complete, for one video) and `install.js` with `stage.call.js`, `assemble.call.js`,
`cleanup.call.js` (short, for several; see "Several videos in a row"). If it warns the folder is outside the current folder, rerun with `--out`
pointing inside the session folder.

### 2. Open the site's upload dialog

In the user's Chrome, open the site and get to the point where the site would let you
pick a file, but do **not** click the "Select from computer" / media button itself
(that opens the operating system's file picker, which you can't use). This holds for
click mode too: there the assemble step clicks the button itself, while it keeps the
picker from opening. Where the upload input lives:

| Site | How to get there | Its input (for reference) |
|---|---|---|
| Instagram (instagram.com) | Click **Create** (+) then **Post** or **Reel**; the dialog says "Drag photos and videos here" | hidden `input[type=file]` inside the dialog |
| X (x.com) | Home composer or the **Post** button | `input[data-testid="fileInput"]` |
| LinkedIn | **Start a post**, then the media (photo/video) icon so the media dialog opens | `input[type=file]` in that dialog |
| Threads (threads.com) | **New thread** / the composer | `input[type=file]` in the composer |
| Meta Business Suite, reel form (business.facebook.com) | Open the form for a new reel; stop when the **Add video** button shows | none until **Add video** (`[role=button]`) is clicked, then one that is never put on the page: use click mode with `clickText: "Add video"` |

Tested for real on Meta Business Suite only: with the Claude in Chrome extension, a 29.6 MB
video went over in 4 parts, passed the checks and joined, and the reel form accepted it and
uploaded to 100% when the click technique was done by hand. A second reel (33.1 MB, 4 parts)
went through with click mode's own code: it clicked, attached, uploaded to 100%, cleaned up,
and the reel was scheduled. That run used a hand-trimmed copy of `install.js` (comments and the
other modes removed), so the files as generated have only run on the self-test.

Sites change their pages often; the assemble step finds the input by itself, so the
table is a guide, not a contract.

### 3. Stage

It waits up to 10 seconds for the page to finish loading (in click mode, for the upload
button to show) and puts the box back if the page wipes it, as Meta Business Suite did while
loading. `step: "stage"` means the page kept removing it: take a screenshot, then run it again.
A `warning` means the upload button isn't there yet: open the form first.

Read `stage.js` and run its whole contents with `javascript_tool` in that tab. It adds a
small pink box at the bottom left with one file input per part, labelled
`bvu part 1 of N`, `bvu part 2 of N`, ... It returns `{ staged: N }`.

### 4. Send the parts

Get the refs of the staging inputs with `find` ("bvu part file inputs") or
`read_page` with `filter: "interactive"`. Then, for K = 1..N, call `file_upload` once per
part: `paths: ["<path of part K>"]`, `ref: <ref of "bvu part K of N">`, `origin:` the
page's origin (for example `https://www.instagram.com`), `tabId:` the tab. One part per
call, in order, each into its own numbered input. Don't batch parts into one call, and don't
put the calls in one `browser_batch`: its uploads are counted together against the cap.

If a call fails with a timeout, retry that part once; if it fails again, go back to
step 1 with a smaller `--chunk-mb` and start over from step 3.

### 5. Assemble

Read `assemble.js` and run its whole contents with `javascript_tool`. It checks each
part's size and SHA-256 against the manifest, joins them, and gives the file to the
site. Results:

- `ok: true` — it names the input it used. `delivered.intact: true` means every part matched
  its SHA-256 and the page was handed the exact original, so anything that goes wrong after
  this is on the site's side. Go to step 6.
- `step: "verify-parts"` — lists which parts are missing or wrong. Send those parts
  again into the right numbered inputs and rerun assemble.
- `step: "choose-input"` — several inputs could take video; it lists them with an
  `index`. Pick the one in the composer (look at `testid`, `accept`, `inDialog`), change
  the line `const OVERRIDES = {};` near the top of `assemble.js` to
  `const OVERRIDES = { targetIndex: <index> };` (or `{ targetSelector: "<css>" }`) and run
  it again. The parts stay staged, so nothing needs sending again.
- `step: "find-input"` — no upload input that takes this file type on the page yet. Open the site's media dialog
  (step 2) and rerun assemble; the parts are still staged. If the dialog is open and there
  is still no input, the site makes one only on click: set
  `const OVERRIDES = { mode: "click", clickText: "Add video" };` (the button's exact label, any
  case) or `{ mode: "click", clickSelector: "<css>" }` and rerun. If the site only takes
  drag-and-drop, set `const OVERRIDES = { mode: "drop", dropSelector: "<css of the drop area>" };`
  and rerun.

Click mode clicks that one button from the page. For up to 3 seconds (`clickWaitMs`) file
inputs are caught instead of opening the system picker, then the page's own behaviour is
put back, also after an error. Its extra results; the parts stay staged in all of them:

- `step: "find-button"` — no visible, enabled button matches, and nothing was clicked. It lists the
  labels it can see. Fix `clickText`, or open the right form first.
- `step: "choose-button"` — several match and nothing was clicked. Add `clickIndex` from the list.
- `step: "capture-input"` — clicked, but no file input was opened. Take a screenshot. If a
  menu opened, rerun with the menu item's label as `clickText`.
- `step: "choose-input"` — the click opened several inputs that take this file. Rerun with
  `targetIndex` from the list.
- `step: "accept"` — the site's input doesn't take this file type. Don't force it; tell the user.
- `step: "click-button"` or `"busy"` — the click failed, or another assemble call is still
  running. Take a screenshot before trying once more.

### 6. Check, then hand back

Take a screenshot. The site should now show its own preview, crop screen or upload
progress for the video. Wait for its upload or processing to finish (videos can take a
while; take a screenshot every few seconds). Then run `cleanup.js` to remove the pink box and any
input that click mode added.

ChunkDrop only delivers the file. If you fill in a caption or other text by script, click
outside the box afterwards with a real click, then check the site's own preview or saved
post, not the text box: Meta Business Suite showed pasted captions but had not saved them
until such a click.

Fill in what the user asked for (caption etc.), show them the final state, and wait for
their yes before pressing the button that posts or schedules.

### 7. Tidy up

```bash
python3 <skill-dir>/scripts/prepare_parts.py --remove "./big-upload-parts/<video name>"
```

It only deletes folders it made itself.

## Several videos in a row

`stage.js` and `assemble.js` are about 23 KB together, a lot to paste for every video. For several videos, run
`install.js` (from any of the parts folders) once per page load, then use the short files for each video in
the same steps: `stage.call.js` (step 3), `assemble.call.js` (step 5, same `OVERRIDES` line)
and `cleanup.call.js` (step 6). Together they are about 2 KB for a 30 MB video, and every size and checksum
check is the same.

For click mode run `install.click.js` instead: the same code without the other modes and the
comments, about 13 KB instead of 19. It matters where the page reloads after every video, as Meta Business
Suite does after **Done**: there, install again for each one.

- `step: "install"` — the page was reloaded or is another tab. Run `install.js` again. If it
  happened after the parts were sent, they are gone too: go back to step 3.
- `step: "wrong-video"` — this call belongs to another video than the one staged. Use the
  file from the staged video's own folder.
- Sites limit uploads. Meta Business Suite refused new ones after 12 reels in one day; the
  exact limit, and how long it lasts, are not known. Tell the user before a big batch, and
  plan to spread it over days.
- Finish one video (step 6, with the user's yes) before staging the next in the same tab.
- The short files are for less typing only. If a permission check denies `install.js` or a
  short call, stop as the rules say; don't switch to the other form to get past it.

## If it doesn't work

- **The site shows nothing after assemble said ok.** Some pages only react to a real drop.
  Try drop mode (OVERRIDES, step 5) on the visible "drag here" area. If the site still ignores it, it is
  checking for a real user action: use a fallback below.
- **The upload stays at 0% after assemble said ok.** This can be the site's own limit, not a
  broken file. Look at the site's answer to its upload-start request with
  `read_network_requests` (Meta's was error 1390008, "You can't use this feature at the
  moment"). If it is a limit, stop, tell the user and try again later. Never retry in a
  loop, and never try to get around it.
- **The page reloaded or navigated during step 4.** The staged parts are gone; start again at step 3
  (with `install.js` first if you use the short files).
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
