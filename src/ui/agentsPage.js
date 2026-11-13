// agentsPage.js – Settings > Agents (also opened by the sidebar's Agents link).
//
// From top to bottom:
//   1. How the team works, and the "Show the Manager's plan before running" switch.
//   2. Preview a plan: type a goal, press "Preview plan" (one Manager call,
//      its model and cost shown on the button first), check the plan, then
//      "Run Workflow" runs it in Chat.
//   3. One card per agent: Active switch, model, and (folded) name,
//      description and instructions. The Manager is always active and can't be deleted.
//
// Like the rest of Settings, switches and model choices save right away; the
// text fields have their own Save button.

import { h, icon, toggle, announce } from "./dom.js";
import { state, saveSettings, savePersonas, usableModels, activeChat } from "../state.js";
import { modelLabel, findModel } from "../lib/providers/index.js";
import { agentModelChoices, managerAgent, teamAgents } from "../lib/personas.js";
import { newId } from "../lib/chats.js";
import { confirmDialog } from "./focus.js";
import { estimateTokens, priceFor } from "../lib/pricing.js";
import { costLine } from "../lib/discussion.js";
import { managerPrompt, estimatePlanningCost, planGoalTokens } from "../lib/orchestrator.js";
import { planCard, planningRow, managerModelFor } from "./orchestrationView.js";
import { hooks } from "../actions.js";
import { openIdentityDialog, agentIconFor } from "./agentIdentity.js";

let redraw = () => {};

// Text typed into an agent's fields but not saved yet, so a redraw (for
// example after flipping a switch) doesn't throw it away: agent id -> fields.
const drafts = new Map();
const openEditors = new Set(); // agents whose "Edit" fold is open

// The "Preview a plan" box. Kept here (not in the page) so it survives redraws.
const preview = {
  goal: "",
  phase: "idle", // "idle" | "planning" | "ready" | "error"
  steps: [],
  notes: [],
  error: "",
  managerModelId: null,
  qid: null,
  planStats: null,
  intoCurrent: false,
  stop: null, // stops the planning call
};

/** The whole Agents section. `rerender` redraws Settings. */
export function agentsPage(rerender) {
  redraw = rerender;
  return [
    h(
      "p",
      { class: "muted" },
      "An agent is a job description for an AI: a role and some ground rules. Pick one in the message box, type @ and its name, or switch the message box to ",
      h("b", {}, "Team"),
      " to let the Manager hand the work to several agents.",
    ),
    howItWorks(),
    h("h2", {}, "Preview a plan"),
    previewBox(),
    h("h2", {}, "Your agents"),
    agentCards(),
    h(
      "div",
      {},
      h(
        "button",
        {
          type: "button",
          class: "btn",
          onclick: async () => {
            const p = { id: newId(), name: "New agent", description: "", instructions: "", onTeam: false };
            state.personas.push(p);
            openEditors.add(p.id);
            await savePersonas();
            document.getElementById(`agent-name-${p.id}`)?.focus();
          },
        },
        icon("plus"),
        "New agent",
      ),
    ),
  ];
}

/** "How the team works" and the plan-check switch. */
function howItWorks() {
  return h(
    "div",
    { class: "sub-card" },
    h("div", { class: "setting-title" }, icon("people"), "How the team works"),
    h(
      "p",
      { class: "muted", style: "margin:0" },
      "In Team mode the Manager reads your question and plans who does what: which Active agent, on which AI, and why. " +
        "You see the plan and its estimated cost first. Then the agents work one at a time, each reading the earlier results, and the Manager writes the final answer.",
    ),
    h(
      "div",
      { class: "setting-row" },
      h(
        "div",
        {},
        h("div", { class: "setting-title" }, "Show the Manager's plan before running"),
        h("p", {}, "On: you check and edit every plan, then press Run. Off: a plan that uses only AIs on this PC starts right away. A plan with a paid AI, an unknown price or your subscription plan (which uses up its limits) still asks once."),
      ),
      toggle({
        label: "Show the Manager's plan before running",
        checked: state.settings.showTeamPlan !== false,
        onChange: (on) => saveSettings({ showTeamPlan: on }),
      }),
    ),
    reviewerSetting(),
  );
}

/** "The Reviewer checks the Manager's plan" (off by default) and which agent does it. */
function reviewerSetting() {
  const others = state.personas.filter((p) => !p.manager);
  // The chosen Reviewer may have been deleted: then say so, instead of showing another agent as if it were picked.
  const current = others.find((p) => p.id === state.settings.teamReviewerId) ?? null;
  const pick = h(
    "select",
    { class: "input agent-model", "aria-label": "Which agent checks the plan" },
    current ? null : h("option", { value: "", selected: true }, "Pick a Reviewer"),
    others.map((p) => h("option", { value: p.id, selected: p.id === current?.id }, p.name)),
  );
  pick.addEventListener("change", () => pick.value && saveSettings({ teamReviewerId: pick.value }));
  return [
    h(
      "div",
      { class: "setting-row" },
      h(
        "div",
        {},
        h("div", { class: "setting-title" }, "The Reviewer checks the Manager's plan"),
        h("p", {}, "Off by default. On: after the Manager plans, one more call asks the Reviewer to agree or suggest changes, before anything runs. That call is included in the cost shown before Send."),
      ),
      toggle({
        label: "The Reviewer checks the Manager's plan",
        checked: Boolean(state.settings.teamReviewCheck),
        onChange: (on) => saveSettings({ teamReviewCheck: on }),
      }),
    ),
    state.settings.teamReviewCheck ? h("label", { class: "field" }, h("span", {}, "Reviewer"), pick) : null,
  ];
}

