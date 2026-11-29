// teamCards.js – the cards on the board in Chat's canvas (drawing only):
//   1. Task & Manager card: the goal, the Manager's model, the numbered plan
//      (agent, model, Focus badge, reason), the cost analysis bar and the buttons
//   2. Agent lanes: one card per step, with its live output and what it hands on
//   3. Final answer card: the Manager's combined answer and the usual footer
// The AI calls are made by orchestrationRun.js; chatTeam.js puts the cards on the page (in Chat).

import { h, icon, kindChip, announce } from "./dom.js";
import { state, usableModels, savePersonas } from "../state.js";
import { findModel, modelLabel } from "../lib/providers/index.js";
import { managerAgent } from "../lib/personas.js";
import { brandColor } from "../lib/brand.js";
import { formatUsd } from "../lib/costs.js";
import { statusLine, stepEvent, agentTitle, shorten, planGoalTokens, costBadges } from "../lib/orchestrator.js";
import { renderMarkdown } from "./markdown.js";
import { thinkingPanel } from "./thinking.js";
import { planCard, planEstimate, statusIcon, shownStatus, agentName, managerModelInfo } from "./orchestrationView.js";
import { planDiff } from "../lib/planReview.js";
import { sawPanel } from "./brainSaw.js";

/** How many characters of a hand-off are shown before "Show all". */
export const HANDOFF_PREVIEW = 600;

// ---------------- Small pieces ----------------

/** A model's name with its brand dot and Local/Cloud chip. */
export function modelBadge(modelId) {
  const model = findModel(modelId);
  const color = brandColor(modelId);
  return h(
    "span",
    { class: "team-model" },
    color ? h("span", { class: "brand-dot", style: `background:${color}`, "aria-hidden": "true" }) : null,
    h("span", {}, model?.label ?? modelLabel(modelId)),
    model ? kindChip(model.kind) : null,
  );
}

/** "Focus: Spatial data pipeline & ArcPy edge cases" */
export function focusBadge(focus) {
  return focus ? h("span", { class: "chip focus-badge" }, `Focus: ${focus}`) : null;
}

/** One call's price for the cost bar: "~$0.002", "<$0.001", "$0.00 Local", "Your plan", "Cost unknown". */
export function callPrice(call) {
  if (call.type === "local") return "$0.00 Local";
  if (call.type === "plan") return "Your plan's limits";
  if (call.type === "unknown") return "Cost unknown";
  return call.costUsd < 0.001 ? "<$0.001" : `~${formatUsd(call.costUsd, { precise: true })}`;
}

const BADGES = {
  paid: { text: "Paid AI in this plan", cls: "badge-paid", icon: "alert" },
  plan: { text: "Uses your plan's limits", cls: "badge-plan", icon: "clock" },
  free: { text: "Free: runs on this PC", cls: "badge-free", icon: "pc" },
};

/**
 * The cost analysis bar: one row per call, the total, and badges.
 * @param {ReturnType<import("../lib/discussion.js").estimateTurnsCost>} estimate
 * @param {{title?: string}} [opts]
 */
export function costBar(estimate, { title = "Estimated cost analysis" } = {}) {
  const total = estimate.costUsd;
  // A possible re-run (the feedback loop) makes the total an upper limit: "up to ~$0.003".
  const upTo = estimate.calls.some((c) => c.possible) ? "up to " : "";
  const totalText = upTo + (estimate.unknownIds.length ? `${total ? `~${formatUsd(total, { precise: true })}` : "$0.00"} + unknown` : total === 0 ? "$0.00" : total < 0.001 ? "<$0.001" : `~${formatUsd(total, { precise: true })}`);
  return h(
    "div",
    { class: "team-cost", role: "group", "aria-label": title },
    h("div", { class: "team-cost-head" }, h("span", { class: "setting-title" }, title), h("span", { class: "team-badges" }, costBadges(estimate).map((b) => h("span", { class: `chip ${BADGES[b].cls}` }, icon(BADGES[b].icon), BADGES[b].text)))),
    h(
      "ul",
      { class: "team-cost-rows" },
      estimate.calls.map((c) => h("li", {}, h("span", {}, `${c.label} (${modelLabel(c.modelId)})`), h("span", { class: "team-cost-price" }, callPrice(c)))),
      h("li", { class: "team-cost-total" }, h("span", {}, "Total estimated run cost"), h("span", { class: "team-cost-price" }, totalText)),
    ),
    h("p", { class: "faint field-help" }, "Estimates use the prices in Settings > Pricing. The real cost depends on how long the answers are."),
  );
}

