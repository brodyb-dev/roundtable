// sidebar.js – chat list, search, and links to Agents / History / Brain / Usage / Settings.
// Collapses to a 56px icon rail (Ctrl+B). In narrow windows it opens over
// the main area with a dim "scrim" behind it.

import { h, icon, render, renderKeepingFocus, announce } from "./dom.js";
import { logoMark } from "./logo.js";
import { saveTextFile, hooks } from "../actions.js";
import { state, on, emit, saveChats, saveSettings, setMode, openChatById, deleteChats, trashItems, restoreItems, loadCompareData } from "../state.js";
import { get } from "../lib/storage.js";
import { loadQueue } from "../lib/brain/store.js";
import { listProjects } from "../lib/workspace/projects.js";
import { groupChats, searchChats, chatToMarkdown, fileNameFor } from "../lib/chats.js";
import { modelLabel } from "../lib/providers/index.js";
import { openPopover, confirmDialog, closePopover, trapFocus } from "./focus.js";
import { focusComposer, clearComposerAttachments } from "./composer.js";
import { openAddAi } from "./addAi.js";
import { openComparison } from "./compareView.js";
import { showBanner, showMessage } from "./banner.js";
import { infoDialog } from "./focus.js";
import { liveItems, trashedItems, isCompare, purgeDate, comparisonToMarkdown, allToMarkdown, TRASH_DAYS } from "../lib/items.js";

let navEl, appEl, scrimEl, searchInput, listEl, trashSlot;
let query = "";

const NARROW = 900; // at this width and below, the list column is a drawer over the page
export const isNarrow = () => window.innerWidth <= NARROW;

// v1.0: the list column next to the rail belongs to the open section. Each section
// (a view) fills its own list body; the body element is kept, so switching sections
// just moves it in and out without redrawing. Home and Usage have no list.
const listBodies = {};
/** The list body for a section ("chats", "projects", "notes", "agents", "settings"). Views draw into it. */
export function listBody(section) {
  return (listBodies[section] ??= h("div", { class: "sb-body", "data-section": section }));
}
const SECTION_TITLES = { chats: "Chats", projects: "Projects", notes: "Notes", agents: "Agents", settings: "Settings" };
/** Which list the current page uses, or null. */
export function currentSection() {
  const m = state.mode;
  if (m === "chat" || m === "compare" || m === "history") return "chats";
  if (m === "workspace") return "projects";
  if (m === "brain") return "notes";
  if (m === "settings") return state.settingsSection === "personas" ? "agents" : "settings";
  return null;
}

/** Is the sidebar showing in full right now? */
function isOpen() {
  return isNarrow() ? state.sidebarOverlayOpen : !state.settings.sidebarCollapsed;
}

export function initSidebar(nav, app) {
  navEl = nav;
  appEl = app;
  scrimEl = h("div", { class: "scrim", hidden: true, onclick: () => toggleSidebar(false) });
  document.body.append(scrimEl);

  searchInput = h("input", { class: "input sb-search", type: "search", placeholder: "Search chats", "aria-label": "Search chats" });
  searchInput.addEventListener("input", () => {
    query = searchInput.value;
    renderList();
  });
  listEl = h("div", { class: "sb-list" });
  trashSlot = h("div");
  listBody("chats").append(
    searchInput,
    listEl,
    trashSlot,
    h("button", { type: "button", class: "sb-link sb-viewall", onclick: (e) => openAddAi(e.currentTarget) }, h("span", { class: "add-ai-icon" }, icon("plus")), h("span", { class: "sb-label" }, "Add an AI")),
    h("button", { type: "button", class: "sb-link", onclick: () => setMode("history") }, icon("clock"), h("span", { class: "sb-label" }, "View all chats")),
  );

  for (const event of ["chats", "activeChat", "mode", "settings", "settingsSection"]) on(event, renderSidebar);
  on("mode", refreshReviewDot);
  on("brain", refreshReviewDot); // a new suggestion or an approval
  refreshReviewDot();
  // Crossing the narrow width redraws the list: wide shows it in the page, narrow keeps it as a
  // closed drawer (click the open section's rail icon, or Ctrl+B, to open it). Before, it
  // stayed in the page until something else redrew it.
  let wasNarrow = isNarrow();
  window.addEventListener("resize", () => {
    if (isNarrow() !== wasNarrow) {
      wasNarrow = isNarrow();
      state.sidebarOverlayOpen = false;
      renderSidebar();
    }
    applyLayout();
  });
  renderSidebar();
}

