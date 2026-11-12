// teamBoard.js – the Team tab's Board view (the default; List shows lanes).
//
//   Manager node (top)  ─╮
//     card 1  ──▶  card 2
//                    │
//     card 4  ◀──  card 3      (a snake: row 1 left→right, row 2 right→left)
//
// Each card shows its agent (icon, name, model), a status chip, a one-line
// activity, and a ▾ button for the full output. The arrows are an SVG drawn
// over the cards after layout; they're decoration (aria-hidden), and every
// card also says its links in words ("Gets work from ... · Hands off to ...").
// Where cards go and which arrows exist comes from boardLayout() in
// lib/agentLook.js (tested without a browser).

import { h, icon } from "./dom.js";
import { state } from "../state.js";
import { modelLabel } from "../lib/providers/index.js";
import { agentTitle, statusLine, stepEvent } from "../lib/orchestrator.js";
import { boardLayout, linkWords, boardColumns, layoutForWidth, lookOf } from "../lib/agentLook.js";
import { renderMarkdown } from "./markdown.js";
import { thinkingPanel } from "./thinking.js";
import { openPopover, closePopover } from "./focus.js";
import { shownStatus, agentName } from "./orchestrationView.js";
import { agentIconEl, setAccent, openIdentityById } from "./agentIdentity.js";
import { dropTarget, handoffText, HANDOFF_PREVIEW } from "./teamCards.js";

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
const openDrawers = new Set(); // cards whose ▾ drawer is open, kept across redraws

/** The status chip's words and color class for a step. */
export function chipFor(step) {
  if (step.status === "running") return { text: "Active", cls: "chip-blue" };
  if (step.status === "revising") return { text: "Revising", cls: "chip-amber" };
  if (step.status === "done") return step.verdict === "agree" ? { text: "Agreed", cls: "chip-green" } : step.verdict === "revise" ? { text: "Asked for changes", cls: "chip-amber" } : { text: "Done", cls: "chip-green" };
  if (step.status === "failed") return { text: "Failed", cls: "chip-red" };
  if (step.status === "stopped") return { text: "Stopped", cls: "chip-amber" };
  if (step.status === "skipped") return { text: "Skipped", cls: "chip-muted" };
  return { text: "Awaiting", cls: "chip-amber" }; // waiting (or planned, not run yet)
}