// ---------------- Preview a plan ----------------

/** "Uses Qwen3 8B · Free" next to the Preview button: what the one Manager call will cost. */
function planningHint(goal) {
  const managerModelId = managerModelFor();
  if (!managerModelId) return "No AI model is ready yet. Add one first.";
  const manager = managerAgent(state.personas);
  const prompt = managerPrompt(goal || "(your goal)", teamAgents(state.personas), usableModels());
  const estimate = estimatePlanningCost({
    promptTokens: estimateTokens(prompt) + estimateTokens(manager?.instructions ?? ""),
    managerModelId,
    priceOf: (id) => priceFor(id, state.settings.priceOverrides),
    isLocal: (id) => findModel(id)?.kind === "local",
  });
  return `One Manager call on ${modelLabel(managerModelId)}. ${costLine(estimate, modelLabel, { noun: ["call", "calls"] })}`;
}

function previewBox() {
  const goal = h("textarea", { class: "input", rows: 3, id: "team-goal", "aria-label": "Goal for the team", placeholder: "e.g. Find three good sources on ArcGIS Pro vs QGIS for a beginner, then check them" });
  goal.value = preview.goal;
  const hintEl = h("p", { class: "faint field-help", id: "team-goal-hint" }, planningHint(preview.goal));
  goal.addEventListener("input", () => {
    preview.goal = goal.value;
    hintEl.textContent = planningHint(goal.value);
  });

  const planning = preview.phase === "planning";
  const previewBtn = h("button", { type: "button", class: planning ? "btn" : "btn btn-primary", "aria-describedby": "team-goal-hint" }, planning ? "Stop" : "Preview plan");
  previewBtn.addEventListener("click", async () => {
    if (preview.phase === "planning") return preview.stop?.();
    if (!goal.value.trim()) return goal.focus();
    if (state.streaming) return announce("Wait for the current answer to finish first.");
    await runPreview(goal.value.trim());
  });

  let result = null;
  if (preview.phase === "planning") result = planningRow(preview.managerModelId);
  else if (preview.phase === "error") result = h("p", { class: "orch-error" }, icon("alert", "orch-bad"), preview.error);
  else if (preview.phase === "ready") {
    const chat = activeChat()?.team ? activeChat() : null; // only a Team chat can take another run
    const into = chat ? h("input", { type: "checkbox", checked: preview.intoCurrent }) : null;
    into?.addEventListener("change", () => (preview.intoCurrent = into.checked));
    result = planCard(preview.steps, {
      goalTokens: planGoalTokens(preview.goal),
      managerModelId: preview.managerModelId,
      notes: preview.notes,
      runLabel: "Run Workflow",
      extra: into ? [h("label", { class: "model-check orch-into" }, into, h("span", {}, `Add to the open chat ("${chat.title}")`))] : [],
      onRun: (steps) => {
        hooks.runWorkflow?.({
          goal: preview.goal.trim(),
          steps,
          notes: preview.notes,
          managerModelId: preview.managerModelId,
          qid: preview.qid,
          planStats: preview.planStats,
          intoCurrent: Boolean(chat && preview.intoCurrent),
        });
        resetPreview();
      },
      onCancel: () => {
        resetPreview();
        redraw();
      },
    });
  }

  return h(
    "div",
    { class: "sub-card orch-preview" },
    h("label", { class: "field" }, h("span", {}, "What should the team do?"), goal),
    h("div", { class: "row-actions orch-preview-actions" }, previewBtn),
    hintEl,
    result,
  );
}

function resetPreview() {
  Object.assign(preview, { phase: "idle", steps: [], notes: [], error: "", qid: null, planStats: null, stop: null });
}

/** One Manager call (only after the button is pressed), then show the plan. */
async function runPreview(goal) {
  if (!hooks.previewPlan) return announce("Plan preview isn't available yet.");
  preview.phase = "planning";
  preview.managerModelId = managerModelFor();
  preview.qid = newId();
  redraw();
  const result = await hooks.previewPlan({
    goal,
    qid: preview.qid,
    onStart: (stop) => (preview.stop = stop),
  });
  preview.stop = null;
  if (result.ok) {
    Object.assign(preview, { phase: "ready", steps: result.steps, notes: result.notes, planStats: result.stats, managerModelId: result.managerModelId });
    announce("The Manager's plan is ready");
  } else if (result.stopped) {
    resetPreview();
  } else {
    Object.assign(preview, { phase: "error", error: result.error });
  }
  if (state.mode === "settings") redraw();
}