/** Show/hide the sidebar. `force` = true/false to set, undefined to flip. */
export function toggleSidebar(force) {
  if (!currentSection()) return; // Home and Usage have no list to show or hide
  // The canvas hides the list on medium windows; asking for the list closes the canvas.
  if (document.body.classList.contains("canvas-open") && window.innerWidth < 1500) {
    document.body.classList.remove("canvas-open"); // at once, so the list shows (the panel closes next)
    import("./canvas.js").then((m) => m.closeCanvas());
    if (force === false) return;
    force = true;
  }
  const next = force ?? !isOpen();
  if (isNarrow()) {
    state.sidebarOverlayOpen = next;
    applyLayout();
  } else {
    saveSettings({ sidebarCollapsed: !next });
  }
}

let untrapOverlay = null; // set while the narrow-window overlay is open

function applyLayout() {
  const open = isOpen();
  const overlay = isNarrow() && open;
  appEl.classList.toggle("sb-overlay", overlay);
  scrimEl.hidden = !overlay;
  // While the sidebar covers the page, keep Tab inside it (like a dialog).
  if (overlay && !untrapOverlay) {
    untrapOverlay = trapFocus(navEl);
    setTimeout(() => navEl.querySelector("button")?.focus(), 0);
  } else if (!overlay && untrapOverlay) {
    untrapOverlay();
    untrapOverlay = null;
  }
}

/** Is the narrow-window sidebar overlay open? (Esc closes it.) */
export function isOverlayOpen() {
  return isNarrow() && state.sidebarOverlayOpen;
}

// v1.0 layout, like Slack and Teams: a slim icon rail (places, with a short label
// under each icon) and, next to it, the open section's list column.
let reviewCount = 0; // Brain suggestions waiting for review (the dot on the Brain icon)

/** Re-count the Brain review queue now and then (cheap: one small saved list). */
async function refreshReviewDot(force = false) {
  try {
    const n = (await loadQueue()).length;
    if (n !== reviewCount) {
      reviewCount = n;
      renderSidebar();
    }
  } catch {
    /* no Brain yet: no dot */
  }
  // Projects whose run is waiting on you (an approval, a question, your own task).
  if (Date.now() - lastProjectCheck < 20000 && !force) return;
  lastProjectCheck = Date.now();
  try {
    setAttention("approvalsProjects", (await listProjects()).filter((p) => p.status === "Needs you" || p.status === "Your turn").length);
  } catch {
    /* no projects folder */
  }
}
/** Other parts of the app call this after something may need the person (e.g. a run paused). */
export const refreshAttention = () => refreshReviewDot(true);

/** A dot on a rail button, with the count in its name for screen readers. */
function withDot(btn, n, what) {
  if (!n) return btn;
  btn.append(h("span", { class: "rail-dot", "aria-hidden": "true" }));
  const name = btn.querySelector(".rail-label").textContent;
  btn.title = `${name} · ${n} ${what}`;
  btn.setAttribute("aria-label", `${name}, ${n} ${what}`);
  return btn;
}

