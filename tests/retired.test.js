import { test } from "node:test";
import assert from "node:assert/strict";
import { retiredInfo, retiringModels, swapModelInSettings } from "../src/lib/retired.js";

const nov27 = new Date(2026, 10, 27);

test("a model that isn't retiring returns null", () => {
  assert.equal(retiredInfo("api:openai/gpt-6.2-sol", nov27), null);
});

test("gpt-5-mini: days left and the replacement", () => {
  const r = retiredInfo("api:openai/gpt-5-mini", nov27);
  assert.equal(r.days, 14);
  assert.equal(r.passed, false);
  assert.equal(r.replacement, "api:openai/gpt-6.1-terra");
  assert.match(r.text, /gpt-5-mini stops working on Dec 11, 2026 \(in 14 days\)\. gpt-6\.1-terra replaces it\./);
});

test("after the date the note says it stopped", () => {
  const r = retiredInfo("api:openai/o3", new Date(2026, 11, 20));
  assert.equal(r.passed, true);
  assert.match(r.text, /stopped working/);
});

test("Gemini reroutes are worded as a reroute, not a shutdown", () => {
  const r = retiredInfo("api:gemini/gemini-2.5-pro", nov27);
  assert.equal(r.rerouted, true);
  assert.match(r.text, /will answer with gemini-3\.8-flash/);
});

test("retiringModels sorts soonest first and drops duplicates", () => {
  const list = retiringModels(["claude-opus-4-5", "api:openai/gpt-5", "claude-sonnet-4-5", "api:openai/gpt-5", "x"], nov27);
  assert.deepEqual(list.map((r) => r.id), ["claude-sonnet-4-5", "api:openai/gpt-5", "claude-opus-4-5"]);
});

test("swapModelInSettings swaps everywhere and never adds a duplicate", () => {
  const s = {
    addedModels: [{ provider: "openai", model: "gpt-5" }, { provider: "openai", model: "gpt-6.1-sol" }],
    defaultModelId: "api:openai/gpt-5",
    compareModelIds: ["api:openai/gpt-5", "api:openai/gpt-6.1-sol"],
    judgeModelId: null,
  };
  const out = swapModelInSettings(s, "api:openai/gpt-5", "api:openai/gpt-6.1-sol");
  assert.deepEqual(out.addedModels, [{ provider: "openai", model: "gpt-6.1-sol" }]);
  assert.equal(out.defaultModelId, "api:openai/gpt-6.1-sol");
  assert.deepEqual(out.compareModelIds, ["api:openai/gpt-6.1-sol"]);
  assert.equal("judgeModelId" in out, false);
});

test("savedModelIds collects every place a model can be saved", async () => {
  const { savedModelIds } = await import("../src/lib/retired.js");
  const ids = savedModelIds({ addedModels: [{ provider: "openai", model: "o3" }], defaultModelId: "a", judgeModelId: "b", compareModelIds: ["c"] }, [{ modelId: "d" }, {}]);
  assert.deepEqual(ids, ["api:openai/o3", "a", "b", "c", "d"]);
});

test("swapModelInSeats swaps a project's seats, or returns null when nothing changes", async () => {
  const { swapModelInSeats } = await import("../src/lib/retired.js");
  const seats = [{ role: "builder", modelId: "api:openai/o3" }, { role: "reviewer", modelId: "x" }];
  assert.deepEqual(swapModelInSeats(seats, "api:openai/o3", "api:openai/gpt-6.1-sol"), [{ role: "builder", modelId: "api:openai/gpt-6.1-sol" }, { role: "reviewer", modelId: "x" }]);
  assert.equal(swapModelInSeats(seats, "nope", "y"), null);
});
