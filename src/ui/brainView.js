// brainView.js – the Brain page: the table's notes (Documents\Round Table Brain).
//
//   stats strip:  notes, skills, waiting for your OK, last change, folder
//   01 Notes:     the file list with search
//   02 3D/Constellation/Note/Ask an AI/Train agents: the map (dots per note, grouped by folder,
//                 lit-up notes an AI read), in 3D (brainMap3d.js) or as a Constellation (SVG, every
//                 note can be tabbed to, dragged notes stay put, lines show what a project's seats
//                 read or add: synapseBeams.js), the selected note in a simple editor, or Train agents
//                 (Growth mode, the rules in me/agent-rules.md, and how to train agents well)
//   03 Suggestions: Waiting (Approve / Edit / Reject with a small diff) and Recently approved (Undo)
//   04 Changelog: the newest changes
//
// Matches the approved mockup (docs/REWORK_PLAN.md, "Visual direction").

import { h, icon, render, renderKeepingFocus, announce, toggle } from "./dom.js";
import { listBody } from "./sidebar.js";
import { state, on, saveSettings, emit, setMode } from "../state.js";
import { listVersions, readVersion, restoreVersion } from "../lib/brain/store.js";
import { listNotes, readNote, openNote, writeNote, loadQueue, approveChange, rejectChange, editChange, openInNotepad, forgetReads, readAllNotes, loadSkills, deleteFromBrain, isArchived } from "../lib/brain/store.js";
import { recentApprovals, undoApproval } from "../lib/brain/store.js";
import { RULES_NOTE, RULE_WHO, parseRules, rulesNoteFrom } from "../lib/brain/context.js";
import { TRAINING_INSIGHTS } from "../lib/brain/trainingGuide.js";
import { GROWTH_MODES, DEFAULT_GROWTH_MODE } from "../lib/workspace/seatBrain.js";
import { beamLayer } from "./synapseBeams.js";
import { openExternal } from "../actions.js";
import { isProtectedPath } from "../lib/brain/paths.js";
import { pickedTargets, notesCovered } from "../lib/brain/select.js";
import { applyProposal, diffLines } from "../lib/brain/queue.js";
import { recentChanges } from "../lib/brain/changelog.js";
import { layoutConstellation, findLinks, groupOf, GROUPS } from "../lib/brain/mapLayout.js";
import { layoutMap3d } from "../lib/brain/mapLayout3d.js";
import { map3d, stopMap3d } from "./brainMap3d.js";
import { brainHelper } from "./brainHelper.js";
import { columnDivider, applyWidths } from "./splitter.js";
import { EMBED_MODEL, modelReady } from "../lib/brain/meaning.js";
import { listModels as listOllamaModels, pullModel, isRunning as ollamaRunning } from "../lib/providers/ollama.js";
import { friendlyError } from "../lib/errors.js";
import { brainLinks } from "./brainSaw.js";
import { confirmDialog, infoDialog, openPopover } from "./focus.js";
import { PROJECT_KINDS, projectFolder, projectFiles } from "../lib/brain/projects.js";
import { isTauri } from "../lib/http.js";

let viewEl;
const ui = {
  files: [], // [{ path, bytes, modified }]
  texts: new Map(), // path -> text (for search and map links)
  skills: 0,
  queue: [],
  changes: [],
  selected: "map.md",
  view: "map", // "map" | "note" | "helper" (Ask an AI) | "train" (Train agents)
  mapStyle: "3d", // "3d" | "flat" (the Constellation) – which map "map" shows
  queueTab: "waiting", // Suggestions: "waiting" | "recent"
  recent: [], // Recently approved: [{ id, file, seat, why, at, created }]
  ruleEdit: null, // Train agents: the index of the rule being edited
  query: "",
  lit: null, // { paths, label } – the notes one AI read, lit up on the map
  draft: null, // the editor's unsaved text for `selected`, or null
  blocked: new Set(), // notes never sent to the AIs because they look like they hold a key
  unreadable: new Set(), // notes the app can't read (not UTF-8, too big)
  loaded: null, // { path, text } as read from disk when the note was opened (Save checks it's unchanged), or { path, error }
  editingId: null, // the queue card being edited
  showQueue: false, // v1.0: the review queue + changelog column opens from the "to review" button
  archiveOpen: false, // the folded Archive section at the bottom of the notes list
  deleting: false, // a Select-mode batch delete is running
  selecting: false, // Select mode: check boxes on notes and folders, then "Delete selected"
  picked: new Set(), // in Select mode: ticked notes ("a.md") and folders ("trips/")
  listEl: null,
  pickCountEl: null,
  error: null,
};

// The Constellation's beam layer and where each note is drawn (set by mapView, used by brain-beam).
let beams = null;
let beamAt = new Map();

export function initBrain(container) {
  viewEl = container;
  brainLinks.show = showInBrain;
  // A project's seat read, saved or suggested a note: a line fires on the Constellation (if it's showing).
  on("brain-beam", (ev) => {
    if (state.mode === "brain" && ui.view === "map" && ui.mapStyle === "flat" && ev) beams?.fire(ev, beamAt);
  });
  on("brain", () => {
    if (ui.deleting) return; // Select mode's batch delete reloads once at the end
    if (state.mode === "brain") renderBrain({ reload: true });
  });
  on("mode", () => {
    if (state.mode !== "brain") stopMap3d(); // no drawing while the page is hidden
  });
}

/** Open the Brain page on one note, with some notes lit up on the map (from a "What it saw" chip). */
export async function showInBrain({ path, lit = null, view = "map" }) {
  if (ui.draft !== null) {
    const leave = await confirmDialog({ title: "Leave without saving?", message: `Your changes to ${ui.selected} aren't saved yet.`, confirmLabel: "Leave without saving", danger: true });
    if (!leave) return;
  }
  ui.selected = path;
  ui.lit = lit;
  ui.view = view;
  ui.draft = null;
  setMode("brain");
}

/** Draw the page. `reload` reads the folder and queue again. */
export async function renderBrain({ reload = true } = {}) {
  if (reload) await loadAll();
  if (state.mode !== "brain") return; // the person left while the notes were loading
  stopMap3d(); // the old canvas is about to go; a new one starts if the map is shown
  // v1.0: calm by default. Notes on the left, the map or note in the middle; the review
  // queue and changelog only open (as a third column) from the "to review" button.
  // The notes list lives in the app's list column (next to the rail), not on the page.
  renderKeepingFocus(listBody("notes"), fileColumn());
  const cols = h("div", { class: `brain-cols${ui.showQueue ? "" : " brain-cols-one"}` }, mainColumn(), ui.showQueue ? queueColumn() : null);
  render(viewEl, h("div", { class: "brain" }, brainHeader(), cols));
  // Drag the column edge to make the review queue wider (kept in Settings).
  applyWidths(cols, ["--br-right"]);
  if (ui.showQueue) cols.append(h("div", { class: "brain-right-divider" }, columnDivider({ container: cols, cssVar: "--br-right", edge: "left", min: 260, max: 760, maxShare: 0.35, start: 340, label: "the review queue" })));
  if (ui.view === "note") drawNoteText();
}

async function loadAll() {
  try {
    ui.files = await listNotes();
    ui.error = null;
  } catch (err) {
    ui.files = [];
    ui.error = `${typeof err === "string" ? err : err?.message || "Couldn't open the Brain folder."} Check that Documents\\Roundtable\\Brain can be opened, then press Refresh.`;
  }
  const all = ui.error ? { files: [], blocked: [], unreadable: [] } : await readAllNotes();
  ui.texts = new Map(all.files.map((f) => [f.path, f.text]));
  ui.searchTexts = new Map((all.searchOnly ?? []).map((f) => [f.path, f.text])); // private and archived notes: for the search box only
  ui.blocked = new Set(all.blocked);
  ui.unreadable = new Set(all.unreadable);
  ui.private = new Set(all.private ?? []);
  ui.skills = (await loadSkills()).length;
  ui.queue = await loadQueue();
  ui.recent = await recentApprovals();
  ui.changes = recentChanges(ui.texts.get("changelog.md") ?? (await readNote("changelog.md")) ?? "", 30);
  if (!ui.files.some((f) => f.path === ui.selected)) {
    // The note is gone (deleted or renamed outside the app). Drop its draft so it can never be saved over map.md.
    ui.selected = "map.md";
    ui.draft = null;
  }
}

