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
 * A divider for one column edge.
 * @param {{ container: HTMLElement, cssVar: string, edge: "right"|"left", min: number, max: number, start: number, label: string }} o
 *   edge "right": the divider sits on the column's right edge (dragging right makes it wider)
 */
export function columnDivider({ container, cssVar, edge, min, max, start, label }) {
  const current = () => parseInt(getComputedStyle(container).getPropertyValue(cssVar), 10) || start;
  const set = (px, save = false) => {
    const w = Math.round(Math.max(min, Math.min(max, px)));
    container.style.setProperty(cssVar, `${w}px`);
    handle.setAttribute("aria-valuenow", String(w));
    if (save) saveSettings({ panelWidths: { ...(state.settings.panelWidths ?? {}), [cssVar]: w } });
  };
  const handle = h("div", {
    class: `col-divider is-${edge}`,
    role: "separator",
    tabindex: "0",
    "aria-orientation": "vertical",
    "aria-label": `${label}: drag, or use the Left and Right arrow keys, to change its width`,
    "aria-valuemin": String(min),
    "aria-valuemax": String(max),
    "aria-valuenow": String(current()),
  });
  handle.addEventListener("pointerdown", (e) => {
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
