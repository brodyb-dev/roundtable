import { test } from "node:test";
import assert from "node:assert/strict";
import { answerRows, answersHeadline } from "../src/lib/answerStats.js";

const events = [
  { modelId: "a", kind: "chat", ms: 2000, outTok: 100, costUsd: 0.01 },
  { modelId: "a", kind: "agent", ms: 4000, outTok: 300, costUsd: 0.03 },
  { modelId: "b", kind: "chat", outTok: 50, costUsd: 0 }, // older record: no speed
  { modelId: "b", kind: "chat", outTok: 150, costUsd: 0 },
  { modelId: "a", kind: "chat", cached: true, costUsd: 0 }, // cache hits aren't answers
  { modelId: "c", kind: "judge", ms: 100, costUsd: 0.5 }, // judge calls aren't answers
];

test("answerRows: per AI answers, speed, length, cost and approval", () => {
  const rows = answerRows(events, [{ modelId: "a", review: "accept" }, { modelId: "a", review: "rework" }]);
  assert.deepEqual(rows.map((r) => r.modelId), ["a", "b"]);
  const a = rows[0];
  assert.equal(a.answers, 2);
  assert.equal(a.avgMs, 3000);
  assert.equal(a.avgOut, 200);
  assert.ok(Math.abs(a.costPer - 0.02) < 1e-9);
  assert.equal(a.approval, 75);
  assert.equal(rows[1].avgMs, null);
  assert.equal(rows[1].approval, null);
});

test("answerRows: filter by where the call came from, and sort", () => {
  assert.deepEqual(answerRows(events, [], { kind: "agent" }).map((r) => r.modelId), ["a"]);
  assert.deepEqual(answerRows(events, [], { sort: "cost" }).map((r) => r.modelId), ["b", "a"]);
  assert.deepEqual(answerRows(events, [], { sort: "speed" }).map((r) => r.modelId), ["a", "b"]);
});

test("answersHeadline names the fastest and the cheapest", () => {
  assert.equal(answersHeadline(answerRows(events)), "fastest: a · cheapest paid: a ($0.020 an answer)");
});
