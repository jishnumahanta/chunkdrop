// big-video-upload: ASSEMBLE step.
// Reads the parts from the staging inputs, checks each part's size and SHA-256
// against the manifest, joins them into one File with the original name and
// type, and hands that File to the site's own upload input (or drop zone).
// Nothing leaves the page: the site uploads the File itself, as if picked by hand.
// Run with javascript_tool after every part has been sent with file_upload.
await (async () => {
  // To change the target without sending the parts again, edit this line, e.g.
  // { targetIndex: 1 } or { targetSelector: "input[data-testid=fileInput]" }
  // or { mode: "drop", dropSelector: "#drop-area" }
  const OVERRIDES = {};
  const CFG = Object.assign(__BVU_CONFIG__, OVERRIDES);
  const STAGING_ID = "bvu-staging";

  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const sha256 = async (blob) => hex(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()));

  // Every element matching a selector, looking into open shadow roots and
  // same-origin iframes too (sites often hide their upload input in either).
  const deepAll = (selector, root = document) => {
    const out = [];
    const walk = (node) => {
      if (!node) return;
      if (node.querySelectorAll) out.push(...node.querySelectorAll(selector));
      const all = node.querySelectorAll ? node.querySelectorAll("*") : [];
      for (const el of all) {
        if (el.shadowRoot) walk(el.shadowRoot);
        if (el.tagName === "IFRAME") {
          try { if (el.contentDocument) walk(el.contentDocument); } catch (_) { /* cross-origin */ }
        }
      }
    };
    walk(root);
    return [...new Set(out)];
  };

  const describe = (el) => ({
    tag: el.tagName.toLowerCase(),
    id: el.id || null,
    name: el.getAttribute("name"),
    accept: el.getAttribute("accept"),
    multiple: !!el.multiple,
    testid: el.getAttribute("data-testid"),
    ariaLabel: el.getAttribute("aria-label"),
    inDialog: !!el.closest('[role="dialog"], dialog, [aria-modal="true"]'),
  });

  // 1. Collect and verify the parts.
  const problems = [];
  const blobs = [];
  for (let i = 0; i < CFG.parts.length; i++) {
    const p = CFG.parts[i];
    const input = document.getElementById(`bvu-part-${i + 1}`);
    if (!input) { problems.push(`part ${i + 1}: staging input missing (run the stage step again)`); continue; }
    const f = input.files && input.files[0];
    if (!f) { problems.push(`part ${i + 1}: not sent yet (${p.file})`); continue; }
    if (f.size !== p.size) { problems.push(`part ${i + 1}: size ${f.size}, expected ${p.size}`); continue; }
    if (CFG.verifyHashes !== false) {
      const h = await sha256(f);
      if (h !== p.sha256) { problems.push(`part ${i + 1}: checksum differs (wrong file in this slot?)`); continue; }
    }
    blobs.push(f);
  }
  if (problems.length) return { ok: false, step: "verify-parts", problems };

  // 2. Join them.
  const file = new File(blobs, CFG.name, { type: CFG.mime, lastModified: Date.now() });
  if (file.size !== CFG.size) return { ok: false, step: "join", problem: `joined size ${file.size}, expected ${CFG.size}` };
  try { window.__bvuFile = file; } catch (_) { /* not needed for a retry */ }

  const dt = new DataTransfer();
  dt.items.add(file);

  // 3a. Drop mode: some sites only take a dragged file on a drop zone.
  if (CFG.mode === "drop") {
    const zone = CFG.dropSelector ? deepAll(CFG.dropSelector)[0] : null;
    if (!zone) return { ok: false, step: "find-drop-zone", problem: `nothing matches ${CFG.dropSelector}` };
    for (const type of ["dragenter", "dragover", "drop"]) {
      zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
    }
    return { ok: true, mode: "drop", target: describe(zone), name: file.name, size: file.size, type: file.type, partsVerified: blobs.length };
  }

  // 3b. Input mode (default): find the site's own file input.
  const inStaging = (el) => !!el.closest(`#${STAGING_ID}`);
  let candidates = deepAll('input[type="file"]').filter((el) => !inStaging(el) && !el.disabled);
  if (CFG.targetSelector) {
    candidates = deepAll(CFG.targetSelector).filter((el) => !inStaging(el));
  } else {
    const takesVideo = (el) => {
      const a = (el.getAttribute("accept") || "").toLowerCase();
      if (!a) return true;
      return a.includes("video") || a.includes("*") || a.includes(".mp4") || a.includes(".mov") ||
        (CFG.mime && a.includes(CFG.mime.toLowerCase()));
    };
    candidates = candidates.filter(takesVideo);
    const inDialog = candidates.filter((el) => describe(el).inDialog);
    if (inDialog.length) candidates = inDialog;
  }
  if (Number.isInteger(CFG.targetIndex)) candidates = candidates[CFG.targetIndex] ? [candidates[CFG.targetIndex]] : [];

  if (candidates.length === 0) {
    return { ok: false, step: "find-input", problem: "no file input that takes video on this page; open the site's upload or media dialog first, or use drop mode" };
  }
  if (candidates.length > 1) {
    return { ok: false, step: "choose-input", problem: "more than one possible input; run again with targetIndex or targetSelector", candidates: candidates.map((el, i) => ({ index: i, ...describe(el) })) };
  }

  const target = candidates[0];
  if (target.tagName !== "INPUT" || target.type !== "file") {
    return { ok: false, step: "find-input", problem: "targetSelector matched something that is not a file input; use drop mode for drop zones", target: describe(target) };
  }
  target.files = dt.files;
  target.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  target.dispatchEvent(new Event("change", { bubbles: true, composed: true }));

  return {
    ok: true,
    mode: "input",
    target: describe(target),
    targetNowHolds: target.files.length ? { name: target.files[0].name, size: target.files[0].size } : null,
    name: file.name, size: file.size, type: file.type,
    partsVerified: blobs.length,
    next: "Take a screenshot: the site should now show its own preview or upload progress for the video.",
  };
})();
