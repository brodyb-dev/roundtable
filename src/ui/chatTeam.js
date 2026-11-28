// chatTeam.js – team mode inside Chat (v0.99.8: the board IS the Chat screen).
//
// A chat is a TEAM chat when `chat.team` is set: you pulled an agent in from
// the dock, or picked "Team" on the Solo | Team switch in the message box. Then Chat
// shows the board instead of plain bubbles:
//   - the Manager node at the top (click it for the Manager panel: model,
//     Reviewer check, "Show the plan first", the cost, Show as list, Clear team)
//   - one node per agent, with the lines between them
//   - the Manager's final answer below
// A slim Plan bar above the message box appears only while a plan waits.
// Normal chats look exactly as before; they only get a slim handle on the
// right to open "Models & agents".
//
// Owner rule: nothing here calls an AI by itself. Send (or a button with its
// cost on it) starts every call; pulling agents and assigning models only
// change the draft.

import { confirmDialog } from "./focus.js";
import { priceFor } from "../lib/pricing.js";
import { findModel } from "../lib/providers/index.js";
import { h, icon, render, announce, toggle } from "./dom.js";
import { state, on, activeChat, saveChats, saveSettings, usableModels, setMode, emit } from "../state.js";
import { modelLabel } from "../lib/providers/index.js";
import { newId, createChat, titleFromPrompt } from "../lib/chats.js";
import { categorize } from "../lib/categories.js";
import { storePictures } from "../lib/pictureStore.js";
import { estimateTokens } from "../lib/pricing.js";
import { managerAgent, teamAgents, agentModelId } from "../lib/personas.js";
import { managerPrompt, planningTurn, MAX_STEPS, STEP_TOKENS, shorten, FOCUS_MAX, agentTitle, planGoalTokens, shortCost, remainingWork } from "../lib/orchestrator.js";
import { managerModelFor, callsEstimate, planEstimate, planCard, agentName } from "./orchestrationView.js";
import { initOrchestration, startTeam, teamActions, isLiveTeamMessage, reviewerAgent, reviewerModelFor, reviewerUsesManagerModel } from "./orchestrationRun.js";
import { taskCard, lanes, finalCard, costBar, managerRow, runSummary, dropTarget, reviewCard, planList } from "./teamCards.js";
import { teamBoard } from "./teamBoard.js";
import { layoutForWidth } from "../lib/agentLook.js";
import { formatCost } from "../lib/format.js";
import { reviewTurn } from "../lib/planReview.js";
import { setSendGuard, setTeamCheck } from "./composer.js";
import { dockContents } from "./teamDock.js";
import { showBanner, showMessage } from "./banner.js";
import { answerFoot, answerBlockFor, userBubbleFor } from "./chatView.js";
import { set } from "../lib/storage.js";
import { openIdentityById, openNewAgentDialog } from "./agentIdentity.js";
import { openPopover, closePopover, infoDialog } from "./focus.js";

/** Said when Send is pressed while a plan waits. */
const PLAN_WAITING = "Run or cancel the current plan first.";
const REVIEWER_BUSY = "Wait for the Reviewer to finish checking the plan, then change it.";

let readingEl, scrollEl, layoutEl, dockEl, planBarEl, renderChat;
const draft = { selectedStepId: null };
let drawerOpen = false; // narrow windows: the dock is a drawer
let peek = false; // a normal chat with the dock opened from its handle
let planDetailsOpen = false; // the Plan bar's "View plan"
let lastLayout = "board";

/** Narrower than 1100 px: the dock is a drawer. */
const narrow = () => window.matchMedia("(max-width: 1099px)").matches;

/** Is this chat a Team chat (shown as a board)? */
export function isTeamChat(chat = activeChat()) {
  return Boolean(chat?.team);
}

/** True when the person picks the team (the "Me" side of "Who picks the team?"); false when the Manager does. */
function mePicks() {
  return state.settings.teamPicker === "me";
}

/** The agents pulled into this chat, but only when the person picks the team (the Manager ignores them otherwise). */
function pulledFor(chat) {
  return mePicks() ? (chat?.pulledAgentIds ?? []) : [];
}

/**
 * "Who picks the team?  Manager | Me": under the Manager node before Send, and in the Manager panel.
 * @param {"board"|"panel"} where  keeps the two copies' focus keys apart
 */
function pickerSwitch(where) {
  const choice = (value, label, title) =>
    h("button", { type: "button", title, "aria-pressed": String(mePicks() === (value === "me")), "data-focus-key": `picker-${where}-${value}`, onclick: () => pickTeamPicker(value, where) }, label);
  return h(
    "div",
    { class: "team-picker" },
    h("span", { class: "faint", id: `team-picker-${where}` }, "Who picks the team?"),
    h(
      "div",
      { class: "segmented", role: "group", "aria-labelledby": `team-picker-${where}` },
      choice("manager", "Manager", "The Manager picks the agents and models for you"),
      choice("me", "Me", "Pick agents and models yourself from the Models & agents panel"),
    ),
  );
}

