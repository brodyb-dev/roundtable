// splitter.js – a draggable divider between two columns, so you can make a
// side panel wider or narrower. The width is kept in Settings (per divider)
// and put back the next time the page opens.
//
// How it works: the page's grid uses a CSS variable for the column width
// (e.g. --ws-right). Dragging the divider changes that variable. Keyboard:
// focus the divider and press Left/Right (Shift for bigger steps), Home to reset.

import { h } from "./dom.js";
import { state, saveSettings } from "../state.js";

/** Put saved widths back on a container: { "--ws-left": 260, ... } from Settings. */
export function applyWidths(container, vars) {
  const saved = state.settings.panelWidths ?? {};
  for (const v of vars) if (saved[v]) container.style.setProperty(v, `${saved[v]}px`);
}

/**
 * A divider for one column edge. It's placed in the grid CONTAINER (not inside the
 * column, which scrolls), at the column's edge: for the first column ("left" panel,
 * edge "right") it sits `width` from the left; for the last column (edge "left") it
 * sits `width` from the right. `maxShare` keeps a panel from taking more than that
 * part of the window (the CSS uses the same min()).
 * @param {{ container: HTMLElement, cssVar: string, edge: "right"|"left", min: number, max: number, maxShare: number, start: number, label: string }} o
 */
export function columnDivider({ container, cssVar, edge, min, max, maxShare = 0.45, start, label }) {
  const current = () => parseInt(container.style.getPropertyValue(cssVar), 10) || start;
  let saveTimer = 0;
  const set = (px, save = false) => {
    const limit = Math.min(max, Math.max(min, Math.floor(window.innerWidth * maxShare)));
    const w = Math.round(Math.max(min, Math.min(limit, px)));
    container.style.setProperty(cssVar, `${w}px`);
    handle.setAttribute("aria-valuenow", String(w));
    if (save) {
      // Saved once things settle (holding an arrow key doesn't save on every repeat).
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => saveSettings({ panelWidths: { ...(state.settings.panelWidths ?? {}), [cssVar]: w } }), 400);
    }
  };
  const handle = h("div", {
    class: `col-divider is-${edge}`,
    style: edge === "right" ? `left: calc(min(var(${cssVar}, ${start}px), ${maxShare * 100}vw) - 4px)` : `right: calc(min(var(${cssVar}, ${start}px), ${maxShare * 100}vw) - 4px)`,
    role: "separator",
    tabindex: "0",
    "aria-orientation": "vertical",
    "aria-label": `Resize ${label}`,
    "aria-description": "Drag, or use the Left and Right arrow keys (Shift for bigger steps). Double-click or Home puts it back to its normal width.",
    "aria-valuemin": String(min),
    "aria-valuemax": String(max),
    "aria-valuenow": String(current()),
  });
  handle.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return; // left button only
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const w0 = current();
    document.body.classList.add("is-resizing");
    const move = (ev) => set(w0 + (edge === "right" ? ev.clientX - x0 : x0 - ev.clientX));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      document.body.classList.remove("is-resizing");
      set(current(), true);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up, { once: true });
    handle.addEventListener("pointercancel", up, { once: true });
  });
  handle.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 64 : 16;
    const grow = edge === "right" ? 1 : -1;
    if (e.key === "ArrowRight") set(current() + step * grow, true);
    else if (e.key === "ArrowLeft") set(current() - step * grow, true);
    else if (e.key === "Home") set(start, true);
    else return;
    e.preventDefault();
  });
  handle.addEventListener("dblclick", () => set(start, true)); // double-click: back to the normal width
  return handle;
}
