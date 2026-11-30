// Audit 2026-11-30, P2 + dead-code cleanup (Builder D2): leaks, the Brain helper's live redraw,
// the removed top-bar ticker, and the standing instructions for an app in agent mode.
// Fake AIs only (no real calls, $0). The DOM fixes are checked in the source (no browser here).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { callCost, callCostChars, estimateRun } from "../src/lib/workspace/costGuard.js";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, runPlan, messageSeat } from "../src/lib/workspace/loop.js";
import { ACTIONS_HOW } from "../src/lib/workspace/actions.js";
import { pickNotes, RULES_NOTE } from "../src/lib/brain/context.js";
import { BRAIN_TOOLS_HOW, BRAIN_LEARN_HOW } from "../src/lib/workspace/seatBrain.js";

const src = (path) => readFileSync(path, "utf8");

// ---------- costGuard: estimates from a character count ----------

test("callCostChars costs the same as callCost on a string that long (no dummy string needed)", () => {
  for (const id of ["claude-opus-5-5", "deepseek-chat", "ollama:qwen3:8b"]) {
    for (const n of [0, 1, 3999, 16000]) assert.equal(callCostChars(id, n, "chat"), callCost(id, "x".repeat(n), "chat"), `${id} at ${n} chars`);
  }
  assert.equal(callCostChars("", 100), 0, "no model: nothing to pay");
  assert.equal(callCostChars("mystery-model", 100), null, "unknown price stays unknown");
  assert.equal(callCostChars("deepseek-chat", -5), callCostChars("deepseek-chat", 0), "a negative length counts as empty");
});

test("estimateRun gives the same numbers as before (it now counts characters instead of building a string)", () => {
  const seats = [{ role: "lead", modelId: "claude-opus-5-5" }, { role: "builder", modelId: "deepseek-chat" }, { role: "reviewer", modelId: "deepseek-chat" }];
  const tasks = [{ seat: "builder", checker: "reviewer" }];
  const est = estimateRun({ tasks, seats, promptChars: 4000, cap: 3 });
  const one = (id, kind) => callCost(id, "x".repeat(4000), kind);
  const low = one("deepseek-chat", "build") + one("deepseek-chat", "review") + one("claude-opus-5-5", "summary");
  assert.ok(Math.abs(est.low - low) < 1e-12, `${est.low} vs ${low}`);
  assert.equal(est.unknown, false);
});

// ---------- P2: leaks and redraws (source checks) ----------