/**
 * Switch who picks the team. "Me" opens the Models & agents panel (a drawer in
 * narrow windows); "Manager" folds it away.
 * @param {"board"|"panel"|"dock"} where  which control was used, so focus stays near it
 */
async function pickTeamPicker(value, where = "board") {
  if ((value === "me") === mePicks()) return;
  if (narrow()) drawerOpen = value === "me";
  // NEW CONCEPT – saveSettings is async (it writes to disk first), and the chat redraws
  // after it finishes. `await` waits for that, so we focus the NEW button, not the old one.
  await saveSettings(value === "me" ? { teamPicker: "me", teamDockOpen: true } : { teamPicker: "manager" });
  if (where === "panel") refreshManagerPanel?.(); // the panel keeps focus on the same button
  else if (where === "dock") requestAnimationFrame(() => dockEl.querySelector("button")?.focus());
  else refocus(`picker-board-${value}`);
  announce(value === "me" ? "You pick the team. Models & agents is open." : "The Manager picks the team when you send.");
}

/** The open chat, if it's a Team chat. */
function teamChat() {
  const chat = activeChat();
  return isTeamChat(chat) ? chat : null;
}

/** The question a Team message answers. */
function questionOf(chat, msg) {
  const i = chat.messages.indexOf(msg);
  return chat.messages.slice(0, i).findLast((m) => m.role === "user" && !m.reworkOf) ?? null;
}

/**
 * Called once by chatView.js with the Chat screen's parts.
 * @param {{readingEl: HTMLElement, scrollEl: HTMLElement, layoutEl: HTMLElement, dockEl: HTMLElement, scroller: object, renderChat: () => void}} p
 */
export function initChatTeam(p) {
  ({ readingEl, scrollEl, layoutEl, dockEl, renderChat } = p);
  // The Plan bar sits right above the message box.
  planBarEl = h("div", { class: "plan-bar-wrap", hidden: true });
  document.getElementById("composer")?.before(planBarEl);

  // Drag an agent from the dock onto the chat to pull it in (the + Pull button does the same).
  dropTarget(scrollEl, "text/x-roundtable-agent", (agentId) => pullAgent(agentId));
  dockEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && narrow() && drawerOpen) {
      e.stopPropagation();
      toggleDock();
    }
  });
  window.addEventListener("resize", () => {
    applyDock();
    // Crossing 520 px switches between the Board and the List (not during a run: it redraws itself).
    if (state.mode === "chat" && teamChat() && currentLayout() !== lastLayout && !teamIsLive()) renderChat();
  });

  // The runner draws its live run into the chat.
  initOrchestration({ readingEl, scroller: p.scroller, renderChat, drawTeamBlock: drawRun });
  // While a plan waits for Run or Cancel, Send would plan again without showing that cost: refuse it.
  setSendGuard(() => (state.mode === "chat" && waitingPlan() ? PLAN_WAITING : null));
  // The message box says what Send costs in an idle Team chat (also after a finished run).
  setTeamCheck(() => isTeamChat(), enterTeam, leaveTeam, (text) => (waitingPlan() || teamIsLive() || state.streaming ? null : planningCost(text, pulledFor(teamChat()))));

  for (const event of ["personas", "models"]) on(event, () => state.mode === "chat" && teamChat() && renderChat()); // only boards show agents and models
  // When a plan is cancelled or a run ends, the runner redraws only that run; the Plan bar and dock follow here.
  for (const event of ["chats", "streaming", "activeChat", "mode", "settings"]) on(event, () => (renderPlanBar(), renderDock(), applyDock(), refreshManagerPanel?.()));
}

/** A plan in the open Team chat that waits for Run or Cancel, or null. */
function waitingPlan() {
  return teamChat()?.messages?.findLast((m) => m.kind === "orchestration" && m.status === "planned") ?? null;
}

/** Is a Team run (or plan) in the open chat being written right now? */
function teamIsLive() {
  return Boolean(teamChat()?.messages?.some((m) => isLiveTeamMessage(m.id)));
}

/** Board or List: the setting ("Show as list" in the Manager panel), and List below 520 px. */
function currentLayout() {
  if (state.settings.teamLayout === "list") return "list";
  return layoutForWidth(boardWidth());
}

/** The width the board lays out by: the reading column's content width (ONE measurement for both decisions). */
function boardWidth() {
  if (!readingEl?.clientWidth) return 0;
  const css = getComputedStyle(readingEl);
  return readingEl.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
}

// ---------------- Drawing a Team chat ----------------

/**
 * Draw a Team chat in Chat: its regular messages in order, older runs folded
 * to one line, the newest run as the board with its final answer, and the
 * draft board (Ready nodes) when agents were pulled in or the chat is empty.
 */