/**
 * The Manager's model with a picker that saves to the Manager agent.
 * Says "(using this chat's model)" when the Manager has no model of its own.
 * @param {{onChange?: () => void}} [opts]  called after the Manager's model is saved
 */
export function managerRow({ onChange, disabled = false } = {}) {
  const manager = managerAgent(state.personas);
  const { modelId, fallback } = managerModelInfo();
  const select = h(
    "select",
    { class: "input team-manager-pick", "aria-label": "The Manager's model", disabled, title: disabled ? "Wait for the Reviewer to finish checking the plan" : null },
    h("option", { value: "" }, "This chat's model"),
    usableModels().map((m) => h("option", { value: m.id, selected: !fallback && m.id === modelId }, m.label)),
  );
  select.addEventListener("change", async () => {
    if (!manager) return;
    // Saved to the Manager agent, so Settings > Agents shows the same model (no more two answers).
    if (select.value) manager.modelId = select.value;
    else delete manager.modelId;
    await savePersonas();
    announce(`The Manager now uses ${select.value ? modelLabel(select.value) : "this chat's model"}`);
    onChange?.();
  });
  return h(
    "div",
    { class: "team-manager" },
    h("span", { class: "team-label" }, "Manager"),
    modelId ? modelBadge(modelId) : h("span", { class: "faint" }, "No AI model is ready yet"),
    fallback && modelId ? h("span", { class: "faint" }, "(using this chat's model)") : null,
    select,
  );
}

/** A checking step's verdict in words: "Passed", "Asked for a fix: ...", "Agreed (...)". */
function verdictWords(step) {
  const notes = step.reviewNotes ? `: ${shorten(step.reviewNotes, 140)}` : "";
  const why = step.verdictNote ? ` (${step.verdictNote})` : "";
  if (step.verdict === "revise") return `Asked for changes${notes}`;
  if (step.verdict === "fix") return `Asked for a fix${notes}${why}`;
  if (step.verdict === "pass") return `Passed${why}`;
  return `Agreed${why}`;
}

/** "Checks: Research Agent (may send it back once)" for a step that reviews an earlier one. */
export function checksLine(step, steps) {
  if (step.loopReviewer) return h("p", { class: "faint team-checks" }, "Checks everyone's work last (may send one agent back once for a fix)");
  const target = steps.find((t) => t.id === step.checks);
  if (!target || steps.indexOf(target) >= steps.indexOf(step)) return null;
  return h("p", { class: "faint team-checks" }, `Checks: ${agentTitle(agentName(target.agentId))} (may send it back once for changes)`);
}

// ---------------- 1. Task & Manager card ----------------

/**
 * The numbered plan, read-only. Each step's name is a toggle button: pick a
 * step, then click a model in "Models & agents" to give it that model (or
 * drag the model onto the step).
 * @param {object[]} steps
 * @param {{selectedStepId?: string, onSelect?: (id) => void, onDropModel?: (stepId, modelId) => void}} opts
 */
