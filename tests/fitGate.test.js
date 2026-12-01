// The free fit check before review (fitGate.js + print3d.js fitOnBed): Roundtable measures the real
// STL/OBJ files against the printer named in the project, with its blocked areas and a safety margin.
// The real-world case: a laptop stand (254 x 210 x 56.8 mm, wide at the front, narrow at the back) that a
// Reviewer passed three times from the docs, but that can't print centred on a Bambu Lab P1S because its
// front edge covers the 18 x 28 mm blocked area at the front-left. Fake AIs only ($0).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BEDS, FIT_MARGIN, parseStl, fitOnBed, fitSummary, footprintOf, convexHull, bedProblem } from "../src/lib/print3d.js";
import { detectPrinter, objVertices, modelNumbers, fitCheck, fitFacts, fitFeedback, fitRunNote, fitMatters, areaText, UNKNOWN_PRINTER_BED } from "../src/lib/workspace/fitGate.js";
import { reviewPrompt, intakePrompt, REVIEW_FIT_RULE, PRINT_FIT_RULE } from "../src/lib/workspace/plan.js";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, measuredFit } from "../src/lib/workspace/loop.js";

beforeEach(() => setProjectIO(memoryIO()));

const bed = (id) => BEDS.find((b) => b.id === id);
const P1S = bed("bambu-p1s");

// ---------- Small model makers (millimetres) ----------

/** Triangles of a straight-sided solid: an outline [[x, y], ...] (counterclockwise) pushed up `h` mm. */
function prism(outline, h) {
  const t = [];
  for (let i = 1; i + 1 < outline.length; i++) {
    const [a, b, c] = [outline[0], outline[i], outline[i + 1]];
    t.push([...a, 0], [...c, 0], [...b, 0]); // bottom
    t.push([...a, h], [...b, h], [...c, h]); // top
  }
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i];
    const b = outline[(i + 1) % outline.length];
    t.push([...a, 0], [...b, 0], [...b, h], [...a, 0], [...b, h], [...a, h]);
  }
  return t; // a list of corners, three per triangle
}
const box = (w, d, h) => prism([[0, 0], [w, 0], [w, d], [0, d]], h);
// The laptop stand's footprint: 254 mm wide at the front (y = 0), 180 mm at the back (y = 210), 56.8 mm high.
const stand = () => prism([[-127, 0], [127, 0], [90, 210], [-90, 210]], 56.8);

/** A text (ASCII) STL file. */
function asciiStl(corners) {
  const lines = ["solid test"];
  for (let i = 0; i < corners.length; i += 3) {
    lines.push("  facet normal 0 0 0", "    outer loop");
    for (const c of corners.slice(i, i + 3)) lines.push(`      vertex ${c[0]} ${c[1]} ${c[2]}`);
    lines.push("    endloop", "  endfacet");
  }
  lines.push("endsolid test");
  return lines.join("\n");
}

/** A binary STL file (80-byte header, count, 50 bytes per triangle). */
function binaryStl(corners) {
  const count = corners.length / 3;
  const buf = new ArrayBuffer(84 + count * 50);
  const v = new DataView(buf);
  v.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) for (let a = 0; a < 3; a++) v.setFloat32(84 + t * 50 + 12 + (k * 3 + a) * 4, corners[t * 3 + k][a], true);
  }
  return new Uint8Array(buf);
}

const xyzOf = (corners) => Float32Array.from(corners.flat());

// ---------- The printers ----------

test("fit: the printer list keeps the old bed ids and has the real Bambu numbers", () => {
  assert.ok(bed("220") && bed("256"), "the Preview tab's old ids still work");
  assert.deepEqual([P1S.w, P1S.d, P1S.h], [256, 256, 250], "P1S: 256 x 256 from the profile, 250 high (fdm_machine_common printable_height)");
  assert.deepEqual(P1S.blocked.map((b) => [b.x0, b.y0, b.x1, b.y1]), [[0, 0, 18, 28]], "the 18 x 28 mm front-left box from bed_exclude_area");
  for (const id of ["bambu-p1p", "bambu-x1c", "bambu-x1e"]) assert.deepEqual(bed(id).blocked, P1S.blocked, id);
  assert.deepEqual([bed("bambu-a1").w, bed("bambu-a1").h, bed("bambu-a1").blocked.length], [256, 256, 0]);
  assert.deepEqual([bed("bambu-a1-mini").w, bed("bambu-a1-mini").d, bed("bambu-a1-mini").h], [180, 180, 180]);
  assert.deepEqual([bed("prusa-mk4").w, bed("prusa-mk4").d, bed("prusa-mk4").h], [250, 210, 220]);
  assert.equal(FIT_MARGIN, 5);
  assert.equal(bedProblem([200, 100, 50], bed("220")), "", "the old size-only check still works for G-code");
});

