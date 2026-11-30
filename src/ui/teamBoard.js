// teamBoard.js – the board in a Team chat (the default; List shows lanes).
//
//    ┌──────── Manager node (top) ◀──╮
//    │   ╭──────╯                    │ the RETURN line, in the left margin
//    │  card 1  ──▶  card 2          │
//    │                 │             │
//    ╰─ Reviewer ◀──  card 3         │ (a clockwise ring; the Reviewer is last)
//
// Each card shows its agent (icon, name, model), a status chip, a one-line
// activity, and a ▾ button for the full output. The arrows are an SVG drawn
// over the cards after layout; they're decoration (aria-hidden), and every
// card also says its links in words ("Gets work from ... · Hands off to ...").
// Where cards go and which arrows exist comes from loopLayout() in
// lib/agentLook.js (tested without a browser).

import { h, icon } from "./dom.js";
import { state, on } from "../state.js";
import { modelLabel } from "../lib/providers/index.js";
import { agentTitle, statusLine, stepEvent } from "../lib/orchestrator.js";
import { loopLayout, linkWords, boardColumns, layoutForWidth, lookOf, cardTone, arrowStyle, roundedPath } from "../lib/agentLook.js";
import { renderMarkdown } from "./markdown.js";
import { thinkingPanel } from "./thinking.js";
import { shownStatus, agentName } from "./orchestrationView.js";
import { agentPortraitEl, setAccent, openIdentityById } from "./agentIdentity.js";
import { dropTarget, handoffText, HANDOFF_PREVIEW } from "./teamCards.js";
import { sawPanel } from "./brainSaw.js";

const SVG_NS = "http://www.w3.org/2000/svg";

// Every board that's being watched for size changes: board element -> its ResizeObserver.
const watched = new Map();

/** Stop watching one board (it was removed from the page). */
function stopWatching(board) {
  watched.get(board)?.disconnect();
  watched.delete(board);
}

/** Stop watching every board that's no longer on the page (a redraw replaced it). */
export function sweepBoards() {
  for (const board of [...watched.keys()]) if (!board.isConnected) stopWatching(board);
}
// Switching chat or page can remove a board without drawing a new one. queueMicrotask runs the
// sweep right after the listeners that redraw the page, so removed boards are already detached.
on("activeChat", () => queueMicrotask(sweepBoards));
on("mode", () => queueMicrotask(sweepBoards));
const openDrawers = new Set(); // cards whose ▾ drawer is open, kept across redraws

/** A step stopped by the run's spending limit shows as paused, not failed (its Retry button says Continue). */
const pillStatus = (step) => (step.limitPaused && step.status === "failed" ? "paused" : step.status);

/** The pill's color class for each kind from cardTone(). */
const PILL_CLASS = { blue: "chip-blue", amber: "chip-amber", green: "chip-green", agreed: "chip-agreed", red: "chip-red", grey: "chip-muted" };

/** The status pill's words and color class for a step (from cardTone in lib/agentLook.js). */
export function chipFor(step) {
  const { pill } = cardTone(pillStatus(step), step.verdict);
  return { text: pill.text, cls: PILL_CLASS[pill.kind] };
}

/** The one-line activity: the last ~80 characters written while running, else the step's focus or task. */
export function activityText(step, liveText = "") {
  // One plain line: markdown marks (** _ ` #) and line breaks are dropped.
  const clean = (t) => String(t ?? "").replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim();
  if (step.status === "running" || step.status === "revising") {
    const text = clean(liveText);
    return text ? (text.length > 80 ? `...${text.slice(-80)}` : text) : step.status === "revising" ? "Revising after review..." : "Starting...";
  }
  return clean(step.focus || step.task) || "";
}

/**
 * The Board for one run.
 * @param {object} msg  the Team message
 * @param {object} opts
 * @param {boolean} opts.live  this run is going right now
 * @param {string} opts.costText  the Manager node's cost pill ("Estimated cost ~$0.003")
 * @param {HTMLElement|null} [opts.verdictChip]  the plan-gate Reviewer's chip, if that switch is on
 * @param {string|null} [opts.selectedStepId]
 * @param {(stepId: string) => void} [opts.onSelect]  click a card (plan not run yet) to give it another model
 * @param {(stepId: string, modelId: string) => void} [opts.onDropModel]
 * @param {() => void} [opts.onRetry]
 * @param {string} [opts.retryCost]
 * @param {() => number} [opts.measure]  the width to lay out by (the board in Chat's canvas content width), so the
 *        tab and the board always measure the same thing; defaults to the board's own width
 * @param {() => boolean} [opts.onTooNarrow]  narrower than 520 px: show the List instead. Returns false if it
 *        can't (a run is going); then the board stays, in 1 column
 * @returns {{el: HTMLElement, outputs: HTMLElement[], onStepText: (i: number, text: string) => void}}
 */