export function planList(steps, { selectedStepId, onSelect, onDropModel }) {
  return h(
    "ol",
    { class: "team-plan", "aria-label": "The plan, in order" },
    steps.map((s, i) => {
      const name = agentTitle(agentName(s.agentId));
      const pick = h(
        "button",
        {
          type: "button",
          class: "team-step-pick",
          "aria-pressed": String(selectedStepId === s.id),
          title: "Select this step, then pick a model on the right",
          onclick: () => onSelect?.(s.id),
        },
        h("span", { class: "orch-num", "aria-hidden": "true" }, String(i + 1)),
        h("span", {}, name),
      );
      const row = h(
        "li",
        { class: `team-step${selectedStepId === s.id ? " selected" : ""}`, "data-step-id": s.id },
        h("div", { class: "team-step-head" }, pick, modelBadge(s.modelId), focusBadge(s.focus)),
        s.task ? h("p", { class: "team-step-task" }, s.task) : null,
        s.reason ? h("p", { class: "faint orch-reason" }, `Why: ${s.reason}`) : null,
        checksLine(s, steps),
      );
      dropTarget(row, "text/x-roundtable-model", (modelId) => onDropModel?.(s.id, modelId));
      return row;
    }),
  );
}

/**
 * Let `el` accept something dragged from the dock.
 * NEW CONCEPT – HTML drag-and-drop: the dragged item puts text in
 * `dataTransfer` under a type name we make up ("text/x-roundtable-model");
 * a drop target must call preventDefault() in "dragover" to say "you may drop
 * here", then reads the text in "drop". Every drag has a button that does the
 * same thing, for keyboard and screen-reader users.
 */
export function dropTarget(el, type, onDrop) {
  el.addEventListener("dragover", (e) => {
    if (![...e.dataTransfer.types].includes(type)) return;
    e.preventDefault();
    el.classList.add("drop-over");
  });
  el.addEventListener("dragleave", () => el.classList.remove("drop-over"));
  el.addEventListener("drop", (e) => {
    const value = e.dataTransfer.getData(type);
    el.classList.remove("drop-over");
    if (!value) return;
    e.preventDefault();
    e.stopPropagation(); // a step inside the canvas: don't also count as a drop on the canvas
    onDrop(value);
  });
}

/**
 * The Task & Manager card for one run.
 * @param {object} msg  the Team message
 * @param {object} opts
 * @param {object} opts.actions  run / cancel / replan / writeOwn (orchestrationRun.teamActions)
 * @param {object} [opts.question]  the question (its files count in the cost)
 * @param {boolean} [opts.editing]  show the editable plan card
 * @param {string|null} [opts.selectedStepId]
 * @param {(id) => void} [opts.onSelect]
 * @param {(stepId, modelId) => void} [opts.onDropModel]
 * @param {(on: boolean) => void} [opts.onEdit]
 * @param {() => void} [opts.onManagerChange]
 * @param {string} [opts.replanCost]  "Free" / "~$0.001": the cost of one more planning call
 * @param {HTMLElement|null} [opts.reviewCard]  the Reviewer's sign-off
 * @param {HTMLElement[]} [opts.extraButtons]  shown instead of "Run team", e.g. "Approve & run"
 * @param {boolean} [opts.busy]  a call is running for this plan (the Reviewer's check): no buttons yet
 * @param {boolean} [opts.showPlanList]  false on the Board, where the cards show the steps
 */