/** The one-line activity: the last ~80 characters written while running, else the step's focus or task. */
export function activityText(step, liveText = "") {
  const clean = (t) => String(t ?? "").replace(/\s+/g, " ").trim();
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
 * @param {() => number} [opts.measure]  the width to lay out by (the Team tab's canvas content width), so the
 *        tab and the board always measure the same thing; defaults to the board's own width
 * @param {() => boolean} [opts.onTooNarrow]  narrower than 520 px: show the List instead. Returns false if it
 *        can't (a run is going); then the board stays, in 1 column
 * @returns {{el: HTMLElement, outputs: HTMLElement[], onStepText: (i: number, text: string) => void}}
 */
export function teamBoard(msg, { live, costText, verdictChip = null, selectedStepId = null, onSelect, onDropModel, onRetry, retryCost, onTooNarrow, measure }) {
  sweepBoards(); // stop watching boards that were redrawn away
  const runStatus = !live && msg.status === "running" ? "stopped" : msg.status;
  const steps = msg.steps.map((s) => (live ? s : { ...s, status: shownStatus(s.status, runStatus) }));
  const planned = msg.status === "planned";
  const nameOf = (id) => (id === "manager" ? "Manager" : agentTitle(stepName(steps.find((s) => s.id === id))));

  // The Manager node.
  const manager = h(
    "div",
    { class: "board-manager agent-accent", "data-node": "manager" },
    agentIconEl(lookOf(state.personas.find((p) => p.manager)).icon, lookOf(state.personas.find((p) => p.manager)).color, "board-icon"),
    h("span", { class: "board-manager-name" }, h("b", {}, "Manager: "), modelLabel(msg.managerModelId)),
    h("span", { class: "chip board-cost" }, costText),
    verdictChip,
  );
  setAccent(manager, lookOf(state.personas.find((p) => p.manager)).color);

  // The cards.
  const outputs = [];
  const activities = [];
  const grid = h("ol", { class: "board-grid", "aria-label": "Agents, in run order" });
  const cards = steps.map((step, i) => {
    const card = boardCard(step, i, { planned, selected: selectedStepId === step.id, onSelect, onRetry, retryCost, outputs, activities, isLast: i === steps.length - 1 });
    dropTarget(card, "text/x-roundtable-model", (modelId) => onDropModel?.(step.id, modelId));
    return card;
  });
  grid.append(...cards);

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "board-arrows");
  svg.setAttribute("aria-hidden", "true"); // the cards say their links in words
  const board = h("section", { class: "team-board", "aria-label": "Team board" }, manager, grid);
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
      const { cells, edges } = boardLayout(steps, columns);
      cells.forEach((cell, i) => {
        cards[i].style.gridRow = String(cell.row + 1);
        cards[i].style.gridColumn = String(cell.col + 1);
      });
      cards.forEach((card, i) => (card.querySelector(".board-links").textContent = linkWords(steps[i].id, edges, nameOf)));
      board._edges = edges;
      board._cells = new Map(cells.map((c) => [c.id, c])); // step id -> {row, col}, for routing arrows
    }
    drawArrows(board, svg, board._edges ?? [], steps, board._cells ?? new Map());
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

/** One card on the board. */
function boardCard(step, i, { planned, selected, onSelect, onRetry, retryCost, outputs, activities, isLast }) {
  const agent = state.personas.find((p) => p.id === step.agentId);
  const look = lookOf(agent ?? { id: step.agentId });
  const name = agentTitle(stepName(step));
  const chip = chipFor(step);
  const drawerId = `board-drawer-${step.id}`;
  const open = openDrawers.has(step.id);

  // In a plan that hasn't run, the card's name is a button that selects it for
  // a model from the dock (like the Task card's step buttons). Once it runs, it's plain text.
  const nameParts = [h("span", { class: "visually-hidden" }, `Step ${i + 1}: `), h("span", { class: "board-name" }, name), h("span", { class: "faint board-model" }, ` · ${modelLabel(step.modelId)}`)];
  const pick = planned
    ? h(
        "button",
        {
          type: "button",
          class: "team-step-pick board-pick",
          "aria-pressed": String(selected),
          title: "Select, then pick a model in Models & agents",
          onclick: () => onSelect?.(step.id),
        },
        nameParts,
      )
    : h("span", { class: "board-pick" }, nameParts);

  const toggle = h("button", { type: "button", class: "icon-btn board-toggle", "aria-expanded": String(open), "aria-controls": drawerId, "aria-label": `Show ${name}'s output`, "data-focus-key": `drawer-${step.id}` }, icon("chevron"));
  const menu = h("button", { type: "button", class: "icon-btn board-menu", "aria-haspopup": "menu", "aria-label": `More for ${name}`, "data-focus-key": `menu-${step.id}` }, icon("more"));
  menu.addEventListener("click", () =>
    openPopover({
      anchor: menu,
      label: `More for ${name}`,
      content: h(
        "div",
        { role: "menu", style: "min-width:180px" },
        h(
          "button",
          {
            type: "button",
            class: "menu-item",
            role: "menuitem",
            onclick: () => {
              closePopover();
              // After Save (the board redraws), put focus back on this card's ⋯ button.
              openIdentityById(step.agentId, {
                onSaved: () => requestAnimationFrame(() => document.querySelector(`[data-focus-key="menu-${CSS.escape(step.id)}"]`)?.focus()),
              });
            },
          },
          "Edit identity (icon and color)...",
        ),
      ),
    }),
  );

  const activity = h("span", { class: "board-activity" }, activityText(step));
  activities[i] = activity;

  const outputEl = h("div", { class: "md orch-output" });
  // renderMarkdown escapes the model's text first, so this is safe.
  if (step.output) outputEl.innerHTML = renderMarkdown(step.output);
  outputs[i] = outputEl;
  const drawer = h(
    "div",
    { class: "board-drawer", id: drawerId, hidden: !open },
    h("p", { class: "faint orch-task-line" }, `Task: ${step.task}`),
    step.reviewNotes ? h("p", { class: "faint orch-task-line" }, `Review notes: ${step.reviewNotes}`) : null,
    step.verdictNote ? h("p", { class: "faint orch-task-line" }, step.verdictNote) : null,
    step.reviseError ? h("p", { class: "faint orch-task-line" }, `The re-run didn't work (${step.reviseError}). This is the first version.`) : null,
    step.thinking ? thinkingPanel(step.thinking) : null,
    outputEl,
    step.previousOutput && step.revisedAfterReview
      ? h("details", { class: "thinking" }, h("summary", {}, icon("chevron"), h("span", { class: "thinking-show" }, "Show the first version"), h("span", { class: "thinking-hide" }, "Hide the first version")), h("div", { class: "thinking-text" }, step.previousOutput))
      : null,
    handoffBox(step, isLast),
  );
  toggle.addEventListener("click", () => {
    const show = drawer.hidden;
    drawer.hidden = !show;
    toggle.setAttribute("aria-expanded", String(show));
    toggle.setAttribute("aria-label", `${show ? "Hide" : "Show"} ${name}'s output`);
    if (show) openDrawers.add(step.id);
    else openDrawers.delete(step.id);
  });

  const statusWords = statusLine(stepEvent(step), modelLabel, () => stepName(step));
  const card = h(
    "li",
    { class: `board-card agent-accent${selected ? " selected" : ""}`, "data-status": step.status, "data-step-id": step.id },
    h(
      "div",
      { class: "board-card-head" },
      agentIconEl(look.icon, look.color, "board-icon"),
      pick,
      menu,
      toggle,
    ),
    h("div", { class: "board-card-status" }, h("span", { class: `chip board-chip ${chip.cls}` }, chip.text), activity),
    h("p", { class: "faint board-links" }), // filled in by layout(): "Gets work from ... · Hands off to ..."
    h("p", { class: "visually-hidden" }, statusWords),
    step.revisedAfterReview ? h("p", { class: "faint board-revised" }, icon("check"), "Revised after review") : null,
    drawer,
    step.status === "failed" && onRetry ? h("div", {}, h("button", { type: "button", class: "btn orch-retry", onclick: onRetry, "data-focus-key": `retry-step-${step.id}` }, retryCost ? `Retry step (${retryCost})` : "Retry step")) : null,
  );
  setAccent(card, look.color);
  // Clicking anywhere on a planned card selects it (the name button is the keyboard path).
  if (planned) card.addEventListener("click", (e) => !e.target.closest("button, a, details, .board-drawer") && onSelect?.(step.id));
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
 * The start and end points of an arrow between two boxes: side to side on the
 * same row, bottom to top (or top to bottom) between rows. `shift` moves it
 * sideways, so a feedback arrow doesn't sit on top of the forward arrow.
 */
function anchors(a, b, shift = 0) {
  const sameRow = Math.abs(a.cy - b.cy) < (a.bottom - a.top) / 2;
  if (sameRow) {
    const y = a.cy + shift;
    return b.cx > a.cx ? [a.right, y, b.left, y] : [a.left, y, b.right, y];
  }
  const x1 = a.cx + shift;
  const x2 = b.cx + shift;
  return b.cy > a.cy ? [x1, a.bottom, x2, b.top] : [x1, a.top, x2, b.bottom];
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
    return {
      d: `M ${edgeX(a, side)} ${y1} H ${marginX(side)} V ${y2} H ${edgeX(b, side)}`,
      end: { x: edgeX(b, side), y: y2, dx: side === "left" ? 1 : -1, dy: 0 },
    };
  }
  // Blocked: own margin, then across the gap under the target's row, then up into its bottom.
  const side = sideOf(ca.col);
  const up = b.cy < a.cy;
  const gapY = up ? b.bottom + 24 : b.top - 24;
  const x2 = b.cx + 18;
  const y2 = up ? b.bottom : b.top;
  return {
    d: `M ${edgeX(a, side)} ${y1} H ${marginX(side)} V ${gapY} H ${x2} V ${y2}`,
    end: { x: x2, y: y2, dx: 0, dy: up ? -1 : 1 },
  };
}

/** An SVG element with attributes. */
function svgEl(tag, attrs) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}

