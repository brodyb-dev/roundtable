// workspaceView.js – the Workspace: a small AI team builds a project with you.
//
//   left:   01 Projects (each a real folder) and 02 Your table (the seats)
//   center: 03 the conversation with the table, a status line per seat, the message box
//   right:  Plan | Files | Preview | Run map
//
// The thinking lives in src/lib/workspace/ (tested with fake AIs). This file
// draws it and connects it to the real AIs, files and approval clicks.
// Matches the approved mockup (docs/REWORK_PLAN.md, "Visual direction").

import { h, icon, render, renderKeepingFocus, announce } from "./dom.js";
import { state, usableModels, setMode } from "../state.js";
import { send, findModel, modelLabel } from "../lib/providers/index.js";
import { renderMarkdown } from "./markdown.js";
import { infoDialog, confirmDialog } from "./focus.js";
import { showMessage } from "./banner.js";
import { projectIO } from "../lib/workspace/fs.js";
import { listProjects, createProject, loadProject, saveProject, filesFor, stopCommands } from "../lib/workspace/projects.js";
import { intake, runPlan, messageSeat } from "../lib/workspace/loop.js";
import { progressText } from "../lib/workspace/plan.js";
import { suggestSeating, seatBadge, canEditFiles, mentionedSeat, AGENT_TOOLS, SEAT_ROLES } from "../lib/workspace/seats.js";
import { rangeText, callCost, DEFAULT_LIMIT } from "../lib/workspace/costGuard.js";
import { DEFAULT_CAP } from "../lib/workspace/loop.js";
import { TEMPLATES } from "../lib/workspace/templates.js";
import { pushGate } from "../lib/workspace/gates.js";
import { notesFor, queueSuggestions, writeNote } from "../lib/brain/store.js";
import { showInBrain } from "./brainView.js";
import { isTauri } from "../lib/http.js";

let viewEl;
const ws = {
  projects: [],
  project: null, // the open project's record
  panel: "plan", // "plan" | "files" | "preview" | "run"
  files: [], // [[path, bytes, modified]]
  openFile: null, // { path, text }
  checkpoints: [],
  busy: false, // a step is running
  stop: false, // Stop was pressed
  waiting: new Map(), // approval card id -> resolve(boolean)
  live: null, // { seat, text } while an AI is answering
  draft: "",
  previewPage: null,
  controller: null, // aborts the AI answer being written (Stop)
};

export function initWorkspace(container) {
  viewEl = container;
}

/** Show the Workspace (called when the page opens). */
export async function renderWorkspace({ reload = true } = {}) {
  if (reload) {
    try {
      ws.projects = await listProjects();
    } catch (err) {
      ws.projects = [];
      showMessage(`Couldn't list your projects: ${err?.message ?? err}`);
    }
    if (ws.project) await refreshFiles();
  }
  draw();
}

// The three columns are made once and filled in separately. The right column is only
// redrawn when what it shows changed, so the Preview page isn't reloaded on every redraw.
let cols = null;
function columns() {
  if (cols && viewEl.contains(cols.root)) return cols;
  const left = h("aside", { class: "ws-col ws-left", "aria-label": "Projects and your table" });
  const center = h("section", { class: "ws-col ws-center" });
  const right = h("section", { class: "ws-col ws-right", "aria-label": "Project panel" });
  cols = { root: h("div", { class: "ws" }, left, center, right), left, center, right, key: null };
  render(viewEl, cols.root);
  return cols;
}

/**
 * What the right column shows, as text: when it's the same, the column is left alone.
 * Each tab has its own key, so (for example) the Preview only reloads when the files change.
 */
function panelKey(p) {
  const run = p.run;
  const tasks = run?.plan?.tasks?.map((t) => [t.state, t.round, t.lastReview?.map((c) => c.pass)]);
  const byTab = {
    plan: [ws.busy, p.limit, p.cap, p.spentTotal, p.checks, run?.status, run?.spent, run?.limit, tasks],
    files: [ws.busy, ws.files, ws.checkpoints.map((c) => c[0]), ws.openFile?.path, ws.openFile?.text, p.undone],
    preview: [ws.files, ws.previewPage, ws.previewBump],
    run: [run?.status, run?.taskIndex, run?.cap, tasks],
  };
  return JSON.stringify([p.folder, ws.panel, byTab[ws.panel]]);
}

function draw() {
  if (!viewEl) return;
  const p = ws.project;
  const c = columns();
  const old = c.center.querySelector(".ws-msgs");
  const atBottom = !old || old.scrollHeight - old.scrollTop - old.clientHeight < 60;
  c.root.classList.toggle("no-right", !p);
  renderKeepingFocus(c.left, projectList(), p ? seatList(p) : null);
  c.center.setAttribute("aria-label", p ? `Conversation: ${p.name}` : "Workspace");
  renderKeepingFocus(c.center, p ? conversation(p) : welcome());
  c.right.hidden = !p;
  const key = p ? panelKey(p) : null;
  if (p && key !== c.key) renderKeepingFocus(c.right, projectPanel(p));
  c.key = key;
  const list = c.center.querySelector(".ws-msgs");
  if (list && atBottom) list.scrollTop = list.scrollHeight;
}

const strip = (num, title, end = null) => h("div", { class: "ws-strip" }, h("span", { class: "ws-num" }, num), h("span", { class: "ws-strip-title" }, title), h("span", { class: "grow" }), end);

