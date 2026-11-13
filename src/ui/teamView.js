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

import { h, icon, render, announce, toggle } from "./dom.js";
import { state, on, activeChat, saveChats, saveSettings, usableModels, setMode } from "../state.js";
import { modelLabel } from "../lib/providers/index.js";
import { newId, createChat, titleFromPrompt } from "../lib/chats.js";
import { categorize } from "../lib/categories.js";
import { storePictures } from "../lib/pictureStore.js";
import { estimateTokens } from "../lib/pricing.js";
import { managerAgent, teamAgents, agentModelId } from "../lib/personas.js";
import { managerPrompt, planningTurn, MAX_STEPS, STEP_TOKENS, shorten, FOCUS_MAX, agentTitle, planGoalTokens, shortCost, remainingWork } from "../lib/orchestrator.js";
import { managerModelFor, callsEstimate, planEstimate, planningRow, agentName } from "./orchestrationView.js";
import { initOrchestration, startTeam, teamActions, isLiveTeamMessage, reviewerAgent, reviewerModelFor, reviewerUsesManagerModel } from "./orchestrationRun.js";
import { taskCard, lanes, finalCard, costBar, managerRow, runSummary, dropTarget, reviewCard } from "./teamCards.js";
import { teamBoard } from "./teamBoard.js";
import { layoutForWidth } from "../lib/agentLook.js";
import { formatCost } from "../lib/format.js";
import { reviewTurn } from "../lib/planReview.js";
import { setSendGuard } from "./composer.js";
import { dockContents } from "./teamDock.js";
import { createScroller } from "./streamView.js";
import { showBanner, showMessage } from "./banner.js";
import { answerFoot } from "./chatView.js";
import { set } from "../lib/storage.js";
import { openIdentityById, openNewAgentDialog } from "./agentIdentity.js";

/** Text the Team tab shows when Send is pressed while a plan waits. */
const PLAN_WAITING = "Run or cancel the current plan first.";

let viewEl, layoutEl, canvasEl, headEl, noteEl, runsEl, draftEl, dockEl, scroller;

// The draft lives in memory only, until Send.
const draft = { pulledAgentIds: [], selectedStepId: null };
const editing = new Set(); // Team messages whose plan is open for editing
let drawerOpen = false; // narrow windows: the dock is a drawer
let lastLayout = "board"; // what renderRuns drew last ("board" or "list")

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
  // The canvas and the dock scroll separately, so the dock's tabs always stay in view.
  const canvasScroll = h("div", { class: "team-scroll" }, canvasEl);
  layoutEl = h("div", { class: "team-layout" }, canvasScroll, dockEl);
  render(viewEl, layoutEl);
  scroller = createScroller(canvasScroll, pillParent);

  // Drag an agent from the dock onto the canvas to pull it in (the button does the same).
  dropTarget(canvasEl, "text/x-roundtable-agent", (agentId) => pullAgent(agentId));
  // Esc closes the drawer on narrow windows.
  dockEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && narrow() && drawerOpen) {
      e.stopPropagation();
      toggleDock();
    }
  });
  window.addEventListener("resize", () => {
    applyDock();
    // Crossing 520 px switches between the Board and the List (not during a run: it redraws itself).
    const layout = currentLayout();
    if (state.mode === "team" && layout !== lastLayout && !teamIsLive()) renderTeam();
  });

  // The runner draws its live run into this tab.
  initOrchestration({ readingEl: runsEl, scroller, renderChat: renderTeam, drawTeamBlock: drawRun });
  // While a plan waits for Run or Cancel, Send would plan again without showing that cost: refuse it.
  setSendGuard(() => (state.mode === "team" && waitingPlan() ? PLAN_WAITING : null));

  const redraw = () => state.mode === "team" && renderTeam();
  for (const event of ["activeChat", "personas", "models", "settings"]) on(event, redraw);
  // When a plan is cancelled or a run ends, the runner redraws only that run; the "New task" card comes back here.
  // The header's cost pill follows too (a finished run shows what it cost).
  for (const event of ["chats", "streaming"]) on(event, () => state.mode === "team" && keepingFocus(() => (renderHead(), drawDraft())));
  // The cost before Send grows with the text in the message box.
  let timer;
  document.addEventListener("input", (e) => {
    if (e.target?.id !== "composer-input" || state.mode !== "team") return;
    clearTimeout(timer);
    timer = setTimeout(renderDraft, 300); // wait for a pause in typing
  });
}

