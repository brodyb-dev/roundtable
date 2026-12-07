// Bias checks (2026-12-07): the Reviewer treats a worker's words as claims, reasons before its verdict,
// the Lead can't weaken checks when rescuing, a two-Builder comparison is shown in random order without
// names, and a checker on the same AI as the doer gets a $0 heads-up.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, comparePrompt, sameAiReviewNotes } from "../src/lib/workspace/loop.js";
import { reviewPrompt, intakePrompt, parseReview } from "../src/lib/workspace/plan.js";

beforeEach(() => setProjectIO(memoryIO()));

const task = { n: 1, title: "Make a page", checks: ["page exists", "has a title"] };

test("Reviewer: the worker's words are claims, and the reason comes before pass/fail", () => {
  const p = reviewPrompt({ goal: "g", task, files: "", workerText: "All done, 250 mm wide." });
  assert.match(p, /claims to check against the files, not evidence/);
  assert.ok(p.indexOf('"why"') < p.indexOf('"pass"'), "why first");
  // The parser doesn't care about key order.
  const r = parseReview(JSON.stringify({ checks: [{ why: "ok", pass: true }, { why: "missing", pass: false }] }), task);
  assert.deepEqual(r.failing, ["has a title"]);
});

test("Lead: fewer checks, most important first", () => {
  assert.match(intakePrompt({ goal: "g", projectName: "p", kind: "website" }), /usually 2 or 3; more only for a big task; most important first/);
});

test("comparison: no seat names, why before winner", () => {
  const p = comparePrompt({ goal: "g", task, files: "", a: { name: "Builder", dir: "attempts/builder/" }, b: { name: "Builder 2", dir: "attempts/builder-2/" } });
  assert.doesNotMatch(p, /Attempt A: Builder/);
  assert.ok(p.indexOf('"why"') < p.indexOf('"winner"'));
});

const SEATS = [
  { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
  { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  { role: "builder", key: "builder-2", name: "Builder 2", modelId: "deepseek-chat" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
];

async function duel(random) {
  const project = await createProject({ name: "Duel", kind: "website", goal: "Make a page", seats: structuredClone(SEATS) });
  let comparePromptText = "";
  const ask = async ({ seat, kind, prompt }) => {
    const r = (text) => ({ text, costUsd: 0, inTok: 1, outTok: 1 });
    if (kind === "plan") return r(JSON.stringify({ summary: "s", tasks: [{ title: "Make a page", seat: "builder", checks: ["page exists"] }] }));
    if (kind === "review") return (comparePromptText = prompt), r(JSON.stringify({ why: "A is better", winner: "A", checks: [{ why: "ok", pass: true }], summary: "ok" }));
    if (seat.role === "builder") return r(`<rt-file path="index.html">\n<h1>${seat.name}</h1>\n</rt-file>Done.`);
    return r("All done.");
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), queueSuggestions: async () => [], save: (p) => saveProject(p), random: () => random };
  await intake(project, deps);
  project.run.plan.tasks[0].compareWith = "builder-2";
  await runPlan(project, deps);
  return { project, comparePromptText, files: deps.files };
}

test("comparison: which attempt is A is random, and the winner maps back to the right seat", async () => {
  const kept = await duel(0); // Builder shown as A
  assert.match(kept.comparePromptText, /Attempt A: files in attempts\/1\//);
  assert.doesNotMatch(kept.comparePromptText, /attempts\/builder/, "no seat names in folders");
  assert.ok(kept.comparePromptText.indexOf("--- attempts/1/") < kept.comparePromptText.indexOf("--- attempts/2/"), "A's files come first");
  assert.equal(kept.project.run.plan.tasks[0].seat, "builder");
  const flipped = await duel(0.9); // Builder 2 shown as A
  assert.match(flipped.comparePromptText, /Attempt A: files in attempts\/1\//);
  assert.match(await flipped.files.read("index.html"), /Builder 2/, "the winner's files were copied");
  assert.match(flipped.project.messages?.map?.((m) => m.text).join(" ") ?? "", /Attempt A was the Builder 2/);
  assert.equal(flipped.project.run.plan.tasks[0].seat, "builder-2", "A won, and A was Builder 2");
});

test("same AI doing and checking a task gets a $0 heads-up, including a comparison's second Builder", async () => {
  const project = { seats: structuredClone(SEATS), run: { plan: { tasks: [{ n: 1, seat: "builder-2", checker: "reviewer" }, { n: 2, seat: "builder", checker: "reviewer" }] } } };
  assert.deepEqual(sameAiReviewNotes(project).map((n) => n.key), ["reviewer|builder-2"]);
  assert.match(sameAiReviewNotes(project)[0].text, /the Reviewer and the Builder 2 use the same AI/);
  project.run.plan.tasks[0].checker = "none";
  assert.equal(sameAiReviewNotes(project).length, 0, "different AIs: no note");
  project.run.plan.tasks[1].compareWith = "builder-2";
  assert.equal(sameAiReviewNotes(project).length, 1, "the comparison's second Builder counts");
  // Said once per pair, even after Continue.
  const { project: p2 } = await duel(0);
  const count = (p) => (p.messages ?? []).filter((m) => /same AI/.test(m.text ?? "")).length;
  assert.equal(count(p2), 1);
});
