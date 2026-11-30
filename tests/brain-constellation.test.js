// Phase 4 (2026-11-30): the Constellation map, agent rules (Train agents), the training guide,
// Recently approved with Undo, and the Brain annex beside a project's table.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { layoutConstellation, groupOf, GROUPS, MAX_NODES } from "../src/lib/brain/mapLayout.js";
import { parseRules, rulesNote, rulesText, pickNotes, RULES_NOTE } from "../src/lib/brain/context.js";
import { TRAINING_INSIGHTS } from "../src/lib/brain/trainingGuide.js";
import { setBrainIO, memoryIO, proposeChange, approveChange, recentApprovals, undoApproval, readNote, MAX_RECENT } from "../src/lib/brain/store.js";
import { set } from "../src/lib/storage.js";
import { state } from "../src/state.js";
import { annexNotes, seatDoing } from "../src/ui/brainAnnex.js";
import { beamWords, chipSpot } from "../src/ui/synapseBeams.js";

const PATHS = ["map.md", "learnings.md", "corrections.md", "me/README.md", "projects/flood/README.md", "projects/flood/decisions.md", "assets/blues.md", "assets/fonts.md", "sources/fema.md", "skills/sum.md", "misc.md"];

test("Constellation: the same notes always land in the same places (no jumping on redraw)", () => {
  const a = layoutConstellation(PATHS, { links: [["map.md", "learnings.md"], ["assets/blues.md", "projects/flood/README.md"]] });
  const b = layoutConstellation([...PATHS].reverse(), { links: [["map.md", "learnings.md"], ["assets/blues.md", "projects/flood/README.md"]] });
  assert.deepEqual(a, b);
  for (const n of a.nodes) assert.ok(n.x >= 24 && n.x <= 676 && n.y >= 24 && n.y <= 496, `${n.path} stays on the map`);
  assert.equal(a.nodes.find((n) => n.path === "map.md").hub, true);
  assert.equal(a.edges.length, 2);
});

test("Constellation: a note the person dragged stays exactly where it was put", () => {
  const pinned = new Map([["assets/blues.md", { x: 100, y: 400 }]]);
  const { nodes } = layoutConstellation(PATHS, { pinned });
  const n = nodes.find((x) => x.path === "assets/blues.md");
  assert.deepEqual([n.x, n.y, n.pinned], [100, 400, true]);
  const free = layoutConstellation(PATHS).nodes.find((x) => x.path === "assets/blues.md");
  assert.notDeepEqual([free.x, free.y], [100, 400]);
});

test("Constellation: notes with more links are bigger, and a huge Brain is capped", () => {
  const links = [["assets/blues.md", "map.md"], ["assets/blues.md", "learnings.md"], ["assets/blues.md", "misc.md"], ["assets/blues.md", "sources/fema.md"]];
  const { nodes } = layoutConstellation(PATHS, { links });
  assert.ok(nodes.find((n) => n.path === "assets/blues.md").r > nodes.find((n) => n.path === "assets/fonts.md").r);
  const many = Array.from({ length: 400 }, (_, i) => `n${i}.md`);
  const big = layoutConstellation(many);
  assert.equal(big.nodes.length, MAX_NODES);
  assert.equal(big.hidden, 400 - MAX_NODES);
});

test("assets/ and sources/ get their own color groups", () => {
  assert.equal(groupOf("assets/blues.md"), "assets");
  assert.equal(groupOf("sources/fema.md"), "sources");
  assert.equal(groupOf("learnings/gis.md"), "learnings");
  assert.ok(GROUPS.includes("assets") && GROUPS.includes("sources"));
});

test("agent rules: read, written back, and only the ones that are on and for this job reach an AI", () => {
  const text = "# Rules\n\n- [x] (Every agent) Use metric units.\n- [ ] (Builder) Off for now.\n- [x] (builder) Small changes only.\n- [x] (Reviewer) Be strict.\nnot a rule";
  const rules = parseRules(text);
  assert.equal(rules.length, 4);
  assert.deepEqual(rules[2], { on: true, who: "Builder", text: "Small changes only.", known: true });
  assert.deepEqual(parseRules(rulesNote(rules)), rules, "round trip");
  assert.equal(rulesText(rules, "builder"), "# Rules from the person (follow them)\n- Use metric units.\n- Small changes only.\n");
  assert.equal(rulesText(rules), "# Rules from the person (follow them)\n- Use metric units.\n", "a chat gets the Every agent rules");
  const files = [{ path: "map.md", text: "# Map" }, { path: RULES_NOTE, text }];
  const sent = pickNotes("anything", files, { role: "reviewer", mode: "code" }).find((n) => n.path === RULES_NOTE);
  assert.match(sent.text, /Be strict/);
  assert.ok(!/Small changes only|Off for now/.test(sent.text), "a Reviewer doesn't get the Builder's rules, and off rules go nowhere");
});

