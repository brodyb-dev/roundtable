// orchestrationView.js – shared pieces of the Agent desk's look: the editable
// plan card (edit the Manager's plan, see the cost, press Run), the status
// icon, the "planning..." row, and cost helpers. The Team board's own cards are
// in teamCards.js; the code that calls the AIs is in orchestrationRun.js.
//
// A Team run is saved in the chat as ONE message:
//   { role: "assistant", kind: "orchestration", goal, qid, managerModelId, modelId,
//     status: "planning" | "planned" | "running" | "done" | "stopped" | "failed" | "cancelled",
//     steps: [{ id, agentId, agentName, modelId, task, focus?, reason?, status, output?, thinking?, error?, stats? }],
//     pulledAgentIds?, notes?, planError?,
//     review?: { status, reviewerAgentId, modelId, summary, issues, revisedSteps, notes?, choice, error?, stats },
//     originalSteps?: the Manager's plan when the Reviewer's revision was accepted,
//     finalStatus?: "running" | "done" | "failed" | "stopped", finalError?,
//     planStats?, finalStats?,
//     callLog?: [{ kind, stats }]  every AI call this run made (planning, Reviewer, steps, final, and any Re-plan),
//     stats?: the totals of callLog (the "Whole team" footer),
//     content: "<the Manager's final answer>" }
// `content` holds the final answer, so Copy, export, search and later
// questions treat it like any other answer.

import { h, icon, render, announce, kindChip } from "./dom.js";
import { state, usableModels, currentChatModelId } from "../state.js";
import { findModel, modelLabel } from "../lib/providers/index.js";
import { agentModelChoices, agentModelId, teamAgents, managerAgent } from "../lib/personas.js";
import { moveItem, costLine, estimateTurnsCost } from "../lib/discussion.js";
import { estimateTokens, priceFor } from "../lib/pricing.js";
import { MAX_STEPS, statusLine, estimatePlanCost, agentTitle } from "../lib/orchestrator.js";
import { newId } from "../lib/chats.js";

/** An agent's name from its id ("Unknown agent" if it was deleted). */
export const agentName = (id) => state.personas.find((p) => p.id === id)?.name ?? "Unknown agent";

/**
 * The model the Manager uses: its own model if that can answer right now,
 * else the chat's model, else the first model that can answer. Null if none can.
 */
export function managerModelFor() {
  return managerModelInfo().modelId;
}

/**
 * The Manager's model, and whether it's a fallback (the Manager has no
 * usable model of its own, so this chat's model, or the first one, is used).
 * The Team card says "(using this chat's model)" when `fallback` is true.
 * @returns {{modelId: string|null, fallback: boolean}}
 */
export function managerModelInfo() {
  const usable = usableModels();
  const own = agentModelId(managerAgent(state.personas), usable);
  if (own) return { modelId: own, fallback: false };
  const chatModel = currentChatModelId();
  return { modelId: usable.some((m) => m.id === chatModel) ? chatModel : (usable[0]?.id ?? null), fallback: true };
}

/** Is this model local (free, on this PC)? */
const isLocal = (id) => findModel(id)?.kind === "local";

/** The cost estimate for a plan, using today's prices. */
export function planEstimate(steps, goalTokens, managerModelId, before = [], { allSteps = steps, loopsUsed = 0 } = {}) {
  return estimatePlanCost({
    allSteps, // the whole plan, so a possible re-run of a finished step is still counted (Continue, Retry)
    loopsUsed,
    steps,
    goalTokens,
    managerModelId,
    instructionTokens: (agentId) => estimateTokens(state.personas.find((p) => p.id === agentId)?.instructions ?? ""),
    priceOf: (id) => priceFor(id, state.settings.priceOverrides),
    isLocal,
    stepLabel: (s) => agentTitle(agentName(s.agentId)),
    before, // calls before the steps (the Reviewer's check), each {label, modelId, inputTokens, outputTokens}
    reviewerId: state.settings.teamReviewerId ?? null, // mark the loop Reviewer the way Run will (edits, pulls, a changed setting)
  });
}

/** The estimate for calls that aren't steps (the Manager's planning call, the Reviewer), using today's prices. */
export function callsEstimate(turns) {
  return estimateTurnsCost(turns, { priceOf: (id) => priceFor(id, state.settings.priceOverrides), isLocal });
}

/** The cost sentence for a plan ("Estimated cost: about $0.002 for 3 AI calls..."). */
export function planCostText(steps, goalTokens, managerModelId, opts = {}) {
  return costLine(planEstimate(steps, goalTokens, managerModelId, [], opts), modelLabel, { noun: ["AI call", "AI calls"] });
}

// ---------------- The plan card ----------------

