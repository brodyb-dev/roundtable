// Audit P3 items 3, 4 and 6 (2026-11-30, Builder E): agent learning (learnings/ reused, newest notes first,
// lessons from hard tasks), "Explain this failure", the free syntax gate, the project outline and the
// Brain health check. Fake AIs only (no real calls, $0).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, fileContext } from "../src/lib/workspace/loop.js";
import { checkJson, checkBrackets, checkHtml, checkFile, syntaxProblems, gateFeedback, lineAt } from "../src/lib/workspace/syntaxGate.js";
import { fileGist, sizeText, projectOutline, OUTLINE_CHARS } from "../src/lib/workspace/outline.js";
import { canExplain, failedTask, failurePacket, coachMessage, pickCoachModel, suggestedPrompt, lessonDraft, COACH_CAPABILITIES, PACKET_CHARS } from "../src/lib/workspace/failureCoach.js";
import { noteDate, newestFirst, pickNotes } from "../src/lib/brain/context.js";
import { findReusableAssets } from "../src/lib/workspace/seatBrain.js";
import { brainHealth, brokenLinks, supersededNotes, healthLines, MAX_NOTE_BYTES } from "../src/lib/brain/health.js";
import { intakePrompt } from "../src/lib/workspace/plan.js";
import { rulesTestPrompt, RULE_TEST_TASKS } from "../src/lib/brain/trainingGuide.js";
import { RULE_WHO } from "../src/lib/brain/context.js";
import { readFileSync } from "node:fs";

beforeEach(() => setProjectIO(memoryIO()));

const SEATS = [
  { role: "lead", name: "Lead", modelId: "deepseek-chat" },
  { role: "builder", name: "Builder", modelId: "deepseek-chat" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
];
const PLAN = JSON.stringify({ summary: "s", tasks: [{ title: "Make data.json", seat: "builder", checker: "reviewer", checks: ["data.json has a name"] }] });
const PASS = JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "Good." });
const FAIL = JSON.stringify({ checks: [{ pass: false, why: "the name is missing" }], summary: "Not yet." });

/** Fake AIs: the Builder writes each of `builds` in turn, the Reviewer answers each of `reviews` in turn. */
function fakeDeps(project, { builds, reviews }) {
  const calls = [];
  let b = 0;
  let r = 0;
  const ask = async ({ seat, kind }) => {
    calls.push(seat.role);
    if (kind === "plan") return { text: PLAN, costUsd: 0 };
    if (kind === "summary") return { text: "Done.", costUsd: 0 };
    if (seat.role === "builder") return { text: `Here it is.\n<rt-file path="data.json">\n${builds[Math.min(b++, builds.length - 1)]}\n</rt-file>`, costUsd: 0 };
    return { text: reviews[Math.min(r++, reviews.length - 1)], costUsd: 0 };
  };
  return { calls, deps: { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) } };
}

// ---------- 6a. The free syntax gate ----------

test("syntax gate: broken JSON names its line; valid JSON passes; empty JSON is a problem", () => {
  assert.equal(checkJson('{"a": 1}'), null);
  const p = checkJson('{\n  "a": 1,\n}\n');
  assert.ok(p, "a trailing comma is caught");
  assert.equal(p.line, 3, "the line of the error, worked out from the position");
  assert.match(p.message, /Not valid JSON/);
  assert.ok(checkJson("   "), "an empty file isn't JSON");
  assert.equal(checkFile("tsconfig.json", '{ // comments are fine here\n "a": 1 }'), null, "JSON with comments (tsconfig) isn't flagged");
});

