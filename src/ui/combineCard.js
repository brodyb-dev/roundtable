// combineCard.js – the "Combine answers" card under the Compare columns.
// One AI (the person's choice) merges every finished answer into one final answer.
//
// The owner's rule: never spend AI tokens automatically. So this card first
// shows WHICH model would be used and WHAT it would cost, and only sends
// anything after the person clicks "Combine now".

import { h, icon, render, kindChip, announce } from "./dom.js";
import { state, usableModels, saveSettings, emit } from "../state.js";
import { send, findModel, modelLabel } from "../lib/providers/index.js";
import { buildCombinePrompt, pickCombineModel, estimateCombineCost, combineCostText } from "../lib/combine.js";
import { friendlyError } from "../lib/errors.js";
import { openModelPicker } from "./modelPicker.js";
import { createStream } from "./streamView.js";
import { statsText } from "./columns.js";
import { showMessage } from "./banner.js";
import { runAction } from "../actions.js";
import { startNewProject } from "./lazyViews.js";

/**
 * Build the card. It starts on the "choose a model, see the cost" step.
 * @param {object} p
 * @param {string} p.question
 * @param {{letter: string, text: string, modelId: string}[]} p.answers  the finished answers
 * @param {() => {letter: string, label: string}[]} p.getHints  the person's "Pick the best" choices right now
 * @param {() => void} p.onClose  the person closed the card
 * @returns {{el: HTMLElement, cancel: () => void, focus: () => void, result: () => ({text: string, modelId: string}|null)}}
 */
