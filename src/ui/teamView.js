// teamView.js – the Team tab: a canvas with one block per Team run in the open
// Team chat, a "New task" card, and the "Models & agents" dock on the right.
//
// A Team chat is a normal chat with `team: true`. Its runs are saved as
// Team messages (kind: "orchestration", see orchestrationView.js). The runner
// (orchestrationRun.js) draws into this tab through the hooks given to
// initOrchestration() below.
//
// Owner rule: nothing here calls an AI by itself. Send (or a button with its
// cost on it) starts every call; pulling agents and assigning models only
// changes the draft plan.

import { h, icon, render, announce } from "./dom.js";
import { state, on, activeChat, saveChats, saveSettings, usableModels, setMode } from "../state.js";
import { modelLabel } from "../lib/providers/index.js";
import { newId, createChat, titleFromPrompt } from "../lib/chats.js";
import { categorize } from "../lib/categories.js";
import { storePictures } from "../lib/pictureStore.js";
import { estimateTokens } from "../lib/pricing.js";
import { managerAgent, teamAgents, agentModelId } from "../lib/personas.js";
import { managerPrompt, planningTurn, MAX_STEPS, shorten, FOCUS_MAX, agentTitle } from "../lib/orchestrator.js";
import { managerModelFor, callsEstimate, planningRow, agentName } from "./orchestrationView.js";
import { initOrchestration, startTeam, teamActions, isLiveTeamMessage } from "./orchestrationRun.js";
import { taskCard, lanes, finalCard, costBar, managerRow, runSummary, dropTarget, callPrice } from "./teamCards.js";
import { dockContents } from "./teamDock.js";
import { createScroller } from "./streamView.js";
import { showBanner, showMessage } from "./banner.js";
import { answerFoot } from "./chatView.js";

let viewEl, layoutEl, canvasEl, headEl, noteEl, runsEl, draftEl, dockEl, scroller;

// The draft lives in memory only, until Send.
const draft = { pulledAgentIds: [], selectedStepId: null };
const editing = new Set(); // Team messages whose plan is open for editing
let drawerOpen = false; // narrow windows: the dock is a drawer

/** Narrower than 1100 px: the dock folds into a "Models & agents" button and a drawer. */
const narrow = () => window.matchMedia("(max-width: 1099px)").matches;

/** The open chat, if it's a Team chat. */
function teamChat() {
  const chat = activeChat();
  return chat?.team ? chat : null;
}

/** The question a Team message answers. */
function questionOf(chat, msg) {
  const i = chat.messages.indexOf(msg);
  return chat.messages.slice(0, i).findLast((m) => m.role === "user" && !m.reworkOf) ?? null;
}

export function initTeamView(container, pillParent) {
  viewEl = container;
  headEl = h("div", { class: "team-head" });
  noteEl = h("div");
  runsEl = h("div", { class: "team-runs" });
  draftEl = h("div", { class: "team-draft-wrap" });
  canvasEl = h("section", { class: "team-canvas", "aria-label": "Team workspace" }, headEl, noteEl, runsEl, draftEl);
  dockEl = h("aside", { class: "team-dock", id: "team-dock", "aria-label": "Models and agents" });
  layoutEl = h("div", { class: "team-layout" }, canvasEl, dockEl);
  render(viewEl, layoutEl);
  scroller = createScroller(viewEl, pillParent);

  // Drag an agent from the dock onto the canvas to pull it in (the button does the same).
  dropTarget(canvasEl, "text/x-roundtable-agent", (agentId) => pullAgent(agentId));
  // Esc closes the drawer on narrow windows.
  dockEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && narrow() && drawerOpen) {
      e.stopPropagation();
      toggleDock();
    }
  });
  window.addEventListener("resize", applyDock);

  // The runner draws its live run into this tab.
  initOrchestration({ readingEl: runsEl, scroller, renderChat: renderTeam, drawTeamBlock: drawRun });

  const redraw = () => state.mode === "team" && renderTeam();
  for (const event of ["activeChat", "personas", "models", "settings"]) on(event, redraw);
  // The cost before Send grows with the text in the message box.
  let timer;
  document.addEventListener("input", (e) => {
    if (e.target?.id !== "composer-input" || state.mode !== "team") return;
    clearTimeout(timer);
    timer = setTimeout(renderDraft, 300); // wait for a pause in typing
  });
}

/** Draw the whole tab. A run that's being written right now isn't redrawn (it updates itself). */
export function renderTeam() {
  if (!viewEl) return;
  applyDock();
  renderHead();
  renderDock();
  const chat = teamChat();
  const live = chat?.messages?.some((m) => isLiveTeamMessage(m.id));
  if (!live) renderRuns(chat);
  renderDraft();
}

