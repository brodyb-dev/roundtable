// Rework phase 2: the Brain. Proposals wait for Approve, secrets are blocked,
// every change is logged, skills become /commands, Notepad files round-trip,
// and every answer records which notes it used ("What it saw").
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { KEYS, get, set } from "../src/lib/storage.js";
import { state } from "../src/state.js";
import { fromDisk, toDisk } from "../src/lib/brain/text.js";
import { cleanNotePath, slug } from "../src/lib/brain/paths.js";
import { findSecrets } from "../src/lib/brain/secrets.js";
import { propose, applyProposal, diffLines } from "../src/lib/brain/queue.js";
import { changelogLine, recentChanges } from "../src/lib/brain/changelog.js";
import { skillsFrom, expandSkill, matchSkills } from "../src/lib/brain/skills.js";
import { pickNotes, promptPicture, systemWithBrain, brainBlock } from "../src/lib/brain/context.js";
import { layoutMap, findLinks, groupOf, MAX_NODES } from "../src/lib/brain/mapLayout.js";
import { planMigration } from "../src/lib/brain/migrate.js";
import { PROJECT_KINDS, projectFiles, projectFolder } from "../src/lib/brain/projects.js";
import { setBrainIO, memoryIO, proposeChange, approveChange, rejectChange, editChange, loadQueue, writeNote, readNote, openNote, appendToNote, notesFor, loadSkills, migrateOldData } from "../src/lib/brain/store.js";

let io;
beforeEach(async () => {
  io = memoryIO();
  setBrainIO(io);
  await set("brainQueue", []);
  state.apiKeys = {};
  state.settings.brainInPrompts = true;
});

const changelog = () => fromDisk(io.disk.get("changelog.md")).text;

test("the review queue has its own store, and nothing older was dropped", () => {
  assert.ok(KEYS.includes("brainQueue"));
  for (const key of ["notes", "prompts", "insights"]) assert.ok(KEYS.includes(key));
});

// ---------- Done check 1: nothing reaches a file before Approve ----------

test("an AI's proposed change never reaches the note until Approve is clicked", async () => {
  const before = io.disk.get("learnings.md");
  const result = await proposeChange({ file: "learnings.md", text: "Short answers work best for Brody.", seat: "Researcher (DeepSeek)" });
  assert.equal(result.ok, true);
  assert.equal(io.disk.get("learnings.md"), before, "the file must not change on propose");
  assert.equal((await loadQueue()).length, 1);

  await editChange(result.proposal.id, { text: "Short answers work best." });
  assert.equal(io.disk.get("learnings.md"), before, "the file must not change on Edit");

  const approved = await approveChange(result.proposal.id);
  assert.equal(approved.ok, true);
  assert.match(io.disk.get("learnings.md"), /Short answers work best\.\r\n$/);
  assert.equal((await loadQueue()).length, 0);
});

test("Reject drops the proposal and leaves the note alone", async () => {
  const before = io.disk.get("corrections.md");
  const { proposal } = await proposeChange({ file: "corrections.md", text: "Never guess a CRS.", seat: "You" });
  await rejectChange(proposal.id);
  assert.equal(io.disk.get("corrections.md"), before);
  assert.deepEqual(await loadQueue(), []);
  assert.ok(!changelog().includes("corrections.md"), "a rejected change isn't logged as a change");
});

test("a proposal can make a new note, and bad names are refused", async () => {
  const { proposal } = await proposeChange({ file: "projects\\bakery\\goal.md", text: "Sell bread online.", seat: "Lead" });
  assert.equal(proposal.file, "projects/bakery/goal.md");
  await approveChange(proposal.id);
  assert.equal(io.disk.get("projects/bakery/goal.md"), "Sell bread online.\r\n");
  for (const bad of ["../escape.md", "C:/x.md", "/x.md", "notes.txt", ".git/x.md", "a/../b.md", "a:b.md"]) {
    const r = await proposeChange({ file: bad, text: "x", seat: "Lead" });
    assert.equal(r.ok, false, `${bad} must be refused`);
  }
});

// ---------- Done check 2: secrets are blocked ----------

