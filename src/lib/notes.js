// notes.js – pure helpers for Notes and Saved prompts (ported from AI Hub v0.2).
// No saving here; the UI saves the returned lists with storage.js.
//
// A note:   { id, text, createdAt, updatedAt }
// A prompt: { id, text }

import { newId } from "./chats.js";

export const MAX_PROMPTS = 50;

/** A new list with a note added at the top (blank text is ignored). */
export function addNote(notes, text, now = new Date()) {
  const clean = (text ?? "").trim();
  if (!clean) return notes;
  const at = now.toISOString();
  return [{ id: newId(), text: clean, createdAt: at, updatedAt: at }, ...notes];
}

/** A new list with one note's text changed (blank text deletes it). */
export function updateNote(notes, id, text, now = new Date()) {
  const clean = (text ?? "").trim();
  if (!clean) return removeById(notes, id);
  return notes.map((n) => (n.id === id ? { ...n, text: clean, updatedAt: now.toISOString() } : n));
}

/** A new list without the item that has this id. */
export function removeById(list, id) {
  return list.filter((item) => item.id !== id);
}

/**
 * A new list with a prompt saved at the top. Skips blanks and exact repeats,
 * and keeps at most MAX_PROMPTS (the oldest drop off the end).
 */
export function addPrompt(prompts, text) {
  const clean = (text ?? "").trim();
  if (!clean || prompts.some((p) => p.text === clean)) return prompts;
  return [{ id: newId(), text: clean }, ...prompts].slice(0, MAX_PROMPTS);
}

/** Notes whose text contains the search words (ignores upper/lower case). */
export function searchNotes(notes, query) {
  const q = (query ?? "").trim().toLowerCase();
  return q ? notes.filter((n) => n.text.toLowerCase().includes(q)) : notes;
}
