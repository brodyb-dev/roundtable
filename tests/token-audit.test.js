// Token audit: with fake AIs (no real calls, $0), check that a project only makes the
// calls we expect, that every call is counted on the Usage strip, and that prompts stay
// inside their budgets. If one of these fails, the app is spending tokens nobody planned for.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, simpleAnswer, FILE_BUDGET } from "../src/lib/workspace/loop.js";

const SEATS = [
  { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
  { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
  { role: "researcher", name: "Researcher", modelId: "deepseek-chat" },
];

beforeEach(() => setProjectIO(memoryIO()));

/** A ~2,700-character research answer that starts with a marker we can count in later prompts. */
const answer = (n) => `MARK-${n} ` + Array.from({ length: 60 }, (_, i) => `Fact ${n}.${i} about option ${n}.`).join(" ");

/** Fake AIs: the Lead plans `tasks` research tasks, the Researcher answers, the Reviewer passes. */
function researchAis(tasks = 3) {
  const calls = [];
  const ask = async ({ seat, system = "", prompt, kind }) => {
    calls.push({ role: seat.role, kind, system, prompt });
    const reply = (text) => ({ text, costUsd: 0.001, inTok: Math.ceil((system.length + prompt.length) / 4), outTok: Math.ceil(text.length / 4) });
    if (seat.role === "lead" && kind === "plan") {
      return reply(JSON.stringify({ summary: "Research in steps.", tasks: Array.from({ length: tasks }, (_, i) => ({ title: `Research topic ${i + 1}`, seat: "researcher", checks: [`covers topic ${i + 1}`] })) }));
    }
    if (seat.role === "lead" && kind !== "review") return reply("All done: the notes are in the project.");
    if (kind === "review") return reply(JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "Good." }));
    return reply(answer(prompt.match(/Your task \((\d+)/)?.[1] ?? "x"));
  };
  return { ask, calls };
}

function depsFor(project, ais) {
  return {
    ask: ais.ask,
    canEdit: () => true,
    files: filesFor(project.folder),
    approve: async () => true,
    notes: async () => ({ notes: [] }),
    queueSuggestions: async (s) => s.map((x) => ({ file: x.file, ok: true })),
    save: (p) => saveProject(p),
  };
}

async function researchRun(tasks = 3, extra = {}) {
  const project = await createProject({ name: "Audit", kind: "research", goal: "Compare three laptops", seats: structuredClone(SEATS) });
  Object.assign(project, extra);
  const ais = researchAis(tasks);
  const deps = depsFor(project, ais);
  await intake(project, deps);
  await runPlan(project, deps);
  return { project, calls: ais.calls };
}

test("token audit: a 3-task team run makes exactly the planned calls (plan, work + review per task, summary)", async () => {
  const { project, calls } = await researchRun(3);
  assert.equal(project.run.status, "done");
  assert.deepEqual(
    calls.map((c) => `${c.role}:${c.kind}`),
    ["lead:plan", "researcher:research", "reviewer:review", "researcher:research", "reviewer:review", "researcher:research", "reviewer:review", "lead:summary"],
    "no extra calls nobody planned for",
  );
});

test("token audit: every call is counted on the project's Usage strip (calls, tokens and cost)", async () => {
  const { project, calls } = await researchRun(3);
  const rows = Object.values(project.usage ?? {});
  assert.equal(rows.reduce((s, r) => s + r.calls, 0), calls.length, "each AI call is counted once");
  assert.ok(rows.every((r) => r.inTok > 0 && r.outTok > 0), "tokens are counted, not just calls");
  assert.ok(Math.abs(project.spentTotal - calls.length * 0.001) < 1e-9, "the project's total cost adds up");
});

test("token audit: no team prompt goes past its file budget plus a small fixed part", async () => {
  const { calls } = await researchRun(5);
  // FILE_BUDGET is for the project's files; the goal, task, checks, earlier results and instructions add a little.
  const limit = FILE_BUDGET + 12000;
  for (const c of calls) assert.ok(c.system.length + c.prompt.length < limit, `${c.role} ${c.kind} prompt is ${c.system.length + c.prompt.length} chars (limit ${limit})`);
});

test("token audit: Simple mode answers one message with one call", async () => {
  const project = await createProject({ name: "Trip", kind: "trip", goal: "Plan a weekend trip", seats: structuredClone(SEATS) });
  const ais = researchAis();
  await simpleAnswer(project, depsFor(project, ais), "Where should we go?");
  assert.equal(ais.calls.length, 1);
});

test("token audit: a Researcher's answer reaches later prompts once, not twice (its note is shown, other prompts point to it)", async () => {
  const { calls } = await researchRun(3);
  for (const c of calls.filter((x) => x.kind !== "plan")) {
    for (const n of [1, 2, 3]) {
      const seen = c.prompt.split(`MARK-${n} `).length - 1; // how many times the answer's start appears
      assert.ok(seen <= 1, `${c.role} ${c.kind} prompt has task ${n}'s answer ${seen} times`);
    }
  }
  const review = calls.find((c) => c.kind === "review");
  assert.match(review.prompt, /Its whole result is saved in notes\/task-1-research-topic-1\.md \(shown below\)/);
  assert.match(review.prompt, /MARK-1/, "the Reviewer still sees the answer itself (in the note)");
  const third = calls.filter((c) => c.kind === "research")[2];
  assert.match(third.prompt, /Task 1 \(Researcher\): its result is saved in notes\/task-1-research-topic-1\.md/);
});

test("token audit: the project's done check (Run to the end) also sends each answer once", async () => {
  const { calls } = await researchRun(3, { runToEnd: true, checks: ["covers all three laptops"] });
  const done = calls.find((c) => c.role === "lead" && c.kind === "review");
  assert.ok(done, "the Lead checked the whole project");
  for (const n of [1, 2, 3]) assert.equal(done.prompt.split(`MARK-${n} `).length - 1, 1, `task ${n}'s answer appears once`);
  assert.match(done.prompt, /Task 2 \(Researcher\): its result is saved in notes\/task-2-research-topic-2\.md \(shown below\)/);
});

test("a named file bigger than the file budget is shortened, not skipped (the Reviewer must see it)", async () => {
  const { fileContext } = await import("../src/lib/workspace/loop.js");
  const big = "# Plan\n" + "line of the test plan\n".repeat(1500); // about 33,000 characters
  const files = { list: async () => [["README.md", big.length]], read: async () => big };
  const { text } = await fileContext(files, 24000, "README.md");
  assert.match(text, /--- README\.md \(only the first 24000 of \d+ characters fit here\) ---/);
  assert.ok(text.includes("line of the test plan"));
  assert.match(text, /Shortened here: README\.md/);
  assert.doesNotMatch(text, /Not shown here/);
  assert.ok(text.length < 25000, "stays inside the budget");
});

// ---------- 2026-11-30 token leak guards (Phase 1) ----------
import { messageSeat } from "../src/lib/workspace/loop.js";
import { pickNotes } from "../src/lib/brain/context.js";

test("token audit: the team log isn't sent to a working seat (its hand-off notes are in the prompt already)", async () => {
  const project = await createProject({ name: "Audit", kind: "research", goal: "Compare three laptops", seats: structuredClone(SEATS) });
  const ais = researchAis(3);
  const plain = ais.ask;
  // Each answer leaves a hand-off note with a marker we can count.
  ais.ask = async (args) => {
    const res = await plain(args);
    if (args.kind === "research") res.text += `\n<handoff>HANDOFF-${args.prompt.match(/Your task \((\d+)/)?.[1]} check the prices.</handoff>`;
    return res;
  };
  const deps = depsFor(project, ais);
  await intake(project, deps);
  await runPlan(project, deps);
  const work = ais.calls.filter((c) => c.kind === "research");
  assert.equal(work.length, 3);
  for (const c of work) {
    assert.ok(!c.prompt.includes("--- notes/team-log.md ---"), "the team log file isn't in a worker's prompt");
    for (const n of [1, 2]) assert.ok((c.prompt.match(new RegExp(`HANDOFF-${n}\\b`, "g")) ?? []).length <= 1, `task ${n}'s hand-off note is sent at most once`);
  }
  assert.ok(work[2].prompt.includes("HANDOFF-2"), "the note still reaches the next task (through the prompt)");
});

test("token audit: an old task's note outside task.uses isn't sent to a later task", async () => {
  const { calls } = await researchRun(5);
  const fifth = calls.find((c) => c.kind === "research" && /Your task \(5 /.test(c.prompt));
  assert.ok(fifth, "task 5 ran");
  assert.ok(!fifth.prompt.includes("MARK-1 "), "task 1's note (not used by task 5, older than the last 3 results) isn't in the prompt");
  assert.ok(fifth.prompt.includes("--- notes/task-4-"), "the task before still is");
});

test("token audit: project work (mode code) leaves out personal me/ notes that don't fit the task", () => {
  const files = [
    { path: "map.md", text: "# Map\nThe front door." },
    { path: "me/bio.md", text: "# About me\nI grew up near the river and like hiking." },
    { path: "me/preferences.md", text: "# Preferences\nPlain readable code, no clever tricks." },
  ];
  const code = pickNotes("Build the menu page", files, { mode: "code" }).map((n) => n.path);
  assert.ok(!code.includes("me/bio.md"), "the bio stays out of a Builder's prompt");
  assert.ok(code.includes("me/preferences.md"), "preferences still go with code work");
  const chat = pickNotes("Build the menu page", files).map((n) => n.path);
  assert.ok(chat.includes("me/bio.md"), "a chat still gets every note about you");
});

test("token audit: a message to one seat puts the files before the conversation (cache-friendly order)", async () => {
  const project = await createProject({ name: "Audit", kind: "research", goal: "Compare three laptops", seats: structuredClone(SEATS) });
  await filesFor(project.folder).write("notes.md", "FILE-MARKER laptops list");
  const ais = researchAis();
  const deps = depsFor(project, ais);
  await messageSeat(project, deps, project.seats.find((s) => s.role === "researcher"), "MSG-MARKER which is lighter?");
  const p = ais.calls.at(-1).prompt;
  assert.ok(p.indexOf("FILE-MARKER") >= 0 && p.indexOf("FILE-MARKER") < p.indexOf("Recent conversation"), "files come before the conversation");
  assert.ok(p.indexOf("MSG-MARKER") > p.indexOf("Recent conversation"), "the person's message comes last");
});