/**
 * The Manager's plan, ready to edit: one row per step (agent, model, task,
 * the Manager's reason), ↑ ↓ and Remove, "Add step", the cost line, and the
 * Run / Cancel buttons. Nothing is sent until Run is pressed.
 * The steps list is changed in place, so the caller sees the edits.
 * @param {{agentId, modelId, task, reason?}[]} steps
 * @param {object} opts
 * @param {number} opts.goalTokens  tokens in the goal, for the estimate
 * @param {string} opts.managerModelId  writes the final answer
 * @param {string[]} [opts.notes]  remarks from parsePlan ("Skipped a step...")
 * @param {string} [opts.runLabel]
 * @param {(steps: object[]) => void} opts.onRun
 * @param {() => void} [opts.onCancel]
 * @param {HTMLElement[]} [opts.extra]  more controls next to the buttons (e.g. a checkbox)
 */
export function planCard(steps, { goalTokens, managerModelId, notes = [], runLabel = "Run plan", onRun, onCancel, extra = [] }) {
  const list = h("ol", { class: "orch-plan", "aria-label": "Plan steps, in order" });
  const costEl = h("p", { class: "muted discuss-cost", role: "status" });
  const errorEl = h("p", { class: "field-error", role: "alert" });
  const addBtn = h("button", { type: "button", class: "btn" }, icon("plus"), "Add step");
  const runBtn = h("button", { type: "button", class: "btn btn-primary" }, runLabel);
  const cancelBtn = onCancel ? h("button", { type: "button", class: "btn" }, "Cancel") : null;

  const usable = () => usableModels();
  const team = () => teamAgents(state.personas);

  function update() {
    costEl.textContent = planCostText(steps, goalTokens, managerModelId);
    addBtn.hidden = steps.length >= MAX_STEPS;
    errorEl.textContent = "";
  }

  function draw(focusSelector) {
    render(list, steps.map((step, i) => planRow(step, i)));
    if (focusSelector) list.querySelector(focusSelector)?.focus();
    update();
  }

  function planRow(step, i) {
    const n = i + 1;
    // The agent list: every Active agent, plus this step's agent if it was turned off since.
    const agents = team();
    if (!agents.some((a) => a.id === step.agentId)) {
      const gone = state.personas.find((p) => p.id === step.agentId);
      if (gone) agents.push(gone);
    }
    const agentSelect = h(
      "select",
      { class: "input", "aria-label": `Agent for step ${n}` },
      agents.map((a) => h("option", { value: a.id, selected: a.id === step.agentId }, a.name)),
    );
    agentSelect.addEventListener("change", () => {
      step.agentId = agentSelect.value;
      // Switch to the new agent's own model, if it has one that can answer now.
      const own = agentModelId(state.personas.find((p) => p.id === step.agentId), usable());
      if (own) step.modelId = own;
      draw(`[data-step="${i}"] select`);
    });

    const choices = agentModelChoices({ modelId: step.modelId }, usable(), modelLabel);
    const modelSelect = h(
      "select",
      { class: "input", "aria-label": `Model for step ${n}` },
      choices.map((c) => h("option", { value: c.id, selected: c.id === step.modelId }, c.label)),
    );
    modelSelect.addEventListener("change", () => {
      step.modelId = modelSelect.value;
      update();
    });

    const task = h("textarea", { class: "input orch-task", rows: 2, "aria-label": `Task for step ${n}`, placeholder: "What should this agent do?" });
    task.value = step.task ?? "";
    task.addEventListener("input", () => (step.task = task.value));

    const up = h("button", { type: "button", class: "icon-btn", "aria-label": `Move step ${n} up`, "aria-disabled": String(i === 0), "data-dir": "up" }, "↑");
    const down = h("button", { type: "button", class: "icon-btn", "aria-label": `Move step ${n} down`, "aria-disabled": String(i === steps.length - 1), "data-dir": "down" }, "↓");
    const remove = h("button", { type: "button", class: "btn-text", "aria-label": `Remove step ${n}` }, "Remove");
    up.addEventListener("click", () => move(i, -1, "up"));
    down.addEventListener("click", () => move(i, 1, "down"));
    remove.addEventListener("click", () => {
      steps.splice(i, 1); // splice(i, 1) removes 1 item at position i
      draw();
      announce(`Step ${n} removed`);
      addBtn.focus();
    });

    const model = findModel(step.modelId);
    return h(
      "li",
      { class: "orch-step", "data-step": String(i) },
      h(
        "div",
        { class: "orch-step-head" },
        h("span", { class: "orch-num", "aria-hidden": "true" }, String(n)),
        agentSelect,
        modelSelect,
        model ? kindChip(model.kind) : null,
        h("span", { class: "speaker-moves" }, up, down, remove),
      ),
      task,
      step.reason ? h("p", { class: "faint orch-reason" }, `Why: ${step.reason}`) : null,
    );
  }

  function move(i, step, dir) {
    const to = i + step;
    if (to < 0 || to >= steps.length) return;
    const moved = moveItem(steps, i, step);
    steps.splice(0, steps.length, ...moved); // keep the same list object, so the caller sees the new order
    draw(`[data-step="${to}"] [data-dir="${dir}"]`);
    announce(`Step moved to ${to + 1} of ${steps.length}`);
  }

  addBtn.addEventListener("click", () => {
    if (steps.length >= MAX_STEPS) return;
    const agent = team()[0];
    if (!agent) return (errorEl.textContent = "No agents are Active. Turn one on in Settings > Agents.");
    steps.push({ agentId: agent.id, modelId: agentModelId(agent, usable()) ?? managerModelId, task: "" });
    draw(`[data-step="${steps.length - 1}"] textarea`);
  });

  runBtn.addEventListener("click", () => {
    const problem = planProblem(steps, usable().map((m) => m.id));
    if (problem) return (errorEl.textContent = problem);
    onRun(steps);
  });
  cancelBtn?.addEventListener("click", () => onCancel());

  draw();
  return h(
    "div",
    { class: "sub-card orch-card" },
    h("div", { class: "setting-title" }, icon("people"), "The Manager's plan"),
    notes.length ? h("ul", { class: "faint orch-notes" }, notes.map((n) => h("li", {}, n))) : null,
    list,
    h("div", {}, addBtn),
    costEl,
    errorEl,
    h("div", { class: "row-actions orch-actions" }, extra, runBtn, cancelBtn),
  );
}

