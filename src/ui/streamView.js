// streamView.js – shows an answer while it streams in.
//
// Low-end PCs choke if we redraw on every token (some models send 50+ a
// second). So tokens are collected in a buffer and drawn at most once per
// screen refresh.
// NEW CONCEPT – requestAnimationFrame(fn) runs `fn` just before the browser
// paints the next frame (about 60 times a second), and never more often.

import { h, render } from "./dom.js";
import { renderMarkdown } from "./markdown.js";

/** Three grey placeholder lines shown before the first word arrives. */
export function skeleton() {
  return h("div", { class: "skeleton", "aria-hidden": "true" }, h("span"), h("span"), h("span"));
}

/**
 * Auto-scroll helper for a scrolling box. If the reader is near the bottom
 * (within 80px), new text keeps the view at the bottom. If they scrolled up
 * to read, we leave them alone and show a "Jump to latest" pill instead.
 */
export function createScroller(scrollEl, pillParent) {
  const pill = h("button", { type: "button", class: "btn jump-pill", hidden: true }, "Jump to latest");
  pill.addEventListener("click", () => {
    scrollEl.scrollTop = scrollEl.scrollHeight;
    pill.hidden = true;
  });
  pillParent.append(pill);
  /** Show the pill just above the message box (never over it). The box's height changes as you type, so measure each time. */
  const showPill = () => {
    const composer = pillParent.querySelector(".composer-wrap");
    const above = composer && !composer.hidden ? composer.offsetHeight : 0;
    pill.style.bottom = `${above + 12}px`;
    pill.hidden = false;
  };
  const nearBottom = () => scrollEl.scrollHeight - scrollEl.scrollTop - scrollEl.clientHeight < 80;
  scrollEl.addEventListener("scroll", () => {
    if (nearBottom()) pill.hidden = true;
  });
  return {
    /** Call around a DOM update: measure before, scroll (or show pill) after. */
    update(change) {
      const wasNear = nearBottom();
      change();
      if (wasNear) scrollEl.scrollTop = scrollEl.scrollHeight;
      else showPill();
    },
    toBottom() {
      scrollEl.scrollTop = scrollEl.scrollHeight;
    },
    destroy() {
      pill.remove();
    },
  };
}

/**
 * Stream text into `bodyEl`.
 * @param {object} p
 * @param {HTMLElement} p.bodyEl        where the answer appears
 * @param {{update: Function}} [p.scroller]
 * @param {string} [p.wakeName]         for local models: show "Waking up <name>..." after 3 s
 * @returns {{push(token: string): void, finish(finalText?: string): void, fail(): void, text: () => string}}
 */
export function createStream({ bodyEl, scroller, wakeName }) {
  let text = "";
  let pending = "";
  let frameRequested = false;
  let started = false;

  render(bodyEl, skeleton());
  const wakeTimer = wakeName
    ? setTimeout(() => {
        if (!started) bodyEl.append(h("p", { class: "wait-note" }, `Waking up ${wakeName}... local models can take up to 30 seconds the first time.`));
      }, 3000)
    : null;

  function draw(withCaret) {
    const change = () => {
      // renderMarkdown escapes the model's text first, so this HTML is safe.
      bodyEl.innerHTML = renderMarkdown(text);
      if (withCaret) {
        // Put the caret at the end of the last block of text.
        const target = bodyEl.lastElementChild?.matches("ul,ol") ? bodyEl.lastElementChild.lastElementChild : bodyEl.lastElementChild;
        (target ?? bodyEl).append(h("span", { class: "caret", "aria-hidden": "true" }));
      }
    };
    if (scroller) scroller.update(change);
    else change();
  }

  let done = false; // after finish/fail, ignore any frame still queued

  function onFrame() {
    frameRequested = false;
    if (done) return;
    text += pending;
    pending = "";
    draw(true);
  }

  return {
    push(token) {
      if (!started) {
        started = true;
        clearTimeout(wakeTimer);
      }
      pending += token;
      if (!frameRequested) {
        frameRequested = true;
        requestAnimationFrame(onFrame);
      }
    },
    /** Draw the final text (without caret). `finalText` replaces what streamed, e.g. a refusal note. */
    finish(finalText) {
      done = true;
      clearTimeout(wakeTimer);
      text = finalText ?? text + pending;
      pending = "";
      started = true;
      draw(false);
    },
    /** Stop the skeleton/caret after an error or Stop. Keeps any partial text. */
    fail() {
      done = true;
      clearTimeout(wakeTimer);
      text += pending;
      pending = "";
      if (text) draw(false);
      else render(bodyEl);
    },
    text: () => text + pending,
  };
}
