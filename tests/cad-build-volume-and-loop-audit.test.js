// Verified build volumes, custom build tables, pop-out CAD table framing, hard agent build-volume
// boundaries (Lead, Builder, Reviewer, @message), and step-by-step project-run token-waste audit guards.
// Fake AIs only ($0, no network).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BEDS,
  CUSTOM_BED_ID,
  CUSTOM_BED_LIMITS,
  customBed,
  resolveBed,
  bedVolumeLabel,
  cameraFrame,
  fitOnBed,
} from "../src/lib/print3d.js";
import {
  detectPrinter,
  findPrinter,
  fitCheck,
  fitFacts,
  buildBoundaryRule,
} from "../src/lib/workspace/fitGate.js";
import { parseIntake, intakePrompt } from "../src/lib/workspace/plan.js";
import { branchRecord } from "../src/lib/workspace/branch.js";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, messageSeat, TEAM_LOG } from "../src/lib/workspace/loop.js";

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

// ---------- 1. Verified build volumes & custom build tables ----------

test("build volumes: all verified standard printers have exact Bambu/Prusa/Creality/Elegoo/Voron numbers", () => {
  const byId = (id) => BEDS.find((b) => b.id === id);
  const expected = [
    ["bambu-p1s", 256, 256, 250, 1],
    ["bambu-p1p", 256, 256, 250, 1],
    ["bambu-x1c", 256, 256, 250, 1],
    ["bambu-x1e", 256, 256, 250, 1],
    ["bambu-a1", 256, 256, 256, 0],
    ["bambu-a1-mini", 180, 180, 180, 0],
    ["bambu-p2s", 256, 256, 256, 0],
    ["bambu-h2s", 340, 320, 340, 0],
    ["bambu-h2d", 350, 320, 320, 0],
    ["bambu-h2c", 330, 320, 320, 0],
    ["bambu-a2l", 330, 320, 325, 0],
    ["prusa-mk4", 250, 210, 220, 0],
    ["prusa-mk3s", 250, 210, 210, 0],
    ["prusa-mini", 180, 180, 180, 0],
    ["creality-ender3", 220, 220, 250, 0],
    ["creality-k1", 220, 220, 250, 0],
    ["creality-k1-max", 300, 300, 300, 0],
    ["elegoo-neptune4", 225, 225, 265, 0],
    ["voron-24-300", 300, 300, 275, 0],
    ["voron-24-350", 350, 350, 325, 0],
  ];
  for (const [id, w, d, h, blocked] of expected) {
    const b = byId(id);
    assert.ok(b, `missing bed ${id}`);
    assert.deepEqual([b.w, b.d, b.h, (b.blocked ?? []).length], [w, d, h, blocked], id);
    assert.match(bedVolumeLabel(b), new RegExp(`${w} x ${d} x ${h} mm`), `label includes full W x D x H for ${id}`);
  }
  // Detection works for newly added standard printers too.
  assert.equal(detectPrinter("Print on my Creality Ender-3 V3").bed.id, "creality-ender3");
  assert.equal(detectPrinter("For a K1 Max printer").bed.id, "creality-k1-max");
  assert.equal(detectPrinter("Prusa MK3S+").bed.id, "prusa-mk3s");
  assert.equal(detectPrinter("Prusa MINI+").bed.id, "prusa-mini");
  assert.equal(detectPrinter("Elegoo Neptune 4").bed.id, "elegoo-neptune4");
  assert.equal(detectPrinter("Voron 2.4 350").bed.id, "voron-24-350");
  assert.equal(detectPrinter("Bambu Lab H2C").bed.id, "bambu-h2c");
});

