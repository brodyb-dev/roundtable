// Tests for F1-F6, R1-R7, U1-U5, and bookshelf pixel-border fix (2026-12-01).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { parseFrontmatter, hasPrivateFrontmatter, extractWikiTargets } from "../src/lib/brain/frontmatter.js";
import { isPrivateNote } from "../src/lib/brain/store.js";
import { findLinks, backlinksIndex, localGraph } from "../src/lib/brain/mapLayout.js";
import { pickNotes, splitSystemWithBrain } from "../src/lib/brain/context.js";
import { searchNotes, findReusableAssets } from "../src/lib/workspace/seatBrain.js";
import { measureContext, maskOldObservations, buildCompactSummary, compactChatMessages } from "../src/lib/contextBudget.js";
import { withCacheMarks, splitCacheableUserText } from "../src/lib/providers/claude.js";
import { STARTER_RULES, suggestRulesFromRun } from "../src/lib/brain/trainingGuide.js";
import { createCircuitBreaker, buildRunAuditMarkdown, buildChangeSummary, MAX_TASK_COMMANDS, RUN_AUDIT_FILE } from "../src/lib/workspace/safetyLoop.js";
import { parseStl, BEDS, SLICER_PRESETS, sliceCutaway, checkPrintability } from "../src/lib/print3d.js";
import { runPlan, newProject } from "../src/lib/workspace/loop.js";
import { readJson } from "../src/lib/orchestrator.js";

// ---------- F1: Brain-Obsidian Bug Fixes & 1-Hop Backlinks ----------

test("F1: parseFrontmatter skips YAML block so preview is never '---' and parses tags/aliases/summary/private", () => {
  const note = [
    "---",
    "id: color-ramp",
    "project: map",
    "date: 2026-11-30",
    "tags: [GIS, Palette]",
    "aliases: [Color Scale]",
    "summary: Verified colorblind-safe ramp",
    "private: true",
    "---",
    "",
    "# Color Ramp",
    "Body text here.",
  ].join("\n");
  const fm = parseFrontmatter(note);
  assert.equal(fm.hasFrontmatter, true);
  assert.equal(fm.date, "2026-11-30");
  assert.deepEqual(fm.tags, ["gis", "palette"]);
  assert.deepEqual(fm.aliases, ["Color Scale"]);
  assert.equal(fm.summary, "Verified colorblind-safe ramp");
  assert.equal(fm.isPrivate, true);
  assert.equal(fm.preview, "Verified colorblind-safe ramp");
  assert.notEqual(fm.preview, "---");
});

test("F1: isPrivateNote catches private: true past line 5 inside YAML frontmatter", () => {
  const note = "---\nid: secret\nproject: tax\ntags: [personal]\nupdated_at: 2026-12-01\nsummary: Taxes\nprivate: true\n---\n\n# Taxes\n";
  assert.equal(hasPrivateFrontmatter(note), true);
  assert.equal(isPrivateNote("me/taxes.md", note), true);
  assert.equal(isPrivateNote("me/public.md", "---\nid: ok\n---\n# Public\n"), false);
});

test("F1: searchNotes returns real heading/summary instead of '---' and matches frontmatter tags", () => {
  const files = [
    { path: "assets/ramp.md", text: "---\ndate: 2026-11-30\ntags: [cartography, viridis]\n---\n\n# Viridis Palette\nUse #440154." },
  ];
  const hits = searchNotes("cartography", files);
  assert.equal(hits.length, 1);
  assert.ok(!hits[0].line.startsWith("---"), `preview should not be ---: ${hits[0].line}`);
  assert.match(hits[0].line, /Viridis Palette/);
  const assets = findReusableAssets("Need cartography viridis colors", files);
  assert.equal(assets.length, 1);
});

