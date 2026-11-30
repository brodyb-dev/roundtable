// Phase 2 (2026-11-30): the Brain at every seat, look-ups, learnings by Growth Mode, Lifelines,
// and the Reviewer in the hand-off chain. Fake AIs only (no real calls, $0).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan } from "../src/lib/workspace/loop.js";
import { reviewPrompt, parseReview } from "../src/lib/workspace/plan.js";
import {
  takeBrainLookups, takeBrainLearnings, processLearnings, findReusableAssets, searchNotes, savesAtOnce,
  lifelinesRemaining, learningMarkdown, PAID_LIFELINES, LOCAL_LIFELINE_GUARD, BRAIN_TOOLS_HOW, BRAIN_LEARN_HOW,
} from "../src/lib/workspace/seatBrain.js";

beforeEach(() => setProjectIO(memoryIO()));

const SEATS = [
  { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
  { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
  { role: "researcher", name: "Researcher", modelId: "deepseek-chat" },
];

/** A research project run with fake AIs. `work(prompt, call)` answers the Researcher; the rest is fixed. */
async function run({ tasks = 1, work, review, extra = {}, deps: more = {}, uses = {} } = {}) {
  const project = await createProject({ name: "Maps", kind: "research", goal: "Pick a color ramp for a flood map", seats: structuredClone(SEATS) });
  Object.assign(project, extra);
  const calls = [];
  const ask = async ({ seat, system = "", prompt, kind }) => {
    const call = { role: seat.role, kind, system, prompt };
    calls.push(call);
    const reply = (text) => ({ text, costUsd: 0.001, inTok: 10, outTok: 10 });
    if (kind === "plan") return reply(JSON.stringify({ summary: "Steps.", tasks: Array.from({ length: tasks }, (_, i) => ({ title: `Step ${i + 1}`, seat: "researcher", checks: [`step ${i + 1} done`], ...(uses[i + 1] ? { uses: uses[i + 1] } : {}) })) }));
    if (kind === "review") return reply(review ? review(prompt) : JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "Good." }));
    if (seat.role === "lead") return reply("All done.");
    if (seat.role !== "researcher") return reply("I'd say yes, briefly.");
    return reply(work ? work(prompt, calls.filter((c) => c.role === "researcher").length) : "Here is the step, done well enough.");
  };
  const events = [];
  const deps = {
    ask,
    canEdit: () => true,
    files: filesFor(project.folder),
    approve: async () => true,
    notes: async () => ({ notes: [] }),
    queueSuggestions: async (s) => s.map((x) => ({ file: x.file, ok: true })),
    save: (p) => saveProject(p),
    emit: (ev) => events.push(ev),
    ...more,
  };
  await intake(project, deps);
  await runPlan(project, deps);
  return { project, calls, events };
}

// ---------- pure parts ----------

test("takeBrainLookups takes at most 2 look-ups per turn and removes every tag", () => {
  const r = takeBrainLookups(`<rt-brain-search query="flood ramp"/>\n<rt-brain-read path='assets/blues.md'/>\n<rt-brain-search query="third"/>`);
  assert.deepEqual(r.lookups, [{ type: "search", query: "flood ramp" }, { type: "read", path: "assets/blues.md" }], "in the order written, the third left out");
  assert.equal(r.text, "");
});

test("takeBrainLearnings keeps learnings inside the allowed folders with safe names", () => {
  const r = takeBrainLearnings(`Done.
<rt-brain-learn folder="../me" name="../../Evil Name!.md" tags="GIS, Color,a,b,c,d,e,f">Ramp: #08306b to #f7fbff</rt-brain-learn>
<rt-brain-learn folder="assets" name="flood-blues">Use 7 classes.</rt-brain-learn>
<rt-brain-learn folder="sources" name="x">third one is over the cap</rt-brain-learn>`);
  assert.equal(r.text, "Done.");
  assert.equal(r.items.length, 2);
  assert.equal(r.items[0].folder, "learnings", "an unknown folder falls back to learnings/");
  assert.equal(r.items[0].path, "learnings/evil-name.md", "no ../ and no odd characters in the name");
  assert.deepEqual(r.items[0].tags, ["gis", "color", "a", "b", "c", "d"], "6 tags at most, lower case");
  assert.equal(r.items[1].path, "assets/flood-blues.md");
});

