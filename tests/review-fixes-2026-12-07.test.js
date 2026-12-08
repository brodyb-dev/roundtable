// Regression tests for the 2026-12-07 multi-engineer & principal review fixes (Option A).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compactChatMessages } from "../src/lib/contextBudget.js";
import { toApiMessages, trimForSending } from "../src/lib/chats.js";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { filesFor } from "../src/lib/workspace/projects.js";
import { fileContext, comparePrompt, runPlan, intake, applyActions } from "../src/lib/workspace/loop.js";
import { state, saveSettings } from "../src/state.js";
import { isLocalModel, priceFor } from "../src/lib/pricing.js";
import { aiFamily } from "../src/lib/workspace/office.js";
import { readOrder } from "../src/lib/brain/store.js";
import { parseFrontmatter, hasPrivateFrontmatter } from "../src/lib/brain/frontmatter.js";
import { checkPrintability, parseStl } from "../src/lib/print3d.js";
import { createRunner } from "../src/lib/scheduleRunner.js";

test("compacted chat summary survives toApiMessages and trimForSending without breaking alternating roles", () => {
  const msgs = [
    { role: "user", content: "Build src/app.js with a dark theme" },
    { role: "assistant", content: "Agreed, we will use dark graphite tokens in src/app.js." },
    { role: "user", content: "Add export button" },
    { role: "assistant", content: "Created export button in src/app.js." },
    { role: "user", content: "Recent question 1" },
    { role: "assistant", content: "Recent answer 1" },
    { role: "user", content: "Recent question 2" },
    { role: "assistant", content: "Recent answer 2" },
  ];
  const compacted = compactChatMessages(msgs, { keepRecent: 4 });
  assert.equal(compacted.messages[0].kind, "compacted");

  // Full path used by chatView.js
  const api = toApiMessages([...compacted.messages, { role: "user", content: "Follow-up question" }]);
  const trimmed = trimForSending(api);
  assert.equal(trimmed.messages[0].role, "user");
  assert.match(trimmed.messages[0].content, /Earlier conversation summary/);
  assert.match(trimmed.messages[0].content, /src\/app\.js/);
  assert.match(trimmed.messages[0].content, /Recent question 1/);
  assert.equal("kind" in trimmed.messages[0], false, "no non-standard kind property sent to providers");
  for (let i = 1; i < trimmed.messages.length; i++) {
    assert.notEqual(trimmed.messages[i].role, trimmed.messages[i - 1].role, "roles stay strictly alternating");
  }

  // Direct trimForSending path (when called without toApiMessages)
  const direct = trimForSending(compacted.messages);
  assert.equal(direct.messages[0].role, "user");
  assert.match(direct.messages[0].content, /Earlier conversation summary/);
  assert.equal(direct.dropped, 0);
});

test("filesFor exposes writeBytes and round-trips raw binary bytes (locked binary restore)", async () => {
  const io = memoryIO({ demo: {} });
  setProjectIO(io);
  const f = filesFor("demo");
  assert.equal(typeof f.writeBytes, "function");
  const raw = new Uint8Array([0, 1, 127, 128, 254, 255, 65, 66]);
  await f.writeBytes("part.stl", raw);
  const back = new Uint8Array(await f.readBytes("part.stl"));
  assert.deepEqual([...back], [...raw]);
});

test("fileContext redacts saved API keys inside projectOutline for unshown text files", async () => {
  const secret = "sk-ant-testsecretkey998877665544332211";
  const big = `# Config ${secret}\n${"line\n".repeat(4000)}`;
  const io = memoryIO({ demo: { "notes.md": big } });
  setProjectIO(io);
  const ctx = await fileContext(filesFor("demo"), 2000, "", { knownKeys: [secret] });
  assert.equal(ctx.text.includes(secret), false, "outline must never leak a saved API key");
});