export function renderTeamChat(chat) {
  lastLayout = currentLayout();
  readingEl.classList.add("reading-team");
  const msgs = chat.messages ?? [];
  const runs = msgs.filter((m) => m.kind === "orchestration");
  const latest = runs.at(-1);
  // The draft board: agents pulled for the next task, or an empty Team chat.
  // (Not right after Send: the run's own board takes its place.)
  const showDraft = Boolean(pulledFor(chat).length) || !msgs.length;
  const items = msgs.map((m) => {
    if (m.role === "user") return userBubbleFor(chat, m);
    if (m.kind !== "orchestration") return answerBlockFor(chat, m, false);
    if (m === latest && !showDraft) return drawRun(chat, m, true, isLiveTeamMessage(m.id)).el;
    // Older runs fold to one line; open one to see all of it.
    return h("details", { class: "team-older" }, h("summary", {}, icon("chevron", "orch-chevron"), h("span", {}, runSummary(m)), h("span", { class: "btn-text" }, "Open")), drawRun(chat, m, false, false).el);
  });
  render(readingEl, items, showDraft ? draftBoard(chat) : null);
  renderPlanBar();
  renderDock();
  applyDock();
}

/** Leave team mode styling (a normal chat). */
export function leaveTeamLayout() {
  readingEl?.classList.remove("reading-team");
  renderPlanBar();
  renderDock();
  applyDock();
}

/** What a run costs, for the Manager node: the estimate while it's planned or running, else what it cost. */
function runCostText(msg, question) {
  if (msg.status === "planned" || msg.status === "running" || msg.status === "planning") return `Estimated cost: ${remainingCost(msg, question)}`;
  return msg.stats ? `Cost: ${formatCost(msg.stats.costUsd)}` : "Cost: nothing yet";
}

/** The plan-gate Reviewer's verdict as a chip for the Manager node (only when that check ran). */
function verdictChip(review) {
  if (!review) return null;
  const chip = { checking: ["Reviewer: checking", "chip-blue"], agreed: ["Reviewer: agreed", "chip-green"], disagreed: ["Reviewer: suggested changes", "chip-amber"] }[review.status] ?? ["Reviewer: no answer", "chip-red"];
  return h("span", { class: `chip board-chip ${chip[1]}` }, chip[0]);
}

/**
 * One run's block in the chat: the board (or the List), Continue when it was
 * stopped, and the Manager's final answer below.
 * Also used by the runner (orchestrationRun.js) to redraw a run while it's going.
 * @returns {{el: HTMLElement, outputs: HTMLElement[], answerEl: HTMLElement, onStepText?: Function}}
 */
function drawRun(chat, msg, _isLast, live) {
  const actions = teamActions(chat);
  const question = questionOf(chat, msg);
  const useBoard = currentLayout() === "board";
  const started = ["running", "done", "stopped", "failed"].includes(msg.status) && msg.steps.length;
  const stopped = !live && (msg.status === "stopped" || msg.status === "running");
  // Retry and Continue run everything that isn't finished: show what that costs first.
  const leftCost = !live && (stopped || msg.status === "failed") ? remainingCost(msg, question) : undefined;
  const onRetry = !live && msg.status === "failed" ? () => actions.run(msg) : undefined;
  let list = null;
  let outputs = [];
  let onStepText;
  if (useBoard) {
    const board = teamBoard(msg, {
      live,
      costText: runCostText(msg, question),
      verdictChip: verdictChip(msg.review),
      goal: msg.goal,
      selectedStepId: draft.selectedStepId,
      onSelect: selectStep,
      onDropModel: assignModel,
      onRetry,
      retryCost: leftCost,
      onManager: (anchor) => openManagerPanel(anchor, msg),
      measure: boardWidth,
      // Narrower than 520 px: redraw as the List (not mid-run: then the board stays in 1 column).
      onTooNarrow: () => {
        if (teamIsLive()) return false;
        renderChat();
        return true;
      },
    });
    ({ el: list, outputs, onStepText } = board);
  } else {
    // List view: the v0.99.5 Task card (without its buttons: the Plan bar has them) and lanes.
    list = h("div", { class: "team-list-view" }, taskCard({ ...msg, status: !live && msg.status === "planning" ? "cancelled" : msg.status }, { actions, question, busy: true, showPlanList: true }));
    if (started) {
      const laneParts = lanes(msg, { live, onRetry, retryCost: leftCost });
      list.append(laneParts.list);
      outputs = laneParts.outputs;
    }
  }
  const carryOn = stopped
    ? h(
        "div",
        { class: "row-actions orch-continue" },
        msg.status === "running" ? h("span", { class: "faint" }, "This run was cut off before it finished.") : null,
        h("button", { type: "button", class: "btn", "data-focus-key": `continue-${msg.id}`, onclick: () => actions.run(msg) }, `Continue the run (${leftCost})`),
      )
    : null;
  const cancelled = (!live && msg.status === "planning") || msg.status === "cancelled" ? h("p", { class: "faint team-note" }, "Plan cancelled. No agent was run.") : null;
  const ended = ["done", "stopped", "failed"].includes(msg.status) && msg.steps.length && (msg.content || msg.stats);
  const final = finalCard(msg, { live, footer: !live && ended ? answerFoot(chat, msg) : null, onRetry: !live && msg.finalStatus === "failed" ? () => actions.run(msg) : undefined, retryCost: leftCost });
  const el = h("article", { class: "team-run", "data-msg-id": msg.id, "aria-label": `Team run: ${shorten(msg.goal, 60)}` }, list, cancelled, carryOn, final.el);
  return { el, outputs, answerEl: final.answerEl, onStepText };
}

