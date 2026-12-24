// Adds one visible file input per part to the current page, so that each part
// can be sent with its own file_upload call (each call stays under the cap).
// Clears anything left from the video before it first.
async function bvuStage(CFG) {
  const ID = "bvu-staging";
  await bvuCleanup();
  // A page that is still building itself wipes the box, so wait for it to settle:
  // loaded, and in click mode with its upload button showing (10 s at most).
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const hasButton = () => { try { return bvuPage.findButtons(CFG).buttons.length > 0; } catch (_) { return true; } };
  const ready = () => document.readyState === "complete" && (CFG.mode !== "click" || hasButton());
  for (const t0 = Date.now(); !ready() && Date.now() - t0 < 10000;) await sleep(100);
  const box = document.createElement("div");
  box.id = ID;
  box.bvuConfig = CFG;   // the short assemble call reads the manifest from here
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Big video upload staging");
  box.style.cssText = [
    "position:fixed", "left:8px", "bottom:8px", "z-index:2147483647",
    "background:#fff", "color:#000", "border:2px solid #f0a",
    "padding:6px", "font:12px/1.4 sans-serif", "max-height:40vh",
    "overflow:auto", "border-radius:6px", "box-shadow:0 2px 8px rgba(0,0,0,.3)"
  ].join(";");
  const title = document.createElement("div");
  title.textContent = `Staging ${CFG.parts.length} parts of ${CFG.name}`;
  box.appendChild(title);
  CFG.parts.forEach((p, i) => {
    const label = document.createElement("label");
    label.style.display = "block";
    label.textContent = `bvu part ${i + 1} of ${CFG.parts.length} (${p.file}) `;
    const input = document.createElement("input");
    input.type = "file";
    input.id = `bvu-part-${i + 1}`;
    input.name = `bvu-part-${i + 1}`;
    input.setAttribute("aria-label", `bvu part ${i + 1} of ${CFG.parts.length}`);
    input.dataset.bvuPart = String(i + 1);
    label.appendChild(input);
    box.appendChild(label);
  });
  // Put it on the page and make sure it stays; no parts are in it yet, so putting it back is safe.
  let stayed = false;
  for (let i = 0; i < 4 && !stayed; i++) {
    (document.body || document.documentElement).appendChild(box);
    await sleep(700);
    stayed = box.isConnected;
  }
  if (!stayed) return { ok: false, step: "stage", problem: "the page keeps removing the staging box; wait until it has finished loading and run this again" };
  const warning = CFG.mode === "click" && !hasButton() ? "the upload button is not showing yet: open the site's upload form before the assemble step. If opening it reloads the page, stage again after that" : undefined;
  return { ok: true, ...(warning && { warning }), video: CFG.name, staged: CFG.parts.length, inputIds: CFG.parts.map((_, i) => `bvu-part-${i + 1}`) };
}
