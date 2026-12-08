// todayView.js – the Today page: the place to start each day.
//
//   - Quick capture: dump a thought in seconds (it goes to inbox.md in the Brain)
//   - Your tasks across every project, soonest due first, with Mark done and Focus
//   - "What should I do now?" from the time and energy you have
//   - The next step for each project
//   - Gentle reminders worked out from saved dates
//   - Weekly review (an AI call, its cost shown first) and a calendar file
//
// Everything except the weekly review is free: it only reads what's saved.
// The thinking is in src/lib/today.js (tested).

import { h, icon, renderKeepingFocus, announce } from "./dom.js";
import { state, usableModels, saveSettings, setMode, refreshModels } from "../state.js";
import { send, modelLabel } from "../lib/providers/index.js";
import { renderMarkdown } from "./markdown.js";
import { confirmDialog, openPopover, closePopover } from "./focus.js";
import { showMessage } from "./banner.js";
import { saveTextFile } from "../actions.js";
import { listProjects, loadProject, saveProject } from "../lib/workspace/projects.js";
import { markYoursDone } from "../lib/workspace/loop.js";
import { callCost } from "../lib/workspace/costGuard.js";
import { progressLine } from "../lib/today.js";
import { proposeChange } from "../lib/brain/store.js";
import { morningPrompt, suggestNow, monthGrid } from "../lib/today.js";
import { infoDialog } from "./focus.js";
import { yourTasks, nextStep, nudges, inboxItems, captureLine, toIcs, weeklyPrompt, dueText } from "../lib/today.js";
import { appendToNote, readNote, listNotes, loadQueue, queueSuggestions } from "../lib/brain/store.js";
import { takeSuggestions, SUGGEST_HOW } from "../lib/brain/suggest.js";
import { openWorkspaceProject, workspaceFolder } from "./lazyViews.js";
import { friendlyError } from "../lib/errors.js";
import { on } from "../state.js";
import { openFocus } from "./focusSession.js";
import { showInBrain } from "./lazyViews.js";
import { projectProgress, progressWord, spendPill, HOME_STARTERS, ollamaStep, usageChanged } from "../lib/homeStats.js";
import { startNewProject } from "./lazyViews.js";
import { loadUsage, formatUsd } from "../lib/costs.js";
import { noAiNote } from "./noAiNote.js";
import { isRunning as ollamaRunning } from "../lib/providers/ollama.js";
import { PROVIDERS } from "../lib/providers/catalog.js";
import { schedulesCard } from "./schedules.js";

let viewEl;
const tv = { projects: [], rows: [], tasks: [], notes: [], waitingOk: 0, inbox: 0, pick: null, review: null, busy: false, month: null, day: null };

/** Quick capture from anywhere (Ctrl+Shift+N): one box, saved to inbox.md. */
export function openQuickCapture() {
  const box = h("input", { class: "input", type: "text", placeholder: "A thought, a to-do or a link", "aria-label": "Quick capture" });
  const save = h("button", { type: "button", class: "btn btn-primary" }, "Save to inbox");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({ title: "Quick capture", content: h("div", {}, h("p", { class: "muted" }, "Saved to inbox.md in your Brain. Sort it later from Home."), box), actions: [save, cancel] });
  let saving = false;
  const go = async () => {
    const text = box.value.trim();
    if (!text) return box.focus();
    if (saving) return;
    saving = true;
    const r = await appendToNote("inbox.md", captureLine(text), { seat: "You", approver: "you" }).catch((err) => ({ ok: false, error: friendlyError(err).message || "Couldn't save it to your inbox." }));
    saving = false;
    if (!r.ok) return showMessage(r.error);
    close();
    announce("Saved to your inbox");
    if (state.mode === "today") renderToday();
  };
  save.addEventListener("click", go);
  cancel.addEventListener("click", () => close());
  box.addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && go());
  setTimeout(() => box.focus(), 0);
}

export function initToday(container) {
  viewEl = container;
  // The AI list for the weekly review fills in once the models are known (after start-up).
  on("models", () => {
    if (state.mode === "today") draw();
  });
  // A schedule was added, edited, or just ran (Home > Schedules).
  on("schedules", () => {
    if (state.mode === "today") draw();
  });
}

/** Read everything the page shows (all from saved data). */
async function load() {
  try {
    tv.rows = await listProjects();
  } catch {
    tv.rows = [];
  }
  tv.projects = [];
  for (const r of tv.rows) {
    try {
      tv.projects.push(await loadProject(r.folder));
    } catch {
      // a folder without a Roundtable record is skipped
    }
  }
  tv.tasks = yourTasks(tv.projects);
  try {
    tv.notes = await listNotes();
    tv.waitingOk = (await loadQueue()).length;
    tv.inbox = inboxItems((await readNote("inbox.md")) ?? "").length;
  } catch {
    tv.notes = [];
  }
}

export async function renderToday() {
  await load();
  // Read the usage log again each time Home opens, but keep the chart showing meanwhile (a loading
  // skeleton here made the card shrink and the grid jump): it's redrawn only if the log changed.
  if (tokens.state === "ready") refreshTokens();
  else tokens.state = "idle";
  draw();
  watchOllama();
}

// Ollama: checked every 5 seconds while Home shows (and the window is visible), so starting or stopping
// it turns the Connections bar green or grey by itself. A change also reloads the AI list (its local models).
const OLLAMA_EVERY_MS = 5000;
let ollamaTimer = null;
function watchOllama() {
  if (ollamaTimer || state.settings.cloudOnly) return;
  ollamaTimer = setInterval(async () => {
    if (state.mode !== "today" || state.settings.cloudOnly) return void (clearInterval(ollamaTimer), (ollamaTimer = null));
    if (document.hidden || tv.ollama === "checking" || tv.ollamaBusy) return;
    tv.ollamaBusy = true;
    const ok = Boolean(await ollamaRunning().catch(() => false));
    tv.ollamaBusy = false;
    const step = ollamaStep(tv.ollama, ok);
    if (!step) return;
    tv.ollama = ok;
    if (step.refreshModels) refreshModels().catch(() => draw()); // its "models" event redraws Home
    else if (state.mode === "today") draw();
  }, OLLAMA_EVERY_MS);
}

