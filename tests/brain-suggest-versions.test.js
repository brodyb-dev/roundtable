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
  assert.deepEqual(takeSuggestions("No tags here."), { text: "No tags here.", suggestions: [], leftOut: 0 });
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

// ---------- Reviewer fixes ----------

test("answers without suggestions are never changed (code keeps its blank lines)", () => {
  const python = "def a():\n    pass\n\n\ndef b():\n    pass\n\n\n";
  assert.equal(takeSuggestions(python).text, python);
});

test("only blocks at the very end are taken; one in the middle (an AI explaining the format) stays", () => {
  const explain = 'You can write:\n<brain-suggest file="learnings.md">- x</brain-suggest>\nand the app queues it.';
  assert.deepEqual(takeSuggestions(explain), { text: explain, suggestions: [], leftOut: 0 });
  const three = 'Done.\n<brain-suggest file="a.md">1</brain-suggest>\n<brain-suggest file="b.md">2</brain-suggest>\n<brain-suggest file="c.md">3</brain-suggest>';
  const r = takeSuggestions(three);
  assert.equal(r.text, "Done.");
  assert.deepEqual(r.suggestions.map((s) => s.file), ["a.md", "b.md"]);
  assert.equal(r.leftOut, 1);
});

test("a cut-off suggestion (Stop, or the answer ran out of room) is removed and never queued", () => {
  const cut = 'The plan is ready.\n\n<brain-suggest file="learnings.md">\n- half a thou';
  assert.deepEqual(takeSuggestions(cut), { text: "The plan is ready.", suggestions: [], leftOut: 0 });
  assert.equal(takeSuggestions("Use the <brain-suggest tag carefully.").text, "Use the <brain-suggest tag carefully.");
});

test("the same suggestion twice (a cached or repeated answer) is queued once", async () => {
  const s = [{ file: "learnings.md", text: "- once" }];
  await queueSuggestions(s, { seat: "Lead" });
  const again = await queueSuggestions(s, { seat: "Lead" });
  assert.equal(again[0].ok, true);
  assert.equal((await loadQueue()).length, 1);
});

test("an old version holding a key isn't kept, but the cleaned note still saves", async () => {
  io.disk.set("me/README.md", "# About me\r\n\r\nkey sk-proj-abcdefghijklmnopqrstuvwx1234\r\n");
  const r = await writeNote("me/README.md", "# About me\n\nNo key now.\n");
  assert.equal(r.ok, true);
  assert.match(r.warning, /wasn't kept as a version/);
  assert.equal((await listVersions("me/README.md")).length, 0);
  assert.match(io.disk.get("me/README.md"), /No key now/);
});
