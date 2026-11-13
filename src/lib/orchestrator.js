// orchestrator.js – the Agent desk's thinking, with no screen code (so it's tested).
//
// How a Team run goes:
//   1. The Manager agent reads your goal and writes a short plan as JSON:
//      which agent does which task, on which AI model, and why.
//   2. parsePlan() checks that plan: unknown agents are dropped, models that
//      can't answer right now are swapped for the agent's own model, and there
//      are never more than MAX_STEPS steps.
//   3. You see the plan and its estimated cost, and press Run.
//   4. The steps run one at a time. Each step sees the goal plus the earlier
//      steps' results (stepPrompt).
//   5. The Manager combines everything into one final answer (finalPrompt).
//
// The screen code (src/ui/orchestrationView.js) draws the status rows from
// the sentences made by statusLine() here.

import { formatStats } from "./format.js";
import { formatUsd } from "./costs.js";
import { estimateTurnsCost } from "./discussion.js";
import { estimateTokens } from "./pricing.js";
import { filesBlock } from "./files.js";

/** The value of the "Team (Manager plans it)" choice in the message box's agent list. */
export const TEAM_ID = "team";

/** A plan has 1 to MAX_STEPS steps. More would be slow and hard to follow. */
export const MAX_STEPS = 5;

/** Guess used for cost estimates: each step's result is about this many tokens long. */
export const STEP_TOKENS = 400;

/** Guess used for cost estimates: the Manager's plan is about this many tokens long. */
export const PLAN_TOKENS = 300;

/** A step's Focus badge is at most this many characters. */
export const FOCUS_MAX = 80;

/** Text on one line, cut to `max` characters and ending in "..." when it was longer. */
export function shorten(text, max) {
  const clean = String(text ?? "").trim().replace(/\s+/g, " ");
  return clean.length > max ? `${clean.slice(0, max - 3).trimEnd()}...` : clean;
}

/**
 * An agent's name as a job title: "Reviewer" -> "Reviewer Agent".
 * Names that already end in "Agent" (any letter case) are kept as they are,
 * so "Research Agent" stays "Research Agent".
 * @param {string} name
 */
export function agentTitle(name) {
  const clean = (name ?? "").trim() || "Unnamed";
  return /\bagent$/i.test(clean) ? clean : `${clean} Agent`;
}

