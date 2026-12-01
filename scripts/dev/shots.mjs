// shots.mjs - screenshots of the office + Brain annex with a seeded project (vite dev + headless Edge CDP).
// Usage: node --experimental-websocket shots.mjs <prefix> [extra-js-to-run-in-page]
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = "A:/roundtable";
const OUT = dirname(fileURLToPath(import.meta.url));
const PREFIX = process.argv[2] ?? "shot";
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const APP_PORT = 4191, CDP_PORT = 9351;
const HOVER = [".ws-office-wb", ".ws-office-board"];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const kids = [];
const profile = mkdtempSync(join(tmpdir(), "rt-shots-"));
async function waitFor(fn, ms = 20000) { const end = Date.now() + ms; while (Date.now() < end) { try { const v = await fn(); if (v) return v; } catch {} await wait(150); } return null; }

let ws, id = 1; const pending = new Map(); const logs = [];
const send = (method, params = {}) => new Promise((res, rej) => { const i = id++; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(expression) { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value; }
async function shot(name, clip, scale = 1) {
  if (!clip || clip.dbg || clip.height <= 0 || clip.width <= 0) { console.log("skip", name, JSON.stringify(clip)); return; }
  const r = await send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale } });
  const f = join(OUT, `${PREFIX}-${name}.png`);
  writeFileSync(f, Buffer.from(r.data, "base64"));
  console.log("saved", f);
}

const SEED = `(async () => {
  const { createProject, saveProject } = await import("/src/lib/workspace/projects.js");
  const { writeNote } = await import("/src/lib/brain/store.js");
  const seats = [
    { role: "lead", name: "Lead", modelId: "deepseek:deepseek-chat" },
    { role: "builder", name: "Builder", modelId: "openai:gpt-4.1" },
    { role: "reviewer", name: "Reviewer", modelId: "ollama:qwen3:8b" },
    { role: "researcher", name: "Researcher", modelId: "deepseek:deepseek-chat" },
  ];
  const p = await createProject({ name: "Flood map", kind: "website", goal: "Make a one-page flood map for Madison County with a legend, a print sheet and the FEMA zones", seats, writeBrainNote: (path, text) => writeNote(path, text, { seat: "You", approver: "you", action: "create" }) });
  for (const [path, text] of [["assets/flood-ramp.md", "# Flood ramp\\nBlues"], ["sources/usgs-dem.md", "# USGS DEM"], ["corrections.md", "# Corrections\\n- Use metric."], ["me/agent-rules.md", "- [x] (Every agent) Be kind."]]) { try { await writeNote(path, text, { seat: "You", approver: "you", action: "create" }); } catch {} }
  p.run = { ...p.run, status: "running", taskIndex: 1, cap: 3, plan: { tasks: [
    { n: 1, title: "Select elevation layers", seat: "researcher", checker: "reviewer", state: "passed", checks: ["Layers listed"] },
    { n: 2, title: "Build the map canvas with zoom", seat: "builder", checker: "reviewer", state: "working", checks: ["Legend shows all zones"], lastReview: [{ check: "Legend shows all zones", pass: false, why: "missing AE" }] },
    { n: 3, title: "Export legend and print sheet", seat: "builder", checker: "reviewer", state: "todo", checks: ["Sheet exports"] },
  ] } };
  p.usage = { "openai:gpt-4.1": { inTok: 30000, outTok: 3300, cost: 0.0605 }, "ollama:qwen3:8b": { inTok: 20000, outTok: 4300, cost: 0 }, "deepseek:deepseek-chat": { inTok: 20000, outTok: 2600, cost: 0.0106 } };
  p.messages = [...(p.messages ?? []), { id: "a1", kind: "ask", seat: "Builder", from: "Builder", text: "?", at: new Date().toISOString() }];
  await saveProject(p);
  const { openWorkspaceProject } = await import("/src/ui/lazyViews.js");
  await openWorkspaceProject(p.folder);
  return p.folder;
})()`;

