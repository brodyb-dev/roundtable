import { test } from "node:test";
import assert from "node:assert/strict";
import { countCall, usageRows } from "../src/lib/workspace/usage.js";

test("countCall adds tokens and cost per AI, and to the project's total", () => {
  const p = { spentTotal: 0.5 };
  countCall(p, "a", { costUsd: 0.01, inTok: 100, outTok: 50 });
  countCall(p, "a", { costUsd: 0.02, inTok: 10, outTok: 5 });
  countCall(p, "b", { costUsd: 0, inTok: 1000, outTok: 0 });
  assert.equal(Math.round(p.spentTotal * 1000), 530);
  assert.deepEqual(p.usage.a, { calls: 2, inTok: 110, outTok: 55, cost: 0.03 });
  const rows = usageRows(p);
  assert.deepEqual(rows.map((r) => r.modelId), ["b", "a"]);
  assert.equal(rows[0].tokens, 1000);
  assert.ok(Math.abs(rows[0].share + rows[1].share - 1) < 1e-9);
});

test("usageRows: a project from before has no rows; missing tokens count as 0", () => {
  assert.deepEqual(usageRows({}), []);
  const p = {};
  countCall(p, "x", { costUsd: "0.004" });
  assert.equal(p.usage.x.inTok, 0);
  assert.equal(p.spentTotal, 0.004);
});

test("madeLines: the run's real file changes, for the Lead's summary", async () => {
  const { madeLines } = await import("../src/lib/workspace/loop.js");
  assert.deepEqual(madeLines({ "index.html": "saved", "styles.css": "deleted", "a.txt": "kept" }), ["Saved index.html", "Deleted styles.css", "Kept (you said no to deleting it) a.txt"]);
  assert.deepEqual(madeLines(undefined), []);
});
