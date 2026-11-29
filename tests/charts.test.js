// Tests for question types, the Usage pie chart math, and remembered plan usage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { categorize, categoryStats, CATEGORIES } from "../src/lib/categories.js";
import { donutSlices } from "../src/lib/donut.js";
import { set } from "../src/lib/storage.js";
import { loadPlanUsage, planUsage } from "../src/lib/providers/cli.js";

test("categorize sorts questions into types", () => {
  assert.equal(categorize("Fix this Python function, it throws an error"), "Coding");
  assert.equal(categorize("Help me write an email to my landlord"), "Writing");
  assert.equal(categorize("Should I buy or lease my next car?"), "Advice");
  assert.equal(categorize("Which projection should I use for a state map in QGIS?"), "Maps & GIS");
  assert.equal(categorize("Write a poem about rain"), "Writing"); // "write" + "poem": tie goes to the first type listed
  assert.equal(categorize("hello"), "Other");
  assert.equal(categorize("@claude @software-engineer hi"), "Other"); // @mentions don't count
  assert.ok(CATEGORIES.includes("Math & Money"));
});

test("categoryStats: questions, most used and best approved per type", () => {
  const events = [
    { category: "Coding", qid: "q1", modelId: "a" },
    { category: "Coding", qid: "q1", modelId: "b" },
    { category: "Coding", qid: "q2", modelId: "a" },
    { category: "Writing", qid: "q3", modelId: "b" },
    { category: "Coding", qid: "q4", modelId: "j", kind: "judge" }, // judge calls aren't questions
  ];
  const reviews = [
    { category: "Coding", modelId: "a", review: "reject" },
    { category: "Coding", modelId: "b", review: "accept" },
    { category: "Writing", modelId: "b", review: "rework" },
  ];
  const rows = categoryStats(events, reviews);
  assert.deepEqual(rows[0], { category: "Coding", questions: 2, mostUsed: "a", best: { modelId: "b", score: 100, total: 1 } });
  assert.equal(rows[1].best.score, 50);
});

test("donutSlices: top 7 own a color, the rest is Other, colors follow the AI", () => {
  const rows = ["a", "b", "c", "d", "e", "f", "g", "h", "i"].map((id, i) => ({ modelId: id, tokens: 90 - i * 10 }));
  const order = rows.map((r) => r.modelId);
  const slices = donutSlices(rows, (r) => r.tokens, order, (id) => id.toUpperCase());
  assert.equal(slices.length, 8);
  assert.deepEqual(slices.map((s) => s.color), ["--series-1", "--series-2", "--series-3", "--series-4", "--series-5", "--series-6", "--series-7", "--series-other"]);
  assert.equal(slices[7].label, "Other");
  assert.equal(slices[7].value, 30); // h (20) + i (10)
});

test("donutSlices: Other adds up everyone outside the top 7; zero values are left out", () => {
  const rows = [
    { modelId: "a", v: 50 },
    { modelId: "b", v: 30 },
    { modelId: "z", v: 0 },
  ];
  const slices = donutSlices(rows, (r) => r.v, ["b", "a", "z"], (id) => id);
  // b keeps color 1 even though a is bigger on this metric.
  assert.deepEqual(slices.map((s) => [s.modelId, s.color, s.pct]), [["a", "--series-2", 63], ["b", "--series-1", 38]]);
  assert.deepEqual(donutSlices([], (r) => r.v, []), []);
});

test("loadPlanUsage keeps the saved % only until the limit window resets", async () => {
  const now = Date.now();
  await set("planUsage", { "claude-code": { pct: 33, resetsAt: Math.floor(now / 1000) + 3600 }, codex: { pct: 90, resetsAt: Math.floor(now / 1000) - 10 } });
  await loadPlanUsage(now);
  assert.equal(planUsage["claude-code"].pct, 33);
  assert.equal(planUsage.codex, undefined);
});

import { questionRows } from "../src/lib/questions.js";

