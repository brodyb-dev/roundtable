// workspaceView.js – the Workspace: a small AI team builds a project with you.
//
//   left:   01 Projects (each a real folder) and 02 Your table (the seats)
//   center: 03 the conversation with the table, a status line per seat, the message box
//   right:  Plan | Files | Preview | Run map
//
// The thinking lives in src/lib/workspace/ (tested with fake AIs). This file
// draws it and connects it to the real AIs, files and approval clicks.
// Matches the approved mockup (docs/REWORK_PLAN.md, "Visual direction").

import { agentModelId } from "../lib/personas.js";
import { projectFolder } from "../lib/brain/projects.js";
import { h, icon, render, renderKeepingFocus, announce, svgEl, downloadBlob } from "./dom.js";
import { listBody, refreshAttention } from "./sidebar.js";
import { noAiNote } from "./noAiNote.js";
import { state, usableModels, setMode, saveSettings, emit as tell, on } from "../state.js";
import { officeFor, stopOffice } from "./officeView.js";
import { brainAnnex, stopAnnex } from "./brainAnnex.js";
import { send, findModel, modelLabel } from "../lib/providers/index.js";
import { renderMarkdown } from "./markdown.js";
import { infoDialog, confirmDialog } from "./focus.js";
import { showMessage } from "./banner.js";
import { projectIO } from "../lib/workspace/fs.js";
import { listProjects, createProject, loadProject, saveProject, filesFor, stopCommands, deleteProject } from "../lib/workspace/projects.js";
import { intake, runPlan, messageSeat, markYoursDone, simpleAnswer, modeOf, answerFileName } from "../lib/workspace/loop.js";
import { howItWorks, taskFlow, teamLinks } from "../lib/workspace/plan.js";
import { teamRoutes } from "../lib/workspace/teamRoutes.js";
import { estimateRun } from "../lib/workspace/costGuard.js";
import { breakdownPrompt, parseSteps, dueText, progressLine } from "../lib/today.js";
import { proposeChange } from "../lib/brain/store.js";
import { openFocus } from "./focusSession.js";
import { columnDivider, applyWidths } from "./splitter.js";
import { progressText } from "../lib/workspace/plan.js";
import { readAllNotes } from "../lib/brain/store.js";
import { suggestSeating, seatBadge, canEditFiles, mentionedSeat, AGENT_TOOLS, SEAT_ROLES, seatKey, seatByKey, newSeat } from "../lib/workspace/seats.js";
import { rangeText, callCost, dollars, limitFrom, DEFAULT_LIMIT } from "../lib/workspace/costGuard.js";
import { isLocalModel } from "../lib/pricing.js";
import { DEFAULT_CAP, FILE_BUDGET } from "../lib/workspace/loop.js";
import { explainButton, lessonButtons, askCoachFollowUp, coachActionButtons, setExplainOpenOutput } from "./failureCoachUi.js";
import { TEMPLATES } from "../lib/workspace/templates.js";
import { is3dFile, BEDS, CUSTOM_BED_ID, CUSTOM_BED_LIMITS, bedVolumeLabel, customBed, resolveBed } from "../lib/print3d.js";
import { isPrintProject, detectPrinter } from "../lib/workspace/fitGate.js";
import { RULES_FILE, normalizeRestrictions, isLockedFile, restrictionCounts, rulesMarkdown } from "../lib/workspace/restrictions.js";
import { branchFromCheckpoint } from "../lib/workspace/branch.js";
import { pushGate } from "../lib/workspace/gates.js";
import { notesFor, queueSuggestions, writeNote, notesForSeats, saveLearning } from "../lib/brain/store.js";
import { findReusableAssets, searchNotes, GROWTH_MODES, DEFAULT_GROWTH_MODE } from "../lib/workspace/seatBrain.js";
import { RULES_NOTE, parseRules, rulesText } from "../lib/brain/context.js";
import { showInBrain } from "./lazyViews.js";
import { isTauri } from "../lib/http.js";
import { planDrop, dropNote } from "../lib/workspace/dropped.js";
import { countCall, usageRows } from "../lib/workspace/usage.js";
import { formatCount, shortCount } from "../lib/format.js";
import { portraitSvg } from "../lib/agentLook.js";
import { pixelPersonSvg } from "../lib/pixelPerson.js";
import { lookFor } from "../lib/workspace/office.js";
import { extractDocumentText } from "../lib/documents.js";

let viewEl;
const ws = {
  projects: [],
  project: null, // the open project's record
  panel: "plan", // "plan" | "files" | "preview"
  view: null, // Team mode's middle: "team" (the board) | "output" | null = automatic (board while working)
  convOpen: null, // the "Full conversation" fold under a Result card (null = folded, unless newer messages came in)
  resultSeen: null, // which Result card was already scrolled to the top once
  editing: null, // { seat, box, close } while a seat's side panel is open, so it follows changes
  peekCache: new Map(), // "folder:path" -> text of the main made file (no re-read on every redraw)
  files: [], // [[path, bytes, modified]]
  openFile: null, // { path, text }
  checkpoints: [],
  busy: false, // a step is running
  stop: false, // Stop was pressed
  waiting: new Map(), // approval card id -> resolve(boolean)
  live: null, // { seat, text } while an AI is answering
  draft: "",
  target: "team", // unified composer recipient: "team" (whole team / plan / Lead answers), "coach", or a seat key ("lead", "builder"...)
  rightCollapsed: false, // collapsible Files & Preview right pane for full-width Office
  previewPage: null,
  addingSeat: false, // inline "+ Add agent" card role picker on the Team board
  controller: null, // aborts the AI answer being written (Stop)
};

export function initWorkspace(container) {
  viewEl = container;
  on("mode", leaveProjectsPage);
  setExplainOpenOutput(() => {
    ws.view = "output";
    ws.target = "coach";
  });
}

/** Another page opened: the office, the Brain annex and the board's size watcher stop until Projects shows again. */
function leaveProjectsPage() {
  if (state.mode === "workspace") return;
  stopOffice();
  stopAnnex();
  boardObserver?.disconnect();
  boardObserver = null;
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
  // Drag the edges of the side columns to make them wider or narrower (kept in Settings).
  applyWidths(cols.root, ["--ws-left", "--ws-right"]);
  cols.root.append(
    columnDivider({ container: cols.root, cssVar: "--ws-left", edge: "right", min: 200, max: 520, maxShare: 0.3, start: 250, label: "the projects and table column" }),
    h("div", { class: "ws-right-divider" }, columnDivider({ container: cols.root, cssVar: "--ws-right", edge: "left", min: 280, max: 900, maxShare: 0.45, start: 380, label: "the project panel" })),
  );
  return cols;
}

/**
 * What the right column shows, as text: when it's the same, the column is left alone.
 * Each tab has its own key, so (for example) the Preview only reloads when the files change.
 */
function panelKey(p) {
  const locked = normalizeRestrictions(p).lockedFiles;
  return JSON.stringify([p.folder, ws.busy, ws.files, ws.checkpoints.map((c) => c[0]), ws.openFile?.path, ws.openFile?.text, ws.previewPage, ws.previewBump, p.undone, locked, p.printBed]);
}

function draw() {
  if (!viewEl) return;
  if (state.mode !== "workspace") closePreviewPop?.();
  const p = ws.project;
  const c = columns();
  const old = c.center.querySelector(".ws-msgs");
  const atBottom = !old || old.scrollHeight - old.scrollTop - old.clientHeight < 60;
  const keepTop = old?.scrollTop ?? 0; // where the person was reading
  c.root.classList.toggle("no-right", !p || ws.rightCollapsed);
  // The project list lives in the app's list column; Projects always uses Team mode (use Chats for single-AI simple chats).
  renderKeepingFocus(listBody("projects"), projectList());
  c.root.classList.add("no-left");
  c.left.hidden = true;
  renderKeepingFocus(c.left, null);
  c.center.setAttribute("aria-label", p ? `Project: ${p.name}` : "Workspace");
  renderKeepingFocus(c.center, p ? conversation(p) : welcome());
  c.right.hidden = !p || ws.rightCollapsed;
  const key = p && !ws.rightCollapsed ? panelKey(p) : null;
  if (p && !ws.rightCollapsed && key !== c.key) renderKeepingFocus(c.right, projectPanel(p));
  c.key = key;
  const list = c.center.querySelector(".ws-msgs");
  // At the bottom: follow new messages. Reading further up: stay put (it used to jump to the top).
  const summaryId = [...(p?.messages ?? [])].reverse().find((m) => m.kind === "summary")?.id;
  const resultKey = list?.classList.contains("has-result") ? `${p.folder}:${summaryId}` : null;
  refreshSeatPanel(p);
  if (list && resultKey && ws.resultSeen !== resultKey) {
    list.scrollTop = 0; // a new result: show it from the top
    ws.resultSeen = resultKey;
  } else if (list) list.scrollTop = atBottom ? list.scrollHeight : keepTop;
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
    h("div", { class: "ws-list-head" }, isTauri() ? h("button", { type: "button", class: "btn-text", onclick: () => projectIO().openFolder(""), title: "Open Documents\\Round Table Projects" }, "Open folder") : null),
    h("div", { class: "ws-projs" }, rows.length ? rows : h("p", { class: "ws-empty" }, "No projects yet."), h("button", { type: "button", class: "ws-proj ws-proj-new", onclick: newProjectDialog }, icon("plus"), "New project")),
  );
}

/** The project open in the Workspace (the Today page sends its ticks there, so two copies never overwrite each other). */
export const workspaceFolder = () => ws.project?.folder ?? null;

/** Bytes -> base64 text, in chunks (one huge String.fromCharCode call would overflow). */
function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * Files dropped on Projects (or picked with "Add files") are copied into the open project's
 * folder, where the AIs can see them. PDF and Word also get a .txt copy of their text (an AI reads it
 * in full when the task names the file; otherwise only if there's room).
 * A checkpoint is taken first, so "Undo last change" puts things back.
 */
export async function addFilesToProject(files) {
  const p = ws.project;
  if (!p) return;
  if (ws.busy) return showMessage("The table is working right now. Add files when it's finished (or press Stop).");
  const plan = planDrop([...files], ws.files.map(([path]) => path));
  const problems = plan.filter((x) => x.problem).map((x) => x.problem);
  let todo = plan.filter((x) => !x.problem);
  const clashes = todo.filter((x) => x.replaces.length);
  if (clashes.length) {
    const ok = await confirmDialog({ title: `Replace ${clashes.length === 1 ? "a file" : `${clashes.length} files`}?`, message: `Already in the project: ${clashes.flatMap((x) => x.replaces).join(", ")}. Replace ${clashes.length === 1 ? "it" : "them"} with the new ${clashes.length === 1 ? "one" : "ones"}? (Undo can bring the old ones back.)`, confirmLabel: "Replace" });
    if (!ok) todo = todo.filter((x) => !x.replaces.length);
  }
  if (!todo.length) return problems.length && showMessage(problems.join(" "));
  const io = projectIO();
  const list = [...files];
  const done = [];
  try {
    await io.checkpoint(p.folder, "Before adding files", todo.flatMap((x) => [x.path, x.textPath].filter(Boolean)));
  } catch (err) {
    // Without a checkpoint, Undo couldn't bring replaced files back, so nothing is replaced.
    if (todo.some((x) => x.replaces.length)) return showMessage(`Couldn't save a checkpoint first (${err?.message ?? err}), so no files were replaced. Free some disk space, or rename the files, then try again.`);
  }
  for (const item of todo) {
    const file = list[item.index];
    try {
      await io.writeBytes(p.folder, item.path, toBase64(await file.arrayBuffer())); // an exact copy, whatever the file is
      if (item.how === "document") {
        try {
          const { text } = await extractDocumentText(file);
          await io.writeFile(p.folder, item.textPath, text.slice(0, 600_000)); // stays under the 2 MB text limit
        } catch (err) {
          problems.push(`${item.name} was added, but its text couldn't be read (${err?.message ?? err}), so the AIs can't read it.`);
          delete item.textPath;
        }
      }
      done.push(item);
    } catch (err) {
      problems.push(`${item.name} wasn't added: ${err?.message ?? err}`);
    }
  }
  if (done.length) {
    p.messages.push({ id: `drop-${Date.now()}`, at: new Date().toISOString(), from: "app", kind: "files", text: dropNote(done) });
    await saveProject(p);
    await refreshFiles();
    announce(dropNote(done));
  }
  if (problems.length) showMessage(problems.join(" "));
  draw();
}

/** "Add files": the same as dropping them. */
function addFilesButton() {
  const input = h("input", { type: "file", multiple: true, hidden: true });
  input.addEventListener("change", () => input.files.length && addFilesToProject(input.files));
  return [input, h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, title: "Copy files into this project (you can also drag them onto the page)", onclick: () => input.click() }, icon("plus"), "Add files")];
}

