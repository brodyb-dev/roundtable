// Tests for saved comparisons, the Trash and "Export all" (src/lib/items.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TRASH_DAYS,
  liveItems,
  liveChats,
  trashedItems,
  purgeDate,
  expiredTrashIds,
  hasAnswer,
  savedRun,
  compareData,
  compareTitle,
  newCompareEntry,
  comparisonToMarkdown,
  allToMarkdown,
} from "../src/lib/items.js";

const chat = { id: "c1", title: "Chat one", updatedAt: "2026-11-01T10:00:00.000Z" };
const compare = { id: "k1", kind: "compare", title: "Compare one", updatedAt: "2026-11-02T10:00:00.000Z" };
const trashedOld = { id: "t1", title: "Old", updatedAt: "2026-01-01T00:00:00.000Z", trashedAt: "2026-10-01T00:00:00.000Z" };
const trashedNew = { id: "t2", kind: "compare", title: "New", updatedAt: "2026-01-01T00:00:00.000Z", trashedAt: "2026-11-10T00:00:00.000Z" };

test("live and trashed items are kept apart", () => {
  const all = [chat, compare, trashedOld, trashedNew];
  assert.deepEqual(liveItems(all).map((i) => i.id), ["c1", "k1"]);
  assert.deepEqual(liveChats(all).map((i) => i.id), ["c1"]);
  assert.deepEqual(trashedItems(all).map((i) => i.id), ["t2", "t1"]); // most recently trashed first
});

test("items are deleted for good 30 days after they were trashed", () => {
  assert.equal(TRASH_DAYS, 30);
  assert.equal(purgeDate(trashedOld).toISOString(), "2026-10-31T00:00:00.000Z");
  const now = new Date("2026-11-11T00:00:00.000Z");
  assert.deepEqual(expiredTrashIds([chat, trashedOld, trashedNew], now), ["t1"]);
  assert.deepEqual(expiredTrashIds([chat], now), []);
});

test("a comparison is saved only once an AI answered, and keeps picks and thinking", () => {
  assert.equal(hasAnswer([{ status: "error" }, { status: "stopped" }]), false);
  assert.equal(hasAnswer([{ status: "error" }, { status: "done" }]), true);
  const run = savedRun({ modelId: "a", status: "done", text: "hi", stats: { ms: 1 }, picks: ["overall"], thinking: "hmm", error: null });
  assert.deepEqual(run, { modelId: "a", servedBy: "a", status: "done", text: "hi", stats: { ms: 1 }, thinking: "hmm", picks: ["overall"] });
  const failed = savedRun({ modelId: "b", status: "error", text: "", error: { message: "Ollama isn't running.", actionLabel: "Start" } });
  assert.equal(failed.errorMessage, "Ollama isn't running.");
  assert.equal("error" in failed, false); // only the plain message is saved
  const data = compareData({ prompt: "Q", slots: ["a", "b"], runs: [run, failed], qid: "q1" });
  assert.deepEqual(data.slots, ["a", "b"]);
  assert.equal(data.runs.length, 2);
});

test("comparison titles and index entries", () => {
  assert.equal(compareTitle({ prompt: "What is GIS?" }), "What is GIS?");
  assert.match(compareTitle({ prompt: "", files: [{ name: "notes.md" }] }), /notes\.md/);
  assert.equal(compareTitle({}), "Comparison");
  const entry = newCompareEntry({ id: "x1", prompt: "Q?", slots: ["a", "b"], now: new Date("2026-11-11T00:00:00.000Z") });
  assert.equal(entry.kind, "compare");
  assert.deepEqual(entry.modelIds, ["a", "b"]);
  assert.equal(entry.createdAt, "2026-11-11T00:00:00.000Z");
});

test("export: one comparison, and everything newest first", () => {
  const data = { prompt: "Q?", runs: [{ modelId: "a", status: "done", text: "Answer A" }, { modelId: "b", status: "error", text: "" }] };
  const md = comparisonToMarkdown({ title: "Q?" }, data, (id) => id.toUpperCase());
  assert.match(md, /^# Comparison: Q\?/);
  assert.match(md, /## A: A\n\nAnswer A/);
  assert.match(md, /## B: B\n\n_No answer \(error\)\._/);
  const all = allToMarkdown(
    [
      { entry: chat, messages: [{ role: "user", content: "hello" }] },
      { entry: compare, data },
    ],
    (id) => id,
    new Date("2026-11-11T00:00:00.000Z"),
  );
  assert.match(all, /^# Roundtable export\n\n_1 chat and 1 comparison, exported on/);
  assert.ok(all.indexOf("Compare one") < all.indexOf("Chat one"), "newest first");
  assert.match(all, /\n---\n/);
});
