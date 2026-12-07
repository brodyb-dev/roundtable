// costs.js – the usage log: one small record per answer, used for the
// "This month: $x" total and the Usage page.
//
// Saved under the "costs" key as { version: 2, events: [...] }. Each event:
//   { at, modelId, servedBy, inTok, outTok, costUsd, estimated, cached,
//     savedUsd, kind: "chat"|"compare"|"blind"|"judge"|"manager"|"reviewer"|"agent", qid }
// - kind "manager": the Agent desk's Manager planning or combining; "reviewer": the optional
//   plan check (v0.99.5); "agent": one agent's step.
//   A whole Team run shares one qid, so it counts as one question.
// - servedBy: the model that really answered (a backup model may step in)
// - estimated: the price is a guess (DeepSeek's unverified price, or an answer
//   stopped early, where we estimate tokens from the text)
// - cached + savedUsd: answered from the answer cache, and what that saved
// - cacheReadTok + promptCacheSavedUsd (only when > 0): input tokens the service read from
//   its prompt cache, and what that discount saved (see pricing.js cacheRates)
// - qid: one id per question, so a Compare of 3 models counts as 1 question
// Dates use the computer's local time, so "this month" matches the user's calendar.
//
// Older versions saved { "2026-11": { modelId: usd } } (or { "2026-11": usd });
// loadUsage() converts that to events once.

import { get, set } from "./storage.js";
import { isLocalModel } from "./pricing.js";

export const MAX_EVENTS = 5000;

/** "YYYY-MM" for a date, e.g. "2026-11". */
export function monthKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0"); // getMonth() is 0-based
  return `${date.getFullYear()}-${month}`;
}

