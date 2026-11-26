// The Brain helper ("Ask an AI" on the Brain page).
import { test } from "node:test";
import assert from "node:assert/strict";
import { helperSystem, takeChanges, helperMessages, MAX_CHANGES, HELPER_BUDGET, STARTERS } from "../src/lib/brain/helper.js";

const FILES = [
  { path: "map.md", text: "# Map\n\nBrody makes GIS maps." },
  { path: "me/README.md", text: "# About me\n\nPlain words, short answers." },
  { path: "learnings.md", text: "# Learnings\n\n- label halos help on imagery" },
  { path: "projects/trip/README.md", text: "# Vacation trip\n\nBudget $500 extra." },
];

test("the helper reads map.md, me/, the selected note and the best matches, and names every note", () => {
  const { system, sent, left } = helperSystem({ files: FILES, question: "How much is my trip budget?", selected: "learnings.md" });
  assert.deepEqual(sent.slice(0, 3), ["map.md", "learnings.md", "me/README.md"]);
  assert.ok(sent.includes("projects/trip/README.md"));
  assert.deepEqual(left, []);
  assert.match(system, /Every note in the Brain \(4\)/);
  assert.match(system, /Budget \$500 extra/);
  assert.match(system, /learnings\.md selected/);
  assert.match(system, /approves every change/);
});

test("notes that don't fit are named, not sent, and key-like notes are mentioned as left out", () => {
  const big = { path: "projects/huge.md", text: "x".repeat(HELPER_BUDGET + 10) };
  const { sent, left, system } = helperSystem({ files: [...FILES, big], question: "hi", blocked: ["me/keys.md"] });
  assert.ok(!sent.includes("projects/huge.md"));
  assert.deepEqual(left, ["projects/huge.md"]);
  assert.match(system, /their text didn't fit\): projects\/huge\.md/);
  assert.match(system, /me\/keys\.md/);
});

test("suggested changes are taken out of the answer, with append as the default", () => {
  const answer = `I tidied it.\n<brain-change file="learnings.md" action="replace">\n# Learnings\n\n## Maps\n- label halos help on imagery\n</brain-change>\n<brain-change file="projects/trip/progress.md">\n- 2026-11-26: started\n</brain-change>\n<brain-change file="x.md" action="append">\n\n</brain-change>`;
  const { text, changes, problems } = takeChanges(answer);
  assert.equal(text, "I tidied it.");
  assert.deepEqual(changes.map((c) => [c.file, c.action]), [["learnings.md", "replace"], ["projects/trip/progress.md", "append"]]);
  assert.match(changes[0].text, /^# Learnings/);
  assert.deepEqual(problems, [], "an empty block is just dropped");
});

test("too many, too long, or cut-off changes are refused in plain words", () => {
  const many = Array.from({ length: MAX_CHANGES + 2 }, (_, i) => `<brain-change file="n${i}.md">x</brain-change>`).join("\n");
  const r = takeChanges(many);
  assert.equal(r.changes.length, MAX_CHANGES);
  assert.match(r.problems[0], /More than 6 changes/);
  assert.match(takeChanges(`<brain-change file="a.md">${"y".repeat(9000)}</brain-change>`).problems[0], /too long/);
  const cut = takeChanges('Sure.\n<brain-change file="map.md" action="replace">\n# Map\nhalf');
  assert.equal(cut.text, "Sure.");
  assert.match(cut.problems[0], /stopped part-way through a change to map\.md/);
});

test("the conversation keeps the newest turns, and there are starter requests", () => {
  const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `m${i}` }));
  const msgs = helperMessages(history, "next");
  assert.equal(msgs.length, 9);
  assert.deepEqual(msgs.at(-1), { role: "user", content: "next" });
  assert.ok(STARTERS.length >= 5);
});
