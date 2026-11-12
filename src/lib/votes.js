// votes.js – blind taste test results and the scoreboard.
//
// Two kinds of blind vote are saved (both stay readable forever):
//   Two models:    { at, models: ["modelA", "modelB"], winner: "modelA" }
//                  `winner: null` means "it's a tie".
//   Three or more: { at, models: ["a", "b", "c", "d"], ranking: ["c", "a", "d"] }
//                  `ranking` lists 1st, 2nd and 3rd place, in that order.
//
// Points: 1st = 5, 2nd = 3, 3rd = 1, lower = 0.
// A two-model vote counts as 1st (5) for the winner and 2nd (3) for the other;
// a tie gives both 4. That conversion happens here each time the votes are
// read (see votePlacements). The saved votes themselves are never rewritten.
//
// The same saved list also holds Compare's "Pick the best" records
// (type: "pick", see winners.js). Everything here skips those.

import { get, set } from "./storage.js";

/** Points for 1st, 2nd and 3rd place. */
export const PLACE_POINTS = [5, 3, 1];
/** Points each model gets when a two-model vote is a tie (halfway between 5 and 3). */
export const TIE_POINTS = 4;

/** Is this saved entry a blind-test vote (and not a Compare pick)? */
export function isBlindVote(entry) {
  return entry?.type !== "pick" && Array.isArray(entry?.models);
}

/** Pure: only the blind-test votes from the saved list. */
export function blindVotes(entries) {
  return (entries ?? []).filter(isBlindVote);
}

/**
 * Save one two-model blind-test result.
 * @param {string[]} models    the model ids that competed
 * @param {string|null} winner the id the user picked, or null for a tie
 */
export async function recordVote(models, winner) {
  if (!Array.isArray(models) || models.length < 2) {
    throw new Error("A vote needs at least two models.");
  }
  if (winner !== null && !models.includes(winner)) {
    throw new Error(`The winner "${winner}" wasn't one of the models in this round.`);
  }
  const votes = await get("votes", []);
  votes.push({ at: new Date().toISOString(), models, winner });
  await set("votes", votes);
}

/**
 * Save one ranked blind-test result (3 or more models).
 * @param {string[]} models   the model ids that competed, in A, B, C order
 * @param {string[]} ranking  the ids placed 1st, 2nd and 3rd, in that order
 */
export async function recordRanking(models, ranking) {
  if (!Array.isArray(models) || models.length < 3) {
    throw new Error("A ranking needs at least three models.");
  }
  if (!Array.isArray(ranking) || ranking.length !== PLACE_POINTS.length) {
    throw new Error("A ranking needs a 1st, 2nd and 3rd place.");
  }
  const stranger = ranking.find((id) => !models.includes(id));
  if (stranger !== undefined) {
    throw new Error(`"${stranger}" wasn't one of the models in this round.`);
  }
  const votes = await get("votes", []);
  votes.push({ at: new Date().toISOString(), models, ranking });
  await set("votes", votes);
}

/**
 * Pure: what one saved vote is worth to each model in it. Works for both
 * saved shapes, so old votes never need to be converted on disk.
 * `place` is 1, 2 or 3; "tie" for a tied two-model vote; null for no medal.
 * A model that appears twice in a round (tested against itself) is counted
 * once, with its best place.
 * @returns {{modelId: string, place: 1|2|3|"tie"|null, points: number}[]}
 */
export function votePlacements(vote) {
  if (!isBlindVote(vote)) return [];
  const models = [...new Set(vote.models)]; // a Set removes duplicates
  if (Array.isArray(vote.ranking)) {
    return models.map((modelId) => {
      const index = vote.ranking.indexOf(modelId); // first (best) place; -1 if not ranked
      const onPodium = index >= 0 && index < PLACE_POINTS.length;
      return { modelId, place: onPodium ? index + 1 : null, points: onPodium ? PLACE_POINTS[index] : 0 };
    });
  }
  // Older / two-model shape: a winner, or null for a tie.
  if (vote.winner === null || vote.winner === undefined) {
    return models.map((modelId) => ({ modelId, place: "tie", points: TIE_POINTS }));
  }
  return models.map((modelId) =>
    modelId === vote.winner ? { modelId, place: 1, points: PLACE_POINTS[0] } : { modelId, place: 2, points: PLACE_POINTS[1] },
  );
}

/**
 * Pure: medals and points per model.
 * `perRound` = points divided by rounds played, so a model that played more
 * rounds doesn't lead just because it played more.
 * @param {object[]} votes  the saved list (Compare picks in it are skipped)
 * @param {"points"|"perRound"} [sortBy="points"]
 * @returns {{modelId: string, points: number, rounds: number, perRound: number, first: number, second: number, third: number, ties: number}[]}
 */
export function computePoints(votes, sortBy = "points") {
  const board = new Map(); // modelId -> row
  for (const vote of blindVotes(votes)) {
    for (const { modelId, place, points } of votePlacements(vote)) {
      if (!board.has(modelId)) board.set(modelId, { modelId, points: 0, rounds: 0, perRound: 0, first: 0, second: 0, third: 0, ties: 0 });
      const row = board.get(modelId);
      row.rounds += 1;
      row.points += points;
      if (place === 1) row.first += 1;
      else if (place === 2) row.second += 1;
      else if (place === 3) row.third += 1;
      else if (place === "tie") row.ties += 1;
    }
  }
  const rows = [...board.values()].map((row) => ({ ...row, perRound: row.points / row.rounds }));
  const byPoints = (a, b) => b.points - a.points || b.perRound - a.perRound;
  const byPerRound = (a, b) => b.perRound - a.perRound || b.points - a.points;
  // Last resort: sort by name, so the order is always the same.
  return rows.sort((a, b) => (sortBy === "perRound" ? byPerRound(a, b) : byPoints(a, b)) || a.modelId.localeCompare(b.modelId));
}

/**
 * Pure function: count wins and rounds per model, best first.
 * (A "win" is a 1st place; the scoreboard screen now uses computePoints.)
 * @returns {{modelId: string, wins: number, rounds: number}[]}
 */
export function computeScoreboard(votes) {
  const board = new Map(); // modelId -> { modelId, wins, rounds }
  for (const vote of blindVotes(votes)) {
    for (const { modelId, place } of votePlacements(vote)) {
      if (!board.has(modelId)) board.set(modelId, { modelId, wins: 0, rounds: 0 });
      const row = board.get(modelId);
      row.rounds += 1;
      if (place === 1) row.wins += 1;
    }
  }
  // Sort: most wins first; on a tie, the better win rate first; then by name so the order is stable.
  return [...board.values()].sort(
    (a, b) => b.wins - a.wins || b.wins / b.rounds - a.wins / a.rounds || a.modelId.localeCompare(b.modelId),
  );
}

/** The scoreboard built from all saved votes. */
export async function scoreboard() {
  return computeScoreboard(await get("votes", []));
}

/** Totals for the scoreboard header: {total, ties}. Compare picks aren't counted. */
export function voteTotals(votes) {
  const blind = blindVotes(votes);
  return { total: blind.length, ties: blind.filter((v) => !Array.isArray(v.ranking) && v.winner === null).length };
}
