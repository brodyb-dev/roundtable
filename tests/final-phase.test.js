// The final phase: Today page helpers, Tidy up, private notes.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { yourTasks, nextStep, pickForNow, nudges, inboxItems, captureLine, toIcs, dueText, parseSteps, breakdownPrompt } from "../src/lib/today.js";
import { takeTidy, tidyRequest } from "../src/lib/brain/helper.js";
import { setBrainIO, memoryIO, proposeChange, approveChange, notesFor, isPrivateNote, readNote, deleteFromBrain, loadQueue } from "../src/lib/brain/store.js";
import { set } from "../src/lib/storage.js";
import { state } from "../src/state.js";

const NOW = new Date(2026, 10, 26, 9, 0);
const proj = (name, tasks, status = "running") => ({ folder: name.toLowerCase(), name, goal: "g", run: { status, plan: { tasks } } });

test("your tasks across projects, soonest due first; done ones left out", () => {
  const projects = [
    proj("Trip", [{ n: 1, title: "Book hotel", seat: "you", state: "yours", due: "2026-11-28", checks: [] }, { n: 2, title: "AI task", seat: "builder", state: "todo", checks: [] }], "waiting"),
    proj("Taxes", [{ n: 1, title: "Find W-2", seat: "you", state: "todo", due: "2026-11-25", checks: ["Found"] }, { n: 2, title: "Old", seat: "you", state: "passed", checks: [] }]),
  ];
  const tasks = yourTasks(projects, NOW);
  assert.deepEqual(tasks.map((t) => t.title), ["Find W-2", "Book hotel"]);
  assert.equal(tasks[1].waiting, true);
  assert.equal(dueText("2026-11-25", NOW), "1 day late");
  assert.equal(dueText("2026-11-26", NOW), "due today");
  assert.equal(dueText("2026-11-27", NOW), "due tomorrow");
  assert.match(nextStep(projects[0]), /Your step: Book hotel/);
  assert.match(nextStep({ goal: "" }), /Write down/);
});

test("What should I do now? picks something urgent, and small when time or energy is low", () => {
  const tasks = [
    { title: "Write the whole cover letter for the job", checks: ["a", "b", "c"], days: 5 },
    { title: "Email Sam", checks: [], days: 6 },
    { title: "Pay the bill", checks: ["Paid"], days: 0 },
  ];
  assert.equal(pickForNow(tasks, 60, "high").title, "Pay the bill", "due today wins");
  assert.equal(pickForNow(tasks.slice(0, 2), 15, "low").title, "Email Sam", "small when tired");
  assert.equal(pickForNow([], 30), null);
});

test("gentle reminders come from dates only", () => {
  const secs = NOW.getTime() / 1000;
  const list = nudges({ projects: [{ name: "Trip", modified: secs - 20 * 86400, status: "Paused" }, { name: "Done one", modified: secs - 90 * 86400, status: "Done" }], notes: [{ path: "learnings.md", modified: secs - 70 * 86400 }], waitingOk: 2, inbox: 1 }, NOW);
  assert.equal(list.length, 4);
  assert.match(list[0], /"Trip" hasn't moved in 20 days/);
  assert.ok(!list.some((l) => l.includes("Done one")), "finished projects aren't nagged");
});

test("quick capture lines, the inbox count and the calendar file", () => {
  const line = captureLine("  call   the dentist ", NOW);
  assert.equal(line, "- 2026-11-26 09:00 · call the dentist");
  assert.equal(inboxItems(`# Inbox\n\n${line}\n- not a capture\n`).length, 1);
  const ics = toIcs([{ folder: "trip", project: "Trip", n: 1, title: "Book hotel, early", due: "2026-11-28", checks: ["Booked"] }, { folder: "x", project: "X", n: 2, title: "No date", due: "", checks: [] }], NOW);
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 1);
  assert.match(ics, /DTSTART;VALUE=DATE:20261128/);
  assert.match(ics, /DTEND;VALUE=DATE:20261129/);
  assert.match(ics, /SUMMARY:Book hotel\\, early \(Trip\)/);
  assert.match(ics, /\r\n/);
});

test("Break it down: the prompt asks for a tiny first step; steps are read from JSON or a list", () => {
  assert.match(breakdownPrompt({ title: "Do taxes", checks: [] }, "tiny"), /8 to 12 tiny steps/);
  assert.deepEqual(parseSteps('{"steps":["Find last year\'s return","Make a folder"]}'), ["Find last year's return", "Make a folder"]);
  assert.deepEqual(parseSteps("1. Open the drawer\n2. Find the W-2\n- Scan it"), ["Open the drawer", "Find the W-2", "Scan it"]);
});

