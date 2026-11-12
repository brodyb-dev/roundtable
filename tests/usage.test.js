// Usage log tests: migration, periods, totals, per model, per day, cache savings, cap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { migrate, filterPeriod, summarize, perModel, perDay, recordUsage, loadUsage, MAX_EVENTS } from "../src/lib/costs.js";
import { set } from "../src/lib/storage.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);
const at = (m, d, hour = 12) => new Date(2026, m, d, hour).toISOString();
const now = new Date(2026, 10, 20, 18); // 20 Nov 2026, evening

const events = [
  { at: at(9, 1), modelId: "claude-haiku-5-5", servedBy: "claude-haiku-5-5", inTok: 100, outTok: 200, costUsd: 0.5, kind: "chat", qid: "q0" },
  { at: at(10, 1), modelId: "claude-opus-5-5", servedBy: "claude-opus-5-5", inTok: 10, outTok: 20, costUsd: 0.02, kind: "chat", qid: "q1" },
  { at: at(10, 19), modelId: "ollama:qwen3:8b", servedBy: "ollama:qwen3:8b", inTok: 5, outTok: 7, costUsd: 0, kind: "compare", qid: "q2" },
  { at: at(10, 19), modelId: "claude-opus-5-5", servedBy: "claude-sonnet-5-5", inTok: 5, outTok: 9, costUsd: 0.01, kind: "compare", qid: "q2" },
  { at: at(10, 20), modelId: "deepseek-chat", servedBy: "deepseek-chat", inTok: 1, outTok: 1, costUsd: 0.001, estimated: true, kind: "judge", qid: "q3" },
  { at: at(10, 20), modelId: "claude-haiku-5-5", servedBy: "claude-haiku-5-5", costUsd: 0, cached: true, savedUsd: 0.004, kind: "chat", qid: "q4" },
];

test("migrate: old month totals become events; new format passes through", () => {
  assert.deepEqual(migrate(null), []);
  assert.deepEqual(migrate({ version: 2, events: [{ a: 1 }] }), [{ a: 1 }]);
  const old = migrate({ "2026-10": { "claude-opus-5-5": 0.3 }, "2026-11": 0.1, junk: 5 });
  assert.equal(old.length, 2);
  assert.equal(old[0].modelId, "claude-opus-5-5");
  near(old[0].costUsd, 0.3);
  assert.equal(old[1].modelId, "unknown");
  assert.equal(new Date(old[0].at).getMonth(), 9);
});

test("filterPeriod: this month, last 30 days, all time", () => {
  assert.equal(filterPeriod(events, "month", now).length, 5); // all of November
  assert.equal(filterPeriod(events, "30d", now).length, 5); // 22 Oct .. 20 Nov
  assert.equal(filterPeriod(events, "all", now).length, 6);
  const dec = new Date(2026, 11, 2);
  assert.equal(filterPeriod(events, "month", dec).length, 0);
  assert.equal(filterPeriod(events, "30d", dec).length, 4); // 3 Nov .. 2 Dec: the 1 Nov event is out
});

test("summarize: totals, questions (judge not counted), cache savings, free local answers", () => {
  const t = summarize(filterPeriod(events, "month", now));
  near(t.totalUsd, 0.031);
  near(t.estimatedUsd, 0.001);
  assert.equal(t.questions, 3); // q1, q2 (two answers, one question), q4; q3 is a judge check
  assert.equal(t.inTok, 21);
  assert.equal(t.outTok, 37);
  assert.equal(t.cacheCount, 1);
  near(t.cacheSavedUsd, 0.004);
  assert.equal(t.freeLocal, 1);
});

test("perModel: grouped by the model that answered, sorted by cost, with share", () => {
  const rows = perModel(filterPeriod(events, "month", now));
  assert.deepEqual(rows.map((r) => r.modelId), ["claude-opus-5-5", "claude-sonnet-5-5", "deepseek-chat", "claude-haiku-5-5", "ollama:qwen3:8b"]);
  near(rows[0].share, 0.02 / 0.031);
  assert.equal(rows[2].estimated, true);
  assert.equal(rows[1].answers, 1); // the backup model gets the credit
  const shares = rows.reduce((s, r) => s + r.share, 0);
  near(shares, 1);
  assert.deepEqual(perModel([]), []);
});

test("perDay: one entry per day, zero days filled in, estimated days marked", () => {
  const days = perDay(filterPeriod(events, "month", now), "month", now);
  assert.equal(days.length, 20); // 1..20 November
  assert.equal(days[0].day, "2026-11-01");
  near(days[0].usd, 0.02);
  assert.equal(days[1].usd, 0);
  near(days[18].usd, 0.01);
  assert.equal(days[19].estimated, true);
  assert.equal(perDay(events, "30d", now).length, 30);
  const all = perDay(events, "all", now);
  assert.equal(all[0].day, "2026-10-01");
  assert.deepEqual(perDay([], "all", now), []);
});

test("recordUsage fills defaults and keeps at most MAX_EVENTS", async () => {
  const many = Array.from({ length: MAX_EVENTS }, (_, i) => ({ at: at(10, 1), modelId: "m", costUsd: 0, qid: `old${i}` }));
  await set("costs", { version: 2, events: many });
  await recordUsage({ modelId: "claude-haiku-5-5", costUsd: 0.01, kind: "chat" });
  const saved = await loadUsage();
  assert.equal(saved.length, MAX_EVENTS);
  assert.equal(saved[0].qid, "old1"); // the oldest one was dropped
  const last = saved.at(-1);
  assert.equal(last.servedBy, "claude-haiku-5-5");
  assert.equal(last.cached, false);
  assert.equal(last.estimated, false);
  assert.ok(last.qid);
});

import { usageSummary } from "../src/lib/usageSummary.js";

test("usageSummary: spend, questions, the AI used most and the AI rated best", () => {
  const reviews = [
    { modelId: "claude-opus-5-5", review: "accept" },
    { modelId: "claude-opus-5-5", review: "rework" },
    { modelId: "deepseek-chat", review: "reject" },
    { modelId: "deepseek-chat", review: "reject" },
    { modelId: "ollama:qwen3:8b", review: "accept" }, // 100%, but one review isn't enough
  ];
  const s = usageSummary(events, reviews);
  near(s.totalUsd, 0.531);
  assert.equal(s.estimated, true);
  assert.equal(s.questions, 4); // the judge call isn't a question
  assert.deepEqual(s.mostUsed, { modelId: "claude-haiku-5-5", answers: 2 });
  assert.deepEqual(s.bestRated, { modelId: "claude-opus-5-5", score: 75, total: 2 });
});

test("usageSummary: nothing used and nothing reviewed gives zeros and nulls", () => {
  assert.deepEqual(usageSummary([], []), { totalUsd: 0, estimated: false, questions: 0, mostUsed: null, bestRated: null });
  // One review only: not enough to call an AI "rated best".
  assert.equal(usageSummary(events, [{ modelId: "a", review: "accept" }]).bestRated, null);
});
