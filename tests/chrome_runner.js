// Automated test of the browser half of ChunkDrop (skill: chunkdrop), in headless Chrome/Chromium.
// It plays the part of Claude in Chrome over the DevTools protocol: runs the snippets the way
// javascript_tool does (top-level await, with a user gesture), puts each part into its staging
// input with DOM.setFileInputFiles, then reads what the self-test "site" received.
// It starts its own browser with a throwaway profile; it never touches a running Chrome.
// Needs Node 22+ and nothing from npm.
//
//   CHROME=/path/to/chrome node chrome_runner.js PARTS_DIR SECOND_PARTS_DIR PDF_PARTS_DIR
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");

const load = (dir) => {
  const d = path.resolve(dir);
  return { manifest: JSON.parse(fs.readFileSync(path.join(d, "manifest.json"), "utf8")), js: (n) => fs.readFileSync(path.join(d, n), "utf8") };
};
const [A, B, DOC] = process.argv.slice(2).map(load);
const pageUrl = pathToFileURL(fs.realpathSync(path.join(__dirname, "selftest.html"))).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Same edit the skill tells Claude to make: fill in the OVERRIDES line.
const withOverrides = (code, patch) => {
  if (!patch) return code;
  if (!code.includes("const OVERRIDES = {};")) throw new Error("no OVERRIDES line");
  return code.replace("const OVERRIDES = {};", `const OVERRIDES = ${JSON.stringify(patch)};`);
};

// What prepare_parts.py writes with --mode click: the same manifest plus these fields.
const withMode = (code, patch) => {
  const out = code.replace('"mode": "input"', JSON.stringify(patch).slice(1, -1));
  if (out === code) throw new Error("no mode in the manifest");
  return out;
};

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("cannot reach the browser")); });
  let id = 0;
  const waiting = new Map(), listeners = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.rej(new Error(`${w.method}: ${d.error.message}`)) : w.res(d.result); }
    else listeners.forEach((fn) => fn(d));
  };
  return {
    on: (fn) => listeners.push(fn),
    send: (method, params = {}, sessionId) => new Promise((res, rej) => { waiting.set(++id, { res, rej, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); }),
  };
}

