// Tests for loopLayout (src/lib/agentLook.js): where the board's cards go and
// which lines join them, in loop B (v0.99.8). Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { loopLayout, linkWords, arrowStyle, cardTone, roundedPath } from "../src/lib/agentLook.js";

/** n plain steps s1..sn, the last one the loop Reviewer. */
function plan(n) {
  return Array.from({ length: n }, (_, i) => ({ id: `s${i + 1}`, ...(i === n - 1 ? { loopReviewer: true } : {}) }));
}
const spots = (layout) => layout.cells.map((c) => [c.id, c.row, c.col]);

test("4 agents: a clockwise ring like the mockup, the Reviewer bottom-left", () => {
  const layout = loopLayout(plan(4), "s4", 2);
  assert.deepEqual(spots(layout), [["s1", 0, 0], ["s2", 0, 1], ["s3", 1, 1], ["s4", 1, 0]]);
  assert.equal(layout.rows, 2);
});

test("6 agents go down the right and back up the left; 5 leaves one gap on the left", () => {
  assert.deepEqual(spots(loopLayout(plan(6), "s6", 2)), [["s1", 0, 0], ["s2", 0, 1], ["s3", 1, 1], ["s4", 2, 1], ["s5", 2, 0], ["s6", 1, 0]]);
  assert.deepEqual(spots(loopLayout(plan(5), "s5", 2)), [["s1", 0, 0], ["s2", 0, 1], ["s3", 1, 1], ["s4", 2, 1], ["s5", 2, 0]]);
});

test("works for 1 to 8 agents: every card has its own cell, the Reviewer is the last card", () => {
  for (let n = 1; n <= 8; n++) {
    for (const columns of [1, 2]) {
      const layout = loopLayout(plan(n), `s${n}`, columns);
      const keys = layout.cells.map((c) => `${c.row},${c.col}`);
      assert.equal(new Set(keys).size, n, `${n} cards, ${columns} columns: no two in one cell`);
      assert.equal(layout.cells.at(-1).id, `s${n}`);
      assert.ok(layout.cells.every((c) => c.col < columns));
    }
  }
});

test("1 column: a straight chain down; 1 agent: one card", () => {
  assert.deepEqual(spots(loopLayout(plan(3), "s3", 1)), [["s1", 0, 0], ["s2", 1, 0], ["s3", 2, 0]]);
  assert.deepEqual(spots(loopLayout(plan(1), "s1", 2)), [["s1", 0, 0]]);
});

test("the lines: Manager -> first, the chain, a dashed line into the Reviewer, the return line to the Manager", () => {
  assert.deepEqual(loopLayout(plan(4), "s4", 2).edges, [
    { from: "manager", to: "s1", kind: "handoff" },
    { from: "s1", to: "s2", kind: "handoff" },
    { from: "s2", to: "s3", kind: "handoff" },
    { from: "s3", to: "s4", kind: "review" },
    { from: "s4", to: "manager", kind: "return" },
  ]);
});

test("every chain line in the ring joins neighbouring cells (no line crosses a card)", () => {
  for (let n = 2; n <= 8; n++) {
    const { cells, edges } = loopLayout(plan(n), `s${n}`, 2);
    const at = new Map(cells.map((c) => [c.id, c]));
    for (const e of edges.filter((x) => x.from !== "manager" && x.to !== "manager")) {
      const a = at.get(e.from);
      const b = at.get(e.to);
      const near = Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1;
      assert.ok(near, `${n} cards: ${e.from} -> ${e.to}`);
    }
  }
});

test("the fix line (dashed) is drawn only once the Reviewer sent an agent back", () => {
  assert.equal(loopLayout(plan(4), "s4", 2).edges.filter((e) => e.kind === "feedback").length, 0);
  const fixed = loopLayout(plan(4), "s4", 2, { fixedStepId: "s1" }).edges.filter((e) => e.kind === "feedback");
  assert.deepEqual(fixed, [{ from: "s4", to: "s1", kind: "feedback", used: true }]);
  // Not to itself, nor to a step that isn't on the board.
  assert.equal(loopLayout(plan(4), "s4", 2, { fixedStepId: "s4" }).edges.filter((e) => e.kind === "feedback").length, 0);
  assert.equal(loopLayout(plan(4), "s4", 2, { fixedStepId: "gone" }).edges.filter((e) => e.kind === "feedback").length, 0);
});

