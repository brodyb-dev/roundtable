// shortcuts.js – keyboard shortcuts (see the table in docs/ux-spec.md, section 5).

import { h } from "./dom.js";
import { state, setMode } from "../state.js";
import { infoDialog, isPopoverOpen, closePopover } from "./focus.js";
import { toggleSidebar, newChat, isOverlayOpen } from "./sidebar.js";
import { openComposerModelPicker, isComposerFocused, snapIntoComposer } from "./composer.js";
import { openDisagree } from "./compareView.js";
import { isDisagreeOpen, closeDisagreePanel } from "./disagreePanel.js";
import { openQuickCapture } from "./todayView.js";
import { showMessage } from "./banner.js";

export const SHORTCUTS = [
  ["Ctrl+N", "New chat"],
  ["Ctrl+Shift+N", "Quick capture (a thought or to-do, saved to your inbox)"],
  ["Ctrl+Shift+S", "Snap screen: attach a picture of your screen to the message"],
  ["Ctrl+B", "Show or hide the chat list"],
  ["Enter / Shift+Enter", "Send / new line (Ctrl+Enter also sends)"],
  ["Ctrl+1", "Back to chat"],
  ["Ctrl+K", "Go to anything: a chat, project, Brain note or setting"],
  ["Ctrl+M", "Open model picker"],
  ["Ctrl+,", "Settings"],
  ["Ctrl+D", "Where do they disagree? (in second opinions)"],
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
        document.querySelector(".sb-rail .rail-btn[aria-keyshortcuts='Control+B']")?.focus();
      }
      return;
    }

    if (ctrl && e.shiftKey && e.key.toLowerCase() === "s" && state.mode === "chat") {
      e.preventDefault();
      snapIntoComposer();
      return;
    }
    if (ctrl && e.shiftKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      openQuickCapture();
      return;
    }
    if (ctrl) {
      // `e.key` is the character; Ctrl+, gives ",".
      const actions = {
        n: newChat,
        b: () => toggleSidebar(),
        1: () => setMode("chat"),
        k: () => import("./goTo.js").then((m) => m.openGoTo()).catch(() => showMessage("Go to couldn't open. Try again, or restart Roundtable.")), // loaded on first use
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

  });
}
