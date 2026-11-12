// Tests for the v0.99 Agent desk: reading the Manager's plan, the status
// sentences, agent titles, the cost estimate, and the agent presets.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePlan,
  statusLine,
  stepEvent,
  agentTitle,
  estimatePlanCost,
  estimatePlanningCost,
  costsMoney,
  managerPrompt,
  stepPrompt,
  finalPrompt,
  totalStats,
  MAX_STEPS,
  STEP_TOKENS,
  PLAN_TOKENS,
} from "../src/lib/orchestrator.js";
import { costLine, estimateDiscussionCost } from "../src/lib/discussion.js";
import { upgradeTeamDefaults, ensureManager, teamAgents, managerAgent, DEFAULT_PERSONAS, TEAM_PRESETS } from "../src/lib/personas.js";
import { mentionTargets, parseMentions } from "../src/lib/mentions.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);

const agents = [
  { id: "researcher", name: "Research Agent", modelId: "ollama:qwen3:8b" },
  { id: "reviewer", name: "Reviewer Agent" },
  { id: "coach", name: "Career Coach", modelId: "api:gone/model" },
];
const usableIds = ["ollama:qwen3:8b", "api:deepseek/deepseek-v4.1-flash", "api:openai/gpt-5-mini"];
const LABELS = {
  "ollama:qwen3:8b": "Qwen3 8B",
  "api:deepseek/deepseek-v4.1-flash": "DeepSeek V4.1 Flash",
  "api:openai/gpt-5-mini": "gpt-5-mini",
};
const labelOf = (id) => LABELS[id] ?? id;
const nameOf = (id) => agents.find((a) => a.id === id)?.name ?? id;

// ---------- parsePlan ----------

test("parsePlan reads a plan inside a ```json fenced block, with text around it", () => {
  const reply = [
    "Here is my plan:",
    "```json",
    '{"steps": [',
    '  {"agent": "researcher", "model": "api:deepseek/deepseek-v4.1-flash", "task": "Find 3 sources", "reason": "Cheap and good at facts"},',
    '  {"agent": "reviewer", "model": "api:openai/gpt-5-mini", "task": "Check the sources"}',
    "]}",
    "```",
    "Let me know!",
  ].join("\n");
  const plan = parsePlan(reply, agents, usableIds);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.steps, [
    { agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash", task: "Find 3 sources", reason: "Cheap and good at facts" },
    { agentId: "reviewer", modelId: "api:openai/gpt-5-mini", task: "Check the sources" },
  ]);
  assert.deepEqual(plan.notes, []);
});

test("parsePlan accepts bare JSON, a bare list, and agents named by name in any case", () => {
  const bare = parsePlan('{"steps":[{"agent":"researcher","model":"ollama:qwen3:8b","task":"Look it up"}]}', agents, usableIds);
  assert.equal(bare.ok, true);
  const list = parsePlan('[{"agent":"REVIEWER AGENT","model":"ollama:qwen3:8b","task":"Review"}]', agents, usableIds);
  assert.equal(list.ok, true);
  assert.equal(list.steps[0].agentId, "reviewer");
});

test("parsePlan: bad or empty JSON gives the plain-English error", () => {
  for (const reply of ["", "I think the researcher should go first.", '{"steps": [ {"agent": "researcher", ', '{"steps": "none"}', '{"steps": []}', null]) {
    const plan = parsePlan(reply, agents, usableIds);
    assert.equal(plan.ok, false, String(reply));
    assert.equal(plan.error, "The Manager's plan couldn't be read.");
  }
});

test("parsePlan drops unknown agents and steps with no task, and says so", () => {
  const reply = JSON.stringify({
    steps: [
      { agent: "hacker", model: "ollama:qwen3:8b", task: "Do something" },
      { agent: "researcher", model: "ollama:qwen3:8b", task: "   " },
      { agent: "reviewer", model: "ollama:qwen3:8b", task: "Review it" },
    ],
  });
  const plan = parsePlan(reply, agents, usableIds);
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.steps.map((s) => s.agentId), ["reviewer"]);
  assert.equal(plan.notes.length, 2);
  assert.match(plan.notes[0], /hacker/);
  // Only unknown agents: nothing left to run, so it's an error.
  assert.equal(parsePlan('{"steps":[{"agent":"nobody","model":"ollama:qwen3:8b","task":"x"}]}', agents, usableIds).ok, false);
});

