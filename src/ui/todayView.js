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

import { h, icon, render, renderKeepingFocus, announce } from "./dom.js";
import { state, usableModels, saveSettings, setMode } from "../state.js";
import { send, modelLabel } from "../lib/providers/index.js";
import { renderMarkdown } from "./markdown.js";
import { confirmDialog } from "./focus.js";
import { showMessage } from "./banner.js";
import { saveTextFile } from "../actions.js";
import { listProjects, loadProject, saveProject } from "../lib/workspace/projects.js";
import { markYoursDone } from "../lib/workspace/loop.js";
import { callCost } from "../lib/workspace/costGuard.js";
import { progressLine } from "../lib/today.js";
import { proposeChange } from "../lib/brain/store.js";
import { morningPrompt, suggestNow, monthGrid } from "../lib/today.js";
import { infoDialog } from "./focus.js";
import { yourTasks, nextStep, pickForNow, nudges, inboxItems, captureLine, toIcs, weeklyPrompt, dueText } from "../lib/today.js";
import { appendToNote, readNote, listNotes, loadQueue, queueSuggestions } from "../lib/brain/store.js";
import { takeSuggestions, SUGGEST_HOW } from "../lib/brain/suggest.js";
import { openWorkspaceProject, workspaceFolder } from "./workspaceView.js";
import { friendlyError } from "../lib/errors.js";
import { on } from "../state.js";
import { openFocus } from "./focusSession.js";
import { showInBrain } from "./brainView.js";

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
  draw();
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
        h("div", { class: "td-head-stats" }, stat(tv.tasks.length, tv.tasks.length === 1 ? "task for you" : "tasks for you"), stat(tv.tasks.filter((t) => t.days !== null && t.days <= 0).length, "due or late"), stat(tv.projects.length, tv.projects.length === 1 ? "project" : "projects")),
      ),
      capture(),
      h("div", { class: "td-grid" }, calendar(), tasksBlock(), whatNow(), morning(), projectsBlock(), reminders(), weekly()),
      settingsRow(),
    ),
  );
}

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
  if (sizeOf("Calendar") === "s") for (const cell of cells) cell.classList.add("is-compact");
  return block(
    "Calendar",
    h("div", { class: "td-cal-head" }, h("button", { type: "button", class: "icon-btn", "aria-label": "Previous month", onclick: () => move(-1) }, icon("chevron-left")), h("b", { class: "td-cal-title" }, grid.label), h("button", { type: "button", class: "icon-btn", "aria-label": "Next month", onclick: () => move(1) }, icon("chevron-right")), h("span", { class: "grow" }), tv.month ? h("button", { type: "button", class: "btn-text", onclick: () => ((tv.month = null), (tv.day = null), draw()) }, "Today") : null),
    h("div", { class: "td-cal", role: "group", "aria-label": `Calendar, ${grid.label}` }, names.map((n) => h("span", { class: "td-dow", "aria-hidden": "true" }, n)), cells),
    picked ? (picked.length ? h("ul", { class: "td-tasks" }, picked.map(taskRow)) : h("p", { class: "muted" }, "Nothing due that day.")) : h("p", { class: "faint" }, tv.tasks.some((t) => t.due) ? "Click a day to see what's due." : "Tasks the Lead gives you with a due date show up here."),
  );
}

/** Widget sizes on Home: how wide each one is (in a 12-column grid). Kept in Settings. */
const SIZES = [
  ["s", "Small"],
  ["m", "Medium"],
  ["l", "Large"],
  ["full", "Full width"],
];
const DEFAULT_SIZE = { Calendar: "m", "Your tasks": "m", "What should I do now?": "s", "Morning note": "s", "Next step per project": "s", "Gentle reminders": "m", "Weekly review": "m" };
const sizeOf = (title) => state.settings.homeSizes?.[title] ?? DEFAULT_SIZE[title] ?? "m";

/** A Home widget: a title, a size menu, and its content. Drag its bottom-right corner to change its height (kept). */
const block = (title, ...children) => {
  const size = sizeOf(title);
  const picker = h("select", { class: "input td-size", "aria-label": `Size of ${title}` }, SIZES.map(([v, l]) => h("option", { value: v, selected: v === size ? true : null }, l)));
  picker.addEventListener("change", async () => {
    await saveSettings({ homeSizes: { ...(state.settings.homeSizes ?? {}), [title]: picker.value } });
    draw();
  });
  const height = state.settings.homeHeights?.[title];
  const el = h("section", { class: `td-block size-${size}`, "aria-label": title, "data-widget": title, style: height ? `height:${height}px` : null }, h("div", { class: "td-block-head" }, h("h2", { class: "td-h2" }, title), picker, height ? h("button", { type: "button", class: "btn-text td-auto", title: "Back to its natural height", onclick: () => saveHeight(title, null).then(draw) }, "Auto height") : null), ...children);
  heightWatch.observe(el);
  return el;
};