test("the training guide only has principles with a checked source and a rule to add", () => {
  assert.equal(TRAINING_INSIGHTS.length, 7); // 5, then 2 more once their sources were found (2026-11-30)
  for (const t of TRAINING_INSIGHTS) {
    assert.ok(t.title && t.summary && t.rule && t.source, t.id);
    assert.match(t.url, /^https:\/\/(www\.anthropic\.com|github\.com|gist\.github\.com|genai\.owasp\.org)\//, t.id);
    assert.ok(["Every agent", "Builder"].includes(t.who));
  }
});

// ---------- Recently approved with Undo ----------

beforeEach(async () => {
  setBrainIO(memoryIO({ "map.md": "# Map\n", "changelog.md": "# Changelog\n", "learnings.md": "# Learnings\n" }));
  await set("brainQueue", []);
  await set("brainApproved", []);
  state.apiKeys = {};
});

test("an approved new note shows in Recently approved, and Undo deletes it", async () => {
  const p = await proposeChange({ file: "assets/ramp.md", action: "append", text: "# Ramp\nblues", seat: "Researcher", why: "w" });
  assert.equal((await approveChange(p.proposal.id)).ok, true);
  const [r] = await recentApprovals();
  assert.equal(r.file, "assets/ramp.md");
  assert.equal(r.created, true);
  assert.equal((await undoApproval(r.id)).ok, true);
  assert.equal(await readNote("assets/ramp.md"), null);
  assert.equal((await recentApprovals()).length, 0);
});

test("Undo of an addition puts the note back as it was, but not over a later change", async () => {
  const p = await proposeChange({ file: "learnings.md", action: "append", text: "- Use UTM 16N.", seat: "Lead", why: "w" });
  await approveChange(p.proposal.id);
  const [r] = await recentApprovals();
  assert.equal(r.created, false);
  assert.equal((await undoApproval(r.id)).ok, true);
  assert.equal(await readNote("learnings.md"), "# Learnings\n");
  // Changed again after approving: Undo refuses, so the later change isn't lost.
  const q = await proposeChange({ file: "learnings.md", action: "append", text: "- Second.", seat: "Lead", why: "w" });
  await approveChange(q.proposal.id);
  const { writeNote } = await import("../src/lib/brain/store.js");
  await writeNote("learnings.md", "# Learnings\nMy own edit.\n", { seat: "You", approver: "you" });
  const [r2] = await recentApprovals();
  const res = await undoApproval(r2.id);
  assert.equal(res.ok, false);
  assert.match(res.error, /changed since it was approved/);
  assert.equal(await readNote("learnings.md"), "# Learnings\nMy own edit.\n");
});

test("only the last 10 approvals are kept", async () => {
  for (let i = 0; i < 12; i++) {
    const p = await proposeChange({ file: `assets/n${i}.md`, action: "append", text: `# N${i}`, seat: "R", why: "w" });
    await approveChange(p.proposal.id);
  }
  const list = await recentApprovals();
  assert.equal(list.length, MAX_RECENT);
  assert.equal(list[0].file, "assets/n11.md", "newest first");
});

// ---------- Brain annex and beams ----------

test("the annex shows the project's own notes first, plus assets, sources and the core notes", () => {
  const got = annexNotes([...PATHS, "projects/other/README.md", "me/agent-rules.md"], "Flood");
  assert.deepEqual(got.slice(0, 2), ["projects/flood/README.md", "projects/flood/decisions.md"]);
  assert.ok(got.includes("assets/blues.md") && got.includes("sources/fema.md") && got.includes("me/agent-rules.md"));
  assert.ok(!got.includes("projects/other/README.md") && !got.includes("skills/sum.md") && !got.includes("misc.md"));
});

test("who's who: each seat card says what it's doing now", () => {
  const project = { run: { status: "running", plan: { tasks: [{ n: 3, seat: "builder", checker: "reviewer", state: "review", title: "Legend" }, { n: 4, seat: "researcher", state: "working", title: "Find the flood zones for the county" }] } } };
  assert.equal(seatDoing(project, { role: "builder" }), "Task 3: being checked");
  assert.equal(seatDoing(project, { role: "reviewer" }), "Checking task 3");
  assert.equal(seatDoing(project, { role: "researcher" }), "Task 4: Find the flood zones for th...");
  assert.equal(seatDoing({ run: { status: "planning" } }, { role: "lead" }), "Planning");
  assert.equal(seatDoing({}, { role: "lead" }), "Ready");
});

test("a beam's card says who does what with which note", () => {
  assert.deepEqual(beamWords({ direction: "pull", seat: "Builder", paths: ["assets/blues.md"] }), ["Builder is reading", "assets/blues.md"]);
  assert.deepEqual(beamWords({ direction: "pull", seat: "Builder", paths: ["a/x.md", "b/y.md", "c/z.md"] }), ["Builder is reading", "3 notes: x.md, y.md..."]);
  assert.equal(beamWords({ direction: "suggest", seat: "Researcher", paths: ["s.md"] })[0], "Researcher suggests a note (waits for your OK)");
  assert.equal(beamWords({ direction: "write", seat: "Lead", paths: ["s.md"] })[0], "Lead saved a new note");
  assert.ok(chipSpot("lead", 500).y < chipSpot("researcher", 500).y, "Lead at the top");
});

// ---------- reviewer findings (2026-11-30) ----------
import { rulesNoteFrom } from "../src/lib/brain/context.js";
import { runLookups } from "../src/lib/workspace/seatBrain.js";

test("a rule for an unknown name (a typo) goes to nobody, never to every agent", () => {
  const rules = parseRules("- [x] (Bulder) Only for the builder.\n- [x] (Every agent) Be kind.");
  assert.equal(rules[0].known, false);
  assert.equal(rulesText(rules, "builder"), "# Rules from the person (follow them)\n- Be kind.\n");
  assert.equal(rulesText(rules), "# Rules from the person (follow them)\n- Be kind.\n");
});

test("saving the rules keeps everything else the person wrote in the note", () => {
  const old = "# My rules\n\nWritten by me, keep this.\n\n- [x] (Every agent) Old rule.\n\n## Notes\nAlso keep this.\n";
  const out = rulesNoteFrom(old, [{ on: false, who: "Builder", text: "New rule." }]);
  assert.equal(out, "# My rules\n\nWritten by me, keep this.\n\n- [ ] (Builder) New rule.\n\n## Notes\nAlso keep this.\n");
  assert.match(rulesNoteFrom("", [{ on: true, who: "Lead", text: "x" }]), /^# Rules for the agents/);
});

test("an approval that changed nothing isn't offered for Undo (it would put back an unrelated version)", async () => {
  const p = await proposeChange({ file: "learnings.md", action: "replace", text: "# Learnings\n", seat: "Lead", why: "w" });
  if (p.ok && !p.duplicate) await approveChange(p.proposal.id);
  assert.equal((await recentApprovals()).length, 0);
});

test("Undo refuses when the approved note was deleted afterwards (it would bring it back)", async () => {
  // learnings.md is a protected note (it can't be deleted), so this uses an ordinary note. Before, the
  // check only ran "if" the delete worked, so the test passed without checking anything.
  const { writeNote, deleteFromBrain } = await import("../src/lib/brain/store.js");
  await writeNote("assets/gone.md", "# Gone\n", { seat: "You", approver: "you" });
  const p = await proposeChange({ file: "assets/gone.md", action: "append", text: "- x", seat: "Lead", why: "w" });
  assert.equal((await approveChange(p.proposal.id)).ok, true);
  assert.equal((await deleteFromBrain("assets/gone.md")).ok, true);
  assert.equal(await readNote("assets/gone.md"), null);
  const [r] = await recentApprovals();
  assert.equal(r.created, false); // the note was there before the approval
  const res = await undoApproval(r.id);
  assert.equal(res.ok, false);
  assert.match(res.error, /isn't in the Brain any more/);
});

test("a seat's look-up passes its job, so the agent rules note shows only its own rules", async () => {
  const seen = [];
  const out = await runLookups({ brainRead: async (path, role) => (seen.push([path, role]), "rules for you") }, { name: "Builder", role: "builder" }, [{ type: "read", path: RULES_NOTE }]);
  assert.deepEqual(seen, [[RULES_NOTE, "builder"]]);
  assert.match(out, /rules for you/);
});