// ---------- Header ----------
// One quiet row: the title and a count, then "N to review", Tidy up and Options.
// The switches live in the Options menu, each with its own label.

function brainHeader() {
  const last = ui.changes[0]?.when;
  const n = ui.queue.length;
  const reviewBtn = h(
    "button",
    {
      type: "button",
      class: `btn${n ? " brain-review-on" : ""}`,
      "aria-pressed": String(ui.showQueue),
      title: "Changes the AIs suggested for your notes, and the changelog",
      "data-focus": "brain-review",
      onclick: () => ((ui.showQueue = !ui.showQueue), redrawKeepingFocus("brain-review")),
    },
    n ? `${n} to review` : "Changelog",
  );
  const optionsBtn = h("button", { type: "button", class: "btn", "aria-haspopup": "dialog", onclick: (e) => openBrainOptions(e.currentTarget) }, "Options");
  return h(
    "div",
    { class: "brain-head" },
    h("h1", { class: "brain-title" }, "Brain"),
    h("span", { class: "faint" }, `${liveFiles().length} ${liveFiles().length === 1 ? "note" : "notes"}${ui.skills ? ` · ${ui.skills} skills` : ""}${last ? ` · changed ${last}` : ""}`),
    h("span", { class: "grow" }),
    reviewBtn,
    h("button", { type: "button", class: "btn", "data-focus": "brain-tidy", title: "An AI suggests what to delete, merge or save as a template. Nothing changes until you approve. To delete something yourself, right-click it in the list.", onclick: () => ((ui.view = "helper"), redrawKeepingFocus("brain-tidy")) }, "Tidy up"),
    optionsBtn,
  );
}

/** Redraw the page (reading the notes again with `reload`), then put keyboard focus back on the (new) control. */
async function redrawKeepingFocus(key, { reload = false } = {}) {
  await renderBrain({ reload });
  viewEl.querySelector(`[data-focus="${CSS.escape(key)}"]`)?.focus(); // escaped: a note name may hold quotes
}

/** The Brain's switches and the folder button, in a small menu. */
function openBrainOptions(anchor) {
  const row = (title, note, control) => h("div", { class: "brain-opt" }, h("div", {}, h("div", { class: "setting-title" }, title), h("p", { class: "faint" }, note)), control);
  const sendSwitch = toggle({
    label: "Send notes with questions",
    checked: state.settings.brainInPrompts !== false,
    onChange: async (on) => {
      await saveSettings({ brainInPrompts: on });
      announce(on ? "The AIs get your Brain notes with each question" : "The AIs no longer get your Brain notes");
    },
  });
  openPopover({
    anchor,
    label: "Brain options",
    className: "brain-opts",
    content: [
      row("Send notes with questions", "The AIs get the notes that match each question.", sendSwitch),
      row("Find notes by meaning", "A small free model on this PC finds notes about the same thing, even with different words.", meaningSwitch()),
      row(
        "Free clean-up suggestions",
        "Once a day, when Roundtable has been idle for 2 minutes, a model on this PC suggests merges and clean-ups. They wait for your OK. Never uses a paid AI.",
        toggle({
          label: "Free clean-up suggestions",
          checked: Boolean(state.settings.brainGroomLocal),
          onChange: async (on) => {
            await saveSettings({ brainGroomLocal: on });
            if (on) (await import("./groom.js")).initGroom(); // starts listening now, no restart needed
          },
        }),
      ),
      isTauri() ? h("button", { type: "button", class: "btn", onclick: () => openInNotepad("") }, icon("folder"), "Open the Brain folder") : null,
    ],
  });
}

/**
 * "Find notes by meaning": a free model on this PC finds notes that are about the
 * same thing as a question, even with different words (meaning.js). The first time,
 * it offers to download the small model (about 270 MB) through Ollama.
 */
function meaningSwitch() {
  return toggle({
    label: "Find notes by meaning",
    checked: Boolean(state.settings.brainMeaning),
    onChange: async (on) => {
      if (!on) return saveSettings({ brainMeaning: false });
      if (!(await ollamaRunning())) {
        infoDialog({ title: "Ollama isn't running", content: h("p", {}, "Finding notes by meaning uses a small free model in Ollama. Start Ollama (Settings > Models), then turn this on again. Notes are still found by matching words."), actions: [h("button", { type: "button", class: "btn btn-primary", onclick: (e) => e.target.closest("dialog")?.close() }, "OK")] });
        return renderBrain({ reload: false });
      }
      if (!(await modelReady(listOllamaModels))) {
        const ok = await confirmDialog({ title: "Download the meaning model?", message: `Finding notes by meaning uses a small free model, ${EMBED_MODEL} (about 270 MB), that runs on this PC through Ollama. Nothing leaves your computer. Download it now?`, confirmLabel: "Download" });
        if (!ok) return renderBrain({ reload: false });
        const progress = h("p", { class: "muted", "aria-live": "polite" }, "Starting the download...");
        const stopBtn = h("button", { type: "button", class: "btn" }, "Cancel");
        const ctrl = new AbortController();
        const closeProgress = infoDialog({ title: "Downloading the meaning model", content: h("div", {}, h("p", {}, `${EMBED_MODEL}, about 270 MB. You can keep using Roundtable meanwhile.`), progress), actions: [stopBtn] });
        stopBtn.addEventListener("click", () => ctrl.abort());
        try {
          await pullModel(EMBED_MODEL, (p) => p.text && (progress.textContent = p.text), ctrl.signal);
          closeProgress();
        } catch (err) {
          closeProgress();
          if (ctrl.signal.aborted) return renderBrain({ reload: false });
          const text = friendlyError(err).message || "The download didn't finish.";
          infoDialog({ title: "Couldn't download it", content: h("p", {}, `${text} Notes are still found by matching words.`), actions: [h("button", { type: "button", class: "btn btn-primary", onclick: (e) => e.target.closest("dialog")?.close() }, "OK")] });
          return renderBrain({ reload: false });
        }
      }
      await saveSettings({ brainMeaning: true });
      announce("Notes are now found by meaning too");
    },
  });
}

// ---------- 01 Notes ----------

function fileColumn() {
  const search = h("input", { class: "input", type: "search", placeholder: "Search the notes", "aria-label": "Search the notes", value: ui.query });
  const list = h("div", { class: `brain-files${ui.selecting ? " is-selecting" : ""}`, role: "list" }, fileRows());
  ui.listEl = list;
  search.addEventListener("input", () => {
    ui.query = search.value;
    render(list, fileRows());
  });
  const foot = ui.selecting
    ? h(
        "div",
        { class: "brain-files-foot is-selecting" },
        (ui.pickCountEl = h("span", { class: "faint brain-pick-count", "aria-live": "polite" }, pickCountText())),
        h("button", { type: "button", class: "btn btn-danger", onclick: deletePicked }, "Delete selected"),
        h("button", { type: "button", class: "btn", onclick: () => setSelecting(false) }, "Cancel"),
      )
    : h(
        "div",
        { class: "brain-files-foot" },
        h("button", { type: "button", class: "btn", onclick: () => newNote() }, icon("plus"), "New note"),
        h("button", { type: "button", class: "btn", onclick: newProject }, icon("plus"), "New project"),
        h("button", { type: "button", class: "btn", title: "Pick several notes or folders to delete at once", onclick: () => setSelecting(true) }, "Select"),
        h("button", { type: "button", class: "btn", onclick: () => (forgetReads(), renderBrain()) }, "Refresh"),
      );
  return h(
    "div",
    { class: "brain-notes-list" },
    h("div", { class: "brain-search" }, search),
    ui.error ? h("p", { class: "brain-empty", role: "alert" }, ui.error) : list,
    leftOutNote(),
    foot,
  );
}