/** A plan in the open Team chat that waits for Run or Cancel, or null. */
function waitingPlan() {
  return teamChat()?.messages?.findLast((m) => m.kind === "orchestration" && m.status === "planned") ?? null;
}

/**
 * A control's stable name for finding it again after a redraw: its
 * data-focus-key (buttons whose text has a price that may change), else its
 * aria-label, else its text.
 */
const focusKey = (el) => el.dataset.focusKey ?? el.getAttribute("aria-label") ?? el.textContent;

/**
 * Redraw, then put keyboard focus back on the matching control, the way
 * selectStep does for step buttons. Without this, a redraw after a click
 * drops keyboard users at the top of the page.
 */
function keepingFocus(draw) {
  const active = document.activeElement;
  const inView = active && active !== document.body && viewEl.contains(active);
  const key = inView ? focusKey(active) : null;
  draw();
  if (!key || active.isConnected) return; // nothing to restore, or the same element is still there
  [...viewEl.querySelectorAll("button, select, input, textarea")].find((c) => focusKey(c) === key)?.focus();
}

/** Draw the whole tab. A run that's being written right now isn't redrawn (it updates itself). */
export function renderTeam() {
  if (!viewEl) return;
  keepingFocus(() => {
    applyDock();
    renderHead();
    renderDock();
    const chat = teamChat();
    const live = chat?.messages?.some((m) => isLiveTeamMessage(m.id));
    if (!live) renderRuns(chat);
    drawDraft();
  });
}