/** The board before Send: the Manager node and a Ready node per pulled agent (the Reviewer last). */
function draftBoard(chat) {
  const pulled = pulledFor(chat).map((id) => state.personas.find((p) => p.id === id)).filter(Boolean);
  const reviewerId = state.settings.teamReviewerId;
  // The Reviewer goes last, like in a plan (it checks everyone's work, then hands back to the Manager).
  const ordered = [...pulled.filter((a) => a.id !== reviewerId), ...pulled.filter((a) => a.id === reviewerId)];
  const goal = document.getElementById("composer-input")?.value ?? "";
  const estimate = planningEstimate(goal, pulledFor(chat), { withReview: true });
  const msg = {
    id: "draft",
    status: "draft",
    goal: "",
    managerModelId: managerModelFor(),
    steps: ordered.map((a) => ({
      id: `draft-${a.id}`,
      agentId: a.id,
      agentName: a.name,
      modelId: agentModelId(a, usableModels()) ?? managerModelFor(),
      task: "",
      ...(a.description ? { focus: shorten(a.description, FOCUS_MAX) } : {}),
      ...(a.id === reviewerId ? { loopReviewer: true } : {}),
      status: "ready",
    })),
  };
  const board = teamBoard(msg, {
    live: false,
    costText: estimate ? `Estimated cost: ${shortCost(estimate)}` : "No AI model is ready yet",
    onManager: (anchor) => openManagerPanel(anchor, null),
    onRemove: (stepId) => unpull(stepId.replace(/^draft-/, "")),
    measure: boardWidth,
    onTooNarrow: () => false, // the draft board stays a board (1 column when narrow)
    managerExtra: pickerSwitch("board"),
  });
  return h(
    "section",
    { class: "team-draft-board", "aria-label": "Your team, before you send" },
    board.el,
    h(
      "p",
      { class: "faint team-hint" },
      !mePicks()
        ? "Type the task below and press Send: the Manager picks the agents and models, and nothing runs until you approve the plan."
        : pulled.length
          ? "Type the task below and press Send: the Manager plans first, and nothing runs until you approve the plan."
          : "Pull agents in from the right (+ Pull), or just type a task below: the Manager picks from the Active team.",
    ),
  );
}

function unpull(agentId) {
  const chat = teamChat();
  if (!chat) return;
  chat.pulledAgentIds = (chat.pulledAgentIds ?? []).filter((id) => id !== agentId);
  saveChats();
  renderChat();
  announce(`${agentName(agentId)} removed from the Team`);
}

// ---------------- The Manager panel (click the Manager node) ----------------

/**
 * The Manager's settings, tucked away in a popover: model, the plan-gate
 * Reviewer, "Show the plan first", the cost breakdown, Show as list, Clear team.
 * @param {HTMLElement} anchor  the Manager node (focus returns there)
 * @param {object|null} msg  the run, or null for the draft board
 */
function openManagerPanel(anchor, msg) {
  const body = h("div", { class: "manager-panel-body" }, managerPanelParts(msg));
  // Every change saves a setting, which redraws the chat (and the Manager node under the panel).
  // So the panel redraws its own body too, keeping focus on the same control.
  refreshManagerPanel = () => {
    if (!body.isConnected) return;
    const focusables = [...body.querySelectorAll("button, input, select")];
    const at = focusables.indexOf(document.activeElement);
    render(body, managerPanelParts(msg));
    if (at >= 0) [...body.querySelectorAll("button, input, select")][at]?.focus();
    // The node was redrawn: the new one says the panel is open.
    document.querySelector('[data-focus-key="manager-node"]')?.setAttribute("aria-expanded", "true");
  };
  openPopover({
    anchor,
    label: "Manager settings",
    className: "manager-panel",
    content: body,
    onClose: (returnFocus) => {
      refreshManagerPanel = null;
      const node = document.querySelector('[data-focus-key="manager-node"]');
      node?.setAttribute("aria-expanded", "false");
      // The anchor may have been redrawn away: focus the Manager node that's on screen now.
      if (returnFocus && !anchor.isConnected) node?.focus();
    },
  });
}

/** Redraws the open Manager panel (null when it's closed). */
let refreshManagerPanel = null;

