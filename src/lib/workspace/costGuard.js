// workspace/costGuard.js – what a run may cost, and when it pauses.
//
// Before a run: an estimate (low to high) from rough token counts.
// During it: a running total. Before each AI call: if this call could take the
// run past its limit, the run pauses and asks; "Continue" picks up exactly
// where it stopped. Local and subscription AIs cost nothing here.

import { priceFor, estimateTokens } from "../pricing.js";

export const DEFAULT_LIMIT = 1; // dollars per run (each project can change it on its Plan tab)

/** Rough tokens an answer of each kind takes. */
export const OUT_TOKENS = { plan: 600, build: 2500, research: 900, review: 400, summary: 300, chat: 600 };

/** Cost of one call in dollars (0 for free and plan AIs; null when the price is unknown). */
export function callCost(modelId, promptText, kind = "chat", overrides = {}) {
  if (!modelId) return 0;
  const price = priceFor(modelId, overrides);
  if (!price) return null;
  const inTok = estimateTokens(promptText);
  const outTok = OUT_TOKENS[kind] ?? OUT_TOKENS.chat;
  return (inTok * price.input + outTok * price.output) / 1_000_000;
}

/**
 * Estimate for running a plan: each task's worker call plus 1 review (low) up
 * to `cap` rounds of both (high), plus the Lead's summary.
 * @param {{tasks, seats, promptChars: number, cap: number, overrides?}} p
 * @returns {{ low: number, high: number, unknown: boolean }}  unknown = some model has no known price
 */
export function estimateRun({ tasks, seats, promptChars = 4000, cap = 3, overrides = {}, asks = false, fixRound = false }) {
  const prompt = "x".repeat(promptChars);
  let low = 0;
  let high = 0;
  let unknown = false;
  const add = (modelId, kind, times) => {
    const c = callCost(modelId, prompt, kind, overrides);
    if (c === null) unknown = true;
    return (c ?? 0) * times;
  };
  const seatOf = (key) => (seats.find((s) => (s.key ?? s.role) === key) ?? seats.find((s) => s.role === key))?.modelId;
  for (const t of tasks) {
    const worker = seatOf(t.seat);
    const role = (seats.find((s) => (s.key ?? s.role) === t.seat) ?? {}).role ?? t.seat;
    const kind = role === "builder" ? "build" : "research";
    const checker = t.checker && t.checker !== "none" ? seatOf(t.checker) : null;
    const rival = t.compareWith ? seatOf(t.compareWith) : null; // a comparison: the second Builder works once too
    low += add(worker, kind, 1) + add(rival, "build", 1) + add(checker, "review", 1);
    high += add(worker, kind, cap) + add(rival, "build", 1) + add(checker, "review", cap);
    if (asks) high += add(worker, "research", 1) + add(worker, kind, 1); // a possible question to a teammate: their answer, then the task again
  }
  const summary = add(seatOf("lead"), "summary", 1);
  // "Run to the end" may add a fix round: a whole-project check, a plan, and about one task's work and review.
  // Up to 3 fix rounds (MAX_FIX_ROUNDS in loop.js) of up to a few tasks each, plus a Lead step-in per task.
  if (fixRound && tasks.length) high += 3 * (add(seatOf("lead"), "review", 1) + add(seatOf("lead"), "plan", 1) + (2 * high) / tasks.length);
  const perTask = (high - (fixRound ? 0 : 0)) / Math.max(1, tasks.length);
  high += tasks.length * add(seatOf("lead"), "plan", 1) + perTask; // a possible Lead step-in, and the extra rounds it can start (about one more task's worth)
  return { low: low + summary, high: high + summary, unknown };
}

/** Should the run pause before a call that may cost `next`? */
export function overLimit(spent, next, limit = DEFAULT_LIMIT) {
  return limit > 0 && spent + (next ?? 0) > limit + 1e-9;
}

/** "$0.04 to $0.12" (or "Free" when it costs nothing). */
export function rangeText({ low, high, unknown }) {
  const f = (n) => (n < 0.01 && n > 0 ? "under $0.01" : `$${n.toFixed(2)}`);
  if (!high && !unknown) return "Free (local AIs or your plan)";
  return `${f(low)} to ${f(high)}${unknown ? ", plus AIs with no known price" : ""}`;
}