test("syntax gate: JavaScript brackets, strings, templates and regexes; never runs the code", () => {
  assert.equal(checkBrackets("function f(a) { return [a, {b: 1}]; }"), null);
  assert.equal(checkBrackets("const re = /[({]/g; const t = `x ${ {a: 1}.a } y`; const s = '}'; // }\n/* { */"), null, "brackets inside a regex, template, string or comment don't count");
  assert.equal(checkBrackets("const half = a / 2; const r = x.replace(/\\)/g, '');"), null, "a division and an escaped regex bracket");
  assert.equal(checkBrackets("export default function x() {}\nimport y from './y.js';"), null, "modules are fine (no parsing as a function body)");
  const open = checkBrackets("function f() {\n  if (x) {\n    go();\n");
  assert.equal(open.line, 2, "the innermost bracket that never closes");
  assert.match(open.message, /never closed/);
  const wrong = checkBrackets("const a = [1, 2);\n");
  assert.equal(wrong.line, 1);
  assert.match(wrong.message, /doesn't match/);
  assert.match(checkBrackets("const s = 'abc;\nnext();").message, /string/);
  // Never executes: code that would throw (or worse) when run is only scanned.
  assert.equal(checkBrackets("globalThis.__ran = true; throw new Error('ran');"), null);
  assert.equal(globalThis.__ran, undefined, "the code was not run");
});

test("syntax gate: OpenSCAD braces and HTML pages", () => {
  assert.equal(checkFile("model.scad", 'module box() { cube([10, 10, 10]); } // }\nbox();'), null);
  assert.equal(checkFile("model.scad", "module box() {\n  cube([10, 10, 10]);\n").line, 1);
  assert.equal(checkHtml("<html><body><script>let a = [1];</script></body></html>"), null);
  assert.match(checkHtml("<html>\n<body>\n<script>\nlet a = {;\n</script></body></html>").message, /In the <script>/);
  assert.equal(checkHtml("<html>\n<body>\n<script>\nfunction f() {\n</script></body></html>").line, 4, "the line inside the page, not inside the script");
  assert.match(checkHtml("<html><body><script>go()").message, /<script> tag/);
  assert.match(checkHtml("<html><body><p>cut off").message, /<html>|<body>/);
  assert.equal(checkHtml('<p>hi</p><script type="application/json">{"a":</script>'), null, "a JSON data block isn't checked as code");
  assert.equal(checkFile("notes.md", "{{{"), null, "other files aren't checked");
  assert.equal(lineAt("a\nb\nc", 4), 3);
});

test("syntax gate: syntaxProblems reads only checked files and skips ones it can't read", async () => {
  const files = { "a.json": "{", "b.md": "{", "c.js": "ok();" };
  const out = await syntaxProblems(["a.json", "b.md", "c.js", "gone.js"], async (p) => (p in files ? files[p] : Promise.reject(new Error("missing"))));
  assert.deepEqual(out.map((p) => p.path), ["a.json"]);
  assert.match(gateFeedback(out), /^- a\.json line 1: /);
});

test("syntax gate in the loop: broken JSON goes back to the Builder for $0, without a Reviewer call", async () => {
  const project = await createProject({ name: "Data", kind: "code", goal: "A data file", seats: structuredClone(SEATS) });
  const { calls, deps } = fakeDeps(project, { builds: ['{"name": "x",}', '{"name": "x"}'], reviews: [PASS] });
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");
  assert.deepEqual(calls, ["lead", "builder", "builder", "reviewer", "lead"], "one Builder round was sent back by the free check; the Reviewer was asked once");
  const note = project.messages.find((m) => /Free check before review/.test(m.text ?? ""));
  assert.ok(note, "the conversation says what the free check found");
  assert.match(note.text, /data\.json line 1: Not valid JSON/);
  const task = project.run.plan.tasks[0];
  assert.equal(task.round, 2, "the gate's round counts, so a Builder that can't fix it still stops at the cap");
});

test("syntax gate in the loop: code that stays broken stops at the cap and says so", async () => {
  const project = await createProject({ name: "Data", kind: "code", goal: "A data file", seats: structuredClone(SEATS) });
  project.cap = 2;
  const { calls, deps } = fakeDeps(project, { builds: ["{"], reviews: [PASS] });
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "stuck");
  assert.ok(!calls.includes("reviewer"), "no Reviewer was paid for broken code");
  assert.match(project.messages.at(-1).text, /syntax errors/);
});

// ---------- 6b. The project outline ----------

test("outline: sizes, a note's heading, a page's title, a script's functions", async () => {
  assert.equal(sizeText(820), "820 B");
  assert.equal(sizeText(4300), "4.2 KB");
  assert.equal(fileGist("notes/plan.md", "intro\n# The plan\n"), "The plan");
  assert.equal(fileGist("index.html", "<html><title>Bake sale</title>"), '"Bake sale"');
  assert.equal(fileGist("app.js", "export function load() {}\nexport const draw = () => {};\nfunction helper() {}"), "defines load, draw");
  assert.equal(fileGist("model.scad", "module box() {}\nfunction r() = 1;"), "defines box, r");
  const rows = Array.from({ length: 40 }, (_, i) => [`notes/n${i}.md`, 100]);
  const lines = await projectOutline(rows, async () => "# A heading that is quite long indeed for this test", () => true);
  assert.ok(lines.join("\n").length <= OUTLINE_CHARS + 120, "about 150 tokens at most");
  assert.ok(lines.length < rows.length, "the rest are only named in the files line");
});

