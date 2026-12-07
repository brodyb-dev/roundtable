// homeStats.js – the numbers behind two Home cards (no screen code, so it's tested on its own):
//   - projectProgress: one row of boxes per project, one box per task (like GitHub's squares)
//   - tokensPerDay: total tokens (in + out) per local day from the Usage log, for a line chart
// Both only read data the app already has: project records (tv.projects on Home) and
// loadUsage() events (src/lib/costs.js).

import { dayKey } from "./costs.js";
import { modeOf } from "./workspace/loop.js";
import { statusOf } from "./workspace/projects.js";

// ---------- Projects progress ----------

/** How a task's saved state shows as a box. Anything not listed is "empty" (not started). */
const BOX_STATE = {
  passed: "passed",
  failed: "failed",
  working: "active",
  review: "active",
  yours: "active", // the table waits on the person's own task
  "needs-you": "active", // a seat asked the person for something (KNOWN_ISSUES #4)
};

/** Pure: "empty" | "active" | "passed" | "failed" for one task. */
export function boxState(task) {
  return BOX_STATE[task?.state] ?? "empty";
}

/**
 * Pure: one row per project for the "Projects progress" card.
 * @param {object[]} projects  project records (project.json), as Home loads them into tv.projects
 * @returns {{ folder: string, name: string, mode: "team"|"simple", kind: "tasks"|"notes",
 *   boxes: { n: number, title: string, state: string }[], done: boolean, notes: number, status: string }[]}
 *   status: the project list's word ("Needs you", "Your turn", "Done"...), from statusOf.
 *   kind "tasks": a box per task in the plan; done = every task passed and the run is done.
 *   kind "notes": no plan yet (or an older Simple mode project); notes = how many answers were saved to the project.
 */
export function projectProgress(projects) {
  return (projects ?? []).map((p) => {
    const tasks = p?.run?.plan?.tasks ?? [];
    const boxes = tasks.map((t) => ({ n: t.n, title: String(t.title ?? ""), state: boxState(t) }));
    // A saved answer (the "Save to project" button) is marked with savedAs on its message.
    const notes = (p?.messages ?? []).filter((m) => m.savedAs).length;
    return {
      folder: p?.folder ?? "",
      name: p?.name ?? "",
      mode: modeOf(p ?? {}),
      kind: boxes.length ? "tasks" : "notes",
      boxes,
      // Done: every task passed AND the run finished (the Lead may still add a fix round or sum up).
      done: boxes.length > 0 && boxes.every((b) => b.state === "passed") && p?.run?.status === "done",
      notes,
      status: statusOf(p),
    };
  });
}

/**
 * Pure: the words next to a row, so a row never relies on color alone.
 * @returns {{ word: string, detail: string }}  e.g. { word: "Your turn", detail: "1 of 3 passed" }
 */
export function progressWord(row) {
  if (row.kind === "notes") {
    // Older projects (from the Simple mode that's gone now) have saved answers but no plan.
    if (row.mode === "simple" && row.notes) return { word: "Older project", detail: `${row.notes} saved ${row.notes === 1 ? "note" : "notes"}` };
    return { word: "Not started", detail: row.notes ? `${row.notes} saved ${row.notes === 1 ? "note" : "notes"}` : "no plan yet" };
  }
  const passed = row.boxes.filter((b) => b.state === "passed").length;
  // "Finished": the run ended (the Lead summed up) though not every task passed.
  const word = row.done ? "Done" : row.status === "Done" ? "Finished" : ["New", "Idle"].includes(row.status) ? "In progress" : row.status;
  return { word, detail: `${passed} of ${row.boxes.length} passed` };
}

// ---------- Tokens per day ----------

/** Pure: round a chart's top value up to a tidy number (1, 2, 2.5, 5 x 10^n) and give 0, half, top. */
export function niceTicks(max) {
  if (!(max > 0)) return [0, 1];
  const step = 10 ** Math.floor(Math.log10(max));
  const top = [1, 2, 2.5, 5, 10].map((m) => m * step).find((v) => v >= max);
  return [0, top / 2, top];
}

/**
 * Pure: at most `max` lines; the rest are added up as "Other" (like the Usage pie chart).
 * @param {{ modelId: string, values: number[], total: number }[]} series  most tokens first
 */
export function groupSeries(series, max = 5) {
  if (series.length <= max) return series;
  const rest = series.slice(max - 1);
  const values = rest[0].values.map((_, i) => rest.reduce((s, x) => s + x.values[i], 0));
  return [...series.slice(0, max - 1), { modelId: "other", values, total: values.reduce((a, b) => a + b, 0) }];
}

/** Who really answered an event (a backup model may step in), the same way the Usage page counts. */
const modelOf = (e) => e.servedBy ?? e.modelId ?? "unknown";
const tokens = (e) => (Number(e.inTok) || 0) + (Number(e.outTok) || 0);

/** Pure: the last `days` local days as "YYYY-MM-DD", oldest first, ending today. */
export function lastDays(days, now = new Date()) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) out.push(dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
  return out;
}