function renderHead() {
  const chat = teamChat();
  const dockBtn = h(
    "button",
    { type: "button", class: "btn team-dock-btn", "aria-controls": "team-dock", "aria-expanded": String(dockOpen()), onclick: toggleDock },
    icon("people"),
    "Models & agents",
  );
  render(
    headEl,
    h("div", { class: "team-title" }, h("h1", { class: "page-title" }, "Team"), chat ? h("p", { class: "faint" }, chat.title) : null),
    h("p", { class: "page-intro muted" }, "Give the Manager a task. It plans which agents and AI models do the work; you see the plan and its cost, then run it."),
    h("div", { class: "team-head-actions" }, dockBtn),
  );
  // A v0.99 chat may also hold regular answers; they're shown in Chat.
  const regular = chat?.messages?.filter((m) => m.role === "assistant" && m.kind !== "orchestration").length ?? 0;
  render(
    noteEl,
    regular
      ? h("p", { class: "faint team-note" }, `This chat also has ${regular} regular ${regular === 1 ? "answer" : "answers"}. `, h("button", { type: "button", class: "btn-text", onclick: () => setMode("chat") }, "Show in Chat"))
      : null,
  );
}

function renderRuns(chat) {
  const runs = chat?.messages?.filter((m) => m.kind === "orchestration") ?? [];
  render(
    runsEl,
    runs.map((msg, i) => {
      if (i === runs.length - 1) return drawRun(chat, msg, true, false).el;
      // Older runs fold to one line; open one to see all of it.
      return h("details", { class: "team-older" }, h("summary", {}, icon("chevron", "orch-chevron"), h("span", {}, runSummary(msg)), h("span", { class: "btn-text" }, "Open")), drawRun(chat, msg, false, false).el);
    }),
  );
}

/**
 * One run's block: Task & Manager card, agent lanes, final answer.
 * Also used by the runner (orchestrationRun.js) to redraw a run while it's going.
 * @returns {{el: HTMLElement, outputs: HTMLElement[], answerEl: HTMLElement}}
 */
function drawRun(chat, msg, _isLast, live) {
  const actions = teamActions(chat);
  const question = questionOf(chat, msg);
  // A plan cut off by closing the app shows as cancelled (it can be planned again).
  const shown = !live && msg.status === "planning" ? { ...msg, status: "cancelled" } : msg;
  const task = taskCard(shown, {
    actions,
    question,
    editing: editing.has(msg.id),
    selectedStepId: draft.selectedStepId,
    onSelect: selectStep,
    onDropModel: assignModel,
    onEdit: (on) => {
      if (on) editing.add(msg.id);
      else editing.delete(msg.id);
      renderTeam();
    },
    onManagerChange: async () => {
      // The final answer uses the Manager's (new) model.
      msg.managerModelId = managerModelFor();
      msg.modelId = msg.managerModelId;
      await saveChats();
      renderTeam();
    },
    replanCost: planningCost(msg.goal, msg.steps.map((s) => s.agentId)),
  });

  const started = ["running", "done", "stopped", "failed"].includes(msg.status) && msg.steps.length;
  const { list, outputs } = started ? lanes(msg, { live, onRetry: !live && msg.status === "failed" ? () => actions.run(msg) : undefined }) : { list: null, outputs: [] };
  const stopped = !live && (msg.status === "stopped" || msg.status === "running");
  const carryOn = stopped
    ? h(
        "div",
        { class: "row-actions orch-continue" },
        msg.status === "running" ? h("span", { class: "faint" }, "This run was cut off before it finished.") : null,
        h("button", { type: "button", class: "btn", onclick: () => actions.run(msg) }, "Continue the run"),
      )
    : null;
  const ended = ["done", "stopped", "failed"].includes(msg.status) && msg.steps.length && (msg.content || msg.stats);
  const final = finalCard(msg, { live, footer: !live && ended ? answerFoot(chat, msg) : null, onRetry: !live && msg.finalStatus === "failed" ? () => actions.run(msg) : undefined });
  const el = h(
    "article",
    { class: "team-run answer", "data-msg-id": msg.id, "aria-label": `Team run: ${shorten(msg.goal, 60)}` },
    task,
    live && msg.status === "planning" ? planningRow(msg.managerModelId) : null,
    list,
    carryOn,
    final.el,
  );
  return { el, outputs, answerEl: final.answerEl };
}

// ---------------- New task card (before Send) ----------------

