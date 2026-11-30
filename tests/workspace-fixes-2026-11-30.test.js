// P1-3 and the prompt-cache items of P1-2 (audit 2026-11-30): action parsing, @mentions, plan numbering,
// saves one at a time, and prompts that stay the same from round to round. Fake AIs only ($0).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fakeAis } from "./fakes/fakeAis.js";
import { memoryIO, setProjectIO, projectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, fileContext, clip, WORKER_TEXT_CHARS } from "../src/lib/workspace/loop.js";
import { takeActions, FIX_ROUND_HOW } from "../src/lib/workspace/actions.js";
import { parseIntake } from "../src/lib/workspace/plan.js";
import { mentionedSeat } from "../src/lib/workspace/seats.js";
import { consoleArgText } from "../src/lib/applog.js";
import { parseSaved } from "../src/lib/storage.js";
import { nextStep, daysUntil, dueText } from "../src/lib/today.js";
import { picturesToDelete } from "../src/lib/pictureStore.js";

beforeEach(() => setProjectIO(memoryIO()));

const SEATS = [
  { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
  { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
];
const site = () => createProject({ name: "Rosie's Bakery", kind: "website", goal: "A one-page bakery site", seats: structuredClone(SEATS) });
const depsFor = (project, ais, more = {}) => ({ ask: ais.ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), queueSuggestions: async () => [], save: (p) => saveProject(p), ...more });

// ---------- actions.js ----------

test("a whole file and then a part-of-file edit to it are done in the order written", () => {
  const { actions, problems } = takeActions(`<rt-file path="a.html">\n<h1>Old</h1>\n</rt-file>\n<rt-edit path="a.html"><find>Old</find><replace>New</replace></rt-edit>\n<rt-delete path="b.txt"/>`);
  assert.deepEqual(actions.map((a) => a.type), ["write", "edit", "delete"], "before, every edit ran first, so it edited the OLD file");
  assert.deepEqual(problems, []);
});

test("cut-off edit, delete and command blocks are dropped and named, not half-done", () => {
  const edit = takeActions(`Fixed it.\n<rt-edit path="a.html"><find>Old</find><replace>Ne`);
  assert.deepEqual(edit.actions, []);
  assert.match(edit.problems[0], /stopped part-way through a change to a\.html/);
  assert.equal(edit.text, "Fixed it.");
  assert.match(takeActions(`<rt-run>python main.py`).problems[0], /part-way through a command/);
  assert.match(takeActions(`Done. <rt-delete path="old.ht`).problems[0], /part-way through a delete/);
  assert.match(takeActions(`<rt-file path="x.html">\n<h1>`).problems[0], /part-way through x\.html/, "the old file check still works");
});

// ---------- seats.js and plan.js ----------

test("@builder-2 and @researcher-2 reach the second seat of a job (by its key)", () => {
  const seats = [{ role: "builder", key: "builder", name: "Builder" }, { role: "builder", key: "builder-2", name: "Builder 2" }, { role: "researcher", key: "researcher-2", name: "Researcher 2" }];
  assert.equal(mentionedSeat("@builder-2 make it blue", seats).seat.name, "Builder 2");
  assert.equal(mentionedSeat("@researcher-2 find it", seats).seat.name, "Researcher 2");
  assert.equal(mentionedSeat("@builder hi", seats).seat.name, "Builder", "the plain job name is still the first seat");
  assert.equal(mentionedSeat("@nobody hi", seats), null);
});

test("tasks without a title are dropped before numbering, and 'uses' follow the new numbers", () => {
  const plan = parseIntake(JSON.stringify({ summary: "s", tasks: [{ title: "Research", seat: "researcher" }, { title: "" }, { title: "Build", seat: "builder", uses: [1] }, { title: "Check", seat: "builder", uses: [3, 2] }] }), ["builder", "researcher"]);
  assert.deepEqual(plan.tasks.map((t) => [t.n, t.title]), [[1, "Research"], [2, "Build"], [3, "Check"]], "no gap in the numbers");
  assert.deepEqual(plan.tasks[1].uses, [1]);
  assert.deepEqual(plan.tasks[2].uses, [2], "the Lead's task 3 is our task 2; its task 2 (no title) is gone");
});

// ---------- projects.js: one save at a time per project ----------

test("saves of one project land in the order they were made, even when an older one is slow", async () => {
  const io = memoryIO();
  setProjectIO(io);
  const project = await createProject({ name: "Slow", kind: "website", goal: "g", seats: structuredClone(SEATS) });
  const real = io.writeMeta.bind(io);
  let first = true;
  io.writeMeta = async (folder, text) => {
    if (first) (first = false), await new Promise((r) => setTimeout(r, 30)); // the first save is slow
    return real(folder, text);
  };
  project.goal = "OLD";
  const a = saveProject(project);
  project.goal = "NEW";
  const b = saveProject(project);
  await Promise.all([a, b]);
  assert.equal(JSON.parse(await projectIO().readMeta(project.folder)).goal, "NEW");
});

// ---------- prompts that stay the same between rounds (P1-2 items 1, 2, 5) ----------

test("a Builder's instructions are word for word the same on round 2, and round 2 asks for part-of-file edits", async () => {
  const project = await site();
  const ais = fakeAis({ reviewPasses: [false, true] });
  // The Brain slice depends on the question, so a question that changed each round would change the instructions.
  const deps = depsFor(project, ais, { notes: async (q) => ({ notes: [{ path: "learnings.md", text: `Asked about: ${q}` }] }) });
  await intake(project, deps);
  project.run.plan.tasks = project.run.plan.tasks.slice(0, 1);
  await runPlan(project, deps);
  const builds = ais.calls.filter((c) => c.role === "builder");
  assert.ok(builds.length >= 2, "two rounds");
  assert.equal(builds[1].system, builds[0].system, "same instructions (cheaper with a prompt cache)");
  assert.ok(!builds[0].prompt.includes(FIX_ROUND_HOW), "round 1 writes files");
  assert.ok(builds[1].prompt.includes(FIX_ROUND_HOW), "round 2 is told to change only what's needed");
});

test("files are sent A-Z, so a file that grows doesn't move the others around", async () => {
  const sizes = { "z.html": 10, "a.css": 5000, "m.md": 300 };
  const files = { list: async () => Object.entries(sizes), read: async (p) => `${p} `.repeat(sizes[p] / 5) };
  const { text } = await fileContext(files, 24000, "z.html");
  const order = ["a.css", "m.md", "z.html"].map((p) => text.indexOf(`--- ${p} ---`));
  assert.ok(order.every((i) => i > 0), text.slice(0, 200));
  assert.deepEqual([...order].sort((x, y) => x - y), order, "A-Z");
});

test("a Builder's long explanation is clipped for the Reviewer (it reads the files itself)", async () => {
  const project = await site();
  const long = `START ${"explaining every line ".repeat(400)} END`;
  const ais = fakeAis({ builder: () => `${long}\n<rt-file path="index.html">\n<h1>Hi</h1>\n</rt-file>` });
  const deps = depsFor(project, ais);
  await intake(project, deps);
  project.run.plan.tasks = project.run.plan.tasks.slice(0, 1);
  await runPlan(project, deps);
  const review = ais.calls.find((c) => c.role === "reviewer");
  assert.match(review.prompt, /START/);
  assert.match(review.prompt, /\(\.\.\. shortened \.\.\.\)/);
  assert.ok(review.prompt.split("explaining every line").length - 1 < 100, "not the whole explanation");
  assert.equal(clip("short", WORKER_TEXT_CHARS), "short");
  assert.ok(clip("x".repeat(5000), 1200).length < 1300);
});

// ---------- small library fixes ----------

test("console.error with an object that can't become JSON is logged, not crashed on", () => {
  const loop = { name: "loop" };
  loop.self = loop;
  assert.match(consoleArgText(loop), /can't be shown as text/);
  assert.equal(consoleArgText({ a: 1 }), '{"a":1}');
  assert.equal(consoleArgText(null), "null");
  assert.equal(consoleArgText(10n), "10");
  assert.match(consoleArgText(new Error("boom")), /boom/);
});

test("damaged saved browser data gives the default instead of breaking the app", () => {
  assert.deepEqual(parseSaved('{"a":1}', {}), { a: 1 });
  assert.deepEqual(parseSaved("{not json", { fallback: true }), { fallback: true });
  assert.equal(parseSaved(null, 5), 5);
});

test("Today: a project waiting on the Lead's questions says so; an unreadable due date is no date", () => {
  assert.equal(nextStep({ goal: "g", run: { status: "questions", plan: null } }), "Answer the Lead's questions.", "it used to say 'Press Plan it'");
  assert.equal(nextStep({ goal: "g", run: null }), "Press Plan it so the Lead can plan the first steps.");
  assert.equal(daysUntil("next week"), null);
  assert.equal(dueText("soon"), "");
  assert.equal(daysUntil("2026-12-02", new Date(2026, 10, 30)), 2);
});

test("deleting a chat keeps picture files another chat still shows", () => {
  const messages = [{ images: [{ file: "aaaaaaaa.jpg" }, { file: "bbbbbbbb.png" }] }];
  assert.deepEqual(picturesToDelete(messages, new Set(["aaaaaaaa.jpg"])), ["bbbbbbbb.png"]);
  assert.deepEqual(picturesToDelete(messages), ["aaaaaaaa.jpg", "bbbbbbbb.png"]);
});
