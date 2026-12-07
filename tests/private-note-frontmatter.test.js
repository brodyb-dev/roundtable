// A note that says "private: true" in its first lines must stay private even when it also
// has a YAML frontmatter block that doesn't mention private (regression from 4b91adf).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hasPrivateFrontmatter } from "../src/lib/brain/frontmatter.js";
import { isPrivateNote } from "../src/lib/brain/store.js";

test("private: true in the first lines still counts when the note has other frontmatter", () => {
  const text = "---\ntags: x\n---\nprivate: true\n\nSecret notes.";
  assert.equal(hasPrivateFrontmatter(text), true);
  assert.equal(isPrivateNote("notes/a.md", text), true);
});

test("private: true inside frontmatter counts, even past line 5", () => {
  assert.equal(hasPrivateFrontmatter("---\ntitle: a\ntags: b\nsummary: c\nstatus: d\naliases: e\nprivate: yes\n---\nBody"), true);
});

test("plain Markdown with private: true in the first 5 lines counts", () => {
  assert.equal(hasPrivateFrontmatter("# Title\nprivate: true\nBody"), true);
});

test("notes without a private marker are not private", () => {
  assert.equal(hasPrivateFrontmatter("---\ntags: x\n---\nJust a note."), false);
  assert.equal(hasPrivateFrontmatter("# Title\nBody\n\n\n\n\nprivate: true"), false); // past line 5, no frontmatter
  assert.equal(isPrivateNote("notes/a.md", "Hello"), false);
});

test("anything in a private/ folder is private", () => {
  assert.equal(isPrivateNote("private/a.md", "Hello"), true);
  assert.equal(isPrivateNote("work/private/a.md", "Hello"), true);
});
