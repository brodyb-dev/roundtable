// disagreePanel.js – "Where do they disagree?" side panel (400px, from the right).
// A judge model reads the finished answers and lists what they agree on,
// where they differ, and what's worth double-checking.

import { h, icon, render, announce } from "./dom.js";
import { trapFocus } from "./focus.js";
import { state, usableModels, saveSettings, emit } from "../state.js";
import { send, findModel } from "../lib/providers/index.js";
import { buildDisagreePrompt, parseDisagreeOutput, pickJudgeModel } from "../lib/disagree.js";
import { friendlyError } from "../lib/errors.js";
import { openModelPicker } from "./modelPicker.js";
import { skeleton } from "./streamView.js";
import { runAction } from "../actions.js";
import { MAX_MODELS } from "../lib/lineup.js";

let panel = null; // { el, close, controller }

export function isDisagreeOpen() {
  return Boolean(panel);
}

export function closeDisagreePanel() {
  panel?.close();
}

/**
 * The judge to use (see pickJudgeModel): the user's own earlier pick, else a
 * free local model. Never a paid cloud model unless the user chose it.
 */
function chooseJudge(answers) {
  return pickJudgeModel(usableModels(), state.settings.judgeModelId, answers.map((a) => a.modelId));
}

/**
 * @param {object} p
 * @param {HTMLElement} p.anchor  focus returns here on close
 * @param {string} p.question
 * @param {{letter: string, text: string, bodyEl: HTMLElement}[]} p.answers
 */
export function openDisagreePanel({ anchor, question, answers }) {
  closeDisagreePanel();
  const body = h("div", { class: "panel-body" });
  const el = h(
    "aside",
    { class: "panel", role: "dialog", "aria-modal": "true", "aria-labelledby": "disagree-title" },
    h(
      "div",
      { class: "panel-head" },
      h("h2", { id: "disagree-title" }, "Where do they disagree?"),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close", onclick: () => close() }, icon("close")),
    ),
    body,
  );
  document.body.append(el);
  const untrap = trapFocus(el);
  el.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
  });

  function close() {
    panel?.controller?.abort();
    untrap();
    el.remove();
    panel = null;
    clearHighlights(answers);
    if (anchor?.isConnected) anchor.focus();
  }
  panel = { el, close, controller: null };

  run(chooseJudge(answers));

  /** Ask the judge and fill in the panel. */
  async function run(judgeId, { confirmed = false } = {}) {
    const judge = judgeId ? findModel(judgeId) : null;
    const changeBtn = h("button", { type: "button", class: "btn btn-ghost", "aria-haspopup": "dialog" }, judgeId ? "Change" : "Choose a model", icon("chevron"));
    changeBtn.addEventListener("click", () =>
      openModelPicker({
        anchor: changeBtn,
        currentId: judgeId,
        onPick: (id) => {
          saveSettings({ judgeModelId: id });
          panel?.controller?.abort();
          run(id);
        },
      }),
    );
    if (!judgeId) {
      // No free local model: the user must choose a cloud judge themselves.
      render(
        body,
        h("p", {}, "Pick a model to check the answers. Cloud models cost a few cents per check."),
        h("p", {}, changeBtn),
      );
      changeBtn.focus();
      return;
    }
    // A paid judge only runs after a click that shows the price (owner rule: never spend on its own).
    if (judge?.kind === "cloud" && !judge.subscription && !confirmed) {
      const go = h("button", { type: "button", class: "btn btn-primary", onclick: () => run(judgeId, { confirmed: true }) }, "Check now");
      render(body, h("p", {}, "Checked by: ", h("strong", {}, judge.label ?? judgeId), " ", changeBtn), h("p", { class: "muted" }, "This check is one call to a paid model: usually a few cents."), h("p", {}, go));
      go.focus();
      return;
    }
    const cost = judge?.kind === "cloud" ? h("span", { class: "faint" }, " (costs a few cents)") : null;
    const checkedBy = h("p", { class: "muted" }, "Checked by: ", h("strong", {}, judge?.label ?? judgeId), cost, " ", changeBtn);
    const results = h("div", { "aria-live": "polite" }, h("p", {}, "Comparing answers..."), skeleton());
    render(body, checkedBy, results);
    changeBtn.focus();

    const controller = new AbortController();
    if (panel) panel.controller = controller;
    const { system, messages } = buildDisagreePrompt(question, answers.map((a) => ({ letter: a.letter, text: a.text })), { max: MAX_MODELS });
    try {
      const result = await send({ modelId: judgeId, messages, system, signal: controller.signal, kind: "judge" });
      emit("costs");
      const parsed = parseDisagreeOutput(result.text);
      render(results, ...sections(parsed, result.text));
      announce("Comparison finished");
    } catch (err) {
      const info = friendlyError(err);
      if (info.code === "ABORTED") return;
      render(
        results,
        h(
          "div",
          { class: "col-error", role: "alert" },
          h("p", {}, info.message),
          info.actionLabel
            ? h("button", { type: "button", class: "btn", onclick: () => (info.action === "retry" ? run(judgeId) : runAction(info.action)) }, info.actionLabel)
            : null,
        ),
      );
    }
  }

  /** The three sections. If the judge ignored the format, show its raw reply as text. */
  function sections(parsed, raw) {
    const total = parsed.agree.length + parsed.differ.length + parsed.check.length;
    if (!total) {
      return [h("p", {}, raw.trim() || "The checker didn't return anything. Try a different model."), note()];
    }
    const list = (items, withShow) =>
      items.length
        ? h(
            "ul",
            {},
            items.map((text) =>
              h(
                "li",
                {},
                text,
                withShow ? h("div", {}, h("button", { type: "button", class: "btn-text", onclick: () => showInAnswers(text) }, "Show in answers")) : null,
              ),
            ),
          )
        : h("p", { class: "muted" }, "Nothing important.");
    return [
      h("h3", { class: "section-label" }, `Agree (${parsed.agree.length})`),
      list(parsed.agree, false),
      h("h3", { class: "section-label" }, `Differ (${parsed.differ.length})`),
      list(parsed.differ, true),
      h("h3", { class: "section-label" }, `Worth double-checking (${parsed.check.length})`),
      list(parsed.check, true),
      note(),
    ];
  }

  /**
   * Best effort: find the paragraph in each answer that shares the most
   * meaningful words with this point, scroll to it and highlight it.
   */
  function showInAnswers(point) {
    clearHighlights(answers);
    const words = [...new Set(point.toLowerCase().match(/[a-z0-9.,%$]{4,}/g) ?? [])].filter((w) => !STOP_WORDS.has(w));
    for (const a of answers) {
      let best = null;
      let bestScore = 0;
      for (const block of a.bodyEl.querySelectorAll("p, li, pre")) {
        const text = block.textContent.toLowerCase();
        const score = words.filter((w) => text.includes(w)).length;
        if (score > bestScore) {
          best = block;
          bestScore = score;
        }
      }
      if (best) {
        best.classList.add("highlight");
        best.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      }
    }
  }
}

const STOP_WORDS = new Set(["says", "said", "answer", "answers", "both", "while", "that", "this", "with", "they", "about", "than", "their", "there", "which"]);

function clearHighlights(answers) {
  for (const a of answers) a.bodyEl?.querySelectorAll(".highlight").forEach((el) => el.classList.remove("highlight"));
}

function note() {
  return h("p", { class: "faint", style: "margin-top:24px" }, "Note: this summary is also written by an AI.");
}
