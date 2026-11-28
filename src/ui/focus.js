// focus.js – popovers, focus traps and confirm dialogs.
//
// Keyboard users need focus to stay inside an open popover or panel (Tab
// cycles through its buttons) and to go back to the button that opened it
// when it closes. That's called a "focus trap".

import { h, icon } from "./dom.js";
import { on } from "../state.js";

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keep Tab / Shift+Tab inside `container`. Returns a function that removes the trap. */
export function trapFocus(container) {
  const onKey = (e) => {
    if (e.key !== "Tab") return;
    const items = [...container.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0];
    const last = items.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };
  container.addEventListener("keydown", onKey);
  return () => container.removeEventListener("keydown", onKey);
}

let openPopoverClose = null; // only one popover at a time

/** Is any popover open right now? (Esc handling uses this.) */
export function isPopoverOpen() {
  return Boolean(openPopoverClose);
}

/** Close the open popover, if any. */
export function closePopover() {
  openPopoverClose?.();
}

/**
 * Show a small floating box next to `anchor`.
 * @param {object} p
 * @param {HTMLElement} p.anchor   the button that opened it (focus returns here)
 * @param {HTMLElement} p.content  what goes inside
 * @param {string} [p.label]       accessible name
 * @param {string} [p.className]
 * @param {boolean} [p.focusFirst=true]  move focus into the popover
 * @param {boolean} [p.trap=true]  keep Tab inside
 * @param {(returnFocus: boolean) => void} [p.onClose]  returnFocus is false when closed by a click elsewhere
 * @returns {() => void} close function
 */
export function openPopover({ anchor, content, label, className = "", focusFirst = true, trap = true, onClose }) {
  closePopover();
  const box = h("div", { class: `popover ${className}`, role: "dialog", "aria-label": label }, content);
  document.body.append(box);
  position(box, anchor);
  anchor?.setAttribute("aria-expanded", "true");

  const untrap = trap ? trapFocus(box) : () => {};
  const onKey = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  };
  // Clicking anywhere outside closes it. `setTimeout` skips the click that opened it.
  const onOutside = (e) => {
    if (!box.contains(e.target) && !anchor?.contains(e.target)) close(false);
  };
  box.addEventListener("keydown", onKey);
  setTimeout(() => document.addEventListener("mousedown", onOutside), 0);
  window.addEventListener("resize", close);

  function close(returnFocus = true) {
    if (!box.isConnected) return;
    untrap();
    document.removeEventListener("mousedown", onOutside);
    window.removeEventListener("resize", close);
    box.remove();
    anchor?.setAttribute("aria-expanded", "false");
    openPopoverClose = null;
    if (returnFocus && anchor?.isConnected) anchor.focus();
    onClose?.(returnFocus); // returnFocus: false when closed by a click elsewhere
  }
  openPopoverClose = close;
  if (focusFirst) box.querySelector(FOCUSABLE)?.focus();
  return close;
}

/** Put the box below the anchor, or above it if there's more room there. */
function position(box, anchor) {
  if (!anchor) return;
  const r = anchor.getBoundingClientRect();
  const boxRect = box.getBoundingClientRect();
  const below = window.innerHeight - r.bottom;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - boxRect.width - 8));
  box.style.left = `${left}px`;
  if (below >= boxRect.height + 8 || below > r.top) {
    box.style.top = `${r.bottom + 6}px`;
    box.style.maxHeight = `${below - 16}px`;
  } else {
    box.style.bottom = `${window.innerHeight - r.top + 6}px`;
    box.style.maxHeight = `${r.top - 16}px`;
  }
}

/**
 * Show a modal box with a title, text and buttons. Uses the built-in
 * <dialog> element: `showModal()` blocks the rest of the page and Esc closes it.
 * @returns {Promise<boolean>} true if the user confirmed
 */
export function confirmDialog({ title, message, confirmLabel = "OK", cancelLabel = "Cancel", danger = false }) {
  return new Promise((resolve) => {
    const returnTo = document.activeElement;
    const dialog = h(
      "dialog",
      { "aria-labelledby": "confirm-title" },
      h(
        "div",
        { class: "dialog-body" },
        h("h2", { id: "confirm-title" }, title),
        message ? h("p", {}, message) : null,
        h(
          "div",
          { class: "dialog-actions" },
          h("button", { type: "button", class: "btn", onclick: () => done(false) }, cancelLabel),
          h("button", { type: "button", class: danger ? "btn btn-danger" : "btn btn-primary", onclick: () => done(true) }, confirmLabel),
        ),
      ),
    );
    // "cancel" fires when the user presses Esc.
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      done(false);
    });
    function done(answer) {
      dialog.close();
      dialog.remove();
      returnTo?.focus?.();
      resolve(answer);
    }
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * Arrow keys for a menu inside a popover: Up/Down move between its items
 * (wrapping round at the ends), Home/End jump to the first/last.
 * Tab and Esc are already handled by openPopover.
 * @param {HTMLElement} menu  the element holding the `.menu-item` buttons
 * @returns {HTMLElement} the same menu, so it can be used inline
 */
export function menuKeys(menu) {
  menu.addEventListener("keydown", (e) => {
    const items = [...menu.querySelectorAll(".menu-item")];
    const at = items.indexOf(document.activeElement);
    let next = null;
    if (e.key === "ArrowDown") next = items[(at + 1) % items.length];
    else if (e.key === "ArrowUp") next = items[(at - 1 + items.length) % items.length];
    else if (e.key === "Home") next = items[0];
    else if (e.key === "End") next = items.at(-1);
    if (!next) return;
    e.preventDefault(); // don't also scroll the page
    next.focus();
  });
  return menu;
}

/**
 * A modal that shows any content. Returns a close function.
 * By default it has one "Close" button. Pass `actions` (buttons or other
 * elements) to show those in the bottom row instead, e.g. Cancel + a primary button.
 * Esc closes it, and focus goes back to whatever opened it.
 * @param {{title: string, content: any, actions?: any}} p
 */
/** Pinned buttons: the main (primary) button always goes last, on the right; Cancel and the rest on the left. */
function orderActions(actions) {
  const list = [actions].flat().filter(Boolean);
  const isMain = (b) => b?.classList?.contains("btn-primary");
  return [...list.filter((b) => !isMain(b)), ...list.filter(isMain)];
}

export function infoDialog({ title, content, actions }) {
  const returnTo = document.activeElement;
  // v1.0: every pop-out is the same side panel: a title row with a close button,
  // a body that scrolls, and the buttons pinned at the bottom (main button on the right).
  // Small yes/no questions (confirmDialog) stay as a small box in the middle.
  const titleId = `info-title-${Math.random().toString(36).slice(2, 8)}`; // unique, so stacked panels keep their own names
  const dialog = h(
    "dialog",
    { class: "sheet", "aria-labelledby": titleId },
    h(
      "div",
      { class: "dialog-body" },
      h(
        "div",
        { class: "sheet-head" },
        h("h2", { id: titleId }, title),
        h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => close() }, icon("close")),
      ),
      h("div", { class: "sheet-scroll" }, content),
      h("div", { class: "dialog-actions" }, actions ? orderActions(actions) : h("button", { type: "button", class: "btn", onclick: () => close() }, "Close")),
    ),
  );
  dialog.addEventListener("close", () => {
    dialog.remove();
    returnTo?.focus?.();
  });
  const close = () => dialog.open && dialog.close();
  document.body.append(dialog);
  dialog.showModal();
  return close;
}

// A menu never outlives its page: switching page or chat closes it.
on("mode", () => closePopover());
on("activeChat", () => closePopover());
