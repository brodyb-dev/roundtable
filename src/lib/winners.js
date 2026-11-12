// winners.js – "Pick the best" in Compare: which answer won which category.
//
// No AI is involved: the person clicks, and we remember it. Each pick is one
// small record:
//   { type: "pick", at, qid, category: "accurate", modelId,
//     candidates: ["modelA", "modelB"], questionType: "Coding" }
// - qid: the question's id. One winner per question per category.
// - candidates: every model that answered that question.
// - questionType: Coding, Writing, ... (from categories.js), so the Usage page
//   can later show which model is best at what.
// The question and answer text are never saved here.
//
// WHERE IT'S SAVED: in the same list as the blind-test votes (the "votes"
// storage key), marked with type: "pick". That way "Reset scoreboard" and
// Settings > "Delete all" clear picks too. Blind votes in that list are never
// changed by this file.

import { get, set } from "./storage.js";

/** The categories a person can award, in display order. */
export const WIN_CATEGORIES = [
  { id: "overall", label: "Best overall" },
  { id: "accurate", label: "Most accurate" },
  { id: "clearest", label: "Clearest" },
  { id: "code", label: "Best for code" },
  { id: "cheapest", label: "Cheapest good answer" },
];

/** "Most accurate" for "accurate" (the id itself if we don't know it). */
export function categoryLabel(id) {
  return WIN_CATEGORIES.find((c) => c.id === id)?.label ?? id;
}

/** Is this saved entry a Compare pick (and not a blind-test vote)? */
export function isPick(entry) {
  return entry?.type === "pick";
}

/** Pure: only the Compare picks from the saved list. */
export function picksOnly(entries) {
  return (entries ?? []).filter(isPick);
}

/**
 * Pure: a new list with this question's winner for one category set.
 * Pass `modelId: null` to undo the pick. Everything else in the list is kept as it is.
 * @param {object[]} entries  the saved list (blind votes and picks)
 * @param {{qid: string, category: string, modelId: string|null, candidates?: string[], questionType?: string, at?: string}} pick
 */
export function setPick(entries, { qid, category, modelId, candidates = [], questionType = "Other", at = new Date().toISOString() }) {
  if (!qid) throw new Error("A pick needs the question's id.");
  if (!WIN_CATEGORIES.some((c) => c.id === category)) throw new Error(`Unknown category "${category}".`);
  // Drop the old winner for this question + category (there can be only one).
  const rest = entries.filter((e) => !(isPick(e) && e.qid === qid && e.category === category));
  if (!modelId) return rest;
  return [...rest, { type: "pick", at, qid, category, modelId, candidates: [...candidates], questionType }];
}

/** Pure: a new list without any pick for this question (e.g. its column was removed). */
export function clearPicks(entries, qid, modelId = null) {
  return entries.filter((e) => !(isPick(e) && e.qid === qid && (modelId === null || e.modelId === modelId)));
}

/**
 * Pure: wins per model, most wins first.
 * @returns {{modelId: string, total: number, byCategory: Object<string, number>}[]}
 *          byCategory has every category id, 0 if never won.
 */
export function winsByModel(entries) {
  const rows = new Map(); // modelId -> row
  for (const pick of picksOnly(entries)) {
    if (!rows.has(pick.modelId)) {
      const byCategory = Object.fromEntries(WIN_CATEGORIES.map((c) => [c.id, 0])); // { overall: 0, accurate: 0, ... }
      rows.set(pick.modelId, { modelId: pick.modelId, total: 0, byCategory });
    }
    const row = rows.get(pick.modelId);
    if (!(pick.category in row.byCategory)) continue; // a category from another version: skip it
    row.byCategory[pick.category] += 1;
    row.total += 1;
  }
  return [...rows.values()].filter((r) => r.total > 0).sort((a, b) => b.total - a.total || a.modelId.localeCompare(b.modelId));
}

/**
 * Pure: per question type (Coding, Writing, ...), which models won most.
 * Made for the Usage page ("which model is best at what").
 * @param {object[]} entries
 * @param {string|null} [category]  count only this category, e.g. "overall" (null = all)
 * @returns {{questionType: string, picks: number, models: {modelId: string, wins: number}[]}[]}
 *          Types with the most picks first; inside each, the model with the most wins first.
 */
export function winsByQuestionType(entries, category = null) {
  const types = new Map(); // questionType -> Map(modelId -> wins)
  for (const pick of picksOnly(entries)) {
    if (category && pick.category !== category) continue;
    const type = pick.questionType || "Other";
    if (!types.has(type)) types.set(type, new Map());
    const wins = types.get(type);
    wins.set(pick.modelId, (wins.get(pick.modelId) ?? 0) + 1);
  }
  return [...types.entries()]
    .map(([questionType, wins]) => {
      const models = [...wins.entries()].map(([modelId, n]) => ({ modelId, wins: n })).sort((a, b) => b.wins - a.wins || a.modelId.localeCompare(b.modelId));
      return { questionType, picks: models.reduce((sum, m) => sum + m.wins, 0), models };
    })
    .sort((a, b) => b.picks - a.picks || a.questionType.localeCompare(b.questionType));
}

// ---------- Saving (the only part that touches storage) ----------

// Saving is "read the list, change it, write it back". If two clicks did that
// at the same moment, the second could overwrite the first. So each save
// waits for the one before it.
// NEW CONCEPT – a promise chain used as a queue: `lastSave` is always the
// newest save; the next one starts only when it has finished.
let lastSave = Promise.resolve();
function inTurn(job) {
  lastSave = lastSave.then(job, job); // run `job` whether the previous save worked or failed
  return lastSave;
}

/** Every saved Compare pick. */
export async function loadPicks() {
  return picksOnly(await get("votes", []));
}

/** Save (or with `modelId: null`, undo) one pick. */
export function savePick(pick) {
  return inTurn(async () => set("votes", setPick(await get("votes", []), pick)));
}

/** Forget the picks for a question (all of them, or only one model's). */
export function forgetPicks(qid, modelId = null) {
  return inTurn(async () => set("votes", clearPicks(await get("votes", []), qid, modelId)));
}
