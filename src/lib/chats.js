// chats.js – pure helpers for chat history (no saving here; state.js saves).
//
// A chat looks like:
//   { id, title, createdAt, updatedAt, modelId, personaId,
//     messages: [{ id, role: "user"|"assistant", content, images?, files?, modelId?, stats?, flagged?, at }] }
// `content` is always text. A Team answer (kind: "orchestration", see
// ui/orchestrationView.js) keeps the Manager's final answer in `content` too,
// so only that is sent back to the AI with later questions; its steps aren't.
// On your messages only:
//   `images`: attached pictures, [{ name, mediaType, file }] (desktop app: the
//             picture is a file, see pictureStore.js) or [{ name, mediaType, data }]
//             (browser preview and older chats: base64 kept inside the message).
//   `files`:  attached text files, [{ name, text }].

import { pictureNote, fileNote, filesBlock, messageText } from "./files.js";

/** A short random id, e.g. "k3x9f2a1". Good enough for local data. */
export function newId() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** A title from the first question: first line, extra spaces removed, at most 40 characters. */
export function titleFromPrompt(prompt) {
  const firstLine = (prompt ?? "").trim().split(/\r?\n/)[0].replace(/\s+/g, " ");
  if (!firstLine) return "New chat";
  return firstLine.length > 40 ? `${firstLine.slice(0, 39).trimEnd()}…` : firstLine;
}

/** A new, empty chat. */
export function createChat({ modelId = null, personaId = null, now = new Date() } = {}) {
  const at = now.toISOString();
  return { id: newId(), title: "New chat", createdAt: at, updatedAt: at, modelId, personaId, messages: [] };
}

/**
 * The messages to send to a model: user and assistant turns only, in order.
 * Leaves out answers that failed, refusal notes, and anything after `upToIndex` (for Retry).
 */
export function toApiMessages(messages, upToIndex = messages.length - 1) {
  return messages
    .slice(0, upToIndex + 1)
    // Refusal notes are our own text, not the model's answer, so leave them out.
    // A question can be only pictures or files (no text), so it counts if it has any of them.
    .filter((m) => (m.role === "user" || m.role === "assistant") && !m.error && !m.refused && (m.content || m.images?.length || m.files?.length))
    .map((m) => {
      if (!m.images?.length && !m.files?.length) return { role: m.role, content: m.content }; // same shape as always
      return {
        role: m.role,
        content: m.content ?? "",
        ...(m.images?.length ? { images: m.images } : {}),
        ...(m.files?.length ? { files: m.files } : {}),
      };
    });
}

/** About 6,000 tokens of earlier conversation per question; older messages are left out. */
export const HISTORY_CHARS = 24000;

/**
 * Pure: the conversation to send, trimmed so long chats don't cost more and more.
 * - Keeps the newest messages whose text fits HISTORY_CHARS (always the newest question).
 * - Pictures are re-sent only with the last `keepPicturesIn` questions; older ones become a note.
 * - Starts with a question (some services require it).
 * Returns { messages, dropped } (dropped = how many older messages were left out).
 */
export function trimForSending(messages, { maxChars = HISTORY_CHARS, keepPicturesIn = 2 } = {}) {
  const size = (m) => (typeof m.content === "string" ? m.content.length : 0) + (m.files ?? []).reduce((n, f) => n + (f.text?.length ?? 0), 0);
  let used = 0;
  let start = messages.length - 1;
  for (let i = messages.length - 1; i >= 0; i--) {
    used += size(messages[i]);
    if (used > maxChars && i < messages.length - 1) break;
    start = i;
  }
  while (start < messages.length - 1 && messages[start].role !== "user") start++;
  let questionsSeen = 0;
  const kept = messages.slice(start).reverse().map((m) => {
    if (m.role !== "user") return m;
    questionsSeen++;
    if (!m.images?.length || questionsSeen <= keepPicturesIn) return m;
    const { images, ...rest } = m;
    return { ...rest, content: `${rest.content ?? ""}
(${images.length} earlier ${images.length === 1 ? "picture" : "pictures"} not sent again)`.trim() };
  }).reverse();
  return { messages: kept, dropped: start };
}

/** Text used for sidebar search: the question plus attached file and picture names (never whole files). */
export function searchableText(msg) {
  return [msg?.content ?? "", fileNote(msg?.files), pictureNote(msg?.images)].filter((s) => s.trim()).join(" ");
}

/** Is this date "today" in local time? */
function isSameDay(a, b) {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Sort chats newest first and split into "Today" and "Earlier" groups.
 * Empty groups are left out.
 * @returns {{label: string, chats: object[]}[]}
 */
export function groupChats(chats, now = new Date()) {
  const sorted = [...chats].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const today = sorted.filter((c) => isSameDay(new Date(c.updatedAt), now));
  const earlier = sorted.filter((c) => !isSameDay(new Date(c.updatedAt), now));
  return [
    { label: "Today", chats: today },
    { label: "Earlier", chats: earlier },
  ].filter((g) => g.chats.length > 0);
}

/**
 * Chats whose title or questions contain the search text (ignores upper/lower case).
 * Closed chats only keep a short `snippet` of their questions in memory, so
 * that's what is searched; an open chat's full messages are searched too.
 */
export function searchChats(chats, query) {
  const q = (query ?? "").trim().toLowerCase();
  if (!q) return chats;
  return chats.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      (c.snippet ?? "").toLowerCase().includes(q) ||
      (c.messages ?? []).some((m) => m.content.toLowerCase().includes(q)),
  );
}