function draw() {
  if (!viewEl) return;
  const hour = new Date().getHours();
  const hello = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  renderKeepingFocus(
    viewEl,
    h(
      "div",
      { class: "td" },
      h(
        "header",
        { class: "td-head" },
        h("div", {}, h("p", { class: "td-kick" }, "HOME"), h("h1", {}, hello), h("p", { class: "muted" }, new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }))),
        h("div", { class: "td-head-right" }, spendButton(), customizeButton(), h("div", { class: "td-head-stats" }, stat(tv.tasks.length, tv.tasks.length === 1 ? "task for you" : "tasks for you"), stat(tv.tasks.filter((t) => t.days !== null && t.days <= 0).length, "due or late"), stat(tv.projects.length, tv.projects.length === 1 ? "project" : "projects"))),
      ),
      Array.isArray(state.settings.homeHidden) ? null : h("p", { class: "faint td-calm-note" }, 'Some cards are hidden to keep Home calm. Press "Customize" to choose what Home shows.'),
      hiddenCards().includes(CAPTURE) ? null : capture(),
      startersBlock(),
      cards(),
      settingsRow(),
    ),
  );
}

/** The cards in the saved order, packed tightly (no holes). */
function cards() {
  const hidden = hiddenCards();
  // Hidden cards aren't built at all, so they cost nothing (the token chart's data isn't even read).
  const makers = { Calendar: calendar, "Your tasks": tasksBlock, "What should I do now?": whatNow, "Morning note": morning, "Next step per project": projectsBlock, "Gentle reminders": reminders, "Weekly review": weekly, "Projects progress": progressBlock, "Tokens per day": tokensBlock, Connections: connections, Schedules: () => schedulesCard(block) };
  const built = Object.entries(makers).filter(([title]) => !hidden.includes(title)).map(([, make]) => make()).filter(Boolean);
  if (!built.length) return h("p", { class: "muted td-none" }, 'Every card is hidden. Press "Customize" at the top to show some.');
  const byTitle = new Map(built.map((el) => [el.dataset.widget, el]));
  const order = orderCards([...byTitle.keys()], state.settings.homeOrder ?? []);
  const grid = h("div", { class: "td-grid" }, order.map((t) => byTitle.get(t)));
  // The old cards are about to be replaced: stop watching them. Each new card starts with the size its
  // card had last time, so the grid doesn't collapse for a frame and then jump back (the Home flicker).
  packObserver?.disconnect();
  for (const el of grid.children) {
    const rows = cardRows.get(el.dataset.widget);
    if (rows) el.style.gridRowEnd = `span ${rows}`;
    packer().observe(el);
  }
  return grid;
}

// Packing: the grid's rows are 4 px tall and each card covers as many as its height needs,
// so a short card slides up next to a tall one instead of leaving a gap (like a card board).
const ROW = 4;
const CARD_GAP = 16;
const cardRows = new Map(); // card title -> rows it covered last time
let packObserver = null; // made the first time Home draws (only the app's browser has ResizeObserver)
const packer = () =>
  (packObserver ??= new ResizeObserver((entries) => {
    // Measure now, change the layout on the next frame: changing it inside this callback
    // made the browser warn "ResizeObserver loop completed..." (found in the error log).
    const sizes = entries.filter((e) => e.target.isConnected).map((e) => [e.target, Math.ceil((e.target.getBoundingClientRect().height + CARD_GAP) / ROW)]);
    for (const [el, rows] of sizes) if (el.dataset.widget && rows > 1) cardRows.set(el.dataset.widget, rows);
    requestAnimationFrame(() => {
      for (const [el, rows] of sizes) if (el.style.gridRowEnd !== `span ${rows}`) el.style.gridRowEnd = `span ${rows}`;
    });
  }));

const stat = (n, label) => h("div", { class: "td-stat" }, h("span", { class: "td-stat-n" }, String(n)), h("span", { class: "td-stat-l" }, label));

// ---------- Calendar: what's due, by day ----------