test("Jan local models (api:jan/...) are treated as local and free across pricing and office", () => {
  assert.equal(isLocalModel("api:jan/qwen3-8b"), true);
  assert.deepEqual(priceFor("api:jan/qwen3-8b"), { input: 0, output: 0 });
  assert.equal(aiFamily("api:jan/qwen3-8b"), "local");
});

test("readOrder puts archive/ and private/ after live notes and schedules/", () => {
  assert.ok(readOrder("projects/app.md") < readOrder("schedules/daily-a1/2026-12-07.md"));
  assert.ok(readOrder("schedules/daily-a1/2026-12-07.md") < readOrder("archive/old.md"));
  assert.ok(readOrder("schedules/daily-a1/2026-12-07.md") < readOrder("private/secret.md"));
  assert.ok(readOrder("schedules/daily-a1/2026-12-07.md") < readOrder("work/private/secret.md"));
});

test("frontmatter detects private: true with trailing spaces on --- and inline YAML comments", () => {
  assert.equal(hasPrivateFrontmatter("---  \ntitle: A\ntags: x\nsummary: s\nstatus: ok\naliases: a\nprivate: true # local only\n--- \nBody"), true);
  assert.equal(parseFrontmatter("---\nprivate: yes # do not share\n---\nBody").isPrivate, true);
  assert.equal(hasPrivateFrontmatter("# Note\nprivate: true # keep on PC\nBody"), true);
  assert.equal(hasPrivateFrontmatter("---\nprivate: false # public\n---\nBody"), false);
});

test("checkPrintability reports real placement advice instead of centered on plate for shifted/rotated parts", () => {
  const stl = readFileSync(new URL("./fixtures/laptop-stand.stl", import.meta.url));
  const mesh = parseStl(stl);
  const report = checkPrintability(mesh, "bambu-p1s");
  const placement = report.bambuChecklist.find((l) => l.startsWith("Placement:"));
  assert.ok(placement, "checklist includes a Placement line");
  assert.equal(placement.includes("centered on plate"), false, "part needing rotation/shift must not claim centered on plate");
  assert.match(placement, /180|shift|move|turn/i);
});