// ---------- 01 Projects ----------

function projectList() {
  const rows = ws.projects.map((pr) =>
    h(
      "button",
      { type: "button", class: `ws-proj${ws.project?.folder === pr.folder ? " is-on" : ""}`, "aria-current": ws.project?.folder === pr.folder ? "true" : null, onclick: () => openProject(pr.folder) },
      h("span", { class: "ws-proj-name" }, pr.name),
      h("span", { class: `ws-proj-status s-${pr.status.toLowerCase().replace(/\s+/g, "-")}` }, pr.status.toUpperCase()),
    ),
  );
  return h(
    "div",
    { class: "ws-block" },
    strip("01", "Projects", isTauri() ? h("button", { type: "button", class: "btn-text", onclick: () => projectIO().openFolder(""), title: "Open Documents\\Round Table Projects" }, "Open folder") : null),
    h("div", { class: "ws-projs" }, rows.length ? rows : h("p", { class: "ws-empty" }, "No projects yet."), h("button", { type: "button", class: "ws-proj ws-proj-new", onclick: newProjectDialog }, icon("plus"), "New project")),
  );
}

async function openProject(folder) {
  if (ws.busy) {
    if (ws.project?.folder !== folder) showMessage("The table is still working on this project. Press Stop (or wait for it to finish) before opening another one.");
    return;
  }
  try {
    ws.project = await loadProject(folder);
  } catch (err) {
    return showMessage(err?.message ?? String(err));
  }
  ws.openFile = null;
  ws.panel = "plan";
  await refreshFiles();
  draw();
}

async function refreshFiles() {
  if (!ws.project) return;
  try {
    ws.files = await projectIO().listFiles(ws.project.folder);
    ws.checkpoints = await projectIO().listCheckpoints(ws.project.folder);
  } catch {
    ws.files = [];
    ws.checkpoints = [];
  }
}

function newProjectDialog() {
  const name = h("input", { class: "input", type: "text", placeholder: "e.g. Bakery website", "aria-label": "Project name" });
  const kinds = h(
    "div",
    { class: "ws-kinds", role: "radiogroup", "aria-label": "Start from a template" },
    TEMPLATES.map((t, i) =>
      h(
        "label",
        { class: "ws-kind" },
        h("input", { type: "radio", name: "ws-kind", value: t.id, checked: i === 0 }),
        h("span", { class: "ws-kind-text" }, h("b", {}, t.name), h("span", { class: "faint" }, t.brief), h("span", { class: "faint" }, `${t.checks.length} done checks`)),
      ),
    ),
  );
  const goal = h("textarea", { class: "input ws-goal", rows: 5, placeholder: "What should the table make? The more you say, the fewer questions the Lead asks.", "aria-label": "Goal" });
  const error = h("p", { class: "saw-save-error", role: "alert", hidden: true });
  const make = h("button", { type: "button", class: "btn btn-primary" }, "Make project");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({
    title: "New project",
    content: h(
      "div",
      { class: "ws-new" },
      h("p", { class: "muted" }, "Makes a real folder in Documents\\Round Table Projects with starter files, and a notes folder in the Brain. The table plans first; nothing is spent until you press Run."),
      h("label", { class: "field-label" }, "Name", name),
      kinds,
      h("label", { class: "field-label" }, "Goal", goal),
      error,
    ),
    actions: [make, cancel],
  });
  setTimeout(() => name.focus(), 0);
  cancel.addEventListener("click", () => close());
  make.addEventListener("click", async () => {
    if (!name.value.trim()) return name.focus();
    make.disabled = true;
    try {
      const kind = kinds.querySelector("input:checked")?.value ?? "blank";
      const { seats } = suggestSeating(usableModels());
      const project = await createProject({ name: name.value, kind, goal: goal.value, seats, writeBrainNote: (path, text) => writeNote(path, text, { seat: "You", approver: "you", action: "create" }) });
      close();
      ws.projects = await listProjects();
      await openProject(project.folder);
      announce(`Made the project ${project.name}`);
    } catch (err) {
      make.disabled = false;
      error.hidden = false;
      error.textContent = err?.message ?? String(err);
    }
  });
}

// ---------- 02 Your table ----------

function seatList(p) {
  const models = usableModels();
  const run = p.run;
  const cards = p.seats.map((seat) => {
    const model = findModel(seat.modelId);
    const select = h(
      "select",
      { class: "input ws-seat-model", "aria-label": `AI in the ${seat.name} seat`, disabled: ws.busy ? true : null },
      h("option", { value: "" }, "No AI"),
      models.map((m) => h("option", { value: m.id, selected: m.id === seat.modelId ? true : null }, m.label)),
    );
    select.addEventListener("change", async () => {
      seat.modelId = select.value || null;
      await saveProject(p);
      draw();
    });
    const task = currentTask(run, seat.role);
    const badge = seatBadge(seat, model);
    return h(
      "div",
      { class: "ws-seat", style: `--seat:${seat.color ?? "#7aa7ff"}` },
      h("div", { class: "ws-seat-head" }, h("span", { class: "ws-seat-dot", "aria-hidden": "true" }), h("span", { class: "ws-seat-name" }, seat.name), h("span", { class: "ws-seat-role" }, seat.role.toUpperCase())),
      select,
      h("span", { class: `ws-chip${badge.startsWith("Chat only") ? " is-warn" : ""}` }, badge),
      h("span", { class: "ws-seat-task" }, task ?? SEAT_ROLES.find((r) => r.role === seat.role)?.job ?? ""),
      h("span", { class: "ws-bar", "aria-hidden": "true" }, h("span", { style: `width:${seatProgress(run, seat.role)}%` })),
    );
  });
  const suggestion = suggestSeating(models);
  return h(
    "div",
    { class: "ws-block" },
    strip("02", "Your table", h("span", { class: "faint" }, `${p.seats.filter((s) => s.modelId).length} seats`)),
    h("div", { class: "ws-seats" }, cards),
    h(
      "div",
      { class: "ws-suggest" },
      h("p", { class: "faint" }, suggestion.reason),
      h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, onclick: async () => {
        for (const s of p.seats) s.modelId = suggestion.seats.find((x) => x.role === s.role)?.modelId ?? s.modelId;
        await saveProject(p);
        draw();
        announce("Seated the table as suggested");
      } }, "Use suggested seating"),
    ),
  );
}

