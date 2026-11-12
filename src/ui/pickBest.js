// pickBest.js – the "Pick the best" buttons under each finished Compare answer.
// One button per category (Best overall, Most accurate, ...). Clicking one
// gives that category to this answer; clicking it again takes it back.
// No AI is called: it only remembers what the person chose.

import { h, icon } from "./dom.js";
import { WIN_CATEGORIES } from "../lib/winners.js";

/**
 * The row of category buttons for one answer.
 * @param {object} p
 * @param {string} p.name  who this answer is from, for screen readers, e.g. "Answer B, Llama 3.2"
 * @param {string[]} p.picked  category ids this answer currently holds
 * @param {(categoryId: string) => void} p.onToggle
 */
export function pickBestRow({ name, picked = [], onToggle }) {
  return h(
    "div",
    { class: "pick-row", role: "group", "aria-label": `Pick the best: ${name}` },
    h("span", { class: "pick-label" }, "This answer is:"),
    WIN_CATEGORIES.map((category) => {
      const btn = h("button", { type: "button", class: "pick-chip", "data-category": category.id, onclick: () => onToggle(category.id) });
      paint(btn, category.label, picked.includes(category.id));
      return btn;
    }),
  );
}

/**
 * Show a button as picked or not. `aria-pressed` tells screen readers it's an
 * on/off button, and the check mark means it never depends on color alone.
 */
function paint(btn, label, on) {
  btn.setAttribute("aria-pressed", String(on));
  btn.replaceChildren(...(on ? [icon("check")] : []), label);
}

/**
 * Update the buttons already on screen after a click, without redrawing the
 * whole page (so keyboard focus stays on the button that was clicked).
 * @param {HTMLElement} rowParent  the element holding one column's pickBestRow
 * @param {string[]} picked  category ids that column's answer holds now
 */
export function syncPickRow(rowParent, picked = []) {
  for (const btn of rowParent.querySelectorAll(".pick-chip")) {
    const category = WIN_CATEGORIES.find((c) => c.id === btn.dataset.category);
    if (category) paint(btn, category.label, picked.includes(category.id));
  }
}