test("custom build table: validates, clamps, resolves, and checks fit accurately", () => {
  const c = customBed({ w: 300, d: 280, h: 260 });
  assert.equal(c.id, CUSTOM_BED_ID);
  assert.equal(c.custom, true);
  assert.deepEqual([c.w, c.d, c.h], [300, 280, 260]);
  assert.equal(c.label, "Custom (300 x 280 x 260 mm)");

  // Clamping and invalid inputs never break.
  const low = customBed({ w: 10, d: -5, h: "abc" });
  assert.deepEqual([low.w, low.d, low.h], [CUSTOM_BED_LIMITS.min, 220, 250]);
  const high = customBed({ w: 9999, d: 2500, h: 5000 });
  assert.deepEqual([high.w, high.d, high.h], [CUSTOM_BED_LIMITS.max, CUSTOM_BED_LIMITS.max, CUSTOM_BED_LIMITS.max]);

  // resolveBed works for preset ids, custom specs, and falls back safely.
  assert.equal(resolveBed("bambu-p1s").id, "bambu-p1s");
  assert.deepEqual(resolveBed({ id: "custom", w: 150, d: 140, h: 120 }).w, 150);
  assert.equal(resolveBed("nonexistent", null), null);

  // fitOnBed enforces custom build table limits.
  const boxCoords = Float32Array.from([0, 0, 0, 160, 0, 0, 160, 100, 50, 0, 100, 50]);
  const smallCustom = customBed({ w: 150, d: 150, h: 100 });
  assert.equal(fitOnBed(boxCoords, smallCustom).fits, false);
  assert.equal(fitOnBed(boxCoords, smallCustom).reason, "big");
  const tallCoords = Float32Array.from([0, 0, 0, 50, 50, 120]);
  assert.equal(fitOnBed(tallCoords, smallCustom).reason, "tall");
  assert.equal(fitOnBed(Float32Array.from([0, 0, 0, 100, 100, 80]), smallCustom).fits, true);
});

// ---------- 2. Pop-out CAD preview build-table framing ----------

test("pop-out CAD preview: frames the build table around measured printer dimensions instead of blowing up small parts", () => {
  const smallPart = { min: [0, 0, 0], max: [20, 20, 10], size: [20, 20, 10] };
  const p1s = resolveBed("bambu-p1s");
  const mini = resolveBed("bambu-a1-mini");
  const h2s = resolveBed("bambu-h2s");

  const embedded = cameraFrame(smallPart, p1s, { popout: false });
  const poppedP1s = cameraFrame(smallPart, p1s, { popout: true });
  const poppedMini = cameraFrame(smallPart, mini, { popout: true });
  const poppedH2s = cameraFrame(smallPart, h2s, { popout: true });

  assert.equal(embedded.framedToBed, false);
  assert.equal(poppedP1s.framedToBed, true);
  // Pop-out radius stays proportional to the real printer plate, never collapsing to the tiny 20 mm model.
  assert.ok(poppedP1s.radius > 170 && poppedP1s.radius < 220, `P1S pop-out radius ${poppedP1s.radius}`);
  assert.ok(poppedMini.radius < poppedP1s.radius, "A1 mini (180 mm) frames smaller than P1S (256 mm)");
  assert.ok(poppedH2s.radius > poppedP1s.radius, "H2S (340 x 320 mm) frames larger than P1S (256 mm)");

  // An oversized part still expands the pop-out camera so overhang is visible.
  const hugePart = { min: [0, 0, 0], max: [400, 400, 100], size: [400, 400, 100] };
  const poppedHuge = cameraFrame(hugePart, p1s, { popout: true });
  assert.ok(poppedHuge.radius > poppedP1s.radius, "oversized model expands view so overhang is visible");
});

// ---------- 3. Selected printer / custom build table as HARD BOUNDARY for Lead, Builder & Reviewer ----------

test("selected build volume: overrides text detection, is always trusted, and builds hard boundary instructions", async () => {
  const customSpec = { id: "custom", w: 160, d: 140, h: 120 };
  const p = findPrinter({ selectedBed: customSpec, goal: "For my Bambu Lab H2S", printing: "- Printer: Bambu Lab A1" });
  assert.equal(p.named, true);
  assert.equal(p.trusted, true);
  assert.equal(p.from, "project");
  assert.deepEqual([p.bed.w, p.bed.d, p.bed.h], [160, 140, 120]);

  const rule = buildBoundaryRule(p);
  assert.match(rule, /HARD BUILD VOLUME BOUNDARY \(DO NOT CROSS\)/);
  assert.match(rule, /160 x 140 x 120 mm/);
  assert.match(rule, /150 x 130 mm/);

  const p1sRule = buildBoundaryRule(findPrinter({ selectedBed: "bambu-p1s" }));
  assert.match(p1sRule, /256 x 256 x 250 mm/);
  assert.match(p1sRule, /Blocked keep-out zone.*front-left X=0\.\.18 mm, Y=0\.\.28 mm/);

  const untrusted = findPrinter({ goal: "A bracket", printing: "- Printer: Bambu Lab P1S" });
  assert.equal(buildBoundaryRule(untrusted), "", "team-guessed printer never becomes a hard boundary");

  const fit = await fitCheck(["part.stl"], async () => asciiBoxStl(170, 50, 20), { printer: p, fresh: new Set(["part.stl"]) });
  assert.equal(fit.pass, false);
  assert.equal(fit.sendBack, true, "custom selected build table hard-rejects models that cross it");
  assert.match(fitFacts(fit), /selected build volume on this project/);
});

