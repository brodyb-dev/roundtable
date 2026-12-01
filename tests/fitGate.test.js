// The free fit check before review (fitGate.js + print3d.js fitOnBed): Roundtable measures the real
// STL/OBJ files against the printer named in the project, with its blocked areas and a safety margin.
// The real-world case: a laptop stand (254 x 210 x 56.8 mm, wide at the front, narrow at the back) that a
// Reviewer passed three times from the docs, but that can't print centred on a Bambu Lab P1S because its
// front edge covers the 18 x 28 mm blocked area at the front-left. Fake AIs only ($0).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BEDS, FIT_MARGIN, parseStl, fitOnBed, fitSummary, footprint, footprintOf, convexHull, bedProblem, FOOTPRINT_POINT_LIMIT, FOOTPRINT_BINS } from "../src/lib/print3d.js";
import { detectPrinter, findPrinter, printerLines, isPrintProject, objVertices, modelNumbers, fitCheck, fitFacts, fitFeedback, fitRunNote, areaText, UNKNOWN_PRINTER_BED, FIT_MAX_BYTES } from "../src/lib/workspace/fitGate.js";
import { reviewPrompt, intakePrompt, REVIEW_FIT_RULE, PRINT_FIT_RULE } from "../src/lib/workspace/plan.js";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { starterFiles } from "../src/lib/workspace/templates.js";
import { intake, runPlan, measuredFit, modelStamps } from "../src/lib/workspace/loop.js";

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
  // From the Bambu Studio profiles: P2S 256x256x256, H2S 340x320x340, A2L 330x320x325, H2D 350x320 (320 high).
  for (const [id, w, d, h] of [["bambu-p2s", 256, 256, 256], ["bambu-h2s", 340, 320, 340], ["bambu-a2l", 330, 320, 325], ["bambu-h2d", 350, 320, 320]]) {
    assert.deepEqual([bed(id).w, bed(id).d, bed(id).h, bed(id).blocked.length], [w, d, h, 0], id);
  }
  assert.deepEqual(bed("bambu-h2d").reach.map((r) => [r.nozzle, r.x0, r.x1]), [["left", 0, 325], ["right", 25, 350]], "extruder_printable_area");
  assert.deepEqual(bed("bambu-h2d").place, [0.3, 0.5], "best_object_pos 0.3x0.5");
  assert.deepEqual(bed("bambu-a1-mini").place, [0.7, 0.5], "best_object_pos 0.7x0.5");
  assert.equal(FIT_MARGIN, 5);
  assert.equal(bedProblem([200, 100, 50], bed("220")), "", "the old size-only check still works for G-code");
});