// ---------- Select mode: tick several notes or folders, then delete them together ----------
// The check boxes only show after pressing Select, so the list stays clean otherwise.

function setSelecting(on) {
  ui.selecting = on;
  ui.picked = new Set();
  renderBrain({ reload: false });
  announce(on ? "Select mode: tick the notes or folders to delete" : "Select mode off");
  setTimeout(() => document.querySelector(on ? ".brain-pick input" : ".brain-files-foot .btn")?.focus(), 0);
}

function pickCountText() {
  const { targets } = pickedTargets(ui.picked, isProtectedPath);
  const n = notesCovered(targets, ui.files);
  return targets.length ? `${n} ${n === 1 ? "note" : "notes"} selected` : "Nothing selected yet";
}

/** A check box for a note ("a.md") or folder ("trips/"); a note inside a ticked folder shows ticked. */
function pickBox(path, label) {
  const inPicked = [...ui.picked].some((p) => p.endsWith("/") && p !== path && path.startsWith(p));
  const kept = isProtectedPath(path.endsWith("/") ? path.slice(0, -1) : path);
  const box = h("input", { type: "checkbox", "data-path": path, "aria-label": kept ? `${label} (Roundtable needs it, so it can't be deleted)` : `Select ${label}`, checked: ui.picked.has(path) || inPicked ? true : null, disabled: kept || inPicked ? true : null });
  box.addEventListener("change", () => {
    if (box.checked) ui.picked.add(path);
    else ui.picked.delete(path);
    if (path.endsWith("/")) {
      render(ui.listEl, fileRows()); // the notes inside follow the folder
      ui.listEl.querySelector(`input[data-path="${CSS.escape(path)}"]`)?.focus();
    }
    if (ui.pickCountEl) ui.pickCountEl.textContent = pickCountText();
  });
  return box;
}

/** Delete everything ticked, after one confirm (Windows: to the Recycle Bin). */
async function deletePicked() {
  const { targets, kept } = pickedTargets(ui.picked, isProtectedPath);
  if (!targets.length) return showError(kept.length ? "Roundtable needs the notes you picked, so they can't be deleted." : "Tick the notes or folders to delete first.");
  const n = notesCovered(targets, ui.files);
  const folders = targets.filter((t) => t.endsWith("/")).length;
  const ok = await confirmDialog({
    title: `Delete ${n} ${n === 1 ? "note" : "notes"}?`,
    message: `This deletes ${n} ${n === 1 ? "note" : "notes"}${folders ? ` (including ${folders} ${folders === 1 ? "folder" : "folders"} and everything in ${folders === 1 ? "it" : "them"})` : ""} from your Brain. ${isTauri() ? RECYCLE_TEXT : "This can't be undone."}`,
    confirmLabel: "Delete",
    danger: true,
  });
  if (!ok) return;
  const failed = [];
  ui.deleting = true; // no reload per item (slow on modest PCs); the list can't be clicked meanwhile
  ui.selecting = false;
  if (ui.listEl) ui.listEl.inert = true;
  if (ui.pickCountEl?.parentElement) ui.pickCountEl.parentElement.inert = true; // no second Delete while this one runs
  try {
    for (const t of targets) {
      const result = await deleteFromBrain(t);
      if (!result.ok) failed.push(result.error);
    }
  } finally {
    ui.deleting = false;
  }
  const gone = (p) => targets.some((t) => (t.endsWith("/") ? p.startsWith(t) : p === t));
  if (gone(ui.selected)) {
    ui.selected = "map.md";
    ui.draft = null;
    if (ui.view === "note") ui.view = "map";
  }
  ui.selecting = false;
  ui.picked = new Set();
  renderBrain({ reload: true });
  if (failed.length) showError(`${targets.length - failed.length} of ${targets.length} deleted. ${failed[0]}`);
  else announce(`Deleted ${n} ${n === 1 ? "note" : "notes"}`);
}

/**
 * The notes as a folder tree: every folder in the Brain gets a header with its
 * note count, "Open" (File Explorer) and "+" (a new note inside it), so each
 * folder is easy to check and edit.
 */
function fileRows() {
  const q = ui.query.trim().toLowerCase();
  const match = (f) => !q || f.path.toLowerCase().includes(q) || (ui.texts.get(f.path) ?? ui.searchTexts?.get(f.path) ?? "").toLowerCase().includes(q);
  const shown = liveFiles().filter(match);
  const archived = ui.files.filter((f) => isArchived(f.path) && match(f));
  if (!shown.length && !archived.length) return h("p", { class: "brain-empty" }, q ? `No notes match '${ui.query.trim()}'.` : "No notes yet.");
  return [shown.length ? folderTree(shown) : h("p", { class: "brain-empty" }, `No notes match '${ui.query.trim()}'.`), archived.length ? archiveSection(archived, Boolean(q)) : null];
}

/** Notes that aren't archived: the ones the list, the map and the count show. */
function liveFiles() {
  return ui.files.filter((f) => !isArchived(f.path));
}

/**
 * The archive, folded at the bottom of the list (closed unless you open it or a search
 * matches inside it). Archived notes stay on this PC, but aren't on the map or sent to the AIs.
 */
function archiveSection(files, searching) {
  const box = h(
    "details",
    { class: "brain-archive", open: ui.archiveOpen || searching ? true : null },
    h("summary", {}, icon("folder"), h("span", {}, "Archive"), h("span", { class: "faint" }, String(files.length))),
    h("p", { class: "faint brain-archive-note" }, "Kept on this PC, but not on the map or sent to the AIs. Right-click a note or folder to delete it."),
    folderTree(files, { archived: true }),
  );
  box.addEventListener("toggle", () => !searching && (ui.archiveOpen = box.open));
  return box;
}

