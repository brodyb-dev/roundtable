// ui-smoke.mjs – opens the built app in headless Edge and checks every screen.
//
// Run:  npm run build  then  npm run test:ui
// (or: node --experimental-websocket scripts/ui-smoke.mjs)
//
// What it checks, at a wide (1280px) and a narrow (800px) window:
//   - every rail place (Home, Chats, Projects, Brain, Agents, Usage, Settings) opens and shows content
//   - how long each place takes to show (and the first load), against a "snappy" limit
//   - no JavaScript errors or console errors/warnings
//   - no sideways page scroll, every button has a name, every picture has alt text
//   - the neural palette colors exist (--accent, --synapse, --spark, --dendrite, --ok)
// It uses a fresh, empty browser profile, so your real chats and keys are never touched,
// and no AI is ever called (cloud-only, no keys), so it costs nothing.
//
// NEW CONCEPT – the Chrome DevTools Protocol (CDP): Edge can be driven by a program over
// a WebSocket. We send JSON commands like {"method": "Runtime.evaluate"} and get JSON back.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const EDGE = process.env.EDGE_PATH ?? "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const APP_PORT = 4179;
const CDP_PORT = 9339;
const SNAPPY_MS = 400; // a place should show within this (first opens of lazy places get 2x)
const FIRST_LOAD_MS = 3000;
const PLACES = ["Home", "Chats", "Projects", "Brain", "Train", "Agents", "Usage", "Settings"];
const WIDTHS = [1280, 800];

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const results = []; // { name, ok, detail }
const check = (name, ok, detail = "") => results.push({ name, ok: Boolean(ok), detail });

// ---------- start the app (vite preview of dist/) and Edge ----------
const children = [];
const profile = mkdtempSync(join(tmpdir(), "rt-smoke-"));
function startChild(cmd, args, opts = {}) {
  const child = spawn(cmd, args, { stdio: "ignore", windowsHide: true, ...opts });
  children.push(child);
  return child;
}
function cleanUp() {
  for (const c of children) {
    try {
      c.kill();
    } catch {
      /* already gone */
    }
  }
}

/** Delete the throwaway browser profile. Edge holds its files for a moment after it closes, so try a few times. */
async function removeProfile() {
  for (let i = 0; i < 10; i++) {
    try {
      rmSync(profile, { recursive: true, force: true });
      return;
    } catch {
      await wait(300);
    }
  }
  console.log(`Note: couldn't delete the temporary browser profile ${profile}; it's safe to delete by hand.`);
}

/** True if something already answers on this port (then we'd be testing, or driving, the wrong program). */
const portInUse = (url) => fetch(url, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);

async function waitFor(fn, ms = 10000, step = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* not ready yet */
    }
    await wait(step);
  }
  return null;
}

// ---------- a tiny CDP client ----------
let ws;
let nextId = 1;
const pending = new Map();
const events = [];
function send(method, params = {}) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => {
    // If the page or Edge stops answering, fail instead of hanging (so clean-up still runs).
    const timer = setTimeout(() => (pending.delete(id), reject(new Error(`Edge didn't answer ${method} within 20 seconds.`))), 20000);
    pending.set(id, { resolve: (v) => (clearTimeout(timer), resolve(v)), reject: (e) => (clearTimeout(timer), reject(e)) });
  });
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
}

// Runs in the page: click a rail place, then wait until its view shows content. Returns ms.
const openPlace = (label) => `(async () => {
  const btn = [...document.querySelectorAll(".rail-btn")].find((b) => b.querySelector(".rail-label")?.textContent.trim() === ${JSON.stringify(label)});
  if (!btn) return { error: "no rail button" };
  const t0 = performance.now();
  btn.click();
  const visible = () => [...document.querySelectorAll("#main > .view")].find((v) => !v.hidden && v.children.length);
  for (let i = 0; i < 100 && !visible(); i++) await new Promise((r) => setTimeout(r, 20));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // painted
  const v = visible();
  return { ms: Math.round(performance.now() - t0), view: v?.id ?? null, text: (v?.innerText ?? "").trim().length };
})()`;

// Runs in the page: design and accessibility checks for what's showing now.
const pageChecks = `(() => {
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const nameOf = (b) => (b.getAttribute("aria-label") || b.getAttribute("title") || b.innerText || b.textContent || "").trim() ||
    (b.getAttribute("aria-labelledby") || "").split(" ").map((id) => document.getElementById(id)?.innerText ?? "").join("").trim();
  const noName = [...document.querySelectorAll("button, [role=button]")].filter(shown).filter((b) => !nameOf(b)).map((b) => b.outerHTML.slice(0, 80));
  const noAlt = [...document.querySelectorAll("img")].filter(shown).filter((i) => !i.hasAttribute("alt")).map((i) => i.src.slice(0, 60));
  const root = getComputedStyle(document.documentElement);
  const missingTokens = ["--accent", "--synapse", "--spark", "--dendrite", "--ok"].filter((t) => !root.getPropertyValue(t).trim());
  return { sideways: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1, noName, noAlt, missingTokens };
})()`;