/** How many messages a chat shows before "Show earlier messages". */
export const VISIBLE_MESSAGES = 50;

/** Pure: the index of the first message to draw (0 = draw them all). */
export function firstVisibleIndex(count, showAll, limit = VISIBLE_MESSAGES) {
  return showAll || count <= limit ? 0 : count - limit;
}

/**
 * A Team (Agent desk) answer as lines of text: the Manager's final answer
 * first, then what each agent wrote. Markdown headings, or plain "Title:" lines.
 */
export function teamAnswerLines(m, labelOf = (id) => id, { markdown = true } = {}) {
  const head = (level, text) => (markdown ? `${"#".repeat(level)} ${text}` : `${text}:`);
  const lines = [head(2, `Team (Manager on ${labelOf(m.managerModelId ?? m.modelId)})`), "", m.content?.trim() || "(No final answer: the run didn't finish.)", ""];
  const done = (m.steps ?? []).filter((s) => s.output?.trim());
  if (done.length) {
    lines.push(head(3, "What each agent did"), "");
    done.forEach((s, i) => {
      lines.push(head(4, `${i + 1}. ${s.agentName ?? s.agentId} (${labelOf(s.modelId)})`), "", markdown ? `_Task: ${s.task}_` : `Task: ${s.task}`, "", s.output.trim(), "");
    });
  }
  return lines;
}

/** A chat as a Markdown document. `labelOf(modelId)` turns ids into names. */
export function chatToMarkdown(chat, labelOf = (id) => id) {
  const lines = [`# ${chat.title}`, "", `_Exported from Roundtable on ${new Date().toLocaleDateString()}_`, ""];
  for (const m of chat.messages) {
    if (m.error) continue;
    if (m.kind === "orchestration") {
      lines.push(...teamAnswerLines(m, labelOf));
      continue;
    }
    lines.push(m.role === "user" ? "## You" : `## ${labelOf(m.modelId)}`, "", messageText(m).trim(), "");
  }
  return lines.join("\n");
}

/** A chat as plain text (for Notepad and email). */
export function chatToText(chat, labelOf = (id) => id) {
  const lines = [chat.title, "=".repeat(Math.min(chat.title.length, 60)), ""];
  for (const m of chat.messages) {
    if (m.error) continue;
    if (m.kind === "orchestration") {
      lines.push(...teamAnswerLines(m, labelOf, { markdown: false }));
      continue;
    }
    lines.push(`${m.role === "user" ? "You" : labelOf(m.modelId)}:`, messageText(m).trim(), "");
  }
  return lines.join("\r\n"); // Windows line endings so Notepad shows them right
}

/**
 * Full-text search inside one chat's messages. Returns a short excerpt around
 * the first match ("...words around the match..."), or null if nothing matches.
 */
export function matchExcerpt(messages, query, radius = 60) {
  const q = (query ?? "").trim().toLowerCase();
  if (!q) return null;
  for (const m of messages) {
    const text = (m.content ?? "").replace(/\s+/g, " ");
    const at = text.toLowerCase().indexOf(q);
    if (at === -1) continue;
    const start = Math.max(0, at - radius);
    const end = Math.min(text.length, at + q.length + radius);
    return `${start > 0 ? "…" : ""}${text.slice(start, end).trim()}${end < text.length ? "…" : ""}`;
  }
  return null;
}

/** A comparison as Markdown: the question (with any attached files), then each model's answer. */
export function compareToMarkdown(prompt, runs, labelOf = (id) => id, images = [], files = [], title = "Comparison") {
  const lines = [`# ${title}`, "", "## Question", "", prompt.trim(), ""];
  if (files.length) lines.push(filesBlock(files), "");
  if (images.length) lines.push(pictureNote(images), "");
  runs.forEach((run, i) => {
    lines.push(`## ${String.fromCharCode(65 + i)}: ${labelOf(run.servedBy ?? run.modelId)}`, "");
    lines.push(run.status === "done" ? run.text.trim() : `_No answer (${run.status})._`, "");
  });
  return lines.join("\n");
}

/** A safe file name from a title: letters, numbers, dashes. */
export function fileNameFor(title, ext = "md") {
  const base = (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);
  return `${base || "roundtable-export"}.${ext}`;
}

/**
 * Fisher–Yates shuffle (fair random order) for the blind test.
 * `random` is a parameter so tests can pass a predictable one.
 */
export function shuffle(items, random = Math.random) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]]; // swap two items
  }
  return out;
}