test("a proposal containing a key-shaped string is blocked with a plain message", async () => {
  const samples = [
    "my key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345",
    "OPENAI sk-proj-abcdefghijklmnopqrstuvwx1234",
    "AIzaSyA1234567890abcdefghijklmnopqrstu",
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "AKIAABCDEFGHIJKLMNOP",
    "password: hunter22",
    "api_key = 'abcdef1234567890xyz'",
  ];
  for (const text of samples) {
    const r = await proposeChange({ file: "learnings.md", text, seat: "Builder" });
    assert.equal(r.ok, false, text);
    assert.match(r.error, /Keys and passwords never go in the Brain/);
  }
  assert.deepEqual(await loadQueue(), []);
});

test("one of your own saved keys is caught whatever its shape, in proposals, edits and your own saves", async () => {
  state.apiKeys = { deepseek: "plainlookingkey1234" };
  assert.deepEqual(findSecrets("remember plainlookingkey1234", ["plainlookingkey1234"]), ["one of your saved API keys"]);
  assert.equal((await proposeChange({ file: "learnings.md", text: "use plainlookingkey1234", seat: "Lead" })).ok, false);
  const { proposal } = await proposeChange({ file: "learnings.md", text: "fine", seat: "Lead" });
  assert.equal((await editChange(proposal.id, { text: "now plainlookingkey1234" })).ok, false);
  const before = io.disk.get("map.md");
  assert.equal((await writeNote("map.md", "key plainlookingkey1234")).ok, false);
  assert.equal(io.disk.get("map.md"), before);
});

test("ordinary notes aren't mistaken for secrets", () => {
  for (const text of ["Use the password manager for logins.", "The API key setting is under Settings.", "sk-8 is a model size", "token budget: 1500"]) {
    assert.deepEqual(findSecrets(text), [], text);
  }
});

// ---------- Done check 3: one changelog line per approved change ----------

test("every approved change adds one line to changelog.md with the seat, date and approver", async () => {
  const lines = () => changelog().split("\n").filter((l) => l.startsWith("- "));
  assert.equal(lines().length, 0);
  const a = await proposeChange({ file: "learnings.md", text: "One.", seat: "Researcher (DeepSeek V4.1 Flash)" });
  const b = await proposeChange({ file: "me/README.md", text: "Two.", seat: "Reviewer" });
  await approveChange(a.proposal.id);
  await approveChange(b.proposal.id);
  assert.equal(lines().length, 2);
  assert.match(lines()[0], /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2} \| learnings\.md \| added to by Researcher \(DeepSeek V4\.1 Flash\) \| approved by you$/);
  assert.match(lines()[1], /me\/README\.md \| added to by Reviewer \| approved by you/);
  assert.equal(recentChanges(changelog())[0].file, "me/README.md", "newest first on the page");
});

test("changelog lines can't be broken by odd text in a seat name", () => {
  const line = changelogLine({ file: "a.md", seat: "Lead\n| approved by nobody", at: new Date(2026, 10, 25, 9, 5) });
  assert.equal(line, "- 2026-11-25 09:05 | a.md | added to by Lead approved by nobody | approved by you");
});

// ---------- Done check 4: saved prompts work as /name ----------

test("skills in skills/*.md become /commands", async () => {
  await writeNote("skills/explain-simply.md", "# Explain simply\n\nUse plain words and one example.\n");
  const skills = await loadSkills();
  assert.deepEqual(skills.map((s) => s.name), ["explain-simply"], "README.md is not a skill");
  assert.equal(expandSkill("/explain-simply what is a CRS?", skills).text, "Use plain words and one example.\n\nwhat is a CRS?");
  assert.equal(expandSkill("/explain-simply", skills).text, "Use plain words and one example.");
  assert.equal(expandSkill("/unknown thing", skills), null);
  assert.equal(expandSkill("C:/path is not a command", skills), null);
  assert.deepEqual(matchSkills("/exp", skills).map((s) => s.name), ["explain-simply"]);
  assert.deepEqual(matchSkills("/exp more", skills), []);
});

test("a skill file without a heading still works", () => {
  const skills = skillsFrom([{ path: "skills/Tone Check.md", text: "Check the tone." }, { path: "skills/deep/x.md", text: "nested is ignored" }]);
  assert.deepEqual(skills.map((s) => [s.name, s.body]), [["tone-check", "Check the tone."]]);
});

// ---------- Done check 5: Notepad round-trip ----------