/** Open a project in the Workspace from elsewhere (the Today page). `doneTask`: ask to tick that task done. */
export async function openWorkspaceProject(folder, { doneTask = null } = {}) {
  setMode("workspace");
  await openProject(folder);
  if (ws.project?.folder !== folder) return; // the table is busy with another project
  const t = doneTask && ws.project?.run?.plan?.tasks.find((x) => x.n === doneTask);
  if (t) doneDialog(ws.project, t);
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
  closePreviewPop?.();
  ws.openFile = null;
  ws.panel = "plan";
  ws.view = null;
  ws.convOpen = null;
  ws.target = "team";
  ws.addingSeat = false;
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

/** Home's starters: open Projects with the New project form, that kind already picked. */
export function startNewProject(kindId) {
  setMode("workspace");
  newProjectDialog(kindId);
}

/** The New project form. `kind` (a template id) is picked first; a click handler passes an event, which is ignored. */
function newProjectDialog(kind = null) {
  const picked = typeof kind === "string" && TEMPLATES.some((t) => t.id === kind) ? kind : TEMPLATES[0].id;
  const name = h("input", { class: "input", type: "text", placeholder: "e.g. Bakery website", "aria-label": "Project name" });
  const kinds = h(
    "div",
    { class: "ws-kinds", role: "radiogroup", "aria-label": "Start from a template" },
    TEMPLATES.map((t) =>
      h(
        "label",
        { class: "ws-kind" },
        h("input", { type: "radio", name: "ws-kind", value: t.id, checked: t.id === picked }),
        h("span", { class: "ws-kind-text" }, h("b", {}, t.name), h("span", { class: "faint" }, t.brief), h("span", { class: "faint" }, `${t.checks.length} done checks`)),
      ),
    ),
  );
  const goal = h("textarea", { class: "input ws-goal", rows: 5, placeholder: "What should the table make? The more you say, the fewer questions the Lead asks.", "aria-label": "Goal" });
  // "From your templates": finished projects saved as templates in the Brain (templates/*.md).
  const mine = h("div", { class: "ws-mine" });
  readAllNotes().then(({ files }) => {
    const saved = files.filter((f) => f.path.startsWith("templates/") && f.path !== "templates/README.md");
    if (!saved.length) return;
    render(mine, h("p", { class: "field-label" }, "From your templates"), h("div", { class: "ws-mine-list" }, saved.map((f) => h("button", { type: "button", class: "btn", onclick: () => {
      goal.value = `Like my earlier project (template ${f.path}):\n\n${f.text.slice(0, 3000)}`;
      kinds.querySelector('input[value="blank"]').checked = true;
      goal.focus();
    } }, f.path.replace(/^templates\//, "").replace(/\.md$/, "")))));
  }).catch(() => {});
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
      mine,
      h("label", { class: "field-label" }, "Goal", goal),
      error,
    ),
    actions: [make, cancel],
  });
  // The kind picked from Home may be below the fold: show it.
  requestAnimationFrame(() => kinds.querySelector("input:checked")?.closest("label")?.scrollIntoView({ block: "nearest" }));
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

/** Simple mode's left column: pick which Agent answers (its instructions) and on which AI. */
function whoAnswers(p) {
  const models = usableModels();
  const agents = state.personas.filter((a) => !a.manager);
  const agent = agents.find((a) => a.id === p.simpleAgentId) ?? null;
  const lead = p.seats.find((s) => s.role === "lead");
  const modelId = p.simpleModelId ?? agentModelId(agent, models) ?? lead?.modelId ?? null;
  const agentSel = h(
    "select",
    { class: "input", id: "ws-simple-agent", disabled: ws.busy ? true : null },
    h("option", { value: "" }, "No agent (a general helper)"),
    agents.map((a) => h("option", { value: a.id, selected: a.id === p.simpleAgentId ? true : null }, a.name)),
  );
  agentSel.addEventListener("change", async () => {
    p.simpleAgentId = agentSel.value || null;
    const picked = agents.find((a) => a.id === p.simpleAgentId);
    if (picked && !p.simpleModelId) p.simpleModelId = agentModelId(picked, models) ?? null; // the agent's usual AI, if it has one
    await saveProject(p);
    draw();
  });
  const modelSel = h(
    "select",
    { class: "input", id: "ws-simple-model", disabled: ws.busy ? true : null },
    h("option", { value: "" }, "Choose an AI"),
    models.map((m) => h("option", { value: m.id, selected: m.id === modelId ? true : null }, m.label)),
  );
  modelSel.addEventListener("change", async () => {
    p.simpleModelId = modelSel.value || null;
    await saveProject(p);
    draw();
  });
  const price = modelId ? callCost(modelId, "x".repeat(18000), "chat", state.settings.priceOverrides ?? {}) : null;
  return h(
    "div",
    { class: "ws-block ws-who" },
    strip("02", "Who answers"),
    h("div", { class: "ws-pad" },
      h("label", { class: "field" }, h("span", {}, "Agent"), agentSel),
      h("p", { class: "faint" }, agent ? (agent.description || "Its instructions are used for every answer.") : "Make one in Agents (for example a travel planner) and pick it here."),
      h("label", { class: "field" }, h("span", {}, "AI"), modelSel),
      h("p", { class: "faint" }, price === null ? "" : price === 0 ? "Free (on this PC or your plan)." : `About ${price < 0.01 ? "under 1¢" : `${Math.round(price * 100)}¢`} per answer.`),
    ),
  );
}

function seatCard(p, seat) {
  const models = usableModels();
  const run = p.run;
  const model = findModel(seat.modelId);
  const select = h(
    "select",
    { class: "input ws-seat-model", "aria-label": `AI in the ${seat.name} seat`, disabled: seatLocked(p, seat) ? true : null },
    h("option", { value: "" }, "No AI"),
    models.map((m) => h("option", { value: m.id, selected: m.id === seat.modelId ? true : null }, m.label)),
  );
  select.addEventListener("change", async () => {
    seat.modelId = select.value || null;
    await saveProject(p);
    draw();
  });
  // Which of your Agents sits in this seat: the seat keeps its job (only the Builder changes files),
  // and works with the Agent's instructions and name.
  const agents = state.personas.filter((a) => !a.manager);
  const agentSel = h(
    "select",
    { class: "input ws-seat-agent", "aria-label": `Agent in the ${seat.name} seat`, disabled: seatLocked(p, seat) ? true : null },
    h("option", { value: "" }, `No agent (plain ${seat.name})`),
    agents.map((a) => h("option", { value: a.id, selected: a.id === seat.agentId ? true : null }, a.name)),
  );
  agentSel.addEventListener("change", async () => {
    seat.agentId = agentSel.value || null;
    const a = agents.find((x) => x.id === seat.agentId);
    const usual = a ? agentModelId(a, models) : null;
    if (usual && !seat.modelId) seat.modelId = usual; // the Agent's usual AI fills an empty seat
    await saveProject(p);
    draw();
  });
  const task = currentTask(run, seat.role, seatKey(seat));
  const badge = seatBadge(seat, model);
  return h(
    "div",
    { class: "ws-seat", style: `--seat:${seat.color ?? "#7aa7ff"}` },
    h("div", { class: "ws-seat-head" }, h("span", { class: "ws-seat-dot", "aria-hidden": "true" }), h("span", { class: "ws-seat-name" }, seatTitle(seat)), h("span", { class: "ws-seat-role" }, seat.role.toUpperCase())),
    agentSel,
    select,
    h("span", { class: `ws-chip${badge.startsWith("Chat only") ? " is-warn" : ""}` }, badge),
    h("span", { class: "ws-seat-task" }, task ?? SEAT_ROLES.find((r) => r.role === seat.role)?.job ?? ""),
    h("span", { class: "ws-bar", "aria-hidden": "true" }, h("span", { style: `width:${seatProgress(run, seat.role, seatKey(seat))}%` })),
    seat.role === "lead" ? null : seatTools(p, seat),
  );
}

/** Add an agent (when cards are hidden in Office-only view) and "Use suggested seating" (during setup/adjustments). */
function tableTools(p) {
  const cardsHidden = (state.settings.officeShow ?? "both") === "office";
  const st = p.run?.status ?? "idle";
  // Keep setup controls visible while planning/adjusting; avoid cluttering the bottom while running or done.
  if (["running", "done"].includes(st) && !cardsHidden) return null;
  const models = usableModels();
  const suggestion = suggestSeating(models);
  return h("div", { class: "ws-board-tools" }, cardsHidden ? addSeatButton(p) : null, h("p", { class: "faint" }, suggestion.reason), h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, onclick: async () => {
    for (const st of p.seats) st.modelId = suggestion.seats.find((x) => x.role === st.role)?.modelId ?? st.modelId;
    await saveProject(p);
    draw();
    announce("Seated the table as suggested");
  } }, "Use suggested seating"));
}

/** What a seat is doing now, in one line (for its card and the status strip). */
function currentTask(run, role, key = role) {
  if (!run?.plan) return run?.status === "planning" && role === "lead" ? "Planning..." : null;
  const t = run.plan.tasks[run.taskIndex];
  if (run.status !== "running" || !t) return role === "lead" && run.status === "done" ? "Results published — Check Output" : null;
  if (t.state === "working" && t.seat === key) return `Working on task ${t.n}: ${t.title}`;
  if (t.state === "review" && (t.checker ?? "reviewer") === key) return `Checking task ${t.n} (round ${t.round + 1} of ${run.cap})`;
  if (role === "lead") return "Watching";
  return null;
}

function seatProgress(run, role, key = role) {
  if (!run?.plan) return 0;
  const mine = run.plan.tasks.filter((t) => t.seat === key || t.checker === key || role === "lead");
  if (!mine.length) return 0;
  return Math.round((100 * mine.filter((t) => t.state === "passed").length) / mine.length);
}

// ---------- 03 Conversation ----------

// Stable ambient project for the Projects welcome screen so office actors never reset on redraws.
let ambientProject = null;
function getAmbientProject() {
  const seats = suggestSeating(usableModels()).seats;
  if (!ambientProject) {
    ambientProject = {
      folder: "__ambient__",
      name: "Your AI team",
      goal: "Start a project to put the team to work.",
      seats,
      messages: [],
      usage: {},
      run: null,
    };
  } else {
    const prevKey = ambientProject.seats.map((s) => `${seatKey(s)}:${s.modelId ?? ""}`).join("|");
    const nextKey = seats.map((s) => `${seatKey(s)}:${s.modelId ?? ""}`).join("|");
    if (prevKey !== nextKey) ambientProject = { ...ambientProject, seats };
  }
  return ambientProject;
}

function welcome() {
  const showAmbient = state.mode === "workspace";
  if (!showAmbient) stopOffice();
  const office = showAmbient
    ? h(
        "div",
        { class: "ws-welcome-office" },
        officeFor(getAmbientProject(), { busy: false, liveSeat: null, approvals: 0, ambient: true, onNote: null, onShortenGoal: null, labelOf: modelLabel }),
      )
    : null;
  return h(
    "div",
    { class: "ws-welcome" },
    h(
      "div",
      { class: "ws-welcome-hero" },
      h("h2", {}, "Build something with your AI team"),
      h("p", { class: "muted" }, "Pick a project on the left, or start a new one. A Lead plans the work, a Builder makes the files, a Reviewer checks each task against its done checks, and you approve anything that deletes, installs or leaves this PC."),
      oneGoal(),
      h("button", { type: "button", class: "btn", onclick: newProjectDialog }, icon("plus"), "New project from a template"),
      noAiNote(),
    ),
    office,
  );
}

/** First run: one thing you want to get done, and the table starts there. */
function oneGoal() {
  const box = h("input", { class: "input", type: "text", placeholder: "One thing you want to get done (e.g. plan our anniversary trip)", "aria-label": "One thing you want to get done" });
  const go = h("button", { type: "button", class: "btn btn-primary" }, "Start");
  const start = async () => {
    const goal = box.value.trim();
    if (!goal) return box.focus();
    if (go.disabled) return; // already starting
    go.disabled = true;
    try {
      const { seats } = suggestSeating(usableModels());
      const name = goal.length > 40 ? `${goal.slice(0, 40).replace(/\s+\S*$/, "")}` : goal;
      const project = await createProject({ name, kind: "blank", goal, seats, writeBrainNote: (path, text) => writeNote(path, text, { seat: "You", approver: "you", action: "create" }) });
      ws.projects = await listProjects();
      await openProject(project.folder);
    } catch (err) {
      go.disabled = false;
      showMessage(`Couldn't start the project: ${err?.message ?? err}. Check that your Documents folder can be written to, then try again.`);
    }
  };
  go.addEventListener("click", start);
  box.addEventListener("keydown", (e) => e.key === "Enter" && start());
  return h("div", { class: "ws-onegoal" }, h("label", { class: "field-label" }, "Start with one goal", h("div", { class: "ws-onegoal-row" }, box, go)));
}

function statusText(run) {
  if (!run) return "Ready";
  return { waiting: "Your turn", planning: "Planning", questions: "The Lead has questions", ready: "Plan ready: waiting for you", running: `Working: task ${Math.min(run.taskIndex + 1, run.plan?.tasks.length ?? 1)} of ${run.plan?.tasks.length ?? 1}`, paused: run.pausedFor === "needs-you" ? "Needs you" : "Paused", stopped: "Stopped", stuck: "Needs you", done: "Done", idle: "Ready" }[run.status] ?? "Ready";
}

function conversation(p) {
  const run = p.run;
  const view = currentView(p);
  // Undo is one click away in the header too. Hidden while a run is mid-way (working, paused or stuck).
  const midRun = ["running", "planning", "paused", "stuck"].includes(run?.status);
  const canUndo = undoableCheckpoints(p).length > 0 && !ws.busy && !midRun;
  const undoBtn = canUndo ? h("button", { type: "button", class: "btn btn-ghost ws-head-undo", title: "Put the files back as they were before the last change", onclick: () => undoLast(p) }, "Undo last change") : null;
  const filesToggle = h(
    "button",
    {
      type: "button",
      class: "btn btn-ghost ws-head-files",
      "aria-pressed": String(!ws.rightCollapsed),
      title: ws.rightCollapsed ? "Show Files and Preview panel" : "Hide Files panel for a wider Office view",
      onclick: () => ((ws.rightCollapsed = !ws.rightCollapsed), draw()),
    },
    ws.rightCollapsed ? `Files (${ws.files.length})` : "Hide files",
  );
  const head = strip("03", p.name, h("span", { class: "ws-head-end" }, undoBtn, viewSwitch(view, p), filesToggle, h("span", { class: `ws-state st-${run?.status ?? "idle"}` }, statusText(run))));
  let body;
  if (view === "team") {
    // Approvals and Lead questions sit right at the top of Team / Office view, so you can read and reply without jumping tabs.
    const waiting = p.messages.filter((m) => m.kind === "approval" && m.gate?.state === "waiting" && ws.waiting.has(m.id));
    body = h("div", { class: "ws-boardview" }, waiting.map((m) => approvalCard(m)), leadQuestionsCard(p), teamArea(p), actionBar(p), tableTools(p));
  } else {
    const msgs = p.messages.map((m) => messageView(p, m));
    if (ws.live) msgs.push(h("div", { class: "ws-msg is-live", style: `--seat:${seatColor(p, ws.live.role)}` }, h("div", { class: "ws-msg-who" }, h("b", {}, ws.live.seat), " · ", modelLabel(ws.live.modelId), " · writing..."), h("div", { class: "ws-msg-text md", "aria-busy": "true" }, liveText(ws.live.text))));
    // While an AI writes, only this bubble changes (updateLive), so the page stays light on slow PCs.
    msgs.unshift(h("div", { class: "ws-goalbox" }, h("span", { class: "ws-mono faint" }, "GOAL"), h("p", {}, p.goal || "Tell the table what to make: type it below.")));
    const result = run?.status === "done" && run.plan ? resultCard(p) : null;
    let content = msgs;
    if (result) {
      // The answer first; the whole conversation (with the checks) folded under it.
      // Newer messages than the summary (an @Builder reply, a Failure Coach reply, an error): open the fold so they're seen.
      const summaryAt = p.messages.findLastIndex((m) => m.kind === "summary");
      const newer = summaryAt >= 0 && summaryAt < p.messages.length - 1;
      const fold = h("details", { class: "ws-fold", open: (ws.convOpen ?? newer) ? true : null }, h("summary", {}, `Full conversation and checks (${p.messages.length} messages)`), msgs);
      fold.addEventListener("toggle", () => (ws.convOpen = fold.open));
      content = [result, fold];
    }
    body = h("div", { class: `ws-msgs${result ? " has-result" : ""}`, role: "log", "aria-live": "polite", "aria-busy": ws.live ? "true" : null }, content, actionBar(p));
  }
  return h(
    "div",
    { class: "ws-conv" },
    head,
    guardrailsRibbon(p),
    body,
    view === "output" && ws.busy ? statusStrip(p) : null,
    composer(p),
    usageStrip(p),
  );
}

/**
 * Team mode's middle (unless the person picked one): keep the Team view (office + board) visible
 * across every state — including when the Lead asks questions, which now show inline above the office
 * so you can read and reply without jumping tabs.
 */
function currentView(p) {
  if (ws.view) return ws.view;
  return "team";
}

/** Inline card shown in Team / Office view whenever the Lead is waiting on your answers. */
function leadQuestionsCard(p) {
  if (p.run?.status !== "questions") return null;
  const qMsg = [...(p.messages ?? [])].reverse().find((m) => m.kind === "questions");
  if (!qMsg) return null;
  const lead = p.seats.find((s) => s.role === "lead");
  return h(
    "div",
    { class: "ws-questions-card", role: "region", "aria-label": "Questions from the Lead" },
    h(
      "div",
      { class: "ws-questions-head" },
      h("span", { class: "ws-mono" }, "THE LEAD HAS QUESTIONS"),
      h("span", { class: "faint" }, `${qMsg.seat ?? lead?.name ?? "Lead"}${qMsg.modelId ? ` · ${modelLabel(qMsg.modelId)}` : ""}`),
    ),
    h("div", { class: "ws-questions-body md" }, md(qMsg.text)),
    h(
      "div",
      { class: "ws-questions-foot" },
      h("span", { class: "faint" }, "Answer in the box below to let the Lead build the plan."),
      h("button", { type: "button", class: "btn btn-primary", onclick: () => focusComposer("team", "") }, "Reply below"),
    ),
  );
}

/** Focus the single unified project composer, optionally targeting a seat and prefilling text. */
function focusComposer(target = "team", prefill = "") {
  ws.target = target || "team";
  if (prefill && !ws.draft.trim()) ws.draft = prefill;
  draw();
  setTimeout(() => {
    const inp = viewEl?.querySelector(".ws-composer .ws-input");
    if (!inp) return;
    inp.focus({ preventScroll: false });
    inp.setSelectionRange?.(inp.value.length, inp.value.length);
  }, 0);
}

/** True when the Team board is showing its expanded planning note cards (run.status === "ready"). */
function isPlanningBoard(p) {
  return (
    currentView(p) === "team" &&
    (state.settings.officeShow ?? "both") !== "office" &&
    p.run?.status === "ready" &&
    !ws.busy &&
    Boolean(p.run?.plan?.tasks?.length)
  );
}

/** Team | Output: the agents and how work flows between them, or everything they said and made. */
function viewSwitch(view, p) {
  const set = (v) => {
    ws.view = v;
    draw();
    setTimeout(() => viewEl.querySelector(`.ws-view button[data-view="${v}"]`)?.focus(), 0);
  };
  const readyDot = p?.run?.status === "done" && view === "team" ? h("span", { class: "ws-dot-ok", "aria-hidden": "true" }) : null;
  return h(
    "div",
    { class: "segmented ws-view", role: "group", "aria-label": "Show" },
    h("button", { type: "button", "data-view": "team", "aria-pressed": String(view === "team"), title: "The agents and how work moves between them", onclick: () => set("team") }, "Team"),
    h("button", { type: "button", "data-view": "output", "aria-pressed": String(view === "output"), title: readyDot ? "Result ready: open Output" : "The result, every answer and the files made", onclick: () => set("output") }, "Output", readyDot),
  );
}

// ---------- The Team board ----------
// The Lead on top, the seats that do the work in the middle, the checkers under them, and
// "Result" at the bottom. The line into the seats that are working now is blue; the review
// loop between doers and checkers is dashed amber and lights up while a check runs.
// Click a box to change its Agent or AI (the same controls the seat cards had).


// ---------- The office above the board (owner-approved mockup, 2026-11-29) ----------
// The office shows the same team as little people; the boxes stay for setup and changes.
// "Both" (default), "Office" or "Boxes" is remembered in settings.officeShow.

function teamArea(p) {
  const show = state.settings.officeShow ?? "both";
  const pick = (v, label) => h("button", { type: "button", "aria-pressed": String(show === v), onclick: () => saveSettings({ officeShow: v }).then(draw) }, label);
  const switcher = h("div", { class: "segmented ws-office-show", role: "group", "aria-label": "Show the team as" }, pick("both", "Both"), pick("office", "Office"), pick("boxes", "Boxes"));
  const approvals = p.messages.filter((m) => m.kind === "approval" && m.gate?.state === "waiting" && ws.waiting.has(m.id)).length;
  // Nothing keeps drawing or listening while the office is off, or while another page shows (a run
  // still redraws this page in the background; the office comes back when Projects opens again).
  const noOffice = show === "boxes" || state.mode !== "workspace";
  if (noOffice) stopOffice();
  const office = noOffice
    ? null
    : officeFor(p, {
        busy: ws.busy,
        liveSeat: ws.live?.seat ?? null,
        approvals,
        unifiedComposer: true,
        onNote: (seat, text) => deskNote(p, seat, text),
        onDropOnSeat: (seat) => dropDraftOnSeat(p, seat),
        onFocusNote: (target, prefill) => focusComposer(target, prefill),
        onShortenGoal: () => shortenBoardGoal(p),
        onOpenOutput: () => ((ws.view = "output"), draw()),
        labelOf: modelLabel,
      });
  // The Brain annex sits beside the office: who's who at the table, and lines to the notes they use.
  const annex = brainAnnex(p, { labelOf: modelLabel, redraw: draw });
  return h("div", { class: `ws-team-area${show === "office" ? " is-office-only" : ""}` }, switcher, h("div", { class: `ws-office-row${state.settings.brainAnnex === false ? " annex-closed" : ""}` }, office, annex), show === "office" ? null : teamBoard(p));
}

/**
 * "Shorten the goal for the board": when the goal is too long for the office whiteboard, an AI
 * writes a short version for the board only (the real goal doesn't change). A model on this PC
 * (free) is used when there is one, else the Lead's; either way the price is shown first.
 */
async function shortenBoardGoal(p) {
  if (ws.busy) return showMessage("The table is busy right now. Try again when it's done.");
  const models = usableModels();
  const lead = p.seats.find((s) => s.role === "lead");
  const modelId = models.find((m) => m.kind === "local")?.id ?? lead?.modelId;
  if (!modelId) return showMessage("Pick an AI for the Lead seat first (or start Ollama for a free one on this PC).");
  const prompt = `Shorten this project goal to at most 110 characters for a small whiteboard. Keep the most important words. Reply with only the short goal, no quotes.

${p.goal}`;
  const cost = callCost(modelId, prompt, "chat", state.settings.priceOverrides ?? {});
  const price = findModel(modelId)?.subscription ? "It uses your plan's limits." : cost === null ? "The price for this AI is unknown." : cost === 0 ? "Free: it runs on this PC." : `About $${cost.toFixed(4)}.`;
  const ok = await confirmDialog({ title: "Shorten the goal for the whiteboard?", message: `${modelLabel(modelId)} writes a short version of the goal for the office whiteboard. Your real goal doesn't change. ${price}`, confirmLabel: "Shorten it" });
  if (!ok) return;
  try {
    const res = await send({ modelId, messages: [{ role: "user", content: prompt }], kind: "agent" });
    countCall(p, modelId, { costUsd: res.costUsd, inTok: res.inputTokens, outTok: res.outputTokens });
    const short = String(res.text ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^["'\s]+|["'\s]+$/g, "").slice(0, 160);
    if (!short) return showMessage("The AI didn't send a short goal back. Try again, or pick another AI for the Lead.");
    p.boardGoal = short;
    p.boardGoalFor = p.goal; // a new goal brings the full text back until it's shortened again
    await saveProject(p);
    draw();
    announce("The whiteboard now shows the short goal");
  } catch (err) {
    showMessage(`Couldn't shorten the goal: ${err?.message ?? err}. Check that the AI is set up (Settings), then try again.`);
  }
}

/** Handle dragging the envelope from the unified composer onto a person in the office. */
function dropDraftOnSeat(p, seat) {
  const key = seatKey(seat);
  const text = ws.draft.trim();
  if (!text) {
    focusComposer(key, "");
    announce(`Write your message for the ${seat.name} in the box below, then press Drop note or drag the envelope again.`);
    return;
  }
  if (deskNote(p, seat, text) === false) return;
  ws.draft = "";
  ws.target = key;
  draw();
}

/**
 * A note the person dropped for one seat (the office's "Drop note"). When the table is free the seat
 * answers right away (like @Builder); while the team works, the note waits on the seat's desk and
 * goes into that seat's next prompt (loop.js pendingNotes). A note to the Lead also joins the goal.
 */
function deskNote(p, seat, text) {
  if (!ws.busy) {
    step(() => messageSeat(p, deps(p), seat, text, { viaOffice: true }));
    return true;
  }
  // Busy with something other than a team run (an @seat answer, planning...): no seat would read it now.
  if (p.run?.status !== "running") {
    showMessage(`The table is busy answering right now. Drop the note for the ${seat.name} again when it's done (your text is kept).`);
    return false;
  }
  const note = { id: `n${Date.now().toString(36)}`, from: "you", kind: "note", to: seat.name, text, at: new Date().toISOString() };
  // The Lead reads the goal on every step, so a note to the Lead joins the goal and counts as read.
  if (seat.role === "lead") {
    p.goal = `${p.goal}\n\nNote from the person: ${text}`;
    note.readAt = note.at;
  }
  p.messages.push(note); // saved with the project at the run's next step (no second save racing the run's)
  announce(seat.role === "lead" ? "Note added to the goal. The Lead and the team see it from their next step." : `Note left on the ${seat.name}'s desk. They read it the next time they work; if they have nothing left in this run, talk to them with @${seat.name}.`);
  draw();
  return true;
}

let boardObserver = null;

/** Each job's color on the Team board: cards are tinted with it (owner request 2026-11-29). */
const JOB_HUE = { lead: "#fbbf24", builder: "#38bdf8", reviewer: "#f472b6", researcher: "#a78bfa", you: "#94a3b8" };

/** Inline AI picker for a seat on an expanded planning note card (re-prices the plan live). */
function seatPlanModelSelect(p, seat) {
  const models = usableModels();
  const sel = h(
    "select",
    { class: "input ws-mini-select ws-plan-seat-model", "aria-label": `AI for the ${seatTitle(seat)}`, disabled: ws.busy ? true : null },
    seat.modelId ? null : h("option", { value: "" }, "Pick an AI"),
    seat.modelId && !models.some((m) => m.id === seat.modelId) ? h("option", { value: seat.modelId, selected: true }, `${modelLabel(seat.modelId)} (not available now)`) : null,
    models.map((m) => h("option", { value: m.id, selected: m.id === seat.modelId ? true : null }, m.label)),
  );
  sel.addEventListener("change", async () => {
    seat.modelId = sel.value || null;
    if (p.run?.plan) p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: p.run.plan.tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run?.promptChars, fixRound: Boolean(p.runToEnd) });
    await saveProject(p);
    draw();
    announce(`${seatTitle(seat)} now uses ${modelLabel(seat.modelId)}`);
  });
  return sel;
}

/** One task inside an expanded planning note card: every control from planTaskEditor, with collapsible done checks. */
function planCardTaskItem(p, t) {
  const doers = [...p.seats.filter((s) => s.role !== "lead" && s.role !== "reviewer" && s.modelId).map(seatKey), "you"];
  const checkers = p.seats.filter((s) => s.role !== "lead" && s.modelId && seatKey(s) !== t.seat).map(seatKey);
  const pick = (label, value, options, onPick) => {
    const withModel = (r) => { const s = seatByKey(p.seats, r); return s?.modelId ? `${seatName(p, r)} (${modelLabel(s.modelId)})` : seatName(p, r); };
    const all = value && !options.includes(value) ? [value, ...options] : options;
    const sel = h("select", { class: "input ws-mini-select", "aria-label": `${label} for task ${t.n}` }, all.map((r) => h("option", { value: r, selected: r === value ? true : null }, options.includes(r) ? withModel(r) : `${seatName(p, r)} (needs an AI)`)));
    sel.addEventListener("change", async () => {
      onPick(sel.value);
      p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: p.run.plan.tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run?.promptChars, fixRound: Boolean(p.runToEnd) });
      await saveProject(p);
      draw();
    });
    return sel;
  };
  const checks = t.checks?.length
    ? h("details", { class: "ws-plan-checks" }, h("summary", {}, `Done checks (${t.checks.length})`), h("ul", {}, t.checks.map((c) => h("li", { class: "faint" }, c))))
    : null;
  return h(
    "li",
    { class: "ws-card-task" },
    h("div", { class: "ws-card-task-head" }, h("span", { class: "ws-mono faint" }, `#${t.n}`), h("b", {}, t.title)),
    h(
      "div",
      { class: "ws-task-who" },
      h("label", {}, "Done by ", pick("Done by", t.seat, doers, (v) => {
        t.seat = v;
        if (v === "you") t.checker = "none";
        else if (t.checker === v || !t.checker || t.checker === "none") t.checker = seatKey(p.seats.find((s) => s.role === "reviewer" && s.modelId && seatKey(s) !== v) ?? p.seats.find((s) => s.role !== "lead" && s.modelId && seatKey(s) !== v)) ?? "none";
      })),
      h("label", {}, " checked by ", pick("Checked by", t.checker ?? "none", [...checkers, ...(t.seat === "you" ? ["none"] : [])], (v) => (t.checker = v))),
      compareControl(p, t),
      t.uses?.length ? h("span", { class: "faint" }, ` · builds on ${t.uses.join(" and ")}`) : null,
      t.due ? h("span", { class: "faint" }, ` · ${dueText(t.due)}`) : null,
    ),
    checks,
    h(
      "div",
      { class: "ws-card-task-btns" },
      h("button", { type: "button", class: "btn-text", onclick: () => breakDown(p, t) }, "Break it down"),
      h("button", { type: "button", class: "btn-text ws-remove-task", "aria-label": `Remove task ${t.n}: ${t.title}`, onclick: () => removeTask(p, t) }, "Remove"),
    ),
  );
}

