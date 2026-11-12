// shortcuts.js – keyboard shortcuts (see the table in docs/ux-spec.md, section 5).

import { h } from "./dom.js";
import { state, setMode } from "../state.js";
import { infoDialog, isPopoverOpen, closePopover } from "./focus.js";
import { toggleSidebar, newChat, focusSearch, isOverlayOpen } from "./sidebar.js";
import { openComposerModelPicker, isComposerFocused } from "./composer.js";
import { openDisagree } from "./compareView.js";
import { castVote } from "./blindView.js";
import { isDisagreeOpen, closeDisagreePanel } from "./disagreePanel.js";

export const SHORTCUTS = [
  ["Ctrl+N", "New chat"],
  ["Ctrl+B", "Show or hide sidebar"],
  ["Enter / Shift+Enter", "Send / new line (Ctrl+Enter also sends)"],
  ["Ctrl+1 / 2 / 3 / 4", "Chat / Compare / Blind test / Team"],
  ["Ctrl+K", "Search chats"],
  ["Ctrl+M", "Open model picker"],
  ["Ctrl+,", "Settings"],
  ["Ctrl+D", "Where do they disagree? (in Compare)"],
  ["A / T / B", "Vote in a blind test (when the message box isn't focused)"],
  ["Esc", "Stop the answer being written; otherwise close the open popover or panel"],
  ["Ctrl+/", "Show this list"],
];

/** Is the user typing in some text field? (Then single-letter keys must type, not act.) */
function typingSomewhere() {
  const el = document.activeElement;
  return el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

export function showShortcutList() {
  infoDialog({
    title: "Keyboard shortcuts",
    content: h(
      "table",
      { class: "shortcut-table" },
      h(
        "tbody",
        {},
        SHORTCUTS.map(([keys, action]) => h("tr", {}, h("td", {}, h("kbd", {}, keys)), h("td", {}, action))),
      ),
    ),
  });
}

export function initShortcuts() {
  document.addEventListener("keydown", (e) => {
    // A modal <dialog> (wizard, confirm) handles its own keys.
    if (document.querySelector("dialog[open]")) return;
    const ctrl = e.ctrlKey || e.metaKey;

    if (e.key === "Escape") {
      if (state.streaming) {
        e.preventDefault();
        state.stopAll?.();
      } else if (isPopoverOpen()) {
        closePopover();
      } else if (isDisagreeOpen()) {
        closeDisagreePanel();
      } else if (isOverlayOpen()) {
        toggleSidebar(false);
        document.querySelector(".sb-head button")?.focus();
      }
      return;
    }

    if (ctrl) {
      // `e.key` is the character; Ctrl+, gives ",".
      const actions = {
        n: newChat,
        b: () => toggleSidebar(),
        1: () => setMode("chat"),
        2: () => setMode("compare"),
        3: () => setMode("blind"),
        4: () => setMode("team"),
        k: focusSearch,
        m: () => openComposerModelPicker(),
        ",": () => setMode("settings"),
        d: () => openDisagree(),
        "/": showShortcutList,
      };
      const action = actions[e.key.toLowerCase()];
      if (action) {
        e.preventDefault(); // stop the browser's own Ctrl+N, Ctrl+D (bookmark), etc.
        action();
      }
      return;
    }

    // A / T / B voting: only in Blind test, and never while typing.
    if (state.mode === "blind" && !typingSomewhere() && !isComposerFocused() && !e.altKey) {
      const letter = { a: "A", t: "T", b: "B" }[e.key.toLowerCase()];
      if (letter) {
        e.preventDefault();
        castVote(letter);
      }
    }
  });
}