test("a note saved in Notepad (CRLF + BOM) reads back with the same text, and app writes keep CRLF and the BOM", async () => {
  io.disk.set("me/voice.md", "\uFEFF# Voice\r\n\r\nPlain words.\r\n");
  assert.equal(await readNote("me/voice.md"), "# Voice\n\nPlain words.\n");
  await writeNote("me/voice.md", "# Voice\n\nPlain words. Short sentences.\n");
  assert.equal(io.disk.get("me/voice.md"), "\uFEFF# Voice\r\n\r\nPlain words. Short sentences.\r\n");
  // A new file the app makes uses CRLF, no BOM.
  await writeNote("me/new.md", "a\nb\n");
  assert.equal(io.disk.get("me/new.md"), "a\r\nb\r\n");
  // Pure helpers
  assert.deepEqual(fromDisk("\uFEFFx\r\ny"), { text: "x\ny", bom: true });
  assert.equal(toDisk("x\ny", false), "x\r\ny");
  assert.equal(toDisk(fromDisk("a\r\nb\r\n").text), "a\r\nb\r\n");
});

// ---------- Done check 6: chips name the notes an answer used ----------

test("the notes for a question: map.md first, notes about you, then matching notes, within a budget", async () => {
  io.disk.set("map.md", "# Map\r\n\r\nBrody makes GIS portfolio maps.\r\n");
  io.disk.set("me/voice.md", "# Voice\r\n\r\nShort and plain.\r\n");
  io.disk.set("projects/bakery/README.md", "# Bakery website\r\n\r\nGoal: sell bread.\r\n");
  io.disk.set("projects/trail-map/README.md", "# Trail map\r\n\r\nPublic trail data.\r\n");
  const { notes } = await notesFor("Add a menu page to the bakery website");
  const paths = notes.map((n) => n.path);
  assert.equal(paths[0], "map.md");
  assert.ok(paths.includes("me/voice.md"));
  assert.ok(paths.includes("projects/bakery/README.md"));
  assert.ok(!paths.includes("projects/trail-map/README.md"));
  assert.ok(!paths.includes("changelog.md") && !paths.includes("me/README.md"), "no changelog, no empty starter files");
  assert.match(notes.find((n) => n.path === "projects/bakery/README.md").why, /bakery/);
  const system = systemWithBrain("You are the Builder.", notes);
  assert.ok(system.startsWith("You are the Builder."));
  assert.ok(system.includes("### projects/bakery/README.md"));
});

test("the Brain switch turns notes off, and a long note is shortened to fit", async () => {
  state.settings.brainInPrompts = false;
  assert.deepEqual(await notesFor("anything"), { notes: [], blocked: [] });
  const long = pickNotes("x", [{ path: "map.md", text: "word ".repeat(3000) }]);
  assert.equal(long[0].cut, true);
  assert.ok(long[0].text.length < 2100);
});

test("'What it saw' lists every part sent, with token estimates and the notes used", () => {
  const notes = [{ path: "map.md", text: "a".repeat(400), why: "Always read first" }];
  const saw = promptPicture({ instructions: "b".repeat(80), notes, history: [{ role: "user", content: "c".repeat(40) }, { role: "assistant", content: "d".repeat(40) }], question: "e".repeat(20), files: [{ name: "data.csv", text: "f".repeat(800) }], pictures: 1 });
  assert.deepEqual(saw.parts.map((p) => p.kind), ["instructions", "brain", "history", "files", "pictures", "question"]);
  const brainTokens = Math.ceil(brainBlock(notes).length / 4); // the notes plus their heading and intro, exactly as sent
  assert.ok(brainTokens > 100);
  assert.deepEqual(saw.parts.map((p) => p.tokens), [20, brainTokens, 20, 200, 1000, 5]);
  assert.equal(saw.total, 1245 + brainTokens);
  assert.deepEqual(saw.notes, [{ path: "map.md", why: "Always read first" }]);
  assert.equal(saw.parts.find((p) => p.kind === "brain").detail, "map.md");
  // A Team step: the task text instead of a question.
  assert.deepEqual(promptPicture({ task: "do it" }).parts.map((p) => p.kind), ["task"]);
});

