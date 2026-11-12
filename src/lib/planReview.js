// planReview.js – the Reviewer's sign-off on the Manager's plan (a switch,
// off by default: Settings > Agents or the Team tab). Pure functions, so they're tested.
//
// When the switch is on, Send makes one more call after the Manager plans:
// the Reviewer reads the goal, the plan, the agents and the models (with
// their price class) and answers "agree" or "disagree", with a revised plan
// if it disagrees. The person then picks: the revised plan, the original,
// or editing it by hand. Nothing runs until they press a button.

import { readJson, parsePlan, agentSummary, PLAN_TOKENS } from "./orchestrator.js";

/** The words a review status is shown with. */
export const REVIEW_ERROR = "The Reviewer's answer couldn't be read.";

/**
 * What the Reviewer is asked.
 * @param {string} goal
 * @param {{agentId, modelId, task, focus?, reason?}[]} steps  the Manager's plan
 * @param {{id, name, description?, instructions?}[]} agents  agents a plan may use
 * @param {{id: string, label: string}[]} models  models that can answer right now
 * @param {(id: string) => string} [priceClassOf]  "Free", "Your plan", "Paid · ..." (see teamDock.priceClass)
 */
export function reviewerPrompt(goal, steps, agents, models, priceClassOf = () => "") {
  // "checks" is shown as a step number (1 = first), the same way the Manager writes it.
  const numberOf = (id) => steps.findIndex((t) => t.id === id) + 1;
  const plan = {
    steps: steps.map((s) => ({
      agent: s.agentId,
      model: s.modelId,
      task: s.task,
      ...(s.focus ? { focus: s.focus } : {}),
      ...(s.reason ? { reason: s.reason } : {}),
      ...(typeof s.checks === "number" ? { checks: s.checks + 1 } : s.checks && numberOf(s.checks) ? { checks: numberOf(s.checks) } : {}),
    })),
  };
  return [
    "You are reviewing a plan that a Manager agent wrote for a small team of AI agents. Check it before anything runs.",
    "",
    `Goal:\n${goal.trim()}`,
    "",
    `The Manager's plan (JSON):\n${JSON.stringify(plan, null, 2)}`,
    "",
    "Agents the plan may use:",
    ...agents.map((a) => `- id "${a.id}": ${a.name}. ${agentSummary(a)}`),
    "",
    "AI models that can be used, with their price:",
    ...models.map((m) => `- "${m.id}": ${m.label}${priceClassOf(m.id) ? ` (${priceClassOf(m.id)})` : ""}`),
    "",
    "Check: does the plan reach the goal, is each agent right for its task, is each model good enough without costing more than needed, and is anything missing or unneeded?",
    "If the plan is good, agree. If not, disagree, list the issues, and give a revised plan in the same shape (1 to 5 steps). Keep \"checks\" (the number of the earlier step a step reviews) where it still fits.",
    "Reply with ONLY this JSON, no other text:",
    '{"verdict": "agree" or "disagree", "summary": "<one or two sentences>", "issues": ["<issue>"], "steps": [<the revised plan\'s steps when you disagree, else []>]}',
  ].join("\n");
}

/**
 * Read the Reviewer's reply.
 * The revised steps are checked exactly like the Manager's plan (parsePlan):
 * unknown agents are dropped and models that can't answer are swapped.
 * @param {string} text
 * @param {object[]} agents  agents a plan may use
 * @param {string[]} usableIds  models that can answer right now
 * @param {string|null} [fallbackModelId]
 * @param {{reviewerId?: string|null}} [opts]  the designated Reviewer: in the revised plan, it checks the step before it (like the Manager's plan)
 * @returns {{ok: true, verdict: "agree"|"disagree", summary: string, issues: string[], revisedSteps: object[]|null, notes: string[]} | {ok: false, error: string}}
 */
export function parseReview(text, agents, usableIds, fallbackModelId = null, { reviewerId = null } = {}) {
  const data = readJson(text);
  const verdict = String(data?.verdict ?? "").trim().toLowerCase();
  if (!data || Array.isArray(data) || (verdict !== "agree" && verdict !== "disagree")) return { ok: false, error: REVIEW_ERROR };
  const issues = (Array.isArray(data.issues) ? data.issues : []).map((i) => String(i ?? "").trim()).filter(Boolean);
  const summary = String(data.summary ?? "").trim();
  if (verdict === "agree") return { ok: true, verdict, summary, issues, revisedSteps: null, notes: [] };
  // Disagree: a revised plan if one was given and readable, else just the issues.
  const revised = Array.isArray(data.steps) && data.steps.length ? parsePlan(JSON.stringify({ steps: data.steps }), agents, usableIds, fallbackModelId, { reviewerId }) : null;
  return {
    ok: true,
    verdict,
    summary,
    issues,
    revisedSteps: revised?.ok ? revised.steps : null,
    notes: revised?.ok ? revised.notes : revised ? ["The Reviewer's revised plan couldn't be used, so only its issues are shown."] : [],
  };
}

/**
 * What changed between the Manager's plan and the Reviewer's: each revised
 * step is matched to an unmatched original step for the same agent.
 * @param {{agentId, modelId, task}[]} original
 * @param {{agentId, modelId, task}[]} revised
 * @returns {{change: "same"|"changed"|"added"|"removed", step: object, fields: ("model"|"task")[], before?: object}[]}
 *          revised steps in order, then the removed originals
 */
export function planDiff(original, revised) {
  const unmatched = [...original];
  const rows = revised.map((step) => {
    const i = unmatched.findIndex((o) => o.agentId === step.agentId);
    if (i === -1) return { change: "added", step, fields: [] };
    const [before] = unmatched.splice(i, 1); // splice removes it, so each original matches once
    const fields = [];
    if (before.modelId !== step.modelId) fields.push("model");
    if ((before.task ?? "").trim() !== (step.task ?? "").trim()) fields.push("task");
    return { change: fields.length ? "changed" : "same", step, fields, before };
  });
  return [...rows, ...unmatched.map((step) => ({ change: "removed", step, fields: [] }))];
}

/**
 * The Reviewer's call as one row of a cost estimate: it reads the goal, the
 * plan and its own instructions, and writes about as much as a plan.
 * @param {number} goalTokens
 * @param {string} modelId
 * @param {number} [instructionTokens]
 */
export function reviewTurn(goalTokens, modelId, instructionTokens = 0) {
  return { label: "Reviewer check", modelId, inputTokens: goalTokens + instructionTokens + 2 * PLAN_TOKENS, outputTokens: PLAN_TOKENS };
}