export function renderSidebar() {
  applyLayout();
  const section = currentSection();
  const open = isOpen();
  const listShown = Boolean(section) && (isNarrow() ? isOverlayOpen() : open);
  appEl.classList.toggle("sb-no-panel", !listShown);
  const agentsOpen = state.mode === "settings" && state.settingsSection === "personas";
  const sectionOf = { chat: "chats", workspace: "projects", brain: "notes" };
  const railBtn = (mode, iconName, label, extra = {}) => {
    const mine = extra.section ?? sectionOf[mode];
    const current = extra.current ?? state.mode === mode;
    delete extra.section;
    delete extra.current;
    return h(
      "button",
      {
        type: "button",
        class: "rail-btn",
        "aria-current": current ? "page" : null,
        "aria-expanded": current && mine ? String(listShown) : null,
        title: label,
        // Pressing the open section's button again shows or hides its list (like Ctrl+B).
        onclick: () => (current && mine ? toggleSidebar() : extra.go ? extra.go() : setMode(mode)),
        ...extra,
      },
      icon(iconName),
      h("span", { class: "rail-label" }, label),
    );
  };
  const rail = h(
    "div",
    { class: "sb-rail", role: "group", "aria-label": "Places" },
    h("span", { class: "rail-logo" }, logoMark()), // the logo's ring at the top of the rail
    railBtn("today", "home", "Home"),
    withDot(railBtn("chat", "chat", "Chats", { current: ["chat", "compare", "history"].includes(state.mode), "aria-keyshortcuts": "Control+B" }), attention.approvalsChat, "waiting for you"),
    withDot(railBtn("workspace", "table", "Projects"), attention.approvalsProjects, "waiting for you"),
    withDot(railBtn("brain", "brain", "Brain"), reviewCount, reviewCount === 1 ? "suggestion to review" : "suggestions to review"),
    railBtn("train", "train", "Train"),
    railBtn("settings", "people", "Agents", { section: "agents", current: agentsOpen, go: () => setMode("settings", { settingsSection: "personas" }) }),
    h("span", { class: "rail-spacer" }),
    railBtn("usage", "chart", "Usage"),
    railBtn("settings", "gear", "Settings", { section: "settings", current: state.mode === "settings" && !agentsOpen, "aria-keyshortcuts": "Control+," }),
  );

  const headActions = {
    chats: [h("button", { type: "button", class: "icon-btn", "aria-label": "New chat", title: "New chat (Ctrl+N)", "aria-keyshortcuts": "Control+N", onclick: newChat }, icon("plus"))],
  };
  const panel = h(
    "div",
    { class: "sb-panel", hidden: !listShown, "aria-label": section ? SECTION_TITLES[section] : null, role: section ? "region" : null },
    h(
      "div",
      { class: "sb-head" },
      h("span", { class: "sb-brand" }, section ? SECTION_TITLES[section] : ""),
      headActions[section] ?? null,
      h("button", { type: "button", class: "icon-btn", "aria-label": "Hide this list", title: "Hide this list (Ctrl+B)", onclick: () => toggleSidebar(false) }, icon("menu")),
    ),
    section ? listBody(section) : null,
  );

  renderKeepingFocus(navEl, rail, panel);
  renderList();
}

// ---- "Waiting for you" dots: other parts of the app report their counts here.
const attention = { approvalsChat: 0, approvalsProjects: 0 };
let lastProjectCheck = 0; // the projects folder is read at most every 20 s (cheap on slow PCs)
/** e.g. setAttention("approvalsProjects", 1) when a project run waits for an approval. */
export function setAttention(key, n) {
  if (attention[key] === n) return;
  attention[key] = n;
  renderSidebar();
}

/** Chats and saved comparisons that aren't in the Trash. */
function listItems() {
  return [...liveItems(state.chats), ...liveItems(state.compares)];
}

function renderList() {
  render(trashSlot, trashLink(true));
  const items = listItems();
  const found = searchChats(items, query);
  if (!items.length) {
    render(listEl, h("p", { class: "sb-empty" }, "Your chats will show up here."));
    return;
  }
  if (!found.length) {
    render(listEl, h("p", { class: "sb-empty" }, `No chats match '${query.trim()}'.`));
    return;
  }
  render(
    listEl,
    groupChats(found).map((group) =>
      h(
        "div",
        { role: "group", "aria-label": group.label },
        h("h2", { class: "sb-group-label" }, group.label),
        group.chats.map(chatRow),
      ),
    ),
  );
}

function chatRow(chat) {
  const compare = isCompare(chat);
  const active = compare ? chat.id === state.activeCompareId && state.mode === "compare" : chat.id === state.activeChatId && state.mode === "chat";
  const menuBtn = h("button", { type: "button", class: "icon-btn chat-row-menu", "aria-label": `Options for ${chat.title}`, "aria-haspopup": "menu" }, icon("more"));
  const row = h(
    "div",
    { class: `chat-row${active ? " active" : ""}` },
    h(
      "button",
      { type: "button", class: "chat-row-title", "aria-current": active ? "page" : null, onclick: () => (compare ? openComparison(chat.id) : openChat(chat.id)) },
      compare ? h("span", { class: "chip compare-tag" }, "Second opinions") : null,
      chat.team ? h("span", { class: "chip compare-tag" }, "Team") : null,
      chat.title,
      chat.projectName ? h("span", { class: "chip project-tag", title: `Linked to the project ${chat.projectName}` }, chat.projectName) : null,
    ),
    menuBtn,
  );
  menuBtn.addEventListener("click", () => openRowMenu(chat, row, menuBtn));
  return row;
}