test("F1: Obsidian [[note|alias]] and [[note#heading]] resolve in findLinks, backlinksIndex, localGraph, and bidirectional 1-hop pickNotes", () => {
  const files = [
    { path: "map.md", text: "# Map\nLinks to [[projects/stand/README|Laptop Stand]]" },
    { path: "projects/stand/README.md", text: "# Laptop Stand\nA 3D printed stand for Bambu P1S.\nSee `[[not-a-link]]` in code." },
    { path: "learnings/p1s-margin.md", text: "---\ndate: 2026-12-01\n---\n# P1S Margin\nRelated: [[projects/stand/README#Dimensions|Stand Brief]]" },
    { path: "other/unrelated.md", text: "# Unrelated\nNothing linked." },
  ];
  assert.deepEqual(extractWikiTargets(files[1].text), []);
  const links = findLinks(files);
  assert.ok(links.some(([a, b]) => a === "learnings/p1s-margin.md" && b === "projects/stand/README.md"));
  const idx = backlinksIndex(files);
  assert.deepEqual(idx.incoming.get("projects/stand/README.md"), ["learnings/p1s-margin.md", "map.md"]);
  const local = localGraph(files.map((f) => f.path), links, "projects/stand/README.md");
  assert.ok(!local.paths.includes("other/unrelated.md"));
  assert.ok(local.paths.includes("learnings/p1s-margin.md"));

  // Bidirectional 1-hop: querying stand with project brief pulls in the backlinked learning note automatically.
  const picked = pickNotes("How big should the stand be?", files, { project: "projects/stand" });
  assert.ok(picked.some((n) => n.path === "learnings/p1s-margin.md"), "backlinked learning note should surface via 1-hop");
});

// ---------- F2 & U1: Context Budget Gauge, Observation Masking & Compaction ----------

test("F2 & U1: measureContext, maskOldObservations ($0), and compactChatMessages preserve recent turns and active files", () => {
  const hugeTool = "> Used tool **read_file**\n> " + "x".repeat(1200);
  const msgs = [
    { id: "1", role: "user", content: "Check src/lib/print3d.js please" },
    { id: "2", role: "assistant", content: `${hugeTool}\n\nWe decided to keep 5 mm margin.` },
    { id: "3", role: "user", content: "Update src/ui/preview3d.js next" },
    { id: "4", role: "assistant", content: "Done updating preview3d.js." },
    { id: "5", role: "user", content: "Recent question 1" },
    { id: "6", role: "assistant", content: "Recent answer 1" },
    { id: "7", role: "user", content: "Recent question 2" },
    { id: "8", role: "assistant", content: "Recent answer 2" },
  ];
  const m = measureContext({ messages: msgs, modelId: "ollama:qwen3:8b", localCtx: 4096 });
  assert.ok(m.tokens > 0 && m.window === 4096);
  const masked = maskOldObservations(msgs, { keepRecent: 4 });
  assert.match(masked[1].content, /Masked earlier tool output/);
  assert.equal(masked[7].content, "Recent answer 2");

  const summary = buildCompactSummary(msgs, { keepRecent: 4 });
  assert.ok(summary.summary.includes("src/lib/print3d.js"));
  assert.ok(summary.savedTokens > 0);
  const compacted = compactChatMessages(msgs, { keepRecent: 4 });
  assert.equal(compacted.messages.length, 5);
  assert.equal(compacted.messages[0].kind, "compacted");
  assert.equal(compacted.messages.at(-1).content, "Recent answer 2");
});

// ---------- F3: Multi-Block Claude Prompt Caching ----------

