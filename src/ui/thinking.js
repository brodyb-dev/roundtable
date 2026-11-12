// thinking.js – the folded "Show thinking" button, shared by Chat, Compare and the Blind test.

import { h, icon } from "./dom.js";

/**
 * "Show thinking": the AI's reasoning, folded away until clicked.
 * With no text it shows a short note instead, so the user knows why nothing is there
 * (Compare and Blind use that note; Chat says "Thinking not shared" under the answer instead).
 *
 * NEW CONCEPT – <details>/<summary> is a built-in fold: clicking the summary
 * (or pressing Enter/Space on it) opens and closes it with no JavaScript, and
 * screen readers say "expanded" or "collapsed". The summary is styled to look
 * like a button, and CSS shows one of its two labels depending on
 * `details[open]` (see v095-chat.css).
 */
export function thinkingPanel(text) {
  const clean = (text ?? "").trim();
  if (!clean) return h("p", { class: "thinking-none" }, "This model doesn't show its thinking.");
  const words = clean.split(/\s+/).length;
  return h(
    "details",
    { class: "thinking" },
    h(
      "summary",
      {},
      icon("chevron"),
      h("span", { class: "thinking-show" }, `Show thinking (${words} ${words === 1 ? "word" : "words"})`),
      h("span", { class: "thinking-hide" }, "Hide thinking"),
    ),
    h("div", { class: "thinking-text" }, clean),
  );
}
