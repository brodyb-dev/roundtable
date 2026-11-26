// focusSession.js – "Focus for 25 minutes": a calm timer with one task on screen,
// like working next to someone (body doubling), but nobody else is involved.
// At the end it asks what got done; the answer goes back to the project.
// No AI is used, so it costs nothing.

import { h, announce } from "./dom.js";
import { trapFocus } from "./focus.js";

let open = null;

/**
 * @param {{ title: string, project?: string, minutes?: number, onEnd: (result: { done: boolean, note: string }) => void }} opts
 */
export function openFocus({ title, project = "", minutes = 25, onEnd }) {
  if (open) return;
  const opener = document.activeElement;
  const endsAt = Date.now() + minutes * 60 * 1000; // counted from the clock, so it never drifts
  let left = minutes * 60;
  let pausedAt = 0;
  let pausedFor = 0;
  const clock = h("div", { class: "fs-clock", role: "timer", "aria-live": "off" });
  const status = h("p", { class: "fs-status faint", "aria-live": "polite" });
  const pause = h("button", { type: "button", class: "btn" }, "Pause");
  const finish = h("button", { type: "button", class: "btn btn-primary" }, "I'm done");
  const stop = h("button", { type: "button", class: "btn" }, "Stop");
  const box = h(
    "div",
    { class: "fs", role: "dialog", "aria-modal": "true", "aria-label": `Focus session: ${title}` },
    h("div", { class: "fs-card" }, h("p", { class: "fs-kick" }, project ? `FOCUS · ${project}` : "FOCUS"), h("h2", { class: "fs-title" }, title), clock, status, h("div", { class: "fs-btns" }, pause, finish, stop)),
  );
  let paused = false;
  const show = () => {
    const m = Math.floor(left / 60);
    const s = String(left % 60).padStart(2, "0");
    clock.textContent = `${m}:${s}`;
  };
  show();
  const timer = setInterval(() => {
    if (paused) return;
    left = Math.max(0, Math.round((endsAt + pausedFor - Date.now()) / 1000));
    show();
    if (left === 5 * 60) status.textContent = "5 minutes left.";
    if (left <= 0) ask("Time's up. Nice work staying with it.");
  }, 1000);
  pause.addEventListener("click", () => {
    paused = !paused;
    if (paused) pausedAt = Date.now();
    else pausedFor += Date.now() - pausedAt;
    pause.textContent = paused ? "Resume" : "Pause";
    status.textContent = paused ? "Paused." : "";
  });
  finish.addEventListener("click", () => ask("Done early. Nice."));
  stop.addEventListener("click", () => close({ done: false, note: "" }, false));
  const untrap = trapFocus(box);
  // Everything behind the overlay is out of reach (mouse, Tab and screen readers) while it's open.
  const behind = [...document.body.children].filter((el) => el !== box && !el.inert);
  for (const el of behind) el.inert = true;
  // Escape stops; Ctrl shortcuts don't reach the page behind.
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close({ done: false, note: "" }, false);
    }
    if (e.ctrlKey || e.metaKey) e.stopPropagation();
  });
  document.body.append(box);
  setTimeout(() => finish.focus(), 0);
  announce(`Focus session started: ${minutes} minutes on ${title}`);
  open = { box, timer, untrap, behind, opener };

  /** End of the session: what got done? */
  function ask(message) {
    clearInterval(timer);
    const note = h("textarea", { class: "input", rows: 3, placeholder: "What got done? (one line is plenty)", "aria-label": "What got done?" });
    const doneBox = h("input", { type: "checkbox" });
    const save = h("button", { type: "button", class: "btn btn-primary" }, "Save");
    const skip = h("button", { type: "button", class: "btn" }, "Skip");
    box.querySelector(".fs-card").replaceChildren(
      h("p", { class: "fs-kick" }, "FOCUS · DONE"),
      h("h2", { class: "fs-title" }, message),
      h("p", { class: "faint" }, title),
      note,
      h("label", { class: "fs-check" }, doneBox, " This task is finished"),
      h("div", { class: "fs-btns" }, save, skip),
    );
    save.addEventListener("click", () => close({ done: doneBox.checked, note: note.value.trim() }, true));
    skip.addEventListener("click", () => close({ done: false, note: "" }, false));
    setTimeout(() => note.focus(), 0);
  }

  function close(result, report) {
    clearInterval(open?.timer);
    open?.untrap?.();
    for (const el of open?.behind ?? []) el.inert = false;
    box.remove();
    const back = open?.opener;
    open = null;
    if (back?.isConnected) back.focus();
    if (report) onEnd?.(result);
  }
}
