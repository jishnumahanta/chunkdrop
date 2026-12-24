// Automated test of the browser half of ChunkDrop (skill: big-video-upload), in Electron (Chromium).
// It plays the part of Claude in Chrome: runs stage.js, puts each part into its
// staging input through the DevTools protocol (DOM.setFileInputFiles, the same
// way a browser gets a file from disk), runs assemble.js, then reads what the
// self-test "site" received.
//
//   xvfb-run electron --no-sandbox electron_runner.js PARTS_DIR [PARTS_DIR_DROP]
const { app, BrowserWindow } = require("electron");
const fs = require("fs");
const path = require("path");

const partsDir = path.resolve(process.argv[process.argv.length - 1]);
const manifest = JSON.parse(fs.readFileSync(path.join(partsDir, "manifest.json"), "utf8"));
const { pathToFileURL } = require("url");
const pageUrl = pathToFileURL(fs.realpathSync(path.join(__dirname, "selftest.html"))).href;
const snippet = (name) => fs.readFileSync(path.join(partsDir, name), "utf8");
// The real javascript_tool allows top-level await; executeJavaScript doesn't, so wrap it.
const asScript = (code) => `(async () => { ${code.replace(/^await /m, "return await ")} })()`;
// Same edit the skill tells Claude to make: fill in the OVERRIDES line.
const withConfig = (code, patch) => {
  if (!code.includes("const OVERRIDES = {};")) throw new Error("assemble.js has no OVERRIDES line");
  return code.replace("const OVERRIDES = {};", `const OVERRIDES = ${JSON.stringify(patch)};`);
};

async function sendPart(wc, k, filePath) {
  const dbg = wc.debugger;
  const { root } = await dbg.sendCommand("DOM.getDocument", { depth: -1 });
  const { nodeId } = await dbg.sendCommand("DOM.querySelector", { nodeId: root.nodeId, selector: `#bvu-part-${k}` });
  if (!nodeId) throw new Error(`no staging input ${k}`);
  await dbg.sendCommand("DOM.setFileInputFiles", { nodeId, files: [filePath] });
}

async function waitReceived(wc, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const r = await wc.executeJavaScript(`({ ...document.getElementById("result").dataset, text: document.getElementById("result").textContent })`);
    if (r.done) return r;
    await new Promise((res) => setTimeout(res, 250));
  }
  return { done: false };
}

async function scenario(name, { layout, sendOrder, assemblePatch, expectOk, expectStep }) {
  const win = new BrowserWindow({ show: false, width: 1200, height: 900, webPreferences: { contextIsolation: true } });
  const url = pageUrl + (layout ? `#layout=${layout}` : "");
  for (let attempt = 1; ; attempt++) {
    try { await win.loadURL(url); break; } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((res) => setTimeout(res, 500));
    }
  }
  const wc = win.webContents;
  wc.debugger.attach("1.3");
  const t0 = Date.now();
  const staged = await wc.executeJavaScript(asScript(snippet("stage.js")));
  const order = sendOrder || manifest.parts.map((_, i) => i + 1);
  for (const [slot, partNo] of order.entries()) {
    if (partNo === null) continue;
    await sendPart(wc, slot + 1, manifest.parts[partNo - 1].path);
  }
  let code = snippet("assemble.js");
  if (assemblePatch) code = withConfig(code, assemblePatch);
  const res = await wc.executeJavaScript(asScript(code));
  let site = null;
  if (res.ok) site = await waitReceived(wc);
  const cleanup = await wc.executeJavaScript(asScript(snippet("cleanup.js")));
  const stagingGone = await wc.executeJavaScript(`!document.getElementById("bvu-staging")`);
  wc.debugger.detach();
  win.close();
  const hashMatch = site ? site.sha256 === manifest.sha256 : null;
  const pass = expectOk
    ? res.ok === true && hashMatch === true && site.name === manifest.name && !/could not decode|no metadata/.test(site.text)
    : res.ok === false && res.step === expectStep;
  return {
    scenario: name, pass, ms: Date.now() - t0, staged: staged.staged,
    assemble: res.ok ? { ok: true, mode: res.mode, target: res.target && (res.target.id || res.target.testid), parts: res.partsVerified }
                     : { ok: false, step: res.step, problems: res.problems || res.problem, candidates: res.candidates && res.candidates.length },
    site: site && site.text, hashMatch, cleanup, stagingGone,
  };
}

app.whenReady().then(async () => {
  const n = manifest.parts.length;
  const swapped = manifest.parts.map((_, i) => i + 1);
  if (n >= 3) [swapped[1], swapped[2]] = [swapped[2], swapped[1]];
  const missing = manifest.parts.map((_, i) => (i === n - 1 ? null : i + 1));
  const results = [];
  try {
    results.push(await scenario("auto-detect input in dialog, decoy image input present", { expectOk: true }));
    results.push(await scenario("input inside an open shadow root", { layout: "shadow", expectOk: true }));
    results.push(await scenario("drop mode on a drop zone", { assemblePatch: { mode: "drop", dropSelector: "#drop" }, expectOk: true }));
    results.push(await scenario("explicit targetSelector", { assemblePatch: { targetSelector: "[data-testid=fileInput]" }, expectOk: true }));
    results.push(await scenario("two video inputs, no dialog: must ask which", { layout: "two-inputs", expectOk: false, expectStep: "choose-input" }));
    results.push(await scenario("two video inputs, targetIndex 1", { layout: "two-inputs", assemblePatch: { targetIndex: 1 }, expectOk: true }));
    results.push(await scenario("last part not sent: must refuse", { sendOrder: missing, expectOk: false, expectStep: "verify-parts" }));
    if (n >= 3) results.push(await scenario("parts 2 and 3 swapped: must refuse", { sendOrder: swapped, expectOk: false, expectStep: "verify-parts" }));
  } catch (e) {
    results.push({ scenario: "runner error", pass: false, error: String(e && e.stack || e) });
  }
  console.log("BVU_RESULTS " + JSON.stringify({ chromium: process.versions.chrome, electron: process.versions.electron, parts: n, size: manifest.size, results }, null, 2));
  app.exit(results.every((r) => r.pass) ? 0 : 1);
});