export function taskCard(msg, opts) {
  const { actions, question, editing, selectedStepId, onSelect, onDropModel, onEdit, onManagerChange, replanCost, reviewCard = null, extraButtons = [], busy = false, showPlanList = true } = opts;
  const goalTokens = planGoalTokens(msg.goal, question?.files);
  const planned = msg.status === "planned";
  const parts = [];

  // While the Reviewer checks (busy), the plan is shown read-only, even if it was open for editing.
  if (planned && !busy && (editing || msg.steps.some((s) => !s.task?.trim()))) {
    // Edit mode: the v0.99 plan card (agent and model dropdowns, ↑ ↓, Remove, Add step).
    const done = h("button", { type: "button", class: "btn" }, "Done editing");
    done.addEventListener("click", () => {
      if (msg.steps.some((s) => !s.task?.trim())) return announce("Each step needs a task first.");
      onEdit?.(false);
    });
    parts.push(
      planCard(msg.steps, {
        goalTokens,
        managerModelId: msg.managerModelId,
        notes: msg.notes ?? [],
        runLabel: "Run team",
        onRun: () => actions.run(msg),
        onCancel: () => actions.cancel(msg),
        extra: [done],
      }),
    );
  } else if (msg.steps.length) {
    if (msg.notes?.length && planned) parts.push(h("ul", { class: "faint orch-notes" }, msg.notes.map((n) => h("li", {}, n))));
    if (showPlanList) parts.push(planList(msg.steps, { selectedStepId: planned ? selectedStepId : null, onSelect: planned ? onSelect : null, onDropModel: planned ? onDropModel : null }));
  }

  if (reviewCard) parts.push(reviewCard);

  if (planned) {
    if (!editing) parts.push(costBar(planEstimate(msg.steps, goalTokens, msg.managerModelId, [], { loopsUsed: msg.loopsUsed ?? 0 })));
    if (!editing && !busy && !msg.steps.some((s) => !s.task?.trim())) {
      parts.push(
        h(
          "div",
          { class: "row-actions orch-actions" },
          h("button", { type: "button", class: "btn", onclick: () => actions.cancel(msg) }, "Cancel"),
          h(
            "button",
            {
              type: "button",
              class: "btn",
              title: "One more Manager call, using the agents in this plan",
              "data-focus-key": `replan-${msg.id}`,
              onclick: () => {
                msg.pulledAgentIds = [...new Set(msg.steps.map((s) => s.agentId))];
                actions.replan(msg);
              },
            },
            `Re-plan with these agents (${replanCost ?? "one Manager call"})`,
          ),
          h("button", { type: "button", class: "btn", onclick: () => onEdit?.(true) }, "Edit plan"),
          extraButtons,
          extraButtons.length ? null : h("button", { type: "button", class: "btn btn-primary", onclick: () => actions.run(msg) }, "Run team"),
        ),
      );
    }
  } else if (msg.status === "failed" && !msg.steps.length) {
    parts.push(
      h("p", { class: "orch-error" }, icon("alert", "orch-bad"), msg.planError ?? "The Manager's plan couldn't be read."),
      h(
        "div",
        { class: "row-actions" },
        h("button", { type: "button", class: "btn btn-primary", "data-focus-key": `try-again-${msg.id}`, onclick: () => actions.replan(msg) }, `Try again (${replanCost ?? "one Manager call"})`),
        h("button", { type: "button", class: "btn", onclick: () => actions.writeOwn(msg) }, "Write the plan myself"),
      ),
    );
  } else if (msg.status === "cancelled") {
    parts.push(h("p", { class: "faint" }, "Plan cancelled. No agent was run."));
  }

  return h(
    "section",
    { class: "sub-card team-task", "aria-label": "Task and Manager" },
    h("div", { class: "setting-title" }, icon("people"), "Task & Manager", h("span", { class: "chip" }, statusWord(msg.status))),
    h("p", { class: "team-goal" }, msg.goal || "(no text)"),
    planned ? managerRow({ onChange: onManagerChange, disabled: busy }) : h("div", { class: "team-manager" }, h("span", { class: "team-label" }, "Manager"), modelBadge(msg.managerModelId)),
    parts,
  );
}

/** A short word for a run's status chip. */
function statusWord(status) {
  return { planning: "Planning", planned: "Plan ready", running: "Running", done: "Done", stopped: "Stopped", failed: "Needs attention", cancelled: "Cancelled" }[status] ?? status;
}

// ---------------- 2. Agent lanes ----------------

/** What the next lane receives from this step: the same "Result from ..." text stepPrompt() passes on. */
export function handoffText(step) {
  return step.output?.trim() ? `Result from ${agentTitle(agentName(step.agentId))}:\n${step.output.trim()}` : "";
}

