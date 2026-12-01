// End-to-end example project runs + Guardrails Ribbon / Restrictions / Inline Failure Coach verification.
// Verifies projects run start-to-finish without tab jumping, locked files are hard-blocked,
// Do-Not-Cross rules reach every seat, and failure coaching stays inline in Output. Fake AIs only ($0).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  RULES_FILE,
  normalizeRestrictions,
  isLockedFile,
  restrictionCounts,
  restrictionsPrompt,
  rulesMarkdown,
} from "../src/lib/workspace/restrictions.js";
import { canExplain, failedTask, coachMessage, coachFollowUpPrompt, suggestedPrompt } from "../src/lib/workspace/failureCoach.js";
import { branchRecord } from "../src/lib/workspace/branch.js";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, messageSeat } from "../src/lib/workspace/loop.js";

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

beforeEach(() => setProjectIO(memoryIO()));

function asciiBoxStl(w, d, h) {
  const p = [
    [0, 0, 0], [w, 0, 0], [w, d, 0], [0, d, 0],
    [0, 0, h], [w, 0, h], [w, d, h], [0, d, h],
  ];
  const faces = [
    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7],
    [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5],
    [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7],
  ];
  const lines = ["solid box"];
  for (const f of faces) {
    lines.push("  facet normal 0 0 0", "    outer loop");
    for (const i of f) lines.push(`      vertex ${p[i].join(" ")}`);
    lines.push("    endloop", "  endfacet");
  }
  lines.push("endsolid box");
  return lines.join("\n");
}

