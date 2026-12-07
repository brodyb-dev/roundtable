// The agent office on the Team board: the floor plan, walking routes, who sits where,
// shirt colors, what each seat is doing, hand-offs, notes and "while you were away".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  DESKS, seatOfDesk, standOfDesk, LEAD, BREAK_SPOTS, DOOR, TRAY_STAND, route, along, pathLength, walkable, roomOf, seatPlaces,
  aiFamily, AI_COLORS, lookFor, seatActivity, runSnapshot, handoffs, deskNotes, awaySummary,
} from "../src/lib/workspace/office.js";
import { pendingNotes, intake, runPlan } from "../src/lib/workspace/loop.js";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";

const SEATS = [
  { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
  { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  { role: "reviewer", name: "Reviewer", modelId: "api:openai/gpt-6.1-terra" },
  { role: "researcher", name: "Researcher", modelId: "deepseek-chat" },
];

test("office: every desk, the Lead's chair, each break spot, the door and the tray can be reached from every other", () => {
  const spots = [...DESKS.map(seatOfDesk), ...DESKS.map(standOfDesk), LEAD.seat, ...BREAK_SPOTS, DOOR, TRAY_STAND];
  for (const a of spots) for (const b of spots) {
    const pts = route(a, b);
    assert.ok(pts.length > 2 || Math.hypot(a.x - b.x, a.y - b.y) < 12, `a route from ${JSON.stringify(a)} to ${JSON.stringify(b)}`);
    // every bend of the route is a spot someone can stand on (not inside furniture or a wall)
    for (const p of pts.slice(1, -1)) assert.ok(walkable(p), `route point ${JSON.stringify(p)} is walkable`);
  }
});

test("office: walking between rooms goes through the doorways, never through a glass wall", () => {
  const pts = route(BREAK_SPOTS[0], seatOfDesk(DESKS[0]));
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if ((a.x < 190) !== (b.x < 190)) {
      const y = a.y + ((190 - a.x) / (b.x - a.x)) * (b.y - a.y);
      assert.ok(y >= 96 && y <= 126, `crosses the break room wall at y ${y.toFixed(1)}, inside the doorway (98 to 124)`);
    }
  }
  const lead = route(LEAD.seat, BREAK_SPOTS[1]);
  const out = lead.findIndex((p, i) => i > 0 && lead[i - 1].x < 64 && p.x >= 64);
  const [a, b] = [lead[out - 1], lead[out]];
  const y = a.y + ((64 - a.x) / (b.x - a.x)) * (b.y - a.y);
  assert.ok(y >= 34 && y <= 56, `the Lead leaves its office through its doorway (crosses at y ${y.toFixed(1)})`);
  assert.equal(roomOf(LEAD.seat), 0);
  assert.equal(roomOf(BREAK_SPOTS[0]), 2);
});

test("office: along() moves smoothly from the start to the end of a route", () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
  assert.equal(pathLength(pts), 20);
  assert.deepEqual(along(pts, 0), { x: 0, y: 0 });
  assert.deepEqual(along(pts, 0.5), { x: 10, y: 0 });
  assert.deepEqual(along(pts, 1), { x: 10, y: 10 });
});

test("office: the Lead gets the glass office, up to 8 others get desks, more are counted as extra", () => {
  const { places, extra } = seatPlaces(SEATS);
  assert.ok(places.lead.lead);
  assert.ok(places.builder.desk && places.reviewer.desk && places.researcher.desk);
  assert.equal(new Set([places.builder.desk, places.reviewer.desk, places.researcher.desk]).size, 3, "each seat its own desk");
  assert.equal(extra, 0);
  const many = [SEATS[0], ...Array.from({ length: 10 }, (_, i) => ({ role: "builder", key: `builder-${i}`, name: `Builder ${i}`, modelId: "x" }))];
  const big = seatPlaces(many);
  assert.equal(Object.keys(big.places).length, 9);
  assert.equal(big.extra, 2);
});