/** The cost of one Manager planning call for this goal, as short text ("$0.00 Local", "~$0.001"). */
function planningCost(goal, pulledIds = []) {
  const est = planningEstimate(goal, pulledIds);
  return est ? callPrice(est.calls[0]) : "one Manager call";
}

/** The estimate for the calls Send makes before anything else: the Manager's plan. */
function planningEstimate(goal, pulledIds = []) {
  const managerModelId = managerModelFor();
  if (!managerModelId) return null;
  const manager = managerAgent(state.personas);
  const pulled = pulledIds.map((id) => state.personas.find((p) => p.id === id)).filter(Boolean);
  const team = [...new Set([...teamAgents(state.personas), ...pulled])];
  const prompt = managerPrompt(goal || "(your task)", team, usableModels(), { mustInclude: pulled });
  return callsEstimate([planningTurn(estimateTokens(prompt) + estimateTokens(manager?.instructions ?? ""), managerModelId)]);
}

function renderDraft() {
  const chat = teamChat();
  const pendingPlan = chat?.messages?.some((m) => m.kind === "orchestration" && m.status === "planned");
  if (state.streaming || pendingPlan) return render(draftEl);
  const goal = document.getElementById("composer-input")?.value ?? "";
  const estimate = planningEstimate(goal, draft.pulledAgentIds);
  const pulled = draft.pulledAgentIds.map((id) => state.personas.find((p) => p.id === id)).filter(Boolean);
  render(
    draftEl,
    h(
      "section",
      { class: "sub-card team-task team-draft", "aria-label": "New task" },
      h("div", { class: "setting-title" }, icon("people"), chat?.messages?.length ? "Next task" : "New task"),
      h("p", { class: "muted", style: "margin:0" }, "Type the task in the message box below and press Send. The Manager plans first; no agent runs until you approve the plan."),
      managerRow({ onChange: renderTeam }),
      h(
        "div",
        { class: "team-pulled" },
        h("span", { class: "team-label" }, "Pulled in"),
        pulled.length
          ? pulled.map((a) =>
              h(
                "span",
                { class: "chip team-pulled-chip" },
                a.name,
                h("button", { type: "button", class: "icon-btn", "aria-label": `Remove ${a.name} from the Team`, onclick: () => unpull(a.id) }, icon("close")),
              ),
            )
          : h("span", { class: "faint" }, "None. Pull agents in from Models & agents and the Manager must use them."),
      ),
      estimate ? costBar(estimate, { title: "Cost before Send" }) : h("p", { class: "faint" }, "No AI model is ready yet. Start Ollama or add a cloud key."),
    ),
  );
}

function unpull(agentId) {
  draft.pulledAgentIds = draft.pulledAgentIds.filter((id) => id !== agentId);
  renderDraft();
  announce(`${agentName(agentId)} removed from the Team`);
}

// ---------------- Dock ----------------

function dockOpen() {
  return narrow() ? drawerOpen : state.settings.teamDockOpen !== false;
}

function applyDock() {
  if (!layoutEl) return;
  layoutEl.classList.toggle("dock-closed", !narrow() && state.settings.teamDockOpen === false);
  layoutEl.classList.toggle("drawer-open", narrow() && drawerOpen);
  headEl.querySelector(".team-dock-btn")?.setAttribute("aria-expanded", String(dockOpen()));
}

function toggleDock() {
  if (narrow()) {
    drawerOpen = !drawerOpen;
    applyDock();
    if (drawerOpen) dockEl.querySelector("button")?.focus();
    else headEl.querySelector(".team-dock-btn")?.focus();
    return;
  }
  saveSettings({ teamDockOpen: state.settings.teamDockOpen === false }); // remembered; redraws through "settings"
}

/** "Step 2: Reviewer Agent" for the selected step, or null. */
function selectedLabel() {
  const found = findStep(draft.selectedStepId);
  return found ? `Step ${found.index + 1}: ${agentTitle(agentName(found.step.agentId))}` : null;
}

function renderDock() {
  render(
    dockEl,
    dockContents({
      selectedLabel: selectedLabel(),
      onAssignModel: (modelId) => {
        if (!findStep(draft.selectedStepId)) return showMessage("Select a plan step first: click its name in the plan, then click a model.");
        assignModel(draft.selectedStepId, modelId);
      },
      onPullAgent: pullAgent,
      onClose: toggleDock,
    }),
  );
}

// ---------------- Assigning models and pulling agents (never calls an AI) ----------------

