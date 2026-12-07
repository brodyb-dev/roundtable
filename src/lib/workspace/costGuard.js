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
  return costForTokens(modelId, estimateTokens(promptText), kind, overrides);
}

/**
 * The same as callCost, for a prompt of `chars` characters (about 4 per token, like estimateTokens).
 * For estimates: no need to build a long dummy string just to measure it.
 */
export function callCostChars(modelId, chars, kind = "chat", overrides = {}) {
  return costForTokens(modelId, Math.ceil(Math.max(0, chars) / 4), kind, overrides);
}

/** Dollars for `inTok` prompt tokens plus a typical answer of this kind (0 = free, null = price unknown). */
function costForTokens(modelId, inTok, kind, overrides) {
  if (!modelId) return 0;
  const price = priceFor(modelId, overrides);
  if (!price) return null;
  const outTok = OUT_TOKENS[kind] ?? OUT_TOKENS.chat;
  return (inTok * price.input + outTok * price.output) / 1_000_000;
}

/**
 * Estimate for running a plan: each task's worker call plus 1 review (low) up
 * to `cap` rounds of both (high), plus the Lead's summary.
 * @param {{tasks, seats, promptChars: number, cap: number, overrides?}} p
 * @returns {{ low: number, high: number, unknown: boolean }}  unknown = some model has no known price
 */
export function estimateRun({ tasks, seats, promptChars = 4000, growthChars = 0, cap = 3, overrides = {}, asks = false, fixRound = false }) {
  let low = 0;
  let high = 0;
  let unknown = false;
  const add = (modelId, kind, times, chars = promptChars) => {
    const c = callCostChars(modelId, chars, kind, overrides);
    if (c === null) unknown = true;
    return (c ?? 0) * times;
  };
  const seatOf = (key) => (seats.find((s) => (s.key ?? s.role) === key) ?? seats.find((s) => s.role === key))?.modelId;
  let builtSoFar = 0;
  for (const t of tasks) {
    const worker = seatOf(t.seat);
    const role = (seats.find((s) => (s.key ?? s.role) === t.seat) ?? {}).role ?? t.seat;
    const kind = role === "builder" ? "build" : "research";
    const checker = t.checker && t.checker !== "none" ? seatOf(t.checker) : null;
    const rival = t.compareWith ? seatOf(t.compareWith) : null; // a comparison: the second Builder works once too
    const workChars = growthChars > 0 ? Math.min(role === "builder" ? 60000 : 24000, promptChars + builtSoFar * growthChars) : promptChars;
    const revChars = growthChars > 0 ? Math.min(24000, promptChars + (builtSoFar + (role === "builder" ? 1 : 0)) * growthChars) : promptChars;
    low += add(worker, kind, 1, workChars) + add(rival, "build", 1, workChars) + add(checker, "review", 1, revChars);
    high += add(worker, kind, cap, workChars) + add(rival, "build", 1, workChars) + add(checker, "review", cap, revChars);
    if (asks) high += add(worker, "research", 1, revChars) + add(worker, kind, 1, workChars); // a possible question to a teammate: their answer, then the task again
    if (role === "builder") builtSoFar += 1;
  }
  const finalChars = growthChars > 0 ? Math.min(24000, promptChars + builtSoFar * growthChars) : promptChars;
  const summary = add(seatOf("lead"), "summary", 1, finalChars);
  // One task's worth (at most rounds), worked out BEFORE the fix rounds are added: before, it was
  // worked out after, so the fix rounds were counted twice in the high end.
  const perTask = high / Math.max(1, tasks.length);
  // "Run to the end" may add a fix round: a whole-project check, a plan, and about two tasks' work and review.
  // Up to 3 fix rounds (MAX_FIX_ROUNDS in loop.js).
  if (fixRound && tasks.length) high += 3 * (add(seatOf("lead"), "review", 1, finalChars) + add(seatOf("lead"), "plan", 1, finalChars) + 2 * perTask);
  high += tasks.length * add(seatOf("lead"), "plan", 1, finalChars) + perTask; // a possible Lead step-in per task, and the extra rounds it can start (about one more task's worth)
  return { low: low + summary, high: high + summary, unknown };
}

/**
 * Pure: a typed "Stop and ask past" amount as a run limit. Keeps up to 4 decimals (so $0.005 works)
 * and never rounds a positive amount down to 0, because 0 would mean "no limit" in overLimit.
 * Not a positive number: the default limit.
 */
export function limitFrom(value) {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return DEFAULT_LIMIT;
  return Math.max(0.0001, Math.round(v * 10000) / 10000);
}

/** Should the run pause before a call that may cost `next`? */
export function overLimit(spent, next, limit = DEFAULT_LIMIT) {
  return limit > 0 && spent + (next ?? 0) > limit + 1e-9;
}

/**
 * Pure: dollars as text. Amounts under a cent keep up to 4 decimals ("$0.005", "$0.0029"), so a
 * half-cent limit doesn't show as "$0.01" or "$0.00".
 */
export function dollars(n) {
  const v = Number(n) || 0;
  if (v > 0 && v < 0.0001) return "under $0.0001";
  if (v > 0 && v < 0.01) return `$${v.toFixed(4).replace(/0+$/, "")}`;
  return `$${v.toFixed(2)}`;
}

/** "$0.04 to $0.12" (or "Free" when it costs nothing). Under a cent shows as "$0.004". */
export function rangeText({ low, high, unknown }) {
  if (!high && !unknown) return "Free (local AIs or your plan)";
  return `${dollars(low)} to ${dollars(high)}${unknown ? ", plus AIs with no known price" : ""}`;
}