/** While an answer or a Team run is being written, the open chat must stay loaded (its messages are still being added). */
function busy() {
  if (!state.streaming) return false;
  showMessage("Wait for the answer to finish, or press Stop.");
  return true;
}

export async function openChat(id) {
  // Going back to the chat that's being written is fine; any other chat must wait,
  // in every mode, because switching would unload the running chat's messages.
  if (state.streaming && id === state.activeChatId) return setMode("chat");
  if (busy()) return;
  if (id !== state.activeChatId) clearComposerAttachments(); // pictures and files meant for the other chat
  await openChatById(id); // loads this chat's messages, drops the others from memory
  const chat = state.chats.find((c) => c.id === id);
  // A v0.99 chat with a Team run in it is a Team chat now.
  if (chat && !chat.team && chat.messages?.some((m) => m.kind === "orchestration")) {
    chat.team = true;
    await saveChats();
  }
  state.draftModelId = null;
  setMode("chat"); // Team chats show their board in Chat
  emit("activeChat");
}

export function newChat() {
  if (busy()) return;
  clearComposerAttachments(); // a new chat starts with an empty message box
  state.activeChatId = null;
  setMode("chat"); // a new chat starts as a normal chat
  emit("activeChat");
  focusComposer();
}

function openRowMenu(chat, row, anchor) {
  const item = (label, fn) => h("button", { type: "button", class: "menu-item", role: "menuitem", onclick: () => (closePopover(), fn()) }, label);
  openPopover({
    anchor,
    label: `Options for ${chat.title}`,
    content: h(
      "div",
      { role: "menu", style: "min-width:200px" },
      item("Rename", () => startRename(chat, row)),
      isCompare(chat) ? null : item(chat.projectFolder ? "Change linked project" : "Link to a project", () => linkProject(chat, anchor)),
      item("Export as Markdown", () => exportItem(chat)),
      item("Move to trash", () => moveToTrash(chat)),
    ),
  });
}

/**
 * Link a chat to a project: the project's brief goes with every question in that chat,
 * and its Brain notes are looked at first. The chat list shows a small tag.
 */
async function linkProject(chat, anchor) {
  let projects = [];
  try {
    projects = await listProjects();
  } catch {
    /* no projects folder */
  }
  const pick = async (p) => {
    closePopover();
    if (p) Object.assign(chat, { projectFolder: p.folder, projectName: p.name });
    else (delete chat.projectFolder, delete chat.projectName);
    await saveChats();
    announce(p ? `Linked to ${p.name}` : "Unlinked from the project");
  };
  const item = (label, fn) => h("button", { type: "button", class: "menu-item", role: "menuitem", onclick: fn }, label);
  openPopover({
    anchor,
    label: "Link to a project",
    content: h(
      "div",
      { role: "menu", style: "min-width:220px" },
      projects.length ? projects.map((p) => item(p.name, () => pick(p))) : h("p", { class: "muted", style: "margin:8px" }, "No projects yet. Make one in Projects."),
      chat.projectFolder ? item("Unlink", () => pick(null)) : null,
    ),
  });
}

