// scheduleRunner.js – runs due schedules (tested in tests/schedules.test.js with a fake clock and a fake AI).
//
// Everything the runner needs from the app comes in as `deps` (the clock, the settings, the AI
// call, saving a Brain note), so tests can hand it fakes. The real ones are wired up in
// src/ui/schedules.js.
//
// Rules it keeps:
//   - A schedule never runs twice at the same time, and runs go one after another.
//   - Missed while the app was closed: it runs ONCE when the app opens, then waits for its
//     next future time (never one run per missed slot).
//   - AI tasks: skipped in Private mode, when the AI isn't connected, when the price is
//     unknown, or when the run would pass the monthly limit. At most one AI run per
//     schedule every 15 minutes, whatever the timing says.
//   - Nothing here throws: a problem is written into the schedule's history instead.
//   - Even if saving the schedule fails, the runner remembers (in memory) that it ran and what it
//     spent, so a save problem can never make it call a paid AI again on the next check.

import { dueSchedules, nextRun, resultNotePath, resultNote, normalizeSchedules, MAX_HISTORY, MAX_ANSWER_CHARS } from "./schedules.js";
import { formatUsd, monthKey } from "./costs.js";

export const COOLDOWN_MS = 15 * 60 * 1000;
// Right after start-up a local AI (Ollama) may not be listed yet: a missed run waits this long for it
// instead of being recorded as "not connected" and lost.
export const STARTUP_GRACE_MS = 2 * 60 * 1000;

/**
 * Pure: should this AI task run now? Reminders always "remind".
 * @param {object} schedule
 * @param {{now: Date, privateMode: boolean, capUsd: number, spentUsd: number, estimateUsd: number|null, connected: boolean, modelName?: string}} ctx
 * @returns {{action: "remind"|"run"|"skip", status?: "skipped"|"error", reason?: string}}
 */
export function decide(schedule, ctx) {
  if (schedule.kind !== "ai") return { action: "remind" };
  const skip = (reason, status = "skipped") => ({ action: "skip", status, reason });
  const last = Date.parse(schedule.lastAiRunAt ?? "");
  if (Number.isFinite(last) && ctx.now.getTime() - last < COOLDOWN_MS) return skip("Skipped: it already ran less than 15 minutes ago.");
  if (ctx.privateMode) return skip("Skipped: Private mode is on.");
  if (!ctx.connected) return skip(`${ctx.modelName ?? "This AI"} isn't connected. Connect it in Settings (or pick another AI in Edit), then press Run now.`, "error");
  if (ctx.estimateUsd == null) return skip("Skipped: this AI's price isn't known, so the monthly limit can't be checked. Add its price in Settings > Pricing.");
  if (ctx.estimateUsd > 0 && ctx.spentUsd + ctx.estimateUsd > ctx.capUsd) { // free AIs always run
    return skip(`Skipped: this run (about ${formatUsd(ctx.estimateUsd, { precise: true })}) would go past the monthly limit for schedules (${formatUsd(ctx.spentUsd, { precise: true })} of ${formatUsd(ctx.capUsd)} used). Raise the limit in the Schedules card on Home.`);
  }
  return { action: "run" };
}

/**
 * Pure: the schedule after a run (or a skip): history (newest last, at most 20), last-run times and
 * its next time. A due run always moves on to the next FUTURE time, so missed slots never pile up.
 * A "Run now" keeps a next time that is still ahead. A "once" schedule turns itself off when done.
 */
export function applyOutcome(schedule, outcome, now, { manual = false } = {}) {
  const entry = { at: now.toISOString(), status: outcome.status, cost: outcome.cost || 0 };
  if (outcome.notePath) entry.notePath = outcome.notePath;
  if (outcome.detail) entry.detail = outcome.detail;
  const history = Array.isArray(schedule.history) ? schedule.history : []; // damaged data can't stop the save
  const keepNext = manual && schedule.nextAt && Date.parse(schedule.nextAt) > now.getTime();
  const next = keepNext ? schedule.nextAt : schedule.on ? (nextRun(schedule, now)?.toISOString() ?? null) : null;
  return {
    ...schedule,
    history: [...history, entry].slice(-MAX_HISTORY),
    lastRunAt: entry.at,
    lastStatus: outcome.status,
    ...(outcome.ranAi ? { lastAiRunAt: entry.at } : {}),
    nextAt: next,
    on: schedule.timing?.type === "once" && !next ? false : schedule.on,
  };
}

/**
 * Pure: several notices as one banner, so none is lost when they arrive together (the banner
 * shows one message at a time). One notice comes back as it is.
 * @param {{message: string, ok?: boolean, warn?: boolean, path?: string}[]} list
 * @returns {object|null}
 */