export function createCombineCard({ question, answers, getHints, onClose }) {
  const content = h("div", { class: "combine-content" });
  const el = h(
    "section",
    { class: "combine-card", "aria-labelledby": "combine-title" },
    h(
      "div",
      { class: "combine-head" },
      h("h2", { id: "combine-title" }, "Combine answers"),
      h("button", { type: "button", class: "icon-btn", "aria-label": "Close combine answers", onclick: close }, icon("close")),
    ),
    content,
  );

  let controller = null; // lets Stop (or closing the card) cancel a request that's running
  let finished = null; // { text, modelId } once a combined answer exists
  // Start on a free local model when there is one (see pickCombineModel).
  let modelId = pickCombineModel(usableModels(), state.settings.combineModelId, answers.map((a) => a.modelId));

  function close() {
    controller?.abort();
    onClose();
  }

  /** Step 1: which AI, and what it costs. Nothing is sent from here. */
  function showSetup() {
    const model = modelId ? findModel(modelId) : null;
    const changeBtn = h("button", { type: "button", class: "btn btn-ghost", "aria-haspopup": "dialog" }, model ? "Change" : "Choose a model", icon("chevron"));
    changeBtn.addEventListener("click", () =>
      openModelPicker({
        anchor: changeBtn,
        currentId: modelId,
        onPick: (id) => {
          modelId = id;
          saveSettings({ combineModelId: id }); // remembered for next time
          showSetup();
          el.querySelector(".combine-go, .btn")?.focus();
        },
      }),
    );
    const intro = h("p", { class: "muted" }, `One AI reads all ${answers.length} answers and writes a single final answer with the best parts of each.`);
    if (!model) {
      render(content, intro, h("p", {}, "Pick an AI to do the combining. A local model is free; a cloud model shows its cost here before anything is sent."), h("p", {}, changeBtn));
      return;
    }
    const hints = getHints();
    const request = buildCombinePrompt(question, answers, hints);
    const estimate = estimateCombineCost(modelId, request, answers.map((a) => a.text), state.settings.priceOverrides ?? {});
    render(
      content,
      intro,
      h("p", { class: "combine-with" }, "Combine with: ", h("strong", {}, model.label), " ", kindChip(model.kind), " ", changeBtn),
      h("p", { class: "combine-cost" }, h("strong", {}, "Cost: "), combineCostText(model, estimate.costUsd)),
      hints.length ? h("p", { class: "muted" }, `Your ${hints.length === 1 ? "pick" : "picks"} under the answers will be passed along as ${hints.length === 1 ? "a hint" : "hints"}.`) : null,
      h(
        "div",
        { class: "combine-buttons" },
        h("button", { type: "button", class: "btn btn-primary combine-go", onclick: () => run(request) }, "Combine now"),
        h("button", { type: "button", class: "btn", onclick: close }, "Cancel"),
      ),
    );
  }

  /** Step 2: the person clicked "Combine now". Ask the model and show its answer as it's written. */
  async function run(request) {
    const usedId = modelId;
    const body = h("div", { class: "md combine-body", tabindex: "0", "aria-label": "Combined answer" });
    const foot = h("p", { class: "faint combine-foot" }, "Combining answers...");
    const stopBtn = h("button", { type: "button", class: "btn", onclick: () => controller?.abort() }, "Stop");
    const buttons = h("div", { class: "combine-buttons" }, stopBtn);
    render(content, h("p", { class: "muted" }, "Combined by: ", h("strong", {}, modelLabel(usedId))), body, foot, buttons);
    stopBtn.focus();

    controller = new AbortController();
    const model = findModel(usedId);
    const stream = createStream({ bodyEl: body, wakeName: model?.kind === "local" ? model.label : null });
    const againBtn = () => h("button", { type: "button", class: "btn", onclick: showSetup }, "Combine again");
    try {
      // kind "judge": the Usage page counts the cost, but not as a new question.
      const result = await send({ modelId: usedId, ...request, onToken: (t) => stream.push(t), signal: controller.signal, kind: "judge" });
      stream.finish(result.text);
      finished = { text: result.text, modelId: result.servedBy ?? usedId };
      const stats = { ms: result.ms, inputTokens: result.inputTokens, outputTokens: result.outputTokens, costUsd: result.costUsd, estimated: result.estimated, subscription: result.subscription };
      foot.textContent = `${statsText(stats, usedId, result.servedBy)} · Note: this answer is also written by an AI.`;
      const copyBtn = h("button", { type: "button", class: "btn btn-primary", onclick: () => copy(result.text, copyBtn) }, "Copy");
      const projBtn = h("button", { type: "button", class: "btn", onclick: () => startNewProject(null, { name: String(question ?? "").slice(0, 60), goal: result.text.slice(0, 2000) }) }, "Start project");
      render(buttons, copyBtn, projBtn, againBtn());
      copyBtn.focus();
      announce("Combined answer finished");
    } catch (err) {
      stream.fail();
      const info = friendlyError(err);
      if (info.code === "ABORTED") {
        if (!el.isConnected) return; // the card was closed; nothing to update
        foot.textContent = "Stopped.";
        render(buttons, againBtn());
        buttons.firstChild.focus();
        return;
      }
      foot.textContent = "No combined answer.";
      body.append(
        h(
          "div",
          { class: "col-error", role: "alert" },
          h("p", {}, info.message),
          // "Try again" goes back to the cost step instead of sending again by itself.
          info.actionLabel ? h("button", { type: "button", class: "btn", onclick: () => (info.action === "retry" ? showSetup() : runAction(info.action, info)) }, info.actionLabel) : null,
        ),
      );
      render(buttons, againBtn());
    } finally {
      controller = null;
      emit("costs"); // refresh "This month: $x" in the top bar
    }
  }

  async function copy(text, btn) {
    try {
      await navigator.clipboard.writeText(text);
      announce("Copied");
      btn.textContent = "Copied"; // show it on screen too, then switch back
      setTimeout(() => (btn.textContent = "Copy"), 2000);
    } catch {
      showMessage("Couldn't copy. Select the text and press Ctrl+C instead.");
    }
  }

  showSetup();
  return {
    el,
    cancel: () => controller?.abort(),
    focus: () => el.querySelector(".combine-go, .btn")?.focus(),
    result: () => finished,
  };
}