test("fit: the printer is found in the project's text (first one named wins), else the generic 256 bed and a note", () => {
  assert.equal(detectPrinter("Printer: Bambu Lab P1S (256 x 256)").bed.id, "bambu-p1s");
  assert.equal(detectPrinter("for my bambu p1s").said, "p1s");
  assert.equal(detectPrinter("Bambu A1 mini, 0.4 nozzle").bed.id, "bambu-a1-mini");
  assert.equal(detectPrinter("an A1 with the AMS lite").bed.id, "bambu-a1");
  assert.equal(detectPrinter("X1C or P1S").bed.id, "bambu-x1c", "the one mentioned first");
  assert.equal(detectPrinter("X1 Carbon").bed.id, "bambu-x1c");
  assert.equal(detectPrinter("an X1E in the lab").bed.id, "bambu-x1e");
  assert.equal(detectPrinter("Prusa MK4S").bed.id, "prusa-mk4");
  const unknown = detectPrinter("a phone stand");
  assert.equal(unknown.named, false);
  assert.equal(unknown.bed.id, UNKNOWN_PRINTER_BED);
  assert.equal(detectPrinter("", "bambu-a1").bed.id, "bambu-a1", "a chosen bed is used when none is named");
  assert.equal(detectPrinter("a part for the p1sx line").named, false, "only whole words count");
});

// ---------- The geometry ----------

test("fit: the outline from above is the convex hull of the corners (a tapered part keeps its taper)", () => {
  assert.deepEqual(convexHull([[0, 0], [2, 0], [1, 1], [2, 2], [0, 2]]).length, 4, "an inside point isn't on the hull");
  const hull = footprintOf(xyzOf(stand()));
  assert.equal(hull.length, 4);
  assert.ok(hull.some(([x, y]) => x === 90 && y === 210) && hull.some(([x, y]) => x === -127 && y === 0));
});