export function teamBoard(msg, { live, costText, verdictChip = null, selectedStepId = null, onSelect, onDropModel, onRetry, retryCost, onTooNarrow, measure, onManager, onRemove, goal = "", managerExtra = null }) {
  sweepBoards(); // stop watching boards that were redrawn away
  const runStatus = !live && msg.status === "running" ? "stopped" : msg.status;
  const steps = msg.steps.map((s) => (live ? s : { ...s, status: shownStatus(s.status, runStatus) }));
  const planned = msg.status === "planned";
  const nameOf = (id) => (id === "manager" ? "Manager" : agentTitle(stepName(steps.find((s) => s.id === id))));

  // The Manager node: a button that opens the Manager panel (model, Reviewer check, costs, Clear team).
  const managerLook = lookOf(state.personas.find((p) => p.manager));
  const manager = h(
    onManager ? "button" : "div",
    {
      ...(onManager ? { type: "button", "aria-haspopup": "dialog", "aria-expanded": "false", title: "Manager settings", "data-focus-key": "manager-node" } : {}),
      class: "board-manager agent-accent",
      "data-node": "manager",
      "data-working": String(msg.finalStatus === "running" || msg.status === "planning"),
    },
    h(
      "span",
      { class: "board-manager-text" },
      h("span", { class: "board-manager-name" }, h("b", {}, "Manager: "), modelLabel(msg.managerModelId)),
      h("span", { class: "board-manager-cost" }, costText),
      goal ? h("span", { class: "board-manager-goal" }, `Task: ${goal}`) : null,
      verdictChip,
    ),
    agentPortraitEl(managerLook.icon, managerLook.color, 28, "board-manager-portrait"), // the King, 28 px
  );
  if (onManager) manager.addEventListener("click", () => onManager(manager));
  setAccent(manager, managerLook.color);

  // The cards.
  const outputs = [];
  const activities = [];
  const grid = h("ol", { class: "board-grid", "aria-label": "Agents, in run order" });
  const cards = steps.map((step, i) => {
    const card = boardCard(step, i, { planned, selected: selectedStepId === step.id, onSelect, onRetry, retryCost, outputs, activities, isLast: i === steps.length - 1, onRemove });
    dropTarget(card, "text/x-roundtable-model", (modelId) => onDropModel?.(step.id, modelId));
    return card;
  });
  grid.append(...cards);

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "board-arrows");
  svg.setAttribute("aria-hidden", "true"); // the cards say their links in words
  // managerExtra (the "Who picks the team?" switch) sits right under the Manager node. It can't go
  // inside it, because the node is a button. The arrow down then starts under the switch.
  const top = managerExtra ? h("div", { class: "board-manager-wrap" }, manager, managerExtra) : manager;
  const board = h("section", { class: "team-board", "aria-label": "Team board" }, top, grid);
  board.prepend(svg);

  /** Put each card in its grid cell, write its link words, and draw the arrows. */
  let columns = 0;
  function layout() {
    const width = measure ? measure() : board.clientWidth;
    if (!width) return; // not on screen yet (the view is hidden)
    // Too narrow for a board: the tab shows the List, unless a run is going (then keep 1 column).
    if (layoutForWidth(width) === "list" && onTooNarrow?.()) return;
    const next = boardColumns(width);
    if (next !== columns) {
      columns = next;
      board.dataset.columns = String(columns);
      const reviewerStepId = steps.find((s) => s.loopReviewer)?.id ?? null;
      const { cells, edges } = loopLayout(steps, reviewerStepId, columns, { fixedStepId: msg.loop?.fixedStepId ?? null });
      cells.forEach((cell, i) => {
        cards[i].style.gridRow = String(cell.row + 1);
        cards[i].style.gridColumn = String(cell.col + 1);
      });
      cards.forEach((card, i) => card.querySelectorAll(".board-links").forEach((p) => (p.textContent = linkWords(steps[i].id, edges, nameOf))));
      board._edges = edges;
      board._cells = new Map(cells.map((c) => [c.id, c])); // step id -> {row, col}, for routing arrows
    }
    // The return line turns blue while the Manager writes the final answer.
    const managerStatus = live && msg.finalStatus === "running" ? "running" : "";
    drawArrows(board, svg, board._edges ?? [], steps, board._cells ?? new Map(), managerStatus);
  }

  // NEW CONCEPT – ResizeObserver calls us whenever the board's size changes
  // (window resized, dock opened, a drawer opened), so the arrows follow the cards.
  // requestAnimationFrame waits for the browser's next paint, when sizes are final.
  let frame = 0;
  const observer = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!board.isConnected) return stopWatching(board); // the board was redrawn; stop watching this one
      layout();
    });
  });
  observer.observe(board);
  for (const card of cards) observer.observe(card); // a card opening changes the arrows too
  watched.set(board, observer);

  /** Streaming: update only this card's activity line (the drawer text streams into outputs[i]). */
  function onStepText(i, text) {
    const line = activities[i];
    if (line) line.textContent = activityText(steps[i], text);
  }

  return { el: board, outputs, onStepText };
}