/** "Handed to next agent ↓" with the first 600 characters, and "Show all". */
function handoff(step, isLast) {
  const text = handoffText(step);
  if (!text) return null;
  const short = text.length > HANDOFF_PREVIEW ? `${text.slice(0, HANDOFF_PREVIEW).trimEnd()}...` : text;
  const body = h("pre", { class: "team-handoff-text" }, short);
  const more =
    text.length > HANDOFF_PREVIEW
      ? h("button", {
          type: "button",
          class: "btn-text",
          onclick: (e) => {
            body.textContent = text;
            e.currentTarget.remove();
          },
        }, "Show all")
      : null;
  return h("div", { class: "team-handoff" }, h("div", { class: "faint" }, isLast ? "Handed to the Manager ↓" : "Handed to next agent ↓"), body, more);
}

/**
 * One lane per step, in run order. Each lane's output folds open and streams while the agent works.
 * @param {object} msg
 * @param {{live?: boolean, onRetry?: () => void, retryCost?: string}} opts  retryCost: what retrying would cost ("~$0.002")
 * @returns {{list: HTMLElement, outputs: HTMLElement[]}}  outputs: where each step's live text goes
 */
export function lanes(msg, { live = false, onRetry, retryCost } = {}) {
  const outputs = [];
  const runStatus = !live && msg.status === "running" ? "stopped" : msg.status;
  const list = h(
    "ol",
    { class: "team-lanes", "aria-label": "Agent lanes" },
    msg.steps.map((saved, i) => {
      const step = live ? saved : { ...saved, status: shownStatus(saved.status, runStatus) };
      const text = statusLine(stepEvent(step), modelLabel, (id) => state.personas.find((p) => p.id === id)?.name ?? step.agentName ?? "Unknown agent");
      const outputEl = h("div", { class: "md orch-output" });
      // renderMarkdown escapes the model's text first, so this is safe.
      if (step.output) outputEl.innerHTML = renderMarkdown(step.output);
      outputs.push(outputEl);
      const open = step.status === "running" || laneOpen.has(step.id);
      const details = h(
        "details",
        { class: "orch-detail team-lane-output", open },
        h("summary", {}, icon("chevron", "orch-chevron"), h("span", { class: "orch-text" }, step.status === "running" ? "Live output" : "Output")),
        h("div", { class: "orch-body" }, h("p", { class: "faint orch-task-line" }, `Task: ${step.task}`), step.thinking ? thinkingPanel(step.thinking) : null, outputEl, sawPanel(step.saw, { who: `${agentName(step.agentId)} (${modelLabel(step.modelId)})` }), handoff(step, i === msg.steps.length - 1)),
      );
      details.addEventListener("toggle", () => (details.open ? laneOpen.add(step.id) : laneOpen.delete(step.id)));
      return h(
        "li",
        { class: "sub-card team-lane", "data-status": step.status },
        h("div", { class: "orch-line team-lane-head" }, statusIcon(step.status), h("span", { class: "orch-text" }, text)),
        focusBadge(step.focus),
        checksLine(saved, msg.steps),
        step.verdict ? h("p", { class: "faint team-checks" }, verdictWords(step)) : null,
        step.firstCheck ? h("p", { class: "faint team-checks" }, `First check asked ${step.firstCheck.targetName ?? "an agent"} for a fix; this is the second check.`) : null,
        step.revisedAfterReview ? h("p", { class: "faint team-checks" }, "Revised after review") : null,
        step.status === "waiting" || step.status === "skipped" ? null : details,
        step.status === "failed" && onRetry ? h("div", {}, h("button", { type: "button", class: "btn orch-retry", onclick: onRetry, "data-focus-key": `retry-step-${step.id}` }, step.limitPaused ? (retryCost ? `Continue (${retryCost})` : "Continue") : retryCost ? `Retry step (${retryCost})` : "Retry step")) : null,
      );
    }),
  );
  return { list, outputs };
}