/** Expanded Lead note card during planning (uses <div>, never nested buttons). */
function leadPlanNode(p, lead) {
  const run = p.run;
  const tasks = run.plan.tasks;
  const yours = tasks.filter((t) => t.seat === "you");
  const person = lookFor(lead);
  const portrait = h("span", { class: "ws-node-ava", "aria-hidden": "true" });
  portrait.innerHTML = pixelPersonSvg({ ...person, shirt: person.color }, 34);
  return h(
    "div",
    { class: "ws-node is-planning is-lead-plan", style: `--seat:${lead.color ?? "#fbbf24"}` },
    h(
      "div",
      { class: "ws-node-top" },
      portrait,
      h("span", { class: "ws-node-names" }, h("b", {}, seatTitle(lead)), h("span", { class: "faint" }, `Plan: ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`)),
      h("span", { class: "ws-pill p-ok" }, "PLAN READY"),
    ),
    h("div", { class: "ws-card-plan-model" }, h("span", { class: "faint" }, "AI"), seatPlanModelSelect(p, lead)),
    h("p", { class: "ws-how" }, howItWorks(tasks)),
    yours.length ? null : h("p", { class: "ws-handsoff" }, h("b", {}, "Hands-off: "), "the team does every task. You just press Run and check the result."),
    yours.length || p.noYouTasks
      ? h("div", { class: "ws-plan-you" }, check("Don't give me tasks", "Takes you off the team: the Lead gives every task to an AI. Press Plan again to use it now, or remove your tasks below.", Boolean(p.noYouTasks), async (on) => ((p.noYouTasks = on), await saveProject(p), draw())))
      : null,
  );
}

/** Expanded team-seat note card during planning (uses <div>, never nested buttons). */
function seatPlanNode(p, seat) {
  const tasks = p.run.plan.tasks;
  const key = seatKey(seat);
  const myTasks = tasks.filter((t) => t.seat === key);
  const checking = tasks.filter((t) => t.seat !== "you" && (t.checker ?? "reviewer") === key);
  const person = lookFor(seat);
  const portrait = h("span", { class: "ws-node-ava", "aria-hidden": "true" });
  portrait.innerHTML = pixelPersonSvg({ ...person, shirt: person.color }, 34);
  const pill = !seat.modelId
    ? ["NO AI", "p-warn"]
    : myTasks.length
      ? [`${myTasks.length} ${myTasks.length === 1 ? "TASK" : "TASKS"}`, "p-run"]
      : checking.length
        ? [`CHECKS ${checking.length}`, "p-ok"]
        : ["IDLE", "p-wait"];
  return h(
    "div",
    { class: "ws-node is-planning", style: `--seat:${seat.color ?? "#7aa7ff"}` },
    h(
      "div",
      { class: "ws-node-top" },
      portrait,
      h("span", { class: "ws-node-names" }, h("b", {}, seatTitle(seat)), h("span", { class: "faint" }, seat.role)),
      h("span", { class: `ws-pill ${pill[1]}` }, pill[0]),
    ),
    h("div", { class: "ws-card-plan-model" }, h("span", { class: "faint" }, "AI"), seatPlanModelSelect(p, seat)),
    myTasks.length ? h("ol", { class: "ws-card-tasks" }, myTasks.map((t) => planCardTaskItem(p, t))) : null,
    checking.length ? h("p", { class: "ws-card-checks-note" }, `Checks: ${checking.map((t) => `#${t.n} ${t.title}`).join(" · ")}`) : null,
    !myTasks.length && !checking.length ? h("p", { class: "faint ws-card-idle" }, "No task yet") : null,
  );
}

/** Expanded You card during planning when the plan assigns tasks to the person. */
function youPlanNode(p, yours) {
  const portrait = h("span", { class: "ws-node-ava", "aria-hidden": "true" });
  portrait.innerHTML = portraitSvg("advisor", 34);
  return h(
    "div",
    { class: "ws-node is-you is-planning", style: "--seat:#f472b6" },
    h(
      "div",
      { class: "ws-node-top" },
      portrait,
      h("span", { class: "ws-node-names" }, h("b", {}, "You"), h("span", { class: "faint" }, `${yours.length} ${yours.length === 1 ? "task" : "tasks"}`)),
      h("span", { class: "ws-pill p-warn" }, "YOUR TASKS"),
    ),
    h("ol", { class: "ws-card-tasks" }, yours.map((t) => planCardTaskItem(p, t))),
  );
}

/** Fallback card during planning if a task points to an orphaned/removed seat key, so no task is ever hidden. */
function unassignedPlanNode(p, orphans) {
  return h(
    "div",
    { class: "ws-node is-planning", style: "--seat:var(--warn)" },
    h(
      "div",
      { class: "ws-node-top" },
      h("span", { class: "ws-node-names" }, h("b", {}, "Unassigned tasks"), h("span", { class: "faint" }, "Pick a seat in Done by")),
      h("span", { class: "ws-pill p-warn" }, `${orphans.length}`),
    ),
    h("ol", { class: "ws-card-tasks" }, orphans.map((t) => planCardTaskItem(p, t))),
  );
}

/** Inline "+ Add agent" card at the end of the team row (NO data-key, so SVG lines ignore it). */
function addAgentCard(p) {
  const open = seatsOpen(p);
  if (!ws.addingSeat || !open) {
    return h(
      "div",
      { class: "ws-card ws-card-add" },
      h(
        "button",
        {
          type: "button",
          class: "ws-card-add-btn",
          disabled: open ? null : true,
          title: open ? "Add a seat to the table; pick its job next" : "Wait until the team has finished this step",
          onclick: () => {
            ws.addingSeat = true;
            draw();
          },
        },
        icon("plus"),
        h("span", {}, "Add agent"),
      ),
    );
  }
  const pickRole = async (roleValue) => {
    const seat = newSeat(p.seats, roleValue);
    p.seats.push(seat);
    ws.addingSeat = false;
    await saveProject(p);
    announce(`${seat.name} added. Pick its Agent and AI.`);
    draw();
    editSeat(p, seat);
  };
  return h(
    "div",
    { class: "ws-card ws-card-add is-picking", role: "group", "aria-label": "Choose a role for the new agent" },
    h("b", { class: "ws-card-add-title" }, "Add an agent"),
    [
      ["researcher", "Researcher"],
      ["builder", "Builder (changes files)"],
      ["reviewer", "Reviewer (checks work)"],
    ].map(([val, label]) =>
      h("button", { type: "button", class: "btn ws-card-role-btn", onclick: () => pickRole(val) }, label),
    ),
    h("button", { type: "button", class: "btn-text ws-card-add-cancel", onclick: () => ((ws.addingSeat = false), draw()) }, "Cancel"),
  );
}

/** Card top-right actions: Edit pencil button + drag-link handle. */
function cardActions(p, seat) {
  return h(
    "div",
    { class: "ws-card-actions" },
    h("button", { type: "button", class: "ws-card-btn ws-card-edit", "aria-label": `Edit ${seatTitle(seat)}`, title: `Edit ${seatTitle(seat)}`, onclick: () => editSeat(p, seat) }, icon("pencil")),
    linkHandle(p, seat),
  );
}

/**
 * The Team board: note cards tinted by job, with lines between them. Lines you draw ("talks to")
 * decide who may ask whom and are passed to the Lead; the plan adds "hands work to" and "checks"
 * lines, and the Lead's lines to everyone with a task. The line into the work happening now is blue.
 * While `run.status === "ready"`, the note cards expand to hold the planning controls directly.
 */
function teamBoard(p) {
  const run = p.run;
  const tasks = run?.plan?.tasks ?? [];
  const working = run?.status === "running" ? tasks[run.taskIndex] : null;
  const lead = p.seats.find((x) => x.role === "lead");
  const rest = p.seats.filter((x) => x.role !== "lead");
  const yours = tasks.filter((t) => t.seat === "you");
  const done = run?.status === "done";
  const isPlanning = run?.status === "ready" && !ws.busy && Boolean(tasks.length);
  const svg = svgEl("svg", { class: "ws-lines", "aria-hidden": "true" });
  const leadCard = (seat) =>
    h(
      "div",
      { class: `ws-card is-lead${isPlanning ? " is-planning" : ""}`, "data-key": seatKey(seat), style: `--job:${JOB_HUE[seat.role] ?? JOB_HUE.you}` },
      isPlanning ? leadPlanNode(p, seat) : seatNode(p, seat, working),
      done && !isPlanning ? h("button", { type: "button", class: "btn ws-card-cta is-ok", onclick: () => ((ws.view = "output"), draw()) }, "Check Output") : null,
      cardActions(p, seat),
    );
  const card = (seat) =>
    h(
      "div",
      { class: `ws-card${isPlanning ? " is-planning" : ""}`, "data-key": seatKey(seat), style: `--job:${JOB_HUE[seat.role] ?? JOB_HUE.you}` },
      isPlanning ? seatPlanNode(p, seat) : seatNode(p, seat, working),
      cardActions(p, seat),
    );
  const knownKeys = new Set(["you", ...rest.map(seatKey)]);
  const orphans = isPlanning ? tasks.filter((t) => !knownKeys.has(t.seat)) : [];
  const board = h(
    "div",
    { class: `ws-board is-cards${isPlanning ? " is-planning" : ""}`, role: "group", "aria-label": "The team as cards, and who works with whom" },
    svg,
    lead ? h("div", { class: "ws-board-row r-lead" }, leadCard(lead)) : null,
    h(
      "div",
      { class: "ws-board-row r-team" },
      rest.map(card),
      yours.length ? h("div", { class: `ws-card${isPlanning ? " is-planning" : ""}`, "data-key": "you", style: `--job:${JOB_HUE.you}` }, isPlanning ? youPlanNode(p, yours) : youNode(yours)) : null,
      orphans.length ? h("div", { class: "ws-card is-planning", style: "--job:var(--warn)" }, unassignedPlanNode(p, orphans)) : null,
      addAgentCard(p),
    ),
    h("button", { type: "button", class: `ws-node ws-node-end${done ? " is-done" : ""}`, onclick: () => ((ws.view = "output"), draw()) }, h("b", {}, done ? "Result ready" : "Result"), h("span", { class: "faint" }, done ? "Open the output" : "The Lead sums up after the last task")),
    linksLegend(p, tasks),
  );
  const redraw = () => drawTeamLines(board, svg, p, tasks, working, lead ? seatKey(lead) : null);
  // One observer for whichever board is on screen (the board is rebuilt on every redraw during a run).
  boardObserver?.disconnect();
  boardObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => board.isConnected && redraw()) : null;
  boardObserver ? boardObserver.observe(board) : requestAnimationFrame(redraw); // observe() draws once by itself
  return board;
}

/** The lines between cards, drawn from where the cards really are (they're under the cards, so they meet at the edges). */
function drawTeamLines(board, svg, p, tasks, working, leadKey) {
  const box = board.getBoundingClientRect();
  if (!box.width) return;
  svg.setAttribute("viewBox", `0 0 ${box.width} ${box.height}`);
  svg.setAttribute("width", String(box.width));
  svg.setAttribute("height", String(box.height));
  const rel = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top };
  };
  const rects = Object.fromEntries([...board.querySelectorAll(".r-team .ws-card[data-key]")].map((el) => [el.dataset.key, rel(el)]));
  const lead = leadKey ? rel(board.querySelector(`.ws-card[data-key="${CSS.escape(leadKey)}"]`)) : null;
  const doers = [...new Set(tasks.map((t) => t.seat))].filter((k) => k && k !== leadKey);
  const live = new Set(working ? [working.seat, working.state === "review" ? working.checker ?? "reviewer" : leadKey] : []);
  const lastTask = tasks.at(-1);
  const lastKey = lastTask ? (lastTask.checker && lastTask.checker !== "none" ? lastTask.checker : lastTask.seat) : null;
  const routes = teamRoutes({ rects, lead, leadKey, doers, links: teamLinks(tasks, p.links ?? []), live, end: rel(board.querySelector(".ws-node-end")), lastKey, done: p.run?.status === "done" });
  // Small arrowheads, one per kind of line (and blue for the work happening now).
  const marker = (id) => svgEl("marker", { id: `ws-arr-${id}`, viewBox: "0 0 8 8", refX: "7", refY: "4", markerWidth: "7", markerHeight: "7", markerUnits: "userSpaceOnUse", orient: "auto" }, svgEl("path", { d: "M1,1 L7,4 L1,7 Z", class: `ws-arr k-${id}` }));
  const defs = svgEl("defs", {}, ["lead", "hands", "checks", "done", "on"].map(marker));
  svg.replaceChildren(
    defs,
    ...routes.map((r) => svgEl("path", { d: r.d, class: `ws-line k-${r.kind}${r.on ? " is-on" : ""}`, "marker-end": r.arrow ? `url(#ws-arr-${r.on ? "on" : r.kind})` : null })),
  );
}

