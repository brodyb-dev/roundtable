// KNOWN_ISSUES #4: a seat that changes nothing and only asks for something (or says
// nothing) stops the task after one round, instead of paying for more rounds.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fakeAis } from "./fakes/fakeAis.js";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject, statusOf } from "../src/lib/workspace/projects.js";
import { nextStep } from "../src/lib/today.js";
import { intake, runPlan, asksForSomething, filesChanged, needsPersonMessage } from "../src/lib/workspace/loop.js";

const SEATS = [
  { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
  { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
  { role: "researcher", name: "Researcher", modelId: "ollama:qwen3:8b" },
];

beforeEach(() => setProjectIO(memoryIO()));

/** deps for the loop; `researcher` (optional) is what the Researcher seat answers. */
function depsFor(project, ais, { researcher = null } = {}) {
  return {
    ask: async (a) => (a.seat.role === "researcher" && researcher !== null ? (ais.calls.push({ role: "researcher" }), { text: researcher, costUsd: 0 }) : ais.ask(a)),
    canEdit: () => true,
    files: filesFor(project.folder),
    approve: async () => true,
    notes: async () => ({ notes: [] }),
    save: (p) => saveProject(p),
  };
}

async function planned(ais, deps = null) {
  const project = await createProject({ name: "Token test", kind: "website", goal: "Create hello.txt", seats: structuredClone(SEATS) });
  await intake(project, deps ?? depsFor(project, ais));
  return project;
}

const count = (ais, role) => ais.calls.filter((c) => c.role === role).length;

test("a Builder that only asks to see a note stops after one round and says what to do", async () => {
  const ais = fakeAis({ reviewPasses: false, builder: () => "Please share the note so I can write the page." });
  const project = await planned(ais);
  await runPlan(project, depsFor(project, ais));
  assert.equal(project.run.status, "paused");
  assert.equal(project.run.pausedFor, "needs-you");
  assert.equal(project.run.plan.tasks[0].state, "needs-you");
  assert.equal(count(ais, "builder"), 1, "no second paid round");
  assert.equal(count(ais, "reviewer"), 1);
  const last = project.messages.at(-1);
  assert.equal(last.kind, "stuck");
  assert.match(last.text, /waiting on you/);
  assert.match(last.text, /Please share the note/, "it says what the seat asked for");
  assert.match(last.text, /What to do next/);
  // The project list (and the rail's attention dot, which counts "Needs you") and Home say so.
  assert.equal(statusOf(project), "Needs you");
  assert.match(nextStep(project), /needs you on task 1/);
  assert.equal(statusOf({ run: { status: "paused", pausedFor: "limit" } }), "Paused", "other pauses stay Paused");
  // The person adds what was missing and presses Continue: a fresh set of rounds, and it passes.
  const again = fakeAis();
  await runPlan(project, depsFor(project, again));
  assert.equal(project.run.status, "done");
  assert.equal(project.run.plan.tasks[0].round, 1, "the rounds started again from zero");
});

test("a Builder that answers nothing at all stops after one round", async () => {
  const ais = fakeAis({ reviewPasses: false, builder: () => "" });
  const project = await planned(ais);
  await runPlan(project, depsFor(project, ais));
  assert.equal(project.run.pausedFor, "needs-you");
  assert.equal(count(ais, "builder"), 1);
  assert.match(project.messages.at(-1).text, /no usable answer/);
});

test("a Builder that changes nothing but doesn't ask keeps its normal rounds", async () => {
  const ais = fakeAis({ reviewPasses: false, builder: () => "I looked at the page and it already has a heading." });
  const project = await planned(ais);
  await runPlan(project, depsFor(project, ais));
  assert.equal(project.run.status, "stuck");
  assert.equal(count(ais, "builder"), 3);
});

test("a Builder that asks but also changes a file keeps its normal rounds", async () => {
  const ais = fakeAis({ reviewPasses: false, builder: (prompt) => `Could you share the logo?\n<rt-file path="index.html">\n<h1>v${prompt.length}</h1>\n</rt-file>` });
  const project = await planned(ais);
  await runPlan(project, depsFor(project, ais));
  assert.equal(project.run.status, "stuck");
  assert.equal(count(ais, "builder"), 3);
});

test("when the Reviewer passes the work, asking doesn't matter", async () => {
  const ais = fakeAis({ reviewPasses: true, builder: () => "Can you share the note? The page is already right." });
  const project = await planned(ais);
  await runPlan(project, depsFor(project, ais));
  assert.equal(project.run.status, "done");
});

test("a Researcher that can't do the task stops, even though its answer was saved as a note", async () => {
  const ais = fakeAis({ reviewPasses: false });
  const project = await createProject({ name: "Trip", kind: "website", goal: "Find flights", seats: structuredClone(SEATS) });
  const deps = depsFor(project, ais, { researcher: "I can't browse the web. Please share the prices you found." });
  await intake(project, deps);
  project.run.plan.tasks[0].seat = "researcher";
  await runPlan(project, deps);
  assert.equal(project.run.pausedFor, "needs-you");
  assert.equal(count(ais, "researcher"), 1);
});

test("a Researcher with a long, useful answer keeps its normal rounds", async () => {
  const ais = fakeAis({ reviewPasses: false });
  const project = await createProject({ name: "Trip", kind: "website", goal: "Find flights", seats: structuredClone(SEATS) });
  const long = `${"Flights from St. Louis to Denver run about $150 to $300. ".repeat(30)}Could you share your dates?`;
  const deps = depsFor(project, ais, { researcher: long });
  await intake(project, deps);
  project.run.plan.tasks[0].seat = "researcher";
  await runPlan(project, deps);
  assert.equal(project.run.status, "stuck");
  assert.equal(count(ais, "researcher"), 3);
});

test("asksForSomething: requests and can'ts, not ordinary answers", () => {
  assert.equal(asksForSomething("Please share the note."), true);
  assert.equal(asksForSomething("Could you please upload the file?"), true);
  assert.equal(asksForSomething("I can't edit files."), true);
  assert.equal(asksForSomething("I need to see styles.css first."), true);
  assert.equal(asksForSomething("I'd do it, but without seeing the file I can only guess."), true);
  assert.equal(asksForSomething("Wrote index.html with a heading and a menu."), false);
  assert.equal(asksForSomething(""), false);
  assert.equal(asksForSomething(null), false);
  assert.equal(asksForSomething(`${"Useful work. ".repeat(200)}Please share more.`), false, "a long answer is real work");
});

test("asksForSomething: curly apostrophes and I'm-unable count; hedges inside real answers don't", () => {
  assert.equal(asksForSomething("I can’t see the file."), true);
  assert.equal(asksForSomething("I'm unable to see the file."), true);
  assert.equal(asksForSomething("I'm not able to edit files."), true);
  assert.equal(asksForSomething("Prices: Denver $150-300 (from my training data; I can't check live prices). Southwest is cheapest on Tuesdays."), false);
  assert.equal(asksForSomething("I cannot verify today's prices, but here is a summary table of typical fares: ..."), false);
  assert.equal(asksForSomething("Done. I need the reviewer to look at index.html again."), false);
});

test("filesChanged: new, removed and resized files count; the ignored note doesn't", () => {
  const a = new Set(["index.html:10"]);
  assert.equal(filesChanged(a, new Set(["index.html:10"])), false);
  assert.equal(filesChanged(a, new Set(["index.html:12"])), true);
  assert.equal(filesChanged(a, new Set(["index.html:10", "b.css:3"])), true);
  assert.equal(filesChanged(a, new Set()), true);
  assert.equal(filesChanged(a, new Set(["index.html:10", "notes/task-1-x.md:50"]), "notes/task-1-x.md"), false);
});

test("needsPersonMessage names the task and the seat and gives a next step", () => {
  const text = needsPersonMessage({ n: 2, title: "Add styles" }, "Builder", "");
  assert.match(text, /Task 2 \("Add styles"\)/);
  assert.match(text, /the Builder changed nothing/);
  assert.match(text, /press Continue/);
});