/** What the Manager panel shows, built fresh from the current settings. */
function managerPanelParts(msg) {
  const chat = teamChat();
  const showPlan = h("input", { type: "checkbox", checked: state.settings.showTeamPlan !== false });
  showPlan.addEventListener("change", () => saveSettings({ showTeamPlan: showPlan.checked }));
  const asList = h("input", { type: "checkbox", checked: state.settings.teamLayout === "list" });
  asList.addEventListener("change", () => saveSettings({ teamLayout: asList.checked ? "list" : "board" }));
  const goal = document.getElementById("composer-input")?.value ?? "";
  const estimate =
    msg && msg.steps.length && msg.status !== "done"
      ? planEstimate(remainingWork(msg).steps, planGoalTokens(msg.goal), msg.managerModelId, [], { allSteps: msg.steps, loopsUsed: msg.loopsUsed ?? 0 })
      : planningEstimate(goal, pulledFor(chat), { withReview: true });
  const clear = h("button", { type: "button", class: "btn" }, "Clear team");
  clear.addEventListener("click", async () => {
    closePopover();
    if (!chat) return;
    chat.pulledAgentIds = [];
    // A chat with runs stays a Team chat (its boards are its history); an empty one goes back to normal.
    if (!chat.messages?.some((m) => m.kind === "orchestration")) chat.team = false;
    await saveChats();
    emit("activeChat");
    announce("Team cleared");
  });
  return [
    h("h2", {}, "Manager"),
    pickerSwitch("panel"),
    managerRow({ onChange: () => (renderChat(), refreshManagerPanel?.()) }),
    reviewerControls(),
    h("label", { class: "model-check" }, showPlan, h("span", {}, "Show the plan before running")),
    estimate ? costBar(estimate, { title: msg ? "Cost of what's left" : "Cost of Send" }) : null,
    h("label", { class: "model-check" }, asList, h("span", {}, "Show as list (lanes instead of the board)")),
    h("div", { class: "row-actions" }, clear),
  ];
}

/** The plan-gate Reviewer switch and picker (the same settings as in Settings > Agents). */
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
      : `Checks the plan (one more call)${reviewerUsesManagerModel() ? ", using the Manager's model" : ""}`;
  return h(
    "div",
    { class: "team-manager team-reviewer" },
    h("span", { class: "team-label" }, "Reviewer"),
    toggle({ label: "The Reviewer checks the Manager's plan before it runs", checked: Boolean(state.settings.teamReviewCheck), onChange: (on) => saveSettings({ teamReviewCheck: on }) }),
    h("span", { class: "faint" }, note),
    state.settings.teamReviewCheck ? pick : null,
  );
}

// ---------------- The Plan bar (above the message box, only while a plan waits) ----------------

function renderPlanBar() {
  if (!planBarEl) return;
  const chat = state.mode === "chat" ? teamChat() : null;
  const msg = chat?.messages?.findLast((m) => m.kind === "orchestration");
  const live = msg && isLiveTeamMessage(msg.id);
  let content = null;
  if (msg && msg.status === "planned") content = planBarPlanned(chat, msg, live);
  else if (msg && msg.status === "planning" && live) content = h("div", { class: "plan-bar-line" }, h("span", { class: "orch-spinner", "aria-hidden": "true" }), h("span", {}, `Manager (${modelLabel(msg.managerModelId)}) is planning...`));
  else if (msg && msg.status === "failed" && !msg.steps.length && !live) content = planBarFailed(chat, msg);
  planBarEl.hidden = !content;
  render(planBarEl, content);
}