/** What the lines mean, and how to draw your own. */
function linksLegend(p, tasks) {
  const mine = (p.links ?? []).length;
  return h(
    "div",
    { class: "ws-lines-legend" },
    h("span", {}, h("i", { class: "k-talks", "aria-hidden": "true" }), "talks to (you drew it)"),
    h("span", {}, h("i", { class: "k-hands", "aria-hidden": "true" }), "hands work to"),
    h("span", {}, h("i", { class: "k-checks", "aria-hidden": "true" }), "checks"),
    h("span", {}, h("i", { class: "k-lead", "aria-hidden": "true" }), "the Lead hands out tasks"),
    h("span", {}, h("i", { class: "k-on", "aria-hidden": "true" }), "working now"),
    h("span", { class: "faint" }, `Drag the ⟷ on a card onto another card to connect or disconnect them, or press it to choose. Connected seats can ask each other a question (not along the Lead's lines).${mine || tasks.length ? "" : " The Lead plans around the lines you draw."}`),
  );
}

/** The ⟷ on a card: drag it onto another card to add or remove a line. Clicking it opens the card. */
function linkHandle(p, seat) {
  const handle = h("button", { type: "button", class: "ws-link-handle", "aria-label": `Choose who the ${seat.name} works with (or drag onto another card)`, title: "Drag onto another card to connect them, or click to choose" }, "⟷");
  let start = null;
  handle.addEventListener("pointerdown", (e) => {
    start = { x: e.clientX, y: e.clientY };
    handle.setPointerCapture(e.pointerId);
    handle.classList.add("is-dragging");
  });
  handle.addEventListener("pointercancel", () => ((start = null), handle.classList.remove("is-dragging")));
  handle.addEventListener("pointerup", (e) => {
    handle.classList.remove("is-dragging");
    const moved = start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8;
    start = null;
    if (!moved) return; // a click: handled below
    handle.dataset.dragged = "1";
    const k = document.elementFromPoint(e.clientX, e.clientY)?.closest(".ws-card")?.dataset.key;
    if (k && k !== "you" && k !== seatKey(seat)) toggleLink(p, seatKey(seat), k);
  });
  handle.addEventListener("click", () => {
    if (handle.dataset.dragged) return void delete handle.dataset.dragged;
    editSeat(p, seat);
  });
  return handle;
}

/** Add or remove the line between two seats (saved with the project). */
async function toggleLink(p, a, b) {
  const has = (p.links ?? []).some((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a));
  p.links = has ? p.links.filter((l) => !((l.a === a && l.b === b) || (l.a === b && l.b === a))) : [...(p.links ?? []), { a, b }];
  await saveProject(p);
  draw();
  const name = (k) => seatByKey(p.seats, k)?.name ?? k;
  announce(has ? `The ${name(a)} and the ${name(b)} are no longer connected` : `Connected the ${name(a)} and the ${name(b)}`);
}

/** What a seat's panel holds: a note while the Lead plans, its Agent and AI, and who it works with. */
function seatPanel(p, seat) {
  return [seatLocked(p, seat) && p.run?.status === "planning" ? h("p", { class: "faint" }, "The Lead is planning right now. You can change its Agent and AI when the plan is ready.") : null, seatCard(p, seat), worksWith(p, seat)].filter(Boolean);
}

/** In a seat's panel: which seats it works with (the keyboard way to draw lines). */
function worksWith(p, seat) {
  const others = p.seats.filter((s) => s !== seat);
  if (!others.length) return null;
  const me = seatKey(seat);
  return h(
    "fieldset",
    { class: "ws-works-with" },
    h("legend", {}, "Works with"),
    others.map((o) => {
      const k = seatKey(o);
      const on = (p.links ?? []).some((l) => (l.a === me && l.b === k) || (l.a === k && l.b === me));
      const box = h("input", { type: "checkbox", checked: on ? true : null, "aria-label": `${seatTitle(seat)} works with ${seatTitle(o)}` });
      box.addEventListener("change", () => toggleLink(p, me, k));
      return h("label", { class: "ws-check" }, box, ` ${seatTitle(o)}`);
    }),
    h("p", { class: "faint" }, "Connected seats can ask each other a question (when that's turned on in the Plan tab), and the Lead plans them to work together."),
  );
}

/** One seat as a box: portrait, name, AI, a status pill, what it's doing, and its AI's use in this project. */
function seatNode(p, seat, working) {
  const run = p.run;
  const tasks = run?.plan?.tasks ?? [];
  const key = seatKey(seat);
  // Tasks this seat does or checks (your own tasks have no AI checker).
  const mine = tasks.filter((t) => t.seat === key || (t.seat !== "you" && (t.checker ?? "reviewer") === key));
  let pill = ["READY", "p-wait"];
  let active = false;
  if (!seat.modelId) pill = ["NO AI", "p-warn"];
  else if (seat.role === "lead") {
    const st = run?.status;
    pill = st === "planning" ? ["PLANNING", "p-run"] : st === "questions" ? ["ASKING YOU", "p-warn"] : st === "done" ? ["RESULTS PUBLISHED", "p-ok"] : run?.plan ? ["PLANNED", "p-ok"] : ["READY", "p-wait"];
    active = ws.busy && (st === "planning" || ws.live?.seat === seat.name);
  } else if (working && working.seat === key && working.state === "working") [pill, active] = [["WORKING", "p-run"], true];
  else if (working && (working.checker ?? "reviewer") === key && working.state === "review") [pill, active] = [["CHECKING", "p-run"], true];
  else if (mine.length && mine.every((t) => t.state === "passed")) pill = ["DONE", "p-ok"];
  else if (mine.some((t) => t.state === "needs-you")) pill = ["NEEDS YOU", "p-warn"];
  else if (mine.length) pill = ["WAITING", "p-wait"];
  const doing = currentTask(run, seat.role, key) ?? (mine[0] ? `Task ${mine[0].n}: ${mine[0].title}` : SEAT_ROLES.find((r) => r.role === seat.role)?.job ?? "");
  const used = p.usage?.[seat.modelId];
  // The same little person as in the office above (lib/pixelPerson.js), in its AI's color.
  const person = lookFor(seat);
  const portrait = h("span", { class: "ws-node-ava", "aria-hidden": "true" });
  portrait.innerHTML = pixelPersonSvg({ ...person, shirt: person.color }, 34);
  const live = active && ws.live && ws.live.seat === seat.name ? h("span", { class: "ws-node-live" }, liveTail(ws.live.text)) : null;
  const price = findModel(seat.modelId)?.subscription ? "your plan" : used?.cost ? `$${used.cost.toFixed(3)}` : "free";
  return h(
    "button",
    { type: "button", class: `ws-node${active ? " is-active" : ""}`, style: `--seat:${seat.color ?? "#7aa7ff"}`, "aria-label": `${seatTitle(seat)}: change its Agent or AI`, "aria-describedby": `ws-node-st-${key}`, onclick: () => editSeat(p, seat) },
    h("span", { class: "ws-node-top" }, portrait, h("span", { class: "ws-node-names" }, h("b", {}, seatTitle(seat)), h("span", { class: "faint" }, seat.modelId ? modelLabel(seat.modelId) : "Pick an AI")), h("span", { class: `ws-pill ${pill[1]}`, id: `ws-node-st-${key}` }, pill[0])),
    h("span", { class: "ws-node-doing" }, doing),
    live,
    used ? h("span", { class: "ws-node-use", title: "This AI's total in this project" }, `${shortCount(used.inTok + used.outTok)} tokens · ${price}`) : null,
  );
}

/** You, when the plan gives you tasks. */
function youNode(yours) {
  const turn = yours.find((t) => t.state === "yours");
  const allDone = yours.every((t) => t.state === "passed");
  const portrait = h("span", { class: "ws-node-ava", "aria-hidden": "true" });
  portrait.innerHTML = portraitSvg("advisor", 34);
  return h(
    "div",
    { class: `ws-node is-you${turn ? " is-active" : ""}`, style: "--seat:#f472b6" },
    h("span", { class: "ws-node-top" }, portrait, h("span", { class: "ws-node-names" }, h("b", {}, "You"), h("span", { class: "faint" }, `${yours.length} ${yours.length === 1 ? "task" : "tasks"}`)), h("span", { class: `ws-pill ${turn ? "p-warn" : allDone ? "p-ok" : "p-wait"}` }, turn ? "YOUR TURN" : allDone ? "DONE" : "LATER")),
    h("span", { class: "ws-node-doing" }, turn ? turn.title : yours[0].title),
  );
}

/** The last words an AI is writing, for its box on the board (file contents are left out). */
function liveTail(text) {
  const plain = String(text ?? "").replace(/<rt-file\s+path="([^"]+)"[\s\S]*?(<\/rt-file>|$)/g, "[writing $1]").replace(/\s+/g, " ").trim();
  return plain.length > 140 ? `…${plain.slice(-140)}` : plain || "Thinking…";
}

/** A seat's Agent and AI, in a side panel (the same controls the seat cards had). */
function editSeat(p, seat) {
  const done = h("button", { type: "button", class: "btn btn-primary" }, "Done");
  const box = h("div", { class: "ws-seat-edit" }, ...seatPanel(p, seat));
  const close = infoDialog({ title: seatTitle(seat), content: box, actions: [done] });
  ws.editing = { seat, box, close };
  done.addEventListener("click", () => close());
  document.querySelector("dialog.sheet[open]")?.addEventListener("close", () => {
    if (ws.editing?.box === box) ws.editing = null;
  });
}

/** After a redraw: refresh the open seat panel (an Agent may have filled in its AI), or close it if the seat is gone. */
function refreshSeatPanel(p) {
  const e = ws.editing;
  if (!e || !e.box.isConnected) return;
  if (!p || !p.seats.includes(e.seat)) return e.close();
  const focusedLabel = e.box.contains(document.activeElement) ? document.activeElement.getAttribute("aria-label") : null;
  e.box.replaceChildren(...seatPanel(p, e.seat));
  if (focusedLabel) e.box.querySelector(`[aria-label="${CSS.escape(focusedLabel)}"]`)?.focus();
}

// ---------- The Result card ----------
// What the person came for, first: the Lead's summary, every task's answer, and the files
// that were made, with the main one shown right there. The checks and the full conversation
// are folded underneath.

function resultCard(p) {
  const run = p.run;
  const tasks = run.plan?.tasks ?? [];
  const summary = [...p.messages].reverse().find((m) => m.kind === "summary");
  const made = Object.entries(run.made ?? {});
  const have = new Set(ws.files.map(([f]) => f));
  // attempts/ holds both Builders' tries in a comparison: the winner's files are already in the project.
  const saved = made.filter(([path, what]) => what === "saved" && have.has(path) && !path.startsWith("attempts/")).map(([path]) => path);
  const other = made.filter(([, what]) => what !== "saved");
  const passed = tasks.filter((t) => t.state === "passed").length;
  const md = (text) => {
    const el = h("div", { class: "ws-msg-text md" });
    el.innerHTML = renderMarkdown(text ?? "");
    return el;
  };
  const results = [...(run.results ?? [])].sort((a, b) => a.n - b.n);
  // The main thing that was made, shown in full right here: a note or text file other than the
  // README (that's usually the answer, like notes/laptops.md), else the README.
  const readable = (f) => /\.(md|txt|csv)$/i.test(f);
  const isReadme = (f) => /(^|\/)readme\.md$/i.test(f);
  const main = saved.find((f) => readable(f) && !isReadme(f)) ?? saved.find(isReadme);
  const peek = main ? h("div", { class: "ws-mainfile-body" }) : null;
  const fillPeek = (t) => {
    const text = t.length > 12000 ? `${t.slice(0, 12000)}\n\n…(the rest is in the file: press Open)` : t;
    if (/\.md$/i.test(main)) {
      peek.className = "ws-mainfile-body ws-msg-text md";
      peek.innerHTML = renderMarkdown(text);
    } else peek.replaceChildren(h("pre", { class: "ws-peek" }, text));
  };
  if (peek) {
    const row = ws.files.find(([f]) => f === main);
    const cacheKey = `${p.folder}:${main}:${row?.[1]}:${row?.[2]}`; // name, size and time: re-read only if it changed
    if (ws.peekCache.size > 20) ws.peekCache.clear();
    if (ws.peekCache.has(cacheKey)) fillPeek(ws.peekCache.get(cacheKey));
    else {
      peek.append(h("p", { class: "faint" }, "Loading…"));
      projectIO()
        .readFile(p.folder, main)
        .then((t) => (ws.peekCache.set(cacheKey, t), fillPeek(t)))
        .catch(() => peek.replaceChildren(h("p", { class: "faint" }, "Couldn't show it here. Press Open.")));
    }
  }
  const openIt = (path) => async () => {
    ws.rightCollapsed = false;
    await openFile(p, path);
  };
  const preview = (path) => () => {
    ws.rightCollapsed = false;
    ws.openFile = null;
    ws.previewPage = path;
    draw();
  };
  const downloadIt = (path) => async () => {
    try {
      const bytes = await projectIO().readBytes(p.folder, path);
      const mime = /\.stl$/i.test(path) ? "model/stl" : /\.gcode$/i.test(path) ? "text/plain;charset=utf-8" : "application/octet-stream";
      downloadBlob(path.split("/").pop() || path, new Blob([bytes], { type: mime }));
    } catch (err) {
      showMessage(`Couldn't download ${path} (${err?.message ?? err}). Try again.`);
    }
  };
  const openInBambu = (path) => async () => {
    try {
      const io = projectIO();
      if (io.openInSlicer) await io.openInSlicer(p.folder, path, "bambu");
      else await io.openInApp(p.folder, path);
    } catch (err) {
      showMessage(`Couldn't open ${path} in Bambu Studio (${err?.message ?? err}). Install Bambu Studio (or another slicer), then try again.`);
    }
  };
  const main3d = saved.find((f) => /\.stl$/i.test(f)) ?? saved.find(is3dFile);
  let inline3d = null;
  if (main3d) {
    const row = ws.files.find(([f]) => f === main3d) ?? [];
    const holder = h("div", { class: "ws-mainfile-3d-body" }, h("p", { class: "faint" }, "Loading 3D preview..."));
    import("./preview3d.js")
      .then(({ preview3dPanel }) => {
        if (!holder.isConnected) return;
        holder.replaceChildren(preview3dPanel({ io: projectIO(), folder: p.folder, path: main3d, stamp: `${row[1]}:${row[2]}`, canOpen: isTauri(), compact: true, bedSpec: projectBedSpec(p), onBedChange: (spec) => setProjectBed(p, spec), onMessage: showMessage }));
      })
      .catch((err) => {
        if (!holder.isConnected) return;
        holder.replaceChildren(h("p", { class: "faint" }, `The 3D preview couldn't load (${err?.message ?? err}).`));
      });
    const popBtn = h("button", { type: "button", class: "btn-text", title: "Open a larger view of this 3D preview" }, "Pop out");
    popBtn.addEventListener("click", () => openPreviewPopout(p, main3d, [main3d], popBtn));
    inline3d = h("div", { class: "ws-mainfile ws-mainfile-3d", role: "region", "aria-label": `3D preview of ${main3d}` }, h("div", { class: "ws-mainfile-head" }, h("span", { class: "ws-mono" }, main3d), popBtn), holder);
  }
  const copy = h("button", { type: "button", class: "btn" }, "Copy result");
  copy.addEventListener("click", () => {
    const text = [summary?.text ?? "", ...results.map((r) => `Task ${r.n} (${r.seat}):\n${r.text}`), saved.length ? `Files: ${saved.join(", ")}` : ""].filter(Boolean).join("\n\n");
    if (!navigator.clipboard) return showMessage("Copying isn't available here. Select the text and press Ctrl+C.");
    navigator.clipboard.writeText(text).then(() => announce("Result copied"), () => showMessage("Couldn't copy. Select the text and press Ctrl+C."));
  });
  return h(
    "section",
    { class: "ws-result", "aria-label": "Result" },
    h("div", { class: "ws-result-head" }, h("span", { class: "ws-pill p-ok" }, "RESULT"), h("b", {}, `${passed} of ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} done`), h("span", { class: "faint" }, `$${(run.spent ?? 0).toFixed(3)} this run`)),
    summary ? md(summary.text) : h("p", { class: "faint" }, "The Lead didn't write a summary (the spending limit may have stopped it). Every answer is below."),
    results.length ? h("div", { class: "ws-answers" }, h("span", { class: "ws-mono faint" }, "What each task produced"), results.map((r) => h("div", { class: "ws-answer", style: `--seat:${p.seats.find((x) => x.name === r.seat)?.color ?? "#8a92a0"}` }, h("span", { class: "faint" }, `Task ${r.n} · ${r.seat}`), md(r.text.length >= 1500 ? `${r.text}…\n\n_(Shortened here: the full answer is in the conversation below.)_` : r.text)))) : null,
    saved.length
      ? h(
          "div",
          { class: "ws-made" },
          h("span", { class: "ws-mono faint" }, "Files made"),
          saved.map((path) =>
            h(
              "div",
              { class: "ws-made-row" },
              h("code", {}, path),
              h(
                "span",
                { class: "ws-made-btns" },
                h("button", { type: "button", class: "btn", onclick: openIt(path) }, "Open"),
                /\.html?$/i.test(path) ? h("button", { type: "button", class: "btn", onclick: preview(path) }, "Preview") : null,
                is3dFile(path) ? h("button", { type: "button", class: "btn", onclick: preview(path) }, "3D Preview") : null,
                is3dFile(path) ? h("button", { type: "button", class: "btn", onclick: downloadIt(path) }, icon("download"), "Download") : null,
                is3dFile(path) && isTauri() ? h("button", { type: "button", class: "btn btn-primary", onclick: openInBambu(path) }, "Open in Bambu Studio") : null,
              ),
            ),
          ),
          inline3d,
          peek ? h("div", { class: "ws-mainfile", role: "region", "aria-label": main }, h("div", { class: "ws-mainfile-head" }, h("span", { class: "ws-mono" }, main)), peek) : null,
        )
      : run.made
        ? null
        : h("p", { class: "faint" }, "This run is from before version 1.0.3, so its files aren't listed here. They're on the Files tab."),
    other.length ? h("p", { class: "faint" }, other.map(([path, what]) => ({ deleted: `Deleted ${path}`, kept: `Kept ${path} (you said no to deleting it)`, ran: `Ran ${path} (it may have changed other files)` })[what] ?? `${path}: ${what}`).join(" · ")) : null,
    h("div", { class: "ws-result-btns" }, copy, isTauri() ? h("button", { type: "button", class: "btn", onclick: () => projectIO().openFolder(p.folder) }, icon("folder"), "Show folder") : null),
  );
}