async function main() {
  kids.push(spawn(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "--port", String(APP_PORT), "--strictPort"], { cwd: ROOT, stdio: "ignore", windowsHide: true }));
  if (!(await waitFor(() => fetch(`http://localhost:${APP_PORT}/`).then((r) => r.ok)))) throw new Error("vite did not start");
  kids.push(spawn(EDGE, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "about:blank"], { stdio: "ignore", windowsHide: true }));
  const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json()).find((t) => t.type === "page"));
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id && pending.has(msg.id)) { const p = pending.get(msg.id); pending.delete(msg.id); msg.error ? p.rej(new Error(msg.error.message)) : p.res(msg.result); } else if (msg.method === "Runtime.exceptionThrown") logs.push("EXC " + (msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text)); else if (msg.method === "Runtime.consoleAPICalled" && ["error", "warning"].includes(msg.params.type)) logs.push(`console.${msg.params.type}: ` + msg.params.args.map((a) => a.value ?? a.description).join(" ")); };
  await send("Runtime.enable"); await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("roundtable:settings", JSON.stringify({ wizardDone: true, cloudOnly: true, lastSeenVersion: "9.9.9", theme: "dark" }));` });
  await send("Emulation.setDeviceMetricsOverride", { width: 1720, height: 1020, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: `http://localhost:${APP_PORT}/` });
  await waitFor(() => ev(`document.querySelectorAll(".rail-btn").length > 0`), 40000);
  await wait(800);
  console.log("folder", await ev(SEED));
  await wait(500);
  await ev(`document.querySelector('[data-view="team"]')?.click()`);
  console.log("office?", await waitFor(() => ev(`!!document.querySelector(".ws-office canvas")`), 20000));
  if (process.argv[3]) console.log("extra:", JSON.stringify(await ev(process.argv[3])));
  if (process.env.ONLY) { console.log("done"); return; }
  for (const theme of ["dark", "light"]) {
    await ev(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await wait(2500);
    const rectOf = async (sel) => { const r = await ev(`(() => { const o = document.querySelector(${JSON.stringify(sel)}); if (!o) return { dbg: [...document.querySelectorAll("#main > .view")].filter(v => !v.hidden).map(v => v.id + ":" + v.innerText.slice(0, 300)) }; o.scrollIntoView({ block: "start" }); const b = o.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: Math.min(b.height, innerHeight - b.top) }; })()`); await wait(400); return r; };
    const s = await rectOf(".ws-office-scene");
    await shot(`${theme}-office2x`, s, 2);
    // the back wall (boards) and the left wall zoomed
    const k = s.width / 432;
    await shot(`${theme}-backwall`, { x: s.x + 150 * k, y: s.y + 20 * k, width: 260 * k, height: 110 * k }, 2);
    await shot(`${theme}-kitchen`, { x: s.x + 320 * k, y: s.y + 60 * k, width: 112 * k, height: 110 * k }, 3);
    await shot(`${theme}-leftwall`, { x: s.x, y: s.y + 20 * k, width: 150 * k, height: 150 * k }, 2);
    if (process.env.HOVER) {
      for (const sel of HOVER) { const r = await ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`); if (!r) continue; await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y }); await wait(400); await shot(`${theme}-hover-${sel.replace(/\W+/g, "")}`, s, 1); }
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    }
    await ev(`window.__beam?.() ?? 0`);
    await wait(300);
    const a = await rectOf(".annex");
    if (a) await shot(`${theme}-annex`, a, 2);
  }
  console.log(logs.length ? logs.join("\n") : "no console errors");
}
try { await main(); } catch (e) { console.error("FAILED", e.message); } finally { try { ws?.close(); } catch {} for (const k of kids) try { k.kill(); } catch {} await wait(500); try { rmSync(profile, { recursive: true, force: true }); } catch {} }
process.exit(0);