/** What a seat is doing now, in one line (for its card and the status strip). */
function currentTask(run, role) {
  if (!run?.plan) return run?.status === "planning" && role === "lead" ? "Planning..." : null;
  const t = run.plan.tasks[run.taskIndex];
  if (run.status !== "running" || !t) return role === "lead" && run.status === "done" ? "Summed up" : null;
  if (t.state === "working" && t.seat === role) return `Working on task ${t.n}: ${t.title}`;
  if (t.state === "review" && role === "reviewer") return `Checking task ${t.n} (round ${t.round + 1} of ${run.cap})`;
  if (role === "lead") return "Watching";
  return null;
}

function seatProgress(run, role) {
  if (!run?.plan) return 0;
  const mine = run.plan.tasks.filter((t) => t.seat === role || role === "reviewer" || role === "lead");
  if (!mine.length) return 0;
  return Math.round((100 * mine.filter((t) => t.state === "passed").length) / mine.length);
}

// ---------- 03 Conversation ----------

function welcome() {
  return h(
    "div",
    { class: "ws-welcome" },
    h("h2", {}, "Build something with your AI team"),
    h("p", { class: "muted" }, "Pick a project on the left, or start a new one. A Lead plans the work, a Builder makes the files, a Reviewer checks each task against its done checks, and you approve anything that deletes, installs or leaves this PC."),
    h("button", { type: "button", class: "btn btn-primary", onclick: newProjectDialog }, icon("plus"), "New project"),
    !usableModels().length ? h("p", { class: "ws-warn" }, "No AI is set up yet. ", h("button", { type: "button", class: "btn-text", onclick: () => setMode("settings", { settingsSection: "models" }) }, "Add an AI"), " first.") : null,
  );
}

function statusText(run) {
  if (!run) return "Ready";
  return { planning: "Planning", questions: "The Lead has questions", ready: "Plan ready: waiting for you", running: `Working: task ${Math.min(run.taskIndex + 1, run.plan?.tasks.length ?? 1)} of ${run.plan?.tasks.length ?? 1}`, paused: "Paused", stopped: "Stopped", stuck: "Needs you", done: "Done", idle: "Ready" }[run.status] ?? "Ready";
}

function conversation(p) {
  const run = p.run;
  const msgs = p.messages.map((m) => messageView(p, m));
  if (ws.live) msgs.push(h("div", { class: "ws-msg is-live", style: `--seat:${seatColor(p, ws.live.role)}` }, h("div", { class: "ws-msg-who" }, h("b", {}, ws.live.seat), " · ", modelLabel(ws.live.modelId), " · writing..."), h("div", { class: "ws-msg-text md", "aria-busy": "true" }, liveText(ws.live.text))));
  // While an AI writes, only this bubble changes (updateLive), so the page stays light on slow PCs.
  msgs.unshift(h("div", { class: "ws-goalbox" }, h("span", { class: "ws-mono faint" }, "GOAL"), h("p", {}, p.goal || "Tell the table what to make: type it below.")));
  return h(
    "div",
    { class: "ws-conv" },
    strip("03", p.name, h("span", { class: `ws-state st-${run?.status ?? "idle"}` }, statusText(run))),
    h("div", { class: "ws-msgs", role: "log", "aria-live": "polite", "aria-busy": ws.live ? "true" : null }, msgs, actionBar(p)),
    statusStrip(p),
    composer(p),
  );
}

const liveHtml = (text) => renderMarkdown(String(text ?? "").replace(/<rt-file\s+path="([^"]+)"[\s\S]*?(<\/rt-file>|$)/g, "[writing $1]"));

function liveText(text) {
  const el = h("div");
  el.innerHTML = liveHtml(text);
  return el;
}

/** New words from the AI: update only the live bubble (no full redraw). */
let liveTimer = 0;
function updateLive() {
  if (liveTimer) return;
  liveTimer = setTimeout(() => {
    liveTimer = 0;
    if (!ws.live) return; // the answer already finished
    const box = viewEl?.querySelector(".ws-msg.is-live .ws-msg-text");
    if (!box) return draw(); // the bubble isn't on screen yet
    const list = viewEl.querySelector(".ws-msgs");
    const atBottom = list && list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    box.innerHTML = liveHtml(ws.live?.text);
    if (list && atBottom) list.scrollTop = list.scrollHeight;
  }, 150);
}