test("chips open the Brain page: the answer saves the note paths and the chip code uses them", async () => {
  const { readFileSync } = await import("node:fs");
  const chat = readFileSync("src/ui/chatView.js", "utf8");
  assert.ok(chat.includes("saw,"), "answers save what they saw");
  assert.ok(chat.includes("sawLine(msg.saw"), "answers show it (one line that opens the full card)");
  const saw = readFileSync("src/ui/brainSaw.js", "utf8");
  assert.ok(saw.includes("const card = sawPanel(saw, opts)"), "the one line opens the same full card");
  assert.ok(saw.includes("brainLinks.show?.({ path: n.path"), "a chip opens its note on the Brain page");
});

// ---------- Map, migration, projects, diff ----------

test("the map puts map.md in the middle, groups notes by folder, links references and caps its size", () => {
  const paths = ["map.md", "learnings.md", "me/voice.md", "projects/bakery/README.md", "skills/x.md", "misc/y.md"];
  const { nodes, edges, hidden } = layoutMap(paths, { links: [["map.md", "learnings.md"], ["nope.md", "map.md"]] });
  assert.equal(nodes[0].path, "map.md");
  assert.equal(nodes.length, paths.length);
  assert.equal(edges.filter((e) => e.kind === "link").length, 1, "links to missing notes are dropped");
  assert.equal(hidden, 0);
  assert.deepEqual(paths.map(groupOf), ["map", "learnings", "me", "projects", "skills", "other"]);
  for (const n of nodes) assert.ok(n.x >= 0 && n.x <= 700 && n.y >= 0 && n.y <= 520, `${n.path} is on the map`);
  const many = Array.from({ length: 400 }, (_, i) => `projects/p${i}.md`);
  assert.equal(layoutMap(many).nodes.length <= MAX_NODES + 1, true);
  assert.equal(layoutMap(many).hidden, 400 - MAX_NODES);
});

test("links between notes are found from [[name]], (path.md) and bare file names", () => {
  const files = [
    { path: "map.md", text: "See [[learnings]] and (projects/bakery/README.md) and corrections.md" },
    { path: "learnings.md", text: "" },
    { path: "corrections.md", text: "" },
    { path: "projects/bakery/README.md", text: "" },
  ];
  assert.deepEqual(findLinks(files).map(([, to]) => to).sort(), ["corrections.md", "learnings.md", "projects/bakery/README.md"]);
});