test("fit: the printer is found in the project's text (first one named wins), else the generic 256 bed and a note", () => {
  assert.equal(detectPrinter("Printer: Bambu Lab P1S (256 x 256)").bed.id, "bambu-p1s");
  assert.equal(detectPrinter("for my bambu p1s").said, "p1s");
  assert.equal(detectPrinter("Bambu A1 mini, 0.4 nozzle").bed.id, "bambu-a1-mini");
  assert.equal(detectPrinter("a Bambu A1 with the AMS lite").bed.id, "bambu-a1");
  assert.equal(detectPrinter("Printer: A1").bed.id, "bambu-a1", "A1 next to the word printer");
  for (const t of ["A1 sauce on the side", "the total is in cell A1", "Grade A1 steel"]) assert.equal(detectPrinter(t).named, false, t);
  assert.equal(detectPrinter("my Bambu X1").bed.id, "bambu-x1c");
  assert.equal(detectPrinter("the x1 axis of the chart").named, false, "a bare X1 isn't a printer");
  for (const [t, id] of [["Bambu Lab H2D", "bambu-h2d"], ["an H2S", "bambu-h2s"], ["P2S combo", "bambu-p2s"], ["A2L", "bambu-a2l"]]) assert.equal(detectPrinter(t).bed.id, id, t);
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
  assert.match(boxNoTurn.note, /^In the slicer, move it back 5\.0 mm so its front edge is at least 28\.0 mm from the front of the plate; that keeps it clear of the front-left 30 x 28 mm area, with no room to spare\./, "at zero margin it says how close it is to the blocked area too");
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

test("fit: the printer comes from the goal, then the filled-in Printer line of printing.md, then the readme", () => {
  const starters = starterFiles("Stand", "print3d", "A laptop stand");
  const template = starters.find((f) => f.path === "printing.md").text;
  const readme = starters.find((f) => f.path === "README.md").text;
  assert.equal(findPrinter({ goal: "A laptop stand", printing: template, readme }).named, false, "a fresh 3D project (readme too) names no printer");
  assert.deepEqual(printerLines(template), [], "the fresh template's Printer line is empty");
  assert.equal(findPrinter({ goal: "A laptop stand", printing: template }).named, false, "a fresh template names no printer");
  assert.equal(detectPrinter(template).named, false, "the template text names no printer model anywhere");
  const filled = template.replace("- Printer (exact maker and model):", "- Printer (exact maker and model): Bambu Lab A1 mini");
  const p = findPrinter({ goal: "A laptop stand", printing: filled });
  assert.deepEqual([p.bed.id, p.from], ["bambu-a1-mini", "printing.md"]);
  assert.equal(findPrinter({ printing: "- **Printer and bed size:** Bambu Lab P1S, build volume 256 x 256 x 256 mm." }).bed.id, "bambu-p1s", "the real laptop-stand printing.md");
  assert.equal(findPrinter({ printing: "Works great; nothing like a P1S.\n- Printer:" }).named, false, "only the Printer line of printing.md counts");
  assert.equal(findPrinter({ printing: "# Printing\n\n## Printer\n\nBambu Lab A1 mini\n\n## Material\nPLA\n" }).bed.id, "bambu-a1-mini", "a \"## Printer\" heading with the model below");
  assert.deepEqual(printerLines("## Printer\n\n## Material\nPLA"), [], "an empty heading doesn't take the next heading's text");
  const goalWins = findPrinter({ goal: "A stand for my P1S", readme: "Printer: Bambu A1 (also fine)" });
  assert.deepEqual([goalWins.bed.id, goalWins.from], ["bambu-p1s", "goal"], "the goal beats a readme the Builder wrote");
  assert.equal(findPrinter({ goal: "A stand", readme: "Made for the Bambu Lab A1." }).from, "readme", "the readme still counts last");
});

test("fit: only 3D print projects are checked", () => {
  assert.equal(isPrintProject("print3d", ""), true);
  assert.equal(isPrintProject("website", "A page that shows a 3D printed part"), false, "a known kind decides");
  assert.equal(isPrintProject("sheet", "Filament costs for my P1S"), false);
  assert.equal(isPrintProject("blank", "A bracket to 3D print"), true, "a blank project falls back to its goal");
  assert.equal(isPrintProject(undefined, "Slice it in Bambu Studio"), true);
  assert.equal(isPrintProject("custom-kind", "An OpenSCAD hook"), true);
  assert.equal(isPrintProject("website", "A three.js scene with a spinning model"), false);
  assert.equal(isPrintProject("website", "Bed & breakfast page"), false);
});

test("fit: fitCheck measures every model, marks older files, skips unreadable ones, and shows reading problems", async () => {
  const files = { "model.stl": asciiStl(stand()), "notes.md": "x", "parts/clip.obj": "v 0 0 0\nv 5 5 5\n", "cut.stl": `${asciiStl(box(10, 10, 10))}\nfacet normal 0 0 0\nouter loop\nvertex 1 1 1\n` };
  const read = async (p) => (p in files ? files[p] : Promise.reject(new Error("gone")));
  const printer = findPrinter({ goal: "Bambu Lab P1S" });
  const named = await fitCheck(["model.stl", "notes.md", "parts/clip.obj", "gone.stl", "cut.stl"], read, { printer, fresh: new Set(["model.stl"]) });
  assert.deepEqual(named.models.map((m) => [m.path, m.older]), [["model.stl", false], ["parts/clip.obj", true], ["cut.stl", true]]);
  assert.deepEqual(named.skipped, ["gone.stl couldn't be read (gone)"]);
  assert.equal(named.pass, true);
  assert.equal(named.sendBack, false);
  const note = fitRunNote(named);
  assert.match(note, /turn it 180 degrees about Z so the narrow end faces the front/);
  assert.match(note, /cut\.stl \(10\.0 x 10\.0 x 10\.0 mm, older file\): problems reading it: The file ends part-way through a triangle/);
  assert.match(note, /Not measured: gone\.stl couldn't be read/);
  const facts = fitFacts(named);
  assert.match(facts, /Printer: Bambu Lab P1S \(named in the goal: "P1S"\)/);
  assert.match(facts, /model\.stl measures 254\.0 x 210\.0 x 56\.8 mm: fits Bambu Lab P1S\. In the slicer, turn it 180 degrees/);
  assert.match(facts, /Margin left: 1\.0 mm/);
  assert.match(facts, /parts\/clip\.obj \(older file, not changed this round\)/);
  assert.match(facts, /Problems reading it: The file ends part-way/, "the Reviewer sees reading problems too");
  assert.match(fitFacts(null), /Measured fit check: none\. There's no \.stl or \.obj file .* fails\./);
  assert.match(fitFacts({ error: "disk gone" }), /Measured fit check: none \(the check hit an error: disk gone\)\. A check .* fails\./);
});

test("fit: an unknown printer never sends the task back; the Reviewer is told to ask which printer", async () => {
  const r = await fitCheck(["model.stl"], async () => asciiStl(box(300, 300, 20)), { printer: findPrinter({ goal: "a shelf" }), fresh: new Set(["model.stl"]) });
  assert.equal(r.printer.named, false);
  assert.equal(r.pass, false);
  assert.equal(r.sendBack, false, "never sent back when nobody said which printer");
  const facts = fitFacts(r);
  assert.match(facts, /Printer: not named in the goal or printing\.md, so ask the person which printer/);
  assert.match(facts, /model\.stl measures 300\.0 x 300\.0 x 20\.0 mm: would not fit a generic 256 x 256 mm bed/);
  assert.match(fitRunNote(r), /No printer is named in the goal or printing\.md/);
});

test("fit: a model over 25 MB is refused with a clear note (the desktop app can't read more)", async () => {
  assert.equal(FIT_MAX_BYTES, 25 * 1024 * 1024);
  let reads = 0;
  const r = await fitCheck(["model.stl"], async () => (reads++, ""), { printer: findPrinter({ goal: "P1S" }), sizes: new Map([["model.stl", 26 * 1024 * 1024]]), fresh: new Set(["model.stl"]) });
  assert.equal(reads, 0, "not even read");
  assert.equal(r.pass, null, "nothing measured: no result, not a pass");
  assert.equal(r.sendBack, false, "no send-back loop on a file it can't measure");
  assert.match(fitFacts(r), /model\.stl is too large to measure \(over 25 MB\); export it as binary STL \(openscad --export-format binstl\)/);
  assert.match(fitRunNote(r), /Not measured: model\.stl is too large to measure/);
});

test("fit: a failing model's feedback has the measured numbers, the usable area and the blocked corner", async () => {
  const r = await fitCheck(["model.stl"], async () => asciiStl(box(250, 250, 20)), { printer: findPrinter({ goal: "P1S" }), fresh: new Set(["model.stl"]) });
  assert.equal(r.pass, false);
  assert.equal(r.sendBack, true);
  const fb = fitFeedback(r);
  assert.match(fb, /model\.stl measures 250\.0 x 250\.0 x 20\.0 mm: DOES NOT FIT\. Bambu Lab P1S: printable area 256 x 256 mm \(with the 5 mm safety margin on every side: 246 x 246 mm usable\), at most 250 mm high, and the front-left 18 x 28 mm area is blocked/);
  assert.match(fb, /export the STL again after the change/);
  assert.equal(fitRunNote(r), "", "a send-back is said by the gate's own message");
  const old = await fitCheck(["model.stl"], async () => asciiStl(box(250, 250, 20)), { printer: findPrinter({ goal: "P1S" }) });
  assert.equal(old.sendBack, false, "an older model (not from this round) is a fact for the Reviewer, not a send-back");
  assert.match(fitRunNote(old), /doesn't fit: It always covers the front-left 18 x 28 mm area/);
});

test("fit: a big mesh (about 1 million triangles) is measured quickly, without a stack overflow", () => {
  // A finely cut 200 x 100 mm sheet with a 2 mm bump: 1,000,000 triangles, 3 million corners.
  const count = 1000000;
  const xyz = new Float32Array(count * 9);
  for (let t = 0; t < count; t++) {
    const x = (t % 1000) * 0.2;
    const y = Math.floor(t / 1000) * 0.1;
    xyz.set([x, y, 0, x + 0.2, y, 0, x, y + 0.1, t % 7 === 0 ? 2 : 1], t * 9);
  }
  const start = Date.now();
  const fp = footprint(xyz);
  const fit = fitOnBed(xyz, P1S, { outline: fp.hull, sampled: fp.sampled });
  const ms = Date.now() - start;
  assert.ok(ms < 2000, `took ${ms} ms`);
  assert.equal(fit.fits, true);
  assert.deepEqual(fit.size.map((n) => Math.round(n)), [200, 100, 2]);
  assert.ok(fp.hull.length >= 4 && fp.hull.length < 50, "the outline is a handful of corners");
  // Past the point limit the outline is sampled, and the result says so.
  const ring = new Float32Array((FOOTPRINT_POINT_LIMIT + 10) * 3);
  for (let i = 0; i < FOOTPRINT_POINT_LIMIT + 10; i++) {
    const a = (i / (FOOTPRINT_POINT_LIMIT + 10)) * Math.PI * 2;
    ring.set([50 * Math.cos(a), 50 * Math.sin(a), 5], i * 3);
  }
  const sampled = fitOnBed(ring, P1S);
  assert.equal(sampled.sampled, true);
  assert.equal(sampled.fits, true);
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
  assert.match(PRINT_FIT_RULE, /printable area as its slicer profile gives it \(not the brochure size\).*18 x 28 mm at the front-left.*5 mm safety margin/);
  assert.equal(detectPrinter(PRINT_FIT_RULE).named, false, "the Lead's rule names no printer it could copy into the project");
  assert.ok(intakePrompt({ goal: "A hook to 3D print", projectName: "x", kind: "blank" }).includes(PRINT_FIT_RULE), "a blank project whose goal is a 3D print counts");
  assert.ok(!intakePrompt({ goal: "Write a 3D print guide as an STL viewer page", projectName: "x", kind: "website" }).includes(PRINT_FIT_RULE), "a website is a website");
  assert.ok(!intakePrompt({ goal: "A bakery site", projectName: "x", kind: "website" }).includes(PRINT_FIT_RULE));
});

test("fit: the Preview tab uses the same fit function as the run (so the two never disagree)", () => {
  const p3d = readFileSync(new URL("../src/ui/preview3d.js", import.meta.url), "utf8");
  assert.match(p3d, /fitSummary\(fitOnBed\(data\.triangles, b, \{ outline: data\.footprint\.hull, sampled: data\.footprint\.sampled \}\)\)/);
  const tpl = readFileSync(new URL("../src/lib/workspace/templates.js", import.meta.url), "utf8");
  assert.match(tpl, /18 x 28 mm at the front-left/);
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
  const { calls, deps } = fakeDeps(project, [asciiStl(box(200, 50, 10)), asciiStl(box(195.5, 50, 10))]); // re-exported each round, still too wide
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

test("fit gate: a website with a 3D model (scene.obj) and a 'Bed & breakfast' task is never blocked or given the fit rule", async () => {
  const project = await createProject({ name: "BnB", kind: "website", goal: "A three.js page for my bed and breakfast", seats: structuredClone(SEATS) });
  const plan = JSON.stringify({ summary: "s", tasks: [{ title: "Bed & breakfast page", seat: "builder", checker: "reviewer", checks: ["The page fits on a phone"] }] });
  const calls = [];
  const prompts = [];
  const ask = async ({ seat, kind, prompt }) => {
    calls.push(seat.role);
    if (kind === "plan") return { text: plan, costUsd: 0 };
    if (kind === "summary") return { text: "Done.", costUsd: 0 };
    if (seat.role === "builder") {
      await filesFor(project.folder).write("assets/scene.obj", "v 0 0 0\nv 900 900 900\n"); // far bigger than any printer
      return { text: 'Here.\n<rt-file path="index.html">\n<h1>Rooms</h1>\n</rt-file>', costUsd: 0 };
    }
    prompts.push(prompt);
    return { text: PASS, costUsd: 0 };
  };
  await intake(project, { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) });
  await runPlan(project, { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) });
  assert.equal(project.run.status, "done");
  assert.deepEqual(calls, ["lead", "builder", "reviewer", "lead"]);
  assert.ok(!prompts[0].includes("Rule for 3D prints") && !prompts[0].includes("Measured fit check"), "no fit rule or facts for a website");
  assert.ok(!project.messages.some((m) => /Free fit check/.test(m.text ?? "")));
});

test("fit gate in the loop: an unknown printer never sends the task back; the Reviewer is told to ask", async () => {
  const project = await createProject({ name: "Shelf", kind: "print3d", goal: "A wall shelf", seats: structuredClone(SEATS) });
  const { calls, prompts, deps } = fakeDeps(project, [asciiStl(box(300, 300, 20))]);
  await intake(project, deps);
  await runPlan(project, deps);
  assert.deepEqual(calls, ["lead", "builder", "reviewer", "lead"], "reviewed at once, not sent back");
  assert.match(prompts[0], /Printer: not named in the goal or printing\.md, so ask the person which printer/);
  assert.match(prompts[0], /300\.0 x 300\.0 x 20\.0 mm/);
  assert.ok(project.messages.some((m) => /No printer is named in the goal or printing\.md/.test(m.text ?? "")));
});

test("fit gate in the loop: a Builder that changes nothing and only asks goes to the person, not another paid round", async () => {
  const project = await createProject({ name: "Stand", kind: "print3d", goal: "A stand for my Bambu Lab P1S", seats: structuredClone(SEATS) });
  const calls = [];
  let b = 0;
  const ask = async ({ seat, kind }) => {
    calls.push(seat.role);
    if (kind === "plan") return { text: PLAN, costUsd: 0 };
    if (kind === "summary") return { text: "Done.", costUsd: 0 };
    if (seat.role === "builder") {
      if (b++ === 0) {
        await filesFor(project.folder).write("model.stl", asciiStl(box(250, 250, 20)));
        return { text: 'Here.\n<rt-file path="model.scad">\ncube(250);\n</rt-file>', costUsd: 0 };
      }
      return { text: "Could you share the exact size of the laptop?", costUsd: 0 };
    }
    return { text: PASS, costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(project.run.pausedFor, "needs-you");
  assert.equal(project.run.plan.tasks[0].state, "needs-you");
  assert.deepEqual(calls, ["lead", "builder", "builder"], "no Reviewer and no third Builder round on the old, unprintable model");
});

test("fit gate in the loop: a crash in the fit check still tells the Reviewer there's no measured result", async () => {
  const project = await createProject({ name: "Stand", kind: "print3d", goal: "A stand for my P1S", seats: structuredClone(SEATS) });
  const { prompts, deps } = fakeDeps(project, [asciiStl(stand())]);
  // readBytes is only used by the fit check; a broken one makes measuredFit throw. (Not enumerable, so the
  // loop's own copies of the file system don't touch it.)
  deps.files = { ...deps.files };
  delete deps.files.readBytes;
  Object.defineProperty(deps.files, "readBytes", { get() { throw new Error("disk gone"); } });
  await intake(project, deps);
  await runPlan(project, deps);
  assert.ok(prompts[0].includes(REVIEW_FIT_RULE), "the rule is still there");
  assert.match(prompts[0], /Measured fit check: none \(the check hit an error: disk gone\)\. A check that the part fits the printer's bed or build volume fails\./);
});

test("fit gate: modelStamps sees only model files", async () => {
  const project = await createProject({ name: "Stand", kind: "print3d", goal: "x", seats: structuredClone(SEATS) });
  await filesFor(project.folder).write("model.stl", asciiStl(box(1, 1, 1)));
  assert.deepEqual([...(await modelStamps(filesFor(project.folder)))].map((s) => s.split(":")[0]), ["model.stl"]);
});

// ---------- Second review: H2D nozzles, sampling, team-named printers, export nudge ----------

test("fit: H2D: a 310 x 100 part must sit inside one nozzle's reach, and the note says which and where", () => {
  const h2d = bed("bambu-h2d");
  const fit = fitOnBed(xyzOf(box(310, 100, 20)), h2d);
  assert.equal(fit.fits, true);
  assert.equal(fit.nozzle, "left");
  assert.match(fit.note, /place it so its left edge is 5\.0 mm from the left side of the plate and its front edge 110\.0 mm from the front, and print it with the left nozzle \(it reaches 0 to 325 mm across\)/);
  assert.ok(!/where the slicer puts it|centred/.test(fit.note), "never 'centred' on a printer that doesn't centre parts");
  const tooWide = fitOnBed(xyzOf(box(330, 100, 20)), h2d);
  assert.deepEqual([tooWide.fits, tooWide.reason], [false, "big"]);
  assert.match(tooWide.problem, /bigger than the area one nozzle can reach \(325 x 320 mm\)/);
  // A part that fits where the slicer starts it (H2D: 30% across; A1 mini: 70% across): nothing to do or write down.
  // (A1 mini: 80 mm, because a 100 mm part at the 70% spot ends 4 mm from the right edge, under the 5 mm margin.)
  for (const [id, size] of [["bambu-h2d", 100], ["bambu-a1-mini", 80]]) {
    const small = fitOnBed(xyzOf(box(size, size, 10)), bed(id));
    assert.deepEqual([small.fits, small.moved, small.turn, small.note], [true, false, 0, ""], id);
    assert.match(fitSummary(small), new RegExp(`^Fits ${bed(id).name} where the slicer places it`), id);
    assert.ok(!/centred|only if placed right/.test(fitSummary(small)), id);
  }
  // On the A1 mini a 150 mm part can't stay at the 70% spot (it would hang off the right side): it says where.
  assert.match(fitOnBed(xyzOf(box(100, 100, 10)), bed("bambu-a1-mini")).note, /left edge is 75\.0 mm/, "100 mm on the A1 mini: moved 1 mm left to keep the margin");
  const wide = fitOnBed(xyzOf(box(150, 50, 10)), bed("bambu-a1-mini"));
  assert.match(wide.note, /left edge is 25\.0 mm from the left side/);
});

test("fit: sampling keeps the corner that sticks out (a 110 mm disc with 300k edge points and one 8.9 mm spike)", () => {
  for (let k = 0; k < 6; k++) {
    const n = 300000;
    const xyz = new Float32Array((n + 1) * 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + k * 0.001;
      xyz.set([110 * Math.cos(a), 110 * Math.sin(a), 3], i * 3);
    }
    const spike = (202.5 * Math.PI) / 180;
    xyz.set([118.9 * Math.cos(spike), 118.9 * Math.sin(spike), 3], n * 3);
    const fp = footprint(xyz);
    assert.equal(fp.sampled, true);
    const far = Math.max(...fp.hull.map(([x, y]) => Math.hypot(x, y)));
    assert.ok(Math.abs(far - 118.9) < 0.01, `case ${k}: the spike is kept (furthest ${far.toFixed(2)} mm)`);
    assert.ok(fp.hull.length <= FOOTPRINT_BINS + 8);
  }
});

test("fit: a sampled outline that only just fits is never a pass: 'check it in the slicer'", async () => {
  const n = FOOTPRINT_POINT_LIMIT + 1000;
  const xyz = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    xyz.set([126 * Math.cos(a), 126 * Math.sin(a), 3], i * 3); // a 252 mm disc: under the 5 mm margin on an A1
  }
  const a1 = bed("bambu-a1");
  const fit = fitOnBed(xyz, a1);
  assert.deepEqual([fit.fits, fit.tight, fit.sampled, fit.unsure], [true, true, true, true]);
  assert.match(fitSummary(fit), /^Might fit Bambu Lab A1 \(check in the slicer\)/);
  // Measured through the real path, with the disc written as a binary STL.
  const tris = [];
  for (let i = 0; i < n; i += 1) tris.push([0, 0, 0], [xyz[i * 3], xyz[i * 3 + 1], 3], [xyz[((i + 1) % n) * 3], xyz[((i + 1) % n) * 3 + 1], 3]);
  const res = await fitCheck(["disc.stl"], async () => binaryStl(tris), { printer: findPrinter({ goal: "Bambu A1" }), fresh: new Set(["disc.stl"]) });
  assert.equal(res.pass, false, "not a pass");
  assert.equal(res.sendBack, false, "and not sent back: the Reviewer decides");
  assert.match(fitFacts(res), /MIGHT fit Bambu Lab A1 \(tight, and its outline is a sample: check it in the slicer\)/);
});

test("fit: a printer only the team wrote down is 'please confirm' and never sends a task back", async () => {
  const team = findPrinter({ goal: "A shelf", printing: "- Printer: Bambu Lab P1S" });
  assert.deepEqual([team.named, team.trusted], [true, false]);
  const person = findPrinter({ goal: "A shelf", printing: "- Printer: Bambu Lab P1S", personPrinter: "bambu-p1s" });
  assert.equal(person.trusted, true, "the same printer the files named before the run");
  assert.equal(findPrinter({ goal: "A shelf for my P1S" }).trusted, true, "the goal is the person's");
  const r = await fitCheck(["model.stl"], async () => asciiStl(box(250, 250, 20)), { printer: team, fresh: new Set(["model.stl"]) });
  assert.equal(r.sendBack, false);
  assert.match(fitFacts(r), /Printer: Bambu Lab P1S \(printer named by the team in printing\.md, not by the person: "P1S"; please confirm it with the person\)/);
  assert.match(fitFacts(r), /would not fit Bambu Lab P1S/);
  assert.match(fitRunNote(r), /was written down by the team, not by you/);
  assert.match(fitFeedback(r), /Don't invent or change the printer/);
});

test("fit gate in the loop: a printer the Builder wrote into printing.md doesn't send the task back; one the person wrote does", async () => {
  // The team's guess: the goal names no printer and printing.md's Printer line is empty when the run starts.
  const project = await createProject({ name: "Shelf", kind: "print3d", goal: "A wall shelf", seats: structuredClone(SEATS) });
  const calls = [];
  const prompts = [];
  const ask = async ({ seat, kind, prompt }) => {
    calls.push(seat.role);
    if (kind === "plan") return { text: PLAN, costUsd: 0 };
    if (kind === "summary") return { text: "Done.", costUsd: 0 };
    if (seat.role === "builder") {
      await filesFor(project.folder).write("model.stl", asciiStl(box(250, 250, 20)));
      return { text: 'Here.\n<rt-file path="printing.md">\n- Printer: Bambu Lab P1S\n</rt-file>', costUsd: 0 };
    }
    prompts.push(prompt);
    return { text: PASS, costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  assert.equal(project.run.personPrinter, "");
  await runPlan(project, deps);
  assert.deepEqual(calls, ["lead", "builder", "reviewer", "lead"], "not sent back on the team's guess");
  assert.match(prompts[0], /printer named by the team in printing\.md, not by the person/);

  // The person's own: printing.md names the printer before the run starts.
  const mine = await createProject({ name: "Shelf 2", kind: "print3d", goal: "A wall shelf", seats: structuredClone(SEATS) });
  await filesFor(mine.folder).write("printing.md", "# Printing checklist\n\n- Printer (exact maker and model): Bambu Lab P1S\n");
  const { calls: calls2, deps: deps2 } = fakeDeps(mine, [asciiStl(box(250, 250, 20)), asciiStl(stand())]);
  await intake(mine, deps2);
  assert.equal(mine.run.personPrinter, "bambu-p1s");
  await runPlan(mine, deps2);
  assert.deepEqual(calls2, ["lead", "builder", "builder", "reviewer", "lead"], "the person's printer sends the unprintable model back");
});

test("fit gate in the loop: a changed .scad with an unchanged STL goes back once to be exported again", async () => {
  const project = await createProject({ name: "Stand", kind: "print3d", goal: "A stand for my P1S", seats: structuredClone(SEATS) });
  await filesFor(project.folder).write("model.stl", asciiStl(stand()));
  const calls = [];
  const ask = async ({ seat, kind }) => {
    calls.push(seat.role);
    if (kind === "plan") return { text: PLAN, costUsd: 0 };
    if (kind === "summary") return { text: "Done.", costUsd: 0 };
    if (seat.role === "builder") return { text: `Changed it.\n<rt-file path="model.scad">\ncube([${calls.length}, 1, 1]);\n</rt-file>`, costUsd: 0 };
    return { text: PASS, costUsd: 0 };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.deepEqual(calls, ["lead", "builder", "builder", "reviewer", "lead"], "sent back once to export, then reviewed (no loop)");
  const note = project.messages.find((m) => /the \.scad model changed but the STL didn't/.test(m.text ?? ""));
  assert.ok(note);
  assert.equal(project.run.plan.tasks[0].exportNudged, true);
});

test("fit: facts for a part that fits at the slicer's own spot say nothing needs writing down; the Reviewer rule covers MIGHT fit", async () => {
  const r = await fitCheck(["model.stl"], async () => asciiStl(box(100, 100, 10)), { printer: findPrinter({ goal: "Bambu Lab H2D" }), fresh: new Set(["model.stl"]) });
  assert.match(fitFacts(r), /fits Bambu Lab H2D\. It fits where the slicer places it; nothing about placing it needs writing down\./);
  assert.match(REVIEW_FIT_RULE, /if it fits where the slicer places it, nothing about placement needs writing down/);
  assert.match(REVIEW_FIT_RULE, /MIGHT fit .* don't fail it for that alone and never ask to make the model smaller/);
  assert.match(REVIEW_FIT_RULE, /add a 'check the fit in the slicer' line, with the measured size, to printing\.md/);
});

test("fit: a fresh STL too big to measure still counts as changed (no 'export it again')", async () => {
  const r = await fitCheck(["model.stl"], async () => "", { printer: findPrinter({ goal: "P1S" }), sizes: new Map([["model.stl", 30 * 1024 * 1024]]), fresh: new Set(["model.stl"]) });
  assert.deepEqual(r.models, []);
  assert.deepEqual(r.changed, ["model.stl"]);
});

test("fit gate: a new plan works the person's printer out again (their edit counts; the team's own line doesn't)", async () => {
  const run = async (project, builder) => {
    const ask = async ({ seat, kind }) => {
      if (kind === "plan") return { text: PLAN, costUsd: 0 };
      if (kind === "summary") return { text: "Done.", costUsd: 0 };
      if (seat.role === "builder") return builder();
      return { text: PASS, costUsd: 0 };
    };
    const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p) };
    await intake(project, deps);
    await runPlan(project, deps);
    return deps;
  };
  const teamWrites = () => ({ text: `Here.\n<rt-file path="printing.md">\n- Printer: Bambu Lab P1S\n</rt-file>\n<rt-file path="model.stl">\n${asciiStl(box(20, 20, 20))}\n</rt-file>`, costUsd: 0 });
  // 1. The team wrote "P1S"; planned again with that line unchanged: still the team's, not trusted.
  const a = await createProject({ name: "Shelf", kind: "print3d", goal: "A wall shelf", seats: structuredClone(SEATS) });
  const depsA = await run(a, teamWrites);
  assert.equal(a.run.teamPrinter, "bambu-p1s");
  await intake(a, depsA);
  assert.equal(a.run.personPrinter, "", "unchanged from the team's line: not the person's");
  // 2. The person then changes it to their A1 mini and plans again: trusted.
  const b = await createProject({ name: "Shelf 2", kind: "print3d", goal: "A wall shelf", seats: structuredClone(SEATS) });
  const depsB = await run(b, teamWrites);
  await filesFor(b.folder).write("printing.md", "# Printing checklist\n\n- Printer (exact maker and model): Bambu Lab A1 mini\n");
  await intake(b, depsB);
  assert.equal(b.run.personPrinter, "bambu-a1-mini", "a printer different from the team's: the person changed it");
  assert.equal(b.run.teamPrinter, "bambu-p1s", "what the team wrote is remembered across plans");
  const fit = await measuredFit(b, depsB);
  assert.equal(fit.printer.trusted, true);
});
