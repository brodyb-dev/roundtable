// items.js – pure helpers for everything in the sidebar list: chats AND saved
// comparisons, plus the Trash. No saving here (state.js saves).
//
// Chats live in the "chats" index; saved comparisons in their own "compares" index:
//   chat:       { id, title, createdAt, updatedAt, modelId, personaId, snippet }
//               (no `kind`: every chat saved before comparisons existed looks like this)
//   comparison: { id, kind: "compare", title, createdAt, updatedAt, modelIds, snippet }
// A chat's messages are saved under "chat:<id>", a comparison's data under
// "compare:<id>" (see compareData below).
// Moving something to the Trash only adds `trashedAt` (an ISO date). Restoring
// removes it. After TRASH_DAYS it's deleted for good when the app starts.

import { titleFromPrompt, chatToMarkdown, compareToMarkdown } from "./chats.js";
import { fileNote, pictureNote } from "./files.js";

/** Days an item stays in the Trash before it's deleted for good. */
export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export const isCompare = (item) => item?.kind === "compare";
export const isTrashed = (item) => Boolean(item?.trashedAt);

/** Items that show in the main list and search (not in the Trash). */
export function liveItems(items) {
  return items.filter((item) => !isTrashed(item));
}

/** Plain chats not in the Trash (History and Usage only understand chats). */
export function liveChats(items) {
  return items.filter((item) => !isTrashed(item) && !isCompare(item));
}

/** Items in the Trash, most recently trashed first. */
export function trashedItems(items) {
  return items.filter(isTrashed).sort((a, b) => b.trashedAt.localeCompare(a.trashedAt));
}

/** The date an item in the Trash will be deleted for good. */
export function purgeDate(item, days = TRASH_DAYS) {
  return new Date(new Date(item.trashedAt).getTime() + days * DAY_MS);
}

/** Ids of items trashed more than `days` ago (deleted for good at startup). */
export function expiredTrashIds(items, now = new Date(), days = TRASH_DAYS) {
  return items.filter((item) => isTrashed(item) && purgeDate(item, days) <= now).map((item) => item.id);
}

// ---------- Saved comparisons ----------

/** Did at least one column answer? Comparisons where every AI failed aren't saved. */
export function hasAnswer(runs) {
  return (runs ?? []).some((run) => run?.status === "done");
}

/**
 * One column's result, keeping only what's needed to show it again.
 * (The live result also has a full `error` object; only its plain-English message is kept.)
 */
export function savedRun(run) {
  return {
    modelId: run.modelId,
    servedBy: run.servedBy ?? run.modelId,
    status: run.status === "done" || run.status === "stopped" || run.status === "error" ? run.status : "error",
    text: run.text ?? "",
    stats: run.stats ?? null,
    ...(run.thinking ? { thinking: run.thinking } : {}),
    ...(run.picks?.length ? { picks: [...run.picks] } : {}), // "Pick the best" categories this answer won
    ...(run.status === "error" && run.error?.message ? { errorMessage: run.error.message } : {}),
  };
}

/** What's saved under "compare:<id>". */
export function compareData({ prompt, images = [], files = [], slots = [], runs = [], qid = null }) {
  return { prompt: prompt ?? "", images, files, slots: [...slots], runs: runs.map(savedRun), qid };
}

/** Short text for sidebar search: the question plus file and picture names (never whole files). */
export function compareSnippet({ prompt, images = [], files = [] }) {
  return [prompt ?? "", fileNote(files), pictureNote(images)].filter((s) => s.trim()).join(" ").slice(0, 1000);
}

/** A title for a comparison: the question, or the first file or picture name. */
export function compareTitle({ prompt, images = [], files = [] }) {
  if ((prompt ?? "").trim()) return titleFromPrompt(prompt);
  if (files[0]) return titleFromPrompt(`File: ${files[0].name}`);
  if (images[0]) return titleFromPrompt(`Picture: ${images[0].name}`);
  return "Comparison";
}

/** A new index entry for a comparison. */
export function newCompareEntry({ id, prompt, images = [], files = [], slots = [], now = new Date() }) {
  const at = now.toISOString();
  return {
    id,
    kind: "compare",
    title: compareTitle({ prompt, images, files }),
    createdAt: at,
    updatedAt: at,
    modelIds: [...slots],
    snippet: compareSnippet({ prompt, images, files }),
  };
}

// ---------- Export ----------

/** A comparison's saved data as Markdown, headed by its title. */
export function comparisonToMarkdown(entry, data, labelOf = (id) => id) {
  return compareToMarkdown(data.prompt ?? "", data.runs ?? [], labelOf, data.images ?? [], data.files ?? [], `Comparison: ${entry.title}`);
}

/**
 * Every chat and comparison in one Markdown document, newest first.
 * @param {{entry: object, messages?: object[], data?: object}[]} loaded
 *        each index entry plus its loaded messages (chat) or data (comparison)
 */
export function allToMarkdown(loaded, labelOf = (id) => id, now = new Date()) {
  const sorted = [...loaded].sort((a, b) => b.entry.updatedAt.localeCompare(a.entry.updatedAt));
  const chats = sorted.filter((x) => !isCompare(x.entry)).length;
  const compares = sorted.length - chats;
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts = [
    ["# Roundtable export", "", `_${plural(chats, "chat")} and ${plural(compares, "comparison")}, exported on ${now.toLocaleDateString()}_`, ""].join("\n"),
  ];
  for (const { entry, messages, data } of sorted) {
    const body = isCompare(entry) ? comparisonToMarkdown(entry, data ?? {}, labelOf) : chatToMarkdown({ ...entry, messages: messages ?? [] }, labelOf);
    // Every item starts with its own "# Title" heading; a rule makes the breaks easy to see.
    parts.push(body.trim());
  }
  return parts.join("\n\n---\n\n") + "\n";
}