test("office: a shirt shows which AI a seat uses", () => {
  assert.equal(aiFamily("claude-opus-5-5"), "claude");
  assert.equal(aiFamily("sub:claude-code@claude-opus-5-5"), "claude");
  assert.equal(aiFamily("api:openai/gpt-6.1-terra"), "openai");
  assert.equal(aiFamily("deepseek-v4-pro"), "deepseek");
  assert.equal(aiFamily("api:gemini/gemini-3-pro"), "gemini");
  assert.equal(aiFamily("ollama:qwen3:8b"), "local");
  assert.equal(aiFamily(""), "other");
  assert.equal(lookFor(SEATS[1]).color, AI_COLORS.claude);
  assert.equal(lookFor(SEATS[0]).look, "suit", "the Lead wears a suit");
  assert.deepEqual(lookFor(SEATS[2]), lookFor({ ...SEATS[2] }), "the same seat always looks the same");
});

test("office: working seats are at their desk, idle ones in the break room, the Lead always in its office", () => {
  const project = { seats: SEATS, run: { status: "running", taskIndex: 0, plan: { tasks: [{ n: 1, title: "Page", seat: "builder", state: "working", checks: [] }, { n: 2, title: "Fonts", seat: "researcher", state: "todo", checks: [] }] } } };
  let a = seatActivity(project);
  assert.equal(a.builder.status, "working");
  assert.ok(a.builder.atWork);
  assert.ok(!a.researcher.atWork, "waiting for its task: in the break room");
  assert.ok(a.lead.atWork);
  project.run.plan.tasks[0].state = "review";
  a = seatActivity(project);
  assert.equal(a.reviewer.status, "checking");
  assert.ok(!a.builder.atWork);
  assert.equal(seatActivity(project, { busy: true, liveSeat: "Researcher" }).researcher.status, "answering");
});

test("office: hand-offs follow the run: the Lead hands out a task, the seat takes it to the checker, a fix flies back as a plane", () => {
  const run = { status: "running", plan: { tasks: [{ n: 1, title: "Write the page", seat: "builder", state: "todo" }, { n: 2, title: "Fonts", seat: "researcher", state: "todo" }] } };
  const s0 = runSnapshot(run);
  run.plan.tasks[0].state = "working";
  const s1 = runSnapshot(run);
  assert.deepEqual(handoffs(s0, s1, "lead"), [{ from: "lead", to: "builder", kind: "paper", label: "Task 1: Write the page" }]);
  run.plan.tasks[0].state = "review";
  const s2 = runSnapshot(run);
  assert.deepEqual(handoffs(s1, s2, "lead"), [{ from: "builder", to: "reviewer", kind: "paper", label: "Task 1: please check" }]);
  run.plan.tasks[0].state = "working";
  const s3 = runSnapshot(run);
  assert.equal(handoffs(s2, s3, "lead")[0].kind, "plane");
  run.plan.tasks[0].state = "passed";
  run.plan.tasks[1].state = "working";
  const s4 = runSnapshot(run);
  assert.equal(handoffs(s3, s4, "lead").find((h) => h.to === "researcher").from, "builder", "the next task comes from the seat that just finished");
  run.plan.tasks[1].state = "passed";
  run.status = "done";
  assert.deepEqual(handoffs(s4, runSnapshot(run), "lead").at(-1), { from: "reviewer", to: "lead", kind: "paper", label: "All tasks done" });
  assert.deepEqual(handoffs(null, s4, "lead"), [], "nothing is replayed when the office first opens");
});