/** "Plan ready · 4 agents · up to $0.004 · View plan · Edit · Run · Cancel" */
function planBarPlanned(chat, msg, live) {
  const actions = teamActions(chat);
  const review = msg.review;
  const checking = live && review?.status === "checking";
  const question = questionOf(chat, msg);
  const cost = remainingCost(msg, question);
  const viewBtn = h("button", { type: "button", class: "btn-text", "aria-expanded": String(planDetailsOpen), "data-focus-key": "plan-view" }, planDetailsOpen ? "Hide plan" : "View plan");
  viewBtn.addEventListener("click", () => {
    planDetailsOpen = !planDetailsOpen;
    renderPlanBar();
    planBarEl.querySelector('[data-focus-key="plan-view"]')?.focus();
  });
  const editBtn = h("button", { type: "button", class: "btn", disabled: checking }, "Edit");
  editBtn.addEventListener("click", () => openPlanEditor(chat, msg));
  // The Reviewer's sign-off decides how the plan runs.
  const waitingChoice = review?.status === "disagreed" && !review.choice;
  const runLabel = review?.status === "agreed" && !review.choice ? "Approve & run" : "Run";
  const runBtn = waitingChoice || checking ? null : h("button", { type: "button", class: "btn btn-primary", "data-focus-key": "plan-run", onclick: () => actions.run(msg) }, runLabel);
  const cancelBtn = h("button", { type: "button", class: "btn", disabled: checking, onclick: () => actions.cancel(msg) }, "Cancel");
  const n = msg.steps.length;
  const details =
    planDetailsOpen || waitingChoice || review?.status === "unreadable" || review?.status === "failed"
      ? h(
          "div",
          { class: "plan-bar-details" },
          msg.notes?.length ? h("ul", { class: "faint orch-notes" }, msg.notes.map((x) => h("li", {}, x))) : null,
          planDetailsOpen ? planList(msg.steps, { selectedStepId: draft.selectedStepId, onSelect: checking ? null : selectStep, onDropModel: checking ? null : assignModel }) : null,
          review ? reviewCard(msg, actions, live, { checkCost: reviewCost(msg), usesManagerModel: reviewerUsesManagerModel() }) : null,
          planDetailsOpen ? costBar(planEstimate(msg.steps, planGoalTokens(msg.goal, question?.files), msg.managerModelId, [], { loopsUsed: msg.loopsUsed ?? 0 })) : null,
          planDetailsOpen
            ? h(
                "div",
                { class: "row-actions" },
                h(
                  "button",
                  {
                    type: "button",
                    class: "btn-text",
                    "data-focus-key": `replan-${msg.id}`,
                    disabled: checking,
                    onclick: () => {
                      msg.pulledAgentIds = [...new Set(msg.steps.map((s) => s.agentId))];
                      actions.replan(msg);
                    },
                  },
                  `Re-plan with these agents (${planningCost(msg.goal, msg.steps.map((s) => s.agentId))})`,
                ),
              )
            : null,
        )
      : null;
  return h(
    "section",
    { class: "plan-bar", "aria-label": "Plan" },
    h(
      "div",
      { class: "plan-bar-line" },
      checking ? h("span", { class: "orch-spinner", "aria-hidden": "true" }) : icon("check", "orch-ok"),
      h("span", { class: "plan-bar-text" }, h("b", {}, checking ? "Reviewer is checking the plan" : "Plan ready"), ` · ${n} ${n === 1 ? "agent" : "agents"} · ${cost}`),
      h("span", { class: "plan-bar-actions" }, viewBtn, editBtn, runBtn, cancelBtn),
    ),
    details,
  );
}

/** The plan couldn't be made: say why, with Try again (and its price) and Write the plan myself. */
function planBarFailed(chat, msg) {
  const actions = teamActions(chat);
  const write = h("button", { type: "button", class: "btn" }, "Write the plan myself");
  write.addEventListener("click", async () => {
    await actions.writeOwn(msg);
    openPlanEditor(chat, msg);
  });
  return h(
    "section",
    { class: "plan-bar", "aria-label": "Plan" },
    h(
      "div",
      { class: "plan-bar-line" },
      icon("alert", "orch-bad"),
      h("span", { class: "plan-bar-text" }, msg.planError ?? "The Manager's plan couldn't be read."),
      h(
        "span",
        { class: "plan-bar-actions" },
        h("button", { type: "button", class: "btn btn-primary", "data-focus-key": `try-again-${msg.id}`, onclick: () => actions.replan(msg) }, `Try again (${planningCost(msg.goal, msg.pulledAgentIds ?? [])})`),
        write,
      ),
    ),
  );
}

/** "Edit": the editable plan card (agents, models, tasks, order) in a dialog. */
function openPlanEditor(chat, msg) {
  const actions = teamActions(chat);
  let close = () => {};
  const done = h("button", { type: "button", class: "btn" }, "Done");
  const card = planCard(msg.steps, {
    goalTokens: planGoalTokens(msg.goal, questionOf(chat, msg)?.files),
    managerModelId: msg.managerModelId,
    notes: msg.notes ?? [],
    runLabel: "Run",
    onRun: () => {
      close();
      actions.run(msg);
    },
  });
  done.addEventListener("click", () => {
    if (msg.steps.some((s) => !s.task?.trim())) return announce("Each step needs a task first.");
    close();
  });
  close = infoDialog({ title: "Edit the plan", content: card, actions: [done] });
  // Save whatever was changed when the dialog closes.
  const dialog = document.querySelector("dialog[open]");
  dialog?.addEventListener("close", async () => {
    await saveChats();
    renderChat();
  });
  card.querySelector(".orch-task:placeholder-shown, .orch-task")?.focus();
}

// ---------------- Costs ----------------

/** What "Re-plan" or "Try again" costs: one Manager call, plus the Reviewer's check when that switch is on. */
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

/** What running the rest costs: every step that isn't finished (with the possible loop calls), then the final answer. */
function remainingCost(msg, question) {
  const { steps, final } = remainingWork(msg);
  const goalTokens = planGoalTokens(msg.goal, question?.files);
  if (steps.length) return shortCost(planEstimate(steps, goalTokens, msg.managerModelId, [], { allSteps: msg.steps, loopsUsed: msg.loopsUsed ?? 0 }));
  if (!final) return "nothing left";
  return shortCost(callsEstimate([{ label: "Manager final", modelId: msg.managerModelId, inputTokens: goalTokens + msg.steps.length * STEP_TOKENS, outputTokens: STEP_TOKENS }]));
}