const seatColor = (p, role) => p.seats.find((s) => s.role === role)?.color ?? "#8a92a0";

function messageView(p, m) {
  if (m.from === "you") return h("div", { class: "ws-msg is-you" }, h("div", { class: "ws-msg-text" }, m.text));
  if (m.kind === "approval") return approvalCard(m);
  const who = m.from === "app" ? h("b", {}, "Roundtable") : [h("b", {}, m.seat ?? m.from), m.modelId ? ` · ${modelLabel(m.modelId)}` : "", m.round ? ` · round ${m.round} of ${p.run?.cap ?? 3}` : ""];
  const body = h("div", { class: "ws-msg-text md" });
  body.innerHTML = renderMarkdown(m.text ?? "");
  return h(
    "div",
    { class: `ws-msg k-${m.kind ?? "chat"}${m.from === "app" ? " is-app" : ""}`, style: `--seat:${seatColor(p, m.from)}` },
    h("div", { class: "ws-msg-who" }, who, m.cost ? h("span", { class: "faint" }, ` · $${m.cost.toFixed(3)}`) : null),
    body,
    m.checks ? h("ul", { class: "ws-checks" }, m.checks.map((c) => h("li", {}, h("span", { class: c.pass ? "ws-pass" : "ws-fail" }, c.pass ? "PASS" : "FAIL"), ` ${c.check}`, c.why ? h("span", { class: "faint" }, ` · ${c.why}`) : null))) : null,
    m.chips?.length ? h("div", { class: "ws-chips" }, h("span", { class: "faint" }, "From your Brain:"), m.chips.map((c) => h("button", { type: "button", class: "ws-brainchip", onclick: () => showInBrain({ path: c, view: "note" }) }, c))) : null,
    m.brainQueued?.length ? h("p", { class: "faint" }, `Suggested for your Brain (waiting for your OK on the Brain page): ${m.brainQueued.join(", ")}`) : null,
  );
}

function approvalCard(m) {
  const g = m.gate;
  const resolve = ws.waiting.get(m.id);
  const decide = (ok) => {
    ws.waiting.delete(m.id);
    resolve?.(ok);
  };
  const state = g.state === "waiting" && !resolve ? "expired" : g.state;
  return h(
    "div",
    { class: `ws-approval is-${state}`, role: "group", "aria-label": "Needs your OK" },
    h("div", { class: "ws-approval-head" }, h("span", { class: "ws-mono" }, state === "waiting" ? "NEEDS YOUR OK" : state === "approved" ? "APPROVED" : state === "rejected" ? "REJECTED" : "NOT ANSWERED"), h("span", { class: "faint" }, g.kind)),
    h("div", { class: "ws-approval-title" }, g.title),
    h("p", { class: "faint" }, g.detail),
    state === "waiting" ? h("div", { class: "ws-approval-btns" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => decide(true) }, "Approve"), h("button", { type: "button", class: "btn", onclick: () => decide(false) }, "Reject")) : null,
  );
}

/** The buttons under the conversation for the run's state: Run, Continue, Try again, Stop. */
function actionBar(p) {
  const run = p.run;
  if (ws.busy) return h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn", onclick: stopNow }, icon("stop"), "Stop"));
  if (!run || ["idle", "done"].includes(run.status)) {
    if (!p.goal) return null;
    const lead = p.seats.find((s) => s.role === "lead");
    const cost = callCost(lead?.modelId, "x".repeat(6000 + p.goal.length), "plan");
    return h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => step(() => intake(p, deps(p))) }, run?.status === "done" ? "Plan the next step" : "Plan it"), h("span", { class: "faint" }, `The Lead plans first: about ${cost === null ? "an unknown amount" : cost < 0.01 ? "under $0.01" : `$${cost.toFixed(2)}`}. Nothing else runs until you press Run.`));
  }
  if (run.status === "ready") {
    return h(
      "div",
      { class: "ws-plan-card" },
      h("div", { class: "ws-plan-head" }, h("b", {}, `Plan: ${run.plan.tasks.length} ${run.plan.tasks.length === 1 ? "task" : "tasks"}`), h("span", { class: "faint" }, `Estimated ${rangeText(run.estimate ?? { low: 0, high: 0 })} · stops at $${run.limit.toFixed(2)} to ask${run.estimate?.unknown ? " (AIs with no known price aren't counted toward the limit)" : ""}`)),
      h("ol", { class: "ws-plan-tasks" }, run.plan.tasks.map((t) => h("li", {}, h("b", {}, t.title), h("span", { class: "faint" }, ` · ${p.seats.find((s) => s.role === t.seat)?.name ?? t.seat}`), h("ul", {}, t.checks.map((c) => h("li", { class: "faint" }, c)))))),
      h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => step(() => runPlan(p, deps(p))) }, "Run"), h("button", { type: "button", class: "btn", onclick: () => step(() => intake(p, deps(p))) }, "Plan again")),
    );
  }
  if (["paused", "stopped"].includes(run.status)) return h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => step(() => runPlan(p, deps(p))) }, "Continue"), h("button", { type: "button", class: "btn", onclick: () => step(() => intake(p, deps(p))) }, "Plan again"));
  if (run.status === "stuck") return h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => step(() => runPlan(p, deps(p))) }, "Try again"), h("button", { type: "button", class: "btn", onclick: () => step(() => intake(p, deps(p))) }, "Plan again"));
  return null;
}