test("office: notes the person dropped show on that seat's desk (the newest one); old @chats don't", () => {
  const notes = deskNotes([
    { from: "you", kind: "chat", to: "Builder", text: "@Builder make the title bigger", id: "a", viaOffice: true, at: "t1" },
    { from: "you", kind: "note", to: "Reviewer", text: "check it on a phone too", id: "b" },
    { from: "you", kind: "note", to: "Builder", text: "and use the blue logo", id: "c", readAt: "2026-11-29T10:00:00Z" },
    { from: "you", kind: "chat", to: "Researcher", text: "@Researcher typed in the box", id: "e" },
    { from: "builder", kind: "work", text: "done", id: "d" },
  ]);
  assert.equal(notes.Builder.text, "and use the blue logo");
  assert.equal(notes.Builder.readAt, "2026-11-29T10:00:00Z");
  assert.equal(notes.Reviewer.text, "check it on a phone too");
  assert.equal(notes.Reviewer.readAt, null, "not read yet");
  assert.equal(notes.Researcher, undefined, "an @seat chat typed in the box is not a desk note");
  const asked = [{ from: "you", kind: "chat", to: "Builder", text: "@Builder hi", id: "x", viaOffice: true, at: "t2" }];
  assert.equal(deskNotes(asked).Builder.text, "hi");
  assert.equal(deskNotes(asked).Builder.readAt, null, "not read until the Builder answers");
  assert.equal(deskNotes([...asked, { from: "builder", seat: "Builder", kind: "chat", text: "Hello", at: "t3" }]).Builder.readAt, "t3", "read when it answers");
});

test("office: in a two-Builder comparison both Builders are at work", () => {
  const seats = [...SEATS, { role: "builder", key: "builder-2", name: "Builder 2", modelId: "deepseek-chat" }];
  const project = { seats, run: { status: "running", taskIndex: 0, plan: { tasks: [{ n: 1, title: "Page", seat: "builder", compareWith: "builder-2", state: "working", checks: [] }] } } };
  const a = seatActivity(project);
  assert.ok(a.builder.atWork && a["builder-2"].atWork);
});

test("office: 'while you were away' sums up what changed", () => {
  assert.equal(awaySummary({ passed: 0, notesRead: 0, approvals: 0, spent: 0.01, status: "running" }, { passed: 2, notesRead: 1, approvals: 1, spent: 0.016, status: "done" }), "2 tasks passed · 1 note read · 1 approval waiting · the result is ready · $0.006 spent");
  assert.equal(awaySummary({ passed: 1, spent: 0 }, { passed: 1, spent: 0 }), "");
});

// ----- notes reach the seat during a run -----
beforeEach(() => setProjectIO(memoryIO()));

test("office notes: a note dropped while the team works reaches that seat's next prompt once, then counts as read", async () => {
  const project = await createProject({ name: "Notes", kind: "website", goal: "A one-page site", seats: structuredClone(SEATS) });
  project.messages.push({ id: "n1", from: "you", kind: "note", to: "Builder", text: "Use the blue logo", at: "now" });
  project.messages.push({ id: "n2", from: "you", kind: "note", to: "Reviewer", text: "Check it on a phone too", at: "now" });
  const prompts = [];
  const ask = async ({ seat, prompt, kind }) => {
    prompts.push({ role: seat.role, kind, prompt });
    if (seat.role === "lead" && kind === "plan") return { text: JSON.stringify({ summary: "x", tasks: [{ title: "Write the page", seat: "builder", checks: ["has a heading"] }, { title: "Style it", seat: "builder", checks: ["has a font"] }] }) };
    if (seat.role === "reviewer") return { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "Good." }) };
    if (seat.role === "builder") return { text: 'Done.\n<rt-file path="index.html">\n<h1>Hi</h1>\n</rt-file>' };
    return { text: "Summary." };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), queueSuggestions: async () => [], save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  const builderPrompts = prompts.filter((p) => p.role === "builder");
  assert.match(builderPrompts[0].prompt, /Notes from the person for you[\s\S]*Use the blue logo/);
  assert.doesNotMatch(builderPrompts[1].prompt, /Use the blue logo/, "read once, not repeated on every call");
  assert.match(prompts.find((p) => p.role === "reviewer").prompt, /Check it on a phone too/);
  assert.ok(project.messages.find((m) => m.id === "n1").readAt, "marked as read");
  assert.equal(pendingNotes(project, SEATS[1]).text, "", "nothing left for the Builder");
});

