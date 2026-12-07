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
import { state, saveSettings, savePersonas, usableModels, activeChat, setMode } from "../state.js";
import { modelLabel, findModel } from "../lib/providers/index.js";
import { agentModelChoices, managerAgent, teamAgents, DEFAULT_PERSONAS } from "../lib/personas.js";
import { newId } from "../lib/chats.js";
import { confirmDialog } from "./focus.js";
import { estimateTokens, priceFor } from "../lib/pricing.js";
import { costLine } from "../lib/discussion.js";
import { managerPrompt, estimatePlanningCost, planGoalTokens } from "../lib/orchestrator.js";
import { planCard, planningRow, managerModelFor } from "./orchestrationView.js";
import { hooks, openExternal } from "../actions.js";
import { openIdentityDialog, agentIconFor } from "./agentIdentity.js";
import { listBody } from "./sidebar.js";
import { render } from "./dom.js";

let redraw = () => {};

// Text typed into an agent's fields but not saved yet, so a redraw (for
// example after flipping a switch) doesn't throw it away: agent id -> fields.
const drafts = new Map();
const openEditors = new Set(); // agents whose "Edit" fold is open
const highlighted = new Set(); // agents in the picked "Way to work"
let pickedWay = null;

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
  const newBtn = h(
    "button",
    {
      type: "button",
      class: "btn btn-primary",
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
  );
  render(listBody("agents"), agentsList(newBtn));
  // v1.0 order: your agents first (as a grid), then proven ways to work, then the
  // plan preview; the team switches are folded away under "Team settings".
  return [
    h(
      "div",
      { class: "agents-head" },
      h("h2", {}, "Your agents"),
      helpHint(
        "What are agents?",
        "An agent is an AI with a job: a name, a model and standing instructions. Pick one in the message box, or type @ and its name. Switch the message box to Team and the Manager splits the task between your Active agents, then checks and combines their work. You see the plan and the cost before anything runs.",
      ),
      h("span", { class: "grow" }),
      newBtn,
    ),
    h(
      "p",
      { class: "muted", style: "margin: -4px 0 12px" },
      "Chat roles you can pick in the message box or turn on for Team chats. For Project team rules, open ",
      h("button", { type: "button", class: "btn-text", style: "padding:0", onclick: () => setMode("train") }, "Train"),
      ".",
    ),
    waysToWork(),
    h("div", { class: "agent-grid" }, agentCards()),
    h("h2", {}, "Preview a plan"),
    previewBox(),
    h("details", { class: "sub-card agents-settings" }, h("summary", { class: "setting-title" }, "Team settings"), howItWorks()),
  ];
}

/** The list column: + New agent, then YOUR AGENTS (click one to jump to its card). */
function agentsList(newBtn) {
  const add = h("button", { type: "button", class: "btn sb-add", onclick: () => newBtn.click() }, icon("plus"), "New agent");
  const manager = managerAgent(state.personas);
  const list = [manager, ...state.personas.filter((p) => p !== manager)].filter(Boolean);
  return [
    add,
    h("h2", { class: "sb-group-label" }, "Your agents"),
    h(
      "div",
      { class: "sb-agents" },
      list.map((a) =>
        h(
          "button",
          {
            type: "button",
            class: `sub-link${highlighted.has(a.id) ? " is-hl" : ""}`,
            onclick: () => {
              const card = document.querySelector(`.agent-card[data-agent="${a.id}"]`);
              card?.scrollIntoView({ block: "center", behavior: "smooth" });
              card?.querySelector("summary, select, button")?.focus({ preventScroll: true });
            },
          },
          agentIconFor(a, "agent-list-icon"),
          h("span", {}, a.name),
          a.onTeam || a.manager ? h("span", { class: "faint sb-agent-on" }, "Active") : null,
        ),
      ),
    ),
  ];
}

/**
 * A round "?" that shows a short explanation on hover or keyboard focus (and on click,
 * for touch). The text is also the button's description for screen readers.
 */
