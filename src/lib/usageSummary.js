// usageSummary.js – the four numbers at the top of the Usage page:
// what you spent, how many questions you asked and which AI you used most.
// ("Rated best" was removed in the rework: Roundtable no longer ranks AIs.)
// Pure, tested in tests/usage.test.js.

import { summarize, perModel } from "./costs.js";

/**
 * Pure: the short summary for a period.
 * @param {object[]} events  usage events already filtered to the period
 * @returns {{
 *   totalUsd: number, estimated: boolean, questions: number,
 *   mostUsed: {modelId: string, answers: number} | null,
 * }}
 */
export function usageSummary(events) {
  const totals = summarize(events);

  // Most used = the AI with the most answers. perModel() sorts by cost, so
  // sort a copy by answers ([...list] copies, so the original isn't changed).
  const byAnswers = [...perModel(events)].sort((a, b) => b.answers - a.answers);
  const most = byAnswers[0] ?? null;

  return {
    totalUsd: totals.totalUsd,
    estimated: totals.estimatedUsd > 0,
    questions: totals.questions,
    mostUsed: most ? { modelId: most.modelId, answers: most.answers } : null,
  };
}