// A widget dragged taller or shorter (its bottom-right corner) keeps that height.
// The browser writes the new height on the element itself; it's saved once dragging stops.
let heightTimer = 0;
const heightWatch = new ResizeObserver((entries) => {
  clearTimeout(heightTimer);
  heightTimer = setTimeout(() => {
    for (const e of entries) {
      const el = e.target;
      const px = parseInt(el.style.height, 10);
      const title = el.dataset.widget;
      if (el.isConnected && px && px !== state.settings.homeHeights?.[title]) saveHeight(title, px);
    }
  }, 500);
});

function saveHeight(title, px) {
  const heights = { ...(state.settings.homeHeights ?? {}) };
  if (px) heights[title] = px;
  else delete heights[title];
  return saveSettings({ homeHeights: heights });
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
    return block("Your tasks", h("p", { class: "muted" }, tv.projects.length ? "Nothing waiting on you right now. When the Lead gives you a step (a call, a booking, a decision), it shows up here." : "No projects yet. Start one in the Workspace with one goal."), tv.projects.length ? null : h("button", { type: "button", class: "btn btn-primary", onclick: () => setMode("workspace") }, "Go to the Workspace"));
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
          ? [h("button", { type: "button", class: "btn btn-primary", onclick: () => (s.title.startsWith("Write down") ? viewEl.querySelector(".td-capture")?.focus() : setMode("workspace")) }, s.title.startsWith("Write down") ? "Go to the capture box" : "Go to the Workspace")]
          : [];
  const result = s ? h("div", { class: "td-pick", tabindex: "-1" }, h("p", {}, "Try this: ", h("b", {}, s.title)), h("p", { class: "faint" }, s.detail), h("div", { class: "td-task-btns" }, buttons)) : null;
  return block("What should I do now?", h("p", { class: "muted" }, "Say how much time and energy you have, and get one thing to do."), h("div", { class: "td-row" }, minutes, energy, h("button", { type: "button", class: "btn", onclick: pick }, "Pick one for me")), result);
}

// ---------- Projects and reminders ----------

function projectsBlock() {
  if (!tv.projects.length) return null;
  return block(
    "Next step per project",
    h("ul", { class: "td-projects" }, tv.projects.map((p) => h("li", {}, h("button", { type: "button", class: "td-proj", onclick: () => openWorkspaceProject(p.folder) }, h("b", {}, p.name), h("span", { class: "faint" }, nextStep(p)), icon("chevron-right"))))),
  );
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
  return block("Morning note", tv.morning ? body : h("p", { class: "muted" }, `A short plan for today from your tasks${modelId ? `, written by ${modelLabel(modelId)}` : ""}.`), h("div", { class: "td-row" }, h("button", { type: "button", class: "btn", disabled: modelId && !tv.morningBusy ? null : true, onclick: go }, tv.morning ? "Write a new one" : "Write my morning note")));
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
  const picker = h("select", { class: "input td-mini", "aria-label": "AI for the weekly review" }, models.map((m) => h("option", { value: m.id, selected: m.id === modelId ? true : null }, m.label)));
  picker.addEventListener("change", () => saveSettings({ weeklyModel: picker.value }).then(draw));
  const body = h("div", { class: "md td-review" });
  if (tv.review) body.innerHTML = renderMarkdown(tv.review.text);
  return block(
    "Weekly review",
    h("p", { class: "muted" }, "Once a week: what moved, what's stuck, and the three most important steps for next week."),
    h("div", { class: "td-row" }, picker, h("button", { type: "button", class: "btn", disabled: tv.busy || !modelId ? true : null, onclick: go }, "Run my weekly review")),
    tv.review ? body : null,
    tv.review?.queued?.length ? h("p", { class: "faint" }, `Suggested for your Brain (waiting for your OK): ${tv.review.queued.join(", ")}`) : null,
  );
}

function settingsRow() {
  const box = h("input", { type: "checkbox", checked: state.settings.todayFirst !== false ? true : null });
  box.addEventListener("change", () => saveSettings({ todayFirst: box.checked }));
  return h("label", { class: "td-setting faint" }, box, " Open Home when Roundtable starts");
}