/** The calls Send makes: the Manager's plan, plus the Reviewer's check when `withReview` is set and that switch is on. */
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
    turns.push(reviewTurn(planGoalTokens(goal), reviewerModelFor(managerModelId), estimateTokens(reviewer.instructions ?? "")));
  }
  return callsEstimate(turns);
}

// ---------------- The dock ("Models & agents") ----------------

/** Open in a Team chat (unless folded away); a slim handle in normal chats (opened with `peek`). */
function dockOpen() {
  if (narrow()) return drawerOpen;
  if (!teamChat()) return peek;
  return mePicks() && state.settings.teamDockOpen !== false; // the Manager picks: the panel stays folded away
}

function applyDock() {
  if (!layoutEl) return;
  const show = state.mode === "chat";
  layoutEl.classList.toggle("dock-closed", show && !dockOpen()); // folded: just the slim handle
  layoutEl.classList.toggle("dock-gone", show && !teamChat() && !dockOpen() && !narrow()); // a normal chat: no side strip at all
  layoutEl.classList.toggle("drawer-open", show && narrow() && drawerOpen); // narrow and open: a drawer
}

function toggleDock() {
  // Opening the panel in a Team chat while the Manager picks means "I'll pick": switch to Me.
  // (Only when it's closed: Close or Escape on an open drawer must still just close it.)
  if (teamChat() && !mePicks() && !dockOpen()) return pickTeamPicker("me", "dock");
  if (narrow()) {
    drawerOpen = !drawerOpen;
    renderDock();
    applyDock();
    if (drawerOpen) dockEl.querySelector("button")?.focus();
    return;
  }
  if (!teamChat()) {
    peek = !peek;
    renderDock();
    applyDock();
    dockEl.querySelector("button")?.focus();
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
  if (!dockEl) return;
  if (state.mode !== "chat") return render(dockEl);
  if (!dockOpen() && !teamChat() && !narrow()) return render(dockEl); // a normal chat: no side strip (Team switch brings it back)
  if (!dockOpen()) {
    // Folded: a slim handle that opens "Models & agents".
    render(dockEl, h("button", { type: "button", class: "dock-handle", "aria-label": teamChat() && !mePicks() ? "Show Models & agents and pick the team yourself" : "Show Models & agents", title: teamChat() && !mePicks() ? "Models & agents (you pick the team)" : "Models & agents", "aria-controls": "team-dock", "aria-expanded": "false", "data-focus-key": "dock-handle", onclick: toggleDock }, icon("people"), h("span", { "aria-hidden": "true" }, "«")));
    return;
  }
  render(
    dockEl,
    dockContents({
      selectedLabel: selectedLabel(),
      onAssignModel: (modelId) => {
        const found = stepOf(draft.selectedStepId);
        if (found && isLiveTeamMessage(found.msg.id)) return showMessage(REVIEWER_BUSY);
        if (!findStep(draft.selectedStepId)) return showMessage("Select a plan step first (View plan, or a card's Select for model), then click a model.");
        assignModel(draft.selectedStepId, modelId);
      },
      onPullAgent: pullAgent,
      onClose: () => {
        toggleDock();
        refocus("dock-handle");
      },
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

function selectStep(stepId) {
  draft.selectedStepId = draft.selectedStepId === stepId ? null : stepId;
  renderChat();
  const label = selectedLabel();
  announce(label ? `${label} selected. Now pick a model in Models & agents.` : "No step selected");
  document.querySelector(`[data-step-id="${CSS.escape(stepId)}"] .team-step-pick`)?.focus();
}

/** Give a plan step another model. Only edits the plan; the costs update. */
async function assignModel(stepId, modelId) {
  const found = findStep(stepId);
  if (!found && isLiveTeamMessage(stepOf(stepId)?.msg.id)) return showMessage(REVIEWER_BUSY);
  if (!found) return showMessage("That step has already run. Models can only be changed in a plan that hasn't run yet.");
  if (!usableModels().some((m) => m.id === modelId)) return showMessage(`${modelLabel(modelId)} can't answer right now. Pick another model.`);
  found.step.modelId = modelId;
  await saveChats();
  renderChat();
  announce(`Step ${found.index + 1} now uses ${modelLabel(modelId)}`);
}

/**
 * Turn the open chat into a Team chat: a new one when the open chat is a
 * normal chat with messages (it stays as it was), else this one.
 * @returns {object} the Team chat
 */
export async function enterTeam() {
  let chat = activeChat();
  if (chat?.team) return chat;
  if (!chat || chat.messages?.length) {
    chat = createChat({ modelId: managerModelFor() });
    chat.title = "Team task";
    for (const c of state.chats) delete c.messages; // keep only the open chat's messages in memory
    state.chats.push(chat);
    state.activeChatId = chat.id;
  }
  chat.team = true;
  chat.pulledAgentIds ??= [];
  peek = false;
  await saveChats();
  setMode("chat");
  emit("activeChat");
  return chat;
}

/**
 * "Solo" in the message box: back to a normal chat. A Team chat that already has
 * runs stays as it is (its boards are its history), so a new, empty normal chat
 * opens instead; an empty Team chat simply turns back into a normal one.
 * The text in the message box stays either way.
 * @returns {Promise<{ok: boolean, message: string}>} what to tell the user (shown and read aloud by the caller)
 */
export async function leaveTeam() {
  const chat = activeChat();
  if (!chat?.team) return { ok: true, message: "" };
  if (state.streaming) return { ok: false, message: "Wait for the answer to finish, or press Stop, then switch to Solo." };
  if (waitingPlan()) return { ok: false, message: "Run or cancel the team's plan first, then switch to Solo." };
  let message;
  if (chat.messages?.some((m) => m.kind === "orchestration")) {
    state.activeChatId = null; // a new normal chat starts when you send
    message = "Solo mode: one AI answers. Your team chat is saved in History.";
  } else {
    const hadAgents = pulledFor(chat).length > 0;
    chat.team = false;
    chat.pulledAgentIds = [];
    await saveChats();
    message = `Solo mode: one AI answers.${hadAgents ? " The agents you pulled in were removed." : ""}`;
  }
  peek = false;
  setMode("chat");
  emit("activeChat");
  return { ok: true, message };
}

/**
 * "+ Pull" (or drag an agent onto the chat).
 * Before planning: it shows as a Ready node, and the Manager must use it.
 * While a plan waits: it's added as a last step with an empty task (the plan editor opens).
 */
async function pullAgent(agentId) {
  const agent = state.personas.find((p) => p.id === agentId && !p.manager);
  if (!agent) return;
  if (state.streaming) return showMessage("Wait for the answer to finish, or press Stop.");
  const chat = await enterTeam();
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
    await saveChats();
    renderChat();
    announce(`${agent.name} added as step ${plan.steps.length}. Type its task.`);
    openPlanEditor(chat, plan);
    return;
  }
  if (!chat.pulledAgentIds.includes(agent.id)) chat.pulledAgentIds.push(agent.id);
  if (!mePicks()) await saveSettings({ teamPicker: "me", teamDockOpen: true }); // pulling an agent in means you're picking
  await saveChats();
  renderChat();
  announce(`${agent.name} pulled into the Team. The Manager will use it.`);
}

// ---------------- Send ----------------

/**
 * Send in a Team chat: add the task, then ask the Manager for a plan (and the
 * Reviewer to check it, when that switch is on). Those calls are all Send
 * does; their cost is on the Manager node first. While a plan waits, Send is refused.
 */
export async function sendTeam(text, images = [], files = []) {
  if (state.streaming) return;
  if (waitingPlan()) return showMessage(PLAN_WAITING);
  if (!managerModelFor()) {
    showBanner({ message: "No AI model is ready yet. Start Ollama or add a cloud key.", actionLabel: "Set up models", action: "openSetup" });
    return;
  }
  // A paid Manager whose price Roundtable doesn't know: say so and ask once, before the
  // planning call (and the Reviewer's check) spend anything (owner rule: cost first).
  const planner = findModel(managerModelFor());
  if (planner && planner.kind === "cloud" && !planner.subscription && !priceFor(planner.id, state.settings.priceOverrides)) {
    const checks = state.settings.teamReviewCheck ? " The Reviewer's plan check is a second call on it." : "";
    const ok = await confirmDialog({
      title: `Plan with ${planner.label}?`,
      message: `${planner.label} is a paid model and Roundtable doesn't know its price, so the planning cost can't be shown.${checks} To avoid this, give the Manager a model in Agents, or add a price in Settings > Pricing.`,
      confirmLabel: "Plan anyway",
    });
    if (!ok) return;
  }
  const chat = await enterTeam();
  if (!teamAgents(state.personas).length && !pulledFor(chat).length) {
    showMessage("No agents are on the team yet. Pull one in from Models & agents, or turn one on in Settings > Agents.");
    return;
  }
  if (!chat.messages.length || chat.title === "Team task") chat.title = titleFromPrompt(text || files[0]?.name || "Team task");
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
  const pulled = pulledFor(chat); // the Manager picks: pulled agents are ignored
  chat.pulledAgentIds = []; // a fresh start after every Send, so old picks never pop back up after a run
  draft.selectedStepId = null;
  planDetailsOpen = false;
  await saveChats();
  renderChat();
  await startTeam(chat, chat.messages.length - 1, { pulledAgentIds: pulled });
}