class Tab {
  static async open(cdp, layout) {
    const t = new Tab();
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", newWindow: true }   /* Chrome puts off video in background tabs */);
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    t.send = (m, p) => cdp.send(m, p, sessionId);
    t.close = () => cdp.send("Target.closeTarget", { targetId });
    t.pickers = 0;   // times the page got the system file picker to open
    cdp.on((e) => { if (e.sessionId === sessionId && e.method === "Page.fileChooserOpened") t.pickers++; });
    await t.send("Page.enable");
    await t.send("Page.setInterceptFileChooserDialog", { enabled: true });
    await t.send("Page.navigate", { url: pageUrl + (layout ? `#layout=${layout}` : "") });
    await t.ready();
    return t;
  }
  async reload() {
    await this.run("window.__old = true");
    await this.send("Page.reload");
    while (await this.run("!!window.__old").catch(() => true)) await sleep(50);
    await this.ready();
  }
  async ready() {
    const t = this;
    while (!(await t.run(`document.readyState === "complete" && !!document.getElementById("result")`))) await sleep(50);
    await t.run(`window.__before = ["click", "showPicker"].map((n) => HTMLInputElement.prototype[n]);
      window.__beforeOwn = Object.getOwnPropertyNames(HTMLInputElement.prototype).join(); true`);
  }
  async run(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, replMode: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async sendParts(video, order) {
    const { root } = await this.send("DOM.getDocument", { depth: 0 });
    for (const [slot, partNo] of (order || video.manifest.parts.map((_, i) => i + 1)).entries()) {
      if (partNo === null) continue;
      const { nodeId } = await this.send("DOM.querySelector", { nodeId: root.nodeId, selector: `#bvu-part-${slot + 1}` });
      if (!nodeId) throw new Error(`no staging input ${slot + 1}`);
      await this.send("DOM.setFileInputFiles", { nodeId, files: [video.manifest.parts[partNo - 1].path] });
    }
  }
  async received(count = 1) {
    for (const t0 = Date.now(); Date.now() - t0 < 30000; await sleep(100)) {
      const r = await this.run(`({ ...document.getElementById("result").dataset, text: document.getElementById("result").textContent })`);
      if (Number(r.count) >= count) return r;
    }
    return {};
  }
  // The prototype must be exactly as it was, by identity and by its own property names.
  overrideGone() {
    return this.run(`["click", "showPicker"].every((n, i) => HTMLInputElement.prototype[n] === window.__before[i]) &&
      Object.getOwnPropertyNames(HTMLInputElement.prototype).join() === window.__beforeOwn && !("__bvuClicking" in window)`);
  }
  leftovers() { return this.run(`document.querySelectorAll("#bvu-staging, [data-bvu-attached]").length`); }
}

const sameFile = (site, v) => site.sha256 === v.manifest.sha256 && site.name === v.manifest.name && !/could not decode|no metadata/.test(site.text);

async function main(cdp) {
  // Cases don't share anything, so six run at once, each in its own window.
  const cases = [];
  const check = (scenario, layout, body) => { cases.push(() => runCase(scenario, layout, body)); };
  const runCase = async (scenario, layout, body) => {
    const t0 = Date.now();
    let tab, checks = {}, error;
    try {
      tab = await Tab.open(cdp, layout);
      checks = await body(tab);
      checks["click override gone"] = await tab.overrideGone();
    } catch (e) { error = String(e.stack || e); }
    const failed = Object.keys(checks).filter((k) => checks[k] !== true);
    const result = { scenario, pass: !error && failed.length === 0, ms: Date.now() - t0, ...(failed.length && { failed }), ...(error && { error }) };
    if (tab) await tab.close();
    return result;
  };

  // Stage, send, assemble, clean up. `want` is a step name for a refusal, or true.
  const one = (scenario, { layout, patch, order, want = true, how, also }) => check(scenario, layout, async (tab) => {
    await tab.run(A.js("stage.js"));
    await tab.sendParts(A, order);
    const res = await tab.run(withOverrides(A.js("assemble.js"), patch));
    const checks = {};
    if (want === true) {
      const site = res.ok ? await tab.received() : {};
      checks[`assemble ok (${JSON.stringify(res).slice(0, 300)})`] = res.ok === true;
      checks[`site got the identical, playable file (${String(site.text).replace(/\n/g, " | ")})`] = res.ok && sameFile(site, A);
      checks["result says it was delivered intact"] = res.delivered?.intact === true && res.delivered.sha256 === A.manifest.sha256;
      checks["site got it once"] = site.count === "1";
      if (how) checks[`arrived via ${how} (was ${site.how})`] = site.how === how;
    } else {
      checks[`refused at ${want} (${JSON.stringify(res).slice(0, 300)})`] = res.ok === false && res.step === want;
      checks["site got nothing"] = await tab.run(`document.getElementById("result").textContent === "nothing yet"`);
    }
    checks["no system picker opened"] = tab.pickers === 0;
    if (also) Object.assign(checks, await also(tab, res));
    await tab.run(A.js("cleanup.js"));
    checks["nothing left after cleanup"] = (await tab.leftovers()) === 0;
    return checks;
  });

  const n = A.manifest.parts.length;
  const seq = A.manifest.parts.map((_, i) => i + 1);
  await one("auto-detect input in dialog, decoy image input present", { how: "input#site-upload" });
  await one("input inside an open shadow root", { layout: "shadow" });
  await one("drop mode on a drop zone", { patch: { mode: "drop", dropSelector: "#drop" }, how: "drop" });
  await one("explicit targetSelector", { patch: { targetSelector: "[data-testid=fileInput]" } });
  await one("two video inputs, no dialog: must ask which", { layout: "two-inputs", want: "choose-input" });
  await one("two video inputs, targetIndex 1", { layout: "two-inputs", patch: { targetIndex: 1 } });
  await one("last part not sent: must refuse", { order: seq.map((k) => (k === n ? null : k)), want: "verify-parts" });
  if (n >= 3) await one("parts 2 and 3 swapped: must refuse", { order: seq.map((k) => ({ 2: 3, 3: 2 }[k] || k)), want: "verify-parts" });

  const click = { mode: "click", clickText: "Add video" };
  await one("click: input made on click, never attached, site listens on the input", {
    layout: "click-own", patch: click, how: "own listener",
    also: async (tab, res) => {
      const attached = res.attachedByUs === true && (await tab.leftovers()) === 2;
      await tab.run(`document.getElementById("add").click(); true`);
      await sleep(300);
      return { "input attached by us": attached, "afterwards the site's button opens the real picker again": tab.pickers === 1 };
    },
  });
  await one("click: same, site listens on the document", { layout: "click-delegated", patch: click });
  await one("click: site reuses one input, assemble run again without cleanup", {
    layout: "click-reuse", patch: click,
    also: async (tab) => {
      const again = await tab.run(withOverrides(A.js("assemble.js"), click));
      return { [`second run ok (${JSON.stringify(again).slice(0, 200)})`]: again.ok === true && sameFile(await tab.received(2), A) };
    },
  });
  await one("click: input appears 0.8 s after the click", { layout: "click-late", patch: click });
  await one("click: site uses showPicker()", { layout: "click-picker", patch: click });
  await one("click: button is a <label> around the input", { layout: "click-label", patch: click, how: "input#in-label" });
  await one("click: input was on the page already, stays where it is", {
    patch: { mode: "click", clickText: "select from computer" }, how: "input#site-upload",
    also: async (tab, res) => {
      await tab.run(A.js("cleanup.js"));
      return { "not attached by us": res.attachedByUs === false, "cleanup keeps the site's input": await tab.run(`!!document.getElementById("site-upload")`) };
    },
  });
  await one("click: by clickSelector", { layout: "click-delegated", patch: { mode: "click", clickSelector: "#add" } });
  await one("click: photo input and video input opened, picks the video one", { layout: "click-image-and-video", patch: click });
  await one("click: button opens nothing: must say so", { layout: "click-nothing", patch: { ...click, clickWaitMs: 500 }, want: "capture-input" });
  await one("click: input takes images only: must refuse", { layout: "click-image", patch: click, want: "accept" });
  await one("click: two video inputs opened: must ask which", { layout: "click-two", patch: click, want: "choose-input" });
  await one("click: two buttons with that label: must ask, not click", { layout: "click-two-buttons", patch: click, want: "choose-button" });
  await one("click: no such button: must refuse", { layout: "click-own", patch: { mode: "click", clickText: "Add vid" }, want: "find-button" });
  await one("click: the click itself throws", { layout: "click-throws", patch: click, want: "click-button" });
  await one("click: last part not sent: must refuse before clicking", { layout: "click-own", patch: click, order: seq.map((k) => (k === n ? null : k)), want: "verify-parts" });
  await one("input mode on such a page: must point to click mode", {
    layout: "click-own", want: "find-input", also: async (_, res) => ({ "message names click mode": /mode: "click"/.test(res.problem) }),
  });
  await check("click: two assemble calls at once: second refused, override still removed", "click-late", async (tab) => {
    await tab.run(A.js("install.js"));
    await tab.run(A.js("stage.call.js"));
    await tab.sendParts(A);
    const r = await tab.run(`await Promise.all([1, 2].map(() => window.__chunkdrop.assembleStaged("${A.manifest.sha256}", ${JSON.stringify(click)})))`);
    return { "one ok, one busy": r.filter((x) => x.ok).length === 1 && r.filter((x) => x.step === "busy").length === 1 };
  });

  for (const [layout, what, install] of [["click-own", "a new input each time", "install.js"], ["click-reuse", "one input reused", "install.click.js"]])
  await check(`short calls: 6 videos in a row on one page, one ${install}, ${what}`, layout, async (tab) => {
    const checks = {};
    checks["refused before install"] = (await tab.run(A.js("stage.call.js"))).step === "install";
    await tab.run(A.js(install));
    for (let i = 1; i <= 6; i++) {
      const [v, other] = i % 2 ? [A, B] : [B, A];
      await tab.run(v.js("stage.call.js"));
      await tab.sendParts(v);
      if (i === 1) checks["call left over from another video refused"] = (await tab.run(withOverrides(other.js("assemble.call.js"), click))).step === "wrong-video";
      const res = await tab.run(withOverrides(v.js("assemble.call.js"), click));
      const site = res.ok ? await tab.received(i) : {};
      checks[`video ${i} identical`] = res.ok === true && sameFile(site, v) && site.count === String(i);
      // Skip one cleanup on purpose: the next stage call must clear the leftovers itself.
      if (i !== 3) { await tab.run(v.js("cleanup.call.js")); checks[`video ${i} cleaned`] = (await tab.leftovers()) === 0; }
      checks[`override gone after video ${i}`] = await tab.overrideGone();
    }
    checks["no system picker opened"] = tab.pickers === 0;
    return checks;
  });

  await check("short calls: page reloads after every video, install.click.js each time", "click-own", async (tab) => {
    const checks = {};
    for (let i = 1; i <= 4; i++) {
      const v = i % 2 ? A : B;
      if (i > 1) {
        await tab.reload();
        checks[`reload ${i} lost the functions`] = (await tab.run(v.js("stage.call.js"))).step === "install";
      }
      await tab.run(v.js("install.click.js"));
      await tab.run(v.js("stage.call.js"));
      await tab.sendParts(v);
      const res = await tab.run(withOverrides(v.js("assemble.call.js"), click));
      checks[`video ${i} identical`] = res.ok === true && sameFile(await tab.received(), v);
      await tab.run(v.js("cleanup.call.js"));
      checks[`video ${i} cleaned, override gone`] = (await tab.leftovers()) === 0 && (await tab.overrideGone());
    }
    checks["no system picker opened"] = tab.pickers === 0;
    return checks;
  });
  await check("install.click.js refuses other modes", "", async (tab) => {
    await tab.run(A.js("install.click.js"));
    await tab.run(A.js("stage.call.js"));
    await tab.sendParts(A);
    const plain = await tab.run(A.js("assemble.call.js"));
    const drop = await tab.run(withOverrides(A.js("assemble.call.js"), { mode: "drop", dropSelector: "#drop" }));
    return { "input mode refused": plain.step === "config" && /install\.js/.test(plain.problem), "drop mode refused": drop.step === "config" };
  });
  await check("stage waits for a page that is still loading", "click-slow", async (tab) => {
    const staged = await tab.run(withMode(A.js("stage.js"), click));
    const early = staged.ok === true && !staged.warning && (await tab.leftovers()) === 1;
    await tab.sendParts(A);
    const res = await tab.run(withOverrides(A.js("assemble.js"), click));
    return { "staged after the button showed": early, "file arrived": res.ok === true && sameFile(await tab.received(), A) };
  });
  await check("stage puts the box back when the page removes it once", "&wipe=1", async (tab) => {
    const staged = await tab.run(A.js("stage.js"));
    return { "box is there": staged.ok === true && (await tab.leftovers()) === 1 };
  });
  await check("stage says so when the page keeps removing the box", "&wipe=99", async (tab) => {
    const staged = await tab.run(A.js("stage.js"));
    return { "refused at stage": staged.ok === false && staged.step === "stage" };
  });
  await one("input takes images only (image/*): must refuse a video", { layout: "&accept=image/*", want: "find-input" });
  await check("a document, not a video", "&accept=.pdf", async (tab) => {
    await tab.run(DOC.js("stage.js"));
    await tab.sendParts(DOC);
    const res = await tab.run(DOC.js("assemble.js"));
    const site = res.ok ? await tab.received() : {};
    return { "identical pdf arrived": site.sha256 === DOC.manifest.sha256 && /type: application\/pdf/.test(site.text) };
  });

  const results = [];
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < cases.length) { const i = next++; results[i] = await cases[i](); }
  }));
  return results;
}