test("Tidy up: archive, delete, template and merge suggestions; protected notes are left alone", () => {
  const answer = `Here's my tidy-up.
<brain-tidy file="projects/old/notes.md" action="archive">Finished in 2025.</brain-tidy>
<brain-tidy file="dup.md" action="delete">Same as learnings.md.</brain-tidy>
<brain-tidy file="trip-checklist.md" action="template">- passport\n- chargers</brain-tidy>
<brain-tidy file="changelog.md" action="delete">noise</brain-tidy>
<brain-tidy file="projects/rt-test-trip/" action="delete">Only a test.</brain-tidy>
<brain-change file="learnings.md" action="replace"># Learnings\n- merged</brain-change>`;
  const { text, changes, problems } = takeTidy(answer);
  assert.equal(text, "Here's my tidy-up.");
  assert.deepEqual(changes.map((c) => [c.file, c.action]), [["projects/old/notes.md", "archive"], ["dup.md", "delete"], ["templates/trip-checklist.md", "append"], ["projects/rt-test-trip/", "delete"], ["learnings.md", "replace"]]);
  assert.match(problems[0], /changelog\.md is left as it is/);
  assert.match(tidyRequest([{ name: "Trip", status: "Done", modified: "11/20/2026" }]), /Trip \(Done, last worked on 11\/20\/2026\)/);
});

let io;
beforeEach(async () => {
  io = memoryIO({ "map.md": "# Map\n", "changelog.md": "# Changelog\n", "dup.md": "# Dup\n", "private/money.md": "# Money\nsavings", "me/health.md": "private: true\n# Health\nnotes" });
  setBrainIO(io);
  await set("brainQueue", []);
  state.apiKeys = {};
  state.settings.brainInPrompts = true;
});

test("approving a Tidy up delete removes the note (no archive copy) and logs it", async () => {
  const r = await proposeChange({ file: "dup.md", action: "delete", text: "Same as learnings.md.", seat: "Brain helper" });
  assert.equal(r.proposal.action, "delete");
  const ok = await approveChange(r.proposal.id);
  assert.equal(ok.ok, true);
  assert.equal(io.disk.has("dup.md"), false);
  assert.ok(![...io.disk.keys()].some((k) => k.startsWith("archive/")), "nothing goes to archive/");
  assert.match(await readNote("changelog.md"), /dup\.md/);
  assert.equal((await loadQueue()).length, 0);
});

test("a Tidy up delete can name a whole project folder; notes Roundtable needs can't be deleted", async () => {
  io.disk.set("projects/rt-test-trip/README.md", "# Trip");
  io.disk.set("projects/rt-test-trip/progress.md", "# Progress");
  const r = await proposeChange({ file: "projects\\rt-test-trip", action: "delete", text: "Only a test.", seat: "Brain helper" });
  assert.equal(r.proposal.file, "projects/rt-test-trip/");
  assert.equal((await approveChange(r.proposal.id)).ok, true);
  assert.ok(![...io.disk.keys()].some((k) => k.startsWith("projects/rt-test-trip/")));
  assert.match(await readNote("changelog.md"), /projects\/rt-test-trip\/ \| folder deleted/);
  for (const keep of ["map.md", "changelog.md", "projects/", "me"]) {
    assert.equal((await proposeChange({ file: keep, action: "delete", text: "x", seat: "AI" })).ok, false, keep);
  }
});

test("right-click Delete: a note or a folder goes, its waiting suggestions go too, protected notes stay", async () => {
  io.disk.set("projects/old/README.md", "# Old");
  const waiting = await proposeChange({ file: "projects/old/README.md", action: "append", text: "- more", seat: "AI" });
  assert.equal(waiting.ok, true);
  const gone = await deleteFromBrain("projects/old");
  assert.deepEqual(gone, { ok: true, file: "projects/old/" });
  assert.equal(io.disk.has("projects/old/README.md"), false);
  assert.equal((await loadQueue()).length, 0, "the suggestion for the deleted note is dropped");
  assert.equal((await deleteFromBrain("dup.md")).ok, true);
  assert.equal(io.disk.has("dup.md"), false);
  const kept = await deleteFromBrain("map.md");
  assert.equal(kept.ok, false);
  assert.match(kept.error, /Roundtable needs/);
  assert.equal(io.disk.has("map.md"), true);
  assert.equal((await deleteFromBrain("../x.md")).ok, false);
  assert.equal((await deleteFromBrain("missing.md")).ok, false);
});