/** A step's agent name (its current name, or the one saved with the step). */
function stepName(step) {
  return state.personas.find((p) => p.id === step?.agentId)?.name ?? step?.agentName ?? "Unknown agent";
}

/**
 * A second pill, when one word isn't enough (the mockup allows two):
 * "Fixed" on an agent the Reviewer sent back, "Re-check" on the Reviewer's second look.
 */
function secondPill(step) {
  if (step.status === "done" && step.revisedAfterReview) return { text: "Fixed", cls: "chip-green" };
  if (step.loopReviewer && step.firstCheck && step.status === "running") return { text: "Re-check", cls: "chip-amber" };
  return null;
}

/**
 * One card on the board (v0.99.8 layout, like the mockup). It starts COLLAPSED:
 *   the status pill(s) on top, with ⌄ at the right
 *   the name, then "• model" on a second line, and the 48 px portrait on the right
 *   a divider, then the one-line activity (live text while running)
 * The whole head is one button (aria-expanded); it opens the card to show the
 * focus, task, reason, links, output and hand-off. A failed card opens by itself (its Retry is inside).
 */
function boardCard(step, i, { planned, selected, onSelect, onRetry, retryCost, outputs, activities, isLast, onRemove }) {
  const agent = state.personas.find((p) => p.id === step.agentId);
  const look = lookOf(agent ?? { id: step.agentId });
  const name = stepName(step); // plain, like the mockup ("Researcher")
  const tone = cardTone(pillStatus(step), step.verdict);
  const chip = chipFor(step);
  const second = secondPill(step);
  const drawerId = `board-drawer-${step.id}`;
  const open = openDrawers.has(step.id) || step.status === "failed";

  const activity = h("span", { class: "board-activity" }, activityText(step));
  activities[i] = activity;

  const head = h(
    "button",
    { type: "button", class: "board-card-head", "aria-expanded": String(open), "aria-controls": drawerId, "data-focus-key": `card-${step.id}` },
    h(
      "span",
      { class: "board-pills" },
      h("span", { class: `chip board-chip ${chip.cls}` }, chip.text),
      second ? h("span", { class: `chip board-chip ${second.cls}` }, second.text) : null,
      icon("chevron", "board-chev"),
    ),
    h(
      "span",
      { class: "board-who" },
      h(
        "span",
        { class: "board-title" },
        h("span", { class: "visually-hidden" }, `Step ${i + 1}: `),
        h("span", { class: "board-name" }, name),
        h("span", { class: "board-model" }, h("span", { "aria-hidden": "true" }, "• "), h("span", { class: "visually-hidden" }, ", model "), modelLabel(step.modelId)),
      ),
      agentPortraitEl(look.icon, look.color, 48, "board-portrait"),
    ),
    h("span", { class: "board-divider", "aria-hidden": "true" }),
    activity,
  );

  const outputEl = h("div", { class: "md orch-output" });
  // renderMarkdown escapes the model's text first, so this is safe.
  if (step.output) outputEl.innerHTML = renderMarkdown(step.output);
  outputs[i] = outputEl;
  const editIdentity = h("button", { type: "button", class: "btn-text board-edit" }, "Edit identity (sketch and color)");
  editIdentity.addEventListener("click", () =>
    // After Save (the board redraws), put focus back on this card's head.
    openIdentityById(step.agentId, { onSaved: () => requestAnimationFrame(() => document.querySelector(`[data-focus-key="card-${CSS.escape(step.id)}"]`)?.focus()) }),
  );
  const drawer = h(
    "div",
    { class: "board-drawer", id: drawerId, hidden: !open },
    step.focus ? h("p", { class: "board-detail" }, h("b", {}, "Focus: "), step.focus) : null,
    step.task ? h("p", { class: "board-detail" }, h("b", {}, "Task: "), step.task) : null,
    step.reason ? h("p", { class: "board-detail faint" }, h("b", {}, "Why: "), step.reason) : null,
    h("p", { class: "faint board-links", "aria-hidden": "true" }), // the visible copy; the hidden one below is always read
    step.revisedAfterReview ? h("p", { class: "faint board-revised" }, icon("check"), "Revised after review") : null,
    step.reviewNotes ? h("p", { class: "faint orch-task-line" }, `Review notes: ${step.reviewNotes}`) : null,
    step.verdictNote ? h("p", { class: "faint orch-task-line" }, step.verdictNote) : null,
    step.reviseError ? h("p", { class: "faint orch-task-line" }, `The re-run didn't work (${step.reviseError}). This is the first version.`) : null,
    step.recheckError ? h("p", { class: "faint orch-task-line" }, `The re-check didn't work (${step.recheckError}). This is the first check.`) : null,
    step.thinking ? thinkingPanel(step.thinking) : null,
    outputEl,
    sawPanel(step.saw, { who: `${name} (${modelLabel(step.modelId)})` }),
    step.firstCheck
      ? h("details", { class: "thinking" }, h("summary", {}, icon("chevron"), h("span", { class: "thinking-show" }, "Show the first check"), h("span", { class: "thinking-hide" }, "Hide the first check")), h("div", { class: "thinking-text" }, step.firstCheck.output ?? ""))
      : null,
    step.previousOutput && step.revisedAfterReview
      ? h("details", { class: "thinking" }, h("summary", {}, icon("chevron"), h("span", { class: "thinking-show" }, "Show the first version"), h("span", { class: "thinking-hide" }, "Hide the first version")), h("div", { class: "thinking-text" }, step.previousOutput))
      : null,
    handoffBox(step, isLast),
    step.status === "failed" && onRetry ? h("div", {}, h("button", { type: "button", class: "btn orch-retry", onclick: onRetry, "data-focus-key": `retry-step-${step.id}` }, step.limitPaused ? (retryCost ? `Continue (${retryCost})` : "Continue") : retryCost ? `Retry step (${retryCost})` : "Retry step")) : null,
    h("div", { class: "row-actions" }, editIdentity, onRemove ? h("button", { type: "button", class: "btn-text", onclick: () => onRemove(step.id) }, "Remove from team") : null),
  );

  const card = h(
    "li",
    { class: `board-card agent-accent${selected ? " selected" : ""}`, "data-tone": tone.tone, "data-status": step.status, "data-step-id": step.id, "data-open": String(open) },
    head,
    // The links in words, always there for screen readers (the arrows are decoration).
    h("p", { class: "visually-hidden board-links" }),
    h("p", { class: "visually-hidden" }, statusLine(stepEvent(step), modelLabel, () => stepName(step))),
    drawer,
    // A plan that hasn't run: a separate small button picks this card for a model from the dock,
    // so it doesn't clash with opening the card.
    planned
      ? h(
          "div",
          { class: "board-card-foot" },
          h(
            "button",
            { type: "button", class: "btn-text team-step-pick board-select", "aria-pressed": String(selected), onclick: () => onSelect?.(step.id) },
            selected ? "Selected: pick a model on the right" : "Select for model",
          ),
        )
      : null,
  );
  head.addEventListener("click", () => {
    const show = drawer.hidden;
    drawer.hidden = !show;
    head.setAttribute("aria-expanded", String(show));
    card.dataset.open = String(show);
    if (show) openDrawers.add(step.id);
    else openDrawers.delete(step.id);
  });
  setAccent(card, look.color);
  return card;
}