/** The one line the Manager reads about an agent: its description, or the start of its instructions. */
export function agentSummary(agent) {
  const text = (agent.description || agent.instructions || "").trim().replace(/\s+/g, " ");
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

/**
 * What the Manager is asked when planning. Its own instructions go in the
 * system message; this is the question.
 * @param {string} goal  what the person wants
 * @param {{id, name, description?, instructions?, modelId?}[]} agents  the active team (not the Manager)
 * @param {{id: string, label: string, kind?: string}[]} models  models that can answer right now
 * @param {{mustInclude?: {id: string, name: string}[]}} [opts]  agents the person pulled into the Team
 * @returns {string}
 */
export function managerPrompt(goal, agents, models, { mustInclude = [] } = {}) {
  const agentLines = agents.map((a) => `- id "${a.id}": ${a.name}. ${agentSummary(a)}${a.modelId ? ` (usual model: "${a.modelId}")` : ""}`);
  const modelLines = models.map((m) => `- "${m.id}": ${m.label}${m.kind === "local" ? " (free, runs on this PC)" : ""}`);
  return [
    "You are the Manager of a small team of AI agents. Plan how the team should handle the goal below.",
    "",
    `Goal:\n${goal.trim()}`,
    "",
    "Agents you can use:",
    ...agentLines,
    "",
    "AI models you can use:",
    ...modelLines,
    "",
    `Pick 1 to ${MAX_STEPS} steps, in the order they should run. Use as few steps as the goal needs. Prefer free models when they are good enough.`,
    ...(mustInclude.length ? [`You must include these agents, each in at least one step: ${mustInclude.map((a) => `"${a.id}" (${a.name})`).join(", ")}.`] : []),
    "Each step later sees the goal and the results of the earlier steps.",
    'A step that reviews an earlier step\'s work can say so with "checks": the number of that earlier step (1 = the first step). It may send that step back once for changes.',
    "Reply with ONLY this JSON, no other text:",
    '{"steps": [{"agent": "<agent id>", "model": "<model id>", "task": "<what this agent should do, one or two sentences>", "focus": "<what this agent should focus on, a few words>", "reason": "<why this agent and model, one short sentence>", "checks": <optional: the number of an earlier step this step reviews>}]}',
  ].join("\n");
}

/**
 * Pull the JSON out of the Manager's reply. Models often wrap it in a
 * ```json fenced block or add a sentence around it, so both are accepted.
 * @returns {any | null}  the parsed value, or null if there's no readable JSON
 */
export function readJson(text) {
  const raw = String(text ?? "");
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], raw];
  for (const c of candidates) {
    if (!c) continue;
    const start = c.search(/[[{]/); // the first { or [
    const end = Math.max(c.lastIndexOf("}"), c.lastIndexOf("]"));
    if (start === -1 || end <= start) continue;
    try {
      return JSON.parse(c.slice(start, end + 1));
    } catch {
      // not valid JSON: try the next candidate
    }
  }
  return null;
}

/**
 * Check the Manager's plan and turn it into steps the app can run.
 * - Accepts {"steps": [...]} or a bare list, inside a ```json block or not.
 * - Agents are matched by id or by name (any letter case); unknown ones are dropped.
 * - A model that can't answer right now is replaced by the agent's own model,
 *   then by `fallbackModelId` (the Manager's model). No usable model: the step is dropped.
 * - Steps without a task are dropped, and only the first MAX_STEPS are kept.
 * Pure function, so it's tested.
 * @param {string} text  the Manager's reply
 * @param {{id, name, modelId?}[]} agents  agents the Manager may pick (the active team)
 * @param {string[]} usableIds  models that can answer right now
 * @param {string|null} [fallbackModelId]
 * - Each step gets a Focus (at most FOCUS_MAX characters): the Manager's, else the agent's description.
 * - "checks": kept only if it names an EARLIER step that was kept (it becomes that step's
 *   position in the returned list). A step by the designated Reviewer (`reviewerId`) with
 *   no "checks" checks the step just before it.
 * @returns {{ok: true, steps: {agentId, modelId, task, focus?, reason?}[], notes: string[]} | {ok: false, error: string}}
 *          notes: plain-English remarks about anything that was changed
 */
export function parsePlan(text, agents, usableIds, fallbackModelId = null, { reviewerId = null } = {}) {
  const data = readJson(text);
  const list = Array.isArray(data) ? data : data?.steps;
  if (!Array.isArray(list)) return { ok: false, error: "The Manager's plan couldn't be read." };

  const usable = new Set(usableIds);
  const findAgent = (value) => {
    const key = String(value ?? "").trim().toLowerCase();
    return agents.find((a) => a.id.toLowerCase() === key || a.name.trim().toLowerCase() === key) ?? null;
  };
  const notes = [];
  const steps = [];
  const keptAt = new Map(); // the Manager's step number (1, 2...) -> its place in `steps`
  for (const [n, item] of list.entries()) {
    const agent = findAgent(item?.agent ?? item?.agentId);
    if (!agent) {
      notes.push(`Skipped a step for "${item?.agent ?? "?"}", which isn't an active agent.`);
      continue;
    }
    const task = String(item.task ?? "").trim();
    if (!task) {
      notes.push(`Skipped a step for ${agent.name} with no task.`);
      continue;
    }
    const asked = String(item.model ?? item.modelId ?? "").trim();
    const modelId = [asked, agent.modelId, fallbackModelId].find((id) => id && usable.has(id)) ?? null;
    if (!modelId) {
      notes.push(`Skipped ${agent.name}'s step: no AI model for it can answer right now.`);
      continue;
    }
    if (asked && asked !== modelId) notes.push(`${agent.name} uses another model, because the one picked can't answer right now.`);
    const reason = String(item.reason ?? "").trim();
    const focus = shorten(item.focus || agent.description || "", FOCUS_MAX);
    // "checks": an earlier step this one reviews (kept only if that step was kept).
    const asked2 = Number(item.checks);
    let checks = Number.isInteger(asked2) && keptAt.has(asked2) ? keptAt.get(asked2) : null;
    if (checks === null && agent.id === reviewerId && steps.length) checks = steps.length - 1; // the Reviewer checks the step before it
    keptAt.set(n + 1, steps.length);
    steps.push({ agentId: agent.id, modelId, task, ...(focus ? { focus } : {}), ...(reason ? { reason } : {}), ...(checks !== null ? { checks } : {}) });
  }
  if (steps.length > MAX_STEPS) {
    notes.push(`The plan had ${steps.length} steps; only the first ${MAX_STEPS} are kept.`);
    steps.length = MAX_STEPS; // setting .length cuts the list short
  }
  if (!steps.length) return { ok: false, error: "The Manager's plan couldn't be read." };
  return { ok: true, steps, notes };
}

/**
 * What one agent is asked on its step: the goal, the earlier results, then its own task.
 * @param {string} goal
 * @param {{task: string}} step
 * @param {{agentId: string, output?: string}[]} earlierSteps  finished steps before this one
 * @param {(id: string) => string} agentName  an agent's name from its id
 */
export function stepPrompt(goal, step, earlierSteps, agentName = (id) => id) {
  const earlier = earlierSteps
    .filter((s) => s.output?.trim())
    .map((s) => `Result from ${agentTitle(agentName(s.agentId))}:\n${s.output.trim()}`);
  return [
    "You are one member of a small team working on this goal:",
    goal.trim(),
    "",
    earlier.length ? `What the team found so far:\n\n${earlier.join("\n\n")}\n` : "",
    `Your task: ${step.task.trim()}`,
    "Do only your task. Be clear and fairly brief; the Manager will combine everyone's work.",
  ].join("\n");
}

/** At most this many feedback loops per run: a checking step can send one earlier step back once. */
export const MAX_LOOPS = 1;

/**
 * The fields a Team message forgets when it's planned again (Re-plan, Try again).
 * The call log and the question id are kept, so the totals and Usage stay whole.
 * A new plan gets its own feedback loop, so `loopsUsed` starts over.
 */
export function resetForReplan() {
  return { status: "planning", steps: [], notes: undefined, planError: undefined, review: undefined, originalSteps: undefined, loopsUsed: undefined };
}

/**
 * The step a checking step reviews: its `checks` (a step id), if that step
 * comes earlier in the plan. Null otherwise (also for a dangling id after edits).
 * @returns {number}  the index of the checked step, or -1
 */
export function checkTargetIndex(steps, i) {
  const id = steps[i]?.checks;
  if (!id) return -1;
  const j = steps.findIndex((s) => s.id === id);
  return j >= 0 && j < i ? j : -1;
}

/**
 * What a checking step is asked: the goal, the work so far, the work it
 * checks, and to end with a VERDICT line.
 * @param {string} goal
 * @param {{task: string}} step  the checking step
 * @param {{agentId: string, output?: string}} target  the step it checks
 * @param {{agentId: string, output?: string}[]} earlierSteps
 * @param {(id: string) => string} agentName
 */
export function checkPrompt(goal, step, target, earlierSteps, agentName = (id) => id) {
  return [
    stepPrompt(goal, step, earlierSteps, agentName),
    "",
    `You are checking the work of the ${agentTitle(agentName(target.agentId))}. Its result:`,
    (target.output ?? "").trim() || "(it wrote nothing)",
    "",
    "Say what is good and what is wrong or missing, briefly.",
    "End your answer with ONE line that is exactly VERDICT: AGREE (it's good enough) or VERDICT: REVISE (it should be redone), followed by your notes for that agent if you chose REVISE.",
  ].join("\n");
}

/**
 * Read a checking step's verdict: the LAST "VERDICT: AGREE" or "VERDICT: REVISE"
 * line, in any letter case. The notes are the text after it (or, for REVISE
 * with nothing after it, the text before it). No verdict line counts as AGREE.
 * Pure function, so it's tested.
 * @returns {{verdict: "agree"|"revise", notes: string, unreadable?: true}}
 */
export function parseVerdict(text) {
  const raw = String(text ?? "");
  // NEW CONCEPT – matchAll with the "g" (global) and "i" (any case) flags finds every match; .at(-1) takes the last.
  // [*_`]* allows markdown around the words: **VERDICT:** REVISE, **VERDICT: REVISE**, _Verdict_: agree, `VERDICT: AGREE`.
  // (?![a-z0-9]) = "not followed by a letter or digit" (\b won't do: "_" counts as a word letter in REVISE__).
  const last = [...raw.matchAll(/[*_`]*VERDICT[*_`]*\s*:\s*[*_`]*\s*(AGREE|REVISE)(?![a-z0-9])[*_`]*/gi)].at(-1);
  if (!last) return { verdict: "agree", notes: "", unreadable: true };
  const verdict = last[1].toLowerCase();
  // Drop a separator on the verdict's own line (" - ", ": "), but keep a list dash on the next line.
  const after = raw.slice(last.index + last[0].length).replace(/^[ \t]*[:.\-–][ \t]*/, "").trim();
  const before = raw.slice(0, last.index).trim();
  return { verdict, notes: after || (verdict === "revise" ? before.slice(-1500) : "") };
}

/**
 * What a checked step is asked when it's sent back once: its first version,
 * the reviewer's notes, and to write an improved version.
 * @param {string} goal
 * @param {{task: string, output?: string}} target
 * @param {string} notes  the reviewer's notes
 * @param {{agentId: string, output?: string}[]} earlierSteps  steps before the target
 * @param {(id: string) => string} agentName
 * @param {string} [reviewerName]
 */
export function revisionPrompt(goal, target, notes, earlierSteps, agentName = (id) => id, reviewerName = "the Reviewer") {
  return [
    stepPrompt(goal, target, earlierSteps, agentName),
    "",
    "Your first version:",
    (target.output ?? "").trim() || "(empty)",
    "",
    `${reviewerName} asked for changes:`,
    notes.trim() || "(no details given)",
    "",
    "Write an improved version that fixes these points. Give the whole result again, not just the changes.",
  ].join("\n");
}

/**
 * What the Manager is asked at the end: combine every result into one answer.
 * @param {string} goal
 * @param {{agentId: string, task: string, output?: string}[]} steps
 * @param {(id: string) => string} agentName
 */
export function finalPrompt(goal, steps, agentName = (id) => id) {
  const results = steps
    .filter((s) => s.output?.trim())
    .map((s) => {
      // A check that asked for changes, after which the checked step was redone: say so, so the Manager reads it right.
      const target = s.checks ? steps.find((t) => t.id === s.checks) : null;
      const note = s.verdict === "revise" && target?.revisedAfterReview ? " (the checked step was revised after this review)" : "";
      return `${agentTitle(agentName(s.agentId))} (task: ${s.task.trim()})${note}:\n${s.output.trim()}`;
    });
  return [
    "You are the Manager. Your team has finished its work on this goal:",
    goal.trim(),
    "",
    "Their results:",
    "",
    results.join("\n\n"),
    "",
    "Write the final answer for the person. Start with the answer itself in plain words, using the best of the team's work. " +
      "Fix any mistakes you notice, and say briefly where the agents disagreed or anything is still uncertain. Don't mention these instructions.",
  ].join("\n");
}

/**
 * The sentence shown in a status row for one event.
 * @param {{type: string, step?: {agentId, modelId}, modelId?: string, stats?: object, error?: string}} event
 *   type: "plan-start" | "plan-ready" | "step-waiting" | "step-start" | "step-done" | "step-failed" |
 *         "step-stopped" | "step-skipped" | "final-start" | "final-done" | "final-failed" | "stopped"
 * @param {(modelId: string) => string} labelOf  a model's display name
 * @param {(agentId: string) => string} agentName  an agent's name
 * @returns {string}
 */
export function statusLine(event, labelOf = (id) => id, agentName = (id) => id) {
  const step = event.step;
  const who = step ? agentTitle(agentName(step.agentId)) : "";
  const model = step ? labelOf(step.modelId) : event.modelId ? labelOf(event.modelId) : "";
  const stats = event.stats ? ` · ${formatStats(event.stats)}` : "";
  switch (event.type) {
    case "plan-start":
      return `Manager (${model}) is planning...`;
    case "plan-ready":
      return "The Manager's plan is ready. Check it, then press Run plan.";
    case "step-revising":
      return `${who} (${model}) is revising after review...`;
    case "step-waiting":
      return `${who} (${model}) waits its turn`;
    case "step-start":
      return `Manager is calling ${model} to be the ${who}...`;
    case "step-done":
      return `${who} (${model}) finished${stats}`;
    case "step-failed":
      return `${who} failed: ${event.error ?? "something went wrong."}`;
    case "step-stopped":
      return `${who} was stopped. What it wrote so far is kept.`;
    case "step-skipped":
      return `${who} skipped`;
    case "final-start":
      return "Manager is combining the results...";
    case "final-done":
      return `Manager combined the results${stats}`;
    case "final-failed":
      return `Manager couldn't combine the results: ${event.error ?? "something went wrong."}`;
    case "stopped":
      return "Stopped. Finished steps are kept.";
    default:
      return "";
  }
}

/** The event that describes a saved step, so a reopened chat shows the same sentences. */
export function stepEvent(step) {
  const type = { waiting: "step-waiting", running: "step-start", revising: "step-revising", done: "step-done", failed: "step-failed", stopped: "step-stopped", skipped: "step-skipped" }[step.status] ?? "step-waiting";
  return { type, step, stats: step.status === "done" ? step.stats : undefined, error: step.error };
}

/**
 * A rough cost for running a plan, worked out BEFORE anything is sent:
 * every step, then the Manager's final answer. Each step reads the goal, its
 * agent's instructions and about STEP_TOKENS per earlier step, and writes about STEP_TOKENS.
 * The final answer reads the goal plus every step's result.
 * @param {object} p
 * @param {{modelId: string, agentId?: string}[]} p.steps
 * @param {number} p.goalTokens  tokens in the goal (and attached files)
 * @param {string|null} p.managerModelId  writes the final answer (null: no final answer counted)
 * @param {(agentId: string) => number} [p.instructionTokens]  tokens in an agent's instructions
 * @param {(id: string) => ({input: number, output: number, subscription?: boolean} | null)} p.priceOf
 * @param {(id: string) => boolean} p.isLocal
 * @param {(step: object) => string} [p.stepLabel]  a step's row name in the cost bar, e.g. "Research Agent"
 * @param {{label: string, modelId: string, inputTokens: number, outputTokens: number}[]} [p.before]
 *        calls that come first and aren't steps: the Manager's planning call, the Reviewer's check
 * @param {object[]} [p.allSteps]  the whole plan, when `steps` is only what's left (Continue, Retry):
 *        a checked step may be finished already and still be sent back once
 * @param {number} [p.loopsUsed]  feedback loops this run already used (no possible re-run once MAX_LOOPS is reached)
 * @returns {ReturnType<typeof estimateTurnsCost>}  includes `calls`, one row per call
 */
export function estimatePlanCost({ steps, goalTokens, managerModelId, instructionTokens = () => 0, priceOf, isLocal, stepLabel = (s) => s.agentId ?? "Step", before = [], allSteps = steps, loopsUsed = 0 }) {
  const turns = steps.map((s, earlier) => ({
    label: stepLabel(s),
    modelId: s.modelId,
    inputTokens: goalTokens + instructionTokens(s.agentId) + earlier * STEP_TOKENS,
    outputTokens: STEP_TOKENS,
  }));
  if (managerModelId && steps.length) {
    turns.push({ label: "Manager final", modelId: managerModelId, inputTokens: goalTokens + steps.length * STEP_TOKENS, outputTokens: STEP_TOKENS });
  }
  const rerun = loopsUsed < MAX_LOOPS ? possibleRerun(allSteps, { goalTokens, instructionTokens, priceOf, isLocal, stepLabel }) : null;
  return estimateTurnsCost([...before, ...turns, ...(rerun ? [rerun] : [])], { priceOf, isLocal });
}

/**
 * The one extra call a feedback loop may make (MAX_LOOPS = 1), as a cost row
 * marked `possible`: the checked step's re-run, which reads its first version
 * and the notes. With several checks, the dearest re-run is used, so the
 * "up to" total is never too low. Null when nothing is checked.
 * A checking step that has already finished won't run again, so it can't
 * cause a re-run; its target may be finished (that's normal).
 * @param {object[]} steps  the WHOLE plan, in order
 */
export function possibleRerun(steps, { goalTokens, instructionTokens = () => 0, priceOf, isLocal, stepLabel = (s) => s.agentId ?? "Step" }) {
  const candidates = [];
  steps.forEach((s, i) => {
    if (s.status === "done") return; // this check already ran
    const j = typeof s.checks === "number" ? (s.checks < i ? s.checks : -1) : checkTargetIndex(steps, i);
    if (j < 0) return;
    const target = steps[j];
    candidates.push({
      label: `${stepLabel(target)} re-run (only if ${stepLabel(s)} asks for changes)`,
      modelId: target.modelId,
      inputTokens: goalTokens + instructionTokens(target.agentId) + j * STEP_TOKENS + 2 * STEP_TOKENS, // + its first version + the notes
      outputTokens: STEP_TOKENS,
      possible: true,
    });
  });
  if (!candidates.length) return null;
  // Rank: unknown price, then the most money, then your plan, then free.
  const rank = (t) => {
    if (isLocal(t.modelId)) return 0;
    const p = priceOf(t.modelId);
    if (!p) return Infinity;
    if (p.subscription) return 1e-9;
    return 1e-6 + (t.inputTokens * p.input + t.outputTokens * p.output) / 1_000_000;
  };
  return candidates.reduce((best, t) => (rank(t) > rank(best) ? t : best));
}

/**
 * A rough cost for the Manager's planning call alone (the "Preview plan" button).
 * @param {{promptTokens: number, managerModelId: string, priceOf: Function, isLocal: Function}} p
 */
export function estimatePlanningCost({ promptTokens, managerModelId, priceOf, isLocal }) {
  return estimateTurnsCost([planningTurn(promptTokens, managerModelId)], { priceOf, isLocal });
}

/** The Manager's planning call as one row of an estimate ("Manager plan"). */
export function planningTurn(promptTokens, managerModelId) {
  return { label: "Manager plan", modelId: managerModelId, inputTokens: promptTokens, outputTokens: PLAN_TOKENS };
}

/**
 * The badges on the cost bar, from an estimate:
 * "paid" if any call is priced or has an unknown price, "plan" if any call
 * uses a subscription's limits, "free" if every call runs on this PC.
 * @returns {("paid"|"plan"|"free")[]}
 */
export function costBadges(estimate) {
  if (estimate.allLocal) return ["free"];
  const badges = [];
  if (estimate.pricedTurns > 0 || estimate.unknownIds.length > 0) badges.push("paid");
  if (estimate.planIds.length > 0) badges.push("plan");
  return badges;
}

/**
 * Must the person confirm before this plan runs, even with "Show the Manager's
 * plan before running" turned off? Yes unless EVERY call runs on this PC:
 * paid models cost money, unknown prices might, and subscription plans
 * ("your plan") use up the plan's limits (owner decision, v0.99).
 */
export function needsConfirm(estimate) {
  return !estimate.allLocal;
}

/**
 * Tokens in a goal plus the text of its attached files: every step is sent
 * both, so the plan card and the "Run the plan?" check both use this.
 * @param {string} goal
 * @param {{name: string, text: string}[]} [files]
 */
export function planGoalTokens(goal, files = []) {
  return estimateTokens([goal ?? "", filesBlock(files)].join("\n\n"));
}

/**
 * Add up a run's numbers for the footer: time, tokens and cost of every call.
 * @param {{stats?: object}[]} calls  the steps plus the planning and final calls
 */
export function totalStats(calls) {
  const total = { ms: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  let anyUnknown = false;
  for (const c of calls) {
    const s = c?.stats;
    if (!s) continue;
    total.ms += s.ms || 0;
    total.inputTokens += s.inputTokens || 0;
    total.outputTokens += s.outputTokens || 0;
    if (s.costUsd === null || s.costUsd === undefined) anyUnknown = true;
    else total.costUsd += s.costUsd;
  }
  if (anyUnknown && total.costUsd === 0) total.costUsd = null; // "Cost unknown"
  return total;
}

// ---------------- Every call a run made (so totals survive Re-plan and Check again) ----------------

/**
 * A run's calls rebuilt from its saved fields, for runs saved before the call
 * log existed (planning, the Reviewer, each step, the final answer).
 */
export function legacyCalls(msg) {
  return [
    { kind: "plan", stats: msg.planStats },
    { kind: "reviewer", stats: msg.review?.stats },
    ...(msg.steps ?? []).map((s) => ({ kind: "agent", stats: s.stats })),
    { kind: "final", stats: msg.finalStats },
  ].filter((c) => c.stats);
}

/**
 * Note one finished (or stopped) AI call on a Team message and update its
 * totals. Calls are only ever added, so a Re-plan or a second Reviewer check
 * adds to the "Whole team" total instead of replacing the earlier call.
 * Changes `msg` (callLog and stats). Pure apart from that, so it's tested.
 * @param {object} msg  the Team message
 * @param {"plan"|"reviewer"|"agent"|"final"} kind
 * @param {object|undefined} stats  the call's {ms, inputTokens, outputTokens, costUsd}; nothing happens without it
 */
export function recordCall(msg, kind, stats) {
  msg.callLog ??= legacyCalls(msg); // ??= sets it only if it isn't there yet
  if (stats) msg.callLog.push({ kind, stats });
  msg.stats = totalStats(msg.callLog);
  if (msg.callLog.some((c) => c.stats.estimated)) msg.stats.estimated = true;
}

/**
 * An estimate as a few words for a button label: "$0.00 Local", "~$0.002",
 * "your plan's limits" or "cost unknown".
 * @param {ReturnType<typeof estimateTurnsCost>|null} estimate
 */
export function shortCost(estimate) {
  if (!estimate || !estimate.turns) return "nothing to run";
  if (estimate.allLocal) return "$0.00 Local";
  if (estimate.unknownIds.length) return "cost unknown";
  // A possible re-run (feedback loop) makes the total an upper limit.
  const upTo = estimate.calls?.some((c) => c.possible) ? "up to " : "";
  if (estimate.pricedTurns) return upTo + (estimate.costUsd < 0.001 ? "<$0.001" : `~${formatUsd(estimate.costUsd, { precise: true })}`);
  return "your plan's limits";
}

/** The steps a Retry or Continue would run (everything not finished), and whether the final answer is still to write. */
export function remainingWork(msg) {
  return { steps: (msg.steps ?? []).filter((s) => s.status !== "done"), final: msg.finalStatus !== "done" };
}