test("F3: withCacheMarks splits static/dynamic system blocks and single-turn Workspace prompts for ephemeral caching", () => {
  const { staticPart, dynamicPart } = splitSystemWithBrain(
    "You are helpful.",
    [
      { path: "map.md", text: "A".repeat(2500), why: "Always read first" },
      { path: "notes/extra.md", text: "Matched note", why: 'Matches "stand"' },
    ],
  );
  const wsPrompt = `${"Project file content.\n".repeat(220)}\n\nTask 1: Fix the margin\nDone checks:\n- Fits P1S`;
  const split = splitCacheableUserText(wsPrompt);
  assert.ok(split && split.prefix.length >= 2000 && split.suffix.startsWith("Task 1:"));

  const marked = withCacheMarks({ staticPart, dynamicPart }, [{ role: "user", content: wsPrompt }]);
  assert.equal(marked.system.length, 2);
  assert.deepEqual(marked.system[0].cache_control, { type: "ephemeral" });
  assert.equal(marked.system[1].cache_control, undefined);
  assert.equal(Array.isArray(marked.messages[0].content), true);
  assert.equal(marked.messages[0].content.length, 2);
  assert.deepEqual(marked.messages[0].content[0].cache_control, { type: "ephemeral" });
});

// ---------- R1-R7 & F4: Starter Rules & Post-Run Rule Recommender ----------

test("F4 & R1-R7: 7 starter rules exist and suggestRulesFromRun proposes targeted rules after multi-round failures", () => {
  assert.equal(STARTER_RULES.length, 7);
  assert.deepEqual(STARTER_RULES.map((r) => r.code), ["R1", "R2", "R3", "R4", "R5", "R6", "R7"]);

  const fakeProj = {
    run: { plan: { tasks: [{ n: 1, title: "Export stand", round: 2, state: "passed" }] } },
    messages: [
      { kind: "review", checks: [{ check: "Fits P1S bed", pass: false, why: "Model 260 mm exceeds bed corner margin" }] },
    ],
  };
  const recs = suggestRulesFromRun(fakeProj, []);
  assert.ok(recs.length >= 1);
  assert.ok(recs.some((r) => /dimension|keep-out|bed/i.test(r.text)));
  // Already-saved rules are filtered out.
  const filtered = suggestRulesFromRun(fakeProj, recs.map((r) => ({ text: r.text })));
  assert.ok(!filtered.some((r) => r.text === recs[0].text));
});

// ---------- F5 & U4: Safety Circuit Breakers, Run Audit Log & Change Summary ----------

test("F5: circuit breaker trips on 2 identical failing commands and on per-task command cap", () => {
  const b1 = createCircuitBreaker({ maxCommands: 4, repeatFailLimit: 2 });
  assert.equal(b1.record({ program: "openscad", args: ["-o", "a.stl", "a.scad"], exitCode: 1, output: "Syntax error line 4" }).tripped, false);
  const second = b1.record({ program: "openscad", args: ["-o", "a.stl", "a.scad"], exitCode: 1, output: "Syntax error line 4" });
  assert.equal(second.tripped, true);
  assert.match(second.reason, /circuit breaker/i);

  const b2 = createCircuitBreaker({ maxCommands: MAX_TASK_COMMANDS, repeatFailLimit: 2 });
  for (let i = 0; i < MAX_TASK_COMMANDS; i++) {
    assert.equal(b2.canRun().ok, true);
    b2.record({ program: "node", args: [`test-${i}.js`], exitCode: 0, output: "ok" });
  }
  assert.equal(b2.canRun().ok, false);
});