test("Growth Modes: manual queues everything, guided saves assets and sources only, auto saves all", () => {
  assert.equal(savesAtOnce("assets", "manual"), false);
  assert.equal(savesAtOnce("assets", "guided"), true);
  assert.equal(savesAtOnce("sources", "guided"), true);
  assert.equal(savesAtOnce("learnings", "guided"), false);
  assert.equal(savesAtOnce("learnings", "auto"), true);
  assert.equal(savesAtOnce("assets", undefined), false, "the default is manual: nothing saved without an OK");
});

test("processLearnings follows the Growth Mode and sends brain-beam events", async () => {
  const items = takeBrainLearnings(`<rt-brain-learn folder="assets" name="ramp">A</rt-brain-learn><rt-brain-learn folder="learnings" name="fix">B</rt-brain-learn>`).items;
  const seat = { name: "Researcher", role: "researcher", modelId: "m" };
  const project = { name: "Maps" };
  const saved = [];
  const queued = [];
  const events = [];
  const deps = (mode) => ({ growthMode: () => mode, saveLearning: async (f) => (saved.push(f), { ok: true }), queueSuggestions: async (s) => (queued.push(...s.map((x) => x.file)), s.map((x) => ({ file: x.file, ok: true }))), emit: (e) => events.push(e), now: () => new Date("2026-11-30T12:00:00Z") });
  assert.deepEqual(await processLearnings(project, deps("guided"), seat, items), { saved: ["assets/ramp.md"], queued: ["learnings/fix.md"] });
  assert.deepEqual(events.map((e) => e.direction), ["write", "suggest"]);
  assert.deepEqual(await processLearnings(project, deps("manual"), seat, items), { saved: [], queued: ["assets/ramp.md", "learnings/fix.md"] });
  assert.deepEqual((await processLearnings(project, deps("auto"), seat, items)).saved, ["assets/ramp.md", "learnings/fix.md"]);
  const md = learningMarkdown(items[0], { seat: "Researcher", project: "Maps", date: "2026-11-30" });
  assert.match(md, /^---\nlearned_by: Researcher\nproject: Maps\ndate: 2026-11-30\n---\n\nA\n$/);
});

test("findReusableAssets brings back assets and sources from earlier projects that match", () => {
  const files = [
    { path: "assets/flood-color-ramp.md", text: "# Blues ramp for flood depth" },
    { path: "sources/fema-flood-zones.md", text: "# FEMA NFHL flood zones" },
    { path: "learnings.md", text: "flood flood flood" },
    { path: "assets/bakery-fonts.md", text: "# Fonts for a bakery site" },
  ];
  const got = findReusableAssets("Make a flood depth map with a color ramp", files).map((f) => f.path);
  assert.deepEqual(got, ["assets/flood-color-ramp.md", "sources/fema-flood-zones.md"]);
  assert.deepEqual(findReusableAssets("", files), []);
});

test("searchNotes ranks name matches first and gives each note's first line", () => {
  const files = [{ path: "learnings.md", text: "# Learnings\nThe flood map used blues." }, { path: "assets/flood.md", text: "# Flood ramp" }];
  assert.deepEqual(searchNotes("flood", files), [{ path: "assets/flood.md", line: "# Flood ramp" }, { path: "learnings.md", line: "# Learnings" }]);
});

test("Lifelines: 1 per task for a paid AI, up to 5 for a free local one", () => {
  assert.equal(lifelinesRemaining({}, { isLocal: false }), PAID_LIFELINES);
  assert.equal(lifelinesRemaining({ lifelinesUsed: 1 }), 0);
  assert.equal(lifelinesRemaining({ asked: true }), 0, "a task saved before Lifelines that asked once has none left");
  assert.equal(lifelinesRemaining({ lifelinesUsed: 2 }, { isLocal: true }), LOCAL_LIFELINE_GUARD - 2);
  assert.equal(lifelinesRemaining({ lifelinesUsed: 9 }, { isLocal: true }), 0);
});

