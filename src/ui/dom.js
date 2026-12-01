// dom.js – a tiny helper for building page elements safely.
//
// NEW CONCEPT – instead of writing HTML strings (easy to get wrong, and
// unsafe with model text), `h()` creates real elements:
//   h("button", { class: "btn", onclick: save }, "Save")
// Text children always go in as TEXT, never as HTML, so they can't run code.

import { ICONS } from "./icons.js";

/**
 * Create an element.
 * @param {string} tag  e.g. "div"
 * @param {object} [attrs]  attributes; keys starting with "on" become event listeners;
 *        `class` sets className; `hidden`/`disabled`/`checked` accept true/false.
 * @param {...(Node|string|number|null|false|Array)} children  null/false are skipped
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith("on") && typeof value === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === "class") {
      el.className = value;
    } else if (key === "value") {
      el.value = value;
    } else if (value === true) {
      el.setAttribute(key, "");
    } else {
      el.setAttribute(key, String(value));
    }
  }
  append(el, children);
  return el;
}

/**
 * Like h(), for SVG drawings (charts, the logo). SVG elements live in their own
 * "namespace", so they need createElementNS instead of createElement.
 * Attributes that are null or undefined are left out.
 */
export function svgEl(tag, attrs = {}, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  append(el, children);
  return el;
}

/** Add children (nested arrays allowed) as nodes or text. */
function append(el, children) {
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
}

/** An SVG icon from icons.js. The SVG strings are our own fixed text, so innerHTML is safe here. */
export function icon(name, extraClass = "") {
  const span = document.createElement("span");
  span.innerHTML = ICONS[name] ?? "";
  const svg = span.firstElementChild;
  svg.setAttribute("class", `icon ${extraClass}`.trim());
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  return svg;
}

/** "Local" chip (PC icon) or "Cloud" chip (cloud icon). Icon + word, never color alone. */
export function kindChip(kind) {
  return kind === "local" ? h("span", { class: "chip" }, icon("pc"), "Local") : h("span", { class: "chip" }, icon("cloud"), "Cloud");
}

/**
 * Toggle switch: a button with role="switch". Shows "On"/"Off" beside the track.
 * @param {{label: string, checked: boolean, onChange: (checked: boolean) => void}} p
 */
export function toggle({ label, checked, onChange, id }) {
  const word = h("span", { class: "toggle-word" }, checked ? "On" : "Off");
  const btn = h(
    "button",
    { type: "button", class: "toggle", role: "switch", "aria-checked": String(checked), "aria-label": label, id },
    h("span", { class: "toggle-track" }, h("span", { class: "toggle-knob" })),
    word,
  );
  btn.addEventListener("click", () => {
    const next = btn.getAttribute("aria-checked") !== "true";
    btn.setAttribute("aria-checked", String(next));
    word.textContent = next ? "On" : "Off";
    onChange(next);
  });
  return btn;
}

/** Replace everything inside `el` with new children. */
export function render(el, ...children) {
  el.replaceChildren();
  append(el, children);
}

/**
 * Like render(), but if focus was inside `el`, put it back on the matching
 * new element (same aria-label, or same text). Redrawing a toolbar while a
 * keyboard user is on it would otherwise drop their focus to the page.
 */
export function renderKeepingFocus(el, ...children) {
  const active = document.activeElement;
  const had = el.contains(active) ? active : null;
  const key = had && (had.getAttribute("aria-label") ?? had.textContent);
  render(el, ...children);
  if (!had) return;
  if (el.contains(had)) return had.focus(); // the same element was reused
  const match = [...el.querySelectorAll("button, input, select, textarea, a")].find((c) => (c.getAttribute("aria-label") ?? c.textContent) === key);
  match?.focus();
}

/** Say something to screen-reader users (e.g. "Answer finished") without moving focus. */
export function announce(message) {
  const live = document.getElementById("live");
  if (!live) return;
  live.textContent = "";
  // A tiny delay makes screen readers notice the same message twice in a row.
  setTimeout(() => (live.textContent = message), 50);
}

/** Save a Blob (PNG picture, STL model, G-code...) through the browser's download feature. */
export function downloadBlob(fileName, blob) {
  const url = URL.createObjectURL(blob);
  const a = h("a", { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Save text as a file through the browser's download feature. */
export function downloadText(fileName, text, type = "text/markdown") {
  downloadBlob(fileName, new Blob([text], { type: `${type};charset=utf-8` }));
}
