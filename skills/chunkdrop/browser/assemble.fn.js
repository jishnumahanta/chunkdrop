// Reads the parts from the staging inputs, checks each part's size and SHA-256
// against the manifest, joins them into one File with the original name and
// type, and hands that File to the site's own upload input (or drop zone).
// Nothing leaves the page: the site uploads the File itself, as if picked by hand.
async function bvuAssemble(BASE, OVERRIDES = {}) {
  const CFG = Object.assign({}, BASE, OVERRIDES);
  if (!["input", "click", "drop"].includes(CFG.mode)) {
    return { ok: false, step: "config", problem: `unknown mode ${CFG.mode}; use input, click or drop` };
  }
  if (CFG.mode === "click" && !CFG.clickText && !CFG.clickSelector) {
    return { ok: false, step: "config", problem: "click mode needs clickText or clickSelector" };
  }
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

  // <not-click>  (install.click.js leaves out the blocks marked like this)
  // 3a. Drop mode: some sites only take a dragged file on a drop zone.
  if (CFG.mode === "drop") {
    const zone = CFG.dropSelector ? deepAll(CFG.dropSelector)[0] : null;
    if (!zone) return { ok: false, step: "find-drop-zone", problem: `nothing matches ${CFG.dropSelector}` };
    for (const type of ["dragenter", "dragover", "drop"]) {
      zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }));
    }
    return { ok: true, mode: "drop", target: describe(zone), name: file.name, size: file.size, type: file.type, partsVerified: blobs.length };
  }

  // </not-click>
  const inStaging = (el) => !!el.closest(`#${STAGING_ID}, [data-bvu-attached]`);

  // Hands the File to an input, the way a browser does after the user picks one.
  const give = (target, extra) => {
    target.files = dt.files;
    target.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    target.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
    return {
      ok: true,
      mode: CFG.mode,
      ...extra,
      target: describe(target),
      targetNowHolds: target.files.length ? { name: target.files[0].name, size: target.files[0].size } : null,
      name: file.name, size: file.size, type: file.type,
      partsVerified: blobs.length,
      next: "Take a screenshot: the site should now show its own preview or upload progress for the video.",
    };
  };

  // 3b. Click mode: the site makes its file input only when its upload button is
  // clicked. Click that button from here while file inputs are kept from opening
  // the system picker, and use the input the site tried to open.
  if (CFG.mode === "click") {
    const clean = (t) => (t || "").replace(/[\u200b-\u200d\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
    const labels = (el) => [el.getAttribute("aria-label"), el.innerText, el.tagName === "INPUT" ? el.value : ""].map(clean).filter(Boolean);
    const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    const buttonInfo = (el, i) => ({ index: i, ...describe(el), label: (labels(el)[0] || "").slice(0, 80) });
    const CLICKABLE = 'button, [role="button"], [role="menuitem"], a, label, summary, input[type="button"]';

    // The button: exact label (any case) and/or selector, visible, exactly one.
    let clickable;
    try {
      clickable = deepAll(CFG.clickSelector || CLICKABLE).filter((el) => !inStaging(el) && visible(el));
    } catch (e) {
      return { ok: false, step: "find-button", problem: `bad clickSelector: ${e.message}` };
    }
    let buttons = clickable;
    if (CFG.clickText) {
      const want = clean(CFG.clickText).toLowerCase();
      buttons = clickable.filter((el) => labels(el).some((l) => l.toLowerCase() === want));
    }
    buttons = buttons.filter((el) => !buttons.some((other) => other !== el && el.contains(other)));
    const inDialog = buttons.filter((el) => describe(el).inDialog);
    if (inDialog.length) buttons = inDialog;
    if (Number.isInteger(CFG.clickIndex)) buttons = buttons[CFG.clickIndex] ? [buttons[CFG.clickIndex]] : [];
    const asked = [CFG.clickSelector, CFG.clickText && `"${CFG.clickText}"`].filter(Boolean).join(" with label ");
    if (buttons.length === 0) {
      return { ok: false, step: "find-button", problem: `no visible button matches ${asked}; nothing was clicked`, visibleButtons: clickable.slice(0, 30).map((el) => (labels(el)[0] || "").slice(0, 60)).filter(Boolean) };
    }
    if (buttons.length > 1) {
      return { ok: false, step: "choose-button", problem: `several buttons match ${asked}; nothing was clicked. Run again with clickIndex or clickSelector`, candidates: buttons.map(buttonInfo) };
    }
    const button = buttons[0];
    if (button.disabled || button.getAttribute("aria-disabled") === "true") {
      return { ok: false, step: "find-button", problem: "the button is disabled; nothing was clicked", button: buttonInfo(button, 0) };
    }
    // Two runs at once could restore each other's override in the wrong order.
    if (window.__bvuClicking) return { ok: false, step: "busy", problem: "another assemble call is still clicking on this page; wait a few seconds and run again" };

    const captured = new Set();
    const isFileInput = (el) => !!el && el.tagName === "INPUT" && el.type === "file";
    const undo = [];
    let active = true, clickError = null;
    window.__bvuClicking = true;
    try {
      for (const win of new Set([window, button.ownerDocument.defaultView])) {
        const proto = win.HTMLInputElement.prototype;
        for (const name of ["click", "showPicker"]) {
          const own = Object.getOwnPropertyDescriptor(proto, name);
          const original = proto[name];
          if (!original) continue;
          undo.push(() => { if (own) Object.defineProperty(proto, name, own); else delete proto[name]; });
          Object.defineProperty(proto, name, {
            configurable: true, writable: true, enumerable: own ? own.enumerable : true,
            value: function (...args) {
              if (active && isFileInput(this)) { captured.add(this); return undefined; }
              return original.apply(this, args);
            },
          });
        }
        // An input opened through its <label> never goes through click().
        const onClick = (e) => {
          const el = e.composedPath()[0];
          if (isFileInput(el)) { e.preventDefault(); captured.add(el); }
        };
        win.addEventListener("click", onClick, true);
        undo.push(() => win.removeEventListener("click", onClick, true));
      }
      const waitMs = Number.isFinite(CFG.clickWaitMs) ? CFG.clickWaitMs : 3000;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const t0 = Date.now();
      button.click();
      while (!captured.size && Date.now() - t0 < waitMs) await sleep(50);
      if (captured.size) await sleep(300);   // a second input would show up now
    } catch (e) {
      clickError = String((e && e.message) || e);
    } finally {
      active = false;
      for (const fn of undo.reverse()) { try { fn(); } catch (_) {} }
      delete window.__bvuClicking;
    }

    const clicked = buttonInfo(button, 0).label || describe(button);
    if (clickError) return { ok: false, step: "click-button", problem: `clicking the button failed: ${clickError}`, clicked };
    // An input we attached for an earlier video is fine here: some sites open the same one again.
    const all = [...captured].filter((el) => !el.closest(`#${STAGING_ID}`));
    if (all.length === 0) {
      return { ok: false, step: "capture-input", problem: "the button was clicked but the site opened no file input. Take a screenshot: it may have opened a menu (run again with the menu item's label as clickText), the page may still be loading, or the site may only react to a real click", clicked };
    }
    // Same rules as the browser's own picker: .ext, type/*, exact type; empty takes anything.
    const accepts = (el) => {
      const tokens = (el.getAttribute("accept") || "").toLowerCase().split(",").map((t) => t.trim()).filter((t) => t.startsWith(".") || t.includes("/"));
      const mime = file.type.toLowerCase(), name = file.name.toLowerCase();
      return !tokens.length || tokens.some((t) => t === "*/*" || t === mime ||
        (t.startsWith(".") && name.endsWith(t)) || (t.endsWith("/*") && mime.startsWith(t.slice(0, -1))));
    };
    let usable = all.filter((el) => accepts(el) && !el.webkitdirectory);
    if (usable.length === 0) {
      return { ok: false, step: "accept", problem: `the site's input does not take ${file.type} (${file.name})`, clicked, candidates: all.map((el, i) => ({ index: i, ...describe(el) })) };
    }
    const found = usable;
    if (Number.isInteger(CFG.targetIndex)) usable = usable[CFG.targetIndex] ? [usable[CFG.targetIndex]] : [];
    if (usable.length !== 1) {
      return { ok: false, step: "choose-input", problem: "the click opened more than one possible input; run again with targetIndex", clicked, candidates: found.map((el, i) => ({ index: i, ...describe(el) })) };
    }
    const target = usable[0];
    const attach = !target.isConnected;
    if (attach) {
      // Sites that listen higher up the page only hear events from an attached input.
      const doc = target.ownerDocument.defaultView ? target.ownerDocument : document;
      const top = target.getRootNode({ composed: true });
      const holder = doc.createElement("div");
      holder.setAttribute("data-bvu-attached", "1");
      holder.style.display = "none";
      holder.appendChild(top.nodeType === 1 ? top : target);
      doc.body.appendChild(holder);
      (window.__bvuAttached = window.__bvuAttached || []).push(holder);
    }
    return give(target, { clicked, attachedByUs: attach });
  }

  // <not-click>
  // 3c. Input mode (default): find the site's own file input.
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
    return { ok: false, step: "find-input", problem: "no file input that takes video on this page; open the site's upload or media dialog first. If the site only makes its input when its upload button is clicked (Meta Business Suite does), run again with { mode: \"click\", clickText: \"<button label>\" }; for a drag-and-drop area use drop mode" };
  }
  if (candidates.length > 1) {
    return { ok: false, step: "choose-input", problem: "more than one possible input; run again with targetIndex or targetSelector", candidates: candidates.map((el, i) => ({ index: i, ...describe(el) })) };
  }

  const target = candidates[0];
  if (target.tagName !== "INPUT" || target.type !== "file") {
    return { ok: false, step: "find-input", problem: "targetSelector matched something that is not a file input; use drop mode for drop zones", target: describe(target) };
  }
  return give(target);
  // </not-click>
}