const laneOpen = new Set(); // lanes the person opened, so a redraw keeps them open

// ---------------- 3. Final answer card ----------------

/**
 * The Manager's final answer, with the usual footer once the run has ended.
 * @param {object} msg
 * @param {{live?: boolean, footer?: HTMLElement|null, onRetry?: () => void}} opts
 * @returns {{el: HTMLElement|null, answerEl: HTMLElement}}
 */
export function finalCard(msg, { live = false, footer = null, onRetry, retryCost } = {}) {
  const answerEl = h("div", { class: "md orch-answer" });
  // renderMarkdown escapes the text first, so this is safe.
  if (msg.content) answerEl.innerHTML = renderMarkdown(msg.content);
  const status = !live && msg.finalStatus === "running" ? "stopped" : msg.finalStatus;
  if (!status && !msg.content) return { el: null, answerEl };
  const type = { running: "final-start", done: "final-done", failed: "final-failed", stopped: "stopped" }[status];
  return {
    el: h(
      "section",
      { class: "sub-card team-final", "aria-label": "Final answer" },
      h("div", { class: "orch-line team-lane-head" }, statusIcon(status), h("span", { class: "orch-text" }, msg.finalLimitPaused && status === "failed" ? `Paused at the spending limit before the final answer. ${msg.finalError ?? ""}` : statusLine({ type, modelId: msg.managerModelId, stats: msg.finalStats, error: msg.finalError }, modelLabel, agentName))),
      answerEl,
      status === "failed" && onRetry ? h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn", onclick: onRetry, "data-focus-key": `retry-final-${msg.id}` }, msg.finalLimitPaused ? (retryCost ? `Continue (${retryCost})` : "Continue") : retryCost ? `Retry final answer (${retryCost})` : "Retry final answer")) : null,
      footer,
    ),
    answerEl,
  };
}

/** The one-line summary of an older run: "Goal… · 3 agents · $0.003". */
export function runSummary(msg) {
  const agents = msg.steps?.length ?? 0;
  const cost = msg.stats?.costUsd ? formatUsd(msg.stats.costUsd, { precise: true }) : msg.stats ? "$0.00" : statusWord(msg.status);
  return `${shorten(msg.goal || "(no text)", 60)} · ${agents} ${agents === 1 ? "agent" : "agents"} · ${cost}`;
}

// ---------------- The Reviewer's sign-off (inside the Task & Manager card) ----------------

/** "Changed model: DeepSeek V4.1 Flash → Qwen3 8B" and similar, for one row of the plan diff. */
function diffNote(row) {
  if (row.change === "added") return "Added";
  if (row.change === "removed") return "Removed";
  if (row.change === "same") return "Same";
  return row.fields.map((f) => (f === "model" ? `Model: ${modelLabel(row.before.modelId)} → ${modelLabel(row.step.modelId)}` : "Task changed")).join(" · ");
}

/**
 * The Reviewer's answer about the Manager's plan.
 * - agreed: its summary (the "Approve & run" button sits with the other buttons)
 * - disagreed: the issues, the revised plan as a diff, and three choices
 * - checking / unreadable / failed / stopped: a status line, with Try again
 * After a choice, a short line says which plan is in use.
 * @param {object} msg
 * @param {{recheck: (msg) => void, choose: (msg, choice) => void}} actions
 * @param {boolean} live
 * @param {{checkCost?: string, usesManagerModel?: boolean}} [opts]
 *        checkCost: what "Check again" costs; usesManagerModel: the Reviewer has no model of its own
 */