test("the Reviewer sees the worker's note and may leave a caveat", () => {
  const p = reviewPrompt({ goal: "G", task: { n: 2, title: "T", checks: ["c"] }, files: "FILES", workerText: "did it", workerHandoff: "Assumed 7 classes." });
  assert.match(p, /Their note for the team \(why they did it this way\): Assumed 7 classes\./);
  assert.ok(p.indexOf("FILES") < p.indexOf("Task 2: T"), "files (the same every round) come before the task");
  assert.equal(parseReview('{"checks":[{"pass":true}],"summary":"ok","handoff":"Check the legend."}', { checks: ["c"] }).handoff, "Check the legend.");
  assert.equal(parseReview('{"checks":[{"pass":true}],"summary":"ok"}', { checks: ["c"] }).handoff, "");
});

// ---------- in a run ----------

test("every working seat gets its Brain slice (asked in code mode with the seat budget; the app scopes it to the project) and the look-up and learn instructions", async () => {
  const asked = [];
  const { calls, events } = await run({
    deps: {
      notes: async (q, opts = {}) => (asked.push(opts), { notes: [{ path: "corrections.md", text: "Never use rainbow ramps.", why: "Always read" }] }),
      brainSearch: async () => [],
      brainAssets: async () => [{ path: "assets/blues.md", text: "Blues ramp", why: "Reusable from an earlier project" }],
    },
  });
  const work = calls.find((c) => c.kind === "research");
  assert.match(work.system, /Never use rainbow ramps\./);
  assert.match(work.system, /Blues ramp/, "a reusable asset from an earlier project comes along");
  assert.ok(work.system.includes(BRAIN_TOOLS_HOW) && work.system.includes(BRAIN_LEARN_HOW));
  assert.ok(asked.some((o) => o.mode === "code" && o.budget === 4000), "asked for code mode with the seat budget");
  assert.ok(events.some((e) => e.type === "brain-beam" && e.direction === "pull" && e.path === "corrections.md"));
});

test("a seat's Brain look-ups are run and it's asked once more with the results (no third call)", async () => {
  const searched = [];
  const { calls, project } = await run({
    work: (prompt, n) => (n === 1 ? `<rt-brain-search query="flood ramp"/>` : `Used the blues ramp. ${/assets\/blues\.md/.test(prompt) ? "SAW-RESULT" : ""}`),
    deps: { brainSearch: async (q) => (searched.push(q), [{ path: "assets/blues.md", line: "# Blues" }]), brainRead: async () => null },
  });
  assert.deepEqual(searched, ["flood ramp"]);
  const work = calls.filter((c) => c.kind === "research");
  assert.equal(work.length, 2);
  assert.ok(work[1].prompt.startsWith(work[0].prompt), "the follow-up repeats the first prompt word for word (cache-friendly)");
  assert.match(project.run.results[0].text, /SAW-RESULT/);
  assert.ok(!/rt-brain-search/.test(project.run.results[0].text));
});

test("a learning in an answer is queued under manual Growth Mode and taken out of the saved note", async () => {
  const queued = [];
  const { project } = await run({
    work: () => `Ramp picked.\n<rt-brain-learn folder="assets" name="flood-blues">#08306b to #f7fbff</rt-brain-learn>`,
    deps: { queueSuggestions: async (s) => (queued.push(...s.map((x) => x.file)), s.map((x) => ({ file: x.file, ok: true }))), growthMode: () => "manual", saveLearning: async () => assert.fail("manual never saves straight away") },
  });
  assert.deepEqual(queued, ["assets/flood-blues.md"]);
  assert.ok(!project.run.results[0].text.includes("rt-brain-learn"));
});

