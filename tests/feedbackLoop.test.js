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
  finalPrompt,
  resetForReplan,
  reviewerLast,
  loopCheckPrompt,
  loopTargetIndex,
  possibleLoop,
} from "../src/lib/orchestrator.js";
import { costLine } from "../src/lib/discussion.js";

const agents = [
  { id: "researcher", name: "Research Agent" },
  { id: "architect", name: "Code & GIS Architect" },
  { id: "reviewer", name: "Reviewer Agent" },
];
const usable = ["ollama:qwen3:8b", "api:deepseek/deepseek-v4.1-flash"];
const plan = (steps) => JSON.stringify({ steps: steps.map((s) => ({ model: "ollama:qwen3:8b", task: "Do it", ...s })) });
const nameOf = (id) => agents.find((a) => a.id === id)?.name ?? id;

// ---------- The plan ----------

test("managerPrompt (loop B): the Reviewer goes last; no 'checks' field any more", () => {
  const p = managerPrompt("Goal", agents, [], { reviewer: { id: "reviewer", name: "Reviewer Agent" } });
  assert.match(p, /If you use "reviewer" \(Reviewer Agent\), put it LAST/);
  assert.doesNotMatch(p, /"checks"/);
  // A Reviewer who isn't on the team isn't mentioned.
  assert.doesNotMatch(managerPrompt("Goal", agents.slice(0, 2), [], { reviewer: { id: "reviewer", name: "Reviewer Agent" } }), /put it LAST/);
});

test("parsePlan (loop B): the designated Reviewer's last step moves to the end, marked loopReviewer", () => {
  const r = parsePlan(plan([{ agent: "reviewer" }, { agent: "researcher" }, { agent: "architect" }]), agents, usable, null, { reviewerId: "reviewer" });
  assert.deepEqual(r.steps.map((s) => [s.agentId, Boolean(s.loopReviewer)]), [["researcher", false], ["architect", false], ["reviewer", true]]);
  assert.match(r.notes.join(" "), /Reviewer was moved to the end/);
  // Already last: no note. Old "checks" from the Manager are ignored.
  const last = parsePlan(plan([{ agent: "researcher" }, { agent: "reviewer", checks: 1 }]), agents, usable, null, { reviewerId: "reviewer" });
  assert.equal(last.notes.length, 0);
  assert.equal(last.steps[1].checks, undefined);
  assert.equal(last.steps[1].loopReviewer, true);
  // Without a designated Reviewer, nothing is marked or moved.
  const none = parsePlan(plan([{ agent: "reviewer" }, { agent: "researcher" }]), agents, usable);
  assert.deepEqual(none.steps.map((s) => [s.agentId, s.loopReviewer]), [["reviewer", undefined], ["researcher", undefined]]);
});

test("reviewerLast: idempotent, keeps finished checks in place, leaves older plans alone", () => {
  const steps = [{ id: "r", agentId: "reviewer" }, { id: "a", agentId: "researcher" }];
  const once = reviewerLast(steps, "reviewer");
  assert.deepEqual(once.map((s) => s.id), ["a", "r"]);
  assert.deepEqual(reviewerLast(once, "reviewer"), once); // running it again changes nothing
  assert.equal(steps[0].loopReviewer, undefined); // the input isn't changed
  // Two Reviewer steps: only the LAST one is the loop's check.
  const two = reviewerLast([{ id: "r1", agentId: "reviewer" }, { id: "a", agentId: "researcher" }, { id: "r2", agentId: "reviewer" }], "reviewer");
  assert.deepEqual(two.map((s) => [s.id, Boolean(s.loopReviewer)]), [["r1", false], ["a", false], ["r2", true]]);
  // The check already ran (Continue after Stop): it stays where it is.
  const done = reviewerLast([{ id: "r", agentId: "reviewer", status: "done" }, { id: "a", agentId: "researcher" }], "reviewer");
  assert.deepEqual(done.map((s) => [s.id, Boolean(s.loopReviewer)]), [["r", true], ["a", false]]);
  // A v0.99.6 plan with "checks" is left exactly as it is.
  const old = [{ id: "a", agentId: "researcher" }, { id: "r", agentId: "reviewer", checks: "a" }, { id: "b", agentId: "architect" }];
  assert.equal(reviewerLast(old, "reviewer"), old);
  // A Reviewer that was changed in Settings: the old mark goes.
  assert.deepEqual(reviewerLast(once, "architect").map((s) => s.loopReviewer), [undefined, undefined]);
});

