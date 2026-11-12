// Tests for the v0.99.6 feedback loop: a step that checks an earlier step,
// its VERDICT line, the one possible re-run, and what that may cost.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePlan,
  parseVerdict,
  checkPrompt,
  revisionPrompt,
  checkTargetIndex,
  estimatePlanCost,
  possibleRerun,
  needsConfirm,
  shortCost,
  managerPrompt,
  statusLine,
  stepEvent,
  MAX_LOOPS,
  STEP_TOKENS,
} from "../src/lib/orchestrator.js";

const agents = [
  { id: "researcher", name: "Research Agent" },
  { id: "architect", name: "Code & GIS Architect" },
  { id: "reviewer", name: "Reviewer Agent" },
];
const usable = ["ollama:qwen3:8b", "api:deepseek/deepseek-v4.1-flash"];
const plan = (steps) => JSON.stringify({ steps: steps.map((s) => ({ model: "ollama:qwen3:8b", task: "Do it", ...s })) });
const nameOf = (id) => agents.find((a) => a.id === id)?.name ?? id;

// ---------- The plan ----------

test("managerPrompt explains the optional 'checks' field", () => {
  const p = managerPrompt("Goal", agents, []);
  assert.match(p, /"checks": the number of that earlier step \(1 = the first step\)/);
  assert.match(p, /"checks": <optional: the number of an earlier step this step reviews>/);
});

test("parsePlan keeps 'checks' only when it points to an earlier step that was kept", () => {
  const r = parsePlan(plan([{ agent: "researcher" }, { agent: "architect" }, { agent: "reviewer", checks: 1 }]), agents, usable);
  assert.deepEqual(r.steps.map((s) => s.checks), [undefined, undefined, 0]); // step 1 is at place 0
  // Forward, self and out-of-range references are dropped.
  const bad = parsePlan(plan([{ agent: "researcher", checks: 2 }, { agent: "architect", checks: 2 }, { agent: "reviewer", checks: 9 }]), agents, usable);
  assert.deepEqual(bad.steps.map((s) => s.checks), [undefined, undefined, undefined]);
  // A dropped step can't be checked; the numbers still mean the Manager's numbering.
  const gap = parsePlan(plan([{ agent: "ghost" }, { agent: "researcher" }, { agent: "reviewer", checks: 2 }]), agents, usable);
  assert.deepEqual(gap.steps.map((s) => [s.agentId, s.checks]), [["researcher", undefined], ["reviewer", 0]]);
  assert.equal(parsePlan(plan([{ agent: "researcher" }, { agent: "reviewer", checks: 1 }]), agents, usable).steps[1].checks, 0);
  assert.equal(parsePlan(plan([{ agent: "ghost" }, { agent: "reviewer", checks: 1 }]), agents, usable).steps[0].checks, undefined);
});

test("parsePlan: the designated Reviewer checks the step before it by default", () => {
  const r = parsePlan(plan([{ agent: "researcher" }, { agent: "architect" }, { agent: "reviewer" }]), agents, usable, null, { reviewerId: "reviewer" });
  assert.equal(r.steps[2].checks, 1); // the architect, just before it
  // As the first step, it has nothing to check.
  const first = parsePlan(plan([{ agent: "reviewer" }, { agent: "researcher" }]), agents, usable, null, { reviewerId: "reviewer" });
  assert.equal(first.steps[0].checks, undefined);
  // The Manager's own choice wins.
  const chosen = parsePlan(plan([{ agent: "researcher" }, { agent: "architect" }, { agent: "reviewer", checks: 1 }]), agents, usable, null, { reviewerId: "reviewer" });
  assert.equal(chosen.steps[2].checks, 0);
  // Without a designated Reviewer, nothing is added.
  assert.equal(parsePlan(plan([{ agent: "researcher" }, { agent: "reviewer" }]), agents, usable).steps[1].checks, undefined);
});

test("checkTargetIndex: only an earlier step, by id", () => {
  const steps = [{ id: "a" }, { id: "b", checks: "a" }, { id: "c", checks: "d" }, { id: "d", checks: "d" }];
  assert.equal(checkTargetIndex(steps, 1), 0);
  assert.equal(checkTargetIndex(steps, 2), -1); // a later step
  assert.equal(checkTargetIndex(steps, 3), -1); // itself
  assert.equal(checkTargetIndex(steps, 0), -1); // no checks
  assert.equal(checkTargetIndex([{ id: "x", checks: "gone" }], 0), -1); // removed while editing
});

// ---------- The verdict ----------

test("parseVerdict: agree, revise with notes, mixed case, last one wins", () => {
  assert.deepEqual(parseVerdict("Looks right.\nVERDICT: AGREE"), { verdict: "agree", notes: "" });
  assert.deepEqual(parseVerdict("Two sources are old.\nVERDICT: REVISE\nUse sources from after 2024."), { verdict: "revise", notes: "Use sources from after 2024." });
  assert.equal(parseVerdict("verdict: revise - add a map").notes, "add a map");
  assert.equal(parseVerdict("Verdict:Agree").verdict, "agree");
  // The example in the middle doesn't count; the last line does.
  assert.equal(parseVerdict("I could say VERDICT: REVISE, but...\nVERDICT: AGREE").verdict, "agree");
  // REVISE with nothing after it: the text before it are the notes.
  assert.deepEqual(parseVerdict("The CRS is wrong.\nVERDICT: REVISE"), { verdict: "revise", notes: "The CRS is wrong." });
});

