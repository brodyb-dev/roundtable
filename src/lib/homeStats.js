// homeStats.js – the numbers behind two Home cards (no screen code, so it's tested on its own):
//   - projectProgress: one row of boxes per project, one box per task (like GitHub's squares)
//   - tokensPerDay: total tokens (in + out) per local day from the Usage log, for a line chart
// Both only read data the app already has: project records (tv.projects on Home) and
// loadUsage() events (src/lib/costs.js).

import { dayKey } from "./costs.js";
import { modeOf } from "./workspace/loop.js";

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
 *   boxes: { n: number, title: string, state: string }[], done: boolean, notes: number }[]}
 *   kind "tasks": a box per task in the plan; done = every task passed and the run is done.
 *   kind "notes": no plan yet (Simple mode); notes = how many answers were saved to the project.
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
    };
  });
}

// ---------- Tokens per day ----------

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