function calendar() {
  const now = new Date();
  const shown = tv.month ?? { y: now.getFullYear(), m: now.getMonth() };
  const grid = monthGrid(shown.y, shown.m, tv.tasks, now);
  const move = (by) => {
    const d = new Date(shown.y, shown.m + by, 1);
    tv.month = { y: d.getFullYear(), m: d.getMonth() };
    tv.day = null;
    draw();
  };
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const cells = grid.weeks.flat().map((d) =>
    h(
      "button",
      {
        type: "button",
        class: `td-day${d.inMonth ? "" : " is-out"}${d.isToday ? " is-today" : ""}${d.tasks.length ? " has-tasks" : ""}${tv.day === d.date ? " is-on" : ""}`,
        "aria-label": `${new Date(`${d.date}T12:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}${d.isToday ? ", today" : ""}: ${d.tasks.length ? `${d.tasks.length} ${d.tasks.length === 1 ? "task" : "tasks"} due` : "nothing due"}`,
        "aria-pressed": tv.day === d.date ? "true" : "false",
        onclick: () => ((tv.day = tv.day === d.date ? null : d.date), draw()),
      },
      h("span", { class: "td-day-n" }, String(d.day)),
      d.tasks.slice(0, 2).map((t) => h("span", { class: "td-day-task" }, t.title)),
      d.tasks.length > 2 ? h("span", { class: "td-day-more" }, `+${d.tasks.length - 2} more`) : null,
    ),
  );
  const picked = tv.day ? tv.tasks.filter((t) => t.due === tv.day) : null;
  if (spanOf("Calendar") <= 5) for (const cell of cells) cell.classList.add("is-compact"); // a narrow calendar shows dots, not task names
  return block(
    "Calendar",
    h("div", { class: "td-cal-head" }, h("button", { type: "button", class: "icon-btn", "aria-label": "Previous month", onclick: () => move(-1) }, icon("chevron-left")), h("b", { class: "td-cal-title" }, grid.label), h("button", { type: "button", class: "icon-btn", "aria-label": "Next month", onclick: () => move(1) }, icon("chevron-right")), h("span", { class: "grow" }), tv.month ? h("button", { type: "button", class: "btn-text", onclick: () => ((tv.month = null), (tv.day = null), draw()) }, "Today") : null),
    h("div", { class: "td-cal", role: "group", "aria-label": `Calendar, ${grid.label}` }, names.map((n) => h("span", { class: "td-dow", "aria-hidden": "true" }, n)), cells),
    picked ? (picked.length ? h("ul", { class: "td-tasks" }, picked.map(taskRow)) : h("p", { class: "muted" }, "Nothing due that day.")) : h("p", { class: "faint" }, tv.tasks.some((t) => t.due) ? "Click a day to see what's due." : "Tasks the Lead gives you with a due date show up here."),
  );
}

// ---------- Home layout: drag to resize, saved ----------
// Like a dashboard (Outlook's My Day, Slack, calendar apps on GitHub): a wide "today"
// column and a narrow side column by default. Every card can be resized by dragging
// its corner (both ways), its right edge (wider/narrower, snapping to the 12-column
// grid) or its bottom edge (taller/shorter). The ⋯ menu does the same from the keyboard
// and moves cards up or down. Sizes and order are kept in Settings.

const COLS = 12;
const MIN_SPAN = 3;
const MIN_HEIGHT = 110;
const DEFAULT_SPAN = { "Your tasks": 8, Calendar: 4, "Next step per project": 8, "What should I do now?": 4, "Gentle reminders": 8, "Morning note": 4, "Weekly review": 12, "Projects progress": 6, "Tokens per day": 6, Schedules: 8 };
const DEFAULT_ORDER = ["Connections", "Your tasks", "Calendar", "Schedules", "Next step per project", "What should I do now?", "Gentle reminders", "Morning note", "Weekly review", "Projects progress", "Tokens per day"];
const CAPTURE = "Quick capture box";
// A calmer first look (owner, 2026-11-28: "seems cluttered, let the user select"). Everything can be ticked back on.
const DEFAULT_HIDDEN = ["What should I do now?", "Gentle reminders", "Morning note", "Weekly review", "Projects progress"];

/** Pure: the cards (and the quick capture box) the person chose to hide. */
export function hiddenCards(settings = state.settings) {
  return Array.isArray(settings.homeHidden) ? settings.homeHidden : DEFAULT_HIDDEN;
}

/** "Customize": tick the cards Home shows. Changes apply right away (the page redraws behind the panel). */
function customizeButton() {
  const btn = h("button", { type: "button", class: "btn td-customize", "aria-haspopup": "dialog" }, "Customize");
  btn.addEventListener("click", () => {
    const list = h("div", { class: "td-customize-list" });
    const fill = () => {
      const hidden = hiddenCards();
      list.replaceChildren(
        ...[...DEFAULT_ORDER, CAPTURE].map((title) => {
          const box = h("input", { type: "checkbox", checked: hidden.includes(title) ? null : true });
          box.addEventListener("change", async () => {
            const now = hiddenCards().filter((t) => t !== title);
            await saveSettings({ homeHidden: box.checked ? now : [...now, title] });
            draw();
          });
          return h("label", { class: "td-pick-row" }, box, " ", title);
        }),
      );
    };
    fill();
    const reset = h("button", { type: "button", class: "btn" }, "Reset to default");
    reset.addEventListener("click", async () => {
      await saveSettings({ homeHidden: undefined });
      fill();
      draw();
      announce("Home is back to the default cards");
    });
    const done = h("button", { type: "button", class: "btn btn-primary" }, "Done");
    const close = infoDialog({ title: "Customize Home", content: h("div", {}, h("p", { class: "muted" }, "Pick what Home shows. Hidden cards keep their size and place for when you show them again."), list), actions: [reset, done] });
    done.addEventListener("click", () => close());
    // The page redraws behind the panel, so the button that opened it is replaced: focus the new one on close.
    document.querySelector("dialog.sheet[open]")?.addEventListener("close", () => setTimeout(() => viewEl.querySelector(".td-customize")?.focus(), 0));
  });
  return btn;
}

const OLD_SIZES = { s: 4, m: 6, l: 8, full: 12 }; // the earlier size menu, carried over once

/** Pure: a card's width in columns (saved, else the earlier menu size, else the default). */
export function spanOf(title, settings = state.settings) {
  const saved = settings.homeSpans?.[title];
  if (saved) return Math.max(MIN_SPAN, Math.min(COLS, saved));
  const old = OLD_SIZES[settings.homeSizes?.[title]];
  return old ?? DEFAULT_SPAN[title] ?? 6;
}

/** Pure: the cards in their saved order (new cards go at their default place). */
export function orderCards(titles, saved = []) {
  const known = saved.filter((t) => titles.includes(t));
  const rest = titles.filter((t) => !known.includes(t)).sort((x, y) => DEFAULT_ORDER.indexOf(x) - DEFAULT_ORDER.indexOf(y));
  return [...known, ...rest];
}

/** Pure: the span a drag gives (snaps to whole columns). */
export function spanFromWidth(px, gridWidth, gap = 16) {
  const col = (gridWidth - gap * (COLS - 1)) / COLS;
  return Math.max(MIN_SPAN, Math.min(COLS, Math.round((px + gap) / (col + gap))));
}

const saveLayout = (patch) => saveSettings(patch);
const setSpan = (title, span) => saveLayout({ homeSpans: { ...(state.settings.homeSpans ?? {}), [title]: span } });
const setHeight = (title, px) => {
  const heights = { ...(state.settings.homeHeights ?? {}) };
  if (px) heights[title] = Math.max(MIN_HEIGHT, Math.round(px));
  else delete heights[title];
  return saveLayout({ homeHeights: heights });
};
/** Pure: the order after moving `title` past its next VISIBLE neighbour (hidden cards are stepped over). */
export function movedOrder(order, title, by, hidden = []) {
  const visible = order.filter((t) => !hidden.includes(t));
  const neighbour = visible[visible.indexOf(title) + by];
  if (!visible.includes(title) || !neighbour) return null;
  const rest = order.filter((t) => t !== title);
  const at = rest.indexOf(neighbour) + (by > 0 ? 1 : 0);
  return [...rest.slice(0, at), title, ...rest.slice(at)];
}

function moveCard(title, by) {
  const order = movedOrder(orderCards(DEFAULT_ORDER, state.settings.homeOrder ?? []), title, by, hiddenCards());
  if (order) return saveLayout({ homeOrder: order });
}

/** A Home card: a title, its ⋯ menu, its content and resize handles. */
const block = (title, ...children) => {
  const span = spanOf(title);
  const height = state.settings.homeHeights?.[title];
  const menuBtn = h("button", { type: "button", class: "icon-btn td-card-menu", "aria-label": `Arrange ${title}`, "aria-haspopup": "menu", title: "Size and position" }, icon("more"));
  const el = h(
    "section",
    { class: "td-block", "aria-label": title, "data-widget": title, style: `--span:${span};${height ? `height:${height}px;` : ""}` },
    h("div", { class: "td-block-head" }, h("h2", { class: "td-h2" }, title), menuBtn),
    h("div", { class: "td-block-body" }, ...children),
    h("span", { class: "td-grip td-grip-x", "aria-hidden": "true" }),
    h("span", { class: "td-grip td-grip-y", "aria-hidden": "true" }),
    h("button", { type: "button", class: "td-grip td-grip-xy", "aria-label": `Resize ${title}: arrow keys change width and height`, title: "Drag to resize" }),
  );
  menuBtn.addEventListener("click", () => openCardMenu(title, menuBtn));
  for (const [cls, axes] of [["td-grip-x", "x"], ["td-grip-y", "y"], ["td-grip-xy", "xy"]]) {
    el.querySelector(`.${cls}`).addEventListener("pointerdown", (e) => startResize(e, el, title, axes));
  }
  el.querySelector(".td-grip-xy").addEventListener("keydown", (e) => keyResize(e, el, title));
  return el;
};

function openCardMenu(title, anchor) {
  const span = spanOf(title);
  const item = (label, fn, disabled = false) => h("button", { type: "button", class: "menu-item", role: "menuitem", disabled: disabled || null, onclick: async () => (closePopover(), await fn(), draw(), setTimeout(() => viewEl.querySelector(`[aria-label="Arrange ${title}"]`)?.focus(), 0)) }, label);
  const order = orderCards(DEFAULT_ORDER, state.settings.homeOrder ?? []).filter((t) => !hiddenCards().includes(t)); // only the cards on screen
  const i = order.indexOf(title);
  openPopover({
    anchor,
    label: `Arrange ${title}`,
    content: h(
      "div",
      { role: "menu", style: "min-width:190px" },
      item("Wider", () => setSpan(title, Math.min(COLS, span + 1)), span >= COLS),
      item("Narrower", () => setSpan(title, Math.max(MIN_SPAN, span - 1)), span <= MIN_SPAN),
      item("Full width", () => setSpan(title, COLS), span === COLS),
      item("Move up", () => moveCard(title, -1), i <= 0),
      item("Move down", () => moveCard(title, 1), i >= order.length - 1),
      h("button", { type: "button", class: "menu-item", role: "menuitem", onclick: async () => {
        closePopover();
        await saveLayout({ homeHidden: [...hiddenCards().filter((t) => t !== title), title] });
        draw();
        announce(`${title} hidden. Customize brings it back.`);
        setTimeout(() => viewEl.querySelector(".td-customize")?.focus(), 0); // the card's own menu button is gone
      } }, "Hide this card"),
      item("Reset size", () => saveLayout({ homeSpans: { ...(state.settings.homeSpans ?? {}), [title]: DEFAULT_SPAN[title] ?? 6 }, homeHeights: Object.fromEntries(Object.entries(state.settings.homeHeights ?? {}).filter(([k]) => k !== title)) })),
    ),
  });
}

/** Drag a handle: width snaps to columns, height follows the pointer. A badge shows the size; saved on release. */
function startResize(e, el, title, axes) {
  if (e.button !== 0) return;
  e.preventDefault();
  const grid = el.parentElement;
  const start = { x: e.clientX, y: e.clientY, w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height };
  const gap = parseFloat(getComputedStyle(grid).columnGap) || 16;
  let span = spanOf(title);
  let height = start.h;
  const badge = h("span", { class: "td-size-badge", "aria-hidden": "true" });
  el.append(badge);
  el.classList.add("is-resizing");
  const show = () => (badge.textContent = `${axes.includes("x") ? `${span} of ${COLS} columns` : ""}${axes === "xy" ? " · " : ""}${axes.includes("y") ? `${Math.round(height)} px` : ""}`);
  show();
  const move = (ev) => {
    if (axes.includes("x")) {
      span = spanFromWidth(start.w + ev.clientX - start.x, grid.getBoundingClientRect().width, gap);
      el.style.setProperty("--span", span);
    }
    if (axes.includes("y")) {
      height = Math.max(MIN_HEIGHT, start.h + ev.clientY - start.y);
      el.style.height = `${height}px`;
    }
    show();
  };
  // Ends the drag. "pointercancel" (the system took the pointer, e.g. a touch turned into a
  // scroll) ends it the same way, so the listeners never stay behind.
  const up = async () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    badge.remove();
    el.classList.remove("is-resizing");
    if (axes.includes("x") && span !== spanOf(title)) await setSpan(title, span);
    if (axes.includes("y")) await setHeight(title, height);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}

/** Keyboard on the corner handle: Left/Right = narrower/wider, Up/Down = shorter/taller (by 40 px). */
async function keyResize(e, el, title) {
  const span = spanOf(title);
  const height = el.getBoundingClientRect().height;
  const keys = {
    ArrowLeft: () => setSpan(title, Math.max(MIN_SPAN, span - 1)),
    ArrowRight: () => setSpan(title, Math.min(COLS, span + 1)),
    ArrowUp: () => setHeight(title, height - 40),
    ArrowDown: () => setHeight(title, height + 40),
  };
  if (!keys[e.key]) return;
  e.preventDefault();
  await keys[e.key]();
  draw();
  const again = viewEl.querySelector(`[data-widget="${CSS.escape(title)}"] .td-grip-xy`);
  again?.focus();
  announce(`${title}: ${spanOf(title)} of ${COLS} columns, ${Math.round(state.settings.homeHeights?.[title] ?? height)} pixels tall`);
}

// ---------- Quick capture ----------

function capture() {
  const box = h("input", { class: "input td-capture", type: "text", placeholder: "Dump a thought, a to-do or a link. Enter saves it to your inbox.", "aria-label": "Quick capture" });
  let saving = false;
  const save = async () => {
    const text = box.value.trim();
    if (!text || saving) return;
    saving = true;
    const r = await appendToNote("inbox.md", captureLine(text), { seat: "You", approver: "you" }).catch((err) => ({ ok: false, error: friendlyError(err).message || "Couldn't save it to your inbox." }));
    saving = false;
    if (!r.ok) return showMessage(r.error);
    box.value = "";
    tv.inbox++;
    announce("Saved to your inbox");
    draw();
    viewEl.querySelector(".td-capture")?.focus();
  };
  box.addEventListener("keydown", (e) => e.key === "Enter" && !e.isComposing && save());
  return h("div", { class: "td-capture-row" }, box, h("button", { type: "button", class: "btn", onclick: save }, "Save"), tv.inbox ? h("button", { type: "button", class: "btn-text", onclick: () => showInBrain({ path: "inbox.md", view: "helper" }) }, `Sort my inbox (${tv.inbox})`) : null);
}

// ---------- Your tasks ----------

function tasksBlock() {
  if (!tv.tasks.length) {
    return block("Your tasks", h("p", { class: "muted" }, tv.projects.length ? "Nothing waiting on you right now. When the Lead gives you a step (a call, a booking, a decision), it shows up here." : "No projects yet. Start one in Projects with one goal."), tv.projects.length ? null : h("button", { type: "button", class: "btn btn-primary", onclick: () => setMode("workspace") }, "Go to Projects"));
  }
  return block(
    "Your tasks",
    h("ul", { class: "td-tasks" }, tv.tasks.map(taskRow)),
    tv.tasks.some((t) => t.due) ? h("button", { type: "button", class: "btn-text", onclick: exportCalendar }, "Add due dates to my calendar app (.ics file)") : null,
  );
}

/** One of your tasks, with its buttons (used by the list and the calendar's day view). */
function taskRow(t) {
  return h(
    "li",
    { class: `td-task${t.days !== null && t.days < 0 ? " is-late" : ""}` },
    h("div", { class: "td-task-main" }, h("b", {}, t.title), h("span", { class: "faint" }, ` · ${t.project}${t.due ? ` · ${dueText(t.due)}` : ""}${t.waiting ? " · the table is waiting on this" : ""}`)),
    h("div", { class: "td-task-btns" }, h("button", { type: "button", class: "btn", "aria-label": `Mark done: ${t.title}`, onclick: () => markDone(t) }, "Mark done"), h("button", { type: "button", class: "btn", "aria-label": `Focus 25 minutes on: ${t.title}`, onclick: () => focus(t) }, "Focus 25 min"), h("button", { type: "button", class: "btn-text", "aria-label": `Open the project ${t.project}`, onclick: () => openWorkspaceProject(t.folder) }, "Open")),
  );
}

async function markDone(t, note = "") {
  if (t.waiting || workspaceFolder() === t.folder) {
    // The table is waiting on this one: the Workspace marks it done and carries on with the next task.
    return openWorkspaceProject(t.folder, { doneTask: t.n });
  }
  // Read the project fresh from disk right before the tick, so nothing newer is overwritten.
  let p;
  try {
    p = await loadProject(t.folder);
  } catch (err) {
    return showMessage(err?.message ?? String(err));
  }
  await markYoursDone(p, { save: (proj) => saveProject(proj) }, t.n, note);
  announce(`Done: ${t.title}`);
  await renderToday();
}

function focus(t) {
  openFocus({
    title: t.title,
    project: t.project,
    onEnd: async ({ done, note }) => {
      // What got done goes to the project's progress notes in the Brain, as a suggestion you approve.
      if (note) await proposeChange({ file: `projects/${t.folder}/progress.md`, action: "append", text: progressLine(note, t.title), seat: "You (focus session)", from: t.project, why: "From a focus session" });
      if (done) return markDone(t, note);
      if (note) {
        if (workspaceFolder() === t.folder) return openWorkspaceProject(t.folder); // the Workspace has it open: don't overwrite
        const p = await loadProject(t.folder).catch(() => null);
        if (p) {
          p.messages.push({ id: `f${Date.now()}`, from: "you", kind: "focus", text: `Focus session on "${t.title}": ${note}`, at: new Date().toISOString() });
          await saveProject(p);
        }
      }
    },
  });
}

async function exportCalendar() {
  await saveTextFile("roundtable-tasks.ics", toIcs(tv.tasks));
}

// ---------- What should I do now? ----------

function whatNow() {
  const minutes = h("select", { class: "input td-mini", "aria-label": "Time I have" }, [[15, "15 minutes"], [30, "30 minutes"], [60, "1 hour"], [120, "2 hours or more"]].map(([v, l]) => h("option", { value: String(v), selected: v === 30 ? true : null }, l)));
  const energy = h("select", { class: "input td-mini", "aria-label": "My energy" }, [["low", "Low energy"], ["ok", "OK"], ["high", "Lots of energy"]].map(([v, l]) => h("option", { value: v, selected: v === "ok" ? true : null }, l)));
  const pick = () => {
    tv.pick = suggestNow(tv.tasks, tv.projects, Number(minutes.value), energy.value);
    draw();
    viewEl.querySelector(".td-pick button, .td-pick")?.focus?.();
    announce(`Try this: ${tv.pick.title}`);
  };
  const s = tv.pick;
  const buttons =
    s?.kind === "task"
      ? [h("button", { type: "button", class: "btn btn-primary", onclick: () => focus(s.task) }, "Focus on it for 25 min"), h("button", { type: "button", class: "btn", onclick: () => markDone(s.task) }, "Already done")]
      : s?.kind === "project"
        ? [h("button", { type: "button", class: "btn btn-primary", onclick: () => openWorkspaceProject(s.folder) }, "Open the project")]
        : s
          ? [h("button", { type: "button", class: "btn btn-primary", onclick: () => (s.title.startsWith("Write down") ? viewEl.querySelector(".td-capture")?.focus() : setMode("workspace")) }, s.title.startsWith("Write down") ? "Go to the capture box" : "Go to Projects")]
          : [];
  const result = s ? h("div", { class: "td-pick", tabindex: "-1" }, h("p", {}, "Try this: ", h("b", {}, s.title)), h("p", { class: "faint" }, s.detail), h("div", { class: "td-task-btns" }, buttons)) : null;
  return block("What should I do now?", h("p", { class: "muted" }, "Say how much time and energy you have, and get one thing to do."), h("div", { class: "td-row" }, minutes, energy, h("button", { type: "button", class: "btn", onclick: pick }, "Pick one for me")), result);
}

// ---------- Spend pill and starters (Phase 5) ----------

/**
 * A still pill with today's spend (no moving ticker). Click: today's spend per AI, the month,
 * and a way to the Usage page. It reads the same usage log as the token chart.
 */
function spendButton() {
  if (tokens.state === "idle") loadTokens();
  if (tokens.state !== "ready") return null;
  const s = spendPill(tokens.events);
  // The name starts with the words on it ("Today $0.42"), so voice control ("click Today") finds it.
  const btn = h("button", { type: "button", class: "td-spend", "aria-haspopup": "dialog", "aria-label": `Today ${formatUsd(s.today, { precise: true })} spent. Show per AI` }, icon("chart"), `Today ${formatUsd(s.today, { precise: true })}`);
  btn.addEventListener("click", () =>
    openPopover({
      anchor: btn,
      label: "Spending today",
      content: h(
        "div",
        { class: "td-spend-pop" },
        h("div", { class: "td-spend-row" }, h("b", {}, "Spent today"), h("b", {}, formatUsd(s.today, { precise: true }))),
        s.rows.length ? s.rows.map((r) => h("div", { class: "td-spend-row" }, h("span", {}, modelLabel(r.modelId)), h("span", {}, formatUsd(r.costUsd, { precise: true })))) : h("p", { class: "faint" }, "Nothing spent today."),
        h("div", { class: "td-spend-row faint" }, h("span", {}, "This month"), h("span", {}, formatUsd(s.month, { precise: true }))),
        h("button", { type: "button", class: "btn-text", onclick: () => (closePopover(), setMode("usage")) }, "Open Usage"),
      ),
    }),
  );
  return btn;
}

/** No projects yet: four one-click starts (each opens New project with that kind picked). */
function startersBlock() {
  if (tv.projects.length) return null;
  return h(
    "section",
    { class: "td-starters", "aria-label": "Start something" },
    HOME_STARTERS.map((s) => h("button", { type: "button", class: "td-start", onclick: () => startNewProject(s.id) }, icon(s.icon), h("b", {}, s.title), h("span", { class: "faint" }, s.text))),
  );
}

// ---------- Projects and reminders ----------

function projectsBlock() {
  if (!tv.projects.length) return null;
  return block(
    "Next step per project",
    h("ul", { class: "td-projects" }, tv.projects.map((p) => h("li", {}, h("button", { type: "button", class: "td-proj", onclick: () => openWorkspaceProject(p.folder) }, h("b", {}, p.name), h("span", { class: "faint" }, nextStep(p)), icon("chevron-right"))))),
  );
}

// ---------- Projects progress: a square per task, like GitHub's contribution squares ----------

const SQUARE_WORD = { empty: "not started", active: "in progress", passed: "passed", failed: "failed" };

function progressBlock() {
  const rows = projectProgress(tv.projects);
  if (!rows.length) return block("Projects progress", h("p", { class: "muted" }, "Start a project and each task gets a square here."));
  // Each square shows its task on hover and focus (title + the CSS tip). One Tab stop per row
  // (a "roving tabindex": only one square has tabindex 0); the arrow keys move along the row.
  const square = (cls, tip, i) => h("span", { class: `td-sq ${cls}`, tabindex: i === 0 ? "0" : "-1", role: "img", "aria-label": tip, title: tip, "data-tip": tip });
  const legend = h(
    "p",
    { class: "td-sq-legend" },
    [["sq-empty", "Not started"], ["sq-active", "In progress"], ["sq-passed", "Passed"], ["sq-failed", "Failed"], ["sq-done", "Project done"], ["sq-note", "Saved note (older projects)"]].map(([cls, label]) => h("span", {}, h("span", { class: `td-sq ${cls}`, "aria-hidden": "true" }), label)),
  );
  const list = h(
    "ul",
    { class: "td-prog", onkeydown: moveAlongSquares },
      rows.map((r) => {
        const { word, detail } = progressWord(r);
        const squares = r.kind === "tasks" ? r.boxes.map((b, i) => square(r.done ? "sq-done" : `sq-${b.state}`, `${b.n}. ${b.title}: ${SQUARE_WORD[b.state]}`, i)) : Array.from({ length: Math.min(r.notes, 30) }, (_, i) => square("sq-note", `Saved note ${i + 1}`, i));
        return h(
          "li",
          { class: `td-prog-row${r.done ? " is-done" : ""}` },
          h("button", { type: "button", class: "btn-text td-prog-name", title: `Open ${r.name}`, onclick: () => openWorkspaceProject(r.folder) }, r.name),
          h("span", { class: "td-sq-row" }, squares),
          h("span", { class: "td-prog-word" }, h("b", {}, word), ` · ${detail}`),
        );
      }),
  );
  return block("Projects progress", list, legend);
}

/** Left/Right (and Home/End) move between the squares of one row; the moved-to square gets the Tab stop. */
function moveAlongSquares(e) {
  const at = e.target.closest?.(".td-sq");
  if (!at) return;
  const row = [...at.parentElement.children];
  const i = row.indexOf(at);
  const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: row.length - 1 }[e.key];
  if (next === undefined || !row[next]) return;
  e.preventDefault();
  at.tabIndex = -1;
  row[next].tabIndex = 0;
  row[next].focus();
}

// ---------- Tokens per day: a line chart, loaded the first time it's shown ----------

const tokens = { state: "idle", events: [], mod: null }; // state: idle | loading | ready | error

function loadTokens() {
  tokens.state = "loading";
  // import() fetches the chart code only now (like the Usage page), next to the usage log.
  Promise.all([import("./homeCharts.js"), loadUsage()])
    .then(([mod, events]) => Object.assign(tokens, { state: "ready", mod, events }))
    .catch(() => (tokens.state = "error"))
    .finally(() => state.mode === "today" && draw());
}

/** Read the usage log again behind the chart that's showing; redraw only when something new was logged. */
function refreshTokens() {
  loadUsage()
    .then((events) => {
      if (!usageChanged(tokens.events, events)) return;
      tokens.events = events;
      if (state.mode === "today") draw();
    })
    .catch(() => {}); // the chart already showing stays; Usage shows read errors
}

function tokensBlock() {
  if (tokens.state === "idle") loadTokens();
  if (tokens.state === "loading") return block("Tokens per day", h("div", { class: "skeleton", "aria-label": "Loading the usage", role: "status" }, h("span"), h("span"), h("span")));
  if (tokens.state === "error") {
    return block(
      "Tokens per day",
      h("p", { class: "muted" }, "Couldn't read the usage file. Open Usage to check it, or try again."),
      h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn", onclick: () => setMode("usage") }, "Open Usage"), h("button", { type: "button", class: "btn", onclick: () => (loadTokens(), draw()) }, "Try again")),
    );
  }
  const choice = state.settings.homeTokens ?? {};
  return block("Tokens per day", ...tokens.mod.tokensView({ events: tokens.events, choice, labelOf: modelLabel, onChange: (patch) => saveSettings({ homeTokens: { ...choice, ...patch } }).then(draw) }));
}

function reminders() {
  const list = nudges({ projects: tv.rows, notes: tv.notes, waitingOk: tv.waitingOk, inbox: tv.inbox });
  if (!list.length) return null;
  return block("Gentle reminders", h("ul", { class: "td-nudges" }, list.map((n) => h("li", {}, n))));
}

// ---------- Morning note (an AI call: its cost is shown first) ----------

function morning() {
  const models = usableModels();
  const modelId = models.some((m) => m.id === state.settings.weeklyModel) ? state.settings.weeklyModel : models[0]?.id;
  const go = async () => {
    if (!modelId) return showMessage("Add an AI first (+ Add an AI), then the morning note can be written.");
    const prompt = morningPrompt(tv.tasks, tv.projects, nudges({ projects: tv.rows, notes: tv.notes, waitingOk: tv.waitingOk, inbox: tv.inbox }));
    if (tv.morningBusy) return;
    const cost = callCost(modelId, prompt, "summary");
    if (cost !== 0) {
      const ok = await confirmDialog({ title: "Write a morning note?", message: `${modelLabel(modelId)} reads your tasks and writes a short plan for today. Cost: ${cost === null ? "unknown (this AI has no known price)" : `about $${cost.toFixed(4)}`}.`, confirmLabel: "Write it" });
      if (!ok) return;
    }
    tv.morningBusy = true;
    tv.morning = { text: "Writing..." };
    draw();
    try {
      const res = await send({ modelId, system: "You are a kind, practical coach inside the Roundtable app.", messages: [{ role: "user", content: prompt }], kind: "chat" });
      tv.morning = { text: res.text };
    } catch (err) {
      tv.morning = { text: friendlyError(err).message || "The morning note couldn't be written. Try again or pick another AI." };
    } finally {
      tv.morningBusy = false;
    }
    draw();
  };
  const body = h("div", { class: "md td-review" });
  if (tv.morning) body.innerHTML = renderMarkdown(tv.morning.text);
  return block("Morning note", tv.morning ? body : h("p", { class: "muted" }, `A short plan for today from your tasks${modelId ? `, written by ${modelLabel(modelId)}` : ""}.`), h("div", { class: "td-row" }, h("button", { type: "button", class: "btn", disabled: modelId && !tv.morningBusy ? null : true, onclick: go }, tv.morning ? "Write a new one" : "Write my morning note")), noAiNote("td-reason"));
}

// ---------- Weekly review ----------

function weekly() {
  const models = usableModels();
  const modelId = models.some((m) => m.id === state.settings.weeklyModel) ? state.settings.weeklyModel : models[0]?.id;
  const go = async () => {
    if (!modelId) return showMessage("Add an AI first (+ Add an AI), then the weekly review can run.");
    const prompt = weeklyPrompt(tv.projects.map((p) => ({ ...p, status: tv.rows.find((r) => r.folder === p.folder)?.status })), tv.tasks);
    const cost = callCost(modelId, prompt, "summary");
    const ok = await confirmDialog({ title: "Run the weekly review?", message: `${modelLabel(modelId)} looks at your projects and tasks and suggests next week's three most important steps. Cost: ${cost === null ? "unknown" : cost === 0 ? "free" : `about $${cost.toFixed(4)}`}.`, confirmLabel: "Run it" });
    if (!ok) return;
    tv.busy = true;
    tv.review = { text: "Thinking..." };
    draw();
    try {
      const res = await send({ modelId, system: `You are a kind, practical coach inside the Roundtable app.\n\n${SUGGEST_HOW}`, messages: [{ role: "user", content: prompt }], kind: "chat" });
      const { text, suggestions } = takeSuggestions(res.text);
      const queued = suggestions.length ? await queueSuggestions(suggestions, { seat: "Weekly review", modelId, from: "Weekly review", why: "From your weekly review" }) : [];
      tv.review = { text, cost: res.costUsd, queued: queued.filter((q) => q.ok).map((q) => q.file) };
    } catch (err) {
      tv.review = { text: friendlyError(err).message || "The weekly review couldn't run. Try again or pick another AI." };
    } finally {
      tv.busy = false;
      draw();
    }
  };
  // An empty menu says why it's empty instead of looking broken.
  const options = models.length ? models.map((m) => h("option", { value: m.id, selected: m.id === modelId ? true : null }, m.label)) : h("option", { value: "", disabled: true, selected: true }, "No AI set up yet");
  const picker = h("select", { class: "input td-mini", "aria-label": "AI for the weekly review" }, options);
  picker.addEventListener("change", () => saveSettings({ weeklyModel: picker.value }).then(draw));
  const body = h("div", { class: "md td-review" });
  if (tv.review) body.innerHTML = renderMarkdown(tv.review.text);
  return block(
    "Weekly review",
    h("p", { class: "muted" }, "Once a week: what moved, what's stuck, and the three most important steps for next week."),
    h("div", { class: "td-row" }, picker, h("button", { type: "button", class: "btn", disabled: tv.busy || !modelId ? true : null, onclick: go }, "Run my weekly review")),
    noAiNote("td-reason"),
    tv.review ? body : null,
    tv.review?.queued?.length ? h("p", { class: "faint" }, `Suggested for your Brain (waiting for your OK): ${tv.review.queued.join(", ")}`) : null,
  );
}

// ---------- Connections: which AIs are ready (keys, sign-ins, Ollama) ----------
// Owner request 2026-11-29. Keys are never shown: only whether one is saved. Checking Ollama asks
// the program on this PC if it's running (no AI call, nothing leaves the PC).

function connections() {
  if (tv.ollama === undefined && !state.settings.cloudOnly) {
    tv.ollama = "checking";
    ollamaRunning().then((ok) => ((tv.ollama = Boolean(ok)), draw()), () => ((tv.ollama = false), draw()));
  }
  const names = { claude: "Claude (Anthropic)", deepseek: "DeepSeek", openai: "OpenAI (ChatGPT)", ...Object.fromEntries(PROVIDERS.map((p) => [p.id, p.name])) };
  const keys = Object.entries(state.apiKeys ?? {}).filter(([, v]) => v).map(([k]) => names[k] ?? k);
  const models = usableModels();
  const plans = [...new Set(models.filter((m) => m.subscription).map((m) => m.label))];
  const local = models.filter((m) => m.kind === "local").length;
  const row = (name, ok, text) => h("div", { class: "td-conn" }, h("span", { class: "td-conn-name" }, name), h("span", { class: `td-conn-bar${ok === true ? " is-ok" : ok === "checking" ? " is-wait" : ""}`, role: "img", "aria-label": ok === true ? "ready" : ok === "checking" ? "checking" : "not ready" }, h("span", {})), h("span", { class: "faint td-conn-text" }, text));
  const ollama = state.settings.cloudOnly
    ? row("Ollama (this PC)", false, "Off: you chose cloud AIs only")
    : row("Ollama (this PC)", tv.ollama, tv.ollama === "checking" ? "Checking..." : tv.ollama ? `Running · ${local} ${local === 1 ? "model" : "models"} on this PC` : "Not running. Start it in Settings > Models (free AIs on this PC).");
  return block(
    "Connections",
    h("p", { class: "muted" }, "Which AIs are ready to use. Keys stay on this PC and are never shown."),
    ollama,
    keys.length ? keys.map((k) => row(k, true, "API key saved")) : row("API keys", false, "None yet. Add one in Settings > API keys."),
    plans.map((label) => row(label, true, "Signed in (uses your plan)")),
    h("div", { class: "td-row" }, h("button", { type: "button", class: "btn", onclick: () => setMode("settings") }, "Open Settings")),
  );
}

function settingsRow() {
  const box = h("input", { type: "checkbox", checked: state.settings.todayFirst !== false ? true : null });
  box.addEventListener("change", () => saveSettings({ todayFirst: box.checked }));
  return h("label", { class: "td-setting faint" }, box, " Open Home when Roundtable starts");
}