test("archived notes are never sent to an AI", async () => {
  io.disk.set("archive/old-plan.md", "# Old savings plan\nmoney notes");
  const { notes } = await notesFor("old savings plan money");
  assert.ok(!notes.some((n) => n.path.startsWith("archive/")));
});

test("private notes are never sent to an AI", async () => {
  assert.equal(isPrivateNote("private/money.md"), true);
  assert.equal(isPrivateNote("me/health.md", "private: true\n# Health"), true);
  assert.equal(isPrivateNote("me/README.md", "# About me\nI value privacy: true story"), false);
  const { notes } = await notesFor("money health savings notes");
  assert.ok(!notes.some((n) => n.path === "private/money.md" || n.path === "me/health.md"));
});

test("find notes by meaning: closest notes first, only changed notes processed again, falls back cleanly", async () => {
  const { meaningMatches, cosine, fingerprint } = await import("../src/lib/brain/meaning.js");
  const { pickNotes } = await import("../src/lib/brain/context.js");
  // A stand-in model: trip-ish words point one way, money-ish words another.
  const topics = [["trip", "vacation", "hotel", "flight"], ["budget", "money", "cost", "savings"], ["code", "python", "script"]];
  let processed = 0;
  const embedFn = async (texts) => texts.map((t) => (processed++, topics.map((words) => words.filter((w) => t.toLowerCase().includes(w)).length + 0.01)));
  const memory = new Map();
  const store = { get: async (k, d) => memory.get(k) ?? d, set: async (k, v) => memory.set(k, v) };
  const files = [{ path: "projects/italy/README.md", text: "# Italy vacation\nhotel and flight ideas" }, { path: "money.md", text: "# Savings\nmonthly budget" }, { path: "tools.md", text: "# Python script notes" }];
  const { hits } = await meaningMatches("where should we stay on the trip", files, { embedFn, store });
  assert.equal(hits[0].path, "projects/italy/README.md");
  assert.ok(!hits.some((h) => h.path === "tools.md"));
  processed = 0;
  await meaningMatches("hotel", files, { embedFn, store });
  assert.equal(processed, 1, "only the question is processed when no note changed");
  assert.equal(Math.round(cosine([1, 0], [1, 0]) * 100), 100);
  assert.notEqual(fingerprint("a"), fingerprint("b"));
  const picked = pickNotes("unrelated words", [{ path: "map.md", text: "# Map\nhi" }, ...files], { prefer: ["money.md"] });
  assert.deepEqual(picked.map((n) => [n.path, n.why]).slice(0, 2), [["map.md", "Always read first"], ["money.md", "Close in meaning"]]);
});

test("the morning note prompt puts late and due tasks in", async () => {
  const { morningPrompt } = await import("../src/lib/today.js");
  const p = morningPrompt([{ title: "Pay rent", project: "Home", due: "2026-01-01" }], [{ name: "Home" }], ["learnings.md hasn't changed"]);
  assert.match(p, /Pay rent \(Home, \d+ days late\)/);
  assert.match(p, /5 lines at most/);
});

test("What should I do now? always has an answer, even with no tasks of yours", async () => {
  const { suggestNow } = await import("../src/lib/today.js");
  assert.equal(suggestNow([], [{ name: "Site", folder: "site", goal: "x", run: { status: "ready", plan: { tasks: [{ n: 1, seat: "builder", state: "todo", title: "a" }] } } }]).kind, "project");
  assert.match(suggestNow([], [{ name: "Trip", folder: "trip", goal: "plan it", run: null }]).title, /Plan it/);
  assert.equal(suggestNow([], [], 15, "low").kind, "start");
  assert.match(suggestNow([], [], 60, "high").detail, /Start with one goal/);
  assert.equal(suggestNow([{ title: "Call mom", checks: [], days: 0, project: "Home" }], []).kind, "task");
});

test("the Home calendar: weeks start Monday, today is marked, tasks land on their day", async () => {
  const { monthGrid } = await import("../src/lib/today.js");
  const g = monthGrid(2026, 10, [{ title: "Book hotel", due: "2026-11-28" }], new Date(2026, 10, 26));
  assert.equal(g.weeks[0][0].date, "2026-10-26", "Nov 2026 starts on a Sunday, so the grid starts Monday Oct 26");
  const all = g.weeks.flat();
  assert.equal(all.find((d) => d.isToday).date, "2026-11-26");
  assert.deepEqual(all.find((d) => d.date === "2026-11-28").tasks.map((t) => t.title), ["Book hotel"]);
  assert.ok(g.weeks.every((w) => w.length === 7));
  assert.ok(g.weeks.length >= 5 && g.weeks.length <= 6);
});
