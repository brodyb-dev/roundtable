import { test } from "node:test";
import assert from "node:assert/strict";

test("Home card widths: saved, then the old size menu, then defaults; drags snap to columns", async () => {
  const { spanOf, orderCards, spanFromWidth } = await import("../src/ui/todayView.js");
  assert.equal(spanOf("Your tasks", {}), 8);
  assert.equal(spanOf("Calendar", { homeSizes: { Calendar: "l" } }), 8); // carried over from the old menu
  assert.equal(spanOf("Calendar", { homeSpans: { Calendar: 20 } }), 12); // clamped
  assert.equal(spanOf("Calendar", { homeSpans: { Calendar: 1 } }), 3);
  assert.deepEqual(orderCards(["Calendar", "Your tasks", "Weekly review"], ["Weekly review"]), ["Weekly review", "Your tasks", "Calendar"]);
  // a 1200 px grid, 16 px gaps: one column is 85.3 px
  assert.equal(spanFromWidth(589, 1200), 6);
  assert.equal(spanFromWidth(50, 1200), 3);
  assert.equal(spanFromWidth(5000, 1200), 12);
});

test("workspace seats know today's date; a Researcher's result has a notes file; the Reviewer accepts labeled estimates", async () => {
  const { notesPath } = await import("../src/lib/workspace/loop.js");
  const { reviewPrompt, today } = await import("../src/lib/workspace/plan.js");
  assert.equal(notesPath({ n: 1, title: "Compare vacation options & budgets" }), "notes/task-1-compare-vacation-options-budgets.md");
  const r = reviewPrompt({ goal: "Trip", task: { n: 1, title: "x", checks: ["a"] }, files: "", workerText: "" });
  assert.match(r, new RegExp(`Today is ${today()}`));
  assert.match(r, /labeled estimates count/);
});

test("simple mode: life projects start simple, the conversation is carried (newest first kept), answers get a file name", async () => {
  const { modeOf, conversationText, answerFileName } = await import("../src/lib/workspace/loop.js");
  assert.equal(modeOf({ kind: "trip" }), "simple");
  assert.equal(modeOf({ kind: "website" }), "team");
  assert.equal(modeOf({ kind: "trip", mode: "team" }), "team");
  const msgs = [
    { from: "you", kind: "chat", text: "old ".repeat(3000) },
    { from: "helper", seat: "Helper", kind: "answer", text: "Option A, B, C" },
    { from: "app", kind: "note", text: "ignored" },
    { from: "you", kind: "chat", text: "Not Chicago" },
  ];
  const t = conversationText(msgs, 200);
  assert.match(t, /Helper: Option A, B, C\n\nPerson: Not Chicago$/);
  assert.doesNotMatch(t, /ignored/);
  assert.equal(answerFileName("## 3 trip options for 2027\nmore", 2), "notes/2-3-trip-options-for-2027.md");
});

test("a team seat can work as one of the person's Agents", async () => {
  const { withAgent } = await import("../src/lib/workspace/loop.js");
  assert.equal(withAgent("You are the Researcher.", null), "You are the Researcher.");
  assert.match(withAgent("You are the Researcher.", { name: "Travel Planner", instructions: "Plan trips for couples." }), /You are the Researcher\.\n\nYou work as the person's agent "Travel Planner"\. Its instructions: Plan trips for couples\./);
});

test("two Builders can be compared: attempts in their own folders, the checker's pick is read safely", async () => {
  const { attemptFolder, comparePrompt, parseCompare } = await import("../src/lib/workspace/loop.js");
  const { newSeat, seatByKey } = await import("../src/lib/workspace/seats.js");
  const seats = [{ role: "builder", name: "Builder" }];
  const b2 = newSeat(seats, "builder");
  assert.deepEqual([b2.key, b2.name], ["builder-2", "Builder 2"]);
  seats.push(b2);
  assert.equal(seatByKey(seats, "builder-2"), b2);
  assert.equal(seatByKey(seats, "builder").name, "Builder");
  assert.equal(attemptFolder(b2), "attempts/builder-2/");
  const task = { n: 1, title: "Page", checks: ["has a title", "has a button"] };
  assert.match(comparePrompt({ goal: "g", task, files: "", a: { name: "Builder", dir: "attempts/builder/" }, b: { name: "Builder 2", dir: "attempts/builder-2/" } }), /Attempt B: Builder 2, files in attempts\/builder-2\//);
  const v = parseCompare('{"winner":"B","why":"B has both","checks":[{"pass":true},{"pass":true}]}', task);
  assert.equal(v.winner, "B");
  assert.equal(v.pass, true);
  assert.equal(parseCompare("garbled", task).winner, "A");
  assert.equal(parseCompare("garbled", task).pass, false);
});

test("the Lead can't give doing-work to a Reviewer seat", async () => {
  const { parseIntake } = await import("../src/lib/workspace/plan.js");
  const r = parseIntake('{"summary":"s","tasks":[{"title":"Make hello.txt","seat":"reviewer","checker":"builder","checks":["exists"]}]}', ["builder", "reviewer", "researcher"]);
  assert.equal(r.tasks[0].seat, "builder");
  assert.equal(r.tasks[0].checker, "reviewer");
});

test("Home: hidden cards are the saved list, else a calmer default; an empty list shows everything", async () => {
  const { hiddenCards } = await import("../src/ui/todayView.js");
  assert.ok(hiddenCards({}).includes("Weekly review"));
  assert.ok(!hiddenCards({}).includes("Your tasks"));
  assert.deepEqual(hiddenCards({ homeHidden: [] }), []);
  assert.deepEqual(hiddenCards({ homeHidden: ["Calendar"] }), ["Calendar"]);
});

test("Home: moving a card steps over hidden ones", async () => {
  const { movedOrder } = await import("../src/ui/todayView.js");
  const order = ["A", "B", "C", "D"];
  assert.deepEqual(movedOrder(order, "C", -1, ["B"]), ["C", "A", "B", "D"]);
  assert.deepEqual(movedOrder(order, "A", 1, ["B", "C"]), ["B", "C", "D", "A"]);
  assert.equal(movedOrder(order, "A", -1, []), null);
  assert.equal(movedOrder(order, "B", 1, ["C", "D"]), null);
});
