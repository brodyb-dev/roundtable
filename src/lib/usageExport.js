// usageExport.js – build the "Save all usage as CSV" file for the Usage page.
// Pure (no page, no storage): the Usage page hands in the data and saves the text.
//
// One line per usage record (one answer). The usage log has no review in it,
// so the review is looked up from your saved chats: an answer in a chat keeps
// the question id ("qid") it was asked under and your review of it.
// Compare and blind-test answers aren't saved as chats, so their review is blank.

import { toCsv, isoDate } from "./csv.js";
import { REVIEWS } from "./reviews.js";

export const USAGE_CSV_HEADER = [
  "Date (UTC)",
  "Model",
  "Model ID",
  "Question type",
  "Used in",
  "Tokens in",
  "Tokens out",
  "Cost (USD)",
  "Cost is an estimate",
  "From answer cache",
  "Review",
];

// What each `kind` in the usage log means, in plain words.
export const USED_IN = { chat: "Chat", compare: "Compare", blind: "Blind test", judge: "Judge", manager: "Agent desk (Manager)", reviewer: "Agent desk (Reviewer)", agent: "Agent desk (agent step)" };

/** The key that links a usage record to a chat answer: same question, same AI. */
function answerKey(qid, modelId) {
  return `${qid}|${modelId}`;
}

/**
 * Pure: a lookup from "question id | model" to your review of that answer.
 * @param {{messages?: {role, qid?, modelId?, servedBy?, review?}[]}[]} chats  chats with messages loaded
 * @returns {Map<string, string>}  e.g. "q1|claude-opus-5-5" -> "accept"
 */
export function reviewLookup(chats) {
  const lookup = new Map();
  for (const chat of chats) {
    for (const m of chat.messages ?? []) {
      if (m.role !== "assistant" || !m.qid || !m.review) continue;
      lookup.set(answerKey(m.qid, m.servedBy ?? m.modelId), m.review);
    }
  }
  return lookup;
}

/** A cost as plain digits ("0.000001"), never "1e-6", which spreadsheets misread. */
function costText(usd) {
  const n = Number(usd) || 0;
  return n === 0 ? "0" : n.toFixed(6);
}

/**
 * Pure: every usage record as CSV text, oldest first.
 * @param {object[]} events  the usage log (see lib/costs.js)
 * @param {object[]} chats  chats with messages loaded (for the reviews)
 * @param {(modelId: string) => string} labelOf  a model's display name
 */
export function usageToCsv(events, chats = [], labelOf = (id) => id) {
  const reviews = reviewLookup(chats);
  const reviewLabel = (id) => REVIEWS.find((r) => r.id === id)?.label ?? "";
  const rows = events.map((e) => {
    const modelId = e.servedBy ?? e.modelId ?? "";
    return [
      isoDate(e.at),
      modelId ? labelOf(modelId) : "",
      modelId,
      e.category ?? "",
      USED_IN[e.kind] ?? e.kind ?? "",
      Number(e.inTok) || 0,
      Number(e.outTok) || 0,
      costText(e.costUsd),
      e.estimated ? "Yes" : "No",
      e.cached ? "Yes" : "No",
      reviewLabel(reviews.get(answerKey(e.qid, modelId))),
    ];
  });
  return toCsv(USAGE_CSV_HEADER, rows);
}

/**
 * Pure: the export's file name, e.g. "roundtable-usage-2026-11-10-143205.csv".
 * The date and time (local) are in the name so a second export never has the
 * same name as the first.
 */
export function usageCsvFileName(now = new Date()) {
  const two = (n) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
  const time = `${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  return `roundtable-usage-${day}-${time}.csv`;
}
