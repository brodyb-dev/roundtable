// applog.js – the error log for debugging (Settings > About > Error log).
//
// Catches errors the app didn't expect (window errors, failed promises, console errors)
// and errors shown to the person, and writes them, one line each, to
// <Roundtable's data folder>\logs\roundtable.log (desktop app). Anything that looks like a
// key or token is blanked out first, so the log is safe to share for debugging.
// Lines are sent in small batches, so logging never slows the app down.

import { isTauri } from "./http.js";

const queue = [];
let timer = 0;
let recent = []; // the last 50 lines, also kept in memory (the browser preview has no file)

/** Pure: blank out anything that looks like an API key, token or password. */
export function redact(text) {
  return String(text ?? "")
    .replace(/\b(sk|pk|rk|xai|gsk|key|tok|ghp|gho|github_pat|AIza)[-_A-Za-z0-9]{12,}/g, "[key hidden]")
    .replace(/\b(Bearer|Authorization:?)\s+[-._~+/A-Za-z0-9=]{8,}/gi, "$1 [hidden]")
    .replace(/("?(api[_-]?key|token|password|secret)"?\s*[:=]\s*)"?[^"\s,}]{6,}"?/gi, "$1[hidden]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[long code hidden]");
}

/** Pure: one log line: "2026-11-28 08:15:02 ERROR where: message". */
export function logLine(level, where, message, now = new Date()) {
  const t = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19).replace("T", " ");
  return `${t} ${level.toUpperCase()} ${where}: ${redact(message).replace(/\s+/g, " ").slice(0, 2000)}`;
}

async function flush() {
  timer = 0;
  if (!queue.length) return;
  const lines = queue.splice(0, queue.length);
  if (!isTauri()) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("log_append", { lines });
  } catch {
    /* the log must never break the app */
  }
}

/** Add one entry. level: "error" | "warn" | "info". */
export function logEvent(level, where, message) {
  const line = logLine(level, where, message);
  recent = [...recent.slice(-49), line];
  queue.push(line);
  if (!timer) timer = setTimeout(flush, 1000);
}

/** What went wrong, from anything thrown. */
const describe = (err) => (err?.stack ? String(err.stack).split("\n").slice(0, 4).join(" | ") : err?.message ?? String(err));

/** The last lines (file in the desktop app, memory otherwise). */
export async function recentLog(max = 200) {
  if (!isTauri()) return recent.join("\n");
  try {
    await flush();
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke("log_tail", { maxLines: max });
  } catch {
    return recent.join("\n");
  }
}

export async function openLogFolder() {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("log_open_folder");
}

/**
 * Pure: the log text for an error shown to the person. An "UNKNOWN" error's friendly message
 * says nothing about what went wrong, so the real error text is added (keys are blanked by logLine).
 */
export function shownErrorText(info, err) {
  const cause = err?.cause?.message ? ` (cause: ${err.cause.message})` : "";
  const raw = typeof err === "string" ? err : typeof err?.message === "string" ? err.message : ""; // an Error, or a plain { message } object
  const real = info.code === "UNKNOWN" && raw && raw !== info.message ? ` (error: ${raw})` : "";
  return `${info.code ? `[${info.code}] ` : ""}${info.message}${real}${cause}`;
}

/**
 * Pure: browser messages that aren't real problems. "ResizeObserver loop..." only means a
 * layout change was drawn one frame later; logging it as an error just hides the real ones.
 */
export const isHarmlessNoise = (message) => /^ResizeObserver loop/.test(String(message ?? ""));

/**
 * Pure: one console.error argument as log text. Never throws: an object that can't be turned into
 * JSON (it points back to itself, or holds a BigInt) is logged by its type instead of crashing the log.
 */
export function consoleArgText(a) {
  if (a instanceof Error) return describe(a);
  if (a === null || typeof a !== "object") return String(a);
  try {
    return JSON.stringify(a)?.slice(0, 500) ?? String(a);
  } catch {
    return `[${a?.constructor?.name ?? "object"} that can't be shown as text]`;
  }
}

/** Start catching (once, at startup). */
export function initAppLog(version = "") {
  window.addEventListener("error", (e) => {
    if (isHarmlessNoise(e.message)) return;
    logEvent("error", "window", `${e.message} at ${e.filename?.split("/").pop() ?? "?"}:${e.lineno ?? "?"} ${describe(e.error)}`);
  });
  window.addEventListener("unhandledrejection", (e) => logEvent("error", "promise", describe(e.reason)));
  const original = console.error.bind(console);
  console.error = (...args) => {
    logEvent("error", "console", args.map(consoleArgText).join(" "));
    original(...args);
  };
  window.addEventListener("beforeunload", () => void flush());
  logEvent("info", "app", `Roundtable ${version} started`);
}
