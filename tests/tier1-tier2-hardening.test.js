// Tests for Tier 1 bug/safety hardening & Tier 2 quality-of-life touches (2026-12-01).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { splitCacheableUserText } from "../src/lib/providers/claude.js";
import { fileBudgetFor, fileContext, runPlan, newProject, changedPaths, filesChanged, FILE_BUDGET, BUILDER_BUDGET } from "../src/lib/workspace/loop.js";
import { estimateRun } from "../src/lib/workspace/costGuard.js";
import { countCall, MAX_BURN_HISTORY } from "../src/lib/workspace/usage.js";
import { findKeySecrets, redactKnownKeys } from "../src/lib/brain/secrets.js";

test("Tier 1.1: splitCacheableUserText matches Builder 'Your task (1 of 3):' prompts for Claude caching", () => {
  const prompt = `${"File contents line.\n".repeat(230)}\n\nYour task (1 of 3): Build the page\nIt's done when every check passes:\n1. Loads cleanly`;
  const split = splitCacheableUserText(prompt);
  assert.ok(split, "Builder task prompt should split cleanly for ephemeral caching");
  assert.ok(split.prefix.length >= 2000);
  assert.ok(split.suffix.startsWith("Your task (1 of 3):"));
});

test("Tier 1.2: fileBudgetFor clamps budgets for small local Ollama windows without touching cloud models", () => {
  assert.equal(fileBudgetFor(BUILDER_BUDGET, "claude-sonnet-5-5"), BUILDER_BUDGET);
  assert.equal(fileBudgetFor(FILE_BUDGET, "deepseek-chat"), FILE_BUDGET);
  const local4k = fileBudgetFor(BUILDER_BUDGET, "ollama:qwen3:8b", { localCtx: 4096, isLocal: true });
  const local8k = fileBudgetFor(BUILDER_BUDGET, "ollama:qwen3:8b", { localCtx: 8192, isLocal: true });
  assert.ok(local4k <= 9200 && local4k >= 4000, `expected 4K Ollama budget ~9011, got ${local4k}`);
  assert.ok(local8k <= 18500 && local8k > local4k, `expected 8K Ollama budget ~18022, got ${local8k}`);
});