/** Tokens and cost per AI for this project, with a bar of each AI's share (owner request, v1.0.3). */
function usageStrip(p) {
  const rows = usageRows(p);
  const money = (usd) => (usd ? `$${usd < 0.01 ? usd.toFixed(4) : usd.toFixed(3)}` : "free");
  if (!rows.length) return p.spentTotal ? h("div", { class: "ws-usage" }, h("span", { class: "ws-mono faint" }, "This project"), h("span", { class: "faint" }, `${money(p.spentTotal)} so far. Tokens per AI are counted from the next answer.`)) : null;
  const color = (i) => (i < 7 ? `var(--series-${i + 1})` : "var(--series-other)");
  const total = rows.reduce((s, r) => s + r.tokens, 0);
  const plan = (id) => Boolean(findModel(id)?.subscription);
  return h(
    "div",
    { class: "ws-usage", role: "group", "aria-label": "What this project used, per AI" },
    h("span", { class: "ws-mono faint" }, "This project"),
    rows.map((r, i) =>
      h(
        "span",
        { class: "ws-usage-row", title: `${modelLabel(r.modelId)}: ${r.calls} ${r.calls === 1 ? "call" : "calls"}, ${formatCount(r.inTok)} in / ${formatCount(r.outTok)} out` },
        h("span", { class: "swatch", style: `background:${color(i)}`, "aria-hidden": "true" }),
        h("b", {}, modelLabel(r.modelId)),
        ` ${shortCount(r.tokens)} · ${plan(r.modelId) ? "your plan" : money(r.cost)}`,
      ),
    ),
    h("b", { class: "ws-usage-total" }, `${shortCount(total)} tokens · ${money(p.spentTotal ?? 0)}`),
    h("div", { class: "ws-usage-bar", "aria-hidden": "true" }, rows.map((r, i) => h("span", { style: `flex:${Math.max(r.share, 0.01)};background:${color(i)}` }))),
  );
}

/** Simple | Team: one AI answering in one conversation, or the whole table with a plan. */
function modeSwitch(p) {
  const mode = modeOf(p);
  const set = async (m) => {
    if (m === mode) return;
    p.mode = m;
    await saveProject(p);
    draw();
    setTimeout(() => viewEl.querySelector(`.ws-mode button[data-mode="${m}"]`)?.focus(), 0);
  };
  return h(
    "div",
    { class: "segmented ws-mode", role: "group", "aria-label": "How this project works" },
    h("button", { type: "button", "data-mode": "simple", "aria-pressed": String(mode === "simple"), title: "One AI answers in one conversation (cheapest)", onclick: () => set("simple") }, "Simple"),
    h("button", { type: "button", "data-mode": "team", "aria-pressed": String(mode === "team"), title: "The Lead plans, the team works and checks (costs more)", onclick: () => set("team") }, "Team"),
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
    const boardLive = viewEl?.querySelector(".ws-node-live");
    if (boardLive) return void (boardLive.textContent = liveTail(ws.live.text));
    const box = viewEl?.querySelector(".ws-msg.is-live .ws-msg-text");
    if (!box) return draw(); // the bubble isn't on screen yet
    const list = viewEl.querySelector(".ws-msgs");
    const atBottom = list && list.scrollHeight - list.scrollTop - list.clientHeight < 60;
    box.innerHTML = liveHtml(ws.live?.text);
    if (list && atBottom) list.scrollTop = list.scrollHeight;
  }, 150);
}

/** A seat's job (for added seats) and Remove. The Lead always stays: it plans. */
function seatTools(p, seat) {
  const inUse = (p.run?.plan?.tasks ?? []).some((t) => (t.seat === seatKey(seat) || t.checker === seatKey(seat)) && t.state !== "passed");
  const remove = h("button", { type: "button", class: "btn-text", disabled: ws.busy || inUse ? true : null, title: inUse ? "A task in the current plan uses this seat: change it on the Plan tab first" : `Remove ${seat.name}` }, "Remove");
  remove.addEventListener("click", async () => {
    if (!(await confirmDialog({ title: `Remove ${seatTitle(seat)}?`, message: "This seat leaves the table. Its past messages stay in the conversation.", confirmLabel: "Remove" }))) return;
    p.seats = p.seats.filter((s) => s !== seat);
    await saveProject(p);
    announce(`${seat.name} removed`);
    draw();
  });
  return h("div", { class: "ws-seat-tools" }, remove);
}

/**
 * Can seats be added or changed now? Yes when the table is free, and also while the Lead is
 * planning (owner request 2026-11-29): only the Lead is working then. A seat added now is left out of
 * the plan being made (give it tasks on the plan card); a seat already sent to the Lead keeps its tasks.
 */
const seatsOpen = (p) => !ws.busy || p.run?.status === "planning";
/** Is this seat's Agent and AI locked right now? (While planning: only the Lead's.) */
const seatLocked = (p, seat) => ws.busy && !(p.run?.status === "planning" && seat.role !== "lead");

/** + Add an agent: a new seat with a job (Researcher, Builder or Reviewer), then pick its Agent and AI. */
function addSeatButton(p) {
  const role = h("select", { class: "input ws-mini-select", "aria-label": "Job of the new seat" }, [["researcher", "Researcher"], ["builder", "Builder (changes files)"], ["reviewer", "Reviewer (checks work)"]].map(([v, l]) => h("option", { value: v }, l)));
  if (!seatsOpen(p)) role.disabled = true;
  const add = h("button", { type: "button", class: "btn", disabled: seatsOpen(p) ? null : true, title: seatsOpen(p) ? "Add a seat to the table; pick its Agent and AI next" : "Wait until the team has finished this step" }, icon("plus"), "Add an agent");
  add.addEventListener("click", async () => {
    const seat = newSeat(p.seats, role.value);
    p.seats.push(seat);
    await saveProject(p);
    announce(`${seat.name} added. Pick its Agent and AI.`);
    draw();
    editSeat(p, seat); // its Agent and AI are picked in its panel
  });
  return h("div", { class: "ws-add-seat" }, role, add);
}

/** "Researcher · Travel Planner" when an Agent sits in the seat. */
function seatTitle(seat) {
  const a = seat.agentId ? state.personas.find((x) => x.id === seat.agentId) : null;
  return a ? `${seat.name} · ${a.name}` : seat.name;
}

const seatColor = (p, role) => p.seats.find((s) => s.role === role)?.color ?? "#8a92a0";
/** Save the project, then redraw (failureCoachUi.js's buttons change a message or the run). */
const saveAndDraw = async (proj) => (await saveProject(proj), draw());

function messageView(p, m) {
  if (m.from === "you") return h("div", { class: "ws-msg is-you" }, h("div", { class: "ws-msg-text" }, m.kind === "note" ? `Note for the ${m.to}${m.readAt ? " (read)" : ""}: ${m.text}` : m.text));
  if (m.kind === "approval") return approvalCard(m);
  const seatOf = p.seats.find((s) => s.name === m.seat);
  const who = m.from === "app" ? h("b", {}, "Roundtable") : [h("b", {}, seatOf ? seatTitle(seatOf) : m.seat ?? m.from), m.modelId ? ` · ${modelLabel(m.modelId)}` : "", m.round ? ` · round ${m.round} of ${p.run?.cap ?? 3}` : ""];
  const body = h("div", { class: "ws-msg-text md" });
  body.innerHTML = renderMarkdown(m.text ?? "");
  return h(
    "div",
    { class: `ws-msg k-${m.kind ?? "chat"}${m.from === "app" ? " is-app" : ""}`, style: `--seat:${seatColor(p, m.from)}` },
    h("div", { class: "ws-msg-who" }, who, m.cost ? h("span", { class: "faint" }, ` · $${m.cost.toFixed(3)}`) : null),
    body,
    m.kind === "answer" ? saveAnswerButton(p, m) : null,
    m.kind === "coach" ? coachActionButtons(p, m, (suggested) => applyCoachFix(p, suggested)) : null,
    m.kind === "lesson" ? lessonButtons(p, m, saveAndDraw) : null, // a hard task's lesson: one click sends it to Brain suggestions
    m.checks ? h("ul", { class: "ws-checks" }, m.checks.map((c) => h("li", {}, h("span", { class: c.pass ? "ws-pass" : "ws-fail" }, c.pass ? "PASS" : "FAIL"), ` ${c.check}`, c.why ? h("span", { class: "faint" }, ` · ${c.why}`) : null))) : null,
    m.chips?.length ? h("div", { class: "ws-chips" }, h("span", { class: "faint" }, "From your Brain:"), m.chips.map((c) => h("button", { type: "button", class: "ws-brainchip", onclick: () => showInBrain({ path: c, view: "note" }) }, c))) : null,
    m.brainQueued?.length ? h("p", { class: "faint" }, `Suggested for your Brain (waiting for your OK on the Brain page): ${m.brainQueued.join(", ")}`) : null,
  );
}

/** "Save to project": the answer becomes a note file in the project (kept, and seen by later answers). */
function saveAnswerButton(p, m) {
  if (m.savedAs) return h("p", { class: "faint" }, `Saved to ${m.savedAs}.`);
  const btn = h("button", { type: "button", class: "btn btn-ghost" }, icon("note"), "Save to project");
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const n = (p.messages.filter((x) => x.savedAs).length ?? 0) + 1;
      const path = answerFileName(m.text, n);
      await deps(p).files.write(path, `${m.text}\n`);
      m.savedAs = path;
      await saveProject(p);
      await refreshFiles();
      announce(`Saved to ${path}`);
      draw();
    } catch (err) {
      btn.disabled = false;
      showMessage(`Couldn't save it (${err?.message ?? err}). Try again.`);
    }
  });
  return h("div", { class: "ws-save-row" }, btn);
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

/** Apply a Failure Coach's suggested prompt right inside the project and start a fresh plan. */
function applyCoachFix(p, suggested) {
  const clean = String(suggested ?? "").trim();
  if (!clean || ws.busy) return;
  p.goal = clean;
  p.messages.push({ id: `y${Date.now().toString(36)}`, from: "you", kind: "goal", text: `Updated goal from Failure Coach:\n${clean}`, at: new Date().toISOString() });
  ws.target = "team";
  step(() => intake(p, deps(p)));
}

/** The buttons under the conversation for the run's state: Run, Continue, Try again, Stop. */
function actionBar(p) {
  const run = p.run;
  if (ws.busy) return h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn", onclick: stopNow }, icon("stop"), "Stop"));
  if (!run || ["idle", "done"].includes(run.status)) {
    if (!p.goal) return null;
    const lead = p.seats.find((s) => s.role === "lead");
    const cost = callCost(lead?.modelId, "x".repeat(6000 + p.goal.length), "plan", state.settings.priceOverrides ?? {});
    const onTeamDone = run?.status === "done" && currentView(p) === "team" && (state.settings.officeShow ?? "both") === "office";
    return h(
      "div",
      { class: "ws-actions" },
      onTeamDone ? h("button", { type: "button", class: "btn btn-primary", onclick: () => ((ws.view = "output"), draw()) }, "Open Output") : null,
      h("button", { type: "button", class: onTeamDone ? "btn" : "btn btn-primary", onclick: () => step(() => intake(p, deps(p))) }, run?.status === "done" ? "Plan the next step" : "Plan it"),
      h("span", { class: "faint" }, `The Lead plans first: about ${cost === null ? "an unknown amount" : cost < 0.01 ? "under $0.01" : `$${cost.toFixed(2)}`}. Nothing else runs until you press Run.`),
    );
  }
  if (run.status === "ready") {
    // When the Team board's expanded planning cards are visible, keep a compact Run/Plan-again strip underneath;
    // when on Output or Office-only view, keep the full ws-plan-card so every planning control stays accessible.
    if (isPlanningBoard(p)) {
      return h(
        "div",
        { class: "ws-plan-strip" },
        h("span", { class: "faint" }, `Plan: ${run.plan.tasks.length} ${run.plan.tasks.length === 1 ? "task" : "tasks"} · Estimated ${rangeText(run.estimate ?? { low: 0, high: 0 })} · stops at ${dollars(run.limit)} to ask`),
        h(
          "div",
          { class: "ws-actions" },
          h("button", { type: "button", class: "btn btn-primary", onclick: () => step(() => runPlan(p, deps(p))) }, "Run"),
          h("button", { type: "button", class: "btn", onclick: () => step(() => intake(p, deps(p))) }, "Plan again"),
        ),
      );
    }
    return h(
      "div",
      { class: "ws-plan-card" },
      h("div", { class: "ws-plan-head" }, h("b", {}, `Plan: ${run.plan.tasks.length} ${run.plan.tasks.length === 1 ? "task" : "tasks"}`), h("span", { class: "faint" }, `Estimated ${rangeText(run.estimate ?? { low: 0, high: 0 })} · stops at ${dollars(run.limit)} to ask${run.estimate?.unknown ? " (AIs with no known price aren't counted toward the limit)" : ""}`)),
      h("p", { class: "ws-how" }, howItWorks(run.plan.tasks)),
      run.plan.tasks.some((t) => t.seat === "you") ? null : h("p", { class: "ws-handsoff" }, h("b", {}, "Hands-off: "), "the team does every task. You just press Run and check the result."),
      planModels(p),
      run.plan.tasks.some((t) => t.seat === "you") || p.noYouTasks ? h("div", { class: "ws-plan-you" }, check("Don't give me tasks", "Takes you off the team: the Lead gives every task to an AI. Press Plan again to use it now, or remove your tasks below.", Boolean(p.noYouTasks), async (on) => ((p.noYouTasks = on), await saveProject(p), draw()))) : null,
      h("ol", { class: "ws-plan-tasks" }, run.plan.tasks.map((t) => planTaskEditor(p, t))),
      h("p", { class: "faint" }, "You can change which AI each seat uses, and who does and checks each task, before you press Run."),
      h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => step(() => runPlan(p, deps(p))) }, "Run"), h("button", { type: "button", class: "btn", onclick: () => step(() => intake(p, deps(p))) }, "Plan again")),
    );
  }
  if (run.status === "waiting") {
    const t = run.plan.tasks.find((x) => x.state === "yours");
    if (t) {
      return h(
        "div",
        { class: "ws-yours-card" },
        h("span", { class: "ws-mono" }, "YOUR TURN"),
        h("b", {}, t.title),
        t.due ? h("span", { class: "faint" }, dueText(t.due)) : null,
        t.checks.length ? h("p", { class: "faint" }, `Done when: ${t.checks.join("; ")}`) : null,
        h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => doneDialog(p, t) }, "Mark done"), h("button", { type: "button", class: "btn", onclick: () => focusOn(p, t) }, "Focus 25 min"), h("button", { type: "button", class: "btn", onclick: () => breakDown(p, t) }, "Break it down")),
      );
    }
  }
  // What the rest of the plan may cost, shown before you press Continue or Try again.
  const left = (run.plan?.tasks ?? []).filter((t) => t.state !== "passed" && t.seat !== "you");
  const leftCost = left.length ? h("span", { class: "faint" }, `What's left: ${rangeText(estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: left, seats: p.seats, cap: run.cap, asks: Boolean(p.allowAsk), promptChars: p.run?.promptChars, fixRound: Boolean(p.runToEnd) }))}`) : null;
  if (["paused", "stopped"].includes(run.status)) return h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => step(() => runPlan(p, deps(p))) }, "Continue"), h("button", { type: "button", class: "btn", onclick: () => step(() => intake(p, deps(p))) }, "Plan again"), explainButton(p, () => deps(p), saveAndDraw), leftCost);
  if (run.status === "stuck") return h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn btn-primary", onclick: () => step(() => runPlan(p, deps(p))) }, "Try again"), h("button", { type: "button", class: "btn", onclick: () => step(() => intake(p, deps(p))) }, "Plan again"), explainButton(p, () => deps(p), saveAndDraw), leftCost);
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
  const hasCoach = (p.messages ?? []).some((m) => m.kind === "coach");
  const activeSeats = p.seats.filter((s) => s.modelId);
  const validTargets = new Set(["team", ...(hasCoach ? ["coach"] : []), ...activeSeats.map(seatKey)]);
  if (!validTargets.has(ws.target)) ws.target = "team";
  const talkingCoach = hasCoach && ws.target === "coach";
  const pickedSeat = !talkingCoach && ws.target !== "team" ? activeSeats.find((s) => seatKey(s) === ws.target) ?? null : null;
  const running = p.run?.status === "running";
  // When targeting a specific seat while the team is actively running, the composer stays open for dropping a desk note!
  const canDropMidRun = Boolean(pickedSeat && running);
  const disabled = ws.busy && !canDropMidRun;
  const answeringLead = questions && !talkingCoach && (!pickedSeat || pickedSeat.role === "lead");
  const placeholder = answeringLead
    ? "Answer the Lead's questions..."
    : talkingCoach
      ? "Ask the Failure Coach a follow-up question (stays in Output)..."
      : pickedSeat
        ? running
          ? `Drop a note on the ${pickedSeat.name}'s desk (read at their next step)`
          : `Message the ${pickedSeat.name} directly (answers right away)`
        : "Talk to the team, pick a seat above, or type @Builder to message one seat";
  const btnLabel = answeringLead ? "Answer" : talkingCoach ? "Ask coach" : canDropMidRun ? "Drop note" : "Send";

  const box = h("textarea", {
    class: "input ws-input",
    rows: 2,
    placeholder,
    "aria-label": answeringLead ? "Answer the Lead's questions" : talkingCoach ? "Ask Failure Coach" : pickedSeat ? `Message ${pickedSeat.name}` : "Message the team",
    disabled: disabled ? true : null,
  });
  box.value = ws.draft;
  box.addEventListener("input", () => (ws.draft = box.value));

  const sendIt = () => {
    const text = box.value.trim();
    if (!text || disabled) return;
    if (talkingCoach) {
      ws.draft = "";
      box.value = "";
      return step(() => askCoachFollowUp(p, () => deps(p), text, saveAndDraw));
    }
    const mention = mentionedSeat(text, p.seats);
    if (mention && !answeringLead) {
      ws.draft = "";
      return step(() => messageSeat(p, deps(p), mention.seat, mention.text));
    }
    if (answeringLead) {
      ws.draft = "";
      ws.target = "team";
      p.messages.push({ id: `y${Date.now()}`, from: "you", kind: "answers", text, at: new Date().toISOString() });
      return step(() => intake(p, deps(p), { answers: text }));
    }
    // Specific seat selected: messages directly when free, or drops a desk note while the team is running.
    if (pickedSeat) {
      if (deskNote(p, pickedSeat, text) === false) return;
      ws.draft = "";
      box.value = "";
      return;
    }
    ws.draft = "";
    // A new request: it becomes the goal for the next plan.
    if (p.run?.plan && ["ready", "paused", "stopped", "stuck", "waiting"].includes(p.run.status)) {
      // Also while the table waits on your task: a change of mind (new details, other options) must be possible.
      const waitingNote = p.run.status === "waiting" ? 'The table is waiting on your task. To finish that task instead, press "Mark done". ' : "";
      return confirmDialog({ title: "Start a new plan?", message: `${waitingNote}This replaces the current plan with a new one for this request; the Lead sees your earlier goal and the notes made so far. Files the table already made are kept. To talk to one seat without replanning, pick that seat above or start with @Builder.`, confirmLabel: "New plan" }).then((ok) => {
        if (!ok) return (ws.draft = text), draw();
        p.messages.push({ id: `y${Date.now()}`, from: "you", kind: "goal", text, at: new Date().toISOString() });
        p.goal = `${p.goal}\n\nNext request: ${text}`;
        return step(() => intake(p, deps(p)));
      });
    }
    p.messages.push({ id: `y${Date.now()}`, from: "you", kind: "goal", text, at: new Date().toISOString() });
    // Something more from you adds to the goal (a second message used to replace the whole goal).
    p.goal = p.goal ? `${p.goal}\n\n${p.run?.status === "done" ? "Next request" : "More from you"}: ${text}` : text;
    if (p.run?.status === "done") p.run = { ...p.run, status: "idle", plan: null, taskIndex: 0, spent: 0, results: [] };
    return step(() => intake(p, deps(p)));
  };
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendIt();
    }
  });

  // One unified recipient bar replaces the old separate office note box.
  const officeVisible = currentView(p) === "team" && (state.settings.officeShow ?? "both") !== "boxes";
  const env = officeVisible
    ? h("div", {
        class: "ws-office-env",
        draggable: "true",
        title: "Drag onto anyone in the office to drop your message on their desk",
        "aria-label": "Drag onto anyone in the office to drop your message on their desk",
      })
    : null;
  if (env) {
    env.innerHTML = '<svg viewBox="0 0 24 18" width="22" height="16" aria-hidden="true"><rect x="1" y="1" width="22" height="16" rx="2" fill="#fff6dc" stroke="#8a6a3a" stroke-width="1.5"/><path d="M2 2l10 8 10-8" fill="none" stroke="#8a6a3a" stroke-width="1.5"/><circle cx="12" cy="12" r="2" fill="#c0392b"/></svg>';
    env.addEventListener("dragstart", (e) => {
      e.dataTransfer.setData("application/x-roundtable-note", "1");
      e.dataTransfer.effectAllowed = "copy";
    });
  }
  const choices = [
    { key: "team", label: questions ? "Answer Lead" : "Team" },
    ...(hasCoach ? [{ key: "coach", label: "Failure Coach" }] : []),
    ...activeSeats.map((s) => ({ key: seatKey(s), label: s.name })),
  ];
  const buttons = choices.map(({ key, label }) => {
    const on = ws.target === key;
    const btn = h(
      "button",
      {
        type: "button",
        role: "radio",
        "aria-checked": String(on),
        tabindex: on ? "0" : "-1",
        "data-target": key,
      },
      label,
    );
    btn.addEventListener("click", () => {
      ws.target = key;
      draw();
      setTimeout(() => viewEl?.querySelector(".ws-composer .ws-input")?.focus(), 0);
    });
    return btn;
  });
  const group = h("div", { class: "ws-office-to", role: "radiogroup", "aria-label": "Send message to" }, buttons);
  group.addEventListener("keydown", (e) => {
    const stepDir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!stepDir) return;
    const idx = buttons.indexOf(document.activeElement);
    if (idx < 0) return;
    e.preventDefault();
    const next = buttons[(idx + stepDir + buttons.length) % buttons.length];
    ws.target = next.dataset.target;
    draw();
    setTimeout(() => viewEl?.querySelector(`.ws-compose-to button[data-target="${CSS.escape(ws.target)}"]`)?.focus(), 0);
  });
  const targetBar = h(
    "div",
    { class: "ws-compose-to" },
    env,
    h("span", { class: "faint ws-compose-label" }, "To:"),
    group,
    officeVisible && pickedSeat && running ? h("span", { class: "faint ws-compose-hint" }, "Droid delivers to their desk") : null,
  );

  return h(
    "div",
    { class: "ws-composer is-unified" },
    targetBar,
    h("div", { class: "ws-composer-row" }, box, h("button", { type: "button", class: "btn btn-primary", disabled: disabled ? true : null, onclick: sendIt }, icon("send"), btnLabel)),
  );
}

