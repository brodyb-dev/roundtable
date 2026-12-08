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
  const filtered = messages
    .slice(0, upToIndex + 1)
    // Refusal notes are our own text, not the model's answer, so leave them out.
    // A question can be only pictures or files (no text), so it counts if it has any of them.
    .filter((m) => (m.role === "user" || m.role === "assistant") && !m.error && !m.refused && (m.content || m.images?.length || m.files?.length));
  // A compacted summary sits at index 0 with role "assistant". Fold it into the first user message so
  // trimForSending and user-first providers (Claude, etc.) always keep it without adjacent user turns.
  let compactedPrefix = "";
  let body = filtered;
  if (filtered[0]?.kind === "compacted") {
    compactedPrefix = `[Earlier conversation summary]\n${String(filtered[0].content ?? "").trim()}`;
    body = filtered.slice(1);
    if (!body.some((m) => m.role === "user")) return [{ role: "user", content: compactedPrefix }];
  }
  let merged = false;
  return body.map((m) => {
    let content = m.content;
    if (compactedPrefix && !merged && m.role === "user") {
      merged = true;
      content = `${compactedPrefix}\n\n---\n\n${content ?? ""}`.trim();
    }
    if (!m.images?.length && !m.files?.length) return { role: m.role, content }; // same shape as always
    return {
      role: m.role,
      content: content ?? "",
      ...(m.images?.length ? { images: m.images } : {}),
      ...(m.files?.length ? { files: m.files } : {}),
    };
  });
}

/** About 6,000 tokens of earlier conversation per question; older messages are left out. */
export const HISTORY_CHARS = 24000;

/** When a chat outgrows HISTORY_CHARS, older messages are dropped until it's down to this share of it. */
export const EVICT_TO = 0.65;

/**
 * Pure: the conversation to send, trimmed so long chats don't cost more and more.
 * - Keeps the newest messages that fit HISTORY_CHARS (always the newest question).
 * - Drops older messages in one chunk (down to EVICT_TO of the limit), not one per question.
 *   AI services give a discount for a prompt that starts exactly like the previous one
 *   ("prompt cache"); dropping one message every turn would change the start every time,
 *   while a chunk keeps the start the same for the next several questions.
 * - Pictures are re-sent only with the last `keepPicturesIn` questions, and attached text
 *   files only with the last `keepFilesIn`; older ones become a short note.
 * - Starts with a question (some services require it).
 * Returns { messages, dropped } (dropped = how many older messages were left out).
 */
export function trimForSending(messages, { maxChars = HISTORY_CHARS, keepPicturesIn = 2, keepFilesIn = 2 } = {}) {
  const size = (m) => (typeof m.content === "string" ? m.content.length : 0) + (m.files ?? []).reduce((n, f) => n + (f.text?.length ?? 0), 0);
  // Replay the chat from the start: each time the kept part grows past the limit, drop the oldest
  // messages until it's under EVICT_TO of it. The same chat always gives the same start, and the
  // start only moves now and then, so the questions in between share the same beginning.
  let start = 0;
  let used = 0;
  for (let i = 0; i < messages.length; i++) {
    used += size(messages[i]);
    if (used <= maxChars) continue;
    const target = Math.floor(maxChars * EVICT_TO);
    while (start < i && used > target) used -= size(messages[start++]); // start++ uses start, then adds 1
  }
  // If a compacted summary is still at index 0 (direct trimForSending callers), fold it into the first kept user turn.
  const pinnedSummary = start === 0 && messages[0]?.kind === "compacted" ? String(messages[0].content ?? "").trim() : "";
  while (start < messages.length - 1 && messages[start].role !== "user") start++;
  let questionsSeen = 0;
  const kept = messages.slice(start).reverse().map((m) => {
    if (m.role !== "user") return m;
    questionsSeen++;
    const dropPictures = m.images?.length && questionsSeen > keepPicturesIn;
    const dropFiles = m.files?.length && questionsSeen > keepFilesIn;
    if (!dropPictures && !dropFiles) return m;
    const { images, files, ...rest } = m;
    const notes = [];
    if (dropPictures) notes.push(`(${images.length} earlier ${images.length === 1 ? "picture" : "pictures"} not sent again)`);
    if (dropFiles) notes.push(`(attached ${files.map((f) => f.name || "file").join(", ")} already discussed earlier, not sent again; ask the person to attach it again if you need its exact text)`);
    return {
      ...rest,
      ...(images?.length && !dropPictures ? { images } : {}),
      ...(files?.length && !dropFiles ? { files } : {}),
      content: [rest.content ?? "", ...notes].join("\n").trim(),
    };
  }).reverse();
  if (pinnedSummary && kept[0]?.role === "user") {
    kept[0] = { ...kept[0], content: `[Earlier conversation summary]\n${pinnedSummary}\n\n---\n\n${kept[0].content ?? ""}`.trim() };
  }
  return { messages: kept, dropped: pinnedSummary && start > 0 ? start - 1 : start };
}

// Brain notes picked the same way for every question in a chat (brain/context.js pickNotes `why`):
// map.md and corrections.md, the agent rules, the linked project's brief, and the notes about you.
const STEADY_NOTE = /^(Always read|Your rules|Project brief|About you)/;

/**
 * Pure: split a chat's Brain notes into the steady ones (the same every question) and the ones
 * picked for this question. The steady notes go in the system prompt, which then stays exactly
 * the same all chat long, so AI services can re-read it from their prompt cache at a discount.
 * @param {{path, text, why}[]} notes
 * @returns {{ steady: object[], forQuestion: object[] }}
 */
export function splitChatNotes(notes) {
  const steady = (notes ?? []).filter((n) => STEADY_NOTE.test(n.why ?? ""));
  return { steady, forQuestion: (notes ?? []).filter((n) => !steady.includes(n)) };
}

/**
 * Pure: the messages with this question's Brain notes put in front of the newest question
 * (only in what is sent: the saved chat isn't changed). Earlier questions stay exactly as
 * they were sent, so the start of the conversation can come from the prompt cache.
 */
export function withQuestionNotes(messages, notes) {
  const last = messages.at(-1);
  if (!notes?.length || !last || last.role !== "user" || typeof last.content !== "string") return messages;
  const block = notes.map((n) => `### ${n.path}\n${n.text.trim()}`).join("\n\n");
  const content = `(Notes from the person's Brain that match this question. Use them where they help; the person's message wins if they disagree. Never repeat them back unless asked.)\n\n${block}\n\n---\n\n${last.content}`;
  return [...messages.slice(0, -1), { ...last, content }];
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
      // `?? ""`: a message with only pictures or files (or an untitled chat) has no text to search.
      (c.title ?? "").toLowerCase().includes(q) ||
      (c.snippet ?? "").toLowerCase().includes(q) ||
      (c.messages ?? []).some((m) => (m.content ?? "").toLowerCase().includes(q)),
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