/**
 * Pure: total tokens (in + out) per local day, with days that had none as 0.
 * @param {object[]} events  loadUsage() events
 * @param {object} [o]
 * @param {number} [o.days=7]  how many days, ending today (7, 30 or 90 on the card)
 * @param {"all"|"one"|"split"} [o.mode="all"]  all models as one line, one model, or one line per model
 * @param {string} [o.modelId]  the model for mode "one"
 * @param {Date} [o.now]
 * @returns {{ days: string[], series: { modelId: string, values: number[], total: number }[] }}
 *   series: one entry ("all") for mode all; the picked model for "one" (none if no model is picked);
 *   for "split" every model with tokens in those days, most tokens first.
 */
export function tokensPerDay(events, { days = 7, mode = "all", modelId = "", now = new Date() } = {}) {
  const count = Number.isInteger(days) && days > 0 ? days : 7;
  const keys = lastDays(count, now);
  const index = new Map(keys.map((k, i) => [k, i])); // day -> position in the line
  // Only events inside the days shown, and none after "now" (like the Usage page's periods).
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (count - 1));
  const shown = (events ?? []).filter((e) => {
    const at = new Date(e.at);
    return at >= start && at <= now;
  });
  const line = (list, id) => {
    const values = keys.map(() => 0);
    for (const e of list) values[index.get(dayKey(new Date(e.at)))] += tokens(e);
    return { modelId: id, values, total: values.reduce((a, b) => a + b, 0) };
  };
  if (mode === "one") return { days: keys, series: modelId ? [line(shown.filter((e) => modelOf(e) === modelId), modelId)] : [] };
  if (mode === "split") {
    const ids = [...new Set(shown.map(modelOf))];
    const series = ids.map((id) => line(shown.filter((e) => modelOf(e) === id), id)).filter((s) => s.total > 0);
    // Most tokens first; then by name, so the order (and each model's color) stays the same.
    series.sort((a, b) => b.total - a.total || a.modelId.localeCompare(b.modelId));
    return { days: keys, series };
  }
  return { days: keys, series: [line(shown, "all")] };
}

/**
 * Pure: move label positions apart so no two are closer than `gap` (lines that end at the
 * same value would otherwise print their names on top of each other), kept within lo..hi.
 * @param {number[]} ys  wanted y positions (any order)
 * @returns {number[]} new positions, in the same order as `ys`
 */
export function spreadLabels(ys, gap = 14, lo = -Infinity, hi = Infinity) {
  const order = ys.map((y, i) => [y, i]).sort((a, b) => a[0] - b[0]);
  const out = order.map(([y]) => Math.min(Math.max(y, lo), hi));
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + gap); // push down
  if (out.length) out[out.length - 1] = Math.min(out[out.length - 1], hi);
  for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - gap); // pull up if the bottom ran out
  if (out.length) out[0] = Math.max(out[0], lo);
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + gap); // if the top ran out too, the gap wins
  const result = new Array(ys.length);
  order.forEach(([, i], k) => (result[i] = out[k]));
  return result;
}

/**
 * Pure: the Home spend pill (Phase 5): today's and this month's spend, and today's spend per AI
 * (most first), from the usage log. A still pill, not a moving ticker.
 * @returns {{ today: number, month: number, rows: { modelId: string, costUsd: number }[] }}
 */
export function spendPill(events = [], now = new Date()) {
  const day = dayKey(now);
  const month = day.slice(0, 7);
  const rows = new Map();
  let today = 0;
  let monthTotal = 0;
  for (const e of events) {
    const k = dayKey(new Date(e.at));
    const usd = Number(e.costUsd) || 0;
    if (k.startsWith(month)) monthTotal += usd;
    if (k !== day) continue;
    today += usd;
    const id = e.servedBy ?? e.modelId ?? "unknown";
    rows.set(id, (rows.get(id) ?? 0) + usd);
  }
  return { today, month: monthTotal, rows: [...rows].map(([modelId, costUsd]) => ({ modelId, costUsd })).sort((a, b) => b.costUsd - a.costUsd || a.modelId.localeCompare(b.modelId)) };
}

/** The four one-click starts on Home when there are no projects yet: { id (template), title, text, icon }. */
export const HOME_STARTERS = [
  { id: "game", title: "Build an app or game", text: "Start a browser game, website, or small desktop app.", icon: "app" },
  { id: "trip", title: "Plan a trip or event", text: "Dates, budget, bookings, and a day-by-day checklist.", icon: "flag" },
  { id: "document", title: "Make a document or sheet", text: "Write a report or build a simple spreadsheet.", icon: "note" },
  { id: "blank", title: "Research and compare", text: "Give the team a topic to look into and write up.", icon: "search" },
];

/**
 * Pure: what Home does when a 5-second Ollama check answers. null = nothing changed.
 * Any change reloads the AI list (local models appear or go away; the "models" event redraws Home).
 * @param {boolean|"checking"|undefined} before  what the Connections card shows now
 */
export function ollamaStep(before, running) {
  if (before === running) return null;
  return { refreshModels: true, redraw: true };
}

/** Pure: did the usage log change since the chart was drawn (new events, or a different last one)? */
export function usageChanged(before = [], after = []) {
  return before.length !== after.length || before.at(-1)?.at !== after.at(-1)?.at;
}