// ---------- Plan helpers (the final phase) ----------

const seatName = (p, key) => (key === "you" ? "You" : key === "none" ? "nobody" : (() => { const s = seatByKey(p.seats, key); return s ? seatTitle(s) : key; })());

/**
 * "Compare with Builder 2": both Builders do this task in their own folders, the checker
 * picks the better one, and the winner's files go into the project. Only for Builder tasks
 * when another Builder seat has an AI.
 */
function compareControl(p, t) {
  const doer = seatByKey(p.seats, t.seat);
  if (doer?.role !== "builder" || !t.checker || t.checker === "none") return null;
  const rivals = p.seats.filter((s) => s.role === "builder" && s.modelId && s !== doer);
  if (!rivals.length) return null;
  const sel = h(
    "select",
    { class: "input ws-mini-select", "aria-label": `Compare task ${t.n} with another Builder` },
    h("option", { value: "" }, "no comparison"),
    rivals.map((s) => h("option", { value: seatKey(s), selected: seatKey(s) === t.compareWith ? true : null }, `compare with ${seatTitle(s)}`)),
  );
  sel.addEventListener("change", async () => {
    t.compareWith = sel.value || undefined;
    p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: p.run.plan.tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run?.promptChars, fixRound: Boolean(p.runToEnd) });
    await saveProject(p);
    draw();
  });
  return h("label", {}, " · ", sel);
}

/**
 * The plan card's "Who works on this plan": every seat at the table (the ones with no task say so),
 * with the AI it runs on and a picker to change it, plus "Add an agent". A change re-prices the plan.
 */
function planModels(p) {
  const tasks = p.run?.plan?.tasks ?? [];
  const used = new Set(tasks.flatMap((t) => [t.seat, t.checker, t.compareWith]).filter((k) => k && k !== "you" && k !== "none"));
  // Every seat, so one added here can get its AI and then be picked in "Done by" below.
  const seats = p.seats;
  const models = usableModels();
  return h(
    "div",
    { class: "ws-plan-models", role: "group", "aria-label": "Which AI each seat uses" },
    h("span", { class: "ws-mono faint" }, "WHO WORKS ON THIS PLAN"),
    seats.map((s) => {
      const sel = h(
        "select",
        { class: "input ws-mini-select", "aria-label": `AI for the ${seatTitle(s)}`, disabled: ws.busy ? true : null },
        s.modelId ? null : h("option", { value: "" }, "Pick an AI"),
        // The seat's AI stays listed even when it's hidden or off right now, so the picker never shows the wrong one.
        s.modelId && !models.some((m) => m.id === s.modelId) ? h("option", { value: s.modelId, selected: true }, `${modelLabel(s.modelId)} (not available now)`) : null,
        models.map((m) => h("option", { value: m.id, selected: m.id === s.modelId ? true : null }, m.label)),
      );
      sel.addEventListener("change", async () => {
        s.modelId = sel.value || null;
        p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: p.run.plan.tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run?.promptChars, fixRound: Boolean(p.runToEnd) });
        await saveProject(p);
        draw();
        announce(`${seatTitle(s)} now uses ${modelLabel(s.modelId)}`);
      });
      const idle = s.role !== "lead" && !used.has(seatKey(s));
      return h("label", { class: "ws-plan-model", style: `--seat:${s.color ?? "var(--accent)"}` }, h("b", {}, seatTitle(s)), sel, idle ? h("span", { class: "faint" }, "no task yet") : null);
    }),
    addSeatButton(p),
    h("span", { class: "faint ws-plan-models-hint" }, "A new seat can be picked in the task lists below once it has an AI (Reviewers only check work)."),
  );
}

/** One task in the plan card: who does it and who checks it can be changed before Run. */
function planTaskEditor(p, t) {
  const doers = [...p.seats.filter((s) => s.role !== "lead" && s.role !== "reviewer" && s.modelId).map(seatKey), "you"]; // Reviewers check, they don't do
  const checkers = p.seats.filter((s) => s.role !== "lead" && s.modelId && seatKey(s) !== t.seat).map(seatKey);
  const pick = (label, value, options, onPick) => {
    // Each choice names the seat's AI too, so the plan shows which model does what.
    const withModel = (r) => { const s = seatByKey(p.seats, r); return s?.modelId ? `${seatName(p, r)} (${modelLabel(s.modelId)})` : seatName(p, r); };
    // The task's current seat is always listed (even with no AI now), so the card never shows a different one.
    const all = value && !options.includes(value) ? [value, ...options] : options;
    const sel = h("select", { class: "input ws-mini-select", "aria-label": `${label} for task ${t.n}` }, all.map((r) => h("option", { value: r, selected: r === value ? true : null }, options.includes(r) ? withModel(r) : `${seatName(p, r)} (needs an AI)`)));
    sel.addEventListener("change", async () => {
      onPick(sel.value);
      p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: p.run.plan.tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run?.promptChars, fixRound: Boolean(p.runToEnd) });
      await saveProject(p);
      draw();
    });
    return sel;
  };
  return h(
    "li",
    {},
    h("b", {}, t.title),
    h("div", { class: "ws-task-who" },
      h("label", {}, "Done by ", pick("Done by", t.seat, doers, (v) => {
        t.seat = v;
        if (v === "you") t.checker = "none";
        else if (t.checker === v || !t.checker || t.checker === "none") t.checker = seatKey(p.seats.find((s) => s.role === "reviewer" && s.modelId && seatKey(s) !== v) ?? p.seats.find((s) => s.role !== "lead" && s.modelId && seatKey(s) !== v)) ?? "none";
      })),
      h("label", {}, " checked by ", pick("Checked by", t.checker ?? "none", [...checkers, ...(t.seat === "you" ? ["none"] : [])], (v) => (t.checker = v))),
      compareControl(p, t),
      t.uses?.length ? h("span", { class: "faint" }, ` · builds on ${t.uses.join(" and ")}`) : null,
      t.due ? h("span", { class: "faint" }, ` · ${dueText(t.due)}`) : null,
      h("button", { type: "button", class: "btn-text", onclick: () => breakDown(p, t) }, "Break it down"),
      h("button", { type: "button", class: "btn-text ws-remove-task", "aria-label": `Remove task ${t.n}: ${t.title}`, onclick: () => removeTask(p, t) }, "Remove"),
    ),
    h("ul", {}, t.checks.map((c) => h("li", { class: "faint" }, c))),
  );
}

/** Remove a task from the plan before Run (yours or an AI's); the others are numbered again. */
async function removeTask(p, t) {
  const tasks = p.run?.plan?.tasks;
  const at = tasks ? tasks.indexOf(t) : -1;
  if (at < 0) return;
  tasks.splice(at, 1);
  const newN = new Map();
  tasks.forEach((x, i) => {
    newN.set(x.n, i + 1);
    x.n = i + 1;
  });
  for (const x of tasks) x.uses = (x.uses ?? []).map((u) => newN.get(u)).filter((u) => u && u < x.n); // "builds on" the removed task is dropped
  if (!tasks.length) {
    p.run.plan = null;
    p.run.status = "idle";
  } else p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run?.promptChars, fixRound: Boolean(p.runToEnd) });
  await saveProject(p);
  draw();
  announce(`Removed task: ${t.title}`);
}

/** Your turn: tick a task done (with an optional note the next seats see). */
async function doneDialog(p, t) {
  const note = h("textarea", { class: "input", rows: 3, placeholder: "Anything the table should know? (optional: what you booked, decided, found...)", "aria-label": "Note for the table" });
  const ok = h("button", { type: "button", class: "btn btn-primary" }, "Mark done");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({ title: `Done: ${t.title}?`, content: h("div", { class: "ws-new" }, t.checks.length ? h("p", { class: "muted" }, `Done when: ${t.checks.join("; ")}`) : null, note), actions: [ok, cancel] });
  cancel.addEventListener("click", () => close());
  ok.addEventListener("click", () => {
    close();
    step(() => markYoursDone(p, deps(p), t.n, note.value));
  });
  setTimeout(() => note.focus(), 0);
}

/** Focus for 25 minutes on one of your tasks. */
function focusOn(p, t) {
  openFocus({
    title: t.title,
    project: p.name,
    onEnd: async ({ done, note }) => {
      // What got done goes to the project's progress notes in the Brain, as a suggestion you approve.
      if (note) await proposeChange({ file: `projects/${p.folder}/progress.md`, action: "append", text: progressLine(note, t.title), seat: "You (focus session)", from: p.name, why: "From a focus session" });
      if (done) return step(() => markYoursDone(p, deps(p), t.n, note));
      if (note) {
        p.messages.push({ id: `f${Date.now()}`, from: "you", kind: "focus", text: `Focus session on task ${t.n}: ${note}`, at: new Date().toISOString() });
        saveProject(p).then(draw);
      }
    },
  });
}

/** "Too big? Break it down": the Lead's AI splits one task into smaller ones (cost shown first). */
function breakDown(p, t) {
  const lead = p.seats.find((s) => s.role === "lead");
  if (!lead?.modelId) return showMessage("Pick an AI for the Lead seat first: it does the breaking down.");
  const size = h("select", { class: "input", "aria-label": "How small" }, Object.entries({ few: "A few steps", small: "Small steps", tiny: "Tiny steps (a few minutes each)" }).map(([v, l]) => h("option", { value: v, selected: v === "small" ? true : null }, l)));
  const costLine = h("p", { class: "faint" });
  const showCost = () => {
    const c = callCost(lead.modelId, breakdownPrompt(t, size.value, p.name), "plan", state.settings.priceOverrides ?? {});
    costLine.textContent = c === null ? `${modelLabel(lead.modelId)}: price unknown.` : c === 0 ? `${modelLabel(lead.modelId)}: free.` : `About $${c.toFixed(4)} with ${modelLabel(lead.modelId)}.`;
  };
  size.addEventListener("change", showCost);
  showCost();
  const go = h("button", { type: "button", class: "btn btn-primary" }, "Break it down");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({ title: `Break down: ${t.title}`, content: h("div", { class: "ws-new" }, h("p", { class: "muted" }, "Splits this task into smaller steps that are easier to start. The first step is always tiny."), h("label", { class: "field-label" }, "How small", size), costLine), actions: [go, cancel] });
  cancel.addEventListener("click", () => close());
  go.addEventListener("click", () => {
    close();
    step(async () => {
      const res = await send({ modelId: lead.modelId, messages: [{ role: "user", content: breakdownPrompt(t, size.value, p.name) }], kind: "agent", signal: ws.controller?.signal });
      countCall(p, lead.modelId, { costUsd: res.costUsd, inTok: res.inputTokens, outTok: res.outputTokens });
      const steps = parseSteps(res.text);
      if (!steps.length) return showMessage("The AI didn't give any steps. Try again or pick another AI for the Lead.");
      const tasks = p.run.plan.tasks;
      const at = tasks.indexOf(t);
      if (at === -1) return showMessage("That task isn't in the plan any more.");
      const parts = steps.map((title, i) => ({ ...t, title, n: 0, state: t.state === "yours" && i === 0 ? "yours" : "todo", round: 0, lastReview: undefined, checks: i === steps.length - 1 ? t.checks : [`Done: ${title}`], uses: i === 0 ? t.uses : [] }));
      tasks.splice(at, 1, ...parts);
      // Number the tasks again and point "builds on" at the last step of a split task.
      const newN = new Map();
      tasks.forEach((x, i) => {
        const old = x.n;
        x.n = i + 1;
        if (old) newN.set(old, i + 1);
      });
      newN.set(t.n, at + parts.length);
      for (const x of tasks) x.uses = (x.uses ?? []).map((u) => newN.get(u) ?? u).filter((u) => u < x.n);
      if (p.run.taskIndex > at) p.run.taskIndex += parts.length - 1;
      p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run?.promptChars, fixRound: Boolean(p.runToEnd) });
      p.messages.push({ id: `b${Date.now()}`, from: "app", kind: "note", text: `Broke "${t.title}" into ${parts.length} steps:\n${parts.map((x) => `${x.n}. ${x.title}`).join("\n")}`, at: new Date().toISOString() });
      await saveProject(p);
    });
  });
}