/** What's wrong with a plan before running it (plain English), or null if it's fine. */
export function planProblem(steps, usableIds) {
  if (!steps.length) return "Add at least one step.";
  if (steps.length > MAX_STEPS) return `A plan can have at most ${MAX_STEPS} steps.`;
  const empty = steps.findIndex((s) => !s.task?.trim());
  if (empty !== -1) return `Step ${empty + 1} needs a task. Say what the agent should do.`;
  const offline = steps.findIndex((s) => !usableIds.includes(s.modelId));
  if (offline !== -1) return `Step ${offline + 1}'s model can't answer right now. Pick another model.`;
  return null;
}

/**
 * Copy plan steps into saved message steps: each gets its own id, waits to
 * run, and keeps the agent's name (so exports still name it if it's deleted later).
 */
export function toMessageSteps(steps) {
  const ids = steps.map((s) => s.id ?? newId());
  return steps.map((s, i) => {
    // "checks" from parsePlan is the checked step's place in this list; saved steps keep its id.
    const checks = typeof s.checks === "number" ? ids[s.checks] : s.checks;
    return {
      id: ids[i],
      agentId: s.agentId,
      agentName: agentName(s.agentId),
      modelId: s.modelId,
      task: (s.task ?? "").trim(),
      ...(s.focus ? { focus: s.focus } : {}),
      ...(s.reason ? { reason: s.reason } : {}),
      ...(checks ? { checks } : {}),
      ...(s.loopReviewer ? { loopReviewer: true } : {}), // loop B: the Reviewer's check, last
      status: "waiting",
    };
  });
}

// ---------------- Status pieces (used by the board in Chat's cards) ----------------

/** The small icon at the start of a status row. */
export function statusIcon(status) {
  if (status === "running") return h("span", { class: "orch-spinner", "aria-hidden": "true" });
  if (status === "done") return icon("check", "orch-ok");
  if (status === "failed") return icon("alert", "orch-bad");
  if (status === "stopped") return icon("stop");
  return h("span", { class: "orch-dot", "aria-hidden": "true" }); // waiting or skipped
}

/** How a saved step is shown when nothing is running: "running" was cut off; "waiting" in a stopped run never started. */
export function shownStatus(stepStatus, runStatus) {
  if (stepStatus === "running" || stepStatus === "revising") return "stopped"; // cut off
  if (stepStatus === "waiting" && runStatus === "stopped") return "skipped";
  return stepStatus;
}

/** "Manager (Qwen3 8B) is planning..." with a spinner. */
export function planningRow(managerModelId) {
  return h(
    "ol",
    { class: "orch-feed", "aria-label": "Team progress" },
    h("li", { class: "orch-row", "data-status": "running" }, h("div", { class: "orch-line" }, statusIcon("running"), h("span", {}, statusLine({ type: "plan-start", modelId: managerModelId }, modelLabel, agentName)))),
  );
}