/** Notes grouped by folder, each folder with a header. In the archive: no "+" (new note) and no "private" tags. */
function folderTree(shown, { archived = false } = {}) {
  const lit = new Set(ui.lit?.paths ?? []);
  const byFolder = new Map(); // "" = the top of the Brain
  for (const f of shown) {
    const folder = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
    if (!byFolder.has(folder)) byFolder.set(folder, []);
    byFolder.get(folder).push(f);
  }
  const folders = [...byFolder.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  return folders.map((folder) => {
    const depth = folder ? folder.split("/").length : 0;
    const files = byFolder.get(folder);
    const head = folder
      ? h(
          "div",
          { class: "brain-folder", style: `--depth:${depth - 1}`, tabindex: "0", "aria-label": `${folder} folder, ${files.length} ${files.length === 1 ? "note" : "notes"}. Menu key or Shift+F10 for Delete`, title: `${folder}/ (right-click for Delete)`, oncontextmenu: (e) => openItemMenu(e, folder, true) },
          ui.selecting ? h("label", { class: "brain-pick" }, pickBox(`${folder}/`, `the ${folder} folder`)) : null,
          icon("folder"),
          h("span", { class: "brain-folder-name" }, `${folder}/`),
          h("span", { class: "faint" }, String(files.length)),
          h("span", { class: "grow" }),
          isTauri() ? h("button", { type: "button", class: "btn-text", title: `Open ${folder} in File Explorer`, "aria-label": `Open ${folder} in File Explorer`, onclick: () => openInNotepad(folder) }, "Open") : null,
          archived ? null : h("button", { type: "button", class: "icon-btn brain-folder-add", title: `New note in ${folder}`, "aria-label": `New note in ${folder}`, onclick: () => newNote(`${folder}/`) }, icon("plus")),
        )
      : null;
    return h(
      "div",
      { class: "brain-folder-group", role: "listitem" },
      head,
      h(
        "div",
        { role: "list", "aria-label": folder ? `${folder} folder` : "Top of the Brain" },
        files.map((f) =>
          ui.selecting
            ? h(
                "label",
                { class: "brain-file brain-pick", role: "listitem", style: `--depth:${depth}`, title: f.path },
                pickBox(f.path, f.path),
                h("span", { class: `brain-dot g-${groupOf(f.path)}`, "aria-hidden": "true" }),
                h("span", { class: "brain-file-name" }, f.path.slice(folder ? folder.length + 1 : 0)),
              )
            : h(
            "button",
            {
              type: "button",
              role: "listitem",
              class: `brain-file${f.path === ui.selected ? " is-on" : ""}`,
              style: `--depth:${depth}`,
              "aria-current": f.path === ui.selected ? "true" : null,
              title: f.path,
              onclick: () => selectNote(f.path, "note"),
              oncontextmenu: (e) => openItemMenu(e, f.path, false),
            },
            h("span", { class: `brain-dot g-${groupOf(f.path)}${lit.has(f.path) ? " is-lit" : ""}`, "aria-hidden": "true" }),
            h("span", { class: "brain-file-name" }, f.path.slice(folder ? folder.length + 1 : 0)),
            lit.has(f.path) ? h("span", { class: "visually-hidden" }, " (read by the AI)") : null,
            ui.blocked.has(f.path) ? h("span", { class: "brain-file-flag", title: "Not sent to the AIs: it looks like it holds a key or password" }, "not sent") : null,
            ui.unreadable.has(f.path) ? h("span", { class: "brain-file-flag", title: "Roundtable can't open this note (not UTF-8 text, or too big)" }, "can't open") : null,
            ui.private?.has(f.path) && !archived ? h("span", { class: "brain-file-flag", title: "Private: never sent to an AI (it's in a private/ folder or starts with private: true)" }, "private") : null,
          ),
        ),
      ),
    );
  });
}

// ---------- Right-click: Delete ----------

/** Where a delete goes in the desktop app. "Normally": Windows asks first if it can't use the Recycle Bin. */
const RECYCLE_TEXT = "It normally goes to the Windows Recycle Bin, so you can get it back from there.";

/**
 * The small menu for a note or folder in the list (right-click, or the Menu key /
 * Shift+F10 on a focused row). Notes and folders Roundtable needs only get "Open".
 */
function openItemMenu(e, path, isFolder) {
  e.preventDefault();
  e.stopPropagation();
  const anchor = e.currentTarget;
  const close = () => closeMenu?.();
  const item = (label, fn, cls = "") => h("button", { type: "button", class: `brain-menu-item${cls}`, onclick: () => (close(), fn()) }, label);
  const kept = isProtectedPath(path);
  const closeMenu = openPopover({
    anchor,
    label: `${path}${isFolder ? "/" : ""} actions`,
    className: "brain-menu",
    content: h(
      "div",
      {},
      isFolder ? null : item("Open", () => selectNote(path, "note")),
      isTauri() ? item(isFolder ? "Open in File Explorer" : "Open in Notepad", () => openInNotepad(path)) : null,
      kept ? h("p", { class: "faint brain-menu-note" }, "Roundtable needs this one, so it can't be deleted.") : item(isFolder ? "Delete folder..." : "Delete...", () => confirmDelete(path, isFolder), " is-danger"),
    ),
  });
}

/** Ask first, then delete a note or a whole folder (Windows: to the Recycle Bin). */
async function confirmDelete(path, isFolder) {
  const inside = isFolder ? ui.files.filter((f) => f.path.startsWith(`${path}/`)) : [];
  const where = isTauri() ? RECYCLE_TEXT : "This can't be undone.";
  const ok = await confirmDialog({
    title: isFolder ? `Delete the ${path}/ folder?` : `Delete ${path}?`,
    message: isFolder ? `This deletes the folder and everything in it (${inside.length} ${inside.length === 1 ? "note" : "notes"}, plus any other files) from your Brain. ${where}` : `This deletes the note from your Brain. ${where}`,
    confirmLabel: "Delete",
    danger: true,
  });
  if (!ok) return;
  const result = await deleteFromBrain(isFolder ? `${path}/` : path);
  if (!result.ok) return showError(result.error);
  const goneSelected = isFolder ? ui.selected.startsWith(`${path}/`) : ui.selected === path;
  if (goneSelected) {
    ui.selected = "map.md";
    ui.draft = null;
    if (ui.view === "note") ui.view = "map";
  }
  announce(`Deleted ${path}${isFolder ? "/" : ""}`);
  // The row that was right-clicked is gone: put focus on the search box instead of nowhere.
  setTimeout(() => document.querySelector(".brain-search input")?.focus(), 0);
  // The page redraws itself: deleteFromBrain sends the "brain" event.
}

/** "New project": a folder in projects/ with README.md (goal and done checks), decisions.md and progress.md. */
function newProject() {
  const name = h("input", { class: "input", type: "text", placeholder: "e.g. Bakery website", "aria-label": "Project name" });
  const kinds = h(
    "div",
    { class: "brain-kinds", role: "radiogroup", "aria-label": "Kind of project" },
    PROJECT_KINDS.map((k, i) =>
      h(
        "label",
        { class: "brain-kind" },
        h("input", { type: "radio", name: "brain-kind", value: k.id, checked: i === 0 }),
        h("span", { class: "brain-kind-text" }, h("b", {}, k.name), h("span", { class: "faint" }, k.brief), h("span", { class: "faint" }, k.checks.length ? `${k.checks.length} done checks` : "You set the done checks")),
      ),
    ),
  );
  const goal = h("textarea", { class: "input brain-goal", rows: 5, placeholder: "What should it do? (optional, you can write it later)", "aria-label": "Goal" });
  const error = h("p", { class: "saw-save-error", role: "alert", hidden: true });
  const make = h("button", { type: "button", class: "btn btn-primary" }, "Make project");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({
    title: "New project",
    content: h(
      "div",
      { class: "saw-save" },
      h("p", { class: "muted" }, "Makes a project folder in the Brain with its goal, done checks, decisions and progress. Every AI working on it reads these, so it never starts from an empty chat."),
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
    const kind = kinds.querySelector("input:checked")?.value ?? "blank";
    const folder = projectFolder(name.value);
    if (ui.files.some((f) => f.path.startsWith(`${folder}/`))) {
      error.hidden = false;
      error.textContent = `There's already a project folder called ${folder}. Pick another name.`;
      return;
    }
    for (const f of projectFiles(name.value, kind, goal.value)) {
      const result = await writeNote(f.path, f.text, { seat: "You", approver: "you", action: "create" });
      if (!result.ok) {
        error.hidden = false;
        error.textContent = result.error;
        return;
      }
    }
    close();
    ui.selected = `${folder}/README.md`;
    ui.view = "note";
    ui.draft = null;
    announce(`Made the project ${folder}`);
  });
}

/** Says which notes the AIs never get, and why, so nothing drops out silently. */
function leftOutNote() {
  const lines = [];
  if (ui.blocked.size) lines.push(`Not sent to the AIs because ${ui.blocked.size === 1 ? "it looks" : "they look"} like ${ui.blocked.size === 1 ? "it holds" : "they hold"} a key or password: ${[...ui.blocked].join(", ")}. Remove it from the note to use it again.`);
  if (ui.unreadable.size) lines.push(`Can't be opened here (not saved as UTF-8, or too big): ${[...ui.unreadable].join(", ")}. In Notepad use File, Save as, Encoding: UTF-8.`);
  return lines.length ? h("div", { class: "brain-left-out", role: "status" }, lines.map((l) => h("p", {}, l))) : null;
}

async function selectNote(path, view = ui.view) {
  const same = path === ui.selected;
  if (ui.draft !== null && !same) {
    const leave = await confirmDialog({ title: "Leave without saving?", message: `Your changes to ${ui.selected} aren't saved yet.`, confirmLabel: "Leave without saving", danger: true });
    if (!leave) return;
  }
  ui.selected = path;
  ui.view = view;
  if (!same) ui.draft = null; // reopening the same note keeps the unsaved typing
  renderBrain({ reload: false });
}

/** "New note": ask for a name, then make the file with a heading. */
/**
 * A new note starts with a small header (YAML front matter) the AIs and search can read:
 * id, project, tags, updated_at and a one-line summary to fill in.
 */
export function noteStarter(path, title, today = new Date()) {
  const project = path.startsWith("projects/") ? path.split("/")[1] ?? "" : "";
  const id = path.replace(/\.md$/i, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  return `---\nid: ${id}\nproject: ${project}\ntags: []\nupdated_at: ${today.toISOString().slice(0, 10)}\nsummary: \n---\n\n# ${title}\n\n`;
}

function newNote(start = "") {
  const input = h("input", { class: "input", type: "text", value: typeof start === "string" ? start : "", placeholder: "me/writing-voice.md", "aria-label": "Note name" });
  const error = h("p", { class: "saw-save-error", role: "alert", hidden: true });
  const make = h("button", { type: "button", class: "btn btn-primary" }, "Make note");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({
    title: "New note",
    content: h("div", { class: "saw-save" }, h("p", { class: "muted" }, "For example projects/bakery.md or me/writing-voice.md. Folders are made for you."), input, error),
    actions: [make, cancel],
  });
  setTimeout(() => input.focus(), 0);
  cancel.addEventListener("click", () => close());
  input.addEventListener("keydown", (e) => e.key === "Enter" && make.click());
  make.addEventListener("click", async () => {
    const raw = input.value.trim().replace(/\\/g, "/");
    if (!raw || raw.endsWith("/")) return input.focus();
    const path = raw.toLowerCase().endsWith(".md") ? raw : `${raw}.md`;
    if (ui.files.some((f) => f.path === path)) {
      close();
      return selectNote(path, "note");
    }
    const title = path.split("/").pop().replace(/\.md$/i, "").replace(/[-_]+/g, " ");
    const result = await writeNote(path, noteStarter(path, title), { action: "create" });
    if (!result.ok) {
      error.hidden = false;
      error.textContent = result.error;
      return;
    }
    close();
    ui.selected = path;
    ui.view = "note";
    ui.draft = null;
    announce(`Made ${path}`);
  });
}

// ---------- 02 Map / Note ----------

function mainColumn() {
  // The three view buttons: 3D map, flat map, or the note's text.
  const current = ["note", "helper", "train"].includes(ui.view) ? ui.view : ui.mapStyle;
  const pickView = (id) => {
    if (id === "note" || id === "helper" || id === "train") ui.view = id;
    else (ui.view = "map"), (ui.mapStyle = id);
    renderBrain({ reload: false });
  };
  const seg = (id, label) => h("button", { type: "button", class: `brain-seg${current === id ? " is-on" : ""}`, "aria-pressed": String(current === id), onclick: () => pickView(id) }, label);
  return h(
    "section",
    { class: "brain-col brain-main", "aria-label": ui.view === "map" ? "Map of the notes" : ui.view === "helper" ? "Ask an AI about your notes" : ui.view === "train" ? "Train agents" : `Note ${ui.selected}` },
    strip("02", ui.view === "map" ? "Map" : ui.view === "helper" ? "Brain helper" : ui.view === "train" ? "Train agents" : ui.selected, h("span", { class: "brain-segs", role: "group", "aria-label": "View" }, seg("3d", "3D"), seg("flat", "Constellation"), seg("note", "Note"), seg("helper", "Ask an AI"), seg("train", "Train agents"))),
    ui.view === "helper" ? brainHelper({ selected: ui.selected, onChanged: () => renderBrain({ reload: true }) }) : ui.view === "train" ? trainView() : ui.view === "map" ? (ui.mapStyle === "3d" ? map3dView() : mapView()) : noteView(),
  );
}

/** The 3D map. Clicking a note selects it (no page redraw, so the view stays smooth); "Open note" opens it. */
function map3dView() {
  const links = findLinks([...ui.texts].map(([path, text]) => ({ path, text })));
  const { nodes, edges, hidden } = layoutMap3d(liveFiles().map((f) => f.path), { links });
  const canvas = map3d({
    nodes,
    edges,
    lit: new Set(ui.lit?.paths ?? []),
    litLabel: ui.lit?.label ?? "",
    count: liveFiles().length,
    selected: ui.selected,
    onSelect: (path) => {
      if (ui.draft !== null && path !== ui.selected) return false; // keep the note with unsaved changes selected
      ui.selected = path;
      for (const row of viewEl.querySelectorAll(".brain-file")) {
        const on = row.title === path;
        row.classList.toggle("is-on", on);
        if (on) row.setAttribute("aria-current", "true");
        else row.removeAttribute("aria-current");
      }
      return true;
    },
    onOpen: (path) => selectNote(path, "note"),
  });
  return h("div", { class: "brain-map" }, canvas, mapLegend(), litNote(), hidden ? h("p", { class: "faint" }, `${hidden} more notes aren't drawn, to keep the map quick.`) : null);
}

function mapLegend() {
  return h(
    "div",
    { class: "brain-legend" },
    GROUPS.map((g) => h("span", {}, h("span", { class: `brain-dot g-${g}`, "aria-hidden": "true" }), { learnings: "learnings and corrections" }[g] ?? g)),
  );
}

function litNote() {
  return ui.lit
    ? h("div", { class: "brain-lit-note" }, h("span", { class: "brain-dot is-lit g-map", "aria-hidden": "true" }), `Lit up: ${ui.lit.label} (${ui.lit.paths.length})`, h("button", { type: "button", class: "btn-text", onclick: () => ((ui.lit = null), renderBrain({ reload: false })) }, "Clear"))
    : null; // the how-to lives in the map's "How to move around" help
}

function mapView() {
  const links = findLinks([...ui.texts].map(([path, text]) => ({ path, text })));
  // Notes the person dragged keep their place (saved in Settings, in map units).
  const pins = new Map(Object.entries(state.settings.brainPins ?? {}));
  const { nodes, edges, hidden } = layoutConstellation(
    liveFiles().map((f) => f.path),
    { links, pinned: pins },
  );
  const at = new Map(nodes.map((n) => [n.path, n]));
  const lit = new Set(ui.lit?.paths ?? []);
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 700 520");
  svg.setAttribute("class", "brain-map-svg");
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", `Map of ${nodes.length} notes${ui.lit ? `. ${ui.lit.label}: ${[...lit].join(", ")}` : ""}`);
  const el = (tag, attrs) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    return e;
  };
  for (const e of edges) {
    const a = at.get(e.from);
    const b = at.get(e.to);
    if (!a || !b) continue;
    const on = lit.has(e.from) && lit.has(e.to);
    svg.append(el("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `brain-edge${e.kind === "link" ? " is-link" : ""}${on ? " is-lit" : ""}` }));
  }
  const showAllLabels = nodes.length <= 30;
  // Drag a note to move it; it stays there. A press without moving still opens it.
  const toMap = (e) => {
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  };
  let drag = null;
  let dragged = false;
  for (const n of nodes) {
    const isLit = lit.has(n.path);
    const isSel = n.path === ui.selected;
    const g = el("g", { class: `brain-node g-${n.group}${isLit ? " is-lit" : ""}${isSel ? " is-sel" : ""}`, tabindex: "0", role: "button", "aria-label": `${n.path}${isLit ? ", read by the AI" : ""}. Open, or Shift + arrow keys to move it` });
    if (isLit) g.append(el("circle", { cx: n.x, cy: n.y, r: n.r + 6, class: "brain-halo" }));
    g.append(el("circle", { cx: n.x, cy: n.y, r: isLit ? n.r + 2 : n.r }));
    if (showAllLabels || isLit || isSel || n.hub) {
      const label = el("text", { x: n.x, y: n.y + n.r + 16, "text-anchor": "middle" });
      label.textContent = n.name;
      g.append(label);
    }
    const open = () => (dragged ? (dragged = false) : selectNote(n.path, "note"));
    g.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      drag = { n, g, x: e.clientX, y: e.clientY, moved: false };
      g.setPointerCapture?.(e.pointerId);
    });
    g.addEventListener("pointermove", (e) => {
      if (drag?.n !== n) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return; // a click, not a drag
      drag.moved = true;
      const p = toMap(e);
      g.setAttribute("transform", `translate(${p.x - n.x},${p.y - n.y})`);
      drag.to = p;
    });
    const pinAt = async (x, y, said) => {
      // Kept inside the map, so a note can't be dropped where it can't be seen.
      pins.delete(n.path);
      pins.set(n.path, { x: Math.round(Math.max(24, Math.min(676, x))), y: Math.round(Math.max(24, Math.min(496, y))) });
      await saveSettings({ brainPins: Object.fromEntries([...pins].slice(-300)) }); // the newest 300 moves
      announce(said);
      redrawKeepingFocus(`node-${n.path}`);
    };
    g.addEventListener("pointerup", async () => {
      if (drag?.n !== n) return;
      const { moved, to } = drag;
      drag = null;
      if (!moved || !to) return;
      dragged = true; // the click that follows a drag doesn't open the note
      pinAt(to.x, to.y, `${n.name} stays where you put it.`);
    });
    // The pointer was taken away (a dialog, a touch scroll): put the note back.
    const cancel = () => {
      if (drag?.n !== n) return;
      drag = null;
      g.removeAttribute("transform");
    };
    g.addEventListener("pointercancel", cancel);
    g.addEventListener("lostpointercapture", cancel);
    g.setAttribute("data-focus", `node-${n.path}`);
    g.addEventListener("click", open);
    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
      // Without a mouse: Shift + an arrow key moves the note (and it stays there).
      const step = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key];
      if (step && e.shiftKey) {
        e.preventDefault();
        pinAt(n.x + step[0], n.y + step[1], `Moved ${n.name}.`);
      }
    });
    svg.append(g);
  }
  // Lines that fire when a project's seat reads, saves or suggests a note (on top, ignoring the mouse).
  beams = beamLayer(svg, { width: 700, height: 520 });
  beamAt = at;
  beams.replay(at); // lines from the last few seconds (e.g. to a note that was only just saved)
  const moved = [...pins.keys()].filter((p) => at.has(p)).length; // pins of deleted notes don't count
  const reset = moved
    ? h("button", { type: "button", class: "btn-text", "data-focus": "pins-reset", onclick: async () => (await saveSettings({ brainPins: {} }), announce("Every note is back in its place."), redrawKeepingFocus("map-help")) }, `Put ${moved === 1 ? "the moved note" : `all ${moved} moved notes`} back`)
    : null;
  return h("div", { class: "brain-map" }, svg, mapLegend(), litNote(), h("p", { class: "faint brain-map-help", tabindex: "-1", "data-focus": "map-help" }, "Drag a note to move it (or Shift + arrow keys); it stays there. Lines show what a project's agents read (amber), save (green) or suggest (violet). ", reset), hidden ? h("p", { class: "faint" }, `${hidden} more notes aren't drawn, to keep the map quick.`) : null);
}

