// questions.js – the "Your questions" list on the Usage page: each question you
// asked, its type, which AIs answered and how you reviewed them.
// It's read from your saved chats (already on this PC); the usage log itself
// still never stores question text.

import { categorize } from "./categories.js";
import { messageText } from "./files.js";

/**
 * Pure: one row per question across all chats, newest first.
 * @param {{id, title, messages}[]} chats  chats with their messages loaded
 * @returns {{chatId, chatTitle, at, text, category, guessed: boolean, answers: {modelId, review?}[]}[]}
 */
export function questionRows(chats) {
  const rows = [];
  for (const chat of chats) {
    const msgs = chat.messages ?? [];
    msgs.forEach((m, i) => {
      if (m.role !== "user" || m.reworkOf) return;
      const answers = [];
      for (let j = i + 1; j < msgs.length; j++) {
        const a = msgs[j];
        if (a.role === "user" && !a.reworkOf) break;
        if (a.role === "assistant" && !a.error && a.content) answers.push({ modelId: a.servedBy ?? a.modelId, review: a.review });
      }
      rows.push({
        chatId: chat.id,
        chatTitle: chat.title,
        at: m.at ?? chat.createdAt,
        text: messageText(m, { short: true }), // "[file: name]" and "[picture: name]" for attachments
        // Older questions from before types existed get a fresh guess.
        category: m.category ?? categorize(m.content),
        guessed: !m.category,
        answers,
      });
    });
  }
  return rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
