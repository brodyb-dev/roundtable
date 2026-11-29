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