function statusStrip(p) {
  const lines = p.seats.filter((s) => s.modelId).map((s) => {
    const t = currentTask(p.run, s.role);
    return h("span", { class: "ws-status-line", style: `--seat:${s.color}` }, h("b", {}, `${s.name}:`), ` ${t ? t.replace(/^Working on /, "") : ws.busy ? "waiting" : "ready"}`);
  });
  return lines.length ? h("div", { class: "ws-status", "aria-label": "What each seat is doing" }, lines) : null;
}

function composer(p) {
  const questions = p.run?.status === "questions";
  const box = h("textarea", {
    class: "input ws-input",
    rows: 2,
    placeholder: questions ? "Answer the Lead's questions" : "Talk to the table, or @Builder (or another seat) to talk to one seat",
    "aria-label": "Message the table",
    disabled: ws.busy ? true : null,
  });
  box.value = ws.draft;
  box.addEventListener("input", () => (ws.draft = box.value));
  const sendIt = () => {
    const text = box.value.trim();
    if (!text || ws.busy) return;
    ws.draft = "";
    const mention = mentionedSeat(text, p.seats);
    if (mention) return step(() => messageSeat(p, deps(p), mention.seat, mention.text));
    if (questions) {
      p.messages.push({ id: `y${Date.now()}`, from: "you", kind: "answers", text, at: new Date().toISOString() });
      return step(() => intake(p, deps(p), { answers: text }));
    }
    // A new request: it becomes the goal for the next plan.
    if (p.run?.plan && ["ready", "paused", "stopped", "stuck"].includes(p.run.status)) {
      return confirmDialog({ title: "Start a new plan?", message: "This replaces the current plan with a new one for this request. Files the table already made are kept. To talk to one seat without replanning, start the message with @Builder (or another seat's name).", confirmLabel: "New plan" }).then((ok) => {
        if (!ok) return (ws.draft = text), draw();
        p.messages.push({ id: `y${Date.now()}`, from: "you", kind: "goal", text, at: new Date().toISOString() });
        p.goal = `${p.goal}\n\nNext request: ${text}`;
        return step(() => intake(p, deps(p)));
      });
    }
    p.messages.push({ id: `y${Date.now()}`, from: "you", kind: "goal", text, at: new Date().toISOString() });
    p.goal = p.goal && p.run?.status === "done" ? `${p.goal}\n\nNext request: ${text}` : text;
    if (p.run?.status === "done") p.run = { ...p.run, status: "idle", plan: null, taskIndex: 0, spent: 0, results: [] };
    return step(() => intake(p, deps(p)));
  };
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendIt();
    }
  });
  return h("div", { class: "ws-composer" }, box, h("button", { type: "button", class: "btn btn-primary", disabled: ws.busy ? true : null, onclick: sendIt }, icon("send"), "Send"));
}

// ---------- Running steps ----------

/** Stop: end the AI's answer and any command now, and answer waiting cards with "no". */
function stopNow() {
  ws.stop = true;
  ws.controller?.abort();
  stopCommands();
  for (const [id, resolve] of ws.waiting) {
    ws.waiting.delete(id);
    resolve(false);
  }
  announce("Stopping");
}

/** Run one loop step (plan, run, a message), keeping the screen up to date. */
async function step(fn) {
  if (ws.busy) return;
  ws.busy = true;
  ws.stop = false;
  ws.controller = new AbortController();
  draw();
  try {
    await fn();
  } catch (err) {
    showMessage(err?.message ?? String(err));
  } finally {
    ws.busy = false;
    ws.live = null;
    ws.controller = null;
    await refreshFiles();
    ws.projects = await listProjects().catch(() => ws.projects);
    draw();
  }
}

let drawTimer = 0;
function drawSoon() {
  if (drawTimer) return;
  drawTimer = setTimeout(() => ((drawTimer = 0), draw()), 120);
}

/** What the run loop needs from the outside world, for this project. */
function deps(p) {
  return {
    ask: async ({ seat, modelId, system, prompt, kind }) => {
      ws.live = { seat: seat.name, role: seat.role, modelId, text: "" };
      drawSoon();
      try {
        const res = await send({ modelId, system, messages: [{ role: "user", content: prompt }], kind: "agent", signal: ws.controller?.signal, onToken: (t) => ((ws.live.text += t), updateLive()) });
        return { text: res.text, costUsd: res.costUsd ?? 0 };
      } finally {
        ws.live = null;
      }
    },
    runAgent: async ({ seat, modelId, prompt }) => {
      ws.live = { seat: seat.name, role: seat.role, modelId, text: "" };
      drawSoon();
      try {
        const res = await send({ modelId, messages: [{ role: "user", content: prompt }], kind: "agent", agentFolder: p.folder, signal: ws.controller?.signal, onToken: (t) => ((ws.live.text += t), updateLive()) });
        return { text: res.text, costUsd: res.costUsd ?? 0 };
      } finally {
        ws.live = null;
      }
    },
    isAgent: (id) => {
      const m = findModel(id);
      return m?.provider === "cli" && AGENT_TOOLS.includes(m.tool);
    },
    canEdit: (id) => canEditFiles(findModel(id)),
    files: filesFor(p.folder),
    approve: (gate) =>
      new Promise((resolve) => {
        if (ws.stop) return resolve(false); // Stop was pressed: nothing new happens
        const card = p.messages.findLast((m) => m.gate === gate);
        ws.waiting.set(card?.id, resolve);
        draw();
        announce(`Needs your OK: ${gate.title}`);
      }),
    notes: (q) => notesFor(q),
    queueSuggestions,
    save: (proj) => saveProject(proj),
    emit: (ev) => {
      if (ev.type === "message" && ["work", "chat"].includes(ev.message.kind)) refreshFiles().then(drawSoon);
      drawSoon();
    },
    stopped: () => ws.stop,
    labelOf: modelLabel,
  };
}