// ---------- Train agents ----------
// Growth mode (what happens to what agents find), the rules they follow (me/agent-rules.md,
// so the person can read and edit them in the note too), and five sourced principles.

const GROWTH_TEXT = {
  manual: ["Manual", "Every find waits in Suggestions for your OK."],
  guided: ["Guided", "New assets and sources save themselves; lessons wait for your OK."],
  auto: ["Auto-grow", "Every new note saves itself. Undo is in Suggestions > Recently approved."],
};

function trainView() {
  const mode = GROWTH_MODES.includes(state.settings.growthMode) ? state.settings.growthMode : DEFAULT_GROWTH_MODE;
  const growth = h(
    "fieldset",
    { class: "train-modes" },
    h("legend", {}, "Growth mode: what happens when an agent finds something worth keeping"),
    GROWTH_MODES.map((m) =>
      h(
        "label",
        { class: `train-mode${m === mode ? " is-on" : ""}` },
        // Arrow keys pick the next mode (a "change"); the redraw puts focus back on the picked one.
        h("input", { type: "radio", name: "growth-mode", value: m, "data-focus": `growth-${m}`, checked: m === mode ? true : null, onchange: async () => (await saveSettings({ growthMode: m }), announce(`Growth mode: ${GROWTH_TEXT[m][0]}`), redrawKeepingFocus(`growth-${m}`)) }),
        h("b", {}, GROWTH_TEXT[m][0], m === DEFAULT_GROWTH_MODE ? h("span", { class: "faint" }, " (default)") : null, m === mode ? h("span", { class: "train-picked" }, " ", icon("check"), "Selected") : null),
        h("span", {}, GROWTH_TEXT[m][1]),
      ),
    ),
    h("p", { class: "faint" }, "Nothing is saved before the task passes review. In Guided and Auto-grow only brand-new notes save themselves; an addition to a note you already have always waits for your OK."),
  );
  const oldText = ui.texts.get(RULES_NOTE) ?? "";
  const rules = parseRules(oldText);
  // Only the rule lines change; anything else typed in the note stays. `expect`: not over an edit made in Notepad meanwhile.
  const saveRules = async (next, said, focusKey) => {
    const r = await writeNote(RULES_NOTE, rulesNoteFrom(oldText, next), { seat: "You", approver: "you", action: "edit", ...(ui.texts.has(RULES_NOTE) ? { expect: oldText } : {}) });
    if (!r.ok) return showError(r.error);
    ui.ruleEdit = null;
    announce(said);
    redrawKeepingFocus(focusKey, { reload: true });
  };
  const whoSelect = (value, label) => h("select", { class: "input train-who", "aria-label": label }, RULE_WHO.map((w) => h("option", { value: w, selected: w === value ? true : null }, w)));
  const rows = rules.map((r, i) => {
    if (ui.ruleEdit === i) {
      const text = h("input", { class: "input grow", value: r.text, "aria-label": "Rule text", "data-focus": `rule-text-${i}` });
      const who = whoSelect(r.who, "Who follows it");
      return h("li", { class: "train-rule" }, text, who, h("button", { type: "button", class: "btn btn-primary", onclick: () => text.value.trim() && saveRules(rules.map((x, j) => (j === i ? { ...x, text: text.value.trim(), who: who.value, known: true } : x)), "Rule saved.", `rule-edit-${i}`) }, "Save"), h("button", { type: "button", class: "btn", onclick: () => ((ui.ruleEdit = null), redrawKeepingFocus(`rule-edit-${i}`)) }, "Cancel"));
    }
    const sw = toggle({ label: `Rule on: ${r.text}`, checked: r.on, onChange: (on) => saveRules(rules.map((x, j) => (j === i ? { ...x, on } : x)), on ? "Rule on." : "Rule off.", `rule-on-${i}`) });
    sw.setAttribute("data-focus", `rule-on-${i}`);
    return h(
      "li",
      { class: `train-rule${r.on ? "" : " is-off"}` },
      sw,
      h("span", { class: "grow" }, r.text, " ", h("span", { class: "chip train-chip" }, r.who), r.known ? null : h("span", { class: "train-warn" }, ` "${r.who}" isn't one of the agents, so this rule is off. Edit it to pick who follows it.`)),
      h("button", { type: "button", class: "btn-text", "data-focus": `rule-edit-${i}`, "aria-label": `Edit rule: ${r.text}`, onclick: () => ((ui.ruleEdit = i), redrawKeepingFocus(`rule-text-${i}`)) }, "Edit"),
      h("button", { type: "button", class: "btn-text", "aria-label": `Delete rule: ${r.text}`, onclick: () => saveRules(rules.filter((_, j) => j !== i), "Rule deleted. Its old text is in the note's Earlier versions.", "rule-new") }, "Delete"),
    );
  });
  const newText = h("input", { class: "input grow", placeholder: "e.g. Use metric units; give imperial in brackets", "aria-label": "New rule", "data-focus": "rule-new" });
  const newWho = whoSelect("Every agent", "Who follows the new rule");
  const add = () => newText.value.trim() && saveRules([...rules, { on: true, who: newWho.value, text: newText.value.trim(), known: true }], "Rule added.", "rule-new");
  newText.addEventListener("keydown", (e) => e.key === "Enter" && add());
  const has = (text) => rules.some((r) => r.text === text);
  const insights = h(
    "details",
    { class: "train-insights", open: rules.length ? null : true },
    h("summary", {}, h("b", {}, "How to train your agents well"), h("span", { class: "faint" }, ` ${TRAINING_INSIGHTS.length} principles, each with a rule you can add`)),
    TRAINING_INSIGHTS.map((t) =>
      h(
        "div",
        { class: "train-insight" },
        h("b", {}, t.title),
        h("p", { class: "muted" }, t.summary),
        h("p", { class: "train-rule-preview" }, t.rule, h("span", { class: "faint" }, ` (${t.who})`)),
        h(
          "div",
          { class: "row-actions" },
          has(t.rule) ? h("span", { class: "faint", tabindex: "-1", "data-focus": `insight-${t.id}` }, "Added") : h("button", { type: "button", class: "btn", "aria-label": `Add as rule: ${t.title}`, onclick: () => saveRules([...rules, { on: true, who: t.who, text: t.rule, known: true }], "Rule added.", `insight-${t.id}`) }, "Add as rule"),
          h("button", { type: "button", class: "btn-text", onclick: () => openExternal(t.url) }, `Source: ${t.source}`),
        ),
      ),
    ),
  );
  return h(
    "div",
    { class: "train" },
    growth,
    h("section", { class: "train-rules", "aria-label": "Rules your agents follow" }, h("h3", {}, "Rules your agents follow"), rows.length ? h("ul", {}, rows) : h("p", { class: "faint" }, "No rules yet. Add one below, or pick one from the principles."), h("div", { class: "train-add" }, newText, newWho, h("button", { type: "button", class: "btn btn-primary", onclick: add }, "Add rule")), h("p", { class: "faint" }, "Saved in your Brain as ", h("button", { type: "button", class: "btn-text mono", onclick: () => selectNote(RULES_NOTE, "note") }, RULES_NOTE), ". Rules for Every agent go to chats and project seats; rules for one job (Builder, Reviewer...) go to that seat in projects.")),
    insights,
  );
}

