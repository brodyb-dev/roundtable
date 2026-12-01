// The Workspace (rework phases 3 and 4): the run loop with fake AIs, gates,
// the cost guard, seating, @mentions, templates and the file-action format.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fakeAis } from "./fakes/fakeAis.js";
import { memoryIO, setProjectIO, cleanFilePath, folderFor } from "../src/lib/workspace/fs.js";
import { createProject, loadProject, filesFor, saveProject, statusOf, listProjects, deleteProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, messageSeat, applyActions, resumeState } from "../src/lib/workspace/loop.js";
import { takeActions, parseCommand, unfence } from "../src/lib/workspace/actions.js";
import { gateFor } from "../src/lib/workspace/gates.js";
import { parseIntake, parseReview, progressText } from "../src/lib/workspace/plan.js";
import { suggestSeating, seatBadge, canEditFiles, mentionedSeat, CHAT_ONLY_BADGE } from "../src/lib/workspace/seats.js";
import { estimateRun, overLimit, callCost } from "../src/lib/workspace/costGuard.js";
import { TEMPLATES, starterFiles } from "../src/lib/workspace/templates.js";

const SEATS = [
  { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
  { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
  { role: "researcher", name: "Researcher", modelId: "ollama:qwen3:8b" },
];

let io;
beforeEach(() => {
  io = memoryIO();
  setProjectIO(io);
});

/** deps for the loop: fake AIs, the in-memory folder, and an approver that answers `approveAll`. */
function depsFor(project, ais, { approveAll = true, notes = [] } = {}) {
  const approvals = [];
  return {
    approvals,
    ask: ais.ask,
    canEdit: () => true,
    files: filesFor(project.folder),
    approve: async (gate) => (approvals.push(gate), approveAll),
    notes: async () => ({ notes }),
    queueSuggestions: async (s) => s.map((x) => ({ file: x.file, ok: true })),
    save: (p) => saveProject(p),
  };
}

async function newSite(goal = "A one-page bakery site") {
  return createProject({ name: "Rosie's Bakery", kind: "website", goal, seats: structuredClone(SEATS) });
}

test("done check 3.1 + 4.3: a goal runs intake -> plan -> build -> review -> finish with fake AIs, and the page is there to preview", async () => {
  const project = await newSite();
  const ais = fakeAis();
  const deps = depsFor(project, ais);
  await intake(project, deps);
  assert.equal(project.run.status, "ready", "the plan waits for Run");
  assert.equal(project.run.plan.tasks.length, 2);
  assert.ok(project.run.estimate, "a cost estimate is shown before anything runs");
  const callsBeforeRun = ais.calls.length;
  assert.equal(callsBeforeRun, 1, "only the Lead was asked before Run");
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");
  assert.equal(progressText(project.run.plan.tasks), "2 / 2 done");
  assert.deepEqual(ais.calls.map((c) => c.role), ["lead", "builder", "reviewer", "builder", "reviewer", "lead"]);
  const page = await io.readFile(project.folder, "index.html");
  assert.match(page, /<h1>Rosie's Bakery<\/h1>/);
  assert.equal((await loadProject(project.folder)).run.status, "done", "the run is saved with the project");
  assert.equal((await io.listCheckpoints(project.folder)).length, 2, "a checkpoint before each change");
});

test("done check 3.2: a Reviewer that keeps failing stops at the cap and says what's failing", async () => {
  const project = await newSite();
  const ais = fakeAis({ reviewPasses: false });
  const deps = depsFor(project, ais);
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "stuck");
  assert.equal(ais.calls.filter((c) => c.role === "reviewer").length, 3, "3 rounds, then stop");
  assert.equal(ais.calls.filter((c) => c.role === "builder").length, 3);
  const last = project.messages.at(-1);
  assert.equal(last.kind, "stuck");
  assert.match(last.text, /still fails after 3 rounds/);
  assert.match(last.text, /"index\.html has a heading"/);
  assert.match(ais.calls.filter((c) => c.role === "builder")[1].prompt, /The Reviewer sent it back/, "round 2 gets the Reviewer's notes");
  // Try again: a fresh set of rounds, and this time it passes.
  const again = fakeAis();
  await runPlan(project, depsFor(project, again));
  assert.equal(project.run.status, "done");
});

test("done check 3.3: every gated action waits for a click, and Reject leaves no change", async () => {
  const project = await newSite();
  await io.writeFile(project.folder, "old.html", "keep me");
  const actions = [
    { type: "delete", path: "old.html" },
    ...["python main.py", "npm install left-pad", "git push origin main"].map((c) => ({ type: "run", command: c, ...parseCommand(c) })),
  ];
  const kinds = actions.map((a) => gateFor(a).kind);
  assert.deepEqual(kinds, ["delete", "run", "install", "push"]);
  const deps = depsFor(project, fakeAis(), { approveAll: false });
  project.run = { status: "idle", spent: 0, limit: 1, cap: 3, results: [] };
  const lines = await applyActions(project, deps, actions, "test");
  assert.equal(deps.approvals.length, 4, "each one asked");
  assert.equal(await io.readFile(project.folder, "old.html"), "keep me");
  assert.equal(io.commands.length, 0, "nothing ran");
  assert.match(lines.join(" "), /You said no, so old\.html was kept/);
  assert.equal(gateFor({ type: "write", path: "a.html", text: "x" }), null, "writes are checkpointed instead of asking");
  // Approve: they happen.
  const yes = depsFor(project, fakeAis(), { approveAll: true });
  await applyActions(project, yes, actions, "test");
  assert.equal(io.commands.length, 3);
  await assert.rejects(io.readFile(project.folder, "old.html"));
});

test("done check 3.4: hitting the spending limit mid-run pauses with Continue, and nothing is lost", async () => {
  const project = await newSite();
  const ais = fakeAis({ costEach: 0.2 });
  const deps = depsFor(project, ais);
  project.run = { limit: 0.5, cap: 3, spent: 0 };
  project.limit = 0.5;
  await intake(project, deps); // $0.20
  await runPlan(project, deps); // builder $0.40, then the reviewer would pass $0.50
  assert.equal(project.run.status, "paused");
  assert.equal(project.run.pausedFor, "limit");
  assert.match(project.messages.at(-1).text, /Press Continue/);
  const saved = await loadProject(project.folder);
  assert.equal(saved.run.status, "paused", "the pause is saved");
  assert.equal(await io.readFile(project.folder, "index.html").then((t) => t.includes("Rosie")), true, "the Builder's work is kept");
  const before = ais.calls.length;
  const resumeAt = project.run.taskIndex;
  await runPlan(project, deps); // Continue
  assert.ok(ais.calls.length > before, "Continue goes on from the same step");
  assert.ok(project.run.taskIndex >= resumeAt);
  assert.ok(project.run.limit > 0.5, "the limit grows by one more limit's worth");
  assert.ok(callCost("claude-opus-5-5", "x".repeat(4000), "build") > 0);
  assert.equal(callCost("ollama:qwen3:8b", "x".repeat(4000), "build"), 0, "local AIs are free");
  assert.equal(overLimit(0.45, 0.1, 0.5), true);
  assert.equal(overLimit(0.3, 0.1, 0.5), false);
});

test("done check 3.5: a small local model goes in a chat-only seat, with the exact badge", () => {
  const tiny = { id: "ollama:qwen3:1.7b", name: "qwen3:1.7b", kind: "local", provider: "ollama", sizeGb: 1.4, label: "Qwen 3 1.7B" };
  const big = { id: "ollama:qwen3:14b", name: "qwen3:14b", kind: "local", provider: "ollama", sizeGb: 9, label: "Qwen 3 14B" };
  assert.equal(canEditFiles(tiny), false);
  assert.equal(canEditFiles(big), true);
  assert.equal(seatBadge({ role: "builder" }, tiny), "Chat only: can't change files");
  assert.equal(CHAT_ONLY_BADGE, "Chat only: can't change files");
  const only = suggestSeating([tiny]);
  assert.equal(only.seats.find((s) => s.role === "builder").modelId, null, "never seated as Builder");
  assert.equal(only.seats.find((s) => s.role === "researcher").modelId, tiny.id);
  const gemini = { id: "sub:gemini", provider: "cli", tool: "gemini", kind: "cloud", subscription: true };
  assert.equal(canEditFiles(gemini), false, "Gemini CLI stays chat-only");
  assert.equal(canEditFiles({ id: "sub:claude-code", provider: "cli", tool: "claude-code", kind: "cloud" }), true);
});

test("suggested seating: a different company reviews, a local AI researches", () => {
  const models = [
    { id: "claude-opus-5-5", provider: "claude", kind: "cloud", label: "Claude Opus 5.5" },
    { id: "deepseek-chat", provider: "deepseek", kind: "cloud", label: "DeepSeek V4 Flash" },
    { id: "ollama:qwen3:8b", name: "qwen3:8b", provider: "ollama", kind: "local", label: "Qwen 3 8B", sizeGb: 5 },
  ];
  const { seats, reason } = suggestSeating(models);
  const by = Object.fromEntries(seats.map((s) => [s.role, s.modelId]));
  assert.equal(by.lead, "claude-opus-5-5", "the cheapest AI of strength 80+ leads (here the only one)");
  assert.equal(by.builder, "claude-opus-5-5");
  assert.equal(by.reviewer, "deepseek-chat");
  assert.equal(by.researcher, "ollama:qwen3:8b");
  assert.match(reason, /a different AI checks the work/);
});

test("done check 3.6: @Builder sends only to that seat", async () => {
  const project = await newSite();
  const ais = fakeAis();
  const deps = depsFor(project, ais);
  const m = mentionedSeat("@Builder make the title bigger", project.seats);
  assert.equal(m.seat.role, "builder");
  assert.equal(m.text, "make the title bigger");
  assert.equal(mentionedSeat("@nobody hi", project.seats), null);
  await messageSeat(project, deps, m.seat, m.text);
  assert.deepEqual(ais.calls.map((c) => c.role), ["builder"]);
  assert.equal(ais.calls[0].modelId, "claude-sonnet-5-5");
  assert.match(await io.readFile(project.folder, "index.html"), /Rosie/, "the Builder may change files from a message");
});

test("done check 3.7: a learning from an earlier run is cited on the next project's plan", async () => {
  const project = await newSite();
  const notes = [{ path: "learnings.md", text: "# Learnings\n\n- 2026-11-20 (Bakery): forms need a thank-you message." }];
  const ais = fakeAis({ cite: "learnings.md" });
  await intake(project, depsFor(project, ais, { notes }));
  assert.match(ais.calls[0].system, /forms need a thank-you message/, "the Lead was given the note");
  const plan = project.messages.find((m) => m.kind === "plan");
  assert.deepEqual(plan.chips, ["learnings.md"], "the plan shows the note as a chip");
  assert.deepEqual(parseIntake(JSON.stringify({ tasks: [{ title: "x" }], notes_used: ["made-up.md"] }), ["builder"], ["learnings.md"]).notesUsed, [], "only notes it was given can be cited");
});

test("the Lead can ask questions first, and the answers go into the next plan", async () => {
  const project = await newSite();
  const ais = fakeAis({ questions: ["What are the opening hours?"] });
  const deps = depsFor(project, ais);
  await intake(project, deps);
  assert.equal(project.run.status, "questions");
  assert.match(project.messages.at(-1).text, /opening hours/);
  await intake(project, deps, { answers: "8am to 2pm" });
  assert.equal(project.run.status, "ready");
  assert.match(ais.calls[1].prompt, /8am to 2pm/);
});

test("after a restart a half-done run is paused and waiting cards expire", () => {
  const p = resumeState({ messages: [{ gate: { state: "waiting" } }], run: { status: "running", plan: { tasks: [] } } });
  assert.equal(p.run.status, "paused");
  assert.equal(p.messages[0].gate.state, "expired");
  assert.equal(statusOf({ run: { status: "stuck" } }), "Needs you");
});

test("done check 4.7: every template ships a brief and at least 3 done checks", () => {
  assert.ok(TEMPLATES.length >= 6);
  for (const t of TEMPLATES) {
    assert.ok(t.brief.length > 10, `${t.id} brief`);
    assert.ok(t.checks.length >= 3, `${t.id} has ${t.checks.length} checks`);
    const files = starterFiles("Test", t.id, "goal");
    assert.equal(files[0].path, "README.md");
    assert.match(files[0].text, /## Done checks/);
  }
  assert.ok(starterFiles("Site", "website").some((f) => f.path === "index.html"));
});

test("file actions: blocks are taken out of the answer, bad paths and programs are refused", () => {
  const answer = [
    "I made the page.",
    '<rt-file path="index.html">',
    "```html",
    "<h1>Hi</h1>",
    "```",
    "</rt-file>",
    '<rt-file path="../escape.txt">x</rt-file>',
    '<rt-delete path="old.html"/>',
    "<rt-run>python main.py</rt-run>",
    "<rt-run>cmd /c del *</rt-run>",
  ].join("\n");
  const { text, actions, problems } = takeActions(answer);
  assert.deepEqual(actions.map((a) => a.type), ["write", "delete", "run"]);
  assert.equal(actions[0].text, "<h1>Hi</h1>\n", "a code fence around the file is removed");
  assert.equal(text, "I made the page.");
  assert.doesNotMatch(text, /rt-file/);
  assert.equal(problems.length, 2);
  assert.match(problems.join(" "), /escape\.txt/);
  assert.match(problems.join(" "), /only python, py, node, npm, git/);
  const cut = takeActions('Working...\n<rt-file path="a.html">\n<h1>half');
  assert.equal(cut.actions.length, 0);
  assert.match(cut.problems[0], /stopped part-way through a\.html/);
  assert.deepEqual(parseCommand('python "my script.py" --n 3'), { program: "python", args: ["my script.py", "--n", "3"] });
  assert.equal(unfence("\nabc  \n\n"), "abc\n");
});

test("paths and folder names follow the same rules as Rust", () => {
  for (const bad of ["../x", "a/../b", "/abs", "C:/x", ".roundtable/project.json", "", "a\u0000b"]) assert.equal(cleanFilePath(bad), null, bad);
  assert.equal(cleanFilePath("pages\\menu.html"), "pages/menu.html");
  assert.equal(folderFor("Rosie's Bakery!"), "rosie-s-bakery");
  assert.equal(folderFor("***"), "project");
});

test("the Reviewer's verdict: unreadable answers fail, so nothing slips through", () => {
  const task = { n: 1, title: "x", checks: ["a", "b"] };
  assert.equal(parseReview("looks fine to me", task).pass, false);
  const v = parseReview('{"checks":[{"pass":true},{"pass":false,"why":"too small"}]}', task);
  assert.deepEqual(v.failing, ["b"]);
  assert.equal(estimateRun({ tasks: [{ seat: "builder" }], seats: SEATS, cap: 3 }).high > estimateRun({ tasks: [{ seat: "builder" }], seats: SEATS, cap: 3 }).low, true);
});

test("review fixes: a pause while planning can Continue, actions keep their order, unseen files aren't replaced", async () => {
  // Paused by the limit before the Lead's call: Continue plans again with one more limit's worth.
  const project = await newSite();
  project.limit = 0.000001;
  const deps = depsFor(project, fakeAis());
  await intake(project, deps);
  assert.equal(project.run.status, "paused");
  assert.equal(project.run.plan, null);
  project.limit = 5;
  await runPlan(project, deps); // Continue
  assert.equal(project.run.status, "ready", "Continue planned again");
  // A new plan starts with nothing spent.
  project.run.spent = 3;
  await intake(project, deps);
  assert.equal(project.run.spent, 0);
  // Order: delete then write the same file leaves the new file.
  await io.writeFile(project.folder, "old.html", "old");
  const { actions } = takeActions('<rt-delete path="old.html"/>\n<rt-file path="old.html">new</rt-file>');
  assert.deepEqual(actions.map((a) => a.type), ["delete", "write"]);
  await applyActions(project, depsFor(project, fakeAis()), actions, "t");
  assert.equal(await io.readFile(project.folder, "old.html"), "new\n");
  // A big file the Builder wasn't shown isn't replaced.
  await io.writeFile(project.folder, "big.js", "x".repeat(30000));
  const lines = await applyActions(project, depsFor(project, fakeAis()), [{ type: "write", path: "big.js", text: "tiny" }], "t", "Builder", { shown: new Set() });
  assert.equal((await io.readFile(project.folder, "big.js")).length, 30000);
  assert.match(lines[0], /wasn't shown its text/);
});

test("review fixes: commands get a checkpoint, network commands are named, device names are refused", async () => {
  const project = await newSite();
  const before = (await io.listCheckpoints(project.folder)).length;
  await applyActions(project, depsFor(project, fakeAis()), [{ type: "run", command: "python main.py", ...parseCommand("python main.py") }], "t");
  const cps = await io.listCheckpoints(project.folder);
  assert.equal(cps.length, before + 1);
  assert.match(cps[0][1], /Before running "python main\.py"/);
  for (const c of ["git -c user.name=x push", "git -C . fetch", "git pull", "npm publish"]) assert.equal(gateFor({ type: "run", command: c, ...parseCommand(c) }).kind, "push", c);
  assert.match(gateFor({ type: "run", command: "python x.py", ...parseCommand("python x.py") }).detail, /anything your Windows account can/);
  for (const bad of ["CON", "nul.txt", "com1.log", "a/AUX"]) assert.equal(cleanFilePath(bad), null, bad);
  assert.equal(canEditFiles({ id: "sub:codex", provider: "cli", tool: "codex", kind: "cloud" }), false, "Codex stays chat-only for now");
});

test("second review: an @message over the limit is refused without pausing, Stop ends an answer's changes, task files come first", async () => {
  const project = await newSite();
  const ais = fakeAis();
  const deps = depsFor(project, ais);
  await intake(project, deps);
  assert.equal(project.run.status, "ready");
  project.run.limit = 0.0000001;
  project.limit = 0.0000001;
  await messageSeat(project, deps, project.seats.find((s) => s.role === "builder"), "make it blue");
  assert.equal(project.run.status, "ready", "the plan still waits for Run");
  assert.match(project.messages.at(-1).text, /Not sent: this message could take the run past its limit/);
  // Stop while an answer's changes are being made: the rest aren't made.
  let stop = false;
  const stopping = { ...depsFor(project, ais), stopped: () => stop, approve: async () => ((stop = true), true) };
  const lines = await applyActions(project, stopping, [{ type: "delete", path: "styles.css" }, { type: "write", path: "after.html", text: "x" }], "t");
  await assert.rejects(io.readFile(project.folder, "after.html"));
  assert.match(lines.at(-1), /Stopped/);
  // The task's own file is shown first even when bigger files would fill the budget.
  const { fileContext } = await import("../src/lib/workspace/loop.js");
  await io.writeFile(project.folder, "a.css", "a".repeat(20000));
  await io.writeFile(project.folder, "menu.html", "m".repeat(15000));
  const ctx = await fileContext(filesFor(project.folder), 24000, "Add prices to menu.html");
  assert.ok(ctx.shown.has("menu.html"));
});

test("fourth review: npm commands after leading options are still recognized", () => {
  assert.equal(gateFor({ type: "run", command: "npm --prefix . install x", ...parseCommand("npm --prefix . install x") }).kind, "install");
  assert.equal(gateFor({ type: "run", command: "npm -g i x", ...parseCommand("npm -g i x") }).kind, "install");
  assert.equal(gateFor({ type: "run", command: "npm --otp 1 publish", ...parseCommand("npm --otp 1 publish") }).kind, "push");
  assert.equal(gateFor({ type: "run", command: "npm test", ...parseCommand("npm test") }).kind, "run");
});

test("final phase: the Lead picks doer, checker and handoffs; your tasks wait for you; life templates exist", async () => {
  const { markYoursDone } = await import("../src/lib/workspace/loop.js");
  const { howItWorks, taskFlow } = await import("../src/lib/workspace/plan.js");
  const { LIFE_TEMPLATES } = await import("../src/lib/workspace/templates.js");
  const plan = JSON.stringify({ tasks: [
    { title: "Compare hotels", seat: "researcher", checker: "reviewer", checks: ["3 hotels compared"] },
    { title: "Book the hotel", seat: "you", checker: "none", uses: [1], due: "2026-12-01", checks: ["Booked"] },
    { title: "Write the packing list", seat: "builder", checker: "builder", uses: [1, 2, 9], checks: ["List exists"] },
  ] });
  const parsed = parseIntake(plan, ["builder", "researcher", "reviewer"]);
  assert.deepEqual(parsed.tasks.map((t) => [t.seat, t.checker]), [["researcher", "reviewer"], ["you", "none"], ["builder", "reviewer"]], "nobody checks their own work");
  assert.deepEqual(parsed.tasks[2].uses, [1, 2], "only earlier tasks");
  assert.equal(parsed.tasks[1].due, "2026-12-01");
  assert.equal(taskFlow(parsed.tasks[1]), "You do it, builds on 1, due 2026-12-01");
  assert.match(howItWorks(parsed.tasks), /1 task is yours/);
  // A run stops at your task and carries on when you tick it done.
  const project = await newSite();
  const ais = fakeAis();
  const deps = depsFor(project, ais);
  project.run = { status: "ready", plan: { summary: "", tasks: [{ n: 1, title: "Book it", seat: "you", checker: "none", checks: ["Booked"], state: "todo", round: 0 }], notesUsed: [] }, taskIndex: 0, spent: 0, limit: 1, cap: 3, results: [] };
  await runPlan(project, deps);
  assert.equal(project.run.status, "waiting");
  assert.equal(project.run.plan.tasks[0].state, "yours");
  assert.equal(statusOf(project), "Your turn");
  await markYoursDone(project, deps, 1, "Booked the Holiday Inn");
  assert.equal(project.run.status, "done");
  assert.ok(LIFE_TEMPLATES.length >= 6 && LIFE_TEMPLATES.every((t) => t.checks.length >= 3));
  assert.ok(TEMPLATES.some((t) => t.id === "trip"));
});

test("final phase: Run to the end adds a fix round when a project check fails", async () => {
  const project = await newSite();
  project.runToEnd = true;
  project.checks = ["The page has a contact form"];
  let reviews = 0;
  const base = fakeAis();
  const ask = async (q) => {
    if (q.seat.role === "lead" && q.kind === "review") return { text: JSON.stringify({ checks: [{ pass: reviews++ > 0 }] }), costUsd: 0 };
    return base.ask(q);
  };
  const deps = { ...depsFor(project, base), ask };
  await intake(project, deps);
  const before = project.run.plan.tasks.length;
  await runPlan(project, deps);
  assert.equal(project.run.fixRounds, 1);
  assert.ok(project.run.plan.tasks.length > before, "fix tasks were added");
  assert.equal(project.run.status, "done");
});

test("deleting a project takes it off the list", async () => {
  const a = await createProject({ name: "Trip test", kind: "trip", seats: SEATS });
  await createProject({ name: "Keep me", kind: "blank", seats: SEATS });
  await deleteProject(a.folder);
  const names = (await listProjects()).map((p) => p.name);
  assert.deepEqual(names, ["Keep me"]);
  await assert.rejects(() => loadProject(a.folder));
  await assert.rejects(() => deleteProject(a.folder)); // already gone
});

// ---------- 2026-11-29: the person's tasks, teamwork ----------
import { intakePrompt, teamLinks, canTalk, takeHandoff, takeAsk, reviewerCantSee } from "../src/lib/workspace/plan.js";
test("the Lead is told to give the person tasks only when truly needed, and none with the switch on", () => {
  const seats = [{ role: "builder", name: "Builder" }];
  const normal = intakePrompt({ goal: "a home budget", projectName: "Budget", kind: "blank", seats });
  assert.match(normal, /Zero tasks for the person is normal/);
  assert.match(normal, /- you: You/);
  assert.doesNotMatch(normal, /give live prices, bookings and confirmations to the person/);
  const none = intakePrompt({ goal: "a home budget", projectName: "Budget", kind: "blank", seats, noYou: true, links: ["Builder <-> Researcher"] });
  assert.doesNotMatch(none, /- you: You/);
  assert.match(none, /give every task to an AI seat/);
  assert.match(none, /Builder <-> Researcher/);
  const parsed = parseIntake(JSON.stringify({ tasks: [{ title: "check real homes", seat: "you", checks: ["x"] }] }), ["builder"], [], { noYou: true });
  assert.equal(parsed.tasks[0].seat, "builder", "with the switch on, a task for the person goes to an AI seat");
});

test("teamwork lines: the person's lines first, then checks and hand-offs, each pair once", () => {
  const tasks = [{ n: 1, seat: "researcher", checker: "reviewer", uses: [] }, { n: 2, seat: "builder", checker: "reviewer", uses: [1] }];
  const lines = teamLinks(tasks, [{ a: "builder", b: "researcher" }]);
  assert.deepEqual(lines.map((l) => `${l.a}-${l.b}:${l.kind}`), ["builder-researcher:talks", "researcher-reviewer:checks", "builder-reviewer:checks"]);
  assert.equal(canTalk(tasks, [], "builder", "researcher"), true, "builds on its work");
  assert.equal(canTalk([{ n: 1, seat: "builder", checker: "none" }], [], "builder", "researcher"), false);
});

test("hand-off notes and questions are taken out of answers", () => {
  const h = takeHandoff("Done.\n<handoff>Assumed prices in USD.\nCheck the totals.</handoff>");
  assert.equal(h.text, "Done.");
  assert.equal(h.handoff, "Assumed prices in USD. Check the totals.");
  assert.deepEqual(takeHandoff("no note"), { text: "no note", handoff: "" });
  assert.deepEqual(takeAsk('<rt-ask to="Researcher">What do starter homes cost?</rt-ask>'), { to: "Researcher", question: "What do starter homes cost?" });
  assert.equal(takeAsk("nothing to ask"), null);
});

test("a Reviewer that can't see the work is told apart from one that judges it", () => {
  assert.equal(reviewerCantSee("Provide the existing README.md for review"), true);
  assert.equal(reviewerCantSee("I can't see the file contents"), true);
  assert.equal(reviewerCantSee("The heading is missing and the prices don't add up"), false);
  assert.equal(reviewerCantSee("Add alt text to the logo image"), false);
  assert.equal(reviewerCantSee("I could not find alt text on the logo image"), false);
  assert.equal(reviewerCantSee("I didn't see a total row in the budget"), false);
  assert.equal(reviewerCantSee("I can't see the file contents"), true);
  assert.equal(takeHandoff('answer <rt-ask to="X">q</rt-ask>').text, "answer", "a stray question tag never reaches a note");
  for (const ok of ["Utilities are not included in the monthly total", "The total is not shown in the table", "Please share a source for it", "Send it to the person as a PDF instead"]) assert.equal(reviewerCantSee(ok), false, ok);
});

test("Ask before each file change: saves wait for a click only when the switch is on", () => {
  assert.equal(gateFor({ type: "write", path: "a.txt" }), null);
  assert.equal(gateFor({ type: "write", path: "a.txt" }, "Builder", { askWrites: true }).kind, "write");
});

test("part-of-file edits are read from an answer", async () => {
  const { takeActions } = await import("../src/lib/workspace/actions.js");
  const r = takeActions('Fixed.\n<rt-edit path="index.html"><find><h1>Old</h1></find><replace><h1>New</h1></replace></rt-edit>');
  assert.deepEqual(r.actions, [{ type: "edit", path: "index.html", edits: [{ find: "<h1>Old</h1>", replace: "<h1>New</h1>" }] }]);
  assert.equal(r.text, "Fixed.");
});

test("the Lead's seat prefers the cheapest strong (80+) AI over the cheapest of all", () => {
  const models = [
    { id: "api:openai/gpt-6.2-astra", provider: "openai", kind: "cloud", label: "Astra" },
    { id: "deepseek-v4-pro", provider: "deepseek", kind: "cloud", label: "V4 Pro" },
    { id: "deepseek-chat", provider: "deepseek", kind: "cloud", label: "Flash" },
  ];
  const by = Object.fromEntries(suggestSeating(models).seats.map((s) => [s.role, s.modelId]));
  assert.equal(by.lead, "deepseek-v4-pro", "strong enough to plan, much cheaper than the priciest");
});

test("a Builder can change part of a file (find/replace), and the file really changes", async () => {
  const project = await newSite();
  const ais = fakeAis({ builder: (prompt) => (/Add styles/.test(prompt)
    ? 'Renamed the heading.\n<rt-edit path="index.html"><find><h1>Rosie\'s Bakery</h1></find><replace><h1>Rosie\'s Bakery and Cafe</h1></replace></rt-edit>\n<rt-file path="styles.css">\nbody { font-family: system-ui; }\n</rt-file>'
    : 'Wrote the page.\n<rt-file path="index.html">\n<!doctype html>\n<h1>Rosie\'s Bakery</h1>\n<section id="menu">Menu</section>\n</rt-file>') });
  const deps = depsFor(project, ais);
  await intake(project, deps);
  await runPlan(project, deps);
  const html = await deps.files.read("index.html");
  assert.match(html, /Rosie's Bakery and Cafe/, "the edit landed");
  assert.match(html, /<section id="menu">/, "the rest of the file is untouched");
  assert.ok(project.messages.some((m) => /Changed part of index\.html/.test(m.text ?? "")));
});

test("the Lead steps in on a stuck task (rewrites the checks) instead of stopping for the person", async () => {
  const project = await newSite();
  const base = fakeAis({ reviewPasses: [false, false, false, true] });
  let rescues = 0;
  const ais = {
    calls: base.calls,
    ask: async (a) => {
      if (a.seat.role === "lead" && /is stuck/.test(a.prompt)) {
        rescues++;
        base.calls.push({ role: "lead", kind: a.kind, prompt: a.prompt });
        return { text: JSON.stringify({ action: "rewrite", checks: ["index.html exists"], note: "Keep it simple." }), costUsd: 0 };
      }
      return base.ask(a);
    },
  };
  const deps = depsFor(project, ais);
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(rescues, 1, "the Lead stepped in once");
  assert.deepEqual(project.run.plan.tasks[0].checks, ["index.html exists"]);
  assert.equal(project.run.plan.tasks[0].state, "passed");
  assert.ok(project.messages.some((m) => m.from === "lead" && /I stepped in on task 1/.test(m.text ?? "")));
  assert.notEqual(project.run.status, "stuck");
});

test("a hand-off note (team log) doesn't count as work: a seat that only asks still stops for the person", async () => {
  const project = await newSite();
  const ais = fakeAis({ reviewPasses: false, builder: () => "Please share the note first.\n<handoff>I need the menu note.</handoff>" });
  const deps = depsFor(project, ais);
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.pausedFor, "needs-you", "stopped after one round, not three");
});

test("Continue after an unknown-price pause while planning really plans", async () => {
  const project = await newSite();
  project.seats.find((s) => s.role === "lead").modelId = "mystery-model-x";
  const ais = fakeAis();
  const deps = depsFor(project, ais);
  await intake(project, deps);
  assert.equal(project.run.pausedFor, "price");
  await runPlan(project, deps);
  assert.equal(project.run.status, "ready", "planned after the OK");
});

test("a tiny local model never gets the Researcher seat, even as the fallback", () => {
  const models = [
    { id: "claude-sonnet-5-5", provider: "claude", kind: "cloud", label: "Sonnet" },
    { id: "ollama:qwen2.5:1.5b", name: "qwen2.5:1.5b", provider: "ollama", kind: "local", label: "Qwen 1.5B", sizeGb: 1 },
  ];
  const by = Object.fromEntries(suggestSeating(models).seats.map((s) => [s.role, s.modelId]));
  assert.notEqual(by.researcher, "ollama:qwen2.5:1.5b");
});

// ---------- 2026-11-30 Phase 1: sturdier parsers, CRLF-safe edits, per-AI unknown price ----------
import { applySingleEdit } from "../src/lib/workspace/actions.js";
import { unknownPriceOk, approveUnknownPrice, changedPaths } from "../src/lib/workspace/loop.js";

test("takeHandoff reads a cut-off <handoff>, a Markdown heading, and falls back to the files changed", () => {
  const cut = takeHandoff("Built it.\n<handoff>Assumed USD and a 3-column grid");
  assert.equal(cut.text, "Built it.");
  assert.equal(cut.handoff, "Assumed USD and a 3-column grid");
  const md = takeHandoff("Built the page.\n\n## Handoff\nCheck the mobile layout next.");
  assert.equal(md.text, "Built the page.");
  assert.equal(md.handoff, "Check the mobile layout next.");
  const bold = takeHandoff("Done.\n**Note for the team:** prices are estimates from 2026.");
  assert.equal(bold.handoff, "prices are estimates from 2026.");
  assert.equal(takeHandoff("Made the menu page with three sections.").handoff, "", "no fallback unless asked for");
  const fb = takeHandoff("Made the menu page with three sections.", { fallbackFiles: ["menu.html", "styles.css"] });
  assert.equal(fb.handoff, "Files touched: menu.html, styles.css. Made the menu page with three sections.");
});

test("takeAsk accepts single quotes and spaces around =", () => {
  assert.deepEqual(takeAsk("<rt-ask to='Researcher'>Which year?</rt-ask>"), { to: "Researcher", question: "Which year?" });
  assert.deepEqual(takeAsk('<rt-ask to = "Lead">Scope?</rt-ask>'), { to: "Lead", question: "Scope?" });
});

test("applySingleEdit matches when only the line endings differ, and keeps the file's own endings", () => {
  const file = "<ul>\r\n  <li>One</li>\r\n</ul>\r\n";
  const r = applySingleEdit(file, "<li>One</li>\n</ul>", "<li>One</li>\n  <li>Two</li>\n</ul>");
  assert.equal(r.ok, true);
  assert.equal(r.text, "<ul>\r\n  <li>One</li>\r\n  <li>Two</li>\r\n</ul>\r\n");
  assert.deepEqual(applySingleEdit("a b a", "a", "x"), { ok: false, reason: "found more than once" });
  assert.deepEqual(applySingleEdit("abc", "zzz", "x"), { ok: false, reason: "not found" });
  assert.equal(applySingleEdit("a\nb\n", "b", "c").text, "a\nc\n", "an LF file stays LF");
});

test("saying go on for one unknown-price AI doesn't approve another", () => {
  const run = {};
  assert.equal(unknownPriceOk(run, "mystery-a"), false);
  approveUnknownPrice(run, "mystery-a");
  approveUnknownPrice(run, "mystery-a");
  assert.deepEqual(run.unknownOkModels, ["mystery-a"]);
  assert.equal(unknownPriceOk(run, "mystery-a"), true);
  assert.equal(unknownPriceOk(run, "mystery-b"), false);
  assert.equal(unknownPriceOk({ unknownOk: true }, "anything"), true, "runs saved before keep working");
});

test("changedPaths lists files added, removed or resized between snapshots", () => {
  const before = new Set(["a.html:10", "b.css:5", "notes/x:y.md:3"]);
  const after = new Set(["a.html:12", "notes/x:y.md:3", "c.js:1"]);
  assert.deepEqual(changedPaths(before, after).sort(), ["a.html", "b.css", "c.js"]);
});

test("takeHandoff leaves real text alone: a 'Handoff procedure' heading, a bold Handoff sentence, a mid-answer <handoff> mention", () => {
  const guide = "# Shift guide\n\nIntro text.\n\n## Handoff procedure\n\n1. Nurse reads chart.\n2. Sign the form.";
  assert.deepEqual(takeHandoff(guide), { text: guide, handoff: "" });
  const teams = "Notes.\n### Handoffs between teams\nTeam A passes to team B at noon.";
  assert.equal(takeHandoff(teams).text, teams);
  const bold = "Plan.\n**Handoff** happens at noon, when the night shift arrives.";
  assert.equal(takeHandoff(bold).text, bold);
  const mention = "I used the <handoff> tag idea from the docs. Then here is the real answer with more detail.";
  assert.equal(takeHandoff(mention).text, mention, "a <handoff> mid-line isn't a cut-off note");
});

test("takeAsk keeps a double-quoted name with an apostrophe", () => {
  assert.equal(takeAsk(`<rt-ask to="O'Brien">Ready?</rt-ask>`)?.to, "O'Brien");
});

test("applySingleEdit gives the new text the file's CRLF endings even on an exact match, and leaves the rest of a mixed file alone", () => {
  assert.equal(applySingleEdit("x\r\ny", "x\r\n", "Z\nW\n").text, "Z\r\nW\r\ny");
  assert.equal(applySingleEdit("a\nb\r\nc\n", "b", "B").text, "a\nB\r\nc\n", "only the matched part changes");
  assert.equal(applySingleEdit("a.b*c", "b*", "X").text, "a.Xc", "regex characters in find are plain text");
});

// ---------- Phase 3: build-anything templates, OpenSCAD, ready-made tool servers ----------
import { openscadArgsProblem } from "../src/lib/workspace/actions.js";
import { MCP_PRESETS } from "../src/lib/mcp/servers.js";

test("new kinds start with real starter files and objective done checks", () => {
  for (const [id, file] of [["print3d", "model.scad"], ["sheet", "data.csv"], ["pictures", "brief.md"], ["desktop", "app.py"]]) {
    const t = TEMPLATES.find((x) => x.id === id);
    assert.ok(t && t.checks.length >= 4, id);
    const files = starterFiles('Odd "name"\nhere', id);
    assert.ok(files.some((f) => f.path === file), `${id} has ${file}`);
  }
  const scad = starterFiles("Bracket", "print3d").find((f) => f.path === "model.scad").text;
  assert.match(scad, /width = 40;/);
  const app = starterFiles('My "App\\"', "desktop").find((f) => f.path === "app.py").text;
  assert.match(app, /window\.title\("My App"\)/, "quotes and backslashes in the name are taken out of the Python string");
});

test("openscad may run (after Approve) only as -o out.stl model.scad, with files inside the project", () => {
  assert.deepEqual(parseCommand("openscad -o model.stl model.scad"), { program: "openscad", args: ["-o", "model.stl", "model.scad"] });
  assert.equal(openscadArgsProblem(["-o", "model.stl", "model.scad"]), "");
  assert.equal(openscadArgsProblem(["-o", "out/m.stl", "--export-format", "binstl", "-D", "width=40.5", "-D", "solid=true", "parts/m.scad"]), "");
  const bad = [
    ["-o", "C:\\x.stl", "m.scad"], ["-o", "/tmp/x.stl", "m.scad"], ["-o", "..\\x.stl", "m.scad"], ["-o", "\\\\server\\share\\x.stl", "m.scad"], ["-o", "C:deps.stl", "m.scad"],
    ["-oC:\\Windows\\x.stl", "m.scad"], ["--o=C:/x.stl", "m.scad"], // attached and long forms
    ["-o", "m.stl", "-D", 'f="../secret.stl"', "m.scad"], // a string value
    ["-o", "m.stl", "-m", "calc", "m.scad"], // starts another program
    ["-o", "m.stl", "-p", "x", "m.scad"], ["m.scad"], ["-o", "m.stl"], // other options; no output; no model
  ];
  for (const b of bad) assert.match(openscadArgsProblem(b), /Not allowed/, b.join(" "));
  const { actions, problems } = takeActions("<rt-run>openscad -o C:\\Windows\\x.stl model.scad</rt-run>");
  assert.equal(actions.length, 0);
  assert.match(problems[0], /Not allowed/);
});

test("ready-made tool servers are local programs with what they need written out", () => {
  assert.equal(MCP_PRESETS.length, 6); // + OctoPrint and Moonraker (3D Print Studio, 2026-11-30)
  for (const p of MCP_PRESETS) assert.ok(p.name && p.command && p.needs && p.what, p.id);
});