// ---------- Right panel: Plan | Files | Preview | Run map ----------

function projectPanel(p) {
  const tab = (id, label) => h("button", { type: "button", role: "tab", class: `ws-tab${ws.panel === id ? " is-on" : ""}`, "aria-selected": String(ws.panel === id), onclick: () => ((ws.panel = id), draw()) }, label);
  const body = { plan: planTab, files: filesTab, preview: previewTab, run: runMapTab }[ws.panel](p);
  return h("div", { class: "ws-panel" }, h("div", { class: "ws-tabs", role: "tablist", "aria-label": "Project panel" }, tab("plan", "Plan"), tab("files", "Files"), tab("preview", "Preview"), tab("run", "Run map")), h("div", { class: "ws-panel-body", role: "tabpanel" }, body));
}

/** The project's run settings: when to stop and ask about money, and how many review rounds. */
function runSettings(p) {
  const limit = h("input", { class: "input ws-num-input", type: "number", min: "0.05", step: "0.05", value: String(p.limit ?? DEFAULT_LIMIT), "aria-label": "Stop to ask when a run would cost more than this many dollars", disabled: ws.busy ? true : null });
  limit.addEventListener("change", async () => {
    const v = Number(limit.value);
    p.limit = Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : DEFAULT_LIMIT;
    await saveProject(p);
    draw();
  });
  const cap = h("select", { class: "input ws-num-input", "aria-label": "Review rounds before the table stops and asks you", disabled: ws.busy ? true : null }, [1, 2, 3, 4, 5].map((n) => h("option", { value: String(n), selected: n === (p.cap ?? DEFAULT_CAP) ? true : null }, String(n))));
  cap.addEventListener("change", async () => {
    p.cap = Number(cap.value);
    await saveProject(p);
    draw();
  });
  return h(
    "div",
    { class: "ws-pad ws-run-settings" },
    h("label", {}, "Stop and ask past $", limit, h("span", { class: "faint" }, " per run")),
    h("label", {}, "Review rounds per task: ", cap),
    h("p", { class: "faint" }, "The limit applies to the next plan and to each Continue; rounds apply to the next plan. Local AIs and your subscription plans cost nothing here; AIs with no known price aren't counted."),
  );
}

function planTab(p) {
  const tasks = p.run?.plan?.tasks ?? [];
  if (!tasks.length) {
    return [strip("04", "Pipeline"), h("div", { class: "ws-pad" }, h("p", { class: "faint" }, "No plan yet. The Lead writes one when you press Plan it."), p.checks?.length ? [h("p", {}, h("b", {}, "Project done checks")), h("ul", { class: "ws-plain" }, p.checks.map((c) => h("li", {}, c)))] : null), runSettings(p)];
  }
  return [
    strip("04", "Pipeline", h("span", { class: "faint" }, progressText(tasks))),
    h(
      "div",
      { class: "ws-pad ws-pipeline" },
      tasks.map((t) =>
        h(
          "details",
          { class: `ws-task t-${t.state}`, open: t.state !== "passed" && t.state !== "todo" ? true : null },
          h("summary", {}, h("span", { class: "ws-mono ws-task-state" }, { todo: "TO DO", working: "WORKING", review: "REVIEW", passed: "PASSED", failed: "FAILED" }[t.state] ?? t.state), ` ${t.n}. ${t.title}`),
          h("ul", { class: "ws-checks" }, t.checks.map((c, i) => {
            const r = t.lastReview?.[i];
            return h("li", {}, r ? h("span", { class: r.pass ? "ws-pass" : "ws-fail" }, r.pass ? "PASS" : "FAIL") : h("span", { class: "ws-mono faint" }, "----"), ` ${c}`);
          })),
          t.round ? h("p", { class: "faint" }, `Round ${t.round} of ${p.run.cap}`) : null,
        ),
      ),
      p.run?.spent ? h("p", { class: "faint" }, `This run: $${p.run.spent.toFixed(3)} of a $${p.run.limit.toFixed(2)} limit. All runs: $${(p.spentTotal ?? 0).toFixed(3)}.`) : null,
    ),
    runSettings(p),
  ];
}