function noteView() {
  // Off until the note has loaded, so nothing typed early can be saved over it.
  const box = h("textarea", { class: "input brain-editor", spellcheck: "true", disabled: true, placeholder: "Loading...", "aria-label": `Text of ${ui.selected}` });
  box.addEventListener("input", () => (ui.draft = box.value));
  box.addEventListener("keydown", (e) => {
    if (e.key === "s" && e.ctrlKey) {
      e.preventDefault();
      saveNote();
    }
  });
  const used = ui.lit?.paths.includes(ui.selected) ? h("span", { class: "brain-chip-static" }, `Read for: ${ui.lit.label}`) : null;
  return h(
    "div",
    { class: "brain-note" },
    h(
      "div",
      { class: "brain-note-bar" },
      used,
      h("span", { class: "grow" }),
      isTauri() ? h("button", { type: "button", class: "btn", onclick: () => openInNotepad(ui.selected) }, "Open in Notepad") : null,
      isProtectedPath(ui.selected) ? null : h("button", { type: "button", class: "btn", onclick: () => confirmDelete(ui.selected, false) }, "Delete"),
      h("button", { type: "button", class: "btn btn-primary brain-save", disabled: true, onclick: saveNote, "aria-keyshortcuts": "Control+S" }, "Save"),
    ),
    box,
    h("p", { class: "faint brain-note-hint" }, "Your own edits save right away and are logged in changelog.md. Changes the AIs suggest wait in the queue for your OK."),
    h("section", { class: "brain-versions", "aria-label": "Earlier versions" }, h("h3", {}, "Earlier versions"), h("p", { class: "faint" }, "Loading...")),
  );
}