/** "YYYY-MM-DD" in local time. */
export function dayKey(date = new Date()) {
  return `${monthKey(date)}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Pure: turn any saved format into a list of events. */
export function migrate(saved) {
  if (!saved || typeof saved !== "object") return [];
  if (Array.isArray(saved.events)) return saved.events;
  // Old format: { "2026-11": { modelId: usd } } or { "2026-11": usd }
  const events = [];
  for (const [month, value] of Object.entries(saved)) {
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const at = new Date(`${month}-01T12:00:00`).toISOString();
    const perModel = typeof value === "number" ? { unknown: value } : value;
    for (const [modelId, usd] of Object.entries(perModel)) {
      events.push({ at, modelId, servedBy: modelId, inTok: 0, outTok: 0, costUsd: usd, estimated: false, cached: false, savedUsd: 0, kind: "chat", qid: `migrated-${month}-${modelId}`, migrated: true });
    }
  }
  return events;
}

/** All saved events (oldest first). */
export async function loadUsage() {
  return migrate(await get("costs", null));
}

/**
 * Record one answer. Missing fields get safe defaults.
 * Keeps only the newest MAX_EVENTS so the file never grows without limit.
 */
let usageQueue = Promise.resolve(); // saves run one at a time, so two answers at once can't drop each other

export function recordUsage(event) {
  const run = usageQueue.then(() => recordNow(event));
  usageQueue = run.catch(() => {});
  return run;
}

async function recordNow(event) {
  const events = await loadUsage();
  // Strip undefined properties so callers passing `{ qid: undefined }` never wipe defaults.
  const clean = Object.fromEntries(Object.entries(event ?? {}).filter(([, v]) => v !== undefined));
  events.push({
    at: new Date().toISOString(),
    servedBy: clean.modelId,
    inTok: 0,
    outTok: 0,
    costUsd: 0,
    estimated: false,
    cached: false,
    savedUsd: 0,
    kind: "chat",
    ...clean,
    qid: clean.qid ?? `${Date.now()}-${Math.random()}`,
  });
  await set("costs", { version: 2, events: events.slice(-MAX_EVENTS) });
}

/** Clear the usage log. It waits in the same queue as recordUsage, so an answer saved at the same moment can't bring old events back. */
export function resetUsage() {
  const run = usageQueue.then(() => set("costs", { version: 2, events: [] }));
  usageQueue = run.catch(() => {});
  return run;
}

// ---------- Pure aggregation (tested in tests/usage.test.js) ----------

/** Start of the period as a Date, or null for "all". */
function periodStart(period, now) {
  if (period === "month") return new Date(now.getFullYear(), now.getMonth(), 1);
  if (period === "30d") {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    d.setDate(d.getDate() - 29); // today plus the 29 days before it
    return d;
  }
  return null;
}

/** Events inside "month" (this calendar month), "30d" (last 30 days) or "all". */
export function filterPeriod(events, period, now = new Date()) {
  const start = periodStart(period, now);
  return start ? events.filter((e) => new Date(e.at) >= start && new Date(e.at) <= now) : events;
}

/** Totals for the summary tiles. */
export function summarize(events) {
  const answers = events.filter((e) => e.kind !== "judge");
  // Legacy project events recorded before the qid fix have no qid: fall back to a per-event key so they don't collapse into 1 question.
  const qKeys = new Set(answers.map((e, i) => e.qid || `legacy-${e.at ?? i}-${i}`));
  return {
    totalUsd: sum(events, "costUsd"),
    estimatedUsd: sum(events.filter((e) => e.estimated), "costUsd"),
    questions: qKeys.size,
    inTok: sum(events, "inTok"),
    outTok: sum(events, "outTok"),
    cacheCount: events.filter((e) => e.cached).length,
    cacheSavedUsd: sum(events, "savedUsd"),
    // Prompt cache (the service re-read the start of a prompt at a discount): tokens read and dollars saved.
    promptCacheTok: sum(events, "cacheReadTok"),
    promptCacheSavedUsd: sum(events, "promptCacheSavedUsd"),
    freeLocal: events.filter((e) => isLocalModel(e.servedBy) && !e.cached).length, // Ollama and LM Studio (pricing.js)
  };
}

function sum(list, field) {
  return list.reduce((total, e) => total + (Number(e[field]) || 0), 0);
}

/**
 * One row per model that actually answered (servedBy), most expensive first.
 * share = this model's part of the total spend (0..1).
 */
export function perModel(events) {
  const rows = new Map();
  for (const e of events) {
    const id = e.servedBy ?? e.modelId;
    if (!rows.has(id)) rows.set(id, { modelId: id, answers: 0, inTok: 0, outTok: 0, costUsd: 0, estimated: false });
    const row = rows.get(id);
    row.answers += 1;
    row.inTok += e.inTok || 0;
    row.outTok += e.outTok || 0;
    row.costUsd += e.costUsd || 0;
    if (e.estimated && e.costUsd > 0) row.estimated = true;
  }
  const total = sum(events, "costUsd");
  return [...rows.values()]
    .map((r) => ({ ...r, share: total > 0 ? r.costUsd / total : 0 }))
    // Most expensive first; then most used; then by name so the order is stable.
    .sort((a, b) => b.costUsd - a.costUsd || b.answers - a.answers || a.modelId.localeCompare(b.modelId));
}

/**
 * Spend per day, one entry for every day in the period (days with no spend
 * are 0), oldest first. For "all", it starts at the first event.
 */
export function perDay(events, period, now = new Date()) {
  const totals = new Map();
  const estimated = new Set();
  for (const e of events) {
    const key = dayKey(new Date(e.at));
    totals.set(key, (totals.get(key) ?? 0) + (e.costUsd || 0));
    if (e.estimated && e.costUsd > 0) estimated.add(key);
  }
  let start = periodStart(period, now);
  if (!start) {
    if (!events.length) return [];
    const first = new Date(Math.min(...events.map((e) => new Date(e.at).getTime())));
    start = new Date(first.getFullYear(), first.getMonth(), first.getDate());
  }
  const days = [];
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  for (let d = new Date(start); d <= today; d.setDate(d.getDate() + 1)) {
    const key = dayKey(d);
    days.push({ day: key, usd: totals.get(key) ?? 0, estimated: estimated.has(key) });
  }
  return days;
}

/**
 * Format dollars: "$0.43"; "<$0.01" for tiny amounts. With `precise`,
 * amounts from $0.001 to $0.01 show three decimals ("$0.003"). Never uses
 * scientific notation like "1e-7".
 */
export function formatUsd(usd, { precise = false } = {}) {
  if (!Number.isFinite(usd)) return "$0.00";
  if (precise && usd >= 0.001 && usd < 0.01) return `$${usd.toFixed(3)}`;
  if (usd > 0 && usd < 0.01) return "<$0.01";
  return `$${usd.toFixed(2)}`;
}