test("parseVerdict: no verdict line counts as agree, and says so", () => {
  assert.deepEqual(parseVerdict("Seems fine to me."), { verdict: "agree", notes: "", unreadable: true });
  assert.deepEqual(parseVerdict(""), { verdict: "agree", notes: "", unreadable: true });
  assert.equal(parseVerdict("VERDICT: MAYBE").unreadable, true);
  assert.equal(MAX_LOOPS, 1);
});

test("checkPrompt and revisionPrompt carry the work, the notes and the VERDICT rule", () => {
  const target = { agentId: "researcher", task: "Find sources", output: "Source A" };
  const cp = checkPrompt("Goal X", { task: "Check the sources" }, target, [target], nameOf);
  assert.match(cp, /You are checking the work of the Research Agent\. Its result:\nSource A/);
  assert.match(cp, /VERDICT: AGREE/);
  assert.match(cp, /VERDICT: REVISE/);
  const rp = revisionPrompt("Goal X", target, "Add dates", [], nameOf, "Reviewer Agent");
  assert.match(rp, /Your first version:\nSource A/);
  assert.match(rp, /Reviewer Agent asked for changes:\nAdd dates/);
  assert.match(rp, /Your task: Find sources/);
});

test("statusLine has words for a step that's revising", () => {
  const line = statusLine(stepEvent({ agentId: "researcher", modelId: "m", status: "revising" }), (id) => id, nameOf);
  assert.equal(line, "Research Agent (m) is revising after review...");
});

// ---------- What the loop may cost ----------

const PRICES = { "api:deepseek/deepseek-v4.1-flash": { input: 0.3, output: 1.2 }, "sub:claude-code": { subscription: true, input: 0, output: 0 } };
const priceOf = (id) => PRICES[id] ?? (id.startsWith("ollama:") ? { input: 0, output: 0 } : null);
const isLocal = (id) => id.startsWith("ollama:");

test("the cost adds one possible re-run row, marked 'possible', and the total becomes 'up to'", () => {
  const steps = [
    { id: "a", agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash" },
    { id: "b", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "a" },
  ];
  const e = estimatePlanCost({ steps, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal, stepLabel: (s) => nameOf(s.agentId) });
  const rerun = e.calls.at(-1);
  assert.equal(rerun.label, "Research Agent re-run (only if Reviewer Agent asks for changes)");
  assert.equal(rerun.possible, true);
  assert.equal(rerun.type, "priced");
  assert.equal(e.calls.length, 4); // two steps, the final answer, the possible re-run
  // Its tokens: goal + 2 extra (the first version and the notes), at the first step's place.
  near(rerun.costUsd, ((100 + 2 * STEP_TOKENS) * 0.3 + STEP_TOKENS * 1.2) / 1e6);
  assert.match(shortCost(e), /^up to /);
  // No check, no possible row and no "up to".
  const plain = estimatePlanCost({ steps: [steps[0]], goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(plain.calls.some((c) => c.possible), false);
  assert.doesNotMatch(shortCost(plain), /up to/);
});

test("needsConfirm: a free plan whose possible re-run is paid always asks first", () => {
  // The re-run uses the checked step's own model: local there means the whole plan stays free.
  const localOnly = [
    { id: "a", agentId: "researcher", modelId: "ollama:qwen3:8b" },
    { id: "b", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "a" },
  ];
  assert.equal(needsConfirm(estimatePlanCost({ steps: localOnly, goalTokens: 10, managerModelId: "ollama:qwen3:8b", priceOf, isLocal })), false);
  const paidRerun = [
    { id: "a", agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash" },
    { id: "b", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "a" },
  ];
  assert.equal(needsConfirm(estimatePlanCost({ steps: paidRerun, goalTokens: 10, managerModelId: "ollama:qwen3:8b", priceOf, isLocal })), true);
});

test("possibleRerun: with several checks, the dearest re-run is counted (only one loop can happen)", () => {
  const steps = [
    { id: "a", agentId: "researcher", modelId: "ollama:qwen3:8b" },
    { id: "b", agentId: "architect", modelId: "api:deepseek/deepseek-v4.1-flash" },
    { id: "c", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "a" },
    { id: "d", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "b" },
  ];
  const r = possibleRerun(steps, { goalTokens: 10, priceOf, isLocal, stepLabel: (s) => nameOf(s.agentId) });
  assert.equal(r.modelId, "api:deepseek/deepseek-v4.1-flash");
  // Plan-time steps carry "checks" as a place number (from parsePlan) and work the same.
  const numbered = possibleRerun([{ agentId: "researcher", modelId: "sub:claude-code" }, { agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: 0 }], { goalTokens: 10, priceOf, isLocal });
  assert.equal(numbered.modelId, "sub:claude-code");
  assert.equal(possibleRerun([{ id: "a", modelId: "x" }], { goalTokens: 1, priceOf, isLocal }), null);
});

function near(a, b) {
  assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);
}