/**
 * Fill the editor, always fresh from disk (so edits made in Notepad show up).
 * If the note can't be read (too big, not UTF-8), the editor and Save are turned off,
 * so an empty box can never be saved over the real note.
 */
async function drawNoteText() {
  const box = viewEl.querySelector(".brain-editor");
  if (!box) return;
  const path = ui.selected;
  if (ui.draft === null || ui.loaded?.path !== path) {
    const got = await openNote(path);
    ui.loaded = got.ok ? { path, text: got.text } : { path, error: got.error };
  }
  if (ui.selected !== path) return; // another note was picked meanwhile
  const save = viewEl.querySelector(".brain-save");
  if (ui.loaded.error) {
    box.value = "";
    box.disabled = true;
    if (save) save.disabled = true;
    const why = viewEl.querySelector(".brain-note-hint");
    if (why) {
      why.textContent = ui.loaded.error;
      why.setAttribute("role", "alert");
    }
    return;
  }
  box.value = ui.draft ?? ui.loaded.text;
  box.disabled = false;
  box.placeholder = "";
  if (save) save.disabled = false;
  drawVersions(path);
}

/**
 * Earlier versions of the open note, newest first (kept before every change,
 * the last 30 per note). Each can be compared with the note now and put back.
 */
async function drawVersions(path) {
  const el = viewEl.querySelector(".brain-versions");
  if (!el) return;
  const versions = await listVersions(path);
  if (ui.selected !== path) return;
  const when = (d) => d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  if (!versions.length) {
    render(el, h("h3", {}, "Earlier versions"), h("p", { class: "faint" }, "None yet. Every time this note changes, the text it had before is kept here, so you can put it back."));
    return;
  }
  const rows = versions.map((v) => {
    const diffEl = h("div", { class: "brain-diff", hidden: true });
    const compare = h("button", { type: "button", class: "btn-text", "aria-expanded": "false", "aria-label": `Compare the version from ${when(v.at)} with the note now` }, "Compare");
    compare.addEventListener("click", async () => {
      const open = diffEl.hidden;
      diffEl.hidden = !open;
      compare.setAttribute("aria-expanded", String(open));
      compare.textContent = open ? "Hide" : "Compare";
      if (!open) return;
      const old = await readVersion(path, v.id).catch(() => null);
      if (old == null) return render(diffEl, h("span", { class: "faint" }, "That version couldn't be read."));
      // From the note now (top) to this earlier version: "+" lines come back, "-" lines go.
      const rowsD = diffLines(ui.loaded?.text ?? "", old);
      render(
        diffEl,
        rowsD.slice(0, 80).map((r) => h("div", { class: `diff-${r.type}` }, `${{ add: "+ ", del: "- ", same: "  ", fold: "  ... " }[r.type]}${r.text}`)),
        rowsD.length > 80 ? h("div", { class: "faint" }, `... and ${rowsD.length - 80} more lines`) : null,
      );
    });
    const putBack = h("button", { type: "button", class: "btn", "aria-label": `Put back the version from ${when(v.at)}` }, "Put this version back");
    putBack.addEventListener("click", async () => {
      if (ui.draft !== null) {
        const ok = await confirmDialog({ title: "Drop your unsaved changes?", message: "Putting an earlier version back replaces what's in the editor.", confirmLabel: "Put it back", danger: true });
        if (!ok) return;
      }
      if (ui.loaded?.path !== path || ui.loaded.error) return showError("Open the note again, then put the version back.");
      const draft = ui.draft;
      ui.draft = null; // the page redraws from disk after the restore
      const result = await restoreVersion(path, v.id, { expect: ui.loaded.text });
      if (!result.ok) {
        ui.draft = draft;
        return showError(result.error);
      }
      if (result.warning) showError(result.warning);
      requestAnimationFrame(() => viewEl.querySelector(".brain-editor")?.focus());
      announce(`Put back the version from ${when(v.at)}. The text it replaced is kept as a version too.`);
    });
    return h("li", {}, h("div", { class: "brain-version-row" }, h("span", {}, when(v.at)), h("span", { class: "faint" }, `${v.bytes.toLocaleString()} bytes`), h("span", { class: "grow" }), compare, putBack), diffEl);
  });
  render(el, h("h3", {}, `Earlier versions (${versions.length})`), h("ol", { class: "brain-version-list" }, rows));
}

async function saveNote() {
  const box = viewEl.querySelector(".brain-editor");
  if (!box || box.disabled || ui.loaded?.path !== ui.selected || ui.loaded.error) return;
  // `expect`: refuse if the note changed on disk (in Notepad) since it was opened here.
  const result = await writeNote(ui.selected, box.value, { seat: "You", approver: "you", action: "edit", expect: ui.loaded.text });
  if (!result.ok) return showError(result.error);
  if (result.warning) showError(result.warning);
  ui.loaded = { path: ui.selected, text: box.value };
  ui.draft = null;
  announce(`Saved ${ui.selected}`);
}