test("F5 & U4: loop writes notes/run-audit.md on completion and pauses when circuit breaker trips", async () => {
  const disk = new Map();
  const files = {
    list: async () => [...disk.entries()].map(([p, v]) => [p, v.length, 0]),
    read: async (p) => disk.get(p) ?? "",
    write: async (p, t) => { disk.set(p, t); },
    remove: async (p) => { disk.delete(p); },
    checkpoint: async () => {},
    run: async () => [1, "Syntax error: unexpected token"],
  };
  const p = newProject({
    folder: "audit-test",
    name: "Audit Test",
    kind: "script",
    goal: "Build a helper script",
    seats: [
      { role: "lead", name: "Lead", modelId: "deepseek-chat" },
      { role: "builder", name: "Builder", modelId: "deepseek-chat" },
      { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
    ],
  });
  p.run = {
    status: "ready",
    taskIndex: 0,
    spent: 0,
    limit: 1,
    cap: 3,
    results: [],
    plan: { tasks: [{ n: 1, title: "Run script twice", seat: "builder", checker: "reviewer", checks: ["Script passes"], round: 0, state: "todo" }] },
  };
  await runPlan(p, {
    ask: async () => ({
      text: '<rt-run>node a.js</rt-run>\n<rt-run>node a.js</rt-run>',
      costUsd: 0.001,
      inTok: 100,
      outTok: 50,
    }),
    canEdit: () => true,
    files,
    approve: async () => true,
    save: async () => {},
  });
  assert.equal(p.run.status, "paused");
  assert.equal(p.run.pausedFor, "error");
  assert.ok(disk.has(RUN_AUDIT_FILE), "notes/run-audit.md should be written on circuit-breaker pause");
  assert.match(disk.get(RUN_AUDIT_FILE), /Circuit breaker/i);

  const auditMd = buildRunAuditMarkdown(p);
  assert.match(auditMd, /# Run audit: Audit Test/);
  const summary = buildChangeSummary(p, [[RUN_AUDIT_FILE, 100]]);
  assert.ok(summary.bullets.length >= 1 && summary.checks.length >= 1);
});

// ---------- F6 & U5: 3D Print Studio Polish ----------

test("F6 & U5: sliceCutaway and checkPrintability evaluate real laptop-stand.stl on Bambu P1S", () => {
  const bytes = readFileSync(new URL("./fixtures/laptop-stand.stl", import.meta.url));
  const model = parseStl(bytes);
  const p1s = BEDS.find((b) => b.id === "bambu-p1s");
  assert.ok(SLICER_PRESETS.length >= 5);

  const report = checkPrintability(model, p1s, { presetId: "strength-petg" });
  assert.ok(["Ready to slice", "Slice with care", "Fix before printing"].includes(report.verdict));
  assert.equal(report.checks.length, 5);
  assert.ok(report.bambuChecklist.some((l) => l.includes("Bambu Lab P1S")));
  assert.ok(report.bambuChecklist.some((l) => l.includes("PETG")));

  const midZ = (model.bounds.min[2] + model.bounds.max[2]) / 2;
  const sliced = sliceCutaway(model.triangles, midZ);
  assert.ok(sliced.count > 0 && sliced.count < model.count);

  const p3dSrc = readFileSync(new URL("../src/ui/preview3d.js", import.meta.url), "utf8");
  assert.ok(!p3dSrc.includes("paintDimensions(ctx, data.bounds, at, teal)"), "measuring lines must not share the build-outline teal color");
  assert.match(p3dSrc, /paintDimensions\(ctx, data\.bounds, at, amber, surface\)/);
  assert.match(p3dSrc, /paintDimensions\(ctx, data\.bounds, at, synapse, surface\)/);
});

// ---------- Office Bookshelf Border Fix ----------

test("readJson recovers from small-model misplaced notes_used bracket and trailing commas", () => {
  const broken = '{"summary": "Clip", "tasks": [{"title": "Make clip", "seat": "builder", "checker": "reviewer", "uses": [], "due": "", "checks": ["Fits P1S"]}, "notes_used": ["printing.md"]}]}';
  const parsed = readJson(broken);
  assert.ok(parsed && Array.isArray(parsed.tasks) && parsed.tasks.length === 1);
  assert.deepEqual(parsed.notes_used, ["printing.md"]);
  assert.deepEqual(readJson('{"a": [1, 2,],}'), { a: [1, 2] });
});

test("Office bookshelf draws snapped sprite with 1px exterior silhouette outline (no brown/cream bleed)", () => {
  const src = readFileSync(new URL("../src/ui/officeView.js", import.meta.url), "utf8");
  const fnStart = src.indexOf("bookshelf(c) {");
  const fnBody = src.slice(fnStart, fnStart + 2500);
  assert.match(fnBody, /isoBox\(g, x0, y0, 0, w, d, h,.*null, true\)/);
  assert.match(fnBody, /getImageData\(0, 0, sw, sh\)/);
  assert.match(fnBody, /#181c28/);
});
