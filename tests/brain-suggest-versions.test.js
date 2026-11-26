// The AIs suggest Brain changes on their own (they wait for Approve), and every
// change keeps the note's earlier version so it can be put back.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { set } from "../src/lib/storage.js";
import { state } from "../src/state.js";
import { takeSuggestions, SUGGEST_HOW, MAX_SUGGESTIONS } from "../src/lib/brain/suggest.js";
import { systemWithBrain, promptPicture } from "../src/lib/brain/context.js";
import { changelogLine } from "../src/lib/brain/changelog.js";
import { setBrainIO, memoryIO, queueSuggestions, loadQueue, writeNote, listVersions, readVersion, restoreVersion, approveChange, openNote } from "../src/lib/brain/store.js";

let io;
beforeEach(async () => {
  io = memoryIO();
  setBrainIO(io);
  await set("brainQueue", []);
  state.apiKeys = {};
  state.settings.brainInPrompts = true;
});

test("suggestions are taken out of the answer, at most two", () => {
  const answer = `Here is the plan.\n\n<brain-suggest file="learnings.md">\n- Short menus sell better.\n</brain-suggest>\n<brain-suggest file='projects/bakery/progress.md'>- Menu page drafted.</brain-suggest>\n<brain-suggest file="x.md">third</brain-suggest>`;
  const { text, suggestions } = takeSuggestions(answer);
  assert.equal(text, "Here is the plan.");
  assert.equal(suggestions.length, MAX_SUGGESTIONS);
  assert.deepEqual(suggestions[0], { file: "learnings.md", text: "- Short menus sell better." });
  assert.equal(suggestions[1].file, "projects/bakery/progress.md");
  assert.deepEqual(takeSuggestions("No tags here."), { text: "No tags here.", suggestions: [] });
  assert.deepEqual(takeSuggestions('<brain-suggest file="a.md">   </brain-suggest>Done').suggestions, []);
});

test("the AIs are only told how to suggest when the Brain is on, and it's counted in What it saw", () => {
  assert.ok(systemWithBrain("You are the Lead.", [], { suggest: true }).includes("<brain-suggest"));
  assert.ok(!systemWithBrain("You are the Lead.", []).includes("<brain-suggest"));
  const saw = promptPicture({ notes: [], question: "hi", suggest: true });
  assert.equal(saw.parts.find((p) => p.kind === "brain").tokens, Math.ceil(SUGGEST_HOW.length / 4));
});

test("an AI's suggestion goes to the review queue, never straight into the note", async () => {
  const before = io.disk.get("learnings.md");
  const results = await queueSuggestions(
    [
      { file: "learnings.md", text: "- Label halos help on imagery." },
      { file: "../escape.md", text: "x" },
      { file: "corrections.md", text: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789" },
    ],
    { seat: "Researcher (DeepSeek)", modelId: "deepseek-chat" },
  );
  assert.deepEqual(results.map((r) => r.ok), [true, false, false]);
  assert.match(results[2].error, /Keys and passwords/);
  assert.equal(io.disk.get("learnings.md"), before);
  const queue = await loadQueue();
  assert.equal(queue.length, 1);
  assert.equal(queue[0].seat, "Researcher (DeepSeek)");
  await approveChange(queue[0].id);
  assert.match(io.disk.get("learnings.md"), /Label halos help on imagery/);
});

test("every change keeps the earlier version, and putting one back can itself be undone", async () => {
  await writeNote("me/README.md", "# About me\n\nVersion two.\n");
  await writeNote("me/README.md", "# About me\n\nVersion three.\n");
  const versions = await listVersions("me/README.md");
  assert.equal(versions.length, 2);
  assert.match(await readVersion("me/README.md", versions[0].id), /Version two/);
  assert.match(await readVersion("me/README.md", versions[1].id), /Your preferences/, "the starter text is kept too");
  assert.ok(versions[0].at instanceof Date);

  const now = await openNote("me/README.md");
  const r = await restoreVersion("me/README.md", versions[0].id, { expect: now.text });
  assert.equal(r.ok, true);
  assert.equal(io.disk.get("me/README.md"), "# About me\r\n\r\nVersion two.\r\n");
  const after = await listVersions("me/README.md");
  assert.equal(after.length, 3);
  assert.match(await readVersion("me/README.md", after[0].id), /Version three/, "the replaced text is kept, so the restore can be undone");
  assert.match(io.disk.get("changelog.md"), /me\/README\.md \| put an earlier version back by You/);
});

test("putting a version back is refused if the note changed in Notepad meanwhile", async () => {
  await writeNote("learnings.md", "# Learnings\n\nTwo.\n");
  const [v] = await listVersions("learnings.md");
  const opened = await openNote("learnings.md");
  io.disk.set("learnings.md", "# Learnings\r\n\r\nNotepad edit.\r\n");
  const r = await restoreVersion("learnings.md", v.id, { expect: opened.text });
  assert.equal(r.ok, false);
  assert.match(io.disk.get("learnings.md"), /Notepad edit/);
});

test("no version is made when nothing changed, or for a brand new note", async () => {
  const same = (await openNote("map.md")).text;
  await writeNote("map.md", same);
  assert.equal((await listVersions("map.md")).length, 0);
  await writeNote("projects/new.md", "# New\n", { action: "create" });
  assert.equal((await listVersions("projects/new.md")).length, 0);
});

test("if the earlier version can't be kept, the note isn't changed", async () => {
  io.saveVersion = async () => {
    throw new Error("disk full");
  };
  const before = io.disk.get("map.md");
  const r = await writeNote("map.md", "# Map\n\nNew.\n");
  assert.equal(r.ok, false);
  assert.match(r.error, /earlier version of map\.md couldn't be kept/);
  assert.equal(io.disk.get("map.md"), before);
});

test("the restore changelog line reads plainly", () => {
  assert.match(changelogLine({ file: "a.md", action: "restore", at: new Date(2026, 10, 25, 9, 5) }), /\| a\.md \| put an earlier version back by You \| approved by you$/);
});