/** "Handed to next agent ↓" with the first 600 characters (the same text the next agent is given). */
function handoffBox(step, isLast) {
  const text = handoffText(step);
  if (!text) return null;
  const body = h("pre", { class: "team-handoff-text" }, text.length > HANDOFF_PREVIEW ? `${text.slice(0, HANDOFF_PREVIEW).trimEnd()}...` : text);
  const more =
    text.length > HANDOFF_PREVIEW
      ? h("button", { type: "button", class: "btn-text", onclick: (e) => ((body.textContent = text), e.currentTarget.remove()) }, "Show all")
      : null;
  return h("div", { class: "team-handoff" }, h("div", { class: "faint" }, isLast ? "Handed to the Manager ↓" : "Handed to next agent ↓"), body, more);
}

// ---------------- Arrows ----------------

/** A rectangle relative to the board. */
function boxOf(el, board) {
  const r = el.getBoundingClientRect();
  const b = board.getBoundingClientRect();
  return { left: r.left - b.left, top: r.top - b.top, right: r.right - b.left, bottom: r.bottom - b.top, cx: (r.left + r.right) / 2 - b.left, cy: (r.top + r.bottom) / 2 - b.top };
}

/**
 * The start and end points of an arrow between two boxes, at the CENTER of
 * the facing edges: right edge to left edge side by side, bottom center to
 * top center one below the other. `shift` moves it a little, so a review or
 * feedback arrow doesn't sit on top of the forward arrow.
 */
