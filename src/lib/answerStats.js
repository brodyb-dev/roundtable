// answerStats.js – how each AI performs on answers, for the Usage page's "Answers by AI" (tested).
// From the usage log (lib/costs.js) and your Accept / Rework / Reject reviews (lib/reviews.js).
// Speed ("ms") is saved with each usage record from v1.0.3 on; older records have none,
// so an AI with only older records shows no speed rather than a wrong one.

import { reviewsByModel } from "./reviews.js";

/**
 * @param {object[]} events  usage records ({modelId, servedBy, kind, ms?, outTok, costUsd, cached})
 * @param {object[]} reviews {modelId, review}
 * @param {{ kind?: string, sort?: "answers"|"cost"|"speed"|"approval" }} opts  kind: "" = everywhere
 * @returns {{ modelId, answers, avgMs: number|null, avgOut: number, costPer: number, approval: number|null, reviewed: number }[]}
 */
export function answerRows(events, reviews = [], { kind = "", sort = "answers" } = {}) {
  const rows = new Map();
  for (const e of events) {
    if (e.cached || e.kind === "judge") continue; // cache hits and judge calls aren't answers
    if (kind && (e.kind ?? "chat") !== kind) continue;
    const id = e.servedBy ?? e.modelId;
    const row = rows.get(id) ?? { modelId: id, answers: 0, msSum: 0, msCount: 0, outSum: 0, cost: 0 };
    row.answers += 1;
    if (Number.isFinite(e.ms) && e.ms > 0) (row.msSum += e.ms), (row.msCount += 1);
    row.outSum += e.outTok || 0;
    row.cost += e.costUsd || 0;
    rows.set(id, row);
  }
  const verdicts = new Map(reviewsByModel(reviews).map((r) => [r.modelId, r]));
  const list = [...rows.values()].map((r) => {
    const v = verdicts.get(r.modelId);
    return {
      modelId: r.modelId,
      answers: r.answers,
      avgMs: r.msCount ? r.msSum / r.msCount : null,
      avgOut: r.outSum / r.answers,
      costPer: r.cost / r.answers,
      approval: v?.total ? v.score : null, // 0-100: accept = 1, rework = 0.5, reject = 0
      reviewed: v?.total ?? 0,
    };
  });
  const by = {
    answers: (a, b) => b.answers - a.answers,
    cost: (a, b) => a.costPer - b.costPer,
    speed: (a, b) => (a.avgMs ?? Infinity) - (b.avgMs ?? Infinity),
    approval: (a, b) => (b.approval ?? -1) - (a.approval ?? -1),
  }[sort] ?? ((a, b) => b.answers - a.answers);
  return list.sort(by);
}

/** Pure: "fastest: X · cheapest per answer: Y" for the closed dropdown (names via labelOf). */
export function answersHeadline(rows, labelOf = (id) => id) {
  const timed = rows.filter((r) => r.avgMs !== null);
  const fastest = timed.sort((a, b) => a.avgMs - b.avgMs)[0];
  // Only AIs that cost something: a plan or a local AI shows 0 here, which isn't "cheap", just not counted.
  const cheapest = [...rows].filter((r) => r.answers >= 2 && r.costPer > 0).sort((a, b) => a.costPer - b.costPer)[0];
  const parts = [];
  if (fastest) parts.push(`fastest: ${labelOf(fastest.modelId)}`);
  if (cheapest) parts.push(`cheapest paid: ${labelOf(cheapest.modelId)} ($${cheapest.costPer.toFixed(3)} an answer)`);
  return parts.join(" · ") || `${rows.length} ${rows.length === 1 ? "AI" : "AIs"}`;
}

/** Pure: nearest-rank percentile on a sorted ascending array of numbers. */
function percentile(sorted, p) {
  if (!sorted.length) return null;
  if (p === 50 && sorted.length % 2 === 0) {
    const mid = sorted.length / 2;
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Pure: plain-English speed spread, paid-call cost spread, and cache/estimate breakdown.
 * Tail numbers (90%) require at least 3 samples so tiny datasets never show misleading spikes.
 */
export function speedAndSavingsStats(events = []) {
  const timed = events
    .filter((e) => !e.cached && Number.isFinite(e.ms) && e.ms > 0)
    .map((e) => e.ms)
    .sort((a, b) => a - b);
  const paid = events
    .filter((e) => !e.cached && Number(e.costUsd) > 0)
    .map((e) => Number(e.costUsd))
    .sort((a, b) => a - b);
  const inTok = events.reduce((s, e) => s + (Number(e.inTok) || 0), 0);
  const promptCacheTok = events.reduce((s, e) => s + (Number(e.cacheReadTok) || 0), 0);
  const promptCacheSavedUsd = events.reduce((s, e) => s + (Number(e.promptCacheSavedUsd) || 0), 0);
  const answerCacheHits = events.filter((e) => e.cached).length;
  const answerCacheSavedUsd = events.reduce((s, e) => s + (Number(e.savedUsd) || 0), 0);
  const estimatedCalls = events.filter((e) => e.estimated).length;
  return {
    timedCount: timed.length,
    typicalMs: percentile(timed, 50),
    p90Ms: timed.length >= 3 ? percentile(timed, 90) : null,
    paidCount: paid.length,
    typicalCostUsd: percentile(paid, 50),
    p90CostUsd: paid.length >= 3 ? percentile(paid, 90) : null,
    answerCacheHits,
    answerCacheSavedUsd,
    promptCachePct: inTok > 0 ? Math.round((100 * promptCacheTok) / inTok) : 0,
    promptCacheSavedUsd,
    estimatedPct: events.length ? Math.round((100 * estimatedCalls) / events.length) : 0,
  };
}

/**
 * Pure: per-project and per-seat breakdown, plus rework (round > 1) call count and cost.
 * Events recorded before per-project tagging have no projectId and are counted separately as untagged.
 */
export function projectUsageStats(events = []) {
  const byProject = new Map();
  const bySeat = new Map();
  let reworkCalls = 0;
  let reworkUsd = 0;
  let totalProjectUsd = 0;
  let taggedCalls = 0;
  let untaggedAgentCalls = 0;
  for (const e of events) {
    if (!e.projectId) {
      if (["agent", "manager", "reviewer"].includes(e.kind)) untaggedAgentCalls += 1;
      continue;
    }
    taggedCalls += 1;
    const usd = Number(e.costUsd) || 0;
    const isRework = Number(e.round) > 1;
    totalProjectUsd += usd;
    if (isRework) {
      reworkCalls += 1;
      reworkUsd += usd;
    }
    const p = byProject.get(e.projectId) ?? { projectId: e.projectId, calls: 0, reworkCalls: 0, reworkUsd: 0, costUsd: 0 };
    p.calls += 1;
    p.costUsd += usd;
    if (isRework) {
      p.reworkCalls += 1;
      p.reworkUsd += usd;
    }
    byProject.set(e.projectId, p);
    const seatKey = e.seat || "other";
    const s = bySeat.get(seatKey) ?? { seat: seatKey, calls: 0, reworkCalls: 0, costUsd: 0 };
    s.calls += 1;
    s.costUsd += usd;
    if (isRework) s.reworkCalls += 1;
    bySeat.set(seatKey, s);
  }
  const projects = [...byProject.values()].sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls || a.projectId.localeCompare(b.projectId));
  const seats = [...bySeat.values()].sort((a, b) => b.costUsd - a.costUsd || b.calls - a.calls || a.seat.localeCompare(b.seat));
  return { projects, seats, taggedCalls, untaggedAgentCalls, reworkCalls, reworkUsd, totalProjectUsd };
}