export function helpHint(label, text) {
  const id = `hint-${Math.random().toString(36).slice(2, 8)}`;
  const tip = h("span", { class: "help-tip", role: "tooltip", id }, text);
  const btn = h("button", { type: "button", class: "help-dot", "aria-label": label, "aria-describedby": id, "aria-expanded": "false" }, "?");
  const wrap = h("span", { class: "help-wrap" }, btn, tip);
  btn.addEventListener("click", () => {
    const open = !wrap.classList.contains("is-open");
    wrap.classList.toggle("is-open", open);
    btn.setAttribute("aria-expanded", String(open));
  });
  // Esc hides the tip even while the button keeps focus (WCAG 1.4.13); leaving resets it.
  btn.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || wrap.classList.contains("is-dismissed")) return;
    e.stopPropagation();
    wrap.classList.remove("is-open");
    wrap.classList.add("is-dismissed");
    btn.setAttribute("aria-expanded", "false");
  });
  const reset = () => (wrap.classList.remove("is-open", "is-dismissed"), btn.setAttribute("aria-expanded", "false"));
  btn.addEventListener("blur", reset);
  wrap.addEventListener("mouseleave", () => wrap.classList.remove("is-dismissed"));
  return wrap;
}

// Setups that Anthropic's and OpenAI's own agent guides recommend, and where each lives in Roundtable.
const GUIDES = {
  anthropic: { name: "Anthropic: Building effective agents", url: "https://www.anthropic.com/engineering/building-effective-agents" },
  openai: { name: "OpenAI: A practical guide to building agents", url: "https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf" },
};
const WAYS_TO_WORK = [
  {
    name: "Lead + helpers",
    what: "A lead splits the job, hands the parts to helpers, then combines their work.",
    how: "Switch the message box to Team. The Manager is the lead; your Active agents are the helpers.",
    source: "Anthropic calls this orchestrator-workers; OpenAI calls it the manager pattern.",
    action: ["Open a Team chat", () => (setMode("chat"), hooks.setTeamMode?.(true))],
  },
  {
    name: "Chain",
    what: "One step's result feeds the next, like an assembly line.",
    how: "In Team mode, agents work one at a time and each reads the earlier results.",
    source: "Anthropic: prompt chaining.",
  },
  {
    name: "Maker + checker",
    what: "One agent writes, another reviews and asks for a fix, for a set number of rounds.",
    how: "Make the Reviewer Agent Active. It checks the work and can ask for one fix round.",
    source: "Anthropic: evaluator-optimizer.",
  },
  {
    name: "Side by side",
    what: "Several AIs answer the same question, then you compare or combine the answers.",
    how: "Use Second opinions, then Combine or Discuss.",
    source: "Anthropic: parallelization (voting).",
    action: ["Open Second opinions", () => setMode("compare")],
  },
  {
    name: "Research",
    what: "Find sources, say what is certain and what isn't, and cite links.",
    how: "Give the Research Agent a model that searches the web (Perplexity Sonar), or any strong model. Save what it finds to the Brain.",
    source: "Used by deep-research tools from Anthropic, OpenAI and Google.",
  },
];

/** Which agents take part in a way of working (highlighted on the cards and in the list). */
function agentsIn(way) {
  const active = state.personas.filter((p) => p.onTeam && !p.manager);
  const manager = managerAgent(state.personas);
  const by = (id) => state.personas.filter((p) => p.id === id);
  return {
    "Lead + helpers": [manager, ...active],
    Chain: active,
    "Maker + checker": [...active.filter((p) => p.id !== "reviewer"), ...by("reviewer")],
    "Side by side": [],
    Research: by("researcher"),
  }[way].filter(Boolean);
}

