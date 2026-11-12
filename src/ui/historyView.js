// historyView.js – History: every saved chat, with full-text search, reopen,
// and "Save as .md / .txt" (ported from AI Hub v0.2's History).
//
// To keep memory low, only the chat list stays in memory. A search loads each
// chat's messages from storage, checks them, and lets them go again.

import { h, icon, render, announce } from "./dom.js";
import { state, on } from "../state.js";
import { get } from "../lib/storage.js";
import { chatToMarkdown, chatToText, fileNameFor, matchExcerpt } from "../lib/chats.js";
import { modelLabel } from "../lib/providers/index.js";
import { saveTextFile } from "../actions.js";
import { openChat } from "./sidebar.js";

let viewEl, searchInput, resultsEl;
let query = "";
let searchRun = 0; // makes a slow, older search give way to a newer one

export function initHistory(container) {
  viewEl = container;
  searchInput = h("input", { class: "input", type: "search", placeholder: "Search every chat, questions and answers", "aria-label": "Search all chats" });
  let timer;
  searchInput.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      query = searchInput.value;
      renderResults();
    }, 200); // wait for a pause in typing
  });
  resultsEl = h("div", { class: "history-list", "aria-live": "polite" });
  on("chats", () => state.mode === "history" && renderResults());
}

export function renderHistory() {
  render(
    viewEl,
    h(
      "div",
      { class: "page" },
      h("h1", { class: "page-title" }, "History"),
      h("p", { class: "page-intro muted" }, "Every chat is saved on this PC. Search them all, reopen one, or save it as a file."),
      searchInput,
      resultsEl,
    ),
  );
  renderResults();
}

async function renderResults() {
  const run = ++searchRun;
  const chats = state.chats.filter((c) => !c.trashedAt).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (!chats.length) {
    render(resultsEl, h("div", { class: "empty" }, icon("clock"), h("h2", {}, "No chats yet."), h("p", {}, "Your conversations will be saved here.")));
    return;
  }

  let found = chats.map((chat) => ({ chat, excerpt: null }));
  if (query.trim()) {
    found = [];
    for (const chat of chats) {
      const messages = chat.messages ?? (await get(`chat:${chat.id}`, []));
      if (run !== searchRun) return; // a newer search started
      const inTitle = chat.title.toLowerCase().includes(query.trim().toLowerCase());
      const excerpt = matchExcerpt(messages, query);
      if (inTitle || excerpt) found.push({ chat, excerpt });
    }
  }

  if (!found.length) {
    render(resultsEl, h("p", { class: "page-intro muted" }, `No chats contain '${query.trim()}'.`));
    return;
  }
  render(resultsEl, h("p", { class: "faint history-count" }, `${found.length} ${found.length === 1 ? "chat" : "chats"}`), found.map(historyRow));
}

function historyRow({ chat, excerpt }) {
  const date = new Date(chat.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  const save = async (ext) => {
    const messages = chat.messages ?? (await get(`chat:${chat.id}`, []));
    const full = { ...chat, messages };
    const text = ext === "md" ? chatToMarkdown(full, modelLabel) : chatToText(full, modelLabel);
    await saveTextFile(fileNameFor(chat.title, ext), text);
    announce(`Saved ${chat.title}`);
  };
  return h(
    "article",
    { class: "history-row" },
    h(
      "div",
      { class: "history-main" },
      h("button", { type: "button", class: "history-title", onclick: () => openChat(chat.id) }, chat.title),
      h("p", { class: "faint" }, date, chat.modelId ? ` · ${modelLabel(chat.modelId)}` : ""),
      excerpt || chat.snippet ? h("p", { class: "muted history-excerpt" }, excerpt ?? chat.snippet.slice(0, 140)) : null,
    ),
    h(
      "div",
      { class: "row-actions" },
      h("button", { type: "button", class: "btn", onclick: () => openChat(chat.id) }, "Open"),
      h("button", { type: "button", class: "btn", "aria-label": `Save ${chat.title} as Markdown`, onclick: () => save("md") }, "Save .md"),
      h("button", { type: "button", class: "btn", "aria-label": `Save ${chat.title} as text`, onclick: () => save("txt") }, "Save .txt"),
    ),
  );
}