function filesTab(p) {
  const io = projectIO();
  const list = ws.files.length
    ? h("ul", { class: "ws-files" }, ws.files.map(([path, bytes]) => h("li", {}, h("button", { type: "button", class: `ws-file${ws.openFile?.path === path ? " is-on" : ""}`, onclick: () => openFile(p, path) }, path, h("span", { class: "faint" }, ` ${formatBytes(bytes)}`)))))
    : h("p", { class: "faint ws-pad" }, "No files yet.");
  const viewer = ws.openFile
    ? h("div", { class: "ws-viewer" }, h("div", { class: "ws-viewer-head" }, h("b", {}, ws.openFile.path), h("span", { class: "faint" }, " · read only")), h("pre", { class: "ws-code" }, ws.openFile.text.split("\n").map((line, i) => h("span", { class: "ws-line" }, h("span", { class: "ws-ln", "aria-hidden": "true" }, String(i + 1)), line, "\n"))))
    : null;
  // "Undo last change" steps back through the table's changes (not through earlier Undos).
  const undoable = ws.checkpoints.filter(([id, label]) => !label.startsWith("Undo of:") && !(p.undone ?? []).includes(id));
  const undo = async () => {
    const last = undoable[0];
    if (!last) return;
    const ok = await confirmDialog({ title: "Undo the last change?", message: `Puts the files back as they were before "${last[1]}" (${last[2]} ${last[2] === 1 ? "file" : "files"}).`, confirmLabel: "Undo" });
    if (!ok) return;
    step(async () => {
      if (await restore(p, last[0])) {
        p.undone = [...(p.undone ?? []), last[0]].slice(-100);
        await saveProject(p);
      }
    });
  };
  return [
    strip("05", "Files", h("span", { class: "faint" }, `${ws.files.length}`)),
    h(
      "div",
      { class: "ws-pad ws-file-tools" },
      h("button", { type: "button", class: "btn", disabled: !undoable.length || ws.busy ? true : null, onclick: undo }, "Undo last change"),
      h("button", { type: "button", class: "btn", disabled: !ws.checkpoints.length ? true : null, onclick: () => timelineDialog(p) }, `Checkpoints (${ws.checkpoints.length})`),
      isTauri() ? h("button", { type: "button", class: "btn", onclick: () => io.openFolder(p.folder) }, icon("folder"), "Open folder") : null,
      h("button", { type: "button", class: "btn", onclick: () => exportZip(p) }, "Export as zip"),
      h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, onclick: () => pushDialog(p) }, "Push to GitHub"),
    ),
    list,
    viewer,
  ];
}

async function openFile(p, path) {
  try {
    ws.openFile = { path, text: await projectIO().readFile(p.folder, path) };
  } catch (err) {
    ws.openFile = { path, text: err?.message ?? String(err) };
  }
  draw();
}

async function restore(p, id) {
  try {
    const changed = await projectIO().restoreCheckpoint(p.folder, id);
    p.messages.push({ id: `u${Date.now()}`, from: "app", kind: "note", text: `Undone: ${changed.length ? changed.join(", ") : "no files"} put back. (The files as they were just before are saved as a checkpoint too, under Checkpoints.)`, at: new Date().toISOString() });
    await saveProject(p);
    ws.openFile = null;
    await refreshFiles();
    draw();
    announce("Undone");
    return true;
  } catch (err) {
    showMessage(err?.message ?? String(err));
    return false;
  }
}

function timelineDialog(p) {
  const rows = ws.checkpoints.map(([id, label, count]) => {
    const when = /^\d{13}$/.test(id) ? new Date(Number(id)).toLocaleString() : "";
    return h("li", { class: "ws-cp" }, h("span", {}, h("b", {}, label), h("span", { class: "faint" }, ` · ${count} ${count === 1 ? "file" : "files"}${when ? ` · ${when}` : ""}`)), h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, onclick: async () => {
      const ok = await confirmDialog({ title: "Go back to this checkpoint?", message: `Puts back the files as they were before "${label}". Later changes to those files are undone.`, confirmLabel: "Go back" });
      if (!ok) return;
      close();
      step(async () => {
        if (await restore(p, id)) {
          // This change and every later one count as undone, so "Undo last change" keeps going back.
          const later = ws.checkpoints.filter(([cid]) => cid.length > id.length || (cid.length === id.length && cid >= id)).map(([cid]) => cid);
          p.undone = [...new Set([...(p.undone ?? []), ...later])].slice(-100);
          await saveProject(p);
        }
      });
    } }, "Go back"));
  });
  const close = infoDialog({ title: "Checkpoints", content: h("div", {}, h("p", { class: "muted" }, "Taken before every change the table made. Newest first."), h("ul", { class: "ws-plain" }, rows)), actions: [h("button", { type: "button", class: "btn", onclick: () => close() }, "Close")] });
}

async function exportZip(p) {
  try {
    const path = await projectIO().exportZip(p.folder);
    showMessage(`Saved ${path}`);
  } catch (err) {
    showMessage(err?.message ?? String(err));
  }
}

