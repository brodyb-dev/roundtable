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

test("idle clean-up runs at most once a day, only when on and a local model exists", async () => {
  const { groomDue } = await import("../src/ui/groom.js");
  assert.equal(groomDue({ on: true, lastDay: "2026-11-26", today: "2026-11-27", hasLocal: true }), true);
  assert.equal(groomDue({ on: true, lastDay: "2026-11-27", today: "2026-11-27", hasLocal: true }), false);
  assert.equal(groomDue({ on: false, lastDay: null, today: "2026-11-27", hasLocal: true }), false);
  assert.equal(groomDue({ on: true, lastDay: null, today: "2026-11-27", hasLocal: false }), false);
});

test("new notes start with a front-matter header", async () => {
  const { noteStarter } = await import("../src/ui/brainView.js").catch(() => ({}));
  if (!noteStarter) return; // brainView needs the browser; covered by hand
  assert.match(noteStarter("projects/garden/plants.md", "plants", new Date(2026, 10, 27)), /^---\nid: projects-garden-plants\nproject: garden\ntags: \[\]\nupdated_at: 2026-11-2\d\nsummary: \n---\n\n# plants/);
});

test("a linked project's brief is pinned and links are followed one hop only", async () => {
  const { pickNotes } = await import("../src/lib/brain/context.js");
  const files = [
    { path: "map.md", text: "# Map" },
    { path: "projects/garden/README.md", text: "# Garden brief\nGoal: tomatoes" },
    { path: "ideas/soil.md", text: "# Soil\nsee ideas/compost.md" },
    { path: "ideas/compost.md", text: "# Compost\nsee ideas/worms.md" },
    { path: "ideas/worms.md", text: "# Worms" },
  ];
  const out = pickNotes("soil", files, { project: "projects/garden" });
  const why = Object.fromEntries(out.map((n) => [n.path, n.why]));
  assert.equal(why["projects/garden/README.md"], "Project brief (pinned)");
  assert.equal(why["ideas/compost.md"], "Linked from ideas/soil.md");
  assert.equal(why["ideas/worms.md"], undefined); // two hops away: left out
});

test("saving locked keys removes an old plain copy, so old keys never come back", async () => {
  const { saveKeysWith, loadKeysWith } = await import("../src/lib/secrets.js");
  const store = new Map([["apiKeys", { openai: "old-key-111111" }]]);
  const io = {
    get: async (k, d) => (store.has(k) ? store.get(k) : d),
    set: async (k, v) => void store.set(k, v),
    remove: async (k) => void store.delete(k),
    lock: async (t) => `L:${t}`,
    unlock: async (t) => t.slice(2),
  };
  await loadKeysWith(io); // first start: locks the plain keys, keeps the backup
  await saveKeysWith({ openai: "new-key-222222" }, io); // the person changes the key
  const next = await loadKeysWith(io); // next start
  assert.equal(next.keys.openai, "new-key-222222");
  assert.equal(store.has("apiKeys"), false);
});

test("usage saves made at the same time are all kept", async () => {
  const storage = await import("../src/lib/storage.js");
  const { recordUsage, loadUsage } = await import("../src/lib/costs.js");
  const before = (await loadUsage()).length;
  await Promise.all([1, 2, 3].map((n) => recordUsage({ modelId: `m${n}`, costUsd: 0.01 })));
  assert.equal((await loadUsage()).length, before + 3);
  void storage;
});

test("swapModelInSettings also moves think-first, un-hides, and drops the old price override", () => {
  const s = {
    addedModels: [{ provider: "openai", model: "gpt-5" }],
    thinkModels: { "api:openai/gpt-5": true, "ollama:qwen3:8b": true },
    hiddenModels: ["api:openai/gpt-5", "api:openai/gpt-6.1-sol", "ollama:x"],
    priceOverrides: { "api:openai/gpt-5": { input: 1, output: 2 }, "gpt-5": { input: 1, output: 2 }, other: { input: 3, output: 4 } },
  };
  const out = swapModelInSettings(s, "api:openai/gpt-5", "api:openai/gpt-6.1-sol");
  assert.deepEqual(out.thinkModels, { "ollama:qwen3:8b": true, "api:openai/gpt-6.1-sol": true });
  assert.deepEqual(out.hiddenModels, ["ollama:x"]);
  assert.deepEqual(out.priceOverrides, { other: { input: 3, output: 4 } });
  assert.equal(swapModelInSettings({ addedModels: [] }, "a", "b").thinkModels, undefined, "nothing to change: field left out");
});