test("Tier 1.3: failed <rt-edit> or truncated block with no file change bounces to Builder at $0 before Reviewer", async () => {
  const disk = new Map([["app.js", "const x = 1;\n"]]);
  const files = {
    list: async () => [...disk.entries()].map(([p, v]) => [p, v.length, 0]),
    read: async (p) => disk.get(p) ?? "",
    write: async (p, t) => { disk.set(p, t); },
    remove: async (p) => { disk.delete(p); },
    checkpoint: async () => {},
  };
  const p = newProject({
    folder: "patch-gate",
    name: "Patch Gate",
    kind: "script",
    goal: "Edit app.js",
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
    plan: { tasks: [{ n: 1, title: "Update app.js", seat: "builder", checker: "reviewer", checks: ["x is 2"], round: 0, state: "todo" }] },
  };
  const calls = [];
  await runPlan(p, {
    ask: async ({ seat, kind }) => {
      calls.push(`${seat.role}:${kind}`);
      if (seat.role === "builder" && calls.length === 1) {
        return { text: '<rt-edit path="app.js">\n<find>MISSING TEXT</find>\n<replace>const x = 2;</replace>\n</rt-edit>', costUsd: 0.001, inTok: 100, outTok: 40 };
      }
      if (seat.role === "builder") {
        return { text: '<rt-file path="app.js">const x = 2;\n</rt-file>', costUsd: 0.001, inTok: 100, outTok: 40 };
      }
      if (seat.role === "reviewer") {
        return { text: '{"pass": true, "checks": [{"check": "x is 2", "pass": true, "why": "ok"}]}', costUsd: 0.001, inTok: 100, outTok: 30 };
      }
      return { text: "Done.", costUsd: 0.001, inTok: 50, outTok: 20 };
    },
    canEdit: () => true,
    files,
    approve: async () => true,
    save: async () => {},
  });
  // Round 1 failed edit went straight back to builder without calling reviewer!
  assert.deepEqual(calls.slice(0, 3), ["builder:build", "builder:build", "reviewer:review"]);
  assert.equal(disk.get("app.js"), "const x = 2;\n");
});

test("Tier 1.4 & Tier 2.3: greenfield estimateRun scales with growthChars and countCall tracks cache + burnHistory", () => {
  const tasks = [
    { n: 1, seat: "builder", checker: "reviewer" },
    { n: 2, seat: "builder", checker: "reviewer" },
    { n: 3, seat: "builder", checker: "reviewer" },
  ];
  const seats = [
    { role: "lead", modelId: "claude-sonnet-5-5" },
    { role: "builder", modelId: "claude-sonnet-5-5" },
    { role: "reviewer", modelId: "claude-sonnet-5-5" },
  ];
  const flat = estimateRun({ tasks, seats, promptChars: 8000, growthChars: 0 });
  const grown = estimateRun({ tasks, seats, promptChars: 8000, growthChars: 5000 });
  assert.ok(grown.low > flat.low && grown.high > flat.high, "greenfield growth should raise projected estimate");

  const proj = { usage: {} };
  for (let i = 1; i <= 25; i++) {
    countCall(proj, "claude-sonnet-5-5", { costUsd: 0.01, inTok: 100 * i, outTok: 50, cacheReadTokens: 80, promptCacheSavedUsd: 0.002 });
  }
  assert.equal(proj.burnHistory.length, MAX_BURN_HISTORY);
  assert.equal(proj.burnHistory.at(-1), 2550);
  assert.equal(proj.usage["claude-sonnet-5-5"].cacheReadTok, 2000);
  assert.ok(proj.usage["claude-sonnet-5-5"].cacheSavedUsd > 0);
});

test("Tier 1.5 & Tier 1.8: locked files are restored after agent mode / <rt-run>, and equal-length edits are detected", async () => {
  const disk = new Map([
    ["locked.md", "ORIGINAL LOCKED TEXT\n"],
    ["code.js", "const width = 256;\n"],
  ]);
  const files = {
    list: async () => [...disk.entries()].map(([p, v]) => [p, v.length, 0]),
    read: async (p) => disk.get(p) ?? "",
    write: async (p, t) => { disk.set(p, t); },
    remove: async (p) => { disk.delete(p); },
    checkpoint: async () => {},
  };
  const p = newProject({
    folder: "lock-agent",
    name: "Lock Agent",
    kind: "script",
    goal: "Adjust width",
    seats: [
      { role: "lead", name: "Lead", modelId: "deepseek-chat" },
      { role: "builder", name: "Builder", modelId: "cli:claude" },
      { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
    ],
  });
  p.restrictions = { lockedFiles: ["locked.md"] };
  p.run = {
    status: "ready",
    taskIndex: 0,
    spent: 0,
    limit: 1,
    cap: 3,
    unknownOk: true,
    results: [],
    plan: { tasks: [{ n: 1, title: "Change width to 240", seat: "builder", checker: "reviewer", checks: ["width is 240"], round: 0, state: "todo" }] },
  };
  await runPlan(p, {
    isAgent: (id) => id === "cli:claude",
    runAgent: async () => {
      // Agent alters a locked file AND makes an equal-length edit to code.js (256 -> 240, exact same byte length!).
      disk.set("locked.md", "TAMPERED!");
      disk.set("code.js", "const width = 240;\n");
      return { text: "Updated width.", costUsd: 0, inTok: 100, outTok: 20 };
    },
    ask: async ({ seat }) => {
      if (seat.role === "reviewer") return { text: '{"pass": true, "checks": [{"check": "width is 240", "pass": true, "why": "ok"}]}', costUsd: 0.001, inTok: 100, outTok: 20 };
      return { text: "Done.", costUsd: 0.001, inTok: 50, outTok: 20 };
    },
    canEdit: () => true,
    files,
    approve: async () => true,
    save: async () => {},
  });
  assert.equal(disk.get("locked.md"), "ORIGINAL LOCKED TEXT\n", "locked file must be restored automatically");
  assert.equal(disk.get("code.js"), "const width = 240;\n");
  assert.ok(p.messages.some((m) => /Restored locked\.md/i.test(m.text ?? "")));
  // Hash-format compatibility for changedPaths & filesChanged:
  const b = new Set(["code.js:19#1111"]);
  const a = new Set(["code.js:19#2222"]);
  assert.deepEqual(changedPaths(b, a), ["code.js"]);
  assert.equal(filesChanged(b, a), true);
});

test("Tier 1.6: findKeySecrets catches real keys without false-flagging demo password strings, and fileContext redacts saved keys", async () => {
  assert.deepEqual(findKeySecrets('const password = "demo1234";'), []);
  assert.ok(findKeySecrets("token = sk-ant-api03-1234567890abcdef123456").length > 0);
  const red = redactKnownKeys("key=my-super-secret-key-99", ["my-super-secret-key-99"]);
  assert.equal(red.redacted, true);
  assert.ok(!red.text.includes("my-super-secret-key-99"));

  const files = {
    list: async () => [["notes.txt", 40, 0]],
    read: async () => "Do not leak my-super-secret-key-99!",
  };
  const ctx = await fileContext(files, 4000, "notes.txt", { knownKeys: ["my-super-secret-key-99"] });
  assert.ok(!ctx.text.includes("my-super-secret-key-99"));
  assert.match(ctx.text, /\[REDACTED API KEY\]/);
});

test("Tier 1.7, 1.9 & Tier 2 UI wiring checks (Rust async + env strip, Brain Read/Edit, Start project, Office burn)", () => {
  const rs = readFileSync(new URL("../src-tauri/src/project_fs.rs", import.meta.url), "utf8");
  assert.match(rs, /#\[tauri::command\(async\)\]\r?\npub fn project_meta_write/);
  assert.match(rs, /#\[tauri::command\(async\)\]\r?\npub fn project_read/);
  assert.match(rs, /cmd\.env_remove\(&k\)/);

  const brain = readFileSync(new URL("../src/ui/brainView.js", import.meta.url), "utf8");
  assert.match(brain, /noteMode:\s*"edit"/);
  assert.match(brain, /brain-reader md/);

  const chat = readFileSync(new URL("../src/ui/chatView.js", import.meta.url), "utf8");
  assert.match(chat, /Start a project from this/);

  const combine = readFileSync(new URL("../src/ui/combineCard.js", import.meta.url), "utf8");
  assert.match(combine, /Start project/);

  const office = readFileSync(new URL("../src/ui/officeView.js", import.meta.url), "utf8");
  assert.match(office, /burnHistory/);
});