/** Push to GitHub: asks for the repository address, shows what will happen, and runs git only after Approve. */
function pushDialog(p) {
  const url = h("input", { class: "input", type: "url", placeholder: "https://github.com/you/your-repo.git", "aria-label": "GitHub repository address" });
  const error = h("p", { class: "saw-save-error", role: "alert", hidden: true });
  const go = h("button", { type: "button", class: "btn btn-primary" }, "Next");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({
    title: "Push to GitHub",
    content: h("div", { class: "ws-new" }, h("p", { class: "muted" }, "Make an empty repository on github.com first (private if you like), then paste its address. Git must be installed; it signs in to GitHub itself the first time."), url, error),
    actions: [go, cancel],
  });
  cancel.addEventListener("click", () => close());
  go.addEventListener("click", async () => {
    const remote = url.value.trim();
    if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(\.git)?$/.test(remote)) {
      error.hidden = false;
      error.textContent = "That doesn't look like a GitHub address (https://github.com/name/repo).";
      return;
    }
    close();
    const gate = pushGate(remote);
    const ok = await confirmDialog({ title: gate.title, message: gate.detail, confirmLabel: "Approve and push" });
    if (!ok) return announce("Not pushed");
    step(async () => {
      const files = filesFor(p.folder);
      // Roundtable's own data (.roundtable: the conversation) and big tool folders are never sent.
      const steps = [["init"], ["add", "-A", "--", ".", ":(exclude).roundtable", ":(exclude)node_modules", ":(exclude).venv", ":(exclude)venv", ":(exclude)__pycache__"], ["commit", "-m", `Roundtable: ${p.name}`, "--allow-empty"], ["push", remote, "HEAD:main"]];
      const out = [];
      for (const args of steps) {
        const [code, text] = await files.run("git", args);
        const shown = args.filter((a, i) => !(a === "-c" || args[i - 1] === "-c"));
        out.push(`git ${shown.join(" ")} -> ${code === 0 ? "OK" : `exit code ${code}`}${text.trim() ? `\n${text.trim().slice(0, 600)}` : ""}`);
        if (code !== 0) {
          if (/fetch first|non-fast-forward|rejected/i.test(text)) out.push("GitHub already has different history in that repository. Push to a new, empty repository instead (make one on github.com without a README), or ask someone who knows Git to merge them.");
          else if (/user\.(name|email)|tell me who you are/i.test(text)) out.push("Git needs your name and email once. In a terminal, run: git config --global user.name \"Your Name\" and git config --global user.email you@example.com, then press Push again.");
          break;
        }
      }
      p.messages.push({ id: `g${Date.now()}`, from: "app", kind: "note", text: `Push to GitHub (approved by you):\n\n\`\`\`\n${out.join("\n\n")}\n\`\`\``, at: new Date().toISOString() });
      await saveProject(p);
    });
  });
  setTimeout(() => url.focus(), 0);
}

function previewTab(p) {
  const pages = ws.files.map(([path]) => path).filter((x) => /\.html?$/i.test(x));
  if (!pages.length) return [strip("06", "Preview"), h("p", { class: "faint ws-pad" }, "Nothing to preview yet. Pages (.html files) show here once the Builder makes them. For a Python script, ask @Builder to run it.")];
  const current = ws.previewPage && pages.includes(ws.previewPage) ? ws.previewPage : pages.includes("index.html") ? "index.html" : pages[0];
  const url = projectIO().previewUrl(p.folder, current);
  const frame = h("iframe", { class: "ws-preview", title: `Preview of ${current}`, sandbox: "allow-scripts allow-forms", ...(url ? { src: `${url}?t=${Date.now()}` } : {}) });
  if (!url) {
    // Browser preview of the app: show the page's own text in a locked-down frame.
    projectIO()
      .readFile(p.folder, current)
      .then((text) => (frame.srcdoc = text))
      .catch(() => {});
  }
  return [strip("06", "Preview", h("button", { type: "button", class: "btn-text", onclick: () => ((ws.previewBump = (ws.previewBump ?? 0) + 1), draw()) }, "Reload")), h("div", { class: "ws-pad ws-preview-tools" }, previewPicker(pages, current)), frame];
}

function previewPicker(pages, current) {
  const picker = h("select", { class: "input", "aria-label": "Page to preview" }, pages.map((x) => h("option", { value: x, selected: x === current ? true : null }, x)));
  picker.addEventListener("change", () => ((ws.previewPage = picker.value), draw()));
  return picker;
}

function runMapTab(p) {
  const run = p.run;
  const tasks = run?.plan?.tasks ?? [];
  const node = (label, sub, cls = "") => h("div", { class: `ws-node ${cls}` }, h("b", {}, label), sub ? h("span", { class: "faint" }, sub) : null);
  const arrow = (on) => h("div", { class: `ws-arrow${on ? " is-on" : ""}`, "aria-hidden": "true" });
  const working = run?.status === "running" ? tasks[run.taskIndex] : null;
  const items = [node("Lead", run?.plan ? "planned the tasks" : run?.status === "planning" ? "planning..." : "plans and routes", "n-lead")];
  for (const t of tasks) {
    items.push(arrow(working === t));
    const seat = p.seats.find((s) => s.role === t.seat)?.name ?? t.seat;
    items.push(
      h(
        "div",
        { class: `ws-node-pair t-${t.state}` },
        node(`${t.n}. ${seat}`, t.title, working === t && t.state === "working" ? "is-active" : ""),
        h("div", { class: `ws-loop${t.round ? " is-on" : ""}`, "aria-hidden": "true" }),
        node("Reviewer", t.state === "passed" ? `passed${t.round > 1 ? ` in round ${t.round}` : ""}` : t.round ? `round ${t.round} of ${run.cap}` : "checks it", working === t && t.state === "review" ? "is-active" : ""),
      ),
    );
  }
  items.push(arrow(false), node("Lead sums up", run?.status === "done" ? "done" : "after the last task", "n-end"));
  return [strip("07", "Run map", run?.status === "running" && working ? h("span", { class: "ws-state st-running" }, `Task ${working.n}`) : null), h("div", { class: "ws-pad ws-map" }, items)];
}

function formatBytes(n) {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}
