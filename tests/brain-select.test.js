import { test } from "node:test";
import assert from "node:assert/strict";
import { pickedTargets, notesCovered } from "../src/lib/brain/select.js";

test("picked notes inside a picked folder are left to the folder", () => {
  const { targets } = pickedTargets(["trips/", "trips/rome.md", "ideas/a.md"]);
  assert.deepEqual(targets.sort(), ["ideas/a.md", "trips/"]);
});

test("a folder inside a picked folder is left out too", () => {
  const { targets } = pickedTargets(["projects/", "projects/old/", "projects/old/README.md"]);
  assert.deepEqual(targets, ["projects/"]);
});

test("protected notes and folders are kept and reported", () => {
  const isProtected = (p) => p === "map.md" || p === "projects";
  const { targets, kept } = pickedTargets(["map.md", "projects/", "notes/x.md"], isProtected);
  assert.deepEqual(targets, ["notes/x.md"]);
  assert.deepEqual(kept.sort(), ["map.md", "projects/"]);
});

test("deeper paths come first and duplicates count once", () => {
  const { targets } = pickedTargets(["a.md", "x/y/z.md", "a.md", "b/"]);
  assert.deepEqual(targets, ["x/y/z.md", "a.md", "b/"]);
});

test("notesCovered counts picked notes and the notes inside picked folders", () => {
  const files = [{ path: "a.md" }, { path: "trips/rome.md" }, { path: "trips/paris.md" }, { path: "other.md" }];
  assert.equal(notesCovered(["a.md", "trips/"], files), 3);
  assert.equal(notesCovered([], files), 0);
});