test("parsePlan swaps a model that can't answer for the agent's own model, then the fallback", () => {
  // Researcher: its own model (Qwen3 8B) can answer.
  const own = parsePlan('{"steps":[{"agent":"researcher","model":"claude-opus-5-5","task":"Find it"}]}', agents, usableIds);
  assert.equal(own.steps[0].modelId, "ollama:qwen3:8b");
  assert.match(own.notes[0], /another model/);
  // No model given at all: the agent's own model, with no note.
  const none = parsePlan('{"steps":[{"agent":"researcher","task":"Find it"}]}', agents, usableIds);
  assert.equal(none.steps[0].modelId, "ollama:qwen3:8b");
  assert.deepEqual(none.notes, []);
  // Reviewer has no model of its own: the fallback (the Manager's model) is used.
  const fallback = parsePlan('{"steps":[{"agent":"reviewer","model":"gone","task":"Check"}]}', agents, usableIds, "api:openai/gpt-5-mini");
  assert.equal(fallback.steps[0].modelId, "api:openai/gpt-5-mini");
  // Coach's own model is gone too, and there's no fallback: the step is dropped.
  const dropped = parsePlan('{"steps":[{"agent":"coach","model":"gone","task":"Help"}]}', agents, usableIds);
  assert.equal(dropped.ok, false);
});

test("parsePlan keeps at most MAX_STEPS steps", () => {
  const steps = Array.from({ length: 8 }, (_, i) => ({ agent: "researcher", model: "ollama:qwen3:8b", task: `Task ${i + 1}` }));
  const plan = parsePlan(JSON.stringify({ steps }), agents, usableIds);
  assert.equal(MAX_STEPS, 5);
  assert.equal(plan.steps.length, MAX_STEPS);
  assert.equal(plan.steps.at(-1).task, "Task 5");
  assert.match(plan.notes.at(-1), /8 steps; only the first 5/);
});

// ---------- Status sentences ----------