test("hard build boundary in full project run: Lead, Builder, fitGate, Reviewer, and @Builder all enforce selected custom table", async () => {
  const project = await createProject({ name: "CustomPart", kind: "print3d", goal: "Build a desk bracket", seats: structuredClone(SEATS) });
  project.printBed = { id: "custom", w: 150, d: 150, h: 100 };

  const seen = { lead: [], builder: [], reviewer: [] };
  let round = 0;
  const ask = async ({ seat, kind, prompt }) => {
    if (seat.role === "lead" && kind === "plan") {
      seen.lead.push(prompt);
      return { text: JSON.stringify({ summary: "Build bracket", tasks: [{ title: "Build and export model.stl", seat: "builder", checker: "reviewer", checks: ["Fits build volume"] }] }), costUsd: 0 };
    }
    if (seat.role === "builder") {
      seen.builder.push(prompt);
      // Round 1 crosses the 150 mm boundary (180 mm); Round 2 obeys it (120 mm).
      const size = round++ === 0 ? 180 : 120;
      await filesFor(project.folder).write("model.stl", asciiBoxStl(size, 60, 40));
      return { text: `<rt-file path="model.scad">\ncube([${size}, 60, 40]);\n</rt-file>`, costUsd: 0 };
    }
    if (seat.role === "reviewer") {
      seen.reviewer.push(prompt);
      return { text: JSON.stringify({ checks: [{ pass: true, why: "Fits 150x150x100" }], summary: "Passed." }), costUsd: 0 };
    }
    return { text: "All done.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };

  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");

  // 1. Lead got the hard boundary upfront.
  assert.match(seen.lead[0], /HARD BUILD VOLUME BOUNDARY \(DO NOT CROSS\)/);
  assert.match(seen.lead[0], /150 x 150 x 100 mm/);

  // 2. Builder got the hard boundary BEFORE Round 1, then fitGate rejected the 180 mm STL for $0 before Reviewer was ever called!
  assert.equal(seen.builder.length, 2);
  assert.match(seen.builder[0], /HARD BUILD VOLUME BOUNDARY \(DO NOT CROSS\)/);
  assert.match(seen.builder[0], /150 x 150 x 100 mm/);
  assert.match(seen.builder[1], /180\.0 x 60\.0 x 40\.0 mm: DOES NOT FIT/);

  // 3. Reviewer only ran once (on the valid 120 mm STL) and saw the measured custom table facts.
  assert.equal(seen.reviewer.length, 1);
  assert.match(seen.reviewer[0], /selected build volume on this project/);
  assert.match(seen.reviewer[0], /120\.0 x 60\.0 x 40\.0 mm: fits Custom build table/);

  // 4. Direct @Builder chat ALSO receives the hard boundary.
  await messageSeat(project, deps, project.seats.find((s) => s.role === "builder"), "Make it wider");
  assert.match(seen.builder.at(-1), /HARD BUILD VOLUME BOUNDARY \(DO NOT CROSS\)/);
  assert.match(seen.builder.at(-1), /150 x 150 x 100 mm/);

  // 5. Branching ("Try another way") preserves project.printBed without aliasing.
  const branch = branchRecord(project, "custompart-try", { label: "Builder: task 1" });
  assert.deepEqual(branch.printBed, { id: "custom", w: 150, d: 150, h: 100 });
  branch.printBed.w = 200;
  assert.equal(project.printBed.w, 150, "original printBed is not mutated");
});

// ---------- 4. Project-run step-by-step audit fixes (token waste & missed edge cases) ----------

test("audit fix 1 (Lead parseIntake): drops duplicate review-only tasks assigned to Reviewer instead of paying Builder + Reviewer twice", () => {
  const plan = JSON.stringify({
    summary: "Build site",
    tasks: [
      { title: "Build index.html", seat: "builder", checker: "reviewer", uses: [], checks: ["Page loads"] },
      { title: "Review and verify index.html", seat: "reviewer", checker: "reviewer", uses: [1], checks: ["Looks good"] },
      { title: "Write usage notes", seat: "researcher", checker: "reviewer", uses: [1, 2], checks: ["Clear"] },
    ],
  });
  const parsed = parseIntake(plan, ["builder", "researcher", "reviewer"]);
  assert.deepEqual(parsed.tasks.map((t) => [t.n, t.title, t.seat]), [
    [1, "Build index.html", "builder"],
    [2, "Write usage notes", "researcher"],
  ]);
  assert.deepEqual(parsed.tasks[1].uses, [1], "uses remaps cleanly when the redundant review task is dropped");

  // Safety: if a 1-task plan only has a task mistakenly assigned to Reviewer (e.g. "Create hello.txt"), keep it and reassign to Builder.
  const single = parseIntake(JSON.stringify({ tasks: [{ title: "Create hello.txt", seat: "reviewer", checks: ["Exists"] }] }), ["builder", "reviewer"]);
  assert.equal(single.tasks.length, 1);
  assert.equal(single.tasks[0].seat, "builder");
});

test("audit fix 2 (workPrompt retry round): does not resend a task's own failed Round 1 output as 'What the team did before'", async () => {
  const project = await createProject({ name: "RetryAudit", kind: "website", goal: "Build a page", seats: structuredClone(SEATS) });
  const builderPrompts = [];
  let rev = 0;
  const ask = async ({ seat, kind, prompt }) => {
    if (kind === "plan") return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Build page", seat: "builder", checker: "reviewer", checks: ["Has title"] }] }), costUsd: 0 };
    if (seat.role === "builder") {
      builderPrompts.push(prompt);
      return { text: `ROUND-${builderPrompts.length}-UNIQUE-OUTPUT\n<rt-file path="index.html">\n<h1>Hi ${builderPrompts.length}</h1>\n</rt-file>`, costUsd: 0 };
    }
    if (kind === "review") {
      return { text: JSON.stringify({ checks: [{ pass: rev++ > 0, why: "needs polish" }], summary: "Check" }), costUsd: 0 };
    }
    return { text: "Done.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(builderPrompts.length, 2);
  assert.ok(!builderPrompts[1].includes("ROUND-1-UNIQUE-OUTPUT"), "Round 2 does not waste tokens repeating Round 1's own failed output");
  assert.ok(!builderPrompts[1].includes("What the team did before:"), "no self-referencing earlier-results section on Task 1 retry");
});

test("audit fix 3 (Reviewer fileContext): skips notes/team-log.md and unrelated earlier task notes to save tokens", async () => {
  const project = await createProject({ name: "RevAudit", kind: "research", goal: "Compare 4 tools", seats: structuredClone(SEATS) });
  const reviewPrompts = [];
  const ask = async ({ seat, kind, prompt }) => {
    if (kind === "plan") {
      return {
        text: JSON.stringify({
          summary: "Four independent research steps",
          tasks: [1, 2, 3, 4].map((n) => ({ title: `Research option ${n}`, seat: "researcher", checker: "reviewer", uses: [], checks: [`Covers ${n}`] })),
        }),
        costUsd: 0,
      };
    }
    if (seat.role === "researcher") {
      const n = prompt.match(/Your task \((\d+)/)?.[1];
      return { text: `UNIQUE-RES-${n} details.\n<handoff>TEAMLOG-MARKER-${n}</handoff>`, costUsd: 0 };
    }
    if (kind === "review") {
      reviewPrompts.push(prompt);
      return { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok" }), costUsd: 0 };
    }
    return { text: "Done.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(reviewPrompts.length, 4);
  const fourthReview = reviewPrompts[3];
  assert.ok(!fourthReview.includes(`--- ${TEAM_LOG} ---`), "Reviewer does not pay for notes/team-log.md");
  assert.ok(!fourthReview.includes("UNIQUE-RES-1"), "Reviewer of task 4 does not pay for unrelated task 1 note");
  assert.ok(fourthReview.includes("UNIQUE-RES-4"), "Reviewer of task 4 still sees task 4's own note");
});

test("audit fix 4 (fitGate export nudge): does not waste a Builder round when the person rejected running openscad", async () => {
  const project = await createProject({ name: "RejectRun", kind: "print3d", goal: "A hook for my P1S", seats: structuredClone(SEATS) });
  await filesFor(project.folder).write("model.stl", asciiBoxStl(20, 20, 20));
  const calls = [];
  const ask = async ({ seat, kind }) => {
    calls.push(`${seat.role}:${kind}`);
    if (kind === "plan") return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Update hook", seat: "builder", checker: "reviewer", checks: ["Fits P1S"] }] }), costUsd: 0 };
    if (seat.role === "builder") {
      return { text: '<rt-file path="model.scad">\ncube([25, 25, 25]);\n</rt-file>\n<rt-run>openscad -o model.stl model.scad</rt-run>', costUsd: 0 };
    }
    if (kind === "review") return { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok" }), costUsd: 0 };
    return { text: "Done.", costUsd: 0 };
  };
  const deps = {
    ask,
    canEdit: () => true,
    files: filesFor(project.folder),
    approve: async () => false, // user explicitly says NO to running openscad
    notes: async () => ({ notes: [] }),
    save: (p) => saveProject(p),
  };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.deepEqual(calls, ["lead:plan", "builder:build", "reviewer:review", "lead:summary"], "no wasted second Builder round after user rejected openscad");
});

test("audit fix 5 (fixRound): retries unreadable JSON once instead of triggering a false fix round, and includes 3D fitFacts", async () => {
  const project = await createProject({ name: "FixAudit", kind: "print3d", goal: "A stand for my P1S", seats: structuredClone(SEATS) });
  project.runToEnd = true;
  project.checks = ["Model fits the Bambu Lab P1S"];
  const fixReviewPrompts = [];
  let leadReviews = 0;
  const ask = async ({ seat, kind, prompt }) => {
    if (seat.role === "lead" && kind === "plan") {
      return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Make model.stl", seat: "builder", checker: "reviewer", checks: ["Fits"] }] }), costUsd: 0 };
    }
    if (seat.role === "builder") {
      await filesFor(project.folder).write("model.stl", asciiBoxStl(80, 80, 30));
      return { text: '<rt-file path="model.scad">\ncube([80, 80, 30]);\n</rt-file>', costUsd: 0 };
    }
    if (seat.role === "reviewer") {
      return { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok" }), costUsd: 0 };
    }
    if (seat.role === "lead" && kind === "review") {
      fixReviewPrompts.push(prompt);
      // First whole-project review returns garbled non-JSON; retry returns valid pass -> NO wasted fix round!
      if (leadReviews++ === 0) return { text: "Looks great to me!", costUsd: 0 };
      return { text: JSON.stringify({ checks: [{ pass: true, why: "Measured 80x80x30 fits P1S" }], summary: "All good." }), costUsd: 0 };
    }
    return { text: "Finished.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");
  assert.equal(fixReviewPrompts.length, 2, "retried unreadable JSON once");
  assert.equal(project.run.fixRounds ?? 0, 0, "no bogus fix round spawned on a formatting hiccup");
  assert.match(fixReviewPrompts[0], /Measured fit check/, "whole-project check in a 3D print project gets measured fitFacts");
  assert.match(fixReviewPrompts[0], /80\.0 x 80\.0 x 30\.0 mm/);
});

test("audit fix 6 (leadRescue): forbids waiving printer build-volume boundaries when fitGate fails", async () => {
  const project = await createProject({ name: "RescueFit", kind: "print3d", goal: "A giant box", seats: structuredClone(SEATS) });
  project.printBed = { id: "custom", w: 120, d: 120, h: 120 };
  project.cap = 1;
  const rescuePrompts = [];
  const ask = async ({ seat, kind, prompt }) => {
    if (seat.role === "lead" && kind === "plan") {
      if (prompt.includes("is stuck:")) {
        rescuePrompts.push(prompt);
        return { text: JSON.stringify({ action: "person", note: "Needs smaller target size" }), costUsd: 0 };
      }
      return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Build box", seat: "builder", checker: "reviewer", checks: ["Fits"] }] }), costUsd: 0 };
    }
    if (seat.role === "builder") {
      await filesFor(project.folder).write("model.stl", asciiBoxStl(200, 200, 50));
      return { text: '<rt-file path="model.scad">\ncube([200, 200, 50]);\n</rt-file>', costUsd: 0 };
    }
    return { text: "ok", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "stuck");
  assert.equal(rescuePrompts.length, 1);
  assert.match(rescuePrompts[0], /NEVER use rewrite to waive or weaken a printer build-volume limit/);
});

test("UI wiring: pop-out frames build table, custom table inputs exist in Preview and Plan, and boundary syncs to project", () => {
  const p3d = src("src/ui/preview3d.js");
  assert.match(p3d, /cameraFrame\(/);
  assert.match(p3d, /Custom build table\.\.\./);
  assert.match(p3d, /Fit bed/);
  assert.match(p3d, /b\.blocked/);
  assert.match(p3d, /FRONT/);

  const ws = src("src/ui/workspaceView.js");
  assert.match(ws, /popout: true/);
  assert.match(ws, /printBedControl\(p\)/);
  assert.match(ws, /Printer \/ build volume/);
  assert.match(ws, /onBedChange: \(spec\) => setProjectBed\(p, spec\)/);
});

test("UI wiring: single unified talk-to-team composer, inline Lead questions in Office/Team view, and condensed redundancies", () => {
  const ws = src("src/ui/workspaceView.js");
  const off = src("src/ui/officeView.js");
  const css = src("src/styles/workspace.css");

  // Single unified composer hides the duplicate office mail bar while keeping envelope drag-drop and seat pills.
  assert.match(ws, /unifiedComposer: true/);
  assert.match(ws, /onDropOnSeat:/);
  assert.match(ws, /onFocusNote:/);
  assert.match(ws, /ws-compose-to/);
  assert.match(ws, /Drop note/);
  assert.match(off, /ctx\?\.unifiedComposer && !this\.expanded/);
  assert.match(off, /this\.ctx\?\.onDropOnSeat/);
  assert.match(off, /this\.ctx\?\.onFocusNote/);

  // Lead questions stay in Office / Team view (no forced jump to Output) and show inline with reply focus.
  assert.doesNotMatch(ws, /if \(p\.run\?\.status === "questions"\) return "output"/);
  assert.match(ws, /leadQuestionsCard\(p\)/);
  assert.match(ws, /THE LEAD HAS QUESTIONS/);
  assert.match(ws, /Reply below/);
  assert.match(off, /Lead has questions · Reply/);
  assert.match(css, /\.ws-questions-card/);
  assert.match(css, /\.ws-compose-to/);

  // Condensed redundancies: single Run/Plan again in ws-plan-strip (no duplicate inside leadPlanNode),
  // and Open Output in actionBar only when Office-only hides the board cards.
  const leadPlanFn = ws.slice(ws.indexOf("function leadPlanNode("), ws.indexOf("function seatPlanNode("));
  assert.doesNotMatch(leadPlanFn, /"Plan again"/, "no duplicate Run/Plan again inside leadPlanNode");
  assert.match(ws, /onTeamDone = run\?\.status === "done" && currentView\(p\) === "team" && \(state\.settings\.officeShow \?\? "both"\) === "office"/);
});

// ---------- 5. Run audit of real projects (2026-12-01): stale notes, empty Builder answers, team-log retries ----------

test("audit fix 7 (fileContext): an earlier plan's task-1 note isn't sent to the new plan's worker or Reviewer", async () => {
  const project = await createProject({ name: "StaleNotes", kind: "research", goal: "A home budget", seats: structuredClone(SEATS) });
  // Left by an earlier plan whose task 1 had another title (home-budget had five of these).
  await filesFor(project.folder).write("notes/task-1-old-plan-draft.md", "# Task 1\n\nSTALE-OLD-PLAN-NOTE");
  const workPrompts = [];
  const reviewPrompts = [];
  const ask = async ({ seat, kind, prompt }) => {
    if (kind === "plan") return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Draft the budget", seat: "researcher", checker: "reviewer", checks: ["Has totals"] }] }), costUsd: 0 };
    if (seat.role === "researcher") return (workPrompts.push(prompt), { text: "CURRENT-PLAN-NOTE with totals.", costUsd: 0 });
    if (kind === "review") return (reviewPrompts.push(prompt), { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok" }), costUsd: 0 });
    return { text: "Done.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");
  assert.ok(!workPrompts[0].includes("STALE-OLD-PLAN-NOTE"), "the worker doesn't pay for an old plan's note");
  assert.ok(!reviewPrompts[0].includes("STALE-OLD-PLAN-NOTE"), "the Reviewer doesn't pay for an old plan's note");
  assert.ok(reviewPrompts[0].includes("CURRENT-PLAN-NOTE"), "the Reviewer still sees this plan's note");
  assert.ok(reviewPrompts[0].includes("notes/task-1-old-plan-draft.md"), "the old note is still listed by name");
});

test("audit fix 8 (empty Builder answer): no paid review; the Lead retries it once, then the person is asked", async () => {
  const project = await createProject({ name: "EmptyBuilder", kind: "website", goal: "Build a page", seats: structuredClone(SEATS) });
  const calls = [];
  const ask = async ({ seat, kind, prompt }) => {
    calls.push(`${seat.role}:${kind}`);
    if (kind === "plan" && prompt.includes("is stuck:")) return { text: JSON.stringify({ action: "retry", note: "Write index.html now." }), costUsd: 0 };
    if (kind === "plan") return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Build index.html", seat: "builder", checker: "reviewer", checks: ["Has a title"] }] }), costUsd: 0 };
    if (seat.role === "builder") return { text: "", costUsd: 0 };
    return { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok" }), costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(calls.filter((c) => c === "builder:build").length, 2, "the first try, then one Lead retry; no more paid rounds");
  assert.equal(calls.filter((c) => c.startsWith("reviewer:")).length, 0, "nothing to review, so the Reviewer is never paid");
  assert.equal(calls.filter((c) => c === "lead:plan").length, 2, "the plan, then one rescue (a task is rescued once)");
  assert.equal(project.run.status, "paused");
  assert.equal(project.run.pausedFor, "needs-you");
  assert.equal(project.run.plan.tasks[0].state, "needs-you");
  assert.match(project.messages.at(-1).text, /no usable answer/);
});

test("audit fix 9 (team log): a retry's note replaces that seat's older note for the same task", async () => {
  const project = await createProject({ name: "LogRetry", kind: "website", goal: "Build a page", seats: structuredClone(SEATS) });
  let builds = 0;
  let reviews = 0;
  const ask = async ({ seat, kind }) => {
    if (kind === "plan") return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Build index.html", seat: "builder", checker: "reviewer", checks: ["Has a title"] }] }), costUsd: 0 };
    if (seat.role === "builder") return { text: `<rt-file path="index.html">\n<h1>Hi ${++builds}</h1>\n</rt-file>\nSaved.\n<handoff>ROUND-${builds}-NOTE</handoff>`, costUsd: 0 };
    if (kind === "review") return { text: JSON.stringify({ checks: [{ pass: reviews++ > 0, why: "x" }], summary: "s" }), costUsd: 0 };
    return { text: "Done.", costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(builds, 2);
  const log = await filesFor(project.folder).read(TEAM_LOG);
  assert.equal(log.split("\n").filter((l) => l.startsWith("- Task 1, Builder:")).length, 1, "one line per seat and task");
  assert.match(log, /ROUND-2-NOTE/);
  assert.doesNotMatch(log, /ROUND-1-NOTE/);
});

test("hands-off (Don't give me tasks): a failed task makes the Lead re-read the request and revise the plan, at most twice", async () => {
  const project = await createProject({ name: "HandsOffReplan", kind: "website", goal: "Build a dog-walking page", seats: structuredClone(SEATS) });
  project.noYouTasks = true;
  const replanPrompts = [];
  const ask = async ({ seat, kind, prompt }) => {
    if (kind === "plan" && prompt.includes("is stuck:")) return { text: JSON.stringify({ action: "person" }), costUsd: 0 };
    if (kind === "plan" && prompt.includes("Revise the plan.")) {
      replanPrompts.push(prompt);
      return { text: JSON.stringify({ summary: "s", tasks: [{ title: `Try another way ${replanPrompts.length}`, seat: "builder", checker: "reviewer", checks: ["Has a title"] }] }), costUsd: 0 };
    }
    if (kind === "plan") return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Build index.html", seat: "builder", checker: "reviewer", checks: ["Has a title"] }] }), costUsd: 0 };
    if (seat.role === "builder") return { text: "", costUsd: 0 };
    return { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok" }), costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(replanPrompts.length, 2, "revised twice, then it stops instead of going round forever");
  assert.match(replanPrompts[0], /Build a dog-walking page/, "the Lead re-reads the person's request");
  assert.match(replanPrompts[0], /Why it failed:/);
  assert.equal(project.run.plan.tasks[0].title, "Try another way 2");
  assert.ok(project.messages.some((m) => /revised the plan/.test(m.text ?? "")));
  assert.equal(project.run.pausedFor, "needs-you", "after the limit, the person is asked as before");
});
