// Helpers for reading the page, shared by the stage and assemble steps.
const bvuPage = (() => {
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
  const isOurs = (el) => !!el.closest("#bvu-staging, [data-bvu-attached]");
  const clean = (t) => (t || "").replace(/[\u200b-\u200d\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim();
  const labels = (el) => [el.getAttribute("aria-label"), el.innerText, el.tagName === "INPUT" ? el.value : ""].map(clean).filter(Boolean);
  const visible = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const CLICKABLE = 'button, [role="button"], [role="menuitem"], a, label, summary, input[type="button"]';
  // Click mode's button: exact label (any case) and/or selector, visible, in the open dialog if there is one.
  const findButtons = (cfg) => {
    const clickable = deepAll(cfg.clickSelector || CLICKABLE).filter((el) => !isOurs(el) && visible(el));
    let buttons = clickable;
    if (cfg.clickText) {
      const want = clean(cfg.clickText).toLowerCase();
      buttons = clickable.filter((el) => labels(el).some((l) => l.toLowerCase() === want));
    }
    buttons = buttons.filter((el) => !buttons.some((other) => other !== el && el.contains(other)));
    const inDialog = buttons.filter((el) => describe(el).inDialog);
    return { clickable, buttons: inDialog.length ? inDialog : buttons };
  };
  return { deepAll, describe, isOurs, labels, visible, findButtons };
})();