(async () => {
  if (!DOC) throw new Error("usage: CHROME=... node chrome_runner.js PARTS_DIR SECOND_PARTS_DIR PDF_PARTS_DIR");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "chunkdrop-test-"));
  const args = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"];
  if (process.platform === "linux") args.push("--no-sandbox");
  const chrome = spawn(process.env.CHROME, args, { stdio: "ignore" });
  chrome.on("error", (e) => { console.error(`cannot start CHROME: ${e.message}`); process.exit(2); });
  let code = 1;
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    for (let i = 0; !fs.existsSync(portFile) || fs.readFileSync(portFile, "utf8").split("\n").length < 2; i++) {
      if (i > 150) throw new Error("browser did not start within 15 s");
      await sleep(100);
    }
    const [port, wsPath] = fs.readFileSync(portFile, "utf8").trim().split("\n");
    const cdp = await connect(`ws://127.0.0.1:${port}${wsPath}`);
    const { product } = await cdp.send("Browser.getVersion");
    const results = await main(cdp);
    const passed = results.filter((r) => r.pass).length;
    for (const r of results) console.log(`${r.pass ? "PASS" : "FAIL"}  ${r.scenario} (${r.ms} ms)${r.failed ? "\n      " + r.failed.join("\n      ") : ""}${r.error ? "\n      " + r.error : ""}`);
    console.log(`${passed} of ${results.length} passed in ${product}; ${A.manifest.name}: ${A.manifest.size} bytes, ${A.manifest.parts.length} parts`);
    code = passed === results.length ? 0 : 1;
  } catch (e) { console.error(e); }
  chrome.once("exit", () => { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); process.exit(code); });
  chrome.kill();
})();