function renderHead() {
  const chat = teamChat();
  const dockBtn = h(
    "button",
    { type: "button", class: "btn team-dock-btn", "aria-controls": "team-dock", "aria-expanded": String(dockOpen()), onclick: toggleDock },
    icon("people"),
    "Models & agents",
  );
  // Board | List: the Board (cards and arrows) is the default; List shows lanes.
  const layout = state.settings.teamLayout === "list" ? "list" : "board";
  const layoutToggle = h(
    "div",
    { class: "segmented", role: "group", "aria-label": "Show the team as" },
    ["board", "list"].map((id) =>
      h(
        "button",
        {
          type: "button",
          "aria-pressed": String(layout === id),
          "data-focus-key": `layout-${id}`,
          onclick: () => {
            if (layout === id) return;
            saveSettings({ teamLayout: id }); // redraws through "settings"
            announce(teamIsLive() ? `${id === "board" ? "Board" : "List"} view from the next step` : `${id === "board" ? "Board" : "List"} view`);
          },
        },
        id === "board" ? "Board" : "List",
      ),
    ),
  );
  render(
    headEl,
    h(
      "div",
      { class: "team-headline" },
      h("div", { class: "team-title" }, h("h1", { class: "page-title" }, "Manager & Agents Workflow"), chat ? h("p", { class: "faint" }, chat.title) : null),
      h("span", { class: "chip team-cost-pill" }, headerCost(chat)),
    ),
    h("p", { class: "page-intro muted" }, "Give the Manager a task. It plans which agents and AI models do the work; you see the plan and its cost, then run it."),
    h("div", { class: "team-head-actions" }, layoutToggle, dockBtn),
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
  lastLayout = currentLayout();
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

/** Is a Team run (or plan) in the open chat being written right now? */
function teamIsLive() {
  return Boolean(teamChat()?.messages?.some((m) => isLiveTeamMessage(m.id)));
}

/** Board or List for drawing now: the setting, but List when the canvas is narrower than 520 px. */
function currentLayout() {
  if (state.settings.teamLayout === "list") return "list";
  return layoutForWidth(canvasWidth());
}

/**
 * The canvas's content width (inside its padding): the ONE width that both
 * the Board/List switch and the board's columns are worked out from.
 */
function canvasWidth() {
  if (!canvasEl?.clientWidth) return 0;
  const css = getComputedStyle(canvasEl);
  return canvasEl.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
}

/** What a run costs, for the cost pills: the estimate while it's planned or running, else what it cost. */
function runCostText(msg, question) {
  if (msg.status === "planned" || msg.status === "running" || msg.status === "planning") {
    return `Estimated cost ${remainingCost(msg, question)}`;
  }
  return msg.stats ? `Cost: ${formatCost(msg.stats.costUsd)}` : "Cost: nothing yet";
}

/** The header's cost pill: the latest run's cost, or the cost of Send when there's no run yet. */
function headerCost(chat) {
  const run = chat?.messages?.findLast((m) => m.kind === "orchestration");
  if (run) return runCostText(run, questionOf(chat, run));
  const estimate = planningEstimate(document.getElementById("composer-input")?.value ?? "", draft.pulledAgentIds, { withReview: true });
  return estimate ? `Estimated cost ${shortCost(estimate)}` : "Estimated cost: no AI ready";
}

/** The plan-gate Reviewer's verdict as a chip for the Manager node (only when that check ran). */
function verdictChip(review) {
  if (!review) return null;
  const chip = { checking: ["Reviewer: checking", "chip-blue"], agreed: ["Reviewer: agreed", "chip-green"], disagreed: ["Reviewer: suggested changes", "chip-amber"] }[review.status] ?? ["Reviewer: no answer", "chip-red"];
  return h("span", { class: `chip board-chip ${chip[1]}` }, chip[0]);
}

/**
 * One run's block: Task & Manager card, agent lanes, final answer.
 * Also used by the runner (orchestrationRun.js) to redraw a run while it's going.
 * @returns {{el: HTMLElement, outputs: HTMLElement[], answerEl: HTMLElement}}
 */
function drawRun(chat, msg, _isLast, live) {
  const base = teamActions(chat);
  // "Edit plan manually" after the Reviewer disagreed also opens the plan for editing.
  const actions = {
    ...base,
    choose: (m, choice) => {
      if (choice === "manual") editing.add(m.id);
      return base.choose(m, choice);
    },
  };
  const question = questionOf(chat, msg);
  // The Board shows any run with steps (planned or run); a failed or cancelled plan has none.
  const useBoard = currentLayout() === "board" && msg.steps.length > 0;
  // The Reviewer's sign-off decides which button runs the plan.
  const review = msg.review;
  const checking = live && review?.status === "checking";
  if (checking) editing.delete(msg.id); // a Reviewer check closes edit mode (the plan is read-only until it's done)
  let extraButtons = [];
  if (review?.status === "agreed" && !review.choice) {
    extraButtons = [h("button", { type: "button", class: "btn btn-primary", onclick: () => actions.run(msg) }, "Approve & run")];
  } else if (review?.status === "disagreed" && !review.choice) {
    extraButtons = [h("span", { class: "faint" }, "Pick one of the Reviewer's options above.")];
  }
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
    // Re-plan uses the plan's agents; Try again (after a failed plan) the ones pulled in before Send.
    replanCost: planningCost(msg.goal, msg.steps.length ? msg.steps.map((s) => s.agentId) : (msg.pulledAgentIds ?? [])),
    reviewCard: msg.status === "planned" || review?.choice ? reviewCard(msg, actions, live, { checkCost: reviewCost(msg), usesManagerModel: reviewerUsesManagerModel() }) : null,
    extraButtons,
    busy: checking,
    showPlanList: !useBoard, // the Board's cards show the steps
  });

  const started = ["running", "done", "stopped", "failed"].includes(msg.status) && msg.steps.length;
  const stopped = !live && (msg.status === "stopped" || msg.status === "running");
  // Retry and Continue run everything that isn't finished: show what that costs first.
  const leftCost = !live && (stopped || msg.status === "failed") ? remainingCost(msg, question) : undefined;
  const onRetry = !live && msg.status === "failed" ? () => actions.run(msg) : undefined;
  let list = null;
  let outputs = [];
  let onStepText;
  if (useBoard) {
    // Board: the Manager node, a card per step and the arrows.
    const board = teamBoard(msg, {
      live,
      costText: runCostText(msg, question),
      verdictChip: verdictChip(review),
      selectedStepId: draft.selectedStepId,
      onSelect: selectStep,
      onDropModel: assignModel,
      onRetry,
      retryCost: leftCost,
      measure: canvasWidth,
      // Narrower than 520 px: redraw as the List (not mid-run: then the board stays in 1 column).
      onTooNarrow: () => {
        if (teamIsLive()) return false;
        renderTeam();
        return true;
      },
    });
    ({ el: list, outputs, onStepText } = board);
  } else if (started) {
    ({ list, outputs } = lanes(msg, { live, onRetry, retryCost: leftCost }));
  }
  const carryOn = stopped
    ? h(
        "div",
        { class: "row-actions orch-continue" },
        msg.status === "running" ? h("span", { class: "faint" }, "This run was cut off before it finished.") : null,
        h("button", { type: "button", class: "btn", "data-focus-key": `continue-${msg.id}`, onclick: () => actions.run(msg) }, `Continue the run (${leftCost})`),
      )
    : null;
  const ended = ["done", "stopped", "failed"].includes(msg.status) && msg.steps.length && (msg.content || msg.stats);
  const final = finalCard(msg, { live, footer: !live && ended ? answerFoot(chat, msg) : null, onRetry: !live && msg.finalStatus === "failed" ? () => actions.run(msg) : undefined, retryCost: leftCost });
  const el = h(
    "article",
    { class: "team-run answer", "data-msg-id": msg.id, "aria-label": `Team run: ${shorten(msg.goal, 60)}` },
    task,
    live && msg.status === "planning" ? planningRow(msg.managerModelId) : null,
    list,
    carryOn,
    final.el,
  );
  return { el, outputs, answerEl: final.answerEl, onStepText };
}