/** The plan step with this id, in a plan that hasn't run yet: {msg, step, index} or null. */
function findStep(stepId) {
  if (!stepId) return null;
  for (const msg of teamChat()?.messages ?? []) {
    if (msg.kind !== "orchestration" || msg.status !== "planned") continue;
    const index = msg.steps.findIndex((s) => s.id === stepId);
    if (index !== -1) return { msg, step: msg.steps[index], index };
  }
  return null;
}

function selectStep(stepId) {
  draft.selectedStepId = draft.selectedStepId === stepId ? null : stepId;
  renderTeam();
  const label = selectedLabel();
  announce(label ? `${label} selected. Now pick a model in Models & agents.` : "No step selected");
  // Keep keyboard focus on the same step button after the redraw.
  runsEl.querySelector(`[data-step-id="${CSS.escape(stepId)}"] .team-step-pick`)?.focus();
}

/** Give a plan step another model. Only edits the plan; the cost bar updates. */
async function assignModel(stepId, modelId) {
  const found = findStep(stepId);
  if (!found) return showMessage("That step has already run. Models can only be changed in a plan that hasn't run yet.");
  if (!usableModels().some((m) => m.id === modelId)) return showMessage(`${modelLabel(modelId)} can't answer right now. Pick another model.`);
  found.step.modelId = modelId;
  await saveChats();
  renderTeam();
  announce(`Step ${found.index + 1} now uses ${modelLabel(modelId)}`);
}

/**
 * "+ Pull into Team" (or drag an agent onto the canvas).
 * Before planning: the Manager must use it (the planning prompt says so).
 * After a plan exists: it's added as a last step with an empty task, ready to fill in.
 */
async function pullAgent(agentId) {
  const agent = state.personas.find((p) => p.id === agentId && !p.manager);
  if (!agent) return;
  if (state.mode !== "team") setMode("team");
  const plan = teamChat()?.messages?.findLast((m) => m.kind === "orchestration" && m.status === "planned");
  if (plan) {
    if (plan.steps.length >= MAX_STEPS) return showMessage(`A plan can have at most ${MAX_STEPS} steps. Remove one first.`);
    plan.steps.push({
      id: newId(),
      agentId: agent.id,
      agentName: agent.name,
      modelId: agentModelId(agent, usableModels()) ?? plan.managerModelId,
      task: "",
      ...(agent.description ? { focus: shorten(agent.description, FOCUS_MAX) } : {}),
      status: "waiting",
    });
    editing.add(plan.id);
    await saveChats();
    renderTeam();
    announce(`${agent.name} added as step ${plan.steps.length}. Type its task.`);
    [...runsEl.querySelectorAll(`[data-msg-id="${plan.id}"] .orch-task`)].at(-1)?.focus();
    return;
  }
  if (!draft.pulledAgentIds.includes(agent.id)) draft.pulledAgentIds.push(agent.id);
  renderDraft();
  announce(`${agent.name} pulled into the Team. The Manager will use it.`);
}

// ---------------- Send ----------------

/**
 * The message box's Send in the Team tab: add the task to the open Team chat
 * (or a new one), then ask the Manager for a plan. That one planning call is
 * the only thing Send does; its cost is shown in the "New task" card first.
 */
export async function sendTeam(text, images = [], files = []) {
  if (state.streaming) return;
  if (!managerModelFor()) {
    showBanner({ message: "No AI model is ready yet. Start Ollama or add a cloud key.", actionLabel: "Set up models", action: "openSetup" });
    return;
  }
  if (!teamAgents(state.personas).length && !draft.pulledAgentIds.length) {
    showMessage("No agents are on the team yet. Pull one in from Models & agents, or turn one on in Settings > Agents.");
    return;
  }
  let chat = teamChat();
  if (!chat) {
    chat = createChat({ modelId: managerModelFor() });
    chat.team = true;
    for (const c of state.chats) delete c.messages; // keep only the open chat's messages in memory
    state.chats.push(chat);
    state.activeChatId = chat.id;
  }
  if (!chat.messages.length) chat.title = titleFromPrompt(text || files[0]?.name || "Team task");
  const stored = await storePictures(images);
  if (stored.error) showMessage(stored.error);
  chat.messages.push({
    id: newId(),
    role: "user",
    content: text,
    ...(stored.images.length ? { images: stored.images } : {}),
    ...(files.length ? { files } : {}),
    category: categorize(text),
    at: new Date().toISOString(),
  });
  chat.updatedAt = new Date().toISOString();
  await saveChats();
  renderTeam();
  const pulled = draft.pulledAgentIds;
  draft.pulledAgentIds = [];
  draft.selectedStepId = null;
  await startTeam(chat, chat.messages.length - 1, { pulledAgentIds: pulled });
}