test("outline in fileContext: files not shown in full get a line under the file names; shown files don't", async () => {
  const project = await createProject({ name: "Big", kind: "code", goal: "x", seats: structuredClone(SEATS) });
  const files = filesFor(project.folder);
  await files.write("small.md", "# Small\nhi");
  await files.write("big.js", `export function bigOne() {}\n${"// filler\n".repeat(3000)}`);
  const { text } = await fileContext(files, 2000, "");
  const lines = text.split("\n");
  assert.match(lines[0], /^Files in the project \(\d+\):/, "the files line stays first");
  assert.match(lines[1], /^Outline of the files not shown in full/);
  assert.match(text, /- big\.js \(29\.\d KB\): defines bigOne/);
  assert.ok(!/- small\.md \(/.test(text), "a file shown in full isn't outlined (it'd be paid for twice)");
});

// ---------- 3. Agent learning ----------

test("dates: frontmatter date, else the file name; newest first among equal matches", () => {
  assert.equal(noteDate("---\nlearned_by: Builder\ndate: 2026-11-20\n---\n\n# x"), "2026-11-20");
  assert.equal(noteDate("# no date", "sources/prices-2026-10-01.md"), "2026-10-01");
  assert.equal(noteDate("date: 2026-01-01 outside frontmatter"), "");
  const notes = [{ path: "b.md", text: "x" }, { path: "a.md", text: "---\ndate: 2026-01-01\n---" }, { path: "c.md", text: "---\ndate: 2026-11-01\n---" }];
  assert.deepEqual([...notes].sort(newestFirst).map((n) => n.path), ["c.md", "a.md", "b.md"], "newest dated, older dated, then undated");
});

test("pickNotes: two equally matching notes, the newer dated one is picked first", () => {
  const files = [
    { path: "aaa-colors.md", text: "---\ndate: 2025-01-01\n---\n# Colors\nold ramp" },
    { path: "zzz-colors.md", text: "---\ndate: 2026-11-01\n---\n# Colors\nnew ramp" },
  ];
  const picked = pickNotes("colors", files).map((n) => n.path);
  assert.deepEqual(picked, ["zzz-colors.md", "aaa-colors.md"]);
});

test("findReusableAssets: learnings/ notes come back too, newest first on a tie", () => {
  const files = [
    { path: "learnings/csv-dates.md", text: "---\ndate: 2026-01-01\n---\n# CSV dates\nparse csv dates as ISO" },
    { path: "learnings/csv-dates-2.md", text: "---\ndate: 2026-11-01\n---\n# CSV dates\nparse csv dates as ISO" },
    { path: "notes/csv.md", text: "csv dates" },
  ];
  const got = findReusableAssets("import csv dates", files);
  assert.deepEqual(got.map((a) => a.path), ["learnings/csv-dates-2.md", "learnings/csv-dates.md"], "only assets/, sources/ and learnings/, newer first");
  assert.match(got[0].why, /lesson/i);
});

test("lessons: a task that passes after a fix round offers a lesson; it waits for a click, nothing is queued", async () => {
  const project = await createProject({ name: "Data", kind: "code", goal: "A data file", seats: structuredClone(SEATS) });
  const { deps } = fakeDeps(project, { builds: ['{"x": 1}', '{"name": "x"}'], reviews: [FAIL, PASS] });
  let queued = 0;
  deps.queueSuggestions = async () => (queued++, []);
  await intake(project, deps);
  await runPlan(project, deps);
  const lesson = project.messages.find((m) => m.kind === "lesson");
  assert.ok(lesson, "a lesson is offered");
  assert.match(lesson.text, /passed only after the Reviewer sent it back/);
  assert.match(lesson.lesson.learning.file, /^learnings\/make-data-json\.md$/);
  assert.match(lesson.lesson.learning.text, /date: \d{4}-\d{2}-\d{2}/);
  assert.match(lesson.lesson.learning.text, /the name is missing/);
  assert.equal(lesson.lesson.correction.file, "corrections.md");
  assert.equal(queued, 0, "nothing goes to the Brain until the person clicks (then it still waits for Approve)");
});

test("lessons: none when a task passes first time; lessonDraft needs something that went wrong", async () => {
  const project = await createProject({ name: "Data", kind: "code", goal: "A data file", seats: structuredClone(SEATS) });
  const { deps } = fakeDeps(project, { builds: ['{"name": "x"}'], reviews: [PASS] });
  await intake(project, deps);
  await runPlan(project, deps);
  assert.ok(!project.messages.some((m) => m.kind === "lesson"));
  assert.equal(lessonDraft({ n: 1, title: "x", round: 1 }), null);
  assert.equal(lessonDraft(null, { firstFeedback: "- x" }), null);
});

test("lessons: a stuck task offers one too, before the stuck message (which stays last)", async () => {
  const project = await createProject({ name: "Data", kind: "code", goal: "A data file", seats: structuredClone(SEATS) });
  project.cap = 1;
  const { deps } = fakeDeps(project, { builds: ['{"x": 1}'], reviews: [FAIL] });
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "stuck");
  assert.equal(project.messages.at(-1).kind, "stuck");
  assert.equal(project.messages.at(-2).kind, "lesson");
  assert.match(project.messages.at(-2).text, /got stuck/);
});