test("P2: replacing an open canvas removes the old one's listeners and focus trap first", () => {
  const canvas = src("src/ui/canvas.js");
  const open = canvas.slice(canvas.indexOf("export async function openCanvas"));
  assert.match(open.slice(0, 300), /dropPanel\(\)/, "openCanvas tears the old panel down");
  assert.doesNotMatch(open.slice(0, 300), /panel\?\.remove\(\)/, "not just removing the element");
  assert.match(canvas, /function dropPanel\(\) \{[\s\S]*?untrap\?\.\(\);[\s\S]*?unhook\?\.\(\);/);
});

test("P2: a popover closed at once never leaves its outside-click listener behind", () => {
  const focus = src("src/ui/focus.js");
  assert.match(focus, /const outsideTimer = setTimeout\(/);
  assert.match(focus, /clearTimeout\(outsideTimer\)/);
});

test("P2: Home card resizing also ends on pointercancel", () => {
  const today = src("src/ui/todayView.js");
  assert.match(today, /addEventListener\("pointercancel", up\)/);
  assert.match(today, /removeEventListener\("pointercancel", up\)/);
});

test("P2: the Brain helper redraws its live answer once per frame and builds no 16,000-character string", () => {
  const helper = src("src/ui/brainHelper.js");
  assert.doesNotMatch(helper, /"x"\.repeat/);
  assert.match(helper, /requestAnimationFrame/);
  assert.match(helper, /onToken: \(t\) => \(\(chat\.live \+= t\), drawLiveSoon\(\)\)/);
});

test("P2: hidden Chat isn't rebuilt on every settings save; it catches up when it shows again", () => {
  const chat = src("src/ui/chatView.js");
  assert.doesNotMatch(chat, /on\("settings", renderChat\)/);
  assert.match(chat, /on\("settings", \(\) => \(state\.mode === "chat" \? renderChat\(\) : \(settingsChanged = true\)\)\)/);
});

test("P2: Team boards are swept on chat and page changes; Projects stops its office, annex and board watcher when left", () => {
  const board = src("src/ui/teamBoard.js");
  assert.match(board, /on\("activeChat", \(\) => queueMicrotask\(sweepBoards\)\)/);
  assert.match(board, /on\("mode", \(\) => queueMicrotask\(sweepBoards\)\)/);
  const ws = src("src/ui/workspaceView.js");
  assert.match(ws, /on\("mode", leaveProjectsPage\)/);
  const leave = ws.slice(ws.indexOf("function leaveProjectsPage"), ws.indexOf("function leaveProjectsPage") + 300);
  for (const call of ["stopOffice()", "stopAnnex()", "boardObserver?.disconnect()"]) assert.ok(leave.includes(call), call);
  const annex = src("src/ui/brainAnnex.js");
  assert.match(annex, /await brainFiles\(\);\s*if \(a !== current\) return;/, "a slow notes read can't draw into a closed annex");
});

test("cleanup: the dead top-bar ticker and lib/ticker.js are gone, and nothing imports them", () => {
  assert.equal(existsSync("src/lib/ticker.js"), false);
  const topbar = src("src/ui/topbar.js");
  for (const dead of ["lib/ticker.js", "tickerText", "costBtn", "planRing", "isLocalModel", "costs.js"]) assert.ok(!topbar.includes(dead), `${dead} is gone from topbar.js`);
  assert.ok(!src("src/styles/team.css").includes(".ticker-"), "no ticker CSS");
  assert.ok(!/\.cost-btn|\.plan-ring|\.plan-name/.test(src("src/styles/app.css")), "no top-bar spend CSS");
});

test("cleanup: undefined CSS variables are replaced with real tokens", () => {
  assert.ok(!src("src/styles/v095-chat.css").includes("--space-2"));
  assert.ok(!src("src/styles/brain.css").includes("--br-left"));
});

// ---------- An app in agent mode gets the seat's rules, Brain notes and Agent ----------

beforeEach(() => setProjectIO(memoryIO()));

const BRAIN = [
  { path: "map.md", text: "# Map\n\nMAP-NOTE about the person." },
  { path: "corrections.md", text: "# Corrections\n\n- CORRECTION-7 never use rainbow ramps." },
  { path: RULES_NOTE, text: "# Rules\n\n- [x] (Builder) BUILDER-RULE comment every function.\n- [x] (Reviewer) REVIEWER-RULE be strict.\n" },
];

/** A website project whose Builder is a subscription app in agent mode (fake). */
async function agentProject() {
  const seats = [
    { role: "lead", name: "Lead", modelId: "deepseek-chat" },
    { role: "builder", name: "Builder", modelId: "sub:claude-code", agentId: "a-tidy" },
    { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
  ];
  const project = await createProject({ name: "Site", kind: "website", goal: "Make a page", seats });
  const agentCalls = [];
  const ask = async ({ seat, kind }) => {
    const r = (text) => ({ text, costUsd: 0, inTok: 1, outTok: 1 });
    if (kind === "plan") return r(JSON.stringify({ summary: "s", tasks: [{ title: "Make the page", seat: "builder", checks: ["page exists"] }] }));
    if (kind === "review") return r(JSON.stringify({ checks: [{ pass: true, why: "ok" }], summary: "ok" }));
    return r(seat.role === "lead" ? "Done." : "ok");
  };
  const files = filesFor(project.folder);
  const deps = {
    ask,
    runAgent: async ({ seat, prompt, system }) => {
      agentCalls.push({ seat: seat.name, prompt, system });
      await files.write("index.html", "<h1>Hi</h1>\n");
      return { text: "Made index.html.", costUsd: 0 };
    },
    isAgent: (id) => id === "sub:claude-code",
    canEdit: () => true,
    files,
    approve: async () => true,
    notes: async (q, opts = {}) => ({ notes: pickNotes(q, BRAIN, opts) }),
    agent: (id) => (id === "a-tidy" ? { name: "Tidy coder", instructions: "PERSONA-LINE keep it short." } : null),
    queueSuggestions: async () => [],
    save: (p) => saveProject(p),
  };
  return { project, deps, agentCalls };
}

test("an app in agent mode gets the Builder's rules, corrections, Brain notes and Agent, but no action or look-up tags", async () => {
  const { project, deps, agentCalls } = await agentProject();
  await intake(project, deps);
  await runPlan(project, deps);
  assert.equal(agentCalls.length, 1, "the app ran once");
  const { system } = agentCalls[0];
  assert.match(system, /You are the Builder/);
  assert.match(system, /BUILDER-RULE/);
  assert.match(system, /CORRECTION-7/);
  assert.match(system, /PERSONA-LINE/, "the seat's Agent comes along");
  assert.doesNotMatch(system, /REVIEWER-RULE/, "only the Builder's own rules");
  assert.ok(!system.includes(ACTIONS_HOW), "the app edits files itself: no action-tag instructions");
  assert.ok(!system.includes(BRAIN_TOOLS_HOW.slice(0, 60)), "no look-up instructions (nothing reads them)");
  assert.ok(!system.includes(BRAIN_LEARN_HOW.slice(0, 60)), "no learn instructions (nothing reads them)");
});

test("a message to an agent-mode Builder gets the same standing instructions", async () => {
  const { project, deps, agentCalls } = await agentProject();
  await messageSeat(project, deps, project.seats[1], "Add a footer please");
  assert.equal(agentCalls.length, 1);
  assert.match(agentCalls[0].system, /BUILDER-RULE/);
  assert.match(agentCalls[0].system, /PERSONA-LINE/);
  assert.match(agentCalls[0].prompt, /Add a footer please/);
});

test("the Brain failing doesn't stop an agent-mode Builder (it still gets its job)", async () => {
  const { project, deps, agentCalls } = await agentProject();
  deps.notes = async () => {
    throw new Error("Brain folder missing");
  };
  await messageSeat(project, deps, project.seats[1], "Hello");
  assert.equal(agentCalls.length, 1);
  assert.match(agentCalls[0].system, /You are the Builder/);
});
