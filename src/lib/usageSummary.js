// usageSummary.js – the four numbers at the top of the Usage page:
// what you spent, how many questions you asked, which AI you used most
// and which one you rated best. Pure, tested in tests/usage.test.js.

import { summarize, perModel } from "./costs.js";
import { reviewsByModel } from "./reviews.js";

/** An AI needs at least this many reviews before it can be called "rated best". */
export const MIN_REVIEWS_FOR_BEST = 2;

/**
 * Pure: the short summary for a period.
 * @param {object[]} events  usage events already filtered to the period
 * @param {object[]} reviews  reviews already filtered to the period
 * @returns {{
 *   totalUsd: number, estimated: boolean, questions: number,
 *   mostUsed: {modelId: string, answers: number} | null,
 *   bestRated: {modelId: string, score: number, total: number} | null,
 * }}
 */
export function usageSummary(events, reviews) {
  const totals = summarize(events);

  // Most used = the AI with the most answers. perModel() sorts by cost, so
  // sort a copy by answers ([...list] copies, so the original isn't changed).
  const byAnswers = [...perModel(events)].sort((a, b) => b.answers - a.answers);
  const most = byAnswers[0] ?? null;

  // Rated best = highest approval; reviewsByModel() already puts it first.
  const best = reviewsByModel(reviews).filter((r) => r.total >= MIN_REVIEWS_FOR_BEST)[0] ?? null;

  return {
    totalUsd: totals.totalUsd,
    estimated: totals.estimatedUsd > 0,
    questions: totals.questions,
    mostUsed: most ? { modelId: most.modelId, answers: most.answers } : null,
    bestRated: best ? { modelId: best.modelId, score: best.score, total: best.total } : null,
  };
}