test("office notes: a call that fails keeps the note for the next try, and talking to the seat delivers it", async () => {
  const project = await createProject({ name: "Notes 2", kind: "website", goal: "A one-page site", seats: structuredClone(SEATS) });
  project.messages.push({ id: "n1", from: "you", kind: "note", to: "Builder", text: "Use the blue logo", at: "now" });
  let fail = true;
  const prompts = [];
  const ask = async ({ seat, prompt, kind }) => {
    prompts.push({ role: seat.role, prompt });
    if (seat.role === "lead" && kind === "plan") return { text: JSON.stringify({ summary: "x", tasks: [{ title: "Write the page", seat: "builder", checks: ["has a heading"] }] }) };
    if (seat.role === "builder" && fail) { fail = false; throw new Error("network down"); }
    if (seat.role === "reviewer") return { text: JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "Good." }) };
    return { text: "OK." };
  };
  const deps = { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), queueSuggestions: async () => [], save: (p) => saveProject(p) };
  await intake(project, deps);
  await runPlan(project, deps);
  assert.ok(!project.messages.find((m) => m.id === "n1").readAt, "the failed call didn't use up the note");
  const { messageSeat } = await import("../src/lib/workspace/loop.js");
  await messageSeat(project, deps, project.seats.find((s) => s.role === "builder"), "How is it going?", { viaOffice: true });
  assert.match(prompts.at(-1).prompt, /Use the blue logo/, "talking to the seat brings the waiting note along");
  assert.ok(project.messages.find((m) => m.id === "n1").readAt);
  assert.ok(project.messages.at(-2).viaOffice, "a note sent from the office is marked as such");
});

// ---------- 2026-11-29: solid walls and the whiteboard ----------
import { WALLS, hiddenBehind, whiteboardLines } from "../src/lib/workspace/office.js";

test("a person right behind the kitchen wall is hidden; one in front of it or in the doorway isn't", () => {
  const wall = WALLS.find((w) => w.id === "kitchen");
  assert.equal(hiddenBehind(wall, { x: 180, y: 40 }), true, "on the team floor, just behind the wall");
  assert.equal(hiddenBehind(wall, { x: 210, y: 40 }), false, "in the kitchen, in front of the wall");
  assert.equal(hiddenBehind(wall, { x: 80, y: 100 }), false, "far away on the team floor");
  assert.equal(hiddenBehind(wall, null), false);
});

test("the Lead at their desk isn't hidden by the office's own walls", () => {
  for (const w of WALLS.filter((x) => x.id.startsWith("lead"))) assert.equal(hiddenBehind(w, LEAD.seat), false, w.id);
});

test("the whiteboard fits a normal goal, drops small words for a longer one, and cuts a very long one", () => {
  const short = whiteboardLines("Plan a trip to Rome");
  assert.equal(short.fits, true);
  assert.deepEqual(short.lines, ["PLAN A TRIP TO ROME"]);
  const longer = whiteboardLines("Make a one-page website for a small bakery with the opening hours, a menu with the prices and a map link for the shop and a contact form");
  assert.ok(longer.lines.length <= 6 && longer.lines.every((l) => l.length <= 24));
  const huge = whiteboardLines("word ".repeat(200));
  assert.equal(huge.fits, false);
  assert.ok(huge.lines.at(-1).endsWith("..."));
  assert.deepEqual(whiteboardLines(""), { lines: [], fits: true });
});

import { officePhrase, guestPhrase, OFFICE_PHRASES } from "../src/lib/workspace/office.js";

