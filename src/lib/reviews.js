// reviews.js – Accept / Accept with rework / Reject on each answer (from AI Hub v0.2).
// Saved under the "reviews" key as a list of
//   { msgId, modelId, review: "accept"|"rework"|"reject", comment?, at }
// One review per answer: reviewing again replaces the old one.
// Never stores the answer text, only the verdict.

export const REVIEWS = [
  { id: "accept", label: "Accept" },
  { id: "rework", label: "Accept w/ rework" },
  { id: "reject", label: "Reject" },
];

/** Pure: a new list with this answer's review set (or cleared with review = null). */
export function setReview(reviews, { msgId, modelId, review, comment, category, at = new Date().toISOString() }) {
  const rest = reviews.filter((r) => r.msgId !== msgId);
  if (!review) return rest;
  return [...rest, { msgId, modelId, review, ...(comment ? { comment } : {}), ...(category ? { category } : {}), at }];
}

/**
 * Pure: counts per AI, best approval first.
 * Approval score: accept = 1, rework = 0.5, reject = 0, averaged (0-100%).
 */
export function reviewsByModel(reviews) {
  const rows = new Map();
  for (const r of reviews) {
    if (!rows.has(r.modelId)) rows.set(r.modelId, { modelId: r.modelId, accept: 0, rework: 0, reject: 0, total: 0 });
    const row = rows.get(r.modelId);
    row[r.review]++;
    row.total++;
  }
  return [...rows.values()]
    .map((row) => ({ ...row, score: Math.round(((row.accept + row.rework * 0.5) / row.total) * 100) }))
    .sort((a, b) => b.score - a.score || b.total - a.total);
}

/** Pure: the overall approval score, or null with no reviews. */
export function approvalScore(reviews) {
  if (!reviews.length) return null;
  const points = reviews.reduce((sum, r) => sum + (r.review === "accept" ? 1 : r.review === "rework" ? 0.5 : 0), 0);
  return Math.round((points / reviews.length) * 100);
}

/** Pure: reviews inside a period, using the same filter as the usage log. */
export function reviewsSince(reviews, since) {
  return since ? reviews.filter((r) => r.at >= since) : reviews;
}
