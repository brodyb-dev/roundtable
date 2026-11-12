// Tests for plan limits (src/lib/planLimits.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { planMeterText, roundtableWeekCount, windowName, PLAN_USAGE_PAGES } from "../src/lib/planLimits.js";

const now = new Date("2026-11-11T12:00:00Z");
const secs = (iso) => Math.floor(new Date(iso).getTime() / 1000);

test("the meter text, only when a current percentage was reported", () => {
  assert.equal(planMeterText(null, now), null);
  assert.equal(planMeterText({ pct: undefined }, now), null);
  assert.equal(planMeterText({ pct: 40, resetsAt: secs("2026-11-10T00:00:00Z"), window: "seven_day" }, now), null); // already reset
  assert.match(planMeterText({ pct: 62, resetsAt: secs("2026-11-16T15:00:00Z"), window: "seven_day" }, now), /^Weekly limit: 62% used, resets \w{3} \d{1,2} (AM|PM)$/);
  assert.equal(planMeterText({ pct: 5, window: "five_hour" }, now), "5-hour limit: 5% used");
});

test("window names", () => {
  assert.equal(windowName("seven_day"), "Weekly limit");
  assert.equal(windowName("new_window"), "new-window limit");
  assert.equal(windowName(undefined), "Plan limit");
});

test("Roundtable's own weekly count per plan", () => {
  const events = [
    { at: "2026-11-10T10:00:00Z", modelId: "sub:claude-code", inTok: 100, outTok: 50 },
    { at: "2026-11-11T10:00:00Z", modelId: "sub:claude-code", servedBy: "sub:claude-code@claude-opus-5-5", inTok: 10, outTok: 5 },
    { at: "2026-11-01T10:00:00Z", modelId: "sub:claude-code", inTok: 999, outTok: 999 }, // over a week ago
    { at: "2026-11-11T10:00:00Z", modelId: "sub:codex", inTok: 1, outTok: 1 },
    { at: "2026-11-11T10:00:00Z", modelId: "sub:claude-code", inTok: 7, outTok: 7, cached: true }, // a saved answer: nothing sent
  ];
  assert.deepEqual(roundtableWeekCount(events, "claude-code", now), { questions: 2, tokens: 165 });
  assert.deepEqual(roundtableWeekCount(events, "gemini", now), { questions: 0, tokens: 0 });
  assert.match(PLAN_USAGE_PAGES["claude-code"], /^https:\/\/claude\.ai\//);
});