async function main() {
  if (await portInUse(`http://localhost:${APP_PORT}/`)) throw new Error(`Port ${APP_PORT} is already in use. Close what's using it, then run the test again.`);
  // Never attach to a browser that's already open with remote debugging (it could be yours, with your data).
  if (await portInUse(`http://127.0.0.1:${CDP_PORT}/json/version`)) throw new Error(`Port ${CDP_PORT} is already in use (maybe a browser with remote debugging). Close it, then run the test again.`);
  const vite = new URL("../node_modules/vite/bin/vite.js", import.meta.url); // works from any folder
  startChild(process.execPath, [fileURLToPath(vite), "preview", "--port", String(APP_PORT), "--strictPort"], { cwd: fileURLToPath(new URL("..", import.meta.url)) });
  const up = await waitFor(() => fetch(`http://localhost:${APP_PORT}/`).then((r) => r.ok));
  if (!up) throw new Error(`The app didn't start on port ${APP_PORT}. Run "npm run build" first, and close anything else using that port.`);

  startChild(EDGE, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, "--no-first-run", "--disable-extensions", "about:blank"]);
  const target = await waitFor(async () => (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json()).find((t) => t.type === "page"));
  if (!target) throw new Error(`Edge didn't start. Is it installed at ${EDGE}? Set EDGE_PATH to its location if not.`);

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    } else if (msg.method) events.push(msg);
  };
  await send("Runtime.enable");
  await send("Log.enable");
  await send("Page.enable");
  // A finished setup, cloud-only (so nothing tries to reach Ollama), no keys: no AI can be called.
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (!localStorage.getItem("roundtable:settings")) localStorage.setItem("roundtable:settings", JSON.stringify({ wizardDone: true, cloudOnly: true, lastSeenVersion: "9.9.9" }));`,
  });

  for (const width of WIDTHS) {
    await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
    const t0 = Date.now();
    await send("Page.navigate", { url: `http://localhost:${APP_PORT}/` });
    const ready = await waitFor(() => evaluate(`document.querySelectorAll(".rail-btn").length > 0`), 10000, 25);
    const loadMs = Date.now() - t0;
    check(`[${width}px] first load shows the rail`, ready, `${loadMs} ms`);
    check(`[${width}px] first load is under ${FIRST_LOAD_MS} ms`, loadMs < FIRST_LOAD_MS, `${loadMs} ms`);
    await wait(300); // let startup notes (banners, dialogs) settle

    for (const round of ["first open", "again"]) {
      for (const place of PLACES) {
        const r = await evaluate(openPlace(place));
        const limit = round === "first open" ? SNAPPY_MS * 2 : SNAPPY_MS;
        check(`[${width}px] ${place} opens (${round})`, !r.error && r.view && r.text > 0, r.error ?? `${r.view}, ${r.text} chars`);
        check(`[${width}px] ${place} is snappy (${round}, < ${limit} ms)`, r.ms < limit, `${r.ms} ms`);
        if (round === "first open") {
          const p = await evaluate(pageChecks);
          check(`[${width}px] ${place}: no sideways scroll`, !p.sideways);
          check(`[${width}px] ${place}: every button has a name`, !p.noName.length, p.noName.slice(0, 3).join(" | "));
          check(`[${width}px] ${place}: every picture has alt text`, !p.noAlt.length, p.noAlt.slice(0, 3).join(" | "));
          check(`[${width}px] ${place}: palette colors exist`, !p.missingTokens.length, p.missingTokens.join(", "));
        }
      }
    }
  }

  // Errors and warnings from the whole session (all places, both widths).
  const problems = events
    .map((e) => {
      if (e.method === "Runtime.exceptionThrown") return `exception: ${e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text}`;
      if (e.method === "Runtime.consoleAPICalled" && ["error", "warning", "assert"].includes(e.params.type)) return `console.${e.params.type}: ${e.params.args.map((a) => a.value ?? a.description ?? "").join(" ")}`;
      if (e.method === "Log.entryAdded" && ["error", "warning"].includes(e.params.entry.level)) return `log ${e.params.entry.level}: ${e.params.entry.text} ${e.params.entry.url ?? ""}`;
      return null;
    })
    .filter(Boolean)
    .filter((t) => !/favicon\.ico/.test(t)); // the browser preview asks for a favicon the app doesn't have; harmless
  check("no errors or warnings in the console", !problems.length, [...new Set(problems)].slice(0, 8).join("\n    "));
}

try {
  await main();
} catch (err) {
  check("smoke test ran", false, err.message);
} finally {
  try {
    ws?.close();
  } catch {
    /* closed */
  }
  cleanUp();
  await removeProfile();
}

const failed = results.filter((r) => !r.ok);
for (const r of results) if (!r.ok || process.argv.includes("--all")) console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name}${r.detail ? ` – ${r.detail}` : ""}`);
const timings = results.filter((r) => r.name.includes("snappy") || r.name.includes("under"));
console.log(`\nTimings: ${timings.map((r) => `${r.name.replace(/ is snappy.*|first load is under.*/, "")} ${r.detail}`).join("; ")}`);
console.log(`\n${results.length - failed.length} of ${results.length} UI checks passed.`);
process.exit(failed.length ? 1 : 0);