function anchors(a, b, shift = 0) {
  const sameRow = Math.abs(a.cy - b.cy) < (a.bottom - a.top) / 2;
  if (sameRow) {
    // Side by side: one level line through the middle of where the two cards overlap,
    // so it stays straight even when one card is taller (open, or a longer text).
    const y = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2 + shift;
    return b.cx > a.cx ? [a.right, y, b.left, y] : [a.left, y, b.right, y];
  }
  return b.cy > a.cy ? [a.cx + shift, a.bottom, b.cx + shift, b.top] : [a.cx + shift, a.top, b.cx + shift, b.bottom];
}

/**
 * A long arrow (its two cards aren't neighbours) goes around the OUTSIDE of
 * the board, in the margin, so it never runs through a card:
 *   - out of the card's outer side, along the margin, into the target's outer side;
 *   - or, when the way to that margin is blocked by another card in the same
 *     row, out of its own side, along its own margin, then across the gap just
 *     under the target's row, and up into the target.
 * It leaves and enters through a side (or the bottom), never the top, so it
 * can't land on a review arrow's arrowhead (those come in through the top or the facing side).
 */
function aroundTheOutside(a, b, ca, cb, cells, board) {
  const boxes = [...board.querySelectorAll(".board-card")].map((el) => boxOf(el, board));
  const left = Math.min(...boxes.map((r) => r.left)) - 18; // the left margin
  const right = Math.max(...boxes.map((r) => r.right)) + 18; // the right margin
  const maxCol = Math.max(...[...cells.values()].map((c) => c.col));
  const sideOf = (col) => (maxCol > 0 && col === 0 ? "left" : "right"); // 1 column: always the right margin
  const edgeX = (box, side) => (side === "left" ? box.left : box.right);
  const marginX = (side) => (side === "left" ? left : right);
  const y1 = a.cy + 10;
  const targetSide = sideOf(cb.col);
  // Is another card in the source's row between it and the target's margin?
  const blocked = ca.col !== cb.col && [...cells.values()].some((c) => c.row === ca.row && c.col !== ca.col);
  if (!blocked) {
    const side = ca.col === cb.col ? sideOf(cb.col) : targetSide;
    const y2 = b.cy + 10;
    const m = marginX(side);
    return { d: roundedPath([[edgeX(a, side), y1], [m, y1], [m, y2], [edgeX(b, side), y2]]) };
  }
  // Blocked: own margin, then across the gap under the target's row, then up into its bottom.
  const side = sideOf(ca.col);
  const up = b.cy < a.cy;
  const gapY = up ? b.bottom + 24 : b.top - 24;
  const x2 = b.cx + 18;
  const y2 = up ? b.bottom : b.top;
  const m = marginX(side);
  return { d: roundedPath([[edgeX(a, side), y1], [m, y1], [m, gapY], [x2, gapY], [x2, y2]]) };
}

/**
 * The RETURN line (loop B): from the last card back to the Manager, through the
 * LEFT margin, into the Manager's left side. A card in the left column leaves
 * from its left side; a card on the right leaves from its bottom, runs under
 * the cards, then turns up the margin.
 */
function returnPath(a, m, cell, board) {
  const boxes = [...board.querySelectorAll(".board-card")].map((el) => boxOf(el, board));
  const marginX = Math.max(6, Math.min(...boxes.map((r) => r.left)) - 22);
  const into = [[marginX, m.cy], [m.left, m.cy]];
  if (!cell || cell.col === 0) return roundedPath([[a.left, a.cy], [marginX, a.cy], ...into]);
  const under = Math.max(...boxes.map((r) => r.bottom)) + 22;
  return roundedPath([[a.cx, a.bottom], [a.cx, under], [marginX, under], ...into]);
}