test("statusLine: the exact sentences in the status rows", () => {
  const step = { agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash" };
  const line = (event) => statusLine(event, labelOf, nameOf);
  assert.equal(line({ type: "step-start", step }), "Manager is calling DeepSeek V4.1 Flash to be the Research Agent...");
  assert.equal(line({ type: "plan-start", modelId: "ollama:qwen3:8b" }), "Manager (Qwen3 8B) is planning...");
  assert.equal(line({ type: "step-done", step, stats: { ms: 4200, inputTokens: 900, outputTokens: 350, costUsd: 0.0034 } }), "Research Agent (DeepSeek V4.1 Flash) finished · 4.2 s · 350 tokens · $0.003");
  assert.equal(line({ type: "step-done", step: { agentId: "researcher", modelId: "ollama:qwen3:8b" }, stats: { ms: 1000, inputTokens: 1, outputTokens: 20, costUsd: 0 } }), "Research Agent (Qwen3 8B) finished · 1.0 s · 20 tokens · Free");
  // "Reviewer Agent" already ends in Agent, so it isn't doubled.
  assert.equal(line({ type: "step-failed", step: { agentId: "reviewer", modelId: "x" }, error: "The API key was refused." }), "Reviewer Agent failed: The API key was refused.");
  assert.equal(line({ type: "step-skipped", step: { agentId: "reviewer", modelId: "x" } }), "Reviewer Agent skipped");
  assert.equal(line({ type: "step-stopped", step }), "Research Agent was stopped. What it wrote so far is kept.");
  assert.equal(line({ type: "final-start" }), "Manager is combining the results...");
  assert.equal(line({ type: "stopped" }), "Stopped. Finished steps are kept.");
  assert.equal(line({ type: "nonsense" }), "");
});

test("stepEvent turns a saved step into the right sentence", () => {
  const line = (step) => statusLine(stepEvent(step), labelOf, nameOf);
  assert.equal(line({ agentId: "researcher", modelId: "ollama:qwen3:8b", status: "running" }), "Manager is calling Qwen3 8B to be the Research Agent...");
  assert.equal(line({ agentId: "researcher", modelId: "ollama:qwen3:8b", status: "waiting" }), "Research Agent (Qwen3 8B) waits its turn");
  assert.equal(line({ agentId: "researcher", modelId: "ollama:qwen3:8b", status: "failed", error: "Ollama isn't running." }), "Research Agent failed: Ollama isn't running.");
});

test("agentTitle adds 'Agent' only when the name doesn't end with it", () => {
  assert.equal(agentTitle("Reviewer"), "Reviewer Agent");
  assert.equal(agentTitle("Research Agent"), "Research Agent");
  assert.equal(agentTitle("travel agent"), "travel agent");
  assert.equal(agentTitle("Career Coach"), "Career Coach Agent");
  assert.equal(agentTitle("Agentic helper"), "Agentic helper Agent"); // "Agent" must be a whole last word
  assert.equal(agentTitle(""), "Unnamed Agent");
  assert.equal(agentTitle(undefined), "Unnamed Agent");
});

// ---------- Cost estimate ----------

const PRICES = { "api:deepseek/deepseek-v4.1-flash": { input: 0.3, output: 1.2 }, "sub:claude-code": { input: 0, output: 0, subscription: true } };
const priceOf = (id) => PRICES[id] ?? (id.startsWith("ollama:") ? { input: 0, output: 0 } : null);
const isLocal = (id) => id.startsWith("ollama:");

test("estimatePlanCost: all local is free", () => {
  const e = estimatePlanCost({ steps: [{ modelId: "ollama:qwen3:8b" }, { modelId: "ollama:llama3.2:3b" }], goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(e.turns, 3); // two steps plus the Manager's final answer
  assert.equal(e.allLocal, true);
  assert.equal(e.costUsd, 0);
  assert.equal(costsMoney(e), false);
  assert.equal(costLine(e), "Cost: Free. Every AI picked runs on this PC.");
});

test("estimatePlanCost: priced steps count the goal, instructions and earlier steps", () => {
  const steps = [
    { modelId: "ollama:qwen3:8b", agentId: "researcher" },
    { modelId: "api:deepseek/deepseek-v4.1-flash", agentId: "reviewer" },
  ];
  const e = estimatePlanCost({ steps, goalTokens: 1000, managerModelId: "api:deepseek/deepseek-v4.1-flash", instructionTokens: () => 50, priceOf, isLocal });
  // Step 2: 1000 goal + 50 instructions + 1 earlier step, writes STEP_TOKENS.
  const step2 = ((1000 + 50 + STEP_TOKENS) * 0.3 + STEP_TOKENS * 1.2) / 1e6;
  // Final: goal + both steps' results.
  const final = ((1000 + 2 * STEP_TOKENS) * 0.3 + STEP_TOKENS * 1.2) / 1e6;
  near(e.costUsd, step2 + final);
  assert.equal(e.pricedTurns, 2);
  assert.equal(costsMoney(e), true);
  assert.match(costLine(e, labelOf, { noun: ["AI call", "AI calls"] }), /^Estimated cost: about \$0\.\d+ for 3 AI calls\./);
});

test("estimatePlanCost: plan models and unknown prices are named, not counted", () => {
  const e = estimatePlanCost({ steps: [{ modelId: "sub:claude-code" }, { modelId: "api:mystery/model" }], goalTokens: 10, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(e.costUsd, 0);
  assert.deepEqual(e.planIds, ["sub:claude-code"]);
  assert.deepEqual(e.unknownIds, ["api:mystery/model"]);
  assert.equal(costsMoney(e), true); // an unknown price might cost money
  const onlyPlan = estimatePlanCost({ steps: [{ modelId: "sub:claude-code" }], goalTokens: 10, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(costsMoney(onlyPlan), false); // your plan: no extra charge
  assert.match(costLine(e, labelOf), /sub:claude-code uses your plan.*Cost unknown for api:mystery\/model/);
});

test("estimatePlanCost: no steps means nothing to run; planning estimate is one call", () => {
  const e = estimatePlanCost({ steps: [], goalTokens: 10, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(e.turns, 0);
  assert.equal(costLine(e), "Cost: nothing to run yet.");
  const p = estimatePlanningCost({ promptTokens: 2000, managerModelId: "api:deepseek/deepseek-v4.1-flash", priceOf, isLocal });
  assert.equal(p.turns, 1);
  near(p.costUsd, (2000 * 0.3 + PLAN_TOKENS * 1.2) / 1e6);
});

test("the discussion estimate still gives the same numbers after sharing its code", () => {
  const e = estimateDiscussionCost({ threadTokens: 1000, speakerIds: ["api:deepseek/deepseek-v4.1-flash"], rounds: 2, summarizerId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(e.turns, 3);
  near(e.costUsd, ((1000 * 0.3 + 300 * 1.2) + (1300 * 0.3 + 300 * 1.2)) / 1e6);
  assert.equal(costLine(e).includes("for 3 turns"), true);
});

test("totalStats adds up every call; unknown cost only when nothing was priced", () => {
  const t = totalStats([{ stats: { ms: 1000, inputTokens: 10, outputTokens: 20, costUsd: 0.001 } }, { stats: { ms: 500, inputTokens: 5, outputTokens: 5, costUsd: 0 } }, {}, null]);
  assert.deepEqual(t, { ms: 1500, inputTokens: 15, outputTokens: 25, costUsd: 0.001 });
  assert.equal(totalStats([{ stats: { ms: 1, inputTokens: 1, outputTokens: 1, costUsd: null } }]).costUsd, null);
});

// ---------- Prompts ----------

test("managerPrompt lists the active agents and models and asks for JSON", () => {
  const p = managerPrompt("Plan a trip", [{ id: "researcher", name: "Research Agent", description: "Finds facts" }], [{ id: "ollama:qwen3:8b", label: "Qwen3 8B", kind: "local" }]);
  assert.match(p, /Goal:\nPlan a trip/);
  assert.match(p, /id "researcher": Research Agent\. Finds facts/);
  assert.match(p, /"ollama:qwen3:8b": Qwen3 8B \(free, runs on this PC\)/);
  assert.match(p, /Pick 1 to 5 steps/);
  assert.match(p, /"reason"/);
});

test("stepPrompt shows earlier results; finalPrompt shows them all", () => {
  const done = [{ agentId: "researcher", task: "Find", output: "Three sources." }, { agentId: "reviewer", task: "Check", output: "" }];
  const sp = stepPrompt("Goal X", { task: "Check the sources" }, done, nameOf);
  assert.match(sp, /Result from Research Agent:\nThree sources\./);
  assert.match(sp, /Your task: Check the sources/);
  assert.doesNotMatch(sp, /Result from Reviewer/); // no output yet, so it isn't listed
  assert.doesNotMatch(stepPrompt("Goal X", { task: "First" }, [], nameOf), /found so far/);
  const fp = finalPrompt("Goal X", done, nameOf);
  assert.match(fp, /Research Agent \(task: Find\):\nThree sources\./);
});

// ---------- Agent presets ----------

test("new installs get the Manager and the team presets, with one Manager", () => {
  assert.equal(DEFAULT_PERSONAS.filter((p) => p.manager).length, 1);
  const ids = DEFAULT_PERSONAS.map((p) => p.id);
  for (const id of ["manager", "researcher", "reviewer", "career-coach"]) assert.ok(ids.includes(id), id);
  assert.equal(DEFAULT_PERSONAS.find((p) => p.id === "researcher").name, "Research Agent");
  assert.deepEqual(teamAgents(DEFAULT_PERSONAS).map((p) => p.id), ["researcher", "reviewer", "career-coach"]);
  assert.equal(managerAgent(DEFAULT_PERSONAS).id, "manager");
});

test("upgradeTeamDefaults adds the presets once and only renames an untouched Researcher", () => {
  const oldResearcher = { id: "researcher", name: "Researcher", instructions: DEFAULT_PERSONAS.find((p) => p.id === "researcher").instructions };
  const saved = [{ id: "editor", name: "Editor", instructions: "x" }, oldResearcher];
  const up = upgradeTeamDefaults(saved);
  assert.equal(saved[1].name, "Researcher"); // the saved list isn't changed
  assert.deepEqual(up.map((p) => p.id).sort(), ["career-coach", "editor", "manager", "researcher", "reviewer"]);
  const r = up.find((p) => p.id === "researcher");
  assert.equal(r.name, "Research Agent");
  assert.equal(r.onTeam, true);
  assert.ok(r.description);
  // Running it again changes nothing.
  assert.deepEqual(upgradeTeamDefaults(up), up);
  // An edited Researcher keeps its name, and a turned-off one stays off.
  const edited = upgradeTeamDefaults([{ id: "researcher", name: "My finder", instructions: "Mine", onTeam: false }]);
  const e = edited.find((p) => p.id === "researcher");
  assert.equal(e.name, "My finder");
  assert.equal(e.onTeam, false);
  // Editing a copy never changes the preset itself.
  up.find((p) => p.id === "manager").name = "Boss";
  assert.equal(TEAM_PRESETS[0].name, "Manager");
});

test("ensureManager: adds a missing Manager, keeps exactly one", () => {
  const none = ensureManager([{ id: "a", name: "A" }]);
  assert.equal(none[0].id, "manager");
  const two = ensureManager([{ id: "x", name: "X", manager: true }, { id: "y", name: "Y", manager: true }]);
  assert.equal(two.filter((p) => p.manager).length, 1);
  const one = [{ id: "manager", name: "M", manager: true }];
  assert.equal(ensureManager(one), one); // nothing to fix: the same list comes back
});

test("@researcher still finds the renamed Research Agent", () => {
  const targets = mentionTargets([{ id: "deepseek-chat", label: "DeepSeek", handle: "deepseek" }], DEFAULT_PERSONAS);
  const r = parseMentions("@deepseek @researcher find sources", targets);
  assert.equal(r.jobs[0].agentId, "researcher");
  const byName = parseMentions("@deepseek @research-agent find sources", targets);
  assert.equal(byName.jobs[0].agentId, "researcher");
});
