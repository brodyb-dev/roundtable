// fileCards.js – text files you attach (.txt, .md, .csv, code and data files) shown as small cards:
//   - above the message box while waiting to be sent (with a × remove button)
//   - under your message once sent (click, or press Enter, to read the file)
// The file's text itself is added to what the AI receives in providers/index.js.

import { h, icon } from "./dom.js";
import { infoDialog } from "./focus.js";
import { sizeText } from "../lib/files.js";

/** How big a file's text is, in bytes (UTF-8, the way it was on disk). */
function textBytes(text) {
  return new TextEncoder().encode(text ?? "").length;
}

/** The inside of a card: a file icon, the name, and the size. */
function cardInside(file) {
  return [
    icon("note", "file-card-icon"),
    h("span", { class: "file-card-name" }, file.name),
    h("span", { class: "file-card-size faint" }, sizeText(textBytes(file.text))),
  ];
}

/**
 * A card for a file waiting in the message box, with a remove (×) button.
 * @param {{name: string, text: string}} file
 * @param {() => void} onRemove
 */
export function pendingFileCard(file, onRemove) {
  return h(
    "li",
    { class: "file-card pending" },
    cardInside(file),
    h(
      "button",
      { type: "button", class: "attach-remove file-card-remove", "aria-label": `Remove file ${file.name}`, title: "Remove", onclick: onRemove },
      icon("close"),
    ),
  );
}

/** Open a readable, scrollable view of a file's text. Esc or Close shuts it. */
export function openFileViewer(file) {
  infoDialog({
    title: file.name,
    content: [
      h("p", { class: "faint file-view-size" }, `${sizeText(textBytes(file.text))} · text file you attached`),
      // tabindex="0" lets keyboard users focus the box and scroll it with the arrow keys.
      h("pre", { class: "file-view", tabindex: "0", "aria-label": `Text of ${file.name}` }, file.text ?? ""),
    ],
  });
}

/**
 * A row of file cards under a sent message (or under a Compare question).
 * Each card is a button: click or Enter opens the file's text.
 * @param {{name: string, text: string}[]} files
 * @param {string} [extraClass]  e.g. "compare-files" to line them up on the left
 */
export function fileCardRow(files, extraClass = "") {
  if (!files?.length) return null;
  return h(
    "div",
    { class: `file-cards ${extraClass}`.trim() },
    files.map((file) =>
      h(
        "button",
        { type: "button", class: "file-card", "aria-label": `Open file ${file.name} (${sizeText(textBytes(file.text))})`, onclick: () => openFileViewer(file) },
        cardInside(file),
      ),
    ),
  );
}