test("small talk: a phrase that fits what the seat is doing, from the built-in list", () => {
  assert.ok(OFFICE_PHRASES.run.includes(officePhrase("run", () => 0)));
  assert.equal(officePhrase("run", () => 0.9999), OFFICE_PHRASES.run.at(-1));
  assert.ok(OFFICE_PHRASES.wait.includes(officePhrase("something else", () => 0.5)), "unknown: idle chat");
  for (const list of Object.values(OFFICE_PHRASES)) assert.ok(list.every((p) => p.length <= 32), "short enough for a bubble");
});

import { projectTalk, GUESTS } from "../src/lib/workspace/office.js";

test("office talk about the project comes from its plan; visitors have their own looks and lines", () => {
  const project = { run: { status: "running", taskIndex: 1, results: [{ n: 1, seat: "Researcher", handoff: "Assumed USD." }], plan: { tasks: [{ n: 1, title: "Gather costs", seat: "researcher", state: "passed" }, { n: 2, title: "Build the budget sheet", seat: "builder", state: "working" }] } } };
  const all = new Set([0, 0.3, 0.6, 0.99].map((r) => projectTalk(project, "builder", () => r)));
  assert.ok(all.has("Task 2: Build the budget sheet"));
  assert.ok(all.has("1 of 2 tasks done."));
  assert.equal(projectTalk({ run: null }, "builder"), null);
  assert.equal(GUESTS.length, 3);
  for (const g of GUESTS) assert.ok(g.name && g.look.look);
  assert.ok(OFFICE_PHRASES.guest.length >= 4 && OFFICE_PHRASES.wait.some((p) => /rain|weather|cold|sun/i.test(p)));
});

import { tokenBoard, failedChecks } from "../src/lib/workspace/office.js";

test("token board totals tokens and cost per AI, biggest first; the pile lists failing checks of unfinished tasks", () => {
  const b = tokenBoard({ a: { inTok: 100, outTok: 50, cost: 0.01 }, b: { inTok: 1000, outTok: 500, cost: 0.002 }, c: { inTok: 0, outTok: 0 } }, (id) => id.toUpperCase());
  assert.equal(b.total, 1650);
  assert.equal(b.rows[0].label, "B");
  assert.equal(b.rows.length, 2);
  const p = { run: { plan: { tasks: [
    { n: 1, title: "A", state: "passed", lastReview: [{ check: "x", pass: false }] },
    { n: 2, title: "B", state: "working", lastReview: [{ check: "has a menu", pass: false, why: "missing" }, { check: "ok", pass: true }] },
    { n: 3, title: "C", state: "failed" },
  ] } } };
  assert.deepEqual(failedChecks(p).map((f) => `${f.n}:${f.check}`), ["2:has a menu", "3:Still failing after the last round"]);
  assert.deepEqual(failedChecks({}), []);
});

// ---------- 2026-11-30 (Phase 6): the Brain shelf, the nods, Calm office ----------
import { BRAIN_SHELF, OFFICE_NODS, OBSTACLES as ALL_OBSTACLES, shouldDrawOfficeFrame, nodAt, walkable as canWalk, route as walkRoute, DESKS as ALL_DESKS, DOOR as FRONT_DOOR, seatOfDesk as seatAt, TRAY_STAND as TRAY_SPOT, BREAK_SPOTS as KITCHEN_SPOTS } from "../src/lib/workspace/office.js";

test("the Brain shelf and the weighted cube are furniture people walk around, and every place can still be reached", () => {
  assert.ok(ALL_OBSTACLES.some((o) => o.x === BRAIN_SHELF.x && o.y === BRAIN_SHELF.y), "the shelf is an obstacle");
  assert.ok(ALL_OBSTACLES.some((o) => o.x === 152 && o.y === 134), "the cube is an obstacle");
  const places = [...ALL_DESKS.map(seatAt), TRAY_SPOT, ...KITCHEN_SPOTS.map(({ x, y }) => ({ x, y }))];
  for (const p of places) {
    // route() gives just [from, to] when there's no way, so check the steps in between are real floor.
    const pts = walkRoute(FRONT_DOOR, p);
    assert.ok(pts.length > 2, `a way from the door to ${p.x},${p.y}`);
    assert.ok(pts.slice(1, -1).every(canWalk), `every step to ${p.x},${p.y} is on free floor`);
  }
  assert.equal(canWalk({ x: BRAIN_SHELF.x + 10, y: BRAIN_SHELF.y + 3 }), false, "nobody walks through the shelf");
});

