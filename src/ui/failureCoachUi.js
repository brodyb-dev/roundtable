// failureCoachUi.js – the two small controls Projects shows for hard tasks (logic in workspace/failureCoach.js):
//   explainButton: "Explain this failure" when a task is stuck, waits on you, or hit an error. One click opens
//                  a normal Chat linked to the project (nothing runs by itself). Settings > Appearance can hide it.
//   lessonButtons: under a lesson message, "Suggest for learnings" / "Suggest for corrections.md". A click
//                  sends the lesson to Brain suggestions; it's saved only when you approve it there.
// Kept out of workspaceView.js so that big, shared page only needs two one-line additions.

import { h } from "./dom.js";
import { state, usableModels } from "../state.js";
import { showMessage } from "./banner.js";
import { confirmDialog } from "./focus.js";
import { announce } from "./dom.js";
import { canExplain, failedTask, coachMessage, coachTitle, pickCoachModel } from "../lib/workspace/failureCoach.js";
import { oneOffBlocked } from "../lib/workspace/loop.js";
import { callCost, dollars } from "../lib/workspace/costGuard.js";
import { modelLabel } from "../lib/providers/index.js";
import { queueSuggestions } from "../lib/brain/store.js";

/** Pure: is the button on? (Settings: on unless the person turned it off.) */
export const failureCoachOn = (settings) => settings?.failureCoach !== false;

/**
 * "Explain this failure", or null when the run isn't stuck / waiting on you / stopped by an error.
 * @param {object} p  the project
 * @param {() => object} makeDeps  the project's loop deps (for the spending check)
 * @param {(p) => Promise} save  saves the project (the spending check may remember "go on" for an unknown price)
 */
export function explainButton(p, makeDeps, save) {
  if (!failureCoachOn(state.settings) || !canExplain(p?.run)) return null;
  return h("button", { type: "button", class: "btn", title: "A free AI on this PC (or cheap DeepSeek) explains why it failed and suggests a better prompt, in a chat. Nothing runs until you click.", onclick: () => explainFailure(p, makeDeps, save) }, "Explain this failure");
}

async function explainFailure(p, makeDeps, save) {
  const modelId = pickCoachModel(usableModels(), state.settings.failureCoachModel);
  if (!modelId) return showMessage("No AI is ready to explain it. Start Ollama for a free AI on this PC (Settings > Models), or add a DeepSeek key, then try again.");
  const task = failedTask(p.run);
  const text = coachMessage(p, task);
  // Paid calls go through the project's spending check, like every other call in a project.
  const price = callCost(modelId, text, "chat", state.settings.priceOverrides ?? {});
  if (price !== 0) {
    const blocked = oneOffBlocked(p, makeDeps(), modelId, text, "chat");
    if (blocked) {
      await save(p);
      return showMessage(blocked);
    }
    const ok = await confirmDialog({ title: "Explain this failure", message: `${modelLabel(modelId)} isn't free: this costs about ${price === null ? "an unknown amount" : dollars(price)}. Follow-up questions cost about the same each. Go on?`, confirmLabel: "Explain it" });
    if (!ok) return;
  }
  const { startProjectChat } = await import("./chatView.js");
  await startProjectChat({ title: coachTitle(p, task), text, modelId, projectName: p.name });
}

/** Under a lesson message: send it to Brain suggestions (learnings/ or corrections.md). */
export function lessonButtons(p, m, save) {
  if (!m?.lesson) return null;
  if (m.lessonQueued) return h("p", { class: "faint" }, `Sent to Brain suggestions: ${m.lessonQueued}. It's saved when you approve it on the Brain page.`);
  const suggest = async (which, btn) => {
    btn.disabled = true;
    const s = m.lesson[which];
    const [r] = await queueSuggestions([{ file: s.file, text: s.text }], { seat: "Roundtable", seatId: "lesson", modelId: null, from: p.name, why: `A lesson from task ${m.task} in ${p.name}` });
    if (!r?.ok) {
      btn.disabled = false;
      return showMessage(r?.error ?? "Couldn't send it to Brain suggestions. Try again.");
    }
    m.lessonQueued = r.file;
    await save(p);
    announce(`Sent to Brain suggestions: ${r.file}`);
  };
  const btn = (which, label) => {
    const b = h("button", { type: "button", class: "btn btn-ghost" }, label);
    b.addEventListener("click", () => suggest(which, b));
    return b;
  };
  return h("div", { class: "ws-save-row" }, btn("learning", "Suggest for learnings"), btn("correction", "Suggest for corrections.md"));
}
