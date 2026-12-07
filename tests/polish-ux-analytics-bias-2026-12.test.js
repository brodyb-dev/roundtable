// Tests for 2026-12-06 UX, human copy, usage analytics, and bias cleanup.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { recordUsage, loadUsage, summarize } from "../src/lib/costs.js";
import { speedAndSavingsStats, projectUsageStats } from "../src/lib/answerStats.js";
import { DEFAULT_PERSONAS } from "../src/lib/personas.js";
import { HOME_STARTERS } from "../src/lib/homeStats.js";
import { STARTERS } from "../src/lib/starters.js";
import { CAPTURE_KINDS } from "../src/lib/workspace/seatBrain.js";
import { set } from "../src/lib/storage.js";

test("costs.recordUsage keeps generated qid even when caller passes qid: undefined", async () => {
  await set("costs", { version: 2, events: [] });
  await recordUsage({ modelId: "deepseek-chat", costUsd: 0.002, kind: "agent", qid: undefined, projectId: "demo", seat: "builder", round: 2 });
  const saved = await loadUsage();
  assert.equal(saved.length, 1);
  assert.ok(saved[0].qid, "qid should be generated when undefined is passed");
  assert.equal(saved[0].projectId, "demo");
  assert.equal(saved[0].seat, "builder");
  assert.equal(saved[0].round, 2);
});

test("costs.summarize does not collapse legacy untagged events into a single question", () => {
  const legacy = [
    { at: "2026-12-01T10:00:00Z", modelId: "deepseek-chat", costUsd: 0.01, kind: "agent" },
    { at: "2026-12-01T10:01:00Z", modelId: "deepseek-chat", costUsd: 0.01, kind: "agent" },
    { at: "2026-12-01T10:02:00Z", modelId: "deepseek-chat", costUsd: 0.01, kind: "agent" },
  ];
  assert.equal(summarize(legacy).questions, 3);
});

test("speedAndSavingsStats computes Typical (P50) and 90% tail (requiring >=3 samples, nearest-rank P90)", () => {
  const two = [
    { ms: 1000, costUsd: 0.01, inTok: 1000, cacheReadTok: 200, promptCacheSavedUsd: 0.002 },
    { ms: 3000, costUsd: 0.05, inTok: 1000, estimated: true },
  ];
  const s2 = speedAndSavingsStats(two);
  assert.equal(s2.typicalMs, 2000);
  assert.equal(s2.p90Ms, null);
  assert.equal(s2.p90CostUsd, null);
  assert.equal(s2.promptCachePct, 10);
  assert.equal(s2.estimatedPct, 50);

  // 10 samples: P50 = median (5.5s), P90 = 9th value (9s), NOT the max (100s)
  const ten = [1, 2, 3, 4, 5, 6, 7, 8, 9, 100].map((s) => ({ ms: s * 1000, costUsd: s / 100 }));
  const s10 = speedAndSavingsStats(ten);
  assert.equal(s10.typicalMs, 5500);
  assert.equal(s10.p90Ms, 9000);
  assert.equal(s10.p90CostUsd, 0.09);
});

test("projectUsageStats aggregates per-project, per-seat, and rework (round > 1)", () => {
  const evs = [
    { kind: "manager", projectId: "trip", seat: "lead", round: 1, costUsd: 0.01 },
    { kind: "agent", projectId: "trip", seat: "builder", round: 1, costUsd: 0.02 },
    { kind: "agent", projectId: "trip", seat: "builder", round: 2, costUsd: 0.03 },
    { kind: "agent", costUsd: 0.05 }, // legacy untagged
  ];
  const p = projectUsageStats(evs);
  assert.equal(p.projects.length, 1);
  assert.equal(p.projects[0].projectId, "trip");
  assert.equal(p.projects[0].calls, 3);
  assert.equal(p.projects[0].reworkCalls, 1);
  assert.ok(Math.abs(p.projects[0].reworkUsd - 0.03) < 1e-12);
  assert.equal(p.untaggedAgentCalls, 1);
  assert.equal(p.seats.find((s) => s.seat === "builder").reworkCalls, 1);
});

test("bias & copy polish: all default personas have descriptions, GIS architect is off by default, and niche bias removed from general defaults", () => {
  for (const p of DEFAULT_PERSONAS) {
    assert.ok(p.description && p.description.trim().length > 5, `persona ${p.id} should have a description`);
  }
  assert.equal(DEFAULT_PERSONAS.find((p) => p.id === "code-gis-architect").onTeam, false);
  assert.ok(!HOME_STARTERS.some((s) => s.id === "print3d"));
  assert.ok(!STARTERS.some((s) => /map projection|\bGIS\b/i.test(s.label + " " + s.text)));
  assert.ok(!CAPTURE_KINDS.some((k) => /\bGIS\b|\bCAD\b/i.test(k.note)));

  const trainSrc = readFileSync(new URL("../src/ui/trainView.js", import.meta.url), "utf8");
  assert.ok(!trainSrc.includes("R1-R7"), "Train UI should not expose internal R1-R7 labels");
  assert.ok(!trainSrc.includes("battle-tested"), "Train UI should not contain AI buzzword 'battle-tested'");
});