export function reviewCard(msg, actions, live, { checkCost, usesManagerModel = false } = {}) {
  const review = msg.review;
  if (!review) return null;
  const fallback = usesManagerModel && review.modelId === msg.managerModelId ? ", using the Manager's model" : "";
  const who = `${agentTitle(agentName(review.reviewerAgentId ?? "reviewer"))}${review.modelId ? ` (${modelLabel(review.modelId)}${fallback})` : ""}`;
  const status = !live && review.status === "checking" ? "stopped" : review.status;
  const tryAgain = h("button", { type: "button", class: "btn", onclick: () => actions.recheck(msg), "data-focus-key": `check-again-${msg.id}` }, checkCost ? `Check again (${checkCost})` : "Check again");
  const box = (cls, ...children) => h("div", { class: `team-review ${cls}`, role: "group", "aria-label": "Reviewer sign-off" }, ...children);

  if (status === "checking") return box("", h("div", { class: "orch-line" }, h("span", { class: "orch-spinner", "aria-hidden": "true" }), h("span", {}, `${who} is checking the plan...`)));
  if (status === "unreadable" || status === "failed" || status === "stopped") {
    const why = status === "stopped" ? "The Reviewer's check was stopped." : review.error ?? "The Reviewer's answer couldn't be read.";
    return box("", h("p", { class: "orch-error" }, icon("alert", "orch-bad"), `${why} The Manager's plan is unchanged; you can run it or check again.`), h("div", { class: "row-actions" }, tryAgain));
  }
  if (status === "agreed") {
    return box("agreed", h("div", { class: "setting-title" }, icon("check", "orch-ok"), `Agreed: ${who}`), review.summary ? h("p", { class: "team-review-text" }, review.summary) : null);
  }
  // Disagreed.
  const chosen = review.choice;
  if (chosen) {
    const words = { revised: "You're using the Reviewer's revised plan.", original: "You're using the Manager's original plan.", manual: "You're editing the plan." }[chosen];
    return box("disagreed", h("div", { class: "setting-title" }, icon("alert", "team-warn"), `Suggested changes: ${who}`), h("p", { class: "team-review-text" }, words));
  }
  const revised = review.revisedSteps;
  const diff = revised?.length ? planDiff(msg.steps, revised) : [];
  return box(
    "disagreed",
    h("div", { class: "setting-title" }, icon("alert", "team-warn"), `Suggested changes: ${who}`),
    review.summary ? h("p", { class: "team-review-text" }, review.summary) : null,
    review.issues?.length ? h("ul", { class: "team-issues" }, review.issues.map((i) => h("li", {}, i))) : null,
    review.notes?.length ? h("ul", { class: "faint orch-notes" }, review.notes.map((n) => h("li", {}, n))) : null,
    diff.length
      ? h(
          "ol",
          { class: "team-diff", "aria-label": "The Reviewer's revised plan, compared with the Manager's" },
          diff.map((row) =>
            h(
              "li",
              { class: `team-diff-row diff-${row.change}` },
              h("span", { class: "chip" }, row.change === "removed" ? [icon("close"), "Removed"] : row.change === "added" ? [icon("plus"), "Added"] : row.change === "changed" ? "Changed" : "Same"),
              h("span", {}, `${agentTitle(agentName(row.step.agentId))} · ${modelLabel(row.step.modelId)}`),
              row.change === "changed" ? h("span", { class: "faint" }, diffNote(row)) : null,
              row.change !== "removed" && row.step.task ? h("span", { class: "faint team-diff-task" }, row.step.task) : null,
            ),
          ),
        )
      : h("p", { class: "faint" }, "The Reviewer didn't send a revised plan."),
    h(
      "div",
      { class: "row-actions" },
      revised?.length ? h("button", { type: "button", class: "btn btn-primary", onclick: () => actions.choose(msg, "revised") }, "Accept Reviewer's revised plan") : null,
      h("button", { type: "button", class: "btn", onclick: () => actions.choose(msg, "original") }, "Proceed with Manager's original plan"),
      h("button", { type: "button", class: "btn", onclick: () => actions.choose(msg, "manual") }, "Edit plan manually"),
    ),
  );
}
