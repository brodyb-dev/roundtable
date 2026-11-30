// Tests for pricing.js and costs.js. Run with: npm test
// NEW CONCEPT – node:test is Node's built-in test runner (no extra packages).
// `assert.equal(actual, expected)` fails the test if they differ.
import { test } from "node:test";
import assert from "node:assert/strict";
import { costFor, priceFor, estimateStoppedCost } from "../src/lib/pricing.js";
import { monthKey, recordUsage, formatUsd, loadUsage, filterPeriod, summarize } from "../src/lib/costs.js";

/** Total spent in the calendar month of `now` (how the Usage page adds up a month). */
const thisMonthTotal = async (now) => summarize(filterPeriod(await loadUsage(), "month", now)).totalUsd;

// Money math with decimals isn't exact in JS (0.1 + 0.2 = 0.30000000000000004),
// so compare to within a tiny tolerance.
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12, `${actual} != ${expected}`);

test("Claude prices per million tokens", () => {
  near(costFor("claude-opus-5-5", 1_000_000, 0), 4);
  near(costFor("claude-opus-5-5", 0, 1_000_000), 20);
  near(costFor("claude-sonnet-5-5", 1_000_000, 1_000_000), 12);
  near(costFor("claude-haiku-5-5", 1_000_000, 1_000_000), 0.6);
});

test("a typical Opus answer costs about 2 cents", () => {
  near(costFor("claude-opus-5-5", 500, 1000), 0.022);
});

test("local Ollama models are free", () => {
  assert.equal(costFor("ollama:qwen3:8b", 5000, 5000), 0);
});

test("DeepSeek price is marked as an estimate", () => {
  assert.equal(priceFor("deepseek-chat").estimate, true);
  near(costFor("deepseek-chat", 1_000_000, 1_000_000), 1.5);
});

test("user overrides replace the default price and clear the estimate flag", () => {
  const overrides = { "deepseek-chat": { input: 0.5 } };
  assert.equal(priceFor("deepseek-chat", overrides).estimate, false);
  near(costFor("deepseek-chat", 1_000_000, 1_000_000, overrides), 0.5 + 1.2);
});

test("unknown models return null, not a made-up price", () => {
  assert.equal(costFor("mystery-model", 100, 100), null);
});

test("monthKey uses local year-month with a leading zero", () => {
  assert.equal(monthKey(new Date(2026, 0, 15)), "2026-01");
  assert.equal(monthKey(new Date(2026, 10, 7)), "2026-11");
});

test("this month's total counts only this month's events, and bad costs count as 0", async () => {
  const at = (y, m, d) => new Date(y, m, d, 12).toISOString();
  await recordUsage({ at: at(2026, 10, 7), modelId: "claude-opus-5-5", costUsd: 0.25 });
  await recordUsage({ at: at(2026, 10, 7), modelId: "claude-haiku-5-5", costUsd: 0.1 });
  await recordUsage({ at: at(2026, 10, 7), modelId: "ollama:qwen3:8b", costUsd: 0 });
  await recordUsage({ at: at(2026, 10, 7), modelId: "mystery", costUsd: Number.NaN });
  await recordUsage({ at: at(2026, 11, 1), modelId: "deepseek-chat", costUsd: 1 });
  near(await thisMonthTotal(new Date(2026, 10, 30)), 0.35);
  near(await thisMonthTotal(new Date(2026, 11, 2)), 1);
  assert.equal(await thisMonthTotal(new Date(2030, 0, 1)), 0);
});

test("formatUsd never uses scientific notation", () => {
  assert.equal(formatUsd(0), "$0.00");
  assert.equal(formatUsd(0.004), "<$0.01");
  assert.equal(formatUsd(0.4321), "$0.43");
  assert.equal(formatUsd(0.0031, { precise: true }), "$0.003");
  assert.equal(formatUsd(0.0000001, { precise: true }), "<$0.01");
  assert.equal(formatUsd(0.0000001), "<$0.01");
  assert.ok(!/e/i.test(formatUsd(1e-9, { precise: true })));
  assert.equal(formatUsd(Number.NaN), "$0.00");
});

test("estimateStoppedCost guesses tokens from text (4 characters per token)", () => {
  const est = estimateStoppedCost("claude-opus-5-5", [{ role: "user", content: "a".repeat(400) }], "", "b".repeat(4000));
  assert.equal(est.inTok, 101); // 400 chars + the joining newline
  assert.equal(est.outTok, 1000);
  near(est.costUsd, (101 * 4 + 1000 * 20) / 1_000_000);
  assert.equal(estimateStoppedCost("ollama:qwen3:8b", [], "", "text").costUsd, 0);
});
