// sidebar.js – chat list, search, and links to Agents / History / Notes / Usage / Scoreboard / Insights / Settings.
// Collapses to a 56px icon rail (Ctrl+B). In narrow windows it opens over
// the main area with a dim "scrim" behind it.

import { h, icon, render, renderKeepingFocus, announce } from "./dom.js";
import { saveTextFile, hooks } from "../actions.js";
import { state, on, emit, saveChats, saveSettings, setMode, saveInsights, openChatById, deleteChats, trashItems, restoreItems, loadCompareData } from "../state.js";
import { get } from "../lib/storage.js";
import { groupChats, searchChats, chatToMarkdown, fileNameFor } from "../lib/chats.js";
import { modelLabel } from "../lib/providers/index.js";
import { openPopover, confirmDialog, closePopover, trapFocus } from "./focus.js";
import { focusComposer, clearComposerAttachments } from "./composer.js";
import { openAddAi } from "./addAi.js";
import { openComparison } from "./compareView.js";
import { showBanner, showMessage } from "./banner.js";
import { infoDialog } from "./focus.js";
import { liveItems, trashedItems, isCompare, purgeDate, comparisonToMarkdown, allToMarkdown, TRASH_DAYS } from "../lib/items.js";

let navEl, appEl, scrimEl, searchInput, listEl, insightsEl;
let query = "";
let showInsights = true; // the Insights link toggles the section

const NARROW = 960;
export const isNarrow = () => window.innerWidth < NARROW;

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
  insightsEl = h("section", { class: "sb-insights", "aria-label": "Key insights" });

  for (const event of ["chats", "activeChat", "mode", "settings", "insights", "settingsSection"]) on(event, renderSidebar);
  window.addEventListener("resize", applyLayout);
  renderSidebar();
}