// ---------------- New task card (before Send) ----------------

/**
 * What "Re-plan" or "Try again" costs, as short text ("$0.00 Local", "~$0.001"):
 * one Manager call, plus the Reviewer's check when that switch is on.
 */
function planningCost(goal, pulledIds = []) {
  const estimate = planningEstimate(goal, pulledIds, { withReview: true });
  return estimate ? shortCost(estimate) : "one Manager call";
}

/** What "Check again" costs: one Reviewer call on this plan. */
function reviewCost(msg) {
  const reviewer = reviewerAgent();
  if (!reviewer) return "no Reviewer picked";
  // The Reviewer gets the goal and the plan, not the attached files, so files aren't counted.
  return shortCost(callsEstimate([reviewTurn(planGoalTokens(msg.goal), reviewerModelFor(msg.managerModelId), estimateTokens(reviewer.instructions ?? ""))]));
}

/** What Retry / Continue costs: every step that isn't finished, then the Manager's final answer. */
function remainingCost(msg, question) {
  const { steps, final } = remainingWork(msg);
  const goalTokens = planGoalTokens(msg.goal, question?.files);
  // The whole plan goes along: a finished step may still be sent back once by a check that's left to run.
  if (steps.length) return shortCost(planEstimate(steps, goalTokens, msg.managerModelId, [], { allSteps: msg.steps, loopsUsed: msg.loopsUsed ?? 0 }));
  if (!final) return "nothing left";
  return shortCost(callsEstimate([{ label: "Manager final", modelId: msg.managerModelId, inputTokens: goalTokens + msg.steps.length * STEP_TOKENS, outputTokens: STEP_TOKENS }]));
}

/**
 * The estimate for the calls Send makes: the Manager's plan, plus the
 * Reviewer's check when `withReview` is true and that switch is on.
 * @param {{withReview?: boolean}} [opts]
 */
function planningEstimate(goal, pulledIds = [], { withReview = false } = {}) {
  const managerModelId = managerModelFor();
  if (!managerModelId) return null;
  const manager = managerAgent(state.personas);
  const pulled = pulledIds.map((id) => state.personas.find((p) => p.id === id)).filter(Boolean);
  const team = [...new Set([...teamAgents(state.personas), ...pulled])];
  const prompt = managerPrompt(goal || "(your task)", team, usableModels(), { mustInclude: pulled });
  const turns = [planningTurn(estimateTokens(prompt) + estimateTokens(manager?.instructions ?? ""), managerModelId)];
  const reviewer = reviewerAgent();
  if (withReview && state.settings.teamReviewCheck && reviewer) {
    turns.push(reviewTurn(planGoalTokens(goal), reviewerModelFor(managerModelId), estimateTokens(reviewer.instructions ?? ""))); // same count as reviewCost
  }
  return callsEstimate(turns);
}

/** The Reviewer switch and picker (the same settings as in Settings > Agents). */
function reviewerControls() {
  const reviewer = reviewerAgent();
  const pick = h(
    "select",
    { class: "input team-reviewer-pick", "aria-label": "Which agent checks the plan" },
    reviewer ? null : h("option", { value: "", selected: true }, "Pick a Reviewer"),
    state.personas.filter((p) => !p.manager).map((p) => h("option", { value: p.id, selected: p.id === reviewer?.id }, p.name)),
  );
  pick.addEventListener("change", () => pick.value && saveSettings({ teamReviewerId: pick.value }));
  const note = !state.settings.teamReviewCheck
    ? "Off: no plan check"
    : !reviewer
      ? "Pick which agent checks the plan"
      : `Checks the plan (one more call, in the cost below)${reviewerUsesManagerModel() ? ", using the Manager's model" : ""}`;
  return h(
    "div",
    { class: "team-manager team-reviewer" },
    h("span", { class: "team-label" }, "Reviewer"),
    toggle({ label: "The Reviewer checks the Manager's plan before it runs", checked: Boolean(state.settings.teamReviewCheck), onChange: (on) => saveSettings({ teamReviewCheck: on }) }),
    h("span", { class: "faint" }, note),
    state.settings.teamReviewCheck ? pick : null,
  );
}