export function combineNotices(list, max = 4) {
  const items = (list ?? []).filter((n) => n?.message);
  if (items.length <= 1) return items[0] ?? null;
  const shown = items.slice(-max).map((n) => n.message.replace(/[.\s]+$/, ""));
  const more = items.length > max ? ` And ${items.length - max} more: see History in Schedules on Home.` : "";
  return { message: `${items.length} schedule notices: ${shown.join(". ")}.${more}`, ok: items.every((n) => n.ok), warn: items.some((n) => n.warn), count: items.length };
}

/**
 * Call the AI, but stop the answer once it passes `maxChars` (text plus any thinking), so one
 * run can't cost far more than its estimate. A stopped answer is kept, with a short note.
 * @param {(req: object) => Promise<{text, costUsd}>} sendFn  takes { ...req, signal, onToken, onThinking }
 */
export async function limitedCall(sendFn, req, maxChars = MAX_ANSWER_CHARS) {
  const stop = new AbortController();
  let text = "";
  let used = 0;
  const count = (t) => {
    used += String(t ?? "").length;
    if (used > maxChars && !stop.signal.aborted) stop.abort();
  };
  try {
    return await sendFn({ ...req, signal: stop.signal, onToken: (t) => ((text += t), count(t)), onThinking: count });
  } catch (err) {
    if (err?.code !== "ABORTED" || used <= maxChars) throw err;
    // Stopped by us at the length limit (send() records what that part cost in Usage).
    return { text: `${text}\n\n(Stopped here: the answer reached the length limit for a scheduled task.)`, costUsd: Number(err.estimatedCostUsd) || 0 };
  }
}

/**
 * Run one schedule once (no saving): decide, call the AI, save the answer as a Brain note.
 * @returns {Promise<{outcome: {status, detail?, cost, notePath?, ranAi?}, spendUsd: number, notice: object}>}
 */
export async function runSchedule(schedule, deps, now) {
  if (schedule.kind !== "ai") {
    const note = String(schedule.note ?? "").trim();
    return {
      outcome: { status: "ok", detail: "Reminder shown", cost: 0 },
      spendUsd: 0,
      notice: { message: `Reminder: ${schedule.name}${note ? `. ${note}` : ""}`, ok: true, scheduleId: schedule.id },
    };
  }
  const name = deps.modelName(schedule.modelId);
  const s = deps.settings();
  let system;
  if (schedule.useBrain && !s.privateMode) {
    try {
      system = await deps.buildSystem(schedule.prompt);
    } catch {
      system = undefined; // the task still runs, just without notes
    }
  }
  const estimateUsd = deps.estimate(schedule.modelId, `${schedule.prompt}\n${system ?? ""}`);
  const d = decide(schedule, { now, privateMode: s.privateMode, capUsd: s.capUsd, spentUsd: s.spentUsd, estimateUsd, connected: deps.isConnected(schedule.modelId), modelName: name });
  if (d.action === "skip") {
    return { outcome: { status: d.status, detail: d.reason, cost: 0 }, spendUsd: 0, notice: { message: `"${schedule.name}": ${d.reason}`, warn: true, scheduleId: schedule.id } };
  }

  let res;
  try {
    res = await deps.call({ modelId: schedule.modelId, prompt: schedule.prompt, system });
  } catch (err) {
    // A paid AI may have charged for part (or all) of an answer. If the error doesn't say what it cost
    // (for example the Usage log couldn't be written after a good answer), count the estimate, to be safe.
    const cost = err?.estimatedCostUsd != null ? Number(err.estimatedCostUsd) || 0 : estimateUsd || 0;
    const detail = deps.errorText(err);
    return { outcome: { status: "error", detail, cost, ranAi: true }, spendUsd: cost, notice: { message: `"${schedule.name}" didn't work: ${detail}`, warn: true, scheduleId: schedule.id } };
  }
  const cost = Number(res?.costUsd) || 0;
  const notePath = resultNotePath(schedule, now);
  let saved;
  try {
    saved = await deps.saveNote(notePath, resultNote({ schedule, at: now, modelName: name, answer: res?.text }));
  } catch (err) {
    saved = { ok: false, error: deps.errorText(err) };
  }
  if (!saved?.ok) {
    const detail = `The answer came back but couldn't be saved to the Brain: ${saved?.error ?? "unknown problem"}`;
    return { outcome: { status: "error", detail, cost, ranAi: true }, spendUsd: cost, notice: { message: `"${schedule.name}": ${detail}`, warn: true, scheduleId: schedule.id } };
  }
  return {
    outcome: { status: "ok", detail: `Saved to ${notePath}`, cost, notePath, ranAi: true },
    spendUsd: cost,
    notice: { message: `"${schedule.name}" is done. The answer is saved in your Brain.`, ok: true, path: notePath, scheduleId: schedule.id },
  };
}

