// Tests for the top-right ticker: spend per AI this month, then the total.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tickerLines, reducedMotionLines, TICKER_MS } from "../src/lib/ticker.js";
import { perModel } from "../src/lib/costs.js";

const LABELS = { "api:deepseek/deepseek-v4.1-flash": "DeepSeek V4.1 Flash", "api:openai/gpt-5-mini": "ChatGPT gpt-5-mini", "ollama:qwen3:8b": "Qwen3 8B", "sub:claude-code": "Claude (your plan)" };
const labelOf = (id) => LABELS[id] ?? id;
const isLocal = (id) => id.startsWith("ollama:");
const claudePlan = { id: "sub:claude-code", subscription: true, tool: "claude-code", service: "Claude", plan: "Pro/Max plan" };

const events = [
  { modelId: "api:deepseek/deepseek-v4.1-flash", servedBy: "api:deepseek/deepseek-v4.1-flash", costUsd: 0.002 },
  { modelId: "api:openai/gpt-5-mini", servedBy: "api:openai/gpt-5-mini", costUsd: 0.0015 },
  { modelId: "api:openai/gpt-5-mini", servedBy: "api:openai/gpt-5-mini", costUsd: 0.0015 },
  { modelId: "ollama:qwen3:8b", servedBy: "ollama:qwen3:8b", costUsd: 0 },
  { modelId: "sub:claude-code", servedBy: "sub:claude-code", costUsd: 0 },
];

test("ticker lines: paid AIs (most spent first), plans, local AIs, then the total", () => {
  const lines = tickerLines({ monthRows: perModel(events), models: [claudePlan], usage: {}, monthTotal: 0.005, labelOf, isLocal });
  assert.deepEqual(
    lines.map((l) => l.text),
    ["ChatGPT gpt-5-mini: $0.003 so far", "DeepSeek V4.1 Flash: $0.002 so far", "Claude: Pro/Max plan", "Qwen3 8B: $0.00 (Local)", "Total this month: $0.005"],
  );
});

test("ticker: a plan the app reported shows its % ring", () => {
  const lines = tickerLines({ monthRows: [], models: [claudePlan], usage: { "claude-code": { pct: 62, window: "seven_day" } }, monthTotal: 0, labelOf, isLocal, colorOf: () => "#d97757" });
  assert.equal(lines[0].pct, 62);
  assert.equal(lines[0].color, "#d97757");
  assert.match(lines[0].label, /Claude plan: 62% of your seven-day limit used/);
});

test("ticker: no spend at all still shows the total; disabled plans and $0 cloud rows are left out", () => {
  assert.deepEqual(tickerLines({}).map((l) => l.text), ["Total this month: $0.00"]);
  const rows = perModel([{ modelId: "api:openai/gpt-5-mini", costUsd: 0 }]);
  const lines = tickerLines({ monthRows: rows, models: [{ ...claudePlan, disabled: true }], monthTotal: 0, labelOf, isLocal });
  assert.deepEqual(lines.map((l) => l.text), ["Total this month: $0.00"]);
});

test("reduced motion shows only the total; lines change every 3.5 s", () => {
  const lines = tickerLines({ monthRows: perModel(events), models: [], monthTotal: 0.005, labelOf, isLocal });
  assert.deepEqual(reducedMotionLines(lines).map((l) => l.text), ["Total this month: $0.005"]);
  assert.equal(TICKER_MS, 3500);
});