// ---------------- Agent cards ----------------

/** Every agent as a card, the Manager first. */
function agentCards() {
  const manager = managerAgent(state.personas);
  const others = state.personas.filter((p) => p !== manager);
  return [manager, ...others].filter(Boolean).map(agentCard);
}

function agentCard(agent) {
  const isManager = Boolean(agent.manager);
  const draft = drafts.get(agent.id) ?? {};

  // Model: autosaves, like the switches in Settings > Models.
  const choices = agentModelChoices(agent, usableModels(), modelLabel);
  const option = (c) => h("option", { value: c.id, selected: c.id === agent.modelId }, c.label);
  // An <optgroup> is a titled group inside a dropdown. Empty groups are left out.
  const group = (label, kind) => {
    const inGroup = choices.filter((c) => c.kind === kind);
    return inGroup.length ? h("optgroup", { label }, inGroup.map(option)) : null;
  };
  const modelSelect = h(
    "select",
    { class: "input agent-model", id: `agent-model-${agent.id}` },
    h("option", { value: "" }, isManager ? "Whatever's selected in the chat" : "No usual model (the Manager picks one)"),
    group("On your PC", "local"),
    group("Cloud", "cloud"),
    choices.filter((c) => c.missing).map(option),
  );
  modelSelect.addEventListener("change", async () => {
    // No model chosen: remove the field, so the agent is saved exactly like older ones.
    if (modelSelect.value) agent.modelId = modelSelect.value;
    else delete agent.modelId;
    await savePersonas();
    announce(`${agent.name} model saved`);
  });

  const control = isManager
    ? h("span", { class: "chip" }, icon("check"), "Always active")
    : toggle({
        label: `${agent.name} is Active on the team`,
        checked: Boolean(agent.onTeam),
        onChange: async (on) => {
          agent.onTeam = on;
          await savePersonas();
          announce(on ? `${agent.name} is Active` : `${agent.name} is off the team`);
        },
      });

  // The editable text, folded away so the list stays short.
  const name = h("input", { class: "input", id: `agent-name-${agent.id}`, value: draft.name ?? agent.name ?? "" });
  const description = h("input", { class: "input", value: draft.description ?? agent.description ?? "", placeholder: "One line the Manager reads, e.g. Finds facts and sources" });
  const instructions = h("textarea", { class: "input", rows: "6" });
  instructions.value = draft.instructions ?? agent.instructions ?? "";
  const keepDraft = () => drafts.set(agent.id, { name: name.value, description: description.value, instructions: instructions.value });
  for (const el of [name, description, instructions]) el.addEventListener("input", keepDraft);

  const save = h("button", { type: "button", class: "btn btn-primary" }, "Save");
  save.addEventListener("click", async () => {
    agent.name = name.value.trim() || "Untitled agent";
    agent.description = description.value.trim();
    agent.instructions = instructions.value.trim();
    drafts.delete(agent.id);
    await savePersonas();
    announce("Agent saved");
  });
  const del = isManager
    ? null
    : h(
        "button",
        {
          type: "button",
          class: "btn btn-danger",
          onclick: async () => {
            const ok = await confirmDialog({ title: `Delete "${agent.name}"?`, confirmLabel: "Delete", danger: true });
            if (!ok) return;
            state.personas = state.personas.filter((p) => p.id !== agent.id);
            drafts.delete(agent.id);
            await savePersonas();
          },
        },
        "Delete",
      );

  const edit = h(
    "details",
    { class: "thinking agent-edit", open: openEditors.has(agent.id) },
    h(
      "summary",
      {},
      icon("chevron"),
      h("span", { class: "thinking-show" }, "Edit name, description and instructions"),
      h("span", { class: "thinking-hide" }, "Hide"),
    ),
    h(
      "div",
      { class: "field persona-editor" },
      h("label", { class: "field" }, h("span", {}, "Name"), name),
      h("label", { class: "field" }, h("span", {}, "Description"), description),
      h("label", { class: "field" }, h("span", {}, "Instructions for the AI"), instructions),
      h("div", { class: "row-actions persona-actions" }, save, del),
    ),
  );
  edit.addEventListener("toggle", () => (edit.open ? openEditors.add(agent.id) : openEditors.delete(agent.id)));

  return h(
    "article",
    { class: "sub-card agent-card", "aria-label": agent.name },
    h(
      "div",
      { class: "setting-row" },
      h(
        "div",
        {},
        h("div", { class: "setting-title" }, agentIconFor(agent, "agent-card-icon"), agent.name, isManager ? h("span", { class: "chip agent-chip" }, "Manager") : null),
        h("p", {}, agent.description || "No description yet. The Manager reads the start of the instructions instead."),
      ),
      control,
    ),
    h("label", { class: "field" }, h("span", {}, "Model"), modelSelect),
    h(
      "div",
      {},
      h("button", { type: "button", class: "btn", "aria-label": `Edit identity (icon and color) of ${agent.name}`, onclick: () => openIdentityDialog(agent) }, "Edit identity (icon and color)"),
    ),
    edit,
  );
}