/**
 * The runner: `tick()` runs whatever is due; `runNow(id)` runs one schedule by hand.
 * @param {object} deps
 *   now() -> Date; getSchedules() -> list; settings() -> {privateMode, capUsd, spentUsd};
 *   isConnected(modelId); modelName(modelId); estimate(modelId, text) -> number|null;
 *   buildSystem(prompt) -> Promise<string|undefined>; call({modelId, prompt, system}) -> Promise<{text, costUsd}>;
 *   saveNote(path, text) -> Promise<{ok, error?}>; errorText(err) -> string;
 *   update(id, fn, spendUsd) -> Promise (saves the changed schedule and the month's spend);
 *   notify(notice) (optional) shows a banner.
 */
export function createRunner(deps) {
  const running = new Set(); // ids running or waiting their turn
  let queue = Promise.resolve(); // runs go one at a time, so the monthly limit is checked against the latest spend
  let ticking = false;
  // Kept in memory in case a save fails (see the rules at the top):
  const handledDue = new Map(); // id -> the nextAt that was already run (a scheduled run happens once per due time)
  const aiRanAt = new Map(); // id -> ISO time of its last AI call (for the 15-minute guard)
  const unsaved = { month: "", usd: 0 }; // dollars spent by runs whose save failed (still counts toward that month's limit)
  const startedAt = deps.now().getTime();

  const listNow = () => normalizeSchedules(deps.getSchedules());
  const later = (a, b) => (!a ? b : !b ? a : Date.parse(a) > Date.parse(b) ? a : b);
  const safeDeps = { ...deps, settings: () => { const s = deps.settings(); const extra = unsaved.month === monthKey(deps.now()) ? unsaved.usd : 0; return { ...s, spentUsd: (Number(s.spentUsd) || 0) + extra }; } };

  async function runOne(id, { manual }) {
    if (running.has(id)) return { busy: true };
    running.add(id);
    const job = queue.then(async () => {
      const stored = listNow().find((s) => s.id === id);
      if (!stored) return null; // deleted while it waited
      if (!manual && (!dueSchedules([stored], deps.now()).length || handledDue.get(id) === stored.nextAt)) return null; // turned off, edited, or already run for this time
      const now = deps.now();
      // Just started and its AI isn't listed yet (Ollama still starting): leave it due for a later check.
      if (!manual && stored.kind === "ai" && !deps.isConnected(stored.modelId) && now.getTime() - startedAt < STARTUP_GRACE_MS) return null;
      const schedule = { ...stored, lastAiRunAt: later(stored.lastAiRunAt, aiRanAt.get(id)) };
      const result = await runSchedule(schedule, safeDeps, now);
      // Remember first, then save: if the save fails, the next check still knows.
      if (!manual || dueSchedules([stored], now).length) handledDue.set(id, stored.nextAt);
      if (result.outcome.ranAi) aiRanAt.set(id, now.toISOString());
      try {
        await deps.update(id, (current) => applyOutcome(current, result.outcome, now, { manual }), result.spendUsd);
      } catch (err) {
        const month = monthKey(now);
        if (unsaved.month !== month) Object.assign(unsaved, { month, usd: 0 });
        unsaved.usd += Number(result.spendUsd) || 0;
        console.warn("Roundtable: a schedule ran but couldn't be saved.", err);
        result.notice = combineNotices([result.notice, { message: `"${stored.name}" ran, but Roundtable couldn't save that it did. It won't run again until its next time.`, warn: true }]);
      }
      return result;
    });
    queue = job.catch(() => {});
    try {
      return await job;
    } catch (err) {
      console.warn("Roundtable: a schedule couldn't run.", err);
      return { error: err };
    } finally {
      running.delete(id);
    }
  }

  /** Run every due schedule once, then show ONE notice for all of them. A tick that starts while one is still going does nothing. */
  async function tick() {
    if (ticking) return [];
    ticking = true;
    try {
      const results = [];
      for (const s of dueSchedules(listNow(), deps.now())) results.push(await runOne(s.id, { manual: false }));
      const done = results.filter(Boolean);
      const notice = combineNotices(done.map((r) => r.notice));
      if (notice) deps.notify?.(notice);
      return done;
    } finally {
      ticking = false;
    }
  }

  /** Run one schedule by hand (Home's "Run now"), with its own notice. */
  async function runNow(id) {
    const result = await runOne(id, { manual: true });
    if (result?.notice) deps.notify?.(result.notice);
    return result;
  }

  return { tick, runNow, isRunning: (id) => running.has(id) };
}