test("no Reviewer: still a ring and a return line, no dashed lines", () => {
  const { edges } = loopLayout([{ id: "a" }, { id: "b" }], null, 2);
  assert.deepEqual(edges.map((e) => e.kind), ["handoff", "handoff", "return"]);
  assert.deepEqual(loopLayout([], null, 2), { cells: [], rows: 0, edges: [] });
});

test("older plans (v0.99.6-0.99.7) with 'checks' still draw their review and feedback lines", () => {
  const steps = [{ id: "a", revisedAfterReview: true }, { id: "b" }, { id: "c", checks: "a" }, { id: "d" }];
  const { edges } = loopLayout(steps, null, 2);
  assert.deepEqual(edges.find((e) => e.to === "c"), { from: "b", to: "c", kind: "review" });
  assert.deepEqual(edges.find((e) => e.kind === "feedback"), { from: "c", to: "a", kind: "feedback", used: true });
  // A "checks" that points to a later or missing step draws nothing extra.
  const odd = loopLayout([{ id: "a", checks: "b" }, { id: "b", checks: "gone" }], null, 2).edges;
  assert.deepEqual(odd.map((e) => e.kind), ["handoff", "handoff", "return"]);
});

test("linkWords: the cards say the lines in words, including the return and the fix", () => {
  const { edges } = loopLayout(plan(4), "s4", 2, { fixedStepId: "s1" });
  const name = (id) => ({ manager: "Manager", s1: "Researcher", s2: "Software Engineer", s3: "Career Strategist", s4: "Reviewer" })[id];
  assert.equal(linkWords("s1", edges, name), "Gets work from Manager · Hands off to Software Engineer · Sent back for a fix by Reviewer");
  assert.equal(linkWords("s4", edges, name), "Gets work from Career Strategist · Hands back to the Manager · Sent Researcher back for a fix");
});

test("the return line: solid, blue only while the Manager writes the final answer", () => {
  assert.deepEqual(arrowStyle("return", "running"), { color: "active", dashed: false });
  assert.deepEqual(arrowStyle("return", ""), { color: "idle", dashed: false });
});

test("the Reviewer's pills: Passed, or Asked for a fix", () => {
  assert.equal(cardTone("done", "pass").pill.text, "Passed");
  assert.equal(cardTone("done", "fix").pill.text, "Asked for a fix");
  assert.equal(cardTone("ready").pill.text, "Ready");
});

// v0.99.9: board lines get rounded corners instead of sharp 90° turns.

test("roundedPath: a straight line stays straight (no curves)", () => {
  assert.equal(roundedPath([[0, 0], [100, 0]]), "M 0 0 L 100 0");
});

test("roundedPath: each corner becomes a curve that starts and ends 12px from it", () => {
  const d = roundedPath([[0, 0], [100, 0], [100, 80]]);
  assert.equal(d, "M 0 0 L 88 0 Q 100 0, 100 12 L 100 80");
});

test("roundedPath: a short leg shrinks the curve so two corners never overlap", () => {
  const d = roundedPath([[0, 0], [50, 0], [50, 10], [100, 10]]);
  // The middle leg is 10px long, so each corner may use only 5px of it.
  assert.equal(d, "M 0 0 L 45 0 Q 50 0, 50 5 Q 50 10, 55 10 L 100 10");
});

test("roundedPath: a zero-length leg gives no NaN and keeps the corner sharp", () => {
  const d = roundedPath([[0, 0], [0, 0], [10, 0]]);
  assert.ok(!d.includes("NaN"), d);
  assert.equal(d, "M 0 0 L 10 0");
});

test("roundedPath: every path ends in a straight piece, so the arrowhead points along it", () => {
  const d = roundedPath([[0, 0], [100, 0], [100, 30]]);
  assert.match(d, / L 100 30$/);
});
