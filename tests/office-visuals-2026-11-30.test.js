// Office and Brain annex visuals (owner notes 2026-11-30 + approved mockups 2 and 3): walking facings,
// the token board's burn-rate graph, the whiteboard plan, nods placed clear of sitters, and the annex's
// links to the Core, labels and live line.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  walkFacing, facesAway, tokenSparkline, BURN_POINTS, planBoard, whiteboardLines, tokenBoard, OFFICE_NODS, OBSTACLES, DESKS, BREAK_SPOTS, walkable, route, DOOR,
} from "../src/lib/workspace/office.js";
import { annexNotes, annexLabel, hubSpokes, placeLabels, liveLine } from "../src/ui/brainAnnex.js";

// ---------- walking ----------

test("people face the way they walk: four directions, one rule for workers and the visitor", () => {
  assert.equal(walkFacing(2, 0.5, "l"), "r", "+x: down-right");
  assert.equal(walkFacing(-2, 0.5, "l"), "u", "-x: up-left, away (the new facing)");
  assert.equal(walkFacing(0.2, 1, "r"), "l", "+y: toward you");
  assert.equal(walkFacing(0.2, -1, "r"), "b", "-y: up-right, away");
  assert.equal(walkFacing(0, 0, "u"), "u", "standing still keeps the facing");
  assert.equal(walkFacing(0.004, -0.004, "r"), "r", "a tiny step doesn't flicker");
  // -x and -y used to share "b"; now each direction of travel has its own pose.
  assert.notEqual(walkFacing(-1, 0), walkFacing(0, -1));
});

test("only the two facings that turn away hide the face, badge and glint", () => {
  assert.equal(facesAway("b"), true);
  assert.equal(facesAway("u"), true);
  assert.equal(facesAway("l"), false);
  assert.equal(facesAway("r"), false);
});

// ---------- the token board ----------

test("the burn-rate sparkline: scaled to its box, newest on the right, capped at 24 points", () => {
  const s = tokenSparkline([100, 400, 200], { width: 100, height: 30, pad: 2 });
  assert.equal(s.count, 3);
  assert.equal(s.max, 400);
  assert.equal(s.points, "2,21.5 50,2 98,15");
  assert.deepEqual(s.last, { x: 98, y: 15 });
  assert.equal(s.rising, false);
  assert.match(s.area, /^M 2 28 L 2 21.5 L 50 2 L 98 15 L 98 28 Z$/);
  const long = tokenSparkline(Array.from({ length: 40 }, (_, i) => i + 1));
  assert.equal(long.count, BURN_POINTS);
  assert.equal(long.max, 40, "the last 24 are kept, the oldest dropped");
  assert.equal(long.rising, true);
});

test("the sparkline with no data, one value, or bad values", () => {
  assert.deepEqual(tokenSparkline([]), { points: "", area: "", last: null, max: 0, count: 0, rising: false });
  assert.deepEqual(tokenSparkline(null).count, 0);
  const one = tokenSparkline([50], { width: 100, height: 30, pad: 2 });
  assert.equal(one.points, "2,2 2,2", "one value is a flat line, not nothing");
  const zeros = tokenSparkline([0, 0], { width: 100, height: 30, pad: 2 });
  assert.equal(zeros.points, "2,28 98,28", "all zero: a flat line on the floor (no divide by zero)");
  assert.equal(tokenSparkline(["x", -5, 10]).count, 3, "bad values count as 0");
});

test("token board rows keep the model id, so the reader card can color each AI", () => {
  const b = tokenBoard({ "deepseek:chat": { inTok: 10, outTok: 5, cost: 0.001 } });
  assert.equal(b.rows[0].id, "deepseek:chat");
  assert.equal(b.rows[0].cost, 0.001);
});

// ---------- the whiteboard ----------

test("the whiteboard plan: a done count, up to 4 lines around the task being worked on", () => {
  const tasks = [1, 2, 3, 4, 5, 6].map((n) => ({ n, title: `Task number ${n}`, state: n < 4 ? "passed" : n === 4 ? "working" : "todo" }));
  const b = planBoard(tasks, { current: 3 });
  assert.equal(b.title, "PLAN (3 / 6 done)");
  assert.deepEqual(b.lines.map((l) => l.text), ["[x] 3. Task number 3", "[>] 4. Task number 4", "[ ] 5. Task number 5", "[ ] 6. Task number 6"]);
  assert.equal(planBoard(tasks.slice(0, 2)).lines.length, 2);
  assert.equal(planBoard(tasks.map((t) => ({ ...t, state: "passed" }))).title, "PLAN: all done!");
  assert.equal(planBoard(tasks, { finished: true }).title, "PLAN: all done!");
  assert.deepEqual(planBoard([]), { title: "PLAN (0 / 0 done)", lines: [] });
});

test("the board's goal is in mixed case when asked; the default stays capitals", () => {
  assert.deepEqual(whiteboardLines("Plan a trip to Rome", { upper: false }).lines, ["Plan a trip to Rome"]);
  assert.deepEqual(whiteboardLines("Plan a trip to Rome").lines, ["PLAN A TRIP TO ROME"]);
  const four = whiteboardLines("Make a one-page website for a small bakery with the opening hours, a menu with the prices and a map link", { lines: 4, upper: false });
  assert.ok(four.lines.length <= 4);
});