/** Redraw the "New task" card, keeping keyboard focus. */
function renderDraft() {
  keepingFocus(drawDraft);
}

function drawDraft() {
  const chat = teamChat();
  // A plan waiting for Run or Cancel has its own cost bar, and Send is refused until then (see PLAN_WAITING).
  if (state.streaming || waitingPlan()) return render(draftEl);
  const goal = document.getElementById("composer-input")?.value ?? "";
  const estimate = planningEstimate(goal, draft.pulledAgentIds, { withReview: true });
  const pulled = draft.pulledAgentIds.map((id) => state.personas.find((p) => p.id === id)).filter(Boolean);
  render(
    draftEl,
    h(
      "section",
      { class: "sub-card team-task team-draft", "aria-label": "New task", tabindex: "-1" },
      h("div", { class: "setting-title" }, icon("people"), chat?.messages?.length ? "Next task" : "New task"),
      h("p", { class: "muted", style: "margin:0" }, "Type the task in the message box below and press Send. The Manager plans first; no agent runs until you approve the plan."),
      managerRow({ onChange: renderTeam }),
      reviewerControls(),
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
  const at = draft.pulledAgentIds.indexOf(agentId);
  draft.pulledAgentIds = draft.pulledAgentIds.filter((id) => id !== agentId);
  drawDraft();
  announce(`${agentName(agentId)} removed from the Team`);
  // Focus the next chip's remove button, or the card itself when none are left.
  const buttons = draftEl.querySelectorAll(".team-pulled-chip button");
  (buttons[Math.min(at, buttons.length - 1)] ?? draftEl.querySelector(".team-draft"))?.focus();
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

/** Focus a control by its data-focus-key after the next redraw. */
function refocus(key) {
  requestAnimationFrame(() => document.querySelector(`[data-focus-key="${CSS.escape(key)}"]`)?.focus());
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
        const found = stepOf(draft.selectedStepId);
        if (found && isLiveTeamMessage(found.msg.id)) return showMessage(REVIEWER_BUSY);
        if (!findStep(draft.selectedStepId)) return showMessage("Select a plan step first: click its name in the plan, then click a model.");
        assignModel(draft.selectedStepId, modelId);
      },
      onPullAgent: pullAgent,
      onClose: toggleDock,
      // ✎ Edit and + New Agent open the identity dialog; Save redraws the tab (through "personas"),
      // then focus goes back to that agent's Edit button.
      onEditAgent: (agentId) => openIdentityById(agentId, { onSaved: (a) => refocus(`edit-agent-${a.id}`) }),
      onNewAgent: () => openNewAgentDialog({ onSaved: (a) => refocus(`edit-agent-${a.id}`) }),
      tab: state.settings.teamDockTab,
      // Saved without redrawing (a redraw would move keyboard focus off the tab).
      onTab: (tab) => {
        state.settings.teamDockTab = tab;
        set("settings", state.settings);
      },
    }),
  );
}

// ---------------- Assigning models and pulling agents (never calls an AI) ----------------

/** The Team message holding this step: {msg, step, index}, or null. */
function stepOf(stepId) {
  if (!stepId) return null;
  for (const msg of teamChat()?.messages ?? []) {
    if (msg.kind !== "orchestration") continue;
    const index = msg.steps.findIndex((s) => s.id === stepId);
    if (index !== -1) return { msg, step: msg.steps[index], index };
  }
  return null;
}

/** The step, if its plan can still be edited (not run yet, and the Reviewer isn't checking it). */
function findStep(stepId) {
  const found = stepOf(stepId);
  return found && found.msg.status === "planned" && !isLiveTeamMessage(found.msg.id) ? found : null;
}

const REVIEWER_BUSY = "Wait for the Reviewer to finish checking the plan, then change it.";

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
  if (!found && isLiveTeamMessage(stepOf(stepId)?.msg.id)) return showMessage(REVIEWER_BUSY);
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
  const plan = waitingPlan();
  if (plan && isLiveTeamMessage(plan.id)) return showMessage(REVIEWER_BUSY);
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
 * (or a new one), then ask the Manager for a plan (and the Reviewer to check
 * it, when that switch is on). Those calls are all Send does; their cost is
 * shown in the "New task" card first. While a plan waits, Send is refused.
 */
export async function sendTeam(text, images = [], files = []) {
  if (state.streaming) return;
  if (waitingPlan()) return showMessage(PLAN_WAITING);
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