test("comparePrompt includes restrictions and fitFacts when provided, and compareBuilders clears stale attempt files", async () => {
  const text = comparePrompt({
    goal: "Build widget",
    task: { n: 1, title: "Make index", checks: ["renders"] },
    files: "--- attempts/1/a.txt ---\nhi",
    a: { dir: "attempts/1/" },
    b: { dir: "attempts/2/" },
    restrictions: "DO NOT CROSS:\n- Keep under 50 KB",
    fitFacts: "Measured STL: 100 x 100 x 20 mm",
  });
  assert.match(text, /DO NOT CROSS:/);
  assert.match(text, /Measured STL: 100 x 100 x 20 mm/);

  const io = memoryIO({ demo: { "attempts/1/stale.txt": "OLD STALE CONTENT", "attempts/2/stale2.txt": "OLD2" } });
  setProjectIO(io);
  const files = filesFor("demo");
  const seats = [
    { role: "lead", name: "Lead", modelId: "ollama:lead" },
    { role: "builder", name: "Builder", modelId: "ollama:b1" },
    { role: "builder", name: "Builder 2", key: "builder-2", modelId: "ollama:b2" },
    { role: "reviewer", name: "Reviewer", modelId: "ollama:rev" },
  ];
  const project = { name: "demo", folder: "demo", kind: "website", goal: "Make index.html", seats, messages: [] };
  let seenComparePrompt = "";
  const ask = async ({ seat, kind, prompt }) => {
    if (kind === "plan") return { text: JSON.stringify({ summary: "ok", tasks: [{ title: "Page", seat: "builder", checker: "reviewer", checks: ["has h1"] }] }), costUsd: 0 };
    if (seat.role === "builder") return { text: '<rt-file path="index.html"><h1>Fresh</h1></rt-file>Done.', costUsd: 0 };
    if (kind === "review") {
      seenComparePrompt = prompt;
      return { text: JSON.stringify({ why: "A is clean", winner: "A", checks: [{ why: "ok", pass: true }], summary: "ok" }), costUsd: 0 };
    }
    return { text: "Summary done.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files, approve: async () => true, notes: async () => ({ notes: [] }), queueSuggestions: async () => [], save: async () => {}, random: () => 0 };
  await intake(project, deps);
  project.run.plan.tasks[0].compareWith = "builder-2";
  await runPlan(project, deps);
  assert.equal(seenComparePrompt.includes("stale.txt"), false, "stale attempt files are cleared before comparison");
  const allPaths = (await files.list()).map(([p]) => p);
  assert.equal(allPaths.includes("stale.txt"), false, "stale files must not be copied to project root");
  assert.equal(allPaths.includes("index.html"), true);
});

test("scheduleRunner charges $0 when a pre-stream error reports estimatedCostUsd: 0", async () => {
  const now = new Date("2026-12-07T08:00:00");
  let list = [{ id: "s1", kind: "ai", name: "News", prompt: "hi", modelId: "claude-sonnet-5-5", on: true, timing: { type: "daily", time: "08:00" }, nextAt: now.toISOString(), history: [] }];
  let spent = 0;
  const runner = createRunner({
    now: () => now,
    getSchedules: () => list,
    settings: () => ({ privateMode: false, capUsd: 2, spentUsd: spent }),
    isConnected: () => true,
    modelName: () => "Claude",
    estimate: () => 0.05,
    buildSystem: async () => undefined,
    call: async () => {
      const err = new Error("Offline");
      err.code = "OFFLINE";
      err.estimatedCostUsd = 0;
      throw err;
    },
    saveNote: async () => ({ ok: true }),
    errorText: (e) => e.message,
    update: async (id, fn, usd) => {
      list = list.map((s) => (s.id === id ? fn(s) : s));
      spent += usd;
    },
  });
  await runner.tick();
  assert.equal(spent, 0, "pre-stream error must not consume monthly cap");
  assert.equal(list[0].history[0].cost, 0);
});

test("concurrent saveSettings calls preserve all patches without losing updates", async () => {
  const orig = state.settings;
  try {
    state.settings = { usageOpen: { a: true } };
    await Promise.all([
      saveSettings({ theme: "light" }),
      saveSettings((s) => ({ usageOpen: { ...(s.usageOpen ?? {}), b: true } })),
      saveSettings((s) => ({ usageOpen: { ...(s.usageOpen ?? {}), c: false } })),
    ]);
    assert.equal(state.settings.theme, "light");
    assert.deepEqual(state.settings.usageOpen, { a: true, b: true, c: false });
  } finally {
    state.settings = orig;
  }
});

test("applyActions writeBytes checkpoints, enforces lockedFiles and askWrites, and records run.made", async () => {
  const io = memoryIO({ demo: { "locked.stl": "OLD" } });
  setProjectIO(io);
  const files = filesFor("demo");
  const project = {
    name: "demo",
    folder: "demo",
    askWrites: true,
    restrictions: { rules: [], lockedFiles: ["locked.stl"] },
    messages: [],
    run: { made: {} },
  };
  const gates = [];
  const deps = {
    files,
    save: async () => {},
    approve: async (g) => (gates.push(g.title), true),
  };
  const raw = new Uint8Array([0, 255, 128, 42]);
  const lines = await applyActions(
    project,
    deps,
    [
      { type: "writeBytes", path: "locked.stl", data: raw },
      { type: "writeBytes", path: "out.stl", data: raw },
    ],
    "Winner copy",
    "Builder",
  );
  assert.equal(lines.some((l) => l.includes("locked.stl") && l.includes("locked read-only")), true);
  assert.equal(gates.length, 1, "askWrites prompted for out.stl only");
  assert.equal(project.run.made["out.stl"], "saved");
  assert.equal((await io.listCheckpoints("demo")).length, 1, "checkpoint saved before binary write");
  assert.deepEqual([...new Uint8Array(await files.readBytes("out.stl"))], [...raw]);
});