test("parsePlan: a long plan keeps its Reviewer when it's cut to MAX_STEPS", () => {
  const many = [...Array.from({ length: 6 }, (_, i) => ({ agent: "researcher", task: `T${i + 1}` })), { agent: "reviewer", task: "Check" }];
  const r = parsePlan(plan(many), agents, usable, null, { reviewerId: "reviewer" });
  assert.equal(r.steps.length, 5);
  assert.deepEqual(r.steps.map((s) => s.task), ["T1", "T2", "T3", "T4", "Check"]);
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

// ---------- v0.99.6 fixes ----------

const rerunOpts = { goalTokens: 100, priceOf, isLocal, stepLabel: (s) => nameOf(s.agentId) };

test("Continue / Retry: the re-run of a FINISHED checked step is still counted while the check is left to run", () => {
  // Stop during the check: the checked step is done, the check was stopped.
  const all = [
    { id: "a", agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash", status: "done" },
    { id: "b", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "a", status: "stopped" },
  ];
  const left = all.filter((s) => s.status !== "done");
  const e = estimatePlanCost({ steps: left, allSteps: all, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal, stepLabel: (s) => nameOf(s.agentId) });
  assert.equal(e.calls.at(-1).possible, true);
  assert.equal(e.calls.at(-1).modelId, "api:deepseek/deepseek-v4.1-flash");
  assert.equal(needsConfirm(e), true); // a paid possible re-run: Continue's price says "up to", and a confirm would ask
  assert.match(shortCost(e), /^up to /);
  // A failed check, then Retry step: the same.
  const failed = all.map((s) => (s.id === "b" ? { ...s, status: "failed" } : s));
  assert.ok(possibleRerun(failed, rerunOpts));
  // Without the whole plan (the old bug), the row was lost:
  assert.equal(estimatePlanCost({ steps: left, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal }).calls.some((c) => c.possible), false);
});

test("no possible re-run once the check has run, or once the run's one loop was used", () => {
  const checkDone = [
    { id: "a", agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash", status: "done" },
    { id: "b", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "a", status: "done" },
    { id: "c", agentId: "architect", modelId: "ollama:qwen3:8b", status: "failed" },
  ];
  assert.equal(possibleRerun(checkDone, rerunOpts), null);
  const pending = checkDone.map((s) => (s.id === "b" ? { ...s, status: "waiting" } : s));
  const used = estimatePlanCost({ steps: pending.slice(1), allSteps: pending, loopsUsed: 1, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(used.calls.some((c) => c.possible), false);
});

test("parseVerdict accepts markdown around VERDICT", () => {
  assert.deepEqual(parseVerdict("Notes here.\n**VERDICT:** REVISE\nAdd dates."), { verdict: "revise", notes: "Add dates." });
  assert.deepEqual(parseVerdict("**VERDICT: REVISE** Use newer sources"), { verdict: "revise", notes: "Use newer sources" });
  assert.equal(parseVerdict("_Verdict_: agree").verdict, "agree");
  assert.equal(parseVerdict("`VERDICT: AGREE`").verdict, "agree");
  assert.equal(parseVerdict("__VERDICT__: __REVISE__\n- fix the CRS").notes, "- fix the CRS");
  assert.equal(parseVerdict("**VERDICT: AGREE**").unreadable, undefined);
});

test("the cost sentence says 'up to' and names the possible call", () => {
  const steps = [
    { id: "a", agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash" },
    { id: "b", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "a" },
  ];
  const e = estimatePlanCost({ steps, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.match(costLine(e, (id) => id, { noun: ["AI call", "AI calls"] }), /^Estimated cost: up to \S+ for 3 AI calls \(\+1 call only if the Reviewer asks for changes\)\./);
  const plain = estimatePlanCost({ steps: [steps[0]], goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.match(costLine(plain, (id) => id, { noun: ["AI call", "AI calls"] }), /^Estimated cost: about \S+ for 2 AI calls\./);
});

test("finalPrompt says when a checked step was revised after the review", () => {
  const steps = [
    { id: "a", agentId: "researcher", task: "Find", output: "New sources", revisedAfterReview: true },
    { id: "b", agentId: "reviewer", task: "Check", output: "Too old.\nVERDICT: REVISE", checks: "a", verdict: "revise" },
  ];
  assert.match(finalPrompt("G", steps, nameOf), /Reviewer Agent \(task: Check\) \(the checked step was revised after this review\):/);
  assert.doesNotMatch(finalPrompt("G", [steps[0], { ...steps[1], verdict: "agree" }], nameOf), /revised after this review/);
});

test("Re-plan / Try again: the new plan gets its own feedback loop (loopsUsed starts over)", () => {
  const msg = { qid: "q", loopsUsed: 1, steps: [{ id: "a" }], callLog: [{ kind: "plan", stats: { ms: 1, costUsd: 0.001 } }], review: { status: "agreed" } };
  Object.assign(msg, resetForReplan());
  assert.equal(msg.loopsUsed, undefined);
  assert.deepEqual(msg.steps, []);
  assert.equal(msg.review, undefined);
  assert.equal(msg.status, "planning");
  // What's kept: the question id and the call log (so Usage and the totals stay whole).
  assert.equal(msg.qid, "q");
  assert.equal(msg.callLog.length, 1);
  // So the next run's cost again counts the possible re-run.
  const steps = [{ id: "a", agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash" }, { id: "b", agentId: "reviewer", modelId: "ollama:qwen3:8b", checks: "a" }];
  assert.ok(estimatePlanCost({ steps, goalTokens: 10, managerModelId: "ollama:qwen3:8b", priceOf, isLocal, loopsUsed: msg.loopsUsed ?? 0 }).calls.some((c) => c.possible));
});

// ---------- Loop B (v0.99.8): the Reviewer last, PASS or FIX <agent> ----------

test("parseVerdict reads PASS and FIX <agent name>, with markdown and separators", () => {
  assert.deepEqual(parseVerdict("All good.\nVERDICT: PASS"), { verdict: "pass", notes: "" });
  const fix = parseVerdict("Sources are old.\nVERDICT: FIX Researcher\nUse 2024 sources.");
  assert.equal(fix.verdict, "fix");
  assert.equal(fix.targetName, "Researcher");
  assert.equal(fix.notes, "Use 2024 sources.");
  assert.equal(parseVerdict("**VERDICT:** FIX **Software Engineer** - add tests").targetName, "Software Engineer");
  assert.equal(parseVerdict("**VERDICT:** FIX **Software Engineer** - add tests").notes, "add tests");
  assert.equal(parseVerdict("VERDICT: FIX: Career Strategist").targetName, "Career Strategist");
  // FIX with no name: the verdict is kept; the runner counts it as PASS (no one to send back).
  assert.equal(parseVerdict("VERDICT: FIX").targetName, undefined);
  // The LAST verdict line wins; no line at all is unreadable (PASS for the loop).
  assert.equal(parseVerdict("VERDICT: FIX Researcher\nOn second thought...\nVERDICT: PASS").verdict, "pass");
  assert.equal(parseVerdict("Looks fine").unreadable, true);
  // The older words still work.
  assert.equal(parseVerdict("VERDICT: REVISE").verdict, "revise");
});

test("loopTargetIndex matches the agent by name (any case, 'Agent' optional) or id, never the Reviewer", () => {
  const steps = [
    { agentId: "researcher" },
    { agentId: "software-engineer" },
    { agentId: "reviewer", loopReviewer: true },
  ];
  const name = (id) => ({ researcher: "Researcher", "software-engineer": "Software Engineer", reviewer: "Reviewer" })[id];
  assert.equal(loopTargetIndex("researcher", steps, name), 0);
  assert.equal(loopTargetIndex("Software Engineer Agent", steps, name), 1);
  assert.equal(loopTargetIndex("software-engineer", steps, name), 1);
  assert.equal(loopTargetIndex("Reviewer", steps, name), -1);
  assert.equal(loopTargetIndex("Ghost", steps, name), -1);
  assert.equal(loopTargetIndex(undefined, steps, name), -1);
  // The same agent twice: the latest step is the one to fix.
  assert.equal(loopTargetIndex("Researcher", [{ agentId: "researcher" }, { agentId: "researcher" }], name), 1);
});

test("loopCheckPrompt asks for PASS or FIX <agent> and names the agents", () => {
  const p = loopCheckPrompt("Goal", { task: "Check everything" }, [{ agentId: "researcher", output: "R" }, { agentId: "architect", output: "A" }], nameOf);
  assert.match(p, /VERDICT: PASS/);
  assert.match(p, /VERDICT: FIX <agent name>/);
  assert.match(p, /the agents are: Research Agent, Code & GIS Architect/);
  assert.match(p, /Your task: Check everything/);
});

test("possibleLoop: 2 possible calls (the dearest fix + the Reviewer's re-check), none once the check ran", () => {
  const steps = [
    { agentId: "researcher", modelId: "ollama:qwen3:8b" },
    { agentId: "architect", modelId: "api:deepseek/deepseek-v4.1-flash" },
    { agentId: "reviewer", modelId: "ollama:qwen3:8b", loopReviewer: true },
  ];
  const rows = possibleLoop(steps, { goalTokens: 100, priceOf, isLocal, stepLabel: (s) => nameOf(s.agentId) });
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.possible));
  assert.equal(rows[0].modelId, "api:deepseek/deepseek-v4.1-flash"); // the dearest agent to fix
  assert.match(rows[0].label, /Code & GIS Architect fix \(only if Reviewer Agent asks for one\)/);
  assert.match(rows[1].label, /Reviewer Agent re-check/);
  assert.deepEqual(possibleLoop([...steps.slice(0, 2), { ...steps[2], status: "done" }], { goalTokens: 1, priceOf, isLocal }), []);
  assert.deepEqual(possibleLoop(steps.slice(0, 2), { goalTokens: 1, priceOf, isLocal }), []); // no Reviewer
  assert.deepEqual(possibleLoop([steps[2]], { goalTokens: 1, priceOf, isLocal }), []); // nothing to fix
});

test("the plan's cost includes both possible loop calls: 'up to', the confirm, and the cost line", () => {
  const steps = [
    { agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash" },
    { agentId: "reviewer", modelId: "ollama:qwen3:8b", loopReviewer: true },
  ];
  const e = estimatePlanCost({ steps, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal, stepLabel: (s) => nameOf(s.agentId) });
  assert.equal(e.calls.filter((c) => c.possible).length, 2);
  assert.equal(e.turns, 5); // 2 steps + final + fix + re-check
  assert.match(shortCost(e), /^up to /);
  assert.match(costLine(e, (id) => id, { noun: ["AI call", "AI calls"] }), /3 AI calls \(\+2 calls only if the Reviewer asks for changes\)/);
  // Only local models run for sure, but the possible fix is paid: Run still asks first.
  const localSure = [{ agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash", status: "done" }, steps[1]];
  const left = estimatePlanCost({ steps: [steps[1]], allSteps: localSure, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(needsConfirm(left), true);
  // The loop was used: no more possible calls.
  const used = estimatePlanCost({ steps: [steps[1]], allSteps: localSure, loopsUsed: 1, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal });
  assert.equal(used.calls.some((c) => c.possible), false);
});

test("finalPrompt tells the Manager about the fix and the second check; resetForReplan clears the loop", () => {
  const p = finalPrompt("G", [
    { id: "a", agentId: "researcher", task: "Find", output: "New", revisedAfterReview: true },
    { id: "r", agentId: "reviewer", task: "Check", output: "OK now", loopReviewer: true, firstCheck: { output: "Fix it" } },
  ], nameOf);
  assert.match(p, /Research Agent \(task: Find\) \(revised after the Reviewer asked for a fix\)/);
  assert.match(p, /Reviewer Agent \(task: Check\) \(the Reviewer's second check, after the fix\)/);
  assert.equal(resetForReplan().loop, undefined);
  assert.ok("loop" in resetForReplan());
});

test("the estimate marks the loop Reviewer the way Run does (an edited plan, a changed Reviewer setting)", () => {
  // A plan edited to add the Reviewer (no loopReviewer mark yet, and not last).
  const edited = [
    { agentId: "reviewer", modelId: "ollama:qwen3:8b" },
    { agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash" },
  ];
  const base = { steps: edited, goalTokens: 100, managerModelId: "ollama:qwen3:8b", priceOf, isLocal, stepLabel: (s) => nameOf(s.agentId) };
  const e = estimatePlanCost({ ...base, reviewerId: "reviewer" });
  assert.equal(e.calls.filter((c) => c.possible).length, 2, "the fix and the re-check are counted");
  assert.match(shortCost(e), /^up to /);
  assert.equal(needsConfirm(e), true);
  // Without a reviewerId, only the steps' own marks count (none here).
  assert.equal(estimatePlanCost(base).calls.some((c) => c.possible), false);
  // The Reviewer setting changed to the researcher: the loop now belongs to it...
  const changed = estimatePlanCost({ ...base, reviewerId: "researcher" });
  assert.match(changed.calls.find((c) => c.possible && /re-check/.test(c.label)).label, /Research Agent re-check/);
  // ...and turning the Reviewer off (null) drops an old mark, as Run does.
  const marked = [{ agentId: "researcher", modelId: "ollama:qwen3:8b" }, { agentId: "reviewer", modelId: "ollama:qwen3:8b", loopReviewer: true }];
  assert.equal(estimatePlanCost({ ...base, steps: marked, reviewerId: null }).calls.some((c) => c.possible), false);
});

test("finalPrompt doesn't call a failed or stopped re-check 'the second check'", () => {
  const steps = (reviewer) => [
    { id: "a", agentId: "researcher", task: "Find", output: "New", revisedAfterReview: true },
    { id: "r", agentId: "reviewer", task: "Check", output: "First check: fix the Researcher", loopReviewer: true, ...reviewer },
  ];
  // The runner clears firstCheck when the re-check fails or is stopped.
  assert.doesNotMatch(finalPrompt("G", steps({}), nameOf), /second check/);
  // And even with firstCheck still saved, a re-check error means no second check ran.
  assert.doesNotMatch(finalPrompt("G", steps({ firstCheck: { output: "x" }, recheckError: "boom" }), nameOf), /second check/);
  assert.match(finalPrompt("G", steps({ firstCheck: { output: "x" } }), nameOf), /second check, after the fix/);
});
