import { test } from "node:test";
import assert from "node:assert/strict";
import { computeScoreboard, recordVote, scoreboard } from "../src/lib/votes.js";

test("scoreboard counts wins and rounds, best first", () => {
  const votes = [
    { models: ["a", "b"], winner: "a" },
    { models: ["a", "b"], winner: "b" },
    { models: ["a", "c"], winner: "a" },
    { models: ["b", "c"], winner: null }, // tie
  ];
  assert.deepEqual(computeScoreboard(votes), [
    { modelId: "a", wins: 2, rounds: 3 },
    { modelId: "b", wins: 1, rounds: 3 },
    { modelId: "c", wins: 0, rounds: 2 },
  ]);
});

test("equal wins: better win rate ranks higher", () => {
  const votes = [
    { models: ["x", "y"], winner: "x" },
    { models: ["x", "z"], winner: "z" },
    { models: ["y", "z"], winner: "y" },
  ];
  // x: 1/2, y: 1/2, z: 1/2 -> all equal, so sorted by name
  assert.deepEqual(
    computeScoreboard(votes).map((r) => r.modelId),
    ["x", "y", "z"],
  );
  const more = [...votes, { models: ["y", "w"], winner: "w" }];
  // y now has 1 win in 3 rounds, so it drops below x and z (1 in 2)
  assert.deepEqual(
    computeScoreboard(more).map((r) => r.modelId),
    ["w", "x", "z", "y"],
  );
});

test("no votes gives an empty scoreboard", () => {
  assert.deepEqual(computeScoreboard([]), []);
});

test("recordVote saves votes and rejects bad ones", async () => {
  await recordVote(["m1", "m2"], "m1");
  await recordVote(["m1", "m2"], null);
  const board = await scoreboard();
  assert.deepEqual(board, [
    { modelId: "m1", wins: 1, rounds: 2 },
    { modelId: "m2", wins: 0, rounds: 2 },
  ]);
  await assert.rejects(recordVote(["m1"], "m1"), /at least two/);
  await assert.rejects(recordVote(["m1", "m2"], "m3"), /wasn't one of the models/);
});