const SEATS = [
  { role: "lead", name: "Lead", modelId: "deepseek-chat" },
  { role: "builder", name: "Builder", modelId: "deepseek-chat" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
  { role: "researcher", name: "Researcher", modelId: "deepseek-chat" },
];

test("restrictions pure helpers: normalize, lock matching, prompt block, and RULES.md output", () => {
  const project = {
    name: "Drone Mount",
    printBed: { id: "custom", w: 150, d: 150, h: 100 },
    restrictions: {
      rules: [
        { text: "Keep wall thickness at least 2 mm", on: true },
        { text: "Old disabled rule", on: false },
        "No supports required",
      ],
      lockedFiles: ["./specs.md", "SPECS.MD", ".roundtable/project.json", "docs\\ref.txt"],
    },
  };
  const norm = normalizeRestrictions(project);
  assert.equal(norm.rules.length, 3);
  assert.deepEqual(norm.lockedFiles, ["specs.md", "docs/ref.txt"]);
  assert.equal(isLockedFile("SPECS.md", norm.lockedFiles), true);
  assert.equal(isLockedFile("docs/ref.txt", norm.lockedFiles), true);
  assert.equal(isLockedFile("model.scad", norm.lockedFiles), false);
  assert.deepEqual(restrictionCounts(project), { activeRules: 2, totalRules: 3, lockedFiles: 2 });

  const prompt = restrictionsPrompt(project);
  assert.match(prompt, /PROJECT RESTRICTIONS \(DO NOT CROSS\)/);
  assert.match(prompt, /Keep wall thickness at least 2 mm/);
  assert.match(prompt, /No supports required/);
  assert.doesNotMatch(prompt, /Old disabled rule/);
  assert.match(prompt, /Read-only locked files.*specs\.md, docs\/ref\.txt/);

  const md = rulesMarkdown(project);
  assert.match(md, /150 x 150 x 100 mm/);
  assert.match(md, /- \[x\] Keep wall thickness at least 2 mm/);
  assert.match(md, /- \[ \] Old disabled rule/);
  assert.match(md, /- specs\.md/);

  // Empty project adds zero prompt tokens.
  assert.equal(restrictionsPrompt({ name: "Empty" }), "");
});

test("example project 1 (3D print): Lead questions -> inline answer -> locked file blocked -> fitGate blocks oversized STL -> passes", async () => {
  const project = await createProject({ name: "Mount", kind: "print3d", goal: "Build a camera mount", seats: structuredClone(SEATS) });
  project.printBed = { id: "custom", w: 150, d: 150, h: 100 };
  project.restrictions = {
    rules: [{ text: "Keep total wall thickness >= 2 mm", on: true }],
    lockedFiles: ["specs.md"],
  };
  await filesFor(project.folder).write("specs.md", "ORIGINAL-SPECS-DO-NOT-TOUCH");

  const prompts = { lead: [], builder: [], reviewer: [] };
  let leadCalls = 0;
  let buildRound = 0;
  const ask = async ({ seat, kind, prompt }) => {
    if (seat.role === "lead" && kind === "plan") {
      prompts.lead.push(prompt);
      if (leadCalls++ === 0) return { text: JSON.stringify({ questions: ["What screw size (M3 or M4)?"] }), costUsd: 0 };
      return { text: JSON.stringify({ summary: "Design mount", tasks: [{ title: "Build model.stl", seat: "builder", checker: "reviewer", checks: ["Fits 150x150x100", "Respects specs.md"] }] }), costUsd: 0 };
    }
    if (seat.role === "builder") {
      prompts.builder.push(prompt);
      if (buildRound++ === 0) {
        // Round 1: tries to overwrite locked specs.md AND writes an oversized 180 mm STL!
        await filesFor(project.folder).write("model.stl", asciiBoxStl(180, 60, 40));
        return {
          text: '<rt-file path="specs.md">\nHACKED\n</rt-file>\n<rt-file path="model.scad">\ncube([180, 60, 40]);\n</rt-file>',
          costUsd: 0,
        };
      }
      // Round 2: respects lock and obeys custom 150 mm boundary.
      await filesFor(project.folder).write("model.stl", asciiBoxStl(120, 60, 40));
      return { text: '<rt-file path="model.scad">\ncube([120, 60, 40]);\n</rt-file>', costUsd: 0 };
    }
    if (seat.role === "reviewer") {
      prompts.reviewer.push(prompt);
      return { text: JSON.stringify({ checks: [{ pass: true, why: "Fits" }, { pass: true, why: "Specs intact" }], summary: "Looks good." }), costUsd: 0 };
    }
    return { text: "All done.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };

  // Step 1: Lead asks a question.
  await intake(project, deps);
  assert.equal(project.run.status, "questions");

  // Step 2: User answers inline (no tab switch needed) -> plan created with both boundaries.
  await intake(project, deps, { answers: "Use M3 screws." });
  assert.equal(project.run.status, "ready");
  assert.match(prompts.lead[1], /HARD BUILD VOLUME BOUNDARY \(DO NOT CROSS\)/);
  assert.match(prompts.lead[1], /PROJECT RESTRICTIONS \(DO NOT CROSS\)/);
  assert.match(prompts.lead[1], /Keep total wall thickness >= 2 mm/);

  // Step 3: Run plan.
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");

  // Locked file was NEVER overwritten!
  assert.equal(await filesFor(project.folder).read("specs.md"), "ORIGINAL-SPECS-DO-NOT-TOUCH");
  assert.ok(project.messages.some((m) => /specs\.md wasn't changed: it is locked read-only/.test(m.text ?? "")));

  // Builder received restrictions upfront, fitGate rejected Round 1 for $0, Reviewer received restrictions on Round 2.
  assert.equal(prompts.builder.length, 2);
  assert.match(prompts.builder[0], /PROJECT RESTRICTIONS \(DO NOT CROSS\)/);
  assert.equal(prompts.reviewer.length, 1);
  assert.match(prompts.reviewer[0], /PROJECT RESTRICTIONS \(DO NOT CROSS\)/);

  // Branching preserves restrictions without mutating original.
  const copy = branchRecord(project, "mount-try", { label: "Builder: task 1" });
  assert.deepEqual(copy.restrictions.lockedFiles, ["specs.md"]);
  copy.restrictions.lockedFiles.push("other.md");
  assert.deepEqual(project.restrictions.lockedFiles, ["specs.md"]);
});

test("example project 2 (Website): stuck task -> inline Failure Coach packet & follow-up -> recovery without leaving project", async () => {
  const project = await createProject({ name: "Bakery", kind: "website", goal: "Build a live price fetcher", seats: structuredClone(SEATS) });
  project.cap = 1;
  project.restrictions = {
    rules: [{ text: "Use plain vanilla JS only", on: true }],
    lockedFiles: ["brand.css"],
  };
  await filesFor(project.folder).write("brand.css", "body { color: #eee; }");

  const rescuePrompts = [];
  let fixed = false;
  const ask = async ({ seat, kind, prompt }) => {
    if (seat.role === "lead" && kind === "plan") {
      if (prompt.includes("is stuck:")) {
        rescuePrompts.push(prompt);
        return { text: JSON.stringify({ action: "person", note: "Needs offline sample prices" }), costUsd: 0 };
      }
      return { text: JSON.stringify({ summary: "Build page", tasks: [{ title: "Build index.html", seat: "builder", checker: "reviewer", checks: ["Shows menu prices"] }] }), costUsd: 0 };
    }
    if (seat.role === "builder") {
      await filesFor(project.folder).write("index.html", fixed ? "<h1>Menu $5</h1>" : "<h1>TODO</h1>");
      return { text: fixed ? '<rt-file path="index.html">\n<h1>Menu $5</h1>\n</rt-file>' : '<rt-file path="index.html">\n<h1>TODO</h1>\n</rt-file>', costUsd: 0 };
    }
    if (seat.role === "reviewer") {
      return { text: JSON.stringify({ checks: [{ pass: fixed, why: fixed ? "Shows sample prices" : "Missing prices" }], summary: fixed ? "Pass" : "Fail" }), costUsd: 0 };
    }
    return { text: "Done.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };

  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "stuck");
  assert.match(rescuePrompts[0], /PROJECT RESTRICTIONS \(DO NOT CROSS\)/, "leadRescue also sees project restrictions");

  // Inline Failure Coach runs inside the project without jumping to Chats.
  assert.equal(canExplain(project.run), true);
  const task = failedTask(project.run);
  const initial = coachMessage(project, task);
  assert.match(initial, /Missing prices/);
  const coachReply = "## Why it failed\nNo web access.\n## Tips for next time\nUse sample prices.\n## Suggested prompt\n> Build index.html with sample bakery prices\n";
  const followUp = coachFollowUpPrompt(project, task, [{ from: "coach", text: coachReply }], "Can we also keep brand.css untouched?");
  assert.match(followUp, /Failure discussion so far/);
  assert.match(followUp, /Can we also keep brand\.css untouched/);

  // Apply suggested prompt and re-run -> passes!
  project.goal = suggestedPrompt(coachReply);
  assert.equal(project.goal, "Build index.html with sample bakery prices");
  fixed = true;
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");
  assert.equal(await filesFor(project.folder).read("brand.css"), "body { color: #eee; }");
});

test("example project 3 (Autopilot multi-task): drops redundant review task, enforces locked data.csv, runs to end cleanly", async () => {
  const project = await createProject({ name: "Report", kind: "website", goal: "Build a dashboard from data.csv", seats: structuredClone(SEATS) });
  project.autopilot = true;
  project.runToEnd = true;
  project.noYouTasks = true;
  project.checks = ["index.html renders the summary"];
  project.restrictions = {
    rules: [{ text: "Use dark graphite palette", on: true }],
    lockedFiles: ["data.csv"],
  };
  await filesFor(project.folder).write("data.csv", "item,cost\nA,10\n");

  const calls = [];
  const ask = async ({ seat, kind, prompt }) => {
    calls.push(`${seat.role}:${kind}`);
    if (seat.role === "lead" && kind === "plan") {
      return {
        text: JSON.stringify({
          summary: "Analyze and build",
          tasks: [
            { title: "Summarize data.csv", seat: "researcher", checker: "reviewer", uses: [], checks: ["Summarizes rows"] },
            { title: "Build index.html", seat: "builder", checker: "reviewer", uses: [1], checks: ["Shows summary"] },
            { title: "Review and verify index.html", seat: "reviewer", checker: "reviewer", uses: [2], checks: ["Verified"] },
          ],
        }),
        costUsd: 0,
      };
    }
    if (seat.role === "researcher") return { text: "Item A costs $10.", costUsd: 0 };
    if (seat.role === "builder") {
      return { text: '<rt-delete path="data.csv"/>\n<rt-file path="index.html">\n<h1>A: $10</h1>\n</rt-file>', costUsd: 0 };
    }
    if (kind === "review") return { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok" }), costUsd: 0 };
    return { text: "Dashboard ready.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };

  await intake(project, deps);
  assert.equal(project.run.plan.tasks.length, 2, "redundant review-only task dropped");
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");
  assert.equal(await filesFor(project.folder).read("data.csv"), "item,cost\nA,10\n", "locked data.csv cannot be deleted by Builder");
  assert.deepEqual(calls, ["lead:plan", "researcher:research", "reviewer:review", "builder:build", "reviewer:review", "lead:review", "lead:summary"]);

  // Direct @Builder message also gets restrictions.
  let directPrompt = "";
  deps.ask = async ({ prompt }) => ((directPrompt = prompt), { text: "Noted.", costUsd: 0 });
  await messageSeat(project, deps, project.seats.find((s) => s.role === "builder"), "Add a footer");
  assert.match(directPrompt, /Use dark graphite palette/);
});

test("UI wiring: Simple switcher removed from Projects header, inline Failure Coach in Output, Guardrails Ribbon, and zero-tab Files & Preview pane", () => {
  const ws = src("src/ui/workspaceView.js");
  const coach = src("src/ui/failureCoachUi.js");

  // Inline Failure Coach stays in Output (never imports startProjectChat).
  assert.doesNotMatch(coach, /startProjectChat/, "Failure Coach no longer jumps to Chats page");
  assert.match(coach, /askCoachFollowUp/);
  assert.match(coach, /Apply suggested fix & plan again/);

  // Only Team | Output in project header (no modeSwitch in header, no 3-tab Plan|Files|Preview bar).
  const convFn = ws.slice(ws.indexOf("function conversation("), ws.indexOf("function currentView("));
  assert.doesNotMatch(convFn, /modeSwitch\(/, "Simple | Team switcher removed from project header");
  assert.match(convFn, /guardrailsRibbon\(p\)/);
  assert.match(convFn, /viewSwitch\(view, p\)/);
  const panelFn = ws.slice(ws.indexOf("function projectPanel("), ws.indexOf("/** A checkbox"));
  assert.doesNotMatch(panelFn, /ws-tabs/, "right panel has zero tabs — single Files & Preview pane");
  assert.match(panelFn, /filesAndPreviewPane\(p\)/);
  assert.match(ws, /ws-guardrails/);
  assert.match(ws, /ws-file-locked/);
  assert.match(ws, /RULES_FILE/);
});
