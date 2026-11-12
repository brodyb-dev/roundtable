// notesView.js – Notes: write down what each AI is good or bad at
// (ported from AI Hub v0.2's Notes). Saved on this PC under the "notes" key.

import { h, icon, render, announce } from "./dom.js";
import { get, set } from "../lib/storage.js";
import { addNote, updateNote, removeById, searchNotes } from "../lib/notes.js";
import { confirmDialog } from "./focus.js";

let viewEl;
let notes = null; // loaded the first time Notes opens
let editingId = null;
let query = "";

export function initNotes(container) {
  viewEl = container;
}

async function saveNotes(next) {
  notes = next;
  await set("notes", notes);
  renderNotes();
}

export async function renderNotes() {
  notes ??= await get("notes", []);

  const box = h("textarea", { class: "input notes-new", rows: 3, placeholder: "e.g. Claude is great at rewriting emails. The local model is fast for quick facts.", "aria-label": "New note" });
  const addBtn = h("button", { type: "submit", class: "btn btn-primary" }, icon("plus"), "Add note");
  const form = h("form", { class: "notes-form" }, box, h("div", { class: "row-actions" }, addBtn));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!box.value.trim()) return box.focus();
    await saveNotes(addNote(notes, box.value));
    announce("Note added");
    viewEl.querySelector(".notes-new")?.focus();
  });
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.ctrlKey) form.requestSubmit();
  });

  const search = h("input", { class: "input", type: "search", placeholder: "Search notes", "aria-label": "Search notes", value: query });
  search.addEventListener("input", () => {
    query = search.value;
    render(listEl, noteList());
  });
  const listEl = h("div", { class: "notes-list" }, noteList());

  render(
    viewEl,
    h(
      "div",
      { class: "page" },
      h("h1", { class: "page-title" }, "Notes"),
      h("p", { class: "page-intro muted" }, "Keep track of what each AI is good or bad at. Notes stay on this PC."),
      form,
      notes.length > 3 ? search : null,
      listEl,
    ),
  );
}

function noteList() {
  if (!notes.length) return h("p", { class: "page-intro muted" }, "No notes yet.");
  const shown = searchNotes(notes, query);
  if (!shown.length) return h("p", { class: "page-intro muted" }, `No notes match '${query.trim()}'.`);
  return shown.map((n) => (n.id === editingId ? noteEditor(n) : noteCard(n)));
}

function noteCard(note) {
  const when = new Date(note.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return h(
    "article",
    { class: "note" },
    h("p", { class: "note-text" }, note.text),
    h(
      "div",
      { class: "note-foot" },
      h("span", { class: "faint" }, when),
      h(
        "div",
        { class: "row-actions" },
        h("button", { type: "button", class: "btn-text", onclick: () => ((editingId = note.id), renderNotes()) }, "Edit"),
        h(
          "button",
          {
            type: "button",
            class: "btn-text",
            onclick: async () => {
              const ok = await confirmDialog({ title: "Delete this note?", message: "It will be removed from this PC. This can't be undone.", confirmLabel: "Delete", danger: true });
              if (!ok) return;
              await saveNotes(removeById(notes, note.id));
              announce("Note deleted");
            },
          },
          "Delete",
        ),
      ),
    ),
  );
}

function noteEditor(note) {
  const box = h("textarea", { class: "input", rows: 4, "aria-label": "Edit note", value: note.text });
  const finish = async (save) => {
    editingId = null;
    if (save) await saveNotes(updateNote(notes, note.id, box.value));
    else renderNotes();
  };
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      finish(false);
    }
    if (e.key === "Enter" && e.ctrlKey) finish(true);
  });
  setTimeout(() => box.focus(), 0);
  return h(
    "article",
    { class: "note" },
    box,
    h(
      "div",
      { class: "row-actions" },
      h("button", { type: "button", class: "btn btn-primary", onclick: () => finish(true) }, "Save"),
      h("button", { type: "button", class: "btn", onclick: () => finish(false) }, "Cancel"),
    ),
  );
}