/** Show/hide the sidebar. `force` = true/false to set, undefined to flip. */
export function toggleSidebar(force) {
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
  appEl.classList.toggle("sb-collapsed", !open);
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

export function renderSidebar() {
  applyLayout();
  const open = isOpen();
  const agentsOpen = state.mode === "settings" && state.settingsSection === "personas";
  const linkFor = (mode, iconName, label, extra = {}) =>
    h(
      "button",
      {
        type: "button",
        class: "sb-link",
        "aria-current": state.mode === mode ? "page" : null,
        "aria-label": open ? null : label,
        title: open ? null : label,
        onclick: () => setMode(mode),
        ...extra,
      },
      icon(iconName),
      h("span", { class: "sb-label" }, label),
    );

  renderKeepingFocus(
    navEl,
    h(
      "div",
      { class: "sb-head" },
      h(
        "button",
        {
          type: "button",
          class: "icon-btn",
          "aria-label": open ? "Hide sidebar" : "Show sidebar",
          "aria-expanded": String(open),
          "aria-keyshortcuts": "Control+B",
          onclick: () => toggleSidebar(),
        },
        icon("menu"),
      ),
      h("span", { class: "sb-brand" }, "Roundtable"),
    ),
    h(
      "button",
      { type: "button", class: "btn sb-new", "aria-label": "New chat", "aria-keyshortcuts": "Control+N", onclick: newChat },
      icon("plus"),
      h("span", { class: "sb-label" }, "New chat"),
    ),
    open ? searchInput : h("button", { type: "button", class: "sb-link", "aria-label": "Search chats", title: "Search chats", onclick: () => focusSearch() }, icon("search")),
    listEl,
    trashLink(open),
    state.settings.experiments.insights && showInsights ? insightsEl : null,
    h(
      "button",
      {
        type: "button",
        class: "sb-link sb-add-ai",
        "aria-label": open ? null : "Add an AI",
        title: open ? null : "Add an AI",
        onclick: (e) => openAddAi(e.currentTarget),
      },
      h("span", { class: "add-ai-icon" }, icon("plus")),
      h("span", { class: "sb-label" }, "Add an AI"),
    ),
    h(
      "div",
      { class: "sb-foot" },
      // Agents: a plain link to Settings > Agents, where every agent is listed.
      linkFor("settings", "people", "Agents", {
        "aria-current": agentsOpen ? "page" : null,
        onclick: () => setMode("settings", { settingsSection: "personas" }),
      }),
      linkFor("history", "clock", "History"),
      linkFor("notes", "note", "Notes"),
      linkFor("usage", "chart", "Usage"),
      linkFor("scoreboard", "trophy", "Scoreboard"),
      state.settings.experiments.insights
        ? h(
            "button",
            {
              type: "button",
              class: "sb-link",
              "aria-expanded": String(showInsights),
              "aria-label": open ? null : "Insights",
              title: open ? null : "Insights",
              onclick: () => {
                if (!open) toggleSidebar(true);
                showInsights = !open || !showInsights;
                renderSidebar();
              },
            },
            icon("pin"),
            h("span", { class: "sb-label" }, "Insights"),
          )
        : null,
      linkFor("settings", "gear", "Settings", { "aria-keyshortcuts": "Control+,", "aria-current": state.mode === "settings" && !agentsOpen ? "page" : null }),
    ),
  );
  renderList();
  renderInsights();
}

/** Chats and saved comparisons that aren't in the Trash. */
function listItems() {
  return [...liveItems(state.chats), ...liveItems(state.compares)];
}

function renderList() {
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
  const active = compare ? chat.id === state.activeCompareId && state.mode === "compare" : chat.id === state.activeChatId && state.mode === (chat.team ? "team" : "chat");
  const menuBtn = h("button", { type: "button", class: "icon-btn chat-row-menu", "aria-label": `Options for ${chat.title}`, "aria-haspopup": "menu" }, icon("more"));
  const row = h(
    "div",
    { class: `chat-row${active ? " active" : ""}` },
    h(
      "button",
      { type: "button", class: "chat-row-title", "aria-current": active ? "page" : null, onclick: () => (compare ? openComparison(chat.id) : openChat(chat.id)) },
      compare ? h("span", { class: "chip compare-tag" }, "Compare") : null,
      chat.team ? h("span", { class: "chip compare-tag" }, "Team") : null,
      chat.title,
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
  const homeOf = (c) => (c?.team ? "team" : "chat"); // Team chats open in the Team tab
  if (state.streaming && id === state.activeChatId) return setMode(homeOf(state.chats.find((c) => c.id === id)));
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
  setMode(homeOf(chat));
  emit("activeChat");
}

export function newChat() {
  if (busy()) return;
  clearComposerAttachments(); // a new chat starts with an empty message box
  state.activeChatId = null;
  setMode(state.mode === "team" ? "team" : "chat"); // in the Team tab, a new Team chat
  emit("activeChat");
  focusComposer();
}

export function focusSearch() {
  toggleSidebar(true);
  renderSidebar();
  searchInput.focus();
  searchInput.select();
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
      item("Export as Markdown", () => exportItem(chat)),
      item("Move to trash", () => moveToTrash(chat)),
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
              isCompare(item) ? h("span", { class: "chip compare-tag" }, "Compare") : null,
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

function renderInsights() {
  if (!state.settings.experiments.insights) return;
  if (!state.insights.length) {
    render(insightsEl, h("h2", { class: "sb-group-label" }, "Key insights"), h("p", { class: "sb-empty" }, "Pin a useful answer by starting a message with ≡."));
    return;
  }
  render(
    insightsEl,
    h("h2", { class: "sb-group-label" }, "Key insights"),
    state.insights.map((pin) => {
      const source = state.chats.find((c) => c.id === pin.chatId);
      return h(
        "div",
        { class: "insight" },
        h("p", { title: pin.text }, pin.text),
        h(
          "div",
          { class: "insight-actions" },
          source ? h("button", { type: "button", class: "btn-text", onclick: () => openChat(source.id) }, `From: ${source.title}`) : h("span", { class: "faint" }, "Chat deleted"),
          h(
            "button",
            {
              type: "button",
              class: "btn-text",
              onclick: async () => {
                state.insights = state.insights.filter((p) => p.id !== pin.id);
                await saveInsights();
              },
            },
            "Unpin",
          ),
        ),
      );
    }),
  );
}