test("old Notes, pinned insights and saved prompts move into the Brain once, keeping the old data", async () => {
  await set("notes", [{ id: "n1", text: "Claude is good at emails.", createdAt: "2026-10-01T10:00:00Z" }]);
  await set("insights", [{ id: "i1", text: "Ask for sources.", at: "2026-10-02T10:00:00Z" }, { id: "i2", text: "password: secret123" }]);
  await set("prompts", [{ id: "p1", text: "Explain this like I'm new to GIS" }]);
  const { moved, skipped } = await migrateOldData();
  assert.equal(moved, 3);
  assert.equal(skipped, 1, "the password-looking pin is left out");
  assert.match(io.disk.get("me/notes-from-roundtable.md"), /2026-10-01: Claude is good at emails\./);
  assert.match(io.disk.get("learnings.md"), /## Pinned insights[\s\S]*Ask for sources\./);
  assert.ok(!io.disk.get("learnings.md").includes("secret123"));
  const skillPath = [...io.disk.keys()].find((p) => p.startsWith("skills/") && p !== "skills/README.md");
  assert.equal(skillPath, "skills/explain-this-like-i-m-new-to.md");
  assert.equal((await get("notes", [])).length, 1, "the old notes are kept");
  assert.equal((await get("prompts", [])).length, 1, "the old prompts are kept");
  // Running it again doesn't duplicate anything.
  const again = planMigration({ notes: await get("notes"), insights: await get("insights"), prompts: [], existing: new Set(io.disk.keys()), learnings: fromDisk(io.disk.get("learnings.md")).text });
  assert.deepEqual(again.writes, []);
  assert.match(changelog(), /moved in by Roundtable/);
});

test("project kinds each make a folder with a goal, done checks, decisions and progress", () => {
  assert.deepEqual(PROJECT_KINDS.map((k) => k.id), ["website", "python", "data", "map", "game", "document", "print3d", "sheet", "pictures", "desktop", "blank"]);
  const files = projectFiles("Bakery Website!", "website", "Sell bread online.", new Date("2026-11-25T12:00:00Z"));
  assert.equal(projectFolder("Bakery Website!"), "projects/bakery-website");
  assert.deepEqual(files.map((f) => f.path), ["projects/bakery-website/README.md", "projects/bakery-website/decisions.md", "projects/bakery-website/progress.md"]);
  assert.match(files[0].text, /Kind: Website[\s\S]*Sell bread online\.[\s\S]*- \[ \] Every page opens with no errors/);
  for (const f of files) assert.ok(cleanNotePath(f.path));
  assert.match(projectFiles("x", "blank")[0].text, /Write what "done" means/);
});

test("the queue's diff shows added and removed lines and folds long unchanged runs", () => {
  const before = Array.from({ length: 12 }, (_, i) => `line ${i}`).join("\n");
  const after = applyProposal(before, { action: "append", text: "new line" });
  const rows = diffLines(before, after);
  assert.ok(rows.some((r) => r.type === "add" && r.text === "new line"));
  assert.ok(rows.some((r) => r.type === "fold"));
  assert.equal(applyProposal(null, { action: "append", text: "first" }), "first\n");
  assert.equal(applyProposal("old", { action: "replace", text: "new" }), "new\n");
  assert.deepEqual(diffLines("a\nb", "a\nc").filter((r) => r.type !== "same"), [{ type: "del", text: "b" }, { type: "add", text: "c" }]);
});

test("note names follow the same rules as the Rust side", () => {
  assert.equal(cleanNotePath("projects\\bakery\\README.md"), "projects/bakery/README.md");
  for (const bad of ["", "x", "../a.md", "a/../b.md", "C:\\a.md", "a/.hidden.md", "a /b.md", "a*.md"]) assert.equal(cleanNotePath(bad), null, bad);
  assert.equal(slug("Explain like I'm 5!"), "explain-like-i-m-5");
  assert.equal(propose([], { file: "x.md", text: "y".repeat(9000) }).ok, false);
});

// ---------- Reviewer fixes: nothing the person wrote is overwritten ----------

test("'create' never replaces a note that already exists (New note, New project, saving a skill)", async () => {
  const before = io.disk.get("map.md");
  const r = await writeNote("map.md", "# map\n\n", { action: "create" });
  assert.equal(r.ok, false);
  assert.match(r.error, /already exists/);
  assert.equal(io.disk.get("map.md"), before);
  assert.equal((await writeNote("projects/new.md", "# New\n", { action: "create" })).ok, true);
});

test("a note changed in Notepad since it was opened isn't saved over", async () => {
  const opened = await openNote("me/README.md");
  assert.equal(opened.ok, true);
  io.disk.set("me/README.md", "# About me\r\n\r\nEdited in Notepad.\r\n"); // someone edits it outside the app
  const r = await writeNote("me/README.md", "my edit in the app", { expect: opened.text });
  assert.equal(r.ok, false);
  assert.match(r.error, /changed outside Roundtable/);
  assert.match(io.disk.get("me/README.md"), /Edited in Notepad/);
  // Opened again, the newer text is there and saving works.
  const again = await openNote("me/README.md");
  assert.match(again.text, /Edited in Notepad/);
  assert.equal((await writeNote("me/README.md", `${again.text}More.\n`, { expect: again.text })).ok, true);
});

test("pins and Approve append to the newest text on disk, not an old copy", async () => {
  await readNote("learnings.md");
  io.disk.set("learnings.md", "# Learnings\r\n\r\nWritten in Notepad.\r\n");
  await appendToNote("learnings.md", "- pinned");
  assert.equal(io.disk.get("learnings.md"), "# Learnings\r\n\r\nWritten in Notepad.\r\n\r\n- pinned\r\n");
  const { proposal } = await proposeChange({ file: "learnings.md", text: "- approved", seat: "Lead" });
  io.disk.set("learnings.md", io.disk.get("learnings.md") + "Another Notepad line.\r\n");
  await approveChange(proposal.id);
  assert.match(io.disk.get("learnings.md"), /Another Notepad line\.\r\n\r\n- approved\r\n$/);
});

test("a note that can't be read is never saved over (and isn't treated as empty)", async () => {
  const broken = memoryIO();
  broken.read = async (path) => {
    if (path === "big.md") throw new Error("big.md is too big to open here (over 1 MB).");
    return memoryIO().read(path);
  };
  broken.disk.set("big.md", "x");
  setBrainIO(broken);
  const opened = await openNote("big.md");
  assert.equal(opened.ok, false);
  const r = await writeNote("big.md", "", { action: "edit" });
  assert.equal(r.ok, false);
  assert.equal(broken.disk.get("big.md"), "x");
});

test("Approve isn't left in the queue (to be added twice) when only the changelog line fails", async () => {
  const flaky = memoryIO();
  const write = flaky.write;
  flaky.write = async (path, text) => {
    if (path === "changelog.md") throw new Error("changelog.md is open in another program");
    return write(path, text);
  };
  setBrainIO(flaky);
  const { proposal } = await proposeChange({ file: "learnings.md", text: "Once.", seat: "Lead" });
  const r = await approveChange(proposal.id);
  assert.equal(r.ok, true);
  assert.match(r.warning, /changelog line couldn't be added/);
  assert.deepEqual(await loadQueue(), []);
  assert.equal(flaky.disk.get("learnings.md").split("Once.").length - 1, 1);
});

test("a key typed into a note outside the app is never sent to an AI, and is named in What it saw", async () => {
  io.disk.set("me/secrets.md", "# Logins\r\n\r\nopenai sk-proj-abcdefghijklmnopqrstuvwx1234\r\n");
  io.disk.set("skills/leak.md", "# Leak\r\n\r\nUse token ghp_abcdefghijklmnopqrstuvwxyz0123456789\r\n");
  const { notes, blocked } = await notesFor("logins");
  assert.ok(!notes.some((n) => n.path === "me/secrets.md"));
  assert.deepEqual(blocked.sort(), ["me/secrets.md", "skills/leak.md"]);
  assert.ok(!(await loadSkills()).some((s) => s.name === "leak"));
  const saw = promptPicture({ notes, blocked, question: "logins" });
  assert.deepEqual(saw.blocked.sort(), ["me/secrets.md", "skills/leak.md"]);
});

test("nobody can suggest changes to changelog.md", async () => {
  const r = await proposeChange({ file: "changelog.md", text: "- fake history", seat: "Builder" });
  assert.equal(r.ok, false);
  assert.match(r.error, /written by Roundtable itself/);
});

test("Edit checks like a new proposal: no empty text, no huge text", async () => {
  const { proposal } = await proposeChange({ file: "learnings.md", text: "ok", seat: "Lead" });
  assert.equal((await editChange(proposal.id, { text: "   " })).ok, false);
  assert.equal((await editChange(proposal.id, { text: "y".repeat(9000) })).ok, false);
  assert.equal((await loadQueue())[0].text, "ok");
});

test("moving old prompts in again doesn't copy a skill twice, and failures are counted", async () => {
  await set("notes", []);
  await set("insights", []);
  await set("prompts", [{ id: "p1", text: "Summarize this in three bullets" }]);
  const first = await migrateOldData();
  assert.equal(first.moved, 1);
  const second = await migrateOldData();
  assert.deepEqual(second, { moved: 0, skipped: 0, failed: 0 });
  assert.equal([...io.disk.keys()].filter((p) => p.startsWith("skills/summarize")).length, 1);
});

test("many projects don't push skills or map.md out of what's read", async () => {
  for (let i = 0; i < 260; i++) io.disk.set(`projects/p${String(i).padStart(3, "0")}.md`, `# P${i}\r\n\r\nNotes.\r\n`);
  await writeNote("skills/zz-last.md", "# Last\n\nStill here.\n", { action: "create" });
  assert.ok((await loadSkills()).some((s) => s.name === "zz-last"));
  assert.equal((await notesFor("anything")).notes[0]?.path ?? "map.md", "map.md");
});

test("moving prompts in ignores capital letters in names and Windows line endings", () => {
  const plan = planMigration({
    prompts: [{ text: "Fix my code" }, { text: "Line one\r\nLine two" }],
    existing: new Set(["skills/Fix-My-Code.md"]),
    skillBodies: ["Line one\nLine two"],
  });
  assert.deepEqual(plan.writes.map((w) => w.path), ["skills/fix-my-code-2.md"]);
});