test("a paid seat gets 1 Lifeline: its second question isn't asked", async () => {
  const { calls } = await run({
    extra: { allowAsk: true },
    work: (prompt, n) => (n <= 2 ? `<rt-ask to="Lead">Question ${n}?</rt-ask>` : "Done."),
  });
  const leadAnswers = calls.filter((c) => c.role === "lead" && c.kind === "research");
  assert.equal(leadAnswers.length, 1, "the Lead is asked once (no board line needed for the Lead)");
  assert.match(calls.filter((c) => c.role === "researcher").at(-1).prompt, /Don't ask again\./);
});

test("a free local seat may ask again, up to the guard of 5", async () => {
  const { calls } = await run({
    extra: { allowAsk: true },
    work: (prompt, n) => `<rt-ask to="Lead">Question ${n}?</rt-ask>`, // never stops asking
    deps: { isLocal: () => true },
  });
  assert.equal(calls.filter((c) => c.role === "lead" && c.kind === "research").length, LOCAL_LIFELINE_GUARD, "stops at the guard, no endless loop");
});

test("a seat may ask the seat of a task it uses without a line on the board", async () => {
  const project = await createProject({ name: "X", kind: "research", goal: "g", seats: structuredClone(SEATS) });
  const { mayAsk } = await import("../src/lib/workspace/loop.js");
  project.run = { plan: { tasks: [{ n: 1, seat: "builder" }, { n: 2, seat: "researcher", uses: [1] }] } };
  const [lead, builder, reviewer, researcher] = project.seats;
  assert.equal(mayAsk(project, project.run.plan.tasks[1], researcher, builder), true, "task 2 uses task 1, the Builder's");
  assert.equal(mayAsk(project, project.run.plan.tasks[1], researcher, lead), true, "the Lead, always");
  assert.equal(mayAsk(project, project.run.plan.tasks[1], researcher, reviewer), false, "no line, no use: no");
});

test("the Reviewer gets the worker's hand-off note, and its caveat reaches the next task", async () => {
  const { calls } = await run({
    tasks: 2,
    work: (prompt, n) => `Step done.\n<handoff>WORKER-NOTE-${n} assumed 7 classes.</handoff>`,
    review: (prompt) => JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok", handoff: /Step 1/.test(prompt) ? "REVIEWER-CAVEAT check the legend" : "" }),
  });
  const firstReview = calls.find((c) => c.kind === "review");
  assert.match(firstReview.prompt, /WORKER-NOTE-1/);
  const second = calls.filter((c) => c.kind === "research")[1];
  assert.match(second.prompt, /The Reviewer of task 1: REVIEWER-CAVEAT check the legend/);
});

// ---------- reviewer findings (2026-11-30) ----------

test("big reusable assets are shortened and share a small budget (they're paid on every call)", async () => {
  const big = (n) => ({ path: `assets/big-${n}.md`, text: `ASSET-${n} ` + "x".repeat(20000) });
  const { calls } = await run({ deps: { brainAssets: async () => [big(1), big(2), big(3)] } });
  const work = calls.find((c) => c.kind === "research");
  assert.ok(work.system.length < 4000 + 2400 + 3000, `system prompt is ${work.system.length} chars`);
  assert.match(work.system, /ASSET-1/);
  assert.match(work.system, /ASSET-2/);
  assert.ok(!/ASSET-3/.test(work.system), "the third doesn't fit the assets budget");
});

test("a local seat asking a PAID teammate gets 1 answer, not 5", async () => {
  const { calls, project } = await run({
    extra: { allowAsk: true },
    work: (prompt, n) => `<rt-ask to="Lead">Question ${n}?</rt-ask>`,
    deps: { isLocal: (id) => id === "deepseek-chat" }, // the Researcher is "local"; the Lead (claude) is paid
  });
  assert.equal(calls.filter((c) => c.role === "lead" && c.kind === "research").length, 1);
  assert.ok(project.messages.some((m) => /a paid AI answers one question per task/.test(m.text ?? "")));
});

test("look-up tags left in the follow-up answer never reach the saved result", async () => {
  const { project } = await run({
    work: () => `<rt-brain-search query="flood"/>`, // asks again even after the results
    deps: { brainSearch: async () => [], brainRead: async () => null },
  });
  assert.ok(!/rt-brain/.test(project.run.results[0]?.text ?? ""), project.run.results[0]?.text);
});

test("Stop pressed during a Lifeline follow-up: no new paid question", async () => {
  let stop = false;
  const { calls } = await run({
    extra: { allowAsk: true },
    work: (prompt, n) => {
      if (n === 2) stop = true; // Stop pressed while the seat answered with the teammate's reply
      return `<rt-ask to="Lead">Question ${n}?</rt-ask>`;
    },
    deps: { isLocal: () => true, stopped: () => stop },
  });
  assert.equal(calls.filter((c) => c.role === "lead" && c.kind === "research").length, 1);
});

test("learnings wait for the task to pass review: a failing round teaches nothing", async () => {
  const queued = [];
  let reviews = 0;
  await run({
    work: (prompt, n) => `Try ${n}.\n<rt-brain-learn folder="assets" name="try-${n}">value ${n}</rt-brain-learn>`,
    review: () => JSON.stringify({ checks: [{ pass: ++reviews >= 2, why: "x" }], summary: "s" }),
    deps: { queueSuggestions: async (s) => (queued.push(...s.map((x) => x.file)), s.map((x) => ({ file: x.file, ok: true }))) },
  });
  assert.deepEqual(queued, ["assets/try-2.md"], "only the round that passed");
});

test("a learning that can't be saved straight away (the note exists) waits in suggestions", async () => {
  const items = takeBrainLearnings(`<rt-brain-learn folder="assets" name="ramp">A</rt-brain-learn>`).items;
  const queued = [];
  const r = await processLearnings({ name: "P" }, { growthMode: () => "auto", saveLearning: async () => ({ ok: false, error: "exists" }), queueSuggestions: async (s) => (queued.push(s[0].file), [{ ok: true }]) }, { name: "Builder", role: "builder" }, items);
  assert.deepEqual(r, { saved: [], queued: ["assets/ramp.md"] });
});

test("an AI can't file a learning under corrections (that folder is the person's own fixes)", () => {
  assert.equal(takeBrainLearnings(`<rt-brain-learn folder="corrections" name="x">y</rt-brain-learn>`).items[0].folder, "learnings");
});

// ---------- the Brain store side: what seats may read, and saving a learning ----------
import { setBrainIO, memoryIO as brainMemory, notesForSeats, saveLearning, readNote, loadQueue } from "../src/lib/brain/store.js";
import { set } from "../src/lib/storage.js";
import { state } from "../src/state.js";

async function brainWith(files) {
  setBrainIO(brainMemory({ "map.md": "# Map\n", "changelog.md": "# Changelog\n", ...files }));
  await set("brainQueue", []);
  state.apiKeys = {};
  state.settings.brainInPrompts = true;
}

test("seats only see notes a chat may get: no private or archived notes, nothing when the Brain is off", async () => {
  await brainWith({ "assets/ramp.md": "# Ramp\nblues", "me/health.md": "private: true\n# Health", "archive/old.md": "# Old" });
  const paths = (await notesForSeats()).map((f) => f.path);
  assert.ok(paths.includes("assets/ramp.md"));
  assert.ok(!paths.includes("me/health.md") && !paths.includes("archive/old.md"));
  state.settings.brainInPrompts = false;
  assert.deepEqual(await notesForSeats(), []);
  state.settings.brainInPrompts = true;
});

test("saveLearning saves a NEW note at once (logged, nothing left waiting) but never adds to an existing one", async () => {
  await brainWith({ "assets/mine.md": "# Mine\nThe person's own note." });
  const info = { seat: "Researcher", seatId: "researcher", modelId: "m", from: "Maps", why: "w" };
  const ok = await saveLearning("assets/new-ramp.md", "# New ramp\nblues", info);
  assert.equal(ok.ok, true);
  assert.match(await readNote("assets/new-ramp.md"), /New ramp/);
  assert.match(await readNote("changelog.md"), /assets\/new-ramp\.md/, "the changelog records it");
  assert.equal((await loadQueue()).length, 0);
  const no = await saveLearning("assets/mine.md", "AI text", info);
  assert.equal(no.ok, false);
  assert.equal(await readNote("assets/mine.md"), "# Mine\nThe person's own note.", "the person's note is untouched");
});

test("after a look-up, a later round is told not to look up again (so it can't end with an empty answer)", async () => {
  let reviews = 0;
  const { calls } = await run({
    work: (prompt, n) => (n === 1 ? `<rt-brain-search query="ramp"/>` : `Answer ${n}.`),
    review: () => JSON.stringify({ checks: [{ pass: ++reviews >= 2, why: "x" }], summary: "s" }),
    deps: { brainSearch: async () => [{ path: "assets/a.md", line: "# A" }], brainRead: async () => null },
  });
  const work = calls.filter((c) => c.kind === "research");
  assert.equal(work.length, 3, "first call, look-up follow-up, round 2");
  assert.match(work[2].prompt, /You already looked things up; don't look anything up again\./);
  assert.match(work[2].prompt, /assets\/a\.md/, "round 2 still has the results");
});

// ---------- final checks (owner's Phase 7 list, 2026-11-30) ----------
import { takeHandoff } from "../src/lib/workspace/plan.js";
import { layoutConstellation } from "../src/lib/brain/mapLayout.js";
import { projectTalk } from "../src/lib/workspace/office.js";

test("hand-off notes: the tag, a cut-off tag, a Markdown heading, and the Builder fallback", () => {
  assert.equal(takeHandoff("Done.\n<handoff>Check the legend.</handoff>").handoff, "Check the legend.");
  assert.equal(takeHandoff("Done.\n<handoff>Check the leg").handoff, "Check the leg");
  assert.equal(takeHandoff("Done.\n\n## Handoff\nCheck the legend next.").handoff, "Check the legend next.");
  assert.equal(takeHandoff("Made the legend for the flood map.", { fallbackFiles: ["legend.html"] }).handoff, "Files touched: legend.html. Made the legend for the flood map.");
});

test("the Constellation is the same every time and keeps a dragged note where it was put", () => {
  const paths = ["map.md", "assets/a.md", "sources/b.md", "projects/x/README.md"];
  assert.deepEqual(layoutConstellation(paths), layoutConstellation([...paths].reverse()));
  const pinned = new Map([["assets/a.md", { x: 50, y: 60 }]]);
  const n = layoutConstellation(paths, { pinned }).nodes.find((x) => x.path === "assets/a.md");
  assert.deepEqual([n.x, n.y], [50, 60]);
});

test("a part-of-file edit works in a two-Builder comparison (the attempt starts from the project's file)", async () => {
  const seats = [...structuredClone(SEATS), { role: "builder", key: "builder-2", name: "Builder 2", modelId: "deepseek-chat" }];
  const project = await createProject({ name: "Cmp", kind: "website", goal: "Change the title", seats });
  const files = filesFor(project.folder);
  await files.write("index.html", "<h1>Old title</h1>\n");
  const ask = async ({ seat, prompt, kind }) => {
    const r = (text) => ({ text, costUsd: 0.001, inTok: 10, outTok: 10 });
    if (kind === "plan") return r(JSON.stringify({ summary: "One step.", tasks: [{ title: "Change the title", seat: "builder", checks: ["title changed"] }] }));
    if (kind === "review") return r(JSON.stringify({ winner: "A", why: "fine", checks: [{ pass: true, why: "ok" }], summary: "ok" }));
    if (seat.role === "builder") return r(`<rt-edit path="index.html"><find>Old title</find><replace>New by ${seat.name}</replace></rt-edit>Done.`);
    return r("All done.");
  };
  const deps = { ask, canEdit: () => true, files, approve: async () => true, notes: async () => ({ notes: [] }), queueSuggestions: async () => [], save: (p) => saveProject(p) };
  await intake(project, deps);
  project.run.plan.tasks[0].compareWith = "builder-2";
  await runPlan(project, deps);
  const names = (await files.list()).map(([p]) => p);
  const a = names.find((p) => p.startsWith("attempts/") && p.endsWith("index.html") && !p.includes("2"));
  const b = names.find((p) => p.startsWith("attempts/") && p.endsWith("index.html") && p.includes("2"));
  assert.ok(a && b, `both attempts made: ${names.join(", ")}`);
  assert.match(await files.read(a), /New by Builder</);
  assert.match(await files.read(b), /New by Builder 2</);
  assert.match(await files.read("index.html"), /New by Builder</, "the winner's file is the project's now");
});

test("office talk tells a seat about a teammate's notes by name, also for custom seat names", () => {
  const project = { seats: [{ role: "builder", name: "Maker" }, { role: "researcher", name: "Scout" }], run: { status: "running", taskIndex: 0, plan: { tasks: [{ n: 1, title: "x", seat: "researcher", state: "passed" }] }, results: [{ n: 1, seat: "Scout", handoff: "note" }] } };
  const lines = (key) => new Set([0, 0.4, 0.99].map((r) => projectTalk(project, key, () => r)));
  assert.ok([...lines("builder")].includes("Read the Scout's notes. Helpful!"));
  assert.ok(![...lines("researcher")].includes("Read the Scout's notes. Helpful!"), "not about its own notes");
});