test("questionRows: one row per question with type, answers and reviews, newest first", () => {
  const chats = [
    {
      id: "c1",
      title: "Car",
      messages: [
        { role: "user", content: "Should I buy or lease?", category: "Advice", at: "2026-11-01T10:00:00Z" },
        { role: "assistant", content: "Buy.", modelId: "a", review: "accept" },
        { role: "assistant", content: "x", modelId: "b", error: true },
        { role: "user", content: "Rework for a: shorter", reworkOf: "m1" },
        { role: "assistant", content: "Buy!", modelId: "a", review: "rework" },
        { role: "user", content: "Fix my python function", at: "2026-11-02T10:00:00Z" },
      ],
    },
  ];
  const rows = questionRows(chats);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].text, "Fix my python function");
  assert.equal(rows[0].category, "Coding");
  assert.equal(rows[0].guessed, true);
  assert.deepEqual(rows[0].answers, []);
  assert.deepEqual(rows[1].answers, [{ modelId: "a", review: "accept" }, { modelId: "a", review: "rework" }]);
  assert.equal(rows[1].guessed, false);
});

import { brandColor, brandColorForTool } from "../src/lib/brand.js";

test("brand colors: Claude orange everywhere, known services by id, unknown = none", () => {
  assert.equal(brandColorForTool("claude-code"), "#d97757");
  assert.equal(brandColor("claude-opus-5-5"), "#d97757");
  assert.equal(brandColor("api:openai/gpt-5-mini"), "#10a37f");
  assert.equal(brandColor("api:groq/llama-3.1-8b-instant"), "#f55036");
  assert.equal(brandColor("deepseek-chat"), "#4d6bfe");
  assert.equal(brandColor("api:cerebras/x"), null);
});

import { STARTERS, pickStarters } from "../src/lib/starters.js";

test("starter prompts: a big pool, a random handful, no repeats in one set", () => {
  assert.ok(STARTERS.length >= 30);
  const set1 = pickStarters(STARTERS, 4);
  assert.equal(set1.length, 4);
  assert.equal(new Set(set1.map((s) => s.label)).size, 4);
  // Different random numbers give a different set.
  const seq = (start) => { let x = start; return () => ((x = (x * 9301 + 49297) % 233280) / 233280); };
  assert.notDeepEqual(pickStarters(STARTERS, 4, seq(1)).map((s) => s.label), pickStarters(STARTERS, 4, seq(7)).map((s) => s.label));
});

import { parseNdjsonLine } from "../src/lib/providers/ollama.js";
import { parseSseLine } from "../src/lib/providers/deepseek.js";
import { parseCliLine as parseCli } from "../src/lib/providers/cli.js";

test("thinking is picked up from every kind of AI", () => {
  assert.equal(parseNdjsonLine('{"message":{"content":"","thinking":"Let me see"},"done":false}').thinking, "Let me see");
  assert.equal(parseSseLine('data: {"choices":[{"delta":{"reasoning_content":"step 1"}}]}').thinking, "step 1");
  assert.equal(parseSseLine('data: {"choices":[{"delta":{"reasoning":"hmm"}}]}').thinking, "hmm");
  assert.equal(parseSseLine('data: {"choices":[{"delta":{"content":"hi"}}]}').thinking, "");
  assert.deepEqual(parseCli('{"type":"stream_event","event":{"delta":{"type":"thinking_delta","thinking":"why"}}}'), { thinking: "why" });
  assert.deepEqual(parseCli('{"type":"item.completed","item":{"type":"reasoning","text":"plan"}}'), { thinking: "plan\n" });
});

test("shortCount: big counts fit in a few characters", async () => {
  const { shortCount } = await import("../src/lib/format.js");
  assert.equal(shortCount(950), "950");
  assert.equal(shortCount(9999), "9,999");
  assert.equal(shortCount(12_449), "12.4k");
  assert.equal(shortCount(716_521), "717k");
  assert.equal(shortCount(1_234_567), "1.2M");
});

test("shortCount: no 100.0k or 1000k at the band edges", async () => {
  const { shortCount } = await import("../src/lib/format.js");
  assert.equal(shortCount(99_950), "100k");
  assert.equal(shortCount(999_500), "1.0M");
});