/** An SVG element with attributes. */
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

let boardCount = 0; // gives each board's arrowhead markers their own ids

/**
 * An arrowhead marker for one color, made once per board (in <defs>).
 * NEW CONCEPT – an SVG <marker> is a small drawing that a line puts at its end
 * with marker-end="url(#id)". orient="auto" turns it to point along the line,
 * so every line gets exactly one head, whatever its direction.
 */
function markerFor(defs, prefix, colorKey) {
  const id = `${prefix}-${colorKey}`;
  if (!defs.querySelector(`#${id}`)) {
    const marker = svgEl("marker", { id, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 9, markerHeight: 9, markerUnits: "userSpaceOnUse", orient: "auto" });
    marker.append(svgEl("path", { d: "M 1 1 L 9 5 L 1 9", fill: "none", style: `stroke: var(--ac-${colorKey})`, "stroke-width": 1.5, "stroke-linecap": "round", "stroke-linejoin": "round" }));
    defs.append(marker);
  }
  return id;
}

/** Draw every arrow for the board's current layout. */
function drawArrows(board, svg, edges, steps, cells, managerStatus = "") {
  // Shrink the overlay first, so its old (wider) size can't make the board look wider than it is.
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("width", String(board.clientWidth));
  svg.setAttribute("height", String(board.scrollHeight));
  svg.replaceChildren();
  board.dataset.arrowPrefix ??= `b${++boardCount}`;
  const defs = svgEl("defs", {});
  svg.append(defs);
  const nodeOf = (id) => (id === "manager" ? board.querySelector('[data-node="manager"]') : board.querySelector(`[data-step-id="${CSS.escape(id)}"]`));
  const stepOf = (id) => steps.find((s) => s.id === id);
  for (const edge of edges) {
    const from = nodeOf(edge.from);
    const to = nodeOf(edge.to);
    if (!from || !to) continue;
    const a = boxOf(from, board);
    const b = boxOf(to, board);
    let d;
    if (edge.kind === "return") {
      d = returnPath(a, b, cells.get(edge.from), board);
    } else if (edge.from === "manager") {
      // A smooth curve from the Manager's bottom center down to the first card's top center.
      // The curve ends a little above the card, then a short straight drop carries the
      // arrowhead, so both sides of the head show (on a bend, one side lay on the line).
      const wrap = from.closest(".board-manager-wrap");
      const [x1, y1, x2, y2] = [a.cx, wrap ? boxOf(wrap, board).bottom : a.bottom, b.cx, b.top];
      const drop = Math.max(0, Math.min(14, (y2 - y1) / 3)); // never negative, even if the boxes touch
      const end = y2 - drop;
      const mid = (y1 + end) / 2;
      d = `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${end} L ${x2} ${y2}`;
    } else {
      const shift = edge.kind === "feedback" ? 18 : edge.kind === "review" ? -18 : 0;
      const ca = cells.get(edge.from);
      const cb = cells.get(edge.to);
      const neighbours = ca && cb && (ca.row === cb.row || (ca.col === cb.col && Math.abs(ca.row - cb.row) === 1));
      if (!ca || !cb || neighbours) {
        const [x1, y1, x2, y2] = anchors(a, b, shift); // side by side, or one right below the other
        d = `M ${x1} ${y1} L ${x2} ${y2}`;
      } else {
        ({ d } = aroundTheOutside(a, b, ca, cb, cells, board));
      }
    }
    // Blue into the agent that's working, grey everywhere else; dashes mark review and feedback links (arrowStyle).
    const toStatus = edge.to === "manager" ? managerStatus : stepOf(edge.to)?.status;
    const style = arrowStyle(edge.kind, toStatus);
    const line = svgEl("path", {
      d,
      class: "arrow-line",
      style: `stroke: var(--ac-${style.color})`,
      "marker-end": `url(#${markerFor(defs, board.dataset.arrowPrefix, style.color)})`, // the head matches its line
      ...(style.dashed ? { "stroke-dasharray": "5 5" } : {}),
    });
    const group = svgEl("g", { class: `board-arrow arrow-${edge.kind} arrow-${style.color}${edge.used ? " used" : ""}`, "data-to-status": toStatus ?? "" });
    group.append(line);
    svg.append(group);
  }
}
