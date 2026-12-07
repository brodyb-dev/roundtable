// workspace/usage.js – what a project has used, per AI (tested).
// Every AI call a project makes adds to project.usage[modelId], so the strip at the
// bottom of the project can show tokens and cost per AI. Projects from before
// v1.0.3 start counting from their next call (their total cost was already kept).

/** Max recent per-call token totals persisted for the Office wall-board sparkline. */
export const MAX_BURN_HISTORY = 20;

/** Add one call's tokens and cost to the project's per-AI totals, and to its total cost. */
export function countCall(project, modelId, res) {
  const cost = Number(res?.costUsd) || 0;
  project.spentTotal = (project.spentTotal ?? 0) + cost;
  if (!modelId) return cost;
  const inTok = Number(res?.inTok) || 0;
  const outTok = Number(res?.outTok) || 0;
  const cacheReadTok = Number(res?.cacheReadTokens ?? res?.cacheReadTok) || 0;
  const cacheSavedUsd = Number(res?.promptCacheSavedUsd ?? res?.cacheSavedUsd) || 0;
  project.usage ??= {};
  const row = (project.usage[modelId] ??= { calls: 0, inTok: 0, outTok: 0, cost: 0 });
  row.calls += 1;
  row.inTok += inTok;
  row.outTok += outTok;
  row.cost += cost;
  if (cacheReadTok > 0) row.cacheReadTok = (row.cacheReadTok ?? 0) + cacheReadTok;
  if (cacheSavedUsd > 0) row.cacheSavedUsd = (row.cacheSavedUsd ?? 0) + cacheSavedUsd;
  const stepTok = inTok + outTok;
  if (stepTok > 0) project.burnHistory = [...(project.burnHistory ?? []), stepTok].slice(-MAX_BURN_HISTORY);
  return cost;
}

/** Pure: the per-AI rows, biggest token use first, with each one's share of the tokens. */
export function usageRows(project) {
  const rows = Object.entries(project?.usage ?? {}).map(([modelId, r]) => ({ modelId, ...r, tokens: r.inTok + r.outTok }));
  const total = rows.reduce((s, r) => s + r.tokens, 0);
  return rows.sort((a, b) => b.tokens - a.tokens).map((r) => ({ ...r, share: total ? r.tokens / total : 0 }));
}