// ---------- 03 Queue and 04 Changelog ----------

function queueColumn() {
  const cards = ui.queue.length ? ui.queue.map(queueCard) : h("p", { class: "brain-empty" }, "Nothing waiting. The table only changes these notes after you approve.");
  const log = ui.changes.length
    ? h(
        "ol",
        { class: "brain-log" },
        ui.changes.map((c) => h("li", {}, h("span", { class: "faint" }, c.when ?? ""), " ", h("button", { type: "button", class: "btn-text brain-log-file", onclick: () => selectNote(c.file, "note") }, c.file ?? ""), ` ${c.what ?? ""}`)),
      )
    : h("p", { class: "brain-empty" }, "No changes yet.");
  const tab = (id, label) => h("button", { type: "button", class: "brain-tab", "aria-pressed": String(ui.queueTab === id), "data-focus": `qtab-${id}`, onclick: () => ((ui.queueTab = id), redrawKeepingFocus(`qtab-${id}`)) }, label);
  const recent = ui.recent.length
    ? h(
        "ol",
        { class: "brain-recent" },
        ui.recent.map((r) => {
          const undo = h("button", { type: "button", class: "btn", "aria-label": `Undo: ${r.file}` }, "Undo");
          undo.addEventListener("click", async () => {
            const ok = await confirmDialog({ title: "Undo this approval?", message: r.created ? `${r.file} was a new note, so Undo deletes it${isTauri() ? " (normally to the Recycle Bin)" : ""}.` : `${r.file} goes back to how it was before this was approved. The current text is kept as an earlier version.`, confirmLabel: "Undo" });
            if (!ok) return;
            undo.disabled = true;
            const res = await undoApproval(r.id);
            if (!res.ok) return (undo.disabled = false), showError(res.error);
            announce(`Undone: ${r.file}`);
            redrawKeepingFocus("qtab-recent", { reload: true });
          });
          return h("li", { class: "brain-card" }, h("div", {}, h("span", { class: "mono" }, r.file)), h("p", { class: "faint" }, `${r.created ? "New note" : r.action === "replace" ? "Rewritten" : "Added to"}, from ${r.seat || "an agent"}, approved ${new Date(r.at).toLocaleString()}`), h("div", { class: "row-actions" }, undo));
        }),
      )
    : h("p", { class: "brain-empty" }, "Nothing approved yet. The last 10 approvals show here, each with Undo.");
  return h(
    "section",
    { class: "brain-col brain-side", "aria-label": "Suggestions and changelog" },
    strip("03", "Suggestions", h("span", { class: "brain-count" }, String(ui.queue.length))),
    h("div", { class: "brain-tabs", role: "group", "aria-label": "Show" }, tab("waiting", "Waiting"), tab("recent", "Recently approved")),
    ui.queueTab === "recent" ? recent : h("div", { class: "brain-queue" }, cards),
    strip("04", "Changelog"),
    log,
  );
}

function queueCard(p) {
  const move = p.action === "archive" || p.action === "delete";
  const verb = p.action === "archive" ? "archive" : p.action === "delete" ? (p.file.endsWith("/") ? "delete the folder" : "delete") : p.action === "replace" ? "rewrite" : ui.files.some((f) => f.path === p.file) ? "add to" : "create";
  const bin = isTauri() ? RECYCLE_TEXT : "This can't be undone.";
  const inside = p.file.endsWith("/") ? ui.files.filter((f) => f.path.startsWith(p.file)).length : 0;
  const diffEl = move
    ? h("p", { class: "brain-move" }, p.action === "archive" ? `The note moves to the Archive at the bottom of the list. It stays on your PC, off the map, and isn't sent to the AIs.` : p.file.endsWith("/") ? `Approving deletes this folder and everything in it (${inside} ${inside === 1 ? "note" : "notes"}, plus any other files). ${bin}` : `Approving deletes this note. ${bin}`, h("br"), h("span", { class: "faint" }, `Reason: ${p.text}`))
    : h("div", { class: "brain-diff", "aria-label": "What changes" }, h("span", { class: "faint" }, "Loading..."));
  if (!move) readNote(p.file).then((current) => {
    const rows = diffLines(current ?? "", applyProposal(current, p)).filter((r, i, all) => r.type !== "same" || all.length < 40);
    render(
      diffEl,
      rows.slice(0, 60).map((r) => h("div", { class: `diff-${r.type}` }, h("span", { class: "visually-hidden" }, { add: "Added: ", del: "Removed: ", same: "", fold: "" }[r.type]), `${{ add: "+ ", del: "- ", same: "  ", fold: "  ... " }[r.type]}${r.text}`)),
      rows.length > 60 ? h("div", { class: "faint" }, `... and ${rows.length - 60} more lines`) : null,
    );
  });
  const editing = ui.editingId === p.id;
  const editBox = editing ? h("textarea", { class: "input", rows: 6, "aria-label": "Edit the suggested text" }) : null;
  if (editBox) editBox.value = p.text;
  const busy = (btn, fn) => async () => {
    btn.disabled = true;
    await fn();
    btn.disabled = false;
  };
  const approveBtn = h("button", { type: "button", class: "btn btn-primary" }, "Approve");
  approveBtn.addEventListener(
    "click",
    busy(approveBtn, async () => {
      const result = await approveChange(p.id);
      if (!result.ok) return showError(result.error);
      if (result.warning) showError(result.warning);
      announce(p.action === "delete" ? `Approved. ${result.file} deleted` : `Approved. ${result.file} updated`);
    }),
  );
  const editBtn = h("button", { type: "button", class: "btn", hidden: move ? true : null }, editing ? "Save edit" : "Edit");
  editBtn.addEventListener("click", async () => {
    if (!editing) {
      ui.editingId = p.id;
      return renderBrain({ reload: false });
    }
    const result = await editChange(p.id, { text: editBox.value });
    if (!result.ok) return showError(result.error);
    ui.editingId = null;
    announce("Edit saved. Approve it to write it to the note.");
  });
  const rejectBtn = h("button", { type: "button", class: "btn" }, "Reject");
  rejectBtn.addEventListener("click", async () => {
    if (ui.editingId === p.id) ui.editingId = null;
    await rejectChange(p.id);
    announce("Rejected. The note wasn't changed.");
  });
  return h(
    "article",
    { class: "brain-card" },
    h(
      "div",
      {},
      // Every suggestion is one of three kinds: a new fact, a change to an old one, or removing what's out of date.
      h("span", { class: `chip mem-op mem-${p.action === "delete" ? "delete" : p.action === "archive" || verb === "rewrite" ? "update" : "add"}` }, p.action === "delete" ? "DELETE" : p.action === "archive" ? "ARCHIVE" : verb === "rewrite" ? "UPDATE" : "ADD"),
      " ",
      h("b", {}, p.seat),
      ` wants to ${verb} `,
      h("span", { class: "mono" }, p.file),
    ),
    editing && !move ? editBox : diffEl,
    colorPreview(p.text),
    p.why ? h("p", { class: "faint brain-why" }, p.why) : null,
    h("div", { class: "row-actions" }, approveBtn, editBtn, rejectBtn),
  );
}

/** A suggestion with 3 or more colors (a palette or a color ramp) shows them as swatches. */
function colorPreview(text) {
  const colors = [...new Set(String(text ?? "").match(/#[0-9a-f]{6}\b/gi) ?? [])].slice(0, 12);
  if (colors.length < 3) return null;
  return h("div", { class: "brain-swatches", role: "img", "aria-label": `${colors.length} colors: ${colors.join(", ")}` }, colors.map((c) => h("i", { style: `background:${c}` })));
}

// ---------- Bits ----------

function strip(_num, label, ...end) {
  // v1.0: no panel numbers; the order isn't information the reader needs.
  return h("div", { class: "brain-strip" }, h("span", { class: "brain-strip-label" }, label), h("span", { class: "grow" }), ...end);
}

function showError(message) {
  state.notice = message;
  emit("notice");
}