test("every nod has a short hover note in plain words, with no emoji", () => {
  assert.ok(OFFICE_NODS.length >= 5);
  for (const n of OFFICE_NODS) {
    assert.ok(n.tip.length > 10 && n.tip.length < 120, n.id);
    assert.doesNotMatch(n.tip, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u, n.id);
  }
  const P = (x, y, z = 0) => ({ x: x - y, y: (x + y) / 2 - z }); // the office's drawing rule
  const cube = OFFICE_NODS.find((n) => n.id === "cube");
  const at = P(cube.x, cube.y, cube.z);
  assert.equal(nodAt(at.x + 2, at.y - 1, P)?.id, "cube");
  assert.equal(nodAt(-500, -500, P), null);
});

test("Calm office draws about half as many frames; normal is about 15 a second", () => {
  assert.equal(shouldDrawOfficeFrame(1066, 1000), true);
  assert.equal(shouldDrawOfficeFrame(1066, 1000, { calm: true }), false);
  assert.equal(shouldDrawOfficeFrame(1140, 1000, { calm: true }), true);
});

import { lifelineMarks } from "../src/lib/workspace/office.js";

test("Lifeline marks: '?' over the seat that asked, '!' over the one that answered, only for a few seconds", () => {
  const seats = [{ role: "builder", name: "Builder" }, { role: "lead", name: "Lead" }];
  const now = Date.parse("2026-11-30T12:00:10Z");
  const at = (s) => `2026-11-30T12:00:${String(s).padStart(2, "0")}Z`;
  const messages = [
    { kind: "ask", seat: "Builder", at: at(5) },
    { kind: "reply", seat: "Lead", at: at(7) },
    { kind: "work", seat: "Builder", at: at(8) },
  ];
  assert.deepEqual(lifelineMarks(messages, seats, now), [{ key: "builder", mark: "?" }, { key: "lead", mark: "!" }]);
  assert.deepEqual(lifelineMarks(messages, seats, now + 60000), [], "gone after a while");
  assert.deepEqual(lifelineMarks([{ kind: "ask", seat: "Nobody", at: at(9) }], seats, now), []);
});

test("existing seats keep their office look (the longer color lists don't reshuffle them)", async () => {
  const { lookFor } = await import("../src/lib/workspace/office.js");
  const { HAIR_COLORS, SKIN_TONES } = await import("../src/lib/pixelPerson.js");
  for (const role of ["lead", "builder", "reviewer", "researcher", "researcher-2"]) {
    const l = lookFor({ role: role.replace(/-\d+$/, ""), key: role, name: role, modelId: "deepseek-chat" });
    assert.ok(HAIR_COLORS.slice(0, 7).includes(l.hair), `${role} hair from the first 7`);
    assert.ok(SKIN_TONES.slice(0, 7).includes(l.skin), `${role} skin from the first 7`);
  }
});

test("visitors say their own lines; one without lines uses the shared visitor lines", () => {
  const eng = GUESTS.findIndex((g) => g.look.look === "visor"), sheriff = GUESTS.findIndex((g) => g.look.look === "sheriff");
  assert.ok(GUESTS[eng].lines.includes(guestPhrase(eng, () => 0)));
  assert.ok(GUESTS[sheriff].lines.includes(guestPhrase(sheriff, () => 0.99)));
  assert.ok(OFFICE_PHRASES.guest.includes(guestPhrase(GUESTS.findIndex((g) => !g.lines), () => 0)));
});