/** A bar of the ways to work; picking one explains it and lights up the agents in it. */
function waysToWork() {
  const pick = (name) => {
    pickedWay = pickedWay === name ? null : name;
    highlighted.clear();
    if (pickedWay) for (const a of agentsIn(pickedWay)) highlighted.add(a.id);
    redraw();
    setTimeout(() => document.querySelector(`.way-pill[data-way="${name}"]`)?.focus(), 0);
  };
  const w = WAYS_TO_WORK.find((x) => x.name === pickedWay);
  return h(
    "section",
    { class: "ways", "aria-label": "Ways to work" },
    h(
      "div",
      { class: "ways-bar", role: "group", "aria-label": "Ways to work" },
      h("span", { class: "faint" }, "Ways to work:"),
      WAYS_TO_WORK.map((x) => h("button", { type: "button", class: "way-pill", "data-way": x.name, "aria-pressed": String(pickedWay === x.name), onclick: () => pick(x.name) }, x.name)),
    ),
    w
      ? h(
          "article",
          { class: "way-card" },
          h("p", {}, h("b", {}, `${w.name}: `), w.what),
          h("p", { class: "faint" }, h("b", {}, "In Roundtable: "), w.how, highlighted.size ? ` Highlighted: ${[...highlighted].map((id) => state.personas.find((p) => p.id === id)?.name).join(", ")}.` : ""),
          h("p", { class: "faint" }, w.source, " ", Object.values(GUIDES).map((g, i) => [i ? " · " : "", h("button", { type: "button", class: "btn-text", onclick: () => openExternal(g.url) }, g.name)])),
          w.action ? h("div", {}, h("button", { type: "button", class: "btn", onclick: w.action[1] }, w.action[0])) : null,
        )
      : null,
  );
}

/** "How the team works" and the plan-check switch. */
function howItWorks() {
  return h(
    "div",
    { class: "agents-settings-body" },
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
    runLimitSetting(),
  );
}

/** The spending limit for one Team run, and the fixed number of fix rounds. */
function runLimitSetting() {
  const input = h("input", { class: "input", type: "number", min: "0", step: "0.5", id: "team-run-limit", style: "max-width:120px", value: String(state.settings.teamRunLimit ?? 1) });
  input.addEventListener("change", () => {
    const n = Math.max(0, Number(input.value) || 0);
    input.value = String(n);
    saveSettings({ teamRunLimit: n });
    announce(n ? `Each run pauses at $${n.toFixed(2)}` : "No spending limit per run");
  });
  return h(
    "div",
    { class: "setting-row" },
    h(
      "div",
      {},
      h("label", { class: "setting-title", for: "team-run-limit" }, "Spending limit per run (US dollars)"),
      h("p", {}, "A run pauses before the next paid call once it has cost this much; Continue the run carries on. 0 = no limit. Each run also has at most one fix round (the Reviewer checks, one agent fixes, the Reviewer checks again), and a helper never answers you directly: only the Manager does."),
    ),
    input,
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
  const goal = h("textarea", { class: "input", rows: 3, id: "team-goal", "aria-label": "Goal for the team", placeholder: "e.g. Compare three budget laptops for a student, then check the pros and cons" });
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
      h("span", { class: "thinking-show" }, "Edit"),
      h("span", { class: "thinking-hide" }, "Hide"),
    ),
    h(
      "div",
      { class: "field persona-editor" },
      h("label", { class: "field" }, h("span", {}, "Name"), name),
      h("label", { class: "field" }, h("span", {}, "Description"), description),
      h("label", { class: "field" }, h("span", {}, "Instructions for the AI"), instructions),
      h("div", {}, h("button", { type: "button", class: "btn", "aria-label": `Edit identity (icon and color) of ${agent.name}`, onclick: () => openIdentityDialog(agent) }, "Icon and color")),
      h("div", { class: "row-actions persona-actions" }, save, del),
    ),
  );
  edit.addEventListener("toggle", () => (edit.open ? openEditors.add(agent.id) : openEditors.delete(agent.id)));

  return h(
    "article",
    { class: `sub-card agent-card${highlighted.has(agent.id) ? " is-hl" : ""}`, "aria-label": agent.name, "data-agent": agent.id },
    h(
      "div",
      { class: "setting-row" },
      h(
        "div",
        {},
        h("div", { class: "setting-title" }, agentIconFor(agent, "agent-card-icon"), agent.name, isManager ? h("span", { class: "chip agent-chip" }, "Manager") : null),
        h("p", { class: "agent-desc" }, agent.description || DEFAULT_PERSONAS.find((d) => d.id === agent.id)?.description || "No description yet."),
      ),
      control,
    ),
    h("label", { class: "agent-model-row" }, h("span", { class: "faint" }, "Model"), modelSelect),
    edit,
  );
}