/** Draw every arrow for the board's current layout. */
function drawArrows(board, svg, edges, steps, cells) {
  // Shrink the overlay first, so its old (wider) size can't make the board look wider than it is.
  svg.setAttribute("width", "0");
  svg.setAttribute("height", "0");
  svg.setAttribute("width", String(board.clientWidth));
  svg.setAttribute("height", String(board.scrollHeight));
  svg.replaceChildren();
  const nodeOf = (id) => (id === "manager" ? board.querySelector('[data-node="manager"]') : board.querySelector(`[data-step-id="${CSS.escape(id)}"]`));
  for (const edge of edges) {
    const from = nodeOf(edge.from);
    const to = nodeOf(edge.to);
    if (!from || !to) continue;
    const a = boxOf(from, board);
    const b = boxOf(to, board);
    let d;
    let end; // the arrowhead's tip and the direction it points
    if (edge.from === "manager") {
      // A smooth curve from the Manager's bottom down to the first card's top.
      const [x1, y1, x2, y2] = [a.cx, a.bottom, b.cx, b.top];
      const mid = (y1 + y2) / 2;
      d = `M ${x1} ${y1} C ${x1} ${mid}, ${x2} ${mid}, ${x2} ${y2}`;
      end = { x: x2, y: y2, dx: 0, dy: 1 };
    } else {
      const shift = edge.kind === "feedback" ? 18 : edge.kind === "review" ? -18 : 0;
      const ca = cells.get(edge.from);
      const cb = cells.get(edge.to);
      const neighbours = ca && cb && (ca.row === cb.row || (ca.col === cb.col && Math.abs(ca.row - cb.row) === 1));
      if (!ca || !cb || neighbours) {
        // Side by side, or one right below the other: a straight line.
        const [x1, y1, x2, y2] = anchors(a, b, shift);
        d = `M ${x1} ${y1} L ${x2} ${y2}`;
        const len = Math.hypot(x2 - x1, y2 - y1) || 1;
        end = { x: x2, y: y2, dx: (x2 - x1) / len, dy: (y2 - y1) / len };
      } else {
        ({ d, end } = aroundTheOutside(a, b, ca, cb, cells, board));
      }
    }
    // Handoffs use the giving agent's color; review and feedback arrows are amber and dashed.
    const amber = edge.kind !== "handoff";
    const group = svgEl("g", { class: `board-arrow arrow-${edge.kind}${edge.used ? " used" : ""}${amber ? "" : " agent-accent"}` });
    if (!amber) setAccent(group, lookOf(edge.from === "manager" ? state.personas.find((p) => p.manager) : state.personas.find((p) => p.id === steps.find((s) => s.id === edge.from)?.agentId) ?? { id: steps.find((s) => s.id === edge.from)?.agentId }).color);
    group.append(svgEl("path", { d, class: "arrow-line" }));
    // The arrowhead: two short lines back from the tip.
    const size = 8;
    const back = { x: end.x - end.dx * size, y: end.y - end.dy * size };
    const side = { x: -end.dy * size * 0.6, y: end.dx * size * 0.6 };
    group.append(svgEl("path", { d: `M ${back.x + side.x} ${back.y + side.y} L ${end.x} ${end.y} L ${back.x - side.x} ${back.y - side.y}`, class: "arrow-head" }));
    svg.append(group);
  }
}