// ---------- pixel fixes that live in the floor plan ----------

test("the towel lies on the couch's near arm (not behind a sitter's head)", () => {
  const towel = OFFICE_NODS.find((n) => n.id === "towel");
  assert.ok(towel.y >= 67 && towel.y <= 70, "on the near arm (y 67..70)");
  for (const s of BREAK_SPOTS.filter((b) => b.pose === "sit" && b.face === "r")) {
    const sx = s.x - s.y, tx = towel.x - towel.y;
    assert.ok(Math.abs(sx - tx) > 6 || towel.y > s.y, `clear of the sitter at ${s.x},${s.y}`);
  }
});

test("the laser sword stands clear of Desk 1 on screen, and every desk can still be reached", () => {
  const sword = OBSTACLES.find((o) => o.x === 65 && o.y === 6);
  assert.ok(sword, "the sword stand is an obstacle");
  const desk1 = DESKS[0];
  const swordScreenX = 67 - 8, deskLeftX = desk1.x - (desk1.y + 12); // screen x = x - y
  assert.ok(swordScreenX < deskLeftX, "left of the desk's nearest corner on screen");
  for (const d of DESKS) {
    const seat = d.face === "f" ? { x: d.x + 12, y: d.y - 4 } : { x: d.x + 12, y: d.y + 16 };
    const pts = route(DOOR, seat);
    assert.ok(pts.length > 2 && pts.slice(1, -1).every(walkable), `a way to the desk at ${d.x},${d.y}`);
  }
});

// ---------- the Brain annex ----------

test("the annex uses the project's real folder, not one made from its name", () => {
  const paths = ["projects/flood-map/README.md", "projects/flood-map-2/README.md", "projects/flood-map-2/plan.md", "map.md"];
  assert.deepEqual(annexNotes(paths, "Flood map", "flood-map-2"), ["projects/flood-map-2/README.md", "projects/flood-map-2/plan.md", "map.md"]);
  assert.ok(annexNotes(paths, "Flood map").includes("projects/flood-map/README.md"), "the name still works when there's no folder");
  assert.deepEqual(annexNotes([], "X", "x"), []);
});

test("the Core is never the note cut off when there are more than 40", () => {
  const many = Array.from({ length: 60 }, (_, i) => `projects/big/n${String(i).padStart(2, "0")}.md`);
  const got = annexNotes([...many, "map.md"], "Big", "big");
  assert.equal(got.length, 40);
  assert.ok(got.includes("map.md"));
});

test("short labels for the Core and the key notes; others stay unlabeled", () => {
  assert.equal(annexLabel("map.md"), "Core");
  assert.equal(annexLabel("me/agent-rules.md"), "rules");
  assert.equal(annexLabel("corrections.md"), "corrections");
  assert.equal(annexLabel("projects/flood/README.md", "flood"), "brief");
  assert.equal(annexLabel("projects/flood/README.md", "other"), null);
  assert.equal(annexLabel("assets/blues.md"), null);
});

test("every note or cluster with no path to the Core gets one spoke; a map without the Core gets none", () => {
  const paths = ["map.md", "a.md", "b.md", "c.md"];
  assert.deepEqual(hubSpokes(paths, [{ from: "a.md", to: "b.md" }]), ["a.md", "c.md"]); // the a-b cluster (the brief and its notes) is tied to the Core
  assert.deepEqual(hubSpokes(paths, [{ from: "a.md", to: "b.md" }, { from: "b.md", to: "map.md" }]), ["c.md"]);
  assert.deepEqual(hubSpokes(["a.md", "b.md"], []), []);
});

test("labels don't sit on each other or on dots, and stay inside the map", () => {
  const items = [{ x: 100, y: 100, r: 5, text: "Core" }, { x: 150, y: 100, r: 4, text: "rules" }, { x: 355, y: 50, r: 4, text: "corrections" }];
  const out = placeLabels(items, { width: 360, height: 260 });
  assert.equal(out[0].anchor, "start", "the Core's label goes right of it");
  assert.equal(out.find((l) => l.text === "corrections").anchor, "end", "at the right edge it goes left");
  const boxes = out.map((l) => ({ x0: l.anchor === "start" ? l.x : l.anchor === "end" ? l.x - l.text.length * 5.4 : l.x - (l.text.length * 5.4) / 2, y: l.y }));
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(Math.abs(boxes[i].y - boxes[j].y) >= 10 || Math.abs(boxes[i].x0 - boxes[j].x0) > 20, "no two labels on one spot");
  assert.deepEqual(placeLabels([]), []);
  assert.equal(placeLabels([{ x: 2, y: 2, r: 30, text: "nowhere to go" }], { width: 40, height: 40 }).length, 0, "no room: left out");
});

test("the live line says who did what with which notes", () => {
  assert.equal(liveLine({ direction: "pull", seat: "Builder", paths: ["README.md", "corrections.md", "me/agent-rules.md"] }), "Builder is reading 3 notes: README.md, corrections.md...");
  assert.equal(liveLine({ direction: "write", seat: "Lead", paths: ["learnings.md"] }), "Lead saved a new note: learnings.md");
  assert.equal(liveLine({ direction: "pull", seat: "Reviewer", paths: [] }), "Reviewer is reading");
});