/** Save a finished project as a template in the Brain (templates/<folder>.md). */
async function saveAsTemplate(p) {
  const tasks = p.run?.plan?.tasks ?? [];
  const text = `# Template: ${p.name}\n\nKind: ${p.kind}\n\n## Goal\n\n${p.goal}\n\n## Done checks\n\n${(p.checks ?? []).map((c) => `- [ ] ${c}`).join("\n")}\n\n## A plan that worked\n\n${tasks.map((t) => `${t.n}. ${t.title} (${seatName(p, t.seat)}${t.checker && t.checker !== "none" ? `, checked by ${seatName(p, t.checker)}` : ""})${t.checks.length ? `\n   - ${t.checks.join("\n   - ")}` : ""}`).join("\n")}\n`;
  const r = await writeNote(`templates/${p.folder}.md`, text, { seat: "You", approver: "you", action: "create" });
  showMessage(r.ok ? `Saved as a template: templates/${p.folder}.md in your Brain. It shows up under "From your templates" in New project.` : r.error);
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
    // Simple mode's Agent: its name, instructions and usual AI (Agents page).
    agent: (id) => {
      const a = id ? state.personas.find((x) => x.id === id) : null;
      return a ? { name: a.name, instructions: a.instructions ?? "", modelId: agentModelId(a, usableModels()) } : null;
    },
    ask: async ({ seat, modelId, system, prompt, kind }) => {
      ws.live = { seat: seat.name, role: seat.role, modelId, text: "" };
      drawSoon();
      try {
        const res = await send({ modelId, system, messages: [{ role: "user", content: prompt }], kind: "agent", signal: ws.controller?.signal, onToken: (t) => ((ws.live.text += t), updateLive()) });
        return { text: res.text, costUsd: res.costUsd ?? 0, inTok: res.inputTokens, outTok: res.outputTokens };
      } finally {
        ws.live = null;
      }
    },
    // system: the seat's job, rules, Brain notes and Agent; the app gets them at the top of its prompt.
    runAgent: async ({ seat, modelId, prompt, system }) => {
      ws.live = { seat: seat.name, role: seat.role, modelId, text: "" };
      drawSoon();
      try {
        const res = await send({ modelId, system, messages: [{ role: "user", content: prompt }], kind: "agent", agentFolder: p.folder, signal: ws.controller?.signal, onToken: (t) => ((ws.live.text += t), updateLive()) });
        return { text: res.text, costUsd: res.costUsd ?? 0, inTok: res.inputTokens, outTok: res.outputTokens };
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
    // The project brief is pinned; opts: mode, budget, role. Its Brain notes are under projects/<the project's
    // real folder> (projects.js), which differs from its name when the name was taken ("bakery-2") or changed.
    notes: (q, opts = {}) => notesFor(q, { ...opts, project: ws.project ? (p.folder ? `projects/${p.folder}` : projectFolder(p.name)) : null }),
    priceOverrides: () => state.settings.priceOverrides ?? {}, // the person's own prices count toward the limit
    queueSuggestions,
    // The Brain at every seat (seatBrain.js): look-ups, reusable assets and learnings. Reads only the
    // notes a chat may be sent; saving straight away follows the Growth Mode (AI Agent Training).
    brainSearch: async (query) => searchNotes(query, await notesForSeats()),
    brainRead: async (path, role) => {
      const f = (await notesForSeats()).find((x) => x.path === String(path).replace(/^\/+/, ""));
      if (!f) return null;
      // The agent rules note: only the rules that are on and are for this seat (never the others' or the off ones).
      return f.path === RULES_NOTE ? rulesText(parseRules(f.text), role) || "(No rules for you.)" : f.text;
    },
    brainAssets: async (question) => findReusableAssets(question, await notesForSeats()),
    saveLearning,
    growthMode: () => (GROWTH_MODES.includes(state.settings.growthMode) ? state.settings.growthMode : DEFAULT_GROWTH_MODE),
    captureFolders: () => state.settings.captureFolders,
    isLocal: (id) => findModel(id)?.provider === "ollama" || isLocalModel(id), // free on this PC (Ollama, LM Studio): more Lifelines
    save: (proj) => saveProject(proj).then(() => refreshAttention()), // the Projects dot follows the run
    emit: (ev) => {
      if (ev.type === "brain-beam") return tell("brain-beam", ev); // a seat read or added a note: the Brain map shows it, no redraw here
      if (ev.type === "message" && ["work", "chat"].includes(ev.message.kind)) refreshFiles().then(drawSoon);
      drawSoon();
    },
    stopped: () => ws.stop,
    labelOf: modelLabel,
  };
}

// ---------- Guardrails Ribbon (restrictions, locked files, build volume, budget & run mode) ----------

async function syncRulesFile(p) {
  try {
    await projectIO().writeFile(p.folder, RULES_FILE, rulesMarkdown(p));
    await refreshFiles();
  } catch {
    /* RULES.md is a plain-English mirror; the project record still enforces every rule */
  }
}

/** Compact always-visible strip of active project guardrails right under the project header. */
function guardrailsRibbon(p) {
  const counts = restrictionCounts(p);
  const printProj = isPrintProject(p.kind, p.goal);
  const bed = printProj && p.printBed ? resolveBed(p.printBed, null) : null;
  const volLabel = bed ? `Volume: ${bed.custom ? "Custom" : bed.name} (${bed.w}x${bed.d}x${bed.h})` : "Volume: Auto";
  const rulesLabel = counts.activeRules ? `Rules: ${counts.activeRules}` : "+ Rules";
  const lockLabel = counts.lockedFiles ? `Locked: ${counts.lockedFiles}` : "Lock files";
  const budgetLabel = `Limit: ${dollars(p.limit ?? DEFAULT_LIMIT)} · ${p.cap ?? DEFAULT_CAP}r`;
  const modeBits = [p.autopilot ? "Autopilot" : p.runToEnd ? "Run to end" : null, p.askWrites ? "Ask writes" : null].filter(Boolean);
  const modeLabel = modeBits.length ? modeBits.join(" · ") : "Run controls";

  const chip = (label, active, title, onclick) =>
    h("button", { type: "button", class: `ws-guard-chip${active ? " is-set" : ""}`, title, onclick }, label);

  return h(
    "div",
    { class: "ws-guardrails", role: "region", "aria-label": "Project guardrails and restrictions" },
    h("span", { class: "ws-mono faint ws-guard-tag" }, "GUARDRAILS"),
    printProj ? chip(volLabel, Boolean(bed), "Set the printer or custom build volume boundary (hard-enforced)", () => openVolumeDialog(p)) : null,
    chip(rulesLabel, counts.activeRules > 0, "Add or toggle Do-Not-Cross project rules (synced to RULES.md)", () => openRulesDialog(p)),
    chip(lockLabel, counts.lockedFiles > 0, "Lock files read-only so agents cannot edit or delete them", () => openLockedFilesDialog(p)),
    chip(budgetLabel, false, "Set spending limit and review rounds per task", () => openRunControlsDialog(p)),
    chip(modeLabel, Boolean(p.autopilot || p.askWrites), "Autopilot, approval gates, and team options", () => openRunControlsDialog(p)),
  );
}

function openVolumeDialog(p) {
  const close = infoDialog({
    title: "Printer & build volume boundary",
    content: h("div", { class: "ws-new" }, printBedControl(p)),
    actions: [h("button", { type: "button", class: "btn btn-primary", onclick: async () => { await syncRulesFile(p); close(); draw(); } }, "Done")],
  });
}

function openRulesDialog(p) {
  const data = normalizeRestrictions(p);
  const listEl = h("ul", { class: "ws-rules-list" });
  const input = h("input", { class: "input", type: "text", placeholder: "Add a Do-Not-Cross rule (e.g. Keep total weight under 150 g, No external libraries)", "aria-label": "New project rule" });
  const saveRules = async () => {
    p.restrictions = { rules: data.rules, lockedFiles: data.lockedFiles };
    await saveProject(p);
    await syncRulesFile(p);
    draw();
  };
  const renderList = () => {
    if (!data.rules.length) {
      listEl.replaceChildren(h("li", { class: "faint" }, "No project rules yet. Add any hard boundary you want the Lead, Builder and Reviewer to obey."));
      return;
    }
    listEl.replaceChildren(
      ...data.rules.map((r, i) => {
        const box = h("input", { type: "checkbox", checked: r.on ? true : null, "aria-label": `Enable rule: ${r.text}` });
        box.addEventListener("change", () => ((r.on = box.checked), saveRules()));
        const del = h("button", { type: "button", class: "btn-text", "aria-label": `Remove rule: ${r.text}`, onclick: () => { data.rules.splice(i, 1); renderList(); saveRules(); } }, "Remove");
        return h("li", { class: "ws-rule-row" }, h("label", {}, box, ` ${r.text}`), del);
      }),
    );
  };
  const addRule = () => {
    const text = input.value.trim();
    if (!text) return;
    data.rules.push({ text, on: true });
    input.value = "";
    renderList();
    saveRules();
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addRule(); } });
  renderList();
  const close = infoDialog({
    title: "Do-Not-Cross project rules",
    content: h(
      "div",
      { class: "ws-new" },
      h("p", { class: "muted" }, `Every enabled rule is injected into the Lead, Builder and Reviewer prompts and saved to ${RULES_FILE}.`),
      h("div", { class: "ws-rule-add" }, input, h("button", { type: "button", class: "btn btn-primary", onclick: addRule }, "Add")),
      listEl,
    ),
    actions: [h("button", { type: "button", class: "btn", onclick: () => close() }, "Close")],
  });
  setTimeout(() => input.focus(), 0);
}

function openLockedFilesDialog(p) {
  const data = normalizeRestrictions(p);
  const paths = ws.files.map(([path]) => path).filter((path) => path !== RULES_FILE);
  const listEl = paths.length
    ? h(
        "ul",
        { class: "ws-rules-list" },
        paths.map((path) => {
          const box = h("input", { type: "checkbox", checked: isLockedFile(path, data.lockedFiles) ? true : null, "aria-label": `Lock ${path} read-only` });
          box.addEventListener("change", async () => {
            const set = new Set(data.lockedFiles);
            if (box.checked) set.add(path);
            else for (const existing of [...set]) if (existing.toLowerCase() === path.toLowerCase()) set.delete(existing);
            data.lockedFiles = [...set];
            p.restrictions = { rules: data.rules, lockedFiles: data.lockedFiles };
            await saveProject(p);
            await syncRulesFile(p);
            draw();
          });
          return h("li", { class: "ws-rule-row" }, h("label", {}, box, " ", h("span", { class: "ws-mono" }, path)));
        }),
      )
    : h("p", { class: "faint" }, "No project files to lock yet. Once files exist in the folder, tick any file here to make it strictly read-only.");
  const close = infoDialog({
    title: "Protected files (read-only lock)",
    content: h("div", { class: "ws-new" }, h("p", { class: "muted" }, "Agents can read locked files, but Roundtable hard-blocks any edit, overwrite, or delete on them."), listEl),
    actions: [h("button", { type: "button", class: "btn", onclick: () => close() }, "Close")],
  });
}

function openRunControlsDialog(p) {
  const close = infoDialog({
    title: "Budget, rounds & run controls",
    content: h(
      "div",
      { class: "ws-new" },
      runSettings(p),
      p.run?.status === "done" ? h("button", { type: "button", class: "btn", onclick: () => { close(); saveAsTemplate(p); } }, "Save project as a template") : null,
    ),
    actions: [h("button", { type: "button", class: "btn btn-primary", onclick: () => close() }, "Done")],
  });
}

// ---------- Right panel: single unified Files & Preview pane (zero tabs) ----------

function projectPanel(p) {
  return h("div", { class: "ws-panel" }, h("div", { class: "ws-panel-body" }, filesAndPreviewPane(p)));
}

/** A checkbox with a short explanation under it. */
function check(label, help, on, onChange) {
  const box = h("input", { type: "checkbox", checked: on ? true : null, disabled: ws.busy ? true : null });
  box.addEventListener("change", () => onChange(box.checked));
  return h("div", { class: "ws-check" }, h("label", {}, box, ` ${label}`), h("p", { class: "faint" }, help));
}

/** The project's run settings: when to stop and ask about money, and how many review rounds. */
/** Active printer/build volume for 3D preview & agent boundary (project selection first, else goal match). */
function projectBedSpec(p) {
  if (p?.printBed) return p.printBed;
  const found = detectPrinter(p?.goal ?? "");
  return found.named ? found.bed.id : null;
}

/** Save the selected printer or custom build volume on the project record (syncs to Lead, Builder & Reviewer). */
async function setProjectBed(p, spec, { redraw = false } = {}) {
  if (!p) return;
  p.printBed = spec || null;
  await saveProject(p);
  if (redraw) draw();
}

function printBedControl(p) {
  if (!isPrintProject(p.kind, p.goal)) return null;
  const current = p.printBed ? resolveBed(p.printBed, null) : null;
  const currentVal = !current ? "" : current.custom ? CUSTOM_BED_ID : current.id;
  const dims = current?.custom ? { w: current.w, d: current.d, h: current.h } : { w: 220, d: 220, h: 250 };
  const picker = h(
    "select",
    { class: "input", "aria-label": "Printer and build volume boundary", disabled: ws.busy ? true : null },
    [
      h("option", { value: "", selected: currentVal === "" ? true : null }, "Auto (from goal or printing.md)"),
      ...BEDS.map((b) => h("option", { value: b.id, selected: currentVal === b.id ? true : null }, bedVolumeLabel(b))),
      h("option", { value: CUSTOM_BED_ID, selected: currentVal === CUSTOM_BED_ID ? true : null }, "Custom build table..."),
    ],
  );
  const dim = (label, val) =>
    h("input", {
      type: "number",
      class: "input ws-num-input",
      min: String(CUSTOM_BED_LIMITS.min),
      max: String(CUSTOM_BED_LIMITS.max),
      step: "1",
      value: String(val),
      disabled: ws.busy ? true : null,
      "aria-label": `${label} in millimetres`,
    });
  const wIn = dim("Custom build table width X", dims.w);
  const dIn = dim("Custom build table depth Y", dims.d);
  const hIn = dim("Custom build table height Z", dims.h);
  const customRow = h(
    "div",
    { class: "ws-bed-custom", hidden: currentVal !== CUSTOM_BED_ID },
    h("label", {}, "X ", wIn),
    h("label", {}, "Y ", dIn),
    h("label", {}, "Z ", hIn),
    h("span", { class: "faint" }, "mm"),
  );
  picker.addEventListener("change", () => {
    const val = picker.value;
    if (!val) return setProjectBed(p, null, { redraw: true });
    if (val === CUSTOM_BED_ID) {
      const b = customBed({ w: wIn.value, d: dIn.value, h: hIn.value });
      return setProjectBed(p, { id: CUSTOM_BED_ID, w: b.w, d: b.d, h: b.h }, { redraw: true });
    }
    return setProjectBed(p, val, { redraw: true });
  });
  for (const inp of [wIn, dIn, hIn]) {
    inp.addEventListener("change", () => {
      const b = customBed({ w: wIn.value, d: dIn.value, h: hIn.value });
      wIn.value = String(b.w);
      dIn.value = String(b.d);
      hIn.value = String(b.h);
      setProjectBed(p, { id: CUSTOM_BED_ID, w: b.w, d: b.d, h: b.h }, { redraw: true });
    });
  }
  const activeNote = current
    ? `Hard boundary active: ${current.w} x ${current.d} x ${current.h} mm${current.blocked?.length ? " (includes blocked plate zone)" : ""}. Given to the Lead, Builder and Reviewer — models crossing it are rejected for $0.`
    : "Pick your printer (or a custom table) to enforce its build volume as a hard boundary for the Builder and Reviewer.";
  return h("div", { class: "ws-bed-box" }, h("label", {}, "Printer / build volume ", picker), customRow, h("p", { class: "faint" }, activeNote));
}

function runSettings(p) {
  // Sub-cent limits work ($0.005): a typed amount keeps 4 decimals and is never rounded down to 0 (limitFrom).
  const limit = h("input", { class: "input ws-num-input", type: "number", min: "0.001", step: "0.005", value: String(p.limit ?? DEFAULT_LIMIT), "aria-label": "Stop to ask when a run would cost more than this many dollars", disabled: ws.busy ? true : null });
  limit.addEventListener("change", async () => {
    p.limit = limitFrom(limit.value);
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
    printBedControl(p),
    h("label", {}, "Stop and ask past $", limit, h("span", { class: "faint" }, " per run")),
    h("label", {}, "Review rounds per task: ", cap),
    check("Autopilot (recommended)", "The team runs the whole project like a company: the Lead writes the project's done checks, nobody gives you tasks, teammates can ask each other, and the team keeps going until the checks pass. It still stops at your spending limit.", Boolean(p.autopilot), async (on) => {
      p.autopilot = on;
      if (on) Object.assign(p, { runToEnd: true, noYouTasks: true, allowAsk: true }); // one switch for the hands-off setup; each can still be changed below
      if (p.run?.plan) p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: p.run.plan.tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run.promptChars, fixRound: Boolean(p.runToEnd) });
      await saveProject(p);
      draw();
    }),
    check("Run to the end", "After the last task, the Lead checks the project's done checks and adds up to 3 fix rounds if any fail. It still stops for your OK and at the spending limit.", Boolean(p.runToEnd), async (on) => {
      p.runToEnd = on;
      if (p.run?.plan) p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: p.run.plan.tasks, seats: p.seats, cap: p.run.cap, asks: Boolean(p.allowAsk), promptChars: p.run.promptChars, fixRound: on });
      await saveProject(p);
      draw();
    }),
    check("Coach mode", "The Lead gives you the parts worth learning (a first draft, a decision) and the AIs coach and check instead of doing it all.", Boolean(p.coach), async (on) => ((p.coach = on), await saveProject(p), draw())),
    check("Don't give me tasks", "The Lead gives every task to an AI seat, never to you.", Boolean(p.noYouTasks), async (on) => ((p.noYouTasks = on), await saveProject(p), draw())),
    check("Let teammates ask each other", "A seat may ask one short question to a seat it's connected to on the Team board before it works (an extra call, counted in the estimate).", Boolean(p.allowAsk), async (on) => {
      p.allowAsk = on;
      if (p.run?.plan) p.run.estimate = estimateRun({ overrides: state.settings.priceOverrides ?? {}, tasks: p.run.plan.tasks, seats: p.seats, cap: p.run.cap, asks: on, promptChars: p.run.promptChars, fixRound: Boolean(p.runToEnd) }); // the possible extra calls are in the price
      await saveProject(p);
      draw();
    }),
    check("Ask before each file change", "Every file a Builder saves waits for your OK first. Researcher notes, and edits by Claude Code in agent mode, aren't asked. Deletes, commands and installs always ask.", Boolean(p.askWrites), async (on) => ((p.askWrites = on), await saveProject(p), draw())),
    h("p", { class: "faint" }, "The limit applies to the next plan and to each Continue; rounds apply to the next plan. Local AIs and your subscription plans cost nothing here; AIs with no known price aren't counted."),
  );
}

function planTab(p) {
  const tasks = p.run?.plan?.tasks ?? [];
  if (!tasks.length && modeOf(p) === "simple") {
    return [strip("04", "Plan"), h("div", { class: "ws-pad" }, h("p", { class: "faint" }, 'Simple mode: one AI answers in the conversation. For a to-do list, tasks and checked work, press "Plan and run with the team".'), p.checks?.length ? [h("p", {}, h("b", {}, "Project done checks")), h("ul", { class: "ws-plain" }, p.checks.map((c) => h("li", {}, c)))] : null)];
  }
  if (!tasks.length) {
    return [strip("04", "Pipeline"), h("div", { class: "ws-pad" }, h("p", { class: "faint" }, "No plan yet. The Lead writes one when you press Plan it."), p.checks?.length ? [h("p", {}, h("b", {}, "Project done checks")), h("ul", { class: "ws-plain" }, p.checks.map((c) => h("li", {}, c)))] : null), runSettings(p)];
  }
  return [
    strip("04", "Pipeline", h("span", { class: "faint" }, progressText(tasks))),
    h("p", { class: "ws-pad ws-how" }, howItWorks(tasks)),
    h(
      "div",
      { class: "ws-pad ws-pipeline" },
      tasks.map((t) =>
        h(
          "details",
          { class: `ws-task t-${t.state}`, open: t.state !== "passed" && t.state !== "todo" ? true : null },
          h("summary", {}, h("span", { class: "ws-mono ws-task-state" }, { todo: "TO DO", working: "WORKING", review: "REVIEW", passed: "PASSED", failed: "FAILED", yours: "YOUR TURN", "needs-you": "NEEDS YOU" }[t.state] ?? t.state), ` ${t.n}. ${t.title}`),
          h("p", { class: "faint ws-flow" }, taskFlow(t, (r) => seatName(p, r))),
          t.seat === "you" && t.state !== "passed" ? h("div", { class: "ws-actions" }, h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, onclick: () => doneDialog(p, t) }, "Mark done"), h("button", { type: "button", class: "btn", onclick: () => focusOn(p, t) }, "Focus 25 min")) : null,
          ["todo", "yours"].includes(t.state) && !ws.busy && p.run.status !== "running" ? h("button", { type: "button", class: "btn-text", onclick: () => breakDown(p, t) }, "Break it down") : null,
          h("ul", { class: "ws-checks" }, t.checks.map((c, i) => {
            const r = t.lastReview?.[i];
            return h("li", {}, r ? h("span", { class: r.pass ? "ws-pass" : "ws-fail" }, r.pass ? "PASS" : "FAIL") : h("span", { class: "ws-mono faint" }, "----"), ` ${c}`);
          })),
          t.round ? h("p", { class: "faint" }, `Round ${t.round} of ${p.run.cap}`) : null,
        ),
      ),
      p.run?.spent ? h("p", { class: "faint" }, `This run: $${p.run.spent.toFixed(3)} of a ${dollars(p.run.limit)} limit. All runs: $${(p.spentTotal ?? 0).toFixed(3)}.`) : null,
      p.run?.status === "done" ? h("button", { type: "button", class: "btn", onclick: () => saveAsTemplate(p) }, "Save as a template") : null,
    ),
    runSettings(p),
  ];
}