test("fit: laptop stand on a P1S: centred it covers the blocked corner; turned 180 degrees it fits, with the note", () => {
  const fit = fitOnBed(xyzOf(stand()), P1S);
  assert.equal(fit.fits, true);
  assert.equal(fit.turn, 180, "turning it (narrow end to the front) is the first placement that works");
  assert.equal(fit.moved, false);
  assert.match(fit.note, /turn it 180 degrees about Z so the narrow end faces the front/);
  assert.match(fit.alternative, /move it back 5\.0 mm so its front edge is at least 28\.0 mm from the front of the plate/, "moving it back clears the 28 mm deep box too");
  assert.equal(fit.tight, true, "254 mm on a 256 mm plate leaves 1 mm a side, under the 5 mm margin");
  assert.match(fit.note, /less than the 5 mm safety margin \(1\.0 mm/);
  // Centred as the slicer places it, it really overlaps: a P1S without the blocked area would take it as is.
  const noBlock = fitOnBed(xyzOf(stand()), { ...P1S, blocked: [] });
  assert.equal(noBlock.turn, 0);
  assert.equal(noBlock.moved, false);
  // The box around the stand (254 x 210, not tapered) can't clear the corner turned 180 degrees: its front edge is
  // as wide as ever. Turned 90 degrees (210 wide, left edge 23 mm in) it does; moving it back works too.
  const boxFit = fitOnBed(xyzOf(box(254, 210, 56.8)), P1S);
  assert.equal(boxFit.turn, 90);
  assert.equal(boxFit.moved, false);
  assert.match(boxFit.alternative, /move it back 5\.0 mm/);
  const boxNoTurn = fitOnBed(xyzOf(box(254, 210, 56.8)), { ...P1S, blocked: [{ x0: 0, y0: 0, x1: 30, y1: 28, where: "front-left" }] });
  assert.deepEqual([boxNoTurn.turn, boxNoTurn.moved], [0, true], "a corner too wide to clear by turning: it's moved instead");
  assert.match(boxNoTurn.note, /^In the slicer, move it back 5\.0 mm so its front edge is at least 28\.0 mm from the front of the plate\./);
});

test("fit: the real laptop-stand STL (text STL from OpenSCAD) gives the same answer", () => {
  const model = parseStl(readFileSync(new URL("./fixtures/laptop-stand.stl", import.meta.url)));
  assert.equal(model.format, "text");
  const [x, y, z] = model.bounds.size;
  assert.deepEqual([x.toFixed(1), y.toFixed(1), z.toFixed(1)], ["254.0", "210.0", "56.8"]);
  const fit = fitOnBed(model.triangles, P1S);
  assert.equal(fit.fits, true);
  assert.equal(fit.turn, 180);
  assert.match(fitSummary(fit), /^Fits Bambu Lab P1S only if placed right: In the slicer, turn it 180 degrees/);
});

test("fit: a 250 x 250 part fails on a P1S (no room for the margin or the blocked corner) but fits an A1 tightly", () => {
  const part = xyzOf(box(250, 250, 20));
  const fit = fitOnBed(part, P1S);
  assert.equal(fit.fits, false);
  assert.equal(fit.reason, "blocked");
  assert.match(fit.problem, /front-left 18 x 28 mm area/);
  assert.match(areaText(P1S, FIT_MARGIN), /with the 5 mm safety margin on every side: 246 x 246 mm usable/);
  const a1 = fitOnBed(part, bed("bambu-a1"));
  assert.equal(a1.fits, true);
  assert.equal(a1.tight, true, "3 mm a side is under the 5 mm margin: it says so");
  assert.match(a1.note, /turn off the brim and skirt/);
  const roomy = fitOnBed(xyzOf(box(200, 200, 20)), P1S);
  assert.deepEqual([roomy.fits, roomy.tight, roomy.note, roomy.spare], [true, false, "", 28], "plenty of room: no note");
});

test("fit: too tall fails, too wide fails, A1 mini limits, Prusa MK4's rectangular bed", () => {
  const tall = fitOnBed(xyzOf(box(50, 50, 251)), P1S);
  assert.deepEqual([tall.fits, tall.reason], [false, "tall"]);
  assert.match(tall.problem, /251\.0 mm tall, but Bambu Lab P1S prints at most 250 mm high/);
  const mini = bed("bambu-a1-mini");
  assert.equal(fitOnBed(xyzOf(box(170, 170, 170)), mini).fits, true);
  assert.equal(fitOnBed(xyzOf(box(170, 170, 170)), mini).tight, false, "exactly 5 mm a side is enough");
  assert.equal(fitOnBed(xyzOf(box(100, 100, 181)), mini).reason, "tall");
  const wide = fitOnBed(xyzOf(box(190, 50, 10)), mini);
  assert.deepEqual([wide.fits, wide.reason], [false, "big"]);
  const mk4 = fitOnBed(xyzOf(box(100, 230, 10)), bed("prusa-mk4"));
  assert.equal(mk4.fits, true, "too deep as drawn, fits turned 90 degrees");
  assert.equal(mk4.turn, 90);
  assert.match(mk4.note, /turn it 90 degrees counterclockwise/);
  assert.equal(fitOnBed(new Float32Array(0), P1S).reason, "empty");
});

// ---------- Reading the files ----------

test("fit: text and binary STL measure the same; OBJ corners are read too", () => {
  const corners = box(254, 210, 56.8);
  const text = modelNumbers("a.stl", asciiStl(corners));
  const bin = modelNumbers("b.stl", binaryStl(corners));
  assert.equal(text.xyz.length, bin.xyz.length);
  for (const r of [text, bin]) {
    const fit = fitOnBed(r.xyz, P1S);
    assert.deepEqual(fit.size.map((n) => n.toFixed(1)), ["254.0", "210.0", "56.8"]);
  }
  const obj = objVertices("# a cube\nv 0 0 0\nv 10 0 0\nv 10 20 0\nv 0 20 5\nvn 0 0 1\nf 1 2 3\n");
  assert.equal(obj.length, 12);
  assert.deepEqual(fitOnBed(obj, P1S).size, [10, 20, 5]);
  // A binary STL read through the in-memory stand-in (a "binary string") gives the same bytes.
  const asString = String.fromCharCode(...binaryStl(box(10, 10, 10)));
  assert.equal(modelNumbers("c.stl", asString).xyz.length, 12 * 9);
});

test("fit: fitCheck measures every model, skips huge or unreadable ones, and falls back with a note", async () => {
  const files = { "model.stl": asciiStl(stand()), "notes.md": "x", "parts/clip.obj": "v 0 0 0\nv 5 5 5\n" };
  const read = async (p) => (p in files ? files[p] : Promise.reject(new Error("gone")));
  const named = await fitCheck(["model.stl", "notes.md", "parts/clip.obj", "gone.stl"], read, { projectText: "Bambu Lab P1S" });
  assert.deepEqual(named.models.map((m) => m.path), ["model.stl", "parts/clip.obj"]);
  assert.deepEqual(named.skipped, ["gone.stl (couldn't be read)"]);
  assert.equal(named.pass, true);
  assert.match(fitRunNote(named), /turn it 180 degrees about Z so the narrow end faces the front/);
  const facts = fitFacts(named);
  assert.match(facts, /Printer: Bambu Lab P1S \(named in the project: "P1S"\)/);
  assert.match(facts, /model\.stl measures 254\.0 x 210\.0 x 56\.8 mm: fits Bambu Lab P1S\. In the slicer, turn it 180 degrees/);
  assert.match(facts, /Margin left: 1\.0 mm/);

  const unknown = await fitCheck(["model.stl"], read, { projectText: "a laptop stand" });
  assert.equal(unknown.printer.named, false);
  assert.match(fitFacts(unknown), /Printer: Unknown: no printer is named .* checked against a generic 256 x 256 mm bed/);
  assert.match(fitRunNote(unknown), /no printer is named in the project/);

  const big = await fitCheck(["model.stl"], read, { sizes: new Map([["model.stl", 200 * 1024 * 1024]]) });
  assert.equal(big.pass, null, "nothing measured: no result, not a pass");
  assert.match(fitFacts(big), /couldn't be measured: model\.stl \(over 100 MB\)/);
  assert.match(fitFacts(null), /Measured fit check: none\. There's no \.stl or \.obj file .* fails\./);
});

test("fit: a failing model's feedback has the measured numbers, the usable area and the blocked corner", async () => {
  const r = await fitCheck(["model.stl"], async () => asciiStl(box(250, 250, 20)), { projectText: "P1S" });
  assert.equal(r.pass, false);
  const fb = fitFeedback(r);
  assert.match(fb, /model\.stl measures 250\.0 x 250\.0 x 20\.0 mm: DOES NOT FIT\. Bambu Lab P1S: printable area 256 x 256 mm \(with the 5 mm safety margin on every side: 246 x 246 mm usable\), at most 250 mm high, and the front-left 18 x 28 mm area is blocked/);
  assert.equal(fitRunNote(r), "", "a failure is said by the gate's own message");
});

test("fit: fitMatters sends back Builder work on the model, not unrelated tasks", () => {
  assert.equal(fitMatters({ title: "Polish the wording", checks: ["Short sentences"] }, ["README.md"]), false);
  assert.equal(fitMatters({ title: "Write the readme", checks: ["It says how to print it"] }, ["README.md"]), false, "\"print\" alone isn't about fitting");
  assert.equal(fitMatters({ title: "Export it", checks: ["x"] }, ["model.scad"]), true);
  assert.equal(fitMatters({ title: "Size it", checks: ["It fits the printer's bed"] }, []), true);
});

// ---------- The prompts ----------

test("fit: the Reviewer gets the rule and the measured facts; the Lead gets the 3D print fit rule", () => {
  const task = { n: 1, title: "Export the STL", checks: ["It fits the printer's bed"] };
  const plain = reviewPrompt({ goal: "G", task, files: "", workerText: "" });
  assert.ok(!plain.includes("Rule for 3D prints"), "other projects don't pay for the rule");
  const withFacts = reviewPrompt({ goal: "G", task, files: "", workerText: "It fits: 254 x 210 on a 256 bed.", fitFacts: "Measured fit check: none." });
  assert.ok(withFacts.includes(REVIEW_FIT_RULE));
  assert.match(REVIEW_FIT_RULE, /never pass a check that the part fits the bed or build volume from numbers in docs/);
  assert.match(REVIEW_FIT_RULE, /If there is no measured result, that check fails/);
  assert.ok(withFacts.indexOf("Measured fit check") < withFacts.indexOf("What the team member said"), "the measured facts come before the worker's own claims");
  const lead = intakePrompt({ goal: "A laptop stand for my P1S", projectName: "Stand", kind: "print3d" });
  assert.ok(lead.includes(PRINT_FIT_RULE));
  assert.match(PRINT_FIT_RULE, /printable area as its slicer profile gives it \(not the brochure size\).*18 x 28 mm area at the front-left.*5 mm safety margin/);
  assert.ok(intakePrompt({ goal: "Write a 3D print guide as an STL viewer page", projectName: "x", kind: "website" }).includes(PRINT_FIT_RULE), "a goal about STL files counts");
  assert.ok(!intakePrompt({ goal: "A bakery site", projectName: "x", kind: "website" }).includes(PRINT_FIT_RULE));
});

test("fit: the Preview tab uses the same fit function as the run (so the two never disagree)", () => {
  const p3d = readFileSync(new URL("../src/ui/preview3d.js", import.meta.url), "utf8");
  assert.match(p3d, /fitSummary\(fitOnBed\(data\.triangles, b, \{ outline: data\.outline \}\)\)/);
  const tpl = readFileSync(new URL("../src/lib/workspace/templates.js", import.meta.url), "utf8");
  assert.match(tpl, /18 x 28 mm area at the front-left/);
  assert.match(tpl, /at least 5 mm to spare/);
});

// ---------- In the run loop ----------

const SEATS = [
  { role: "lead", name: "Lead", modelId: "deepseek-chat" },
  { role: "builder", name: "Builder", modelId: "deepseek-chat" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
];
const PLAN = JSON.stringify({ summary: "s", tasks: [{ title: "Export model.stl", seat: "builder", checker: "reviewer", checks: ["It fits the printer's bed"] }] });
const PASS = JSON.stringify({ checks: [{ pass: true, why: "measured" }], summary: "Good." });

function fakeDeps(project, builds) {
  const calls = [];
  const prompts = [];
  let b = 0;
  const ask = async ({ seat, kind, prompt }) => {
    calls.push(seat.role);
    if (kind === "plan") return { text: PLAN, costUsd: 0 };
    if (kind === "summary") return { text: "Done.", costUsd: 0 };
    if (seat.role === "builder") {
      // Like the real flow: the Builder changes model.scad, and OpenSCAD (an <rt-run>) exports model.stl.
      await filesFor(project.folder).write("model.stl", builds[Math.min(b++, builds.length - 1)]);
      return { text: `Here it is.\n<rt-file path="model.scad">\ncube([10, 10, 10]); // round ${b}\n</rt-file>`, costUsd: 0 };
    }
    prompts.push(prompt);
    return { text: PASS, costUsd: 0 };
  };
  return { calls, prompts, deps: { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) } };
}

test("fit gate in the loop: a part too big for the P1S goes back to the Builder for $0, with the numbers", async () => {
  const project = await createProject({ name: "Stand", kind: "print3d", goal: "A laptop stand for my Bambu Lab P1S", seats: structuredClone(SEATS) });
  const { calls, prompts, deps } = fakeDeps(project, [asciiStl(box(250, 250, 20)), asciiStl(stand())]);
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "done");
  assert.deepEqual(calls, ["lead", "builder", "builder", "reviewer", "lead"], "the first, unprintable model never reached the Reviewer");
  const back = project.messages.find((m) => /Free fit check before review/.test(m.text ?? ""));
  assert.ok(back, "the conversation says why it went back");
  assert.match(back.text, /250\.0 x 250\.0 x 20\.0 mm: DOES NOT FIT/);
  const placed = project.messages.find((m) => /^Free fit check \(no AI, \$0\)/.test(m.text ?? ""));
  assert.match(placed.text, /turn it 180 degrees about Z so the narrow end faces the front/, "the placement note is in the run messages");
  assert.match(prompts[0], /Measured fit check \(Roundtable measured the model files itself, no AI\)/);
  assert.match(prompts[0], /model\.stl measures 254\.0 x 210\.0 x 56\.8 mm: fits Bambu Lab P1S\. In the slicer, turn it 180 degrees/);
  assert.equal(project.run.plan.tasks[0].round, 2);
});

test("fit gate in the loop: a model that never fits stops at the cap and says the model doesn't fit", async () => {
  const project = await createProject({ name: "Stand", kind: "print3d", goal: "For my A1 mini", seats: structuredClone(SEATS) });
  project.cap = 2;
  const { calls, deps } = fakeDeps(project, [asciiStl(box(200, 50, 10))]);
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.status, "stuck");
  assert.ok(!calls.includes("reviewer"), "no Reviewer was paid");
  assert.ok(project.messages.some((m) => /the model doesn't fit the printer/.test(m.text ?? "")));
});

test("fit gate: a 3D print project with no STL tells the Reviewer there is no measured result", async () => {
  const project = await createProject({ name: "Bracket", kind: "print3d", goal: "A bracket", seats: structuredClone(SEATS) });
  const fit = await measuredFit(project, { files: filesFor(project.folder) });
  assert.equal(fit.pass, null);
  assert.match(fitFacts(fit), /Measured fit check: none/);
  const site = await createProject({ name: "Site", kind: "website", goal: "A site", seats: structuredClone(SEATS) });
  assert.equal(await measuredFit(site, { files: filesFor(site.folder) }), null, "no models and not a 3D print: nothing to say");
});