function startRename(chat, row) {
  const input = h("input", { class: "input", value: chat.title, "aria-label": "Chat name", maxlength: "80" });
  row.replaceChildren(input);
  input.focus();
  input.select();
  let finished = false;
  const finish = async (save) => {
    if (finished) return;
    finished = true;
    if (save && input.value.trim()) chat.title = input.value.trim();
    await saveChats(); // redraws the list either way
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") finish(true);
    if (e.key === "Escape") {
      e.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener("blur", () => finish(true));
}

/** Save one chat or comparison as a Markdown file. */
async function exportItem(item) {
  // Load the messages (or comparison data) just for the export (it may not be open).
  if (isCompare(item)) {
    const data = await loadCompareData(item.id);
    if (data) saveTextFile(fileNameFor(`comparison ${item.title}`), comparisonToMarkdown(item, data, modelLabel));
  } else {
    const messages = await get(`chat:${item.id}`, []);
    saveTextFile(fileNameFor(item.title), chatToMarkdown({ ...item, messages }, modelLabel));
  }
}

/** "Everything as one Markdown file": every chat and comparison not in the Trash, newest first. */
export async function exportAll() {
  const loaded = [];
  for (const entry of listItems()) {
    if (isCompare(entry)) loaded.push({ entry, data: (await loadCompareData(entry.id)) ?? {} });
    else loaded.push({ entry, messages: entry.messages ?? (await get(`chat:${entry.id}`, [])) });
  }
  if (!loaded.length) return showBanner({ message: "There's nothing to export yet.", actionLabel: null, action: null });
  saveTextFile(`roundtable-export-${new Date().toISOString().slice(0, 10)}.md`, allToMarkdown(loaded, modelLabel));
}

/** Move to the Trash, with an Undo button in the banner. Nothing is deleted yet. */
async function moveToTrash(item) {
  await trashItems([item.id]);
  emit("activeChat");
  hooks.undoTrash = async () => {
    await restoreItems([item.id]);
    announce(`Restored ${item.title}`);
  };
  showBanner({ message: `Moved "${item.title}" to the trash. It's deleted for good after ${TRASH_DAYS} days.`, actionLabel: "Undo", action: "undoTrash", ok: true });
}

/** "Trash (3)" under the list, only when something is in it. */
function trashLink(open) {
  const count = trashedItems([...state.chats, ...state.compares]).length;
  if (!count) return null;
  const label = `Trash (${count})`;
  return h(
    "button",
    { type: "button", class: "sb-link sb-trash", "aria-haspopup": "dialog", "aria-label": open ? null : label, title: open ? null : label, onclick: openTrash },
    icon("close"),
    h("span", { class: "sb-label" }, label),
  );
}

/** The Trash: restore items, delete them for good, or empty it. */
function openTrash() {
  const body = h("div", { class: "trash-list" });
  const draw = () => {
    const items = trashedItems([...state.chats, ...state.compares]);
    if (!items.length) return render(body, h("p", { class: "muted" }, "The trash is empty."));
    render(
      body,
      h("p", { class: "muted" }, `Items here are deleted for good ${TRASH_DAYS} days after they were moved to the trash.`),
      h(
        "ul",
        { class: "trash-items", "aria-label": "Items in the trash" },
        items.map((item) =>
          h(
            "li",
            { class: "trash-row" },
            h(
              "span",
              { class: "trash-title" },
              isCompare(item) ? h("span", { class: "chip compare-tag" }, "Second opinions") : null,
              item.title,
              h("span", { class: "faint" }, ` · deleted for good on ${purgeDate(item).toLocaleDateString()}`),
            ),
            h("button", { type: "button", class: "btn", onclick: () => restore(item) }, "Restore"),
            h("button", { type: "button", class: "btn btn-danger", onclick: () => forget([item]) }, "Delete forever"),
          ),
        ),
      ),
      h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn btn-danger", onclick: () => forget(items, true) }, "Empty trash")),
    );
  };
  async function restore(item) {
    await restoreItems([item.id]);
    announce(`Restored ${item.title}`);
    draw();
    body.querySelector("button")?.focus();
  }
  async function forget(items, all = false) {
    const ok = await confirmDialog({
      title: all ? "Empty the trash?" : "Delete this for good?",
      message: all ? `${items.length} ${items.length === 1 ? "item" : "items"} will be removed from this computer. This can't be undone.` : `"${items[0].title}" will be removed from this computer. This can't be undone.`,
      confirmLabel: all ? "Empty trash" : "Delete forever",
      danger: true,
    });
    if (!ok) return;
    await deleteChats(items.map((i) => i.id));
    emit("activeChat");
    announce(all ? "Trash emptied" : "Deleted for good");
    draw();
    body.querySelector("button")?.focus();
  }
  draw();
  infoDialog({ title: "Trash", content: body });
}