/** The checkpoints "Undo last change" can step back to (the table's changes, not earlier Undos). */
function undoableCheckpoints(p) {
  return ws.checkpoints.filter(([id, label]) => !label.startsWith("Undo of:") && !(p.undone ?? []).includes(id));
}

/** Undo the table's last file change (asks first). Used by the Files tab and the project header. */
async function undoLast(p) {
  const last = undoableCheckpoints(p)[0];
  if (!last) return;
  const ok = await confirmDialog({ title: "Undo the last change?", message: `Puts the files back as they were before "${last[1]}" (${last[2]} ${last[2] === 1 ? "file" : "files"}).`, confirmLabel: "Undo" });
  if (!ok) return;
  step(async () => {
    if (await restore(p, last[0])) {
      p.undone = [...(p.undone ?? []), last[0]].slice(-100);
      await saveProject(p);
    }
  });
}

/** Unified Files & Preview pane: file list, locked-file badges, inline 3D/HTML/code preview, Pop out, and Checkpoints. */
function filesAndPreviewPane(p) {
  const io = projectIO();
  const locked = normalizeRestrictions(p).lockedFiles;
  const previewable = ws.files.map(([path]) => path).filter((x) => /\.html?$/i.test(x) || is3dFile(x));
  const activePreview = ws.previewPage && previewable.includes(ws.previewPage) ? ws.previewPage : previewable.find((x) => /\.stl$/i.test(x)) ?? (previewable.includes("index.html") ? "index.html" : previewable[0] ?? null);
  const popBtn = activePreview
    ? h("button", { type: "button", class: "btn-text", title: "Open a larger view of this preview", onclick: (e) => openPreviewPopout(p, activePreview, previewable, e.currentTarget) }, "Pop out")
    : null;

  const pickFile = (path) => {
    if (/\.html?$/i.test(path) || is3dFile(path)) {
      ws.openFile = null;
      ws.previewPage = path;
      draw();
      return;
    }
    openFile(p, path);
  };

  const list = ws.files.length
    ? h(
        "ul",
        { class: "ws-files" },
        ws.files.map(([path, bytes]) => {
          const isOn = ws.openFile?.path === path || (!ws.openFile && activePreview === path);
          const isLocked = isLockedFile(path, locked);
          return h(
            "li",
            {},
            h(
              "button",
              { type: "button", class: `ws-file${isOn ? " is-on" : ""}`, onclick: () => pickFile(path) },
              path,
              h("span", { class: "faint" }, ` ${formatBytes(bytes)}`),
              isLocked ? h("span", { class: "ws-file-locked", title: "Locked read-only in Guardrails" }, "LOCKED") : null,
              bytes > FILE_BUDGET ? h("span", { class: "ws-file-long", title: "The Reviewer only reads the first part of a file this long." }, " long") : null,
            ),
          );
        }),
      )
    : h("p", { class: "faint ws-pad" }, "No files yet. Drag files onto this page, or press Add files.");

  let detail = null;
  if (ws.openFile) {
    detail = h(
      "div",
      { class: "ws-viewer" },
      h(
        "div",
        { class: "ws-viewer-head" },
        h("b", {}, ws.openFile.path),
        h("span", { class: "faint" }, isLockedFile(ws.openFile.path, locked) ? " · locked read-only" : " · read only"),
        activePreview ? h("button", { type: "button", class: "btn-text", style: "margin-left:auto", onclick: () => ((ws.openFile = null), draw()) }, "Show preview") : null,
      ),
      h("pre", { class: "ws-code" }, ws.openFile.text.split("\n").map((line, i) => h("span", { class: "ws-line" }, h("span", { class: "ws-ln", "aria-hidden": "true" }, String(i + 1)), line, "\n"))),
    );
  } else if (activePreview) {
    if (is3dFile(activePreview)) {
      const row = ws.files.find(([path]) => path === activePreview) ?? [];
      const holder = h("div", { class: "ws-preview-3d" });
      import("./preview3d.js")
        .then(({ preview3dPanel }) => {
          if (!holder.isConnected) return;
          holder.append(preview3dPanel({ io: projectIO(), folder: p.folder, path: activePreview, stamp: `${row[1]}:${row[2]}`, canOpen: isTauri(), bedSpec: projectBedSpec(p), onBedChange: (spec) => setProjectBed(p, spec), onMessage: showMessage }));
        })
        .catch((err) => holder.append(h("p", { class: "faint ws-pad" }, `The 3D preview couldn't load (${err?.message ?? err}).`)));
      detail = h("div", { class: "ws-inline-preview" }, h("div", { class: "ws-inline-preview-head" }, h("span", { class: "ws-mono faint" }, `3D PREVIEW · ${activePreview}`), previewable.length > 1 ? previewPicker(previewable, activePreview) : null, popBtn), holder);
    } else {
      const url = projectIO().previewUrl(p.folder, activePreview);
      const frame = h("iframe", { class: "ws-preview", title: `Preview of ${activePreview}`, sandbox: "allow-scripts allow-forms", ...(url ? { src: `${url}?t=${Date.now()}` } : {}) });
      if (!url) projectIO().readFile(p.folder, activePreview).then((text) => (frame.srcdoc = text)).catch(() => {});
      const reloadBtn = h("button", { type: "button", class: "btn-text", onclick: () => ((ws.previewBump = (ws.previewBump ?? 0) + 1), draw()) }, "Reload");
      detail = h("div", { class: "ws-inline-preview" }, h("div", { class: "ws-inline-preview-head" }, h("span", { class: "ws-mono faint" }, `PREVIEW · ${activePreview}`), previewable.length > 1 ? previewPicker(previewable, activePreview) : null, h("span", { class: "ws-preview-head-actions" }, popBtn, reloadBtn)), frame);
    }
  }

  const undoable = undoableCheckpoints(p);
  const undo = () => undoLast(p);
  return [
    strip("04", "Files & Preview", h("span", { class: "ws-head-end" }, h("span", { class: "faint" }, `${ws.files.length}`), popBtn)),
    h(
      "div",
      { class: "ws-pad ws-file-tools" },
      addFilesButton(),
      h("button", { type: "button", class: "btn", disabled: !ws.checkpoints.length ? true : null, onclick: () => timelineDialog(p) }, `Checkpoints (${ws.checkpoints.length})`),
      h("button", { type: "button", class: "btn", disabled: !undoable.length || ws.busy ? true : null, onclick: undo }, "Undo"),
      isTauri() ? h("button", { type: "button", class: "btn", onclick: () => io.openFolder(p.folder) }, icon("folder"), "Folder") : null,
      h(
        "details",
        { class: "ws-more-actions" },
        h("summary", { class: "btn" }, "More"),
        h(
          "div",
          { class: "ws-more-menu" },
          h("button", { type: "button", class: "btn", onclick: () => exportZip(p) }, "Export as zip"),
          h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, onclick: () => pushDialog(p) }, "Push to GitHub"),
          h("button", { type: "button", class: "btn btn-danger", disabled: ws.busy ? true : null, onclick: () => removeProject(p) }, "Delete project"),
        ),
      ),
    ),
    list,
    detail,
  ];
}

function filesTab(p) {
  const io = projectIO();
  const list = ws.files.length
    ? h("ul", { class: "ws-files" }, ws.files.map(([path, bytes]) => h("li", {}, h("button", { type: "button", class: `ws-file${ws.openFile?.path === path ? " is-on" : ""}`, onclick: () => openFile(p, path) }, path, h("span", { class: "faint" }, ` ${formatBytes(bytes)}`), bytes > FILE_BUDGET ? h("span", { class: "ws-file-long", title: "The Reviewer only reads the first part of a file this long. Ask the Builder to split or shorten it so its checks can be judged fully." }, " too long for the Reviewer to read in full") : null))))
    : h("p", { class: "faint ws-pad" }, "No files yet. Drag files onto this page, or press Add files.");
  const viewer = ws.openFile
    ? h("div", { class: "ws-viewer" }, h("div", { class: "ws-viewer-head" }, h("b", {}, ws.openFile.path), h("span", { class: "faint" }, " · read only")), h("pre", { class: "ws-code" }, ws.openFile.text.split("\n").map((line, i) => h("span", { class: "ws-line" }, h("span", { class: "ws-ln", "aria-hidden": "true" }, String(i + 1)), line, "\n"))))
    : null;
  const undoable = undoableCheckpoints(p);
  const undo = () => undoLast(p);
  return [
    strip("05", "Files", h("span", { class: "faint" }, `${ws.files.length}`)),
    h(
      "div",
      { class: "ws-pad ws-file-tools" },
      addFilesButton(),
      h("button", { type: "button", class: "btn", disabled: !undoable.length || ws.busy ? true : null, onclick: undo }, "Undo last change"),
      h("button", { type: "button", class: "btn", disabled: !ws.checkpoints.length ? true : null, onclick: () => timelineDialog(p) }, `Checkpoints (${ws.checkpoints.length})`),
      isTauri() ? h("button", { type: "button", class: "btn", onclick: () => io.openFolder(p.folder) }, icon("folder"), "Open folder") : null,
      h("button", { type: "button", class: "btn", onclick: () => exportZip(p) }, "Export as zip"),
      h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, onclick: () => pushDialog(p) }, "Push to GitHub"),
      h("button", { type: "button", class: "btn btn-danger", disabled: ws.busy ? true : null, onclick: () => removeProject(p) }, "Delete project"),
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
    closePreviewPop?.();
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
    } }, "Go back"), tryAnotherWayButton(p, id, label, when, () => close()));
  });
  const close = infoDialog({ title: "Checkpoints", content: h("div", {}, h("p", { class: "muted" }, "Taken before every change the table made. Newest first. \"Try another way\" starts a copy of the project from that point and leaves this one as it is."), h("ul", { class: "ws-plain" }, rows)), actions: [h("button", { type: "button", class: "btn", onclick: () => close() }, "Close")] });
}

/**
 * "Try another way": a new project with the files from before this checkpoint (the same goal,
 * seats and switches), so a different AI or request can be tried without losing this project.
 */
function tryAnotherWayButton(p, id, label, when, closeTimeline) {
  return h("button", { type: "button", class: "btn", disabled: ws.busy ? true : null, title: "Start a copy of the project from this point; this project stays as it is", onclick: async () => {
    const ok = await confirmDialog({ title: "Try another way from here?", message: `Makes a new project, "${p.name} (another way)", with the files as they were before "${label}". This project, its files and its checkpoints stay exactly as they are. In the new one you can pick a different AI for a seat or write a different request.`, confirmLabel: "Make the copy" });
    if (!ok) return;
    closeTimeline();
    let copy = null;
    await step(async () => {
      try {
        copy = await branchFromCheckpoint(p, id, { label, when });
      } catch (err) {
        showMessage(`Couldn't make the copy: ${err?.message ?? err}`);
      }
    });
    // Opened after step() is done: a project can't be opened while the table is busy.
    if (copy) {
      announce(`Made ${copy.name}`);
      await openProject(copy.folder);
    }
  } }, "Try another way");
}

/** Delete the open project (after a confirm). Its files are moved aside, not erased. */
async function removeProject(p) {
  if (ws.busy) return showMessage("The table is still working on this project. Press Stop (or wait for it to finish), then delete it.");
  const ok = await confirmDialog({
    title: `Delete "${p.name}"?`,
    message: "It leaves your project list, and its tasks leave Home. The files are moved to the .deleted folder inside Round Table Projects. To get it back, move its folder out of .deleted and remove the number at the end of the name. Its Brain notes stay in the Brain.",
    confirmLabel: "Delete project",
    danger: true,
  });
  if (!ok) return;
  await stopCommands(); // a command still running in the folder would block the move
  let error = null;
  try {
    await deleteProject(p.folder);
  } catch (err) {
    error = err?.message ?? String(err);
  }
  ws.projects = await listProjects().catch(() => ws.projects);
  const gone = !ws.projects.some((x) => x.folder === p.folder);
  if (gone) {
    closePreviewPop?.();
    ws.project = null;
    ws.files = [];
    ws.checkpoints = [];
    ws.openFile = null;
    ws.draft = "";
    ws.previewPage = null;
  }
  refreshAttention();
  draw();
  if (error) return showMessage(error);
  // The Delete button is gone now, so put keyboard focus on the project list.
  listBody("projects").querySelector(".ws-proj")?.focus();
  showMessage(`Deleted "${p.name}". Its files are in Round Table Projects\\.deleted.`);
  announce(`Deleted ${p.name}`);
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

let closePreviewPop = null;

/** Open a full-window view of the current preview (website page or 3D model), with Escape or backdrop click to close. */
function openPreviewPopout(p, initialPath, pages, returnFocus) {
  closePreviewPop?.();
  let current = initialPath;
  const backdrop = h("div", { class: "ws-preview-pop-backdrop" });
  const titleId = `ws-preview-pop-title-${Math.random().toString(36).slice(2, 8)}`;
  const titleEl = h("b", { id: titleId, class: "ws-preview-pop-title" }, "");
  const body = h("div", { class: "ws-preview-pop-body" });
  const reloadBtn = h("button", { type: "button", class: "btn", hidden: true }, "Reload");
  const closeBtn = h("button", { type: "button", class: "btn", "aria-label": "Close expanded preview" }, "Close");
  const picker = pages.length > 1
    ? h("select", { class: "input ws-preview-pop-pick", "aria-label": "File to preview" }, pages.map((x) => h("option", { value: x, selected: x === current ? true : null }, x)))
    : null;

  const renderContent = () => {
    const is3d = is3dFile(current);
    titleEl.textContent = is3d ? `3D preview: ${current}` : `Preview: ${current}`;
    reloadBtn.hidden = is3d;
    body.replaceChildren();
    if (is3d) {
      const row = ws.files.find(([path]) => path === current) ?? [];
      const holder = h("div", { class: "ws-preview-pop-3d" }, h("p", { class: "faint ws-pad" }, "Loading 3D preview..."));
      body.append(holder);
      import("./preview3d.js")
        .then(({ preview3dPanel }) => {
          if (!holder.isConnected) return;
          holder.replaceChildren(preview3dPanel({ io: projectIO(), folder: p.folder, path: current, stamp: `${row[1]}:${row[2]}`, canOpen: isTauri(), popout: true, bedSpec: projectBedSpec(p), onBedChange: (spec) => setProjectBed(p, spec), onMessage: showMessage }));
        })
        .catch((err) => {
          if (!holder.isConnected) return;
          holder.replaceChildren(h("p", { class: "faint ws-pad" }, `The 3D preview couldn't load (${err?.message ?? err}).`));
        });
      return;
    }
    const url = projectIO().previewUrl(p.folder, current);
    const frame = h("iframe", { class: "ws-preview ws-preview-pop-frame", title: `Expanded preview of ${current}`, sandbox: "allow-scripts allow-forms", ...(url ? { src: `${url}?t=${Date.now()}` } : {}) });
    if (!url) {
      projectIO()
        .readFile(p.folder, current)
        .then((text) => (frame.srcdoc = text))
        .catch(() => {});
    }
    body.append(frame);
  };

  picker?.addEventListener("change", () => {
    current = picker.value;
    ws.previewPage = current;
    renderContent();
  });
  reloadBtn.addEventListener("click", () => renderContent());

  const close = () => {
    document.removeEventListener("keydown", onKey);
    backdrop.remove();
    if (closePreviewPop === close) closePreviewPop = null;
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  };
  const onKey = (e) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      e.preventDefault();
      close();
    }
  };
  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  document.addEventListener("keydown", onKey);
  closePreviewPop = close;

  const dialog = h(
    "div",
    { class: "ws-preview-pop", role: "dialog", "aria-modal": "true", "aria-labelledby": titleId },
    h("div", { class: "ws-preview-pop-head" }, titleEl, picker, h("div", { class: "ws-preview-pop-actions" }, reloadBtn, closeBtn)),
    body,
  );
  backdrop.append(dialog);
  document.body.append(backdrop);
  renderContent();
  closeBtn.focus({ preventScroll: true });
}

function previewTab(p) {
  // Pages (.html) and 3D-print files (.stl models, .gcode prints) can be previewed.
  const pages = ws.files.map(([path]) => path).filter((x) => /\.html?$/i.test(x) || is3dFile(x));
  if (!pages.length) return [strip("06", "Preview"), h("p", { class: "faint ws-pad" }, "Nothing to preview yet. Pages (.html files) and 3D-print files (.stl, .gcode) show here once the Builder makes them. For a Python script, ask @Builder to run it.")];
  const current = ws.previewPage && pages.includes(ws.previewPage) ? ws.previewPage : pages.includes("index.html") ? "index.html" : pages[0];
  const popBtn = h("button", { type: "button", class: "btn-text", title: "Open a larger view of this preview" }, "Pop out");
  popBtn.addEventListener("click", () => openPreviewPopout(p, current, pages, popBtn));
  if (is3dFile(current)) {
    // The 3D preview (src/ui/preview3d.js) loads only when a 3D file is shown.
    const row = ws.files.find(([path]) => path === current) ?? [];
    const holder = h("div", { class: "ws-preview-3d" });
    import("./preview3d.js")
      .then(({ preview3dPanel }) => holder.append(preview3dPanel({ io: projectIO(), folder: p.folder, path: current, stamp: `${row[1]}:${row[2]}`, canOpen: isTauri(), bedSpec: projectBedSpec(p), onBedChange: (spec) => setProjectBed(p, spec), onMessage: showMessage })))
      .catch((err) => holder.append(h("p", { class: "faint ws-pad" }, `The 3D preview couldn't load (${err?.message ?? err}).`)));
    return [strip("06", "3D preview", popBtn), h("div", { class: "ws-pad ws-preview-tools" }, previewPicker(pages, current)), holder];
  }
  const url = projectIO().previewUrl(p.folder, current);
  const frame = h("iframe", { class: "ws-preview", title: `Preview of ${current}`, sandbox: "allow-scripts allow-forms", ...(url ? { src: `${url}?t=${Date.now()}` } : {}) });
  if (!url) {
    // Browser preview of the app: show the page's own text in a locked-down frame.
    projectIO()
      .readFile(p.folder, current)
      .then((text) => (frame.srcdoc = text))
      .catch(() => {});
  }
  const reloadBtn = h("button", { type: "button", class: "btn-text", onclick: () => ((ws.previewBump = (ws.previewBump ?? 0) + 1), draw()) }, "Reload");
  return [strip("06", "Preview", h("span", { class: "ws-preview-head-actions" }, popBtn, reloadBtn)), h("div", { class: "ws-pad ws-preview-tools" }, previewPicker(pages, current)), frame];
}

function previewPicker(pages, current) {
  const picker = h("select", { class: "input", "aria-label": "Page to preview" }, pages.map((x) => h("option", { value: x, selected: x === current ? true : null }, x)));
  picker.addEventListener("change", () => ((ws.previewPage = picker.value), draw()));
  return picker;
}

function formatBytes(n) {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}
