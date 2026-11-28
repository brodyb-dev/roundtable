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
