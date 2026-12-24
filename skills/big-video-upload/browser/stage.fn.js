// Adds one visible file input per part to the current page, so that each part
// can be sent with its own file_upload call (each call stays under the cap).
// Clears anything left from the video before it first.
async function bvuStage(CFG) {
  const ID = "bvu-staging";
  await bvuCleanup();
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
  (document.body || document.documentElement).appendChild(box);
  return { ok: true, video: CFG.name, staged: CFG.parts.length, inputIds: CFG.parts.map((_, i) => `bvu-part-${i + 1}`) };
}
