import { test } from "node:test";
import assert from "node:assert/strict";
import { rankItems } from "../src/lib/goTo.js";

const items = [
  { kind: "Place", label: "Brain" },
  { kind: "Chat", label: "Trip budget for March" },
  { kind: "Note", label: "budget.md", detail: "projects/home/budget.md" },
  { kind: "Settings", label: "API keys" },
];

test("empty query keeps the given order", () => {
  assert.deepEqual(rankItems(items, "").map((i) => i.label), ["Brain", "Trip budget for March", "budget.md", "API keys"]);
});

test("label start beats word start; every word must match", () => {
  assert.deepEqual(rankItems(items, "bud").map((i) => i.label), ["budget.md", "Trip budget for March"]);
  assert.deepEqual(rankItems(items, "budget march").map((i) => i.label), ["Trip budget for March"]);
  assert.deepEqual(rankItems(items, "settings").map((i) => i.label), ["API keys"]); // kind counts too
  assert.deepEqual(rankItems(items, "zzz"), []);
});