// ---------- 4. Explain this failure ----------

test("Explain this failure: shown for stuck, needs-you and error; not for Stop or the spending limit", () => {
  assert.equal(canExplain({ status: "stuck" }), true);
  assert.equal(canExplain({ status: "paused", pausedFor: "needs-you" }), true);
  assert.equal(canExplain({ status: "paused", pausedFor: "error" }), true);
  assert.equal(canExplain({ status: "paused", pausedFor: "limit" }), false);
  assert.equal(canExplain({ status: "stopped" }), false);
  assert.equal(canExplain(null), false);
});

test("Explain this failure: a short packet with the goal, checks, each round's verdict and the worker's note", async () => {
  const project = await createProject({ name: "Data", kind: "code", goal: "A data file", seats: structuredClone(SEATS) });
  project.cap = 2;
  const { deps } = fakeDeps(project, { builds: ['{"x": 1}'], reviews: [FAIL] });
  await intake(project, deps);
  await runPlan(project, deps);
  const task = failedTask(project.run);
  assert.equal(task.n, 1);
  const packet = failurePacket(project, task);
  assert.ok(packet.length <= PACKET_CHARS);
  assert.match(packet, /Goal: A data file/);
  assert.match(packet, /1\. data\.json has a name/);
  assert.match(packet, /Round 1: failed: .*the name is missing/);
  assert.match(packet, /Round 2: failed/);
  assert.match(packet, /still failed after 2 rounds/);
  const msg = coachMessage(project, task);
  assert.ok(msg.includes(COACH_CAPABILITIES), "what Roundtable can and can't do goes with it, so the new prompt works on retry");
  assert.match(msg, /can't browse the web/);
  assert.match(msg, /## Suggested prompt/);
  const long = failurePacket({ ...project, goal: "g".repeat(5000) }, { ...task, checks: Array(5).fill("c".repeat(500)) });
  assert.ok(long.length <= PACKET_CHARS, "stays short for a small local model");
});

test("Explain this failure: the coach model is local first, then DeepSeek, never another paid one", () => {
  const local = { id: "ollama:qwen3:8b", kind: "local" };
  const deep = { id: "deepseek-chat", kind: "cloud" };
  const claude = { id: "claude-opus-5-5", kind: "cloud" };
  assert.equal(pickCoachModel([claude, deep, local]), local.id);
  assert.equal(pickCoachModel([claude, deep]), deep.id);
  assert.equal(pickCoachModel([claude]), null);
  assert.equal(pickCoachModel([claude, local], "claude-opus-5-5"), claude.id, "the person's own pick wins");
  assert.equal(suggestedPrompt("## Why\nx\n## Suggested prompt\n> Build a tracker\n> from a CSV\n"), "Build a tracker\nfrom a CSV");
  assert.equal(suggestedPrompt("no quote here"), "");
});

test("Explain this failure: a button (never automatic), with a Settings switch", () => {
  const ws = readFileSync(new URL("../src/ui/workspaceView.js", import.meta.url), "utf8");
  assert.equal((ws.match(/explainButton\(p, \(\) => deps\(p\), saveAndDraw\)/g) ?? []).length, 2, "on the stuck and the paused action bars");
  const ui = readFileSync(new URL("../src/ui/failureCoachUi.js", import.meta.url), "utf8");
  assert.match(ui, /settings\?\.failureCoach !== false/);
  assert.match(ui, /oneOffBlocked\(/, "a paid coach goes through the project's spending check");
  const settings = readFileSync(new URL("../src/ui/settings.js", import.meta.url), "utf8");
  assert.match(settings, /saveSettings\(\{ failureCoach: on \}\)/);
  const loop = readFileSync(new URL("../src/lib/workspace/loop.js", import.meta.url), "utf8");
  assert.ok(!/coachMessage|startProjectChat/.test(loop), "the run never starts a failure review by itself");
});

test("plan: the Lead is told not to plan separate review-only tasks", () => {
  const p = intakePrompt({ goal: "g", projectName: "p", kind: "code", seats: [] });
  assert.match(p, /never plan a separate task that only reviews, tests or checks another task's work/);
});

// ---------- 3. Test my rules ----------

test("Test my rules: a sample task for every job, and every rule is listed to grade", () => {
  for (const who of RULE_WHO) assert.ok(RULE_TEST_TASKS[who], `a sample task for ${who}`);
  const p = rulesTestPrompt("Builder", [{ text: "Use metric units" }, { text: "Comment every function" }]);
  assert.match(p, /HTML page/);
  assert.match(p, /1\. Use metric units 2\. Comment every function/);
  assert.match(p, /Rules check/);
  const train = readFileSync(new URL("../src/ui/trainView.js", import.meta.url), "utf8");
  assert.match(train, /provider === "ollama"/, "a local Ollama model only, never a paid one");
  assert.match(train, /ollama\.com/, "says how to get one when there's none");
});

// ---------- 6c. Brain health ----------

test("Brain health: near and over the 20 KB cutoff, replaced dated notes, broken [[links]]", () => {
  const list = [
    { path: "map.md", bytes: 500 },
    { path: "big.md", bytes: MAX_NOTE_BYTES + 1 },
    { path: "near.md", bytes: 17_000 },
    { path: "changelog.md", bytes: 90_000 },
    { path: "archive/old.md", bytes: 90_000 },
    { path: "sources/prices-2026-01-01.md", bytes: 100 },
    { path: "sources/prices-2026-11-01.md", bytes: 100 },
    { path: "projects/a/progress.md", bytes: 100 },
    { path: "projects/b/progress.md", bytes: 100 },
    { path: "archive/kept.md", bytes: 100 },
  ];
  const files = [
    { path: "map.md", text: "See [[near]] and [[missing-note]] and [[archive/kept]]. Code: `[[not-a-link]]`" },
    { path: "near.md", text: "# Near" },
    { path: "sources/prices-2026-01-01.md", text: "# Prices\nold" },
    { path: "sources/prices-2026-11-01.md", text: "# Prices\nnew" },
    { path: "projects/a/progress.md", text: "---\ndate: 2026-01-01\n---\n# Progress" },
    { path: "projects/b/progress.md", text: "---\ndate: 2026-11-01\n---\n# Progress" },
  ];
  const r = brainHealth({ list, files });
  assert.deepEqual(r.tooBig.map((n) => n.path), ["big.md"], "changelog.md and archived notes aren't flagged");
  assert.deepEqual(r.nearCutoff.map((n) => n.path), ["near.md"]);
  assert.deepEqual(r.superseded.map((s) => [s.path, s.newer]), [["sources/prices-2026-01-01.md", "sources/prices-2026-11-01.md"]], "same folder only: two projects' progress notes aren't versions");
  assert.deepEqual(r.broken, [{ from: "map.md", link: "missing-note" }], "a link to an archived note isn't broken; code isn't a link");
  assert.equal(r.ok, false);
  const lines = healthLines(r);
  assert.equal(lines.length, 4);
  assert.match(lines[0], /over the 20 KB limit, so no AI is sent it/);
  assert.equal(brainHealth({ list: [{ path: "map.md", bytes: 10 }], files: [{ path: "map.md", text: "# Map" }] }).ok, true);
  assert.deepEqual(brokenLinks([{ path: "projects/rpg/README.md", text: "[[decisions]]" }], ["projects/rpg/decisions.md"]), [], "a bare name means the note next to it");
  assert.deepEqual(supersededNotes([{ path: "a.md", text: "# A" }]), [], "undated notes are never 'replaced'");
});

test("Brain health: store.js names notes over 20 KB instead of dropping them silently", () => {
  const store = readFileSync(new URL("../src/lib/brain/store.js", import.meta.url), "utf8");
  assert.match(store, /return \{ files, blocked, unreadable, private: privateNotes, searchOnly, tooBig \}/);
  const view = readFileSync(new URL("../src/ui/brainView.js", import.meta.url), "utf8");
  assert.match(view, /ui\.tooBig\?\.size/, "the Brain page says which notes are left out for size");
  assert.match(view, /"Check Brain health"/);
});
