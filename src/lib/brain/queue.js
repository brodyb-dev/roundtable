// queue.js – changes the AIs suggest for the brain, waiting for the person's OK.
// Pure helpers: they return new lists and never touch files. Only approving
// (store.js) writes a note, so an AI can never change the brain by itself.
//
// A proposal:
//   { id, file, action: "append" | "replace", text, why, seat, seatId, modelId, from: { chatId, msgId }, at }
//   seat = who suggested it, in words ("Researcher (DeepSeek V4.1 Flash)" or "You").
//   action can also be "archive" or "delete" (Tidy up). A delete can name a whole
//   folder, written with a / at the end ("projects/old-trip/").

import { newId } from "../chats.js";
import { cleanNotePath, cleanFolderPath, isProtectedPath } from "./paths.js";
import { findSecrets, secretMessage } from "./secrets.js";

export const MAX_QUEUE = 100;
export const MAX_PROPOSAL_CHARS = 8000;

/**
 * Add a proposal to the queue, after checking it.
 * @returns {{ ok: true, queue, proposal } | { ok: false, error }}
 */
export function propose(queue, input, { knownKeys = [], now = new Date() } = {}) {
  // A delete may name a whole folder: "projects/old-trip/" (kept with the / so it reads as a folder).
  const isFolder = input.action === "delete" && !/\.md$/i.test(String(input.file ?? "").trim());
  const folderName = isFolder ? cleanFolderPath(input.file) : null;
  const file = isFolder ? (folderName ? `${folderName}/` : null) : cleanNotePath(input.file);
  if (file && (input.action === "delete" || input.action === "archive") && isProtectedPath(file)) return { ok: false, error: `${file} is one of the notes Roundtable needs, so it stays.` };
  if (!file) return { ok: false, error: `"${input.file}" isn't a note name the Brain can use. Use something like learnings.md or projects/bakery.md.` };
  if (file.toLowerCase() === "changelog.md") return { ok: false, error: "changelog.md is written by Roundtable itself, so changes can't be suggested for it." };
  const text = String(input.text ?? "").trim();
  if (!text) return { ok: false, error: "There's nothing to save." };
  if (text.length > MAX_PROPOSAL_CHARS) return { ok: false, error: `That's too long for one note change (over ${MAX_PROPOSAL_CHARS.toLocaleString()} characters). Save a shorter summary.` };
  const secrets = findSecrets(`${text}\n${input.why ?? ""}`, knownKeys);
  if (secrets.length) return { ok: false, error: secretMessage(secrets) };
  // The same change already waiting (a repeated or cached answer): keep the one there.
  const twin = queue.find((p) => p.file === file && p.text === text);
  if (twin) return { ok: true, queue, proposal: twin, duplicate: true };
  if (queue.length >= MAX_QUEUE) return { ok: false, error: `${MAX_QUEUE} changes are already waiting for your OK. Approve or reject some on the Brain page first.` };
  const proposal = {
    id: newId(),
    file,
    action: ["replace", "archive", "delete"].includes(input.action) ? input.action : "append",
    text,
    why: String(input.why ?? "").trim() || undefined,
    seat: input.seat || "An AI",
    seatId: input.seatId || undefined,
    modelId: input.modelId || undefined,
    from: input.from || undefined,
    at: now.toISOString(),
  };
  return { ok: true, queue: [...queue, proposal], proposal };
}

/** A new queue with one proposal's text (or file) changed by the person ("Edit"). */
export function editProposal(queue, id, patch) {
  return queue.map((p) => (p.id === id ? { ...p, ...patch, file: cleanNotePath(patch.file ?? p.file) ?? p.file, text: String(patch.text ?? p.text) } : p));
}

/** A new queue without this proposal (Reject, or after Approve). */
export function dropProposal(queue, id) {
  return queue.filter((p) => p.id !== id);
}

/** What the note looks like after the change. `current` is null when the file doesn't exist yet. */
export function applyProposal(current, proposal) {
  if (proposal.action === "replace" || current == null || !current.trim()) return ensureNewline(proposal.text);
  return `${current.replace(/\s+$/, "")}\n\n${ensureNewline(proposal.text)}`;
}

function ensureNewline(text) {
  return text.endsWith("\n") ? text : `${text}\n`;
}

/**
 * A small line diff for the queue card: [{ type: "same" | "add" | "del", text }].
 * Long unchanged runs are folded into one "same" line ("... 12 lines unchanged").
 */
export function diffLines(before, after, { context = 2 } = {}) {
  const a = (before ?? "").split("\n");
  const b = (after ?? "").split("\n");
  // Longest common subsequence table. Notes are short; cap the work for big ones.
  if (a.length * b.length > 250_000) return [...a.map((t) => ({ type: "del", text: t })), ...b.map((t) => ({ type: "add", text: t }))];
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const rows = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) rows.push({ type: "same", text: a[i++] }), j++;
    else if (dp[i + 1][j] >= dp[i][j + 1]) rows.push({ type: "del", text: a[i++] });
    else rows.push({ type: "add", text: b[j++] });
  }
  while (i < n) rows.push({ type: "del", text: a[i++] });
  while (j < m) rows.push({ type: "add", text: b[j++] });
  return foldSame(rows, context);
}

function foldSame(rows, context) {
  const out = [];
  let k = 0;
  while (k < rows.length) {
    if (rows[k].type !== "same") {
      out.push(rows[k++]);
      continue;
    }
    let end = k;
    while (end < rows.length && rows[end].type === "same") end++;
    const run = rows.slice(k, end);
    const keepHead = k === 0 ? 0 : context;
    const keepTail = end === rows.length ? 0 : context;
    if (run.length > keepHead + keepTail + 1) {
      out.push(...run.slice(0, keepHead));
      out.push({ type: "fold", text: `${run.length - keepHead - keepTail} lines unchanged` });
      out.push(...run.slice(run.length - keepTail));
    } else out.push(...run);
    k = end;
  }
  return out;
}
