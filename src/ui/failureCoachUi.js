// failureCoachUi.js – inline failure coaching and lessons inside the project's Output view
// (pure logic in workspace/failureCoach.js):
//   explainButton: "Explain this failure" when a task is stuck, waits on you, or hit an error.
//                  Runs the Failure Coach inline inside the project's Output thread (no jump to Chats),
//                  counts cost on the project, and lets you discuss follow-ups right in the project.
//   askCoachFollowUp: continues the inline failure discussion inside Output.
//   coachActionButtons: one-click "Apply suggested fix & plan again" when the coach suggests a rewrite.
//   lessonButtons: under a lesson message, "Suggest for learnings" / "Suggest for corrections.md".

import { h, announce } from "./dom.js";
import { state, usableModels } from "../state.js";
import { showMessage } from "./banner.js";
import { confirmDialog } from "./focus.js";
import { canExplain, failedTask, coachMessage, coachFollowUpPrompt, pickCoachModel, suggestedPrompt } from "../lib/workspace/failureCoach.js";
import { oneOffBlocked } from "../lib/workspace/loop.js";
import { callCost, dollars } from "../lib/workspace/costGuard.js";
import { countCall } from "../lib/workspace/usage.js";
import { modelLabel, send } from "../lib/providers/index.js";
import { queueSuggestions } from "../lib/brain/store.js";

/** Pure: is the button on? (Settings: on unless the person turned it off.) */
export const failureCoachOn = (settings) => settings?.failureCoach !== false;

let openOutputCb = null;

/** Let workspaceView switch to Output and target the inline Coach without changing explainButton's signature. */
export function setExplainOpenOutput(fn) {
  openOutputCb = fn;
}

/**
 * "Explain this failure", or null when the run isn't stuck / waiting on you / stopped by an error.
 * @param {object} p  the project
 * @param {() => object} makeDeps  the project's loop deps (for the spending check)
 * @param {(p) => Promise} save  saves and redraws the project
 */
export function explainButton(p, makeDeps, save) {
  if (!failureCoachOn(state.settings) || !canExplain(p?.run)) return null;
  return h("button", { type: "button", class: "btn", title: "A free AI on this PC (or cheap DeepSeek) explains why it failed right here in Output. Nothing runs until you click.", onclick: () => explainFailure(p, makeDeps, save) }, "Explain this failure");
}

async function runCoachCall(p, makeDeps, { modelId, prompt, userText, task, save }) {
  const price = callCost(modelId, prompt, "chat", state.settings.priceOverrides ?? {});
  if (price !== 0) {
    const blocked = oneOffBlocked(p, makeDeps(), modelId, prompt, "chat");
    if (blocked) {
      await save(p);
      return showMessage(blocked);
    }
    const ok = await confirmDialog({
      title: userText ? "Ask Failure Coach" : "Explain this failure",
      message: `${modelLabel(modelId)} isn't free: this costs about ${price === null ? "an unknown amount" : dollars(price)}. Go on?`,
      confirmLabel: userText ? "Ask coach" : "Explain it",
    });
    if (!ok) return;
  }
  const now = new Date().toISOString();
  if (userText) {
    p.messages.push({ id: `cy${Date.now().toString(36)}`, from: "you", kind: "coach-ask", to: "Failure Coach", task: task?.n, text: userText, at: now });
  }
  const pendingId = `c${Date.now().toString(36)}`;
  const placeholder = { id: pendingId, from: "coach", seat: "Failure Coach", modelId, kind: "coach", task: task?.n, text: "Looking at what failed...", at: now };
  p.messages.push(placeholder);
  openOutputCb?.(p);
  await save(p);
  try {
    const res = await send({ modelId, messages: [{ role: "user", content: prompt }], kind: "chat", projectId: p.folder, seat: "coach", round: 1 });
    const cost = countCall(p, modelId, { costUsd: res.costUsd, inTok: res.inputTokens, outTok: res.outputTokens });
    if (p.run) p.run.spent = (p.run.spent ?? 0) + cost;
    const answer = String(res.text ?? "").trim() || "(No explanation returned.)";
    Object.assign(placeholder, { text: answer, suggested: suggestedPrompt(answer), cost });
    announce("Failure Coach replied in Output");
  } catch (err) {
    placeholder.kind = "error";
    placeholder.from = "app";
    placeholder.text = `Failure Coach couldn't reply (${err?.message ?? err}). Try again or pick another coach model in Settings.`;
  }
  await save(p);
}

async function explainFailure(p, makeDeps, save) {
  const modelId = pickCoachModel(usableModels(), state.settings.failureCoachModel);
  if (!modelId) return showMessage("No AI is ready to explain it. Start Ollama for a free AI on this PC (Settings > Models), or add a DeepSeek key, then try again.");
  const task = failedTask(p.run);
  const prompt = coachMessage(p, task);
  await runCoachCall(p, makeDeps, { modelId, prompt, userText: "", task, save });
}

/** Discuss a failure inline inside Output (follow-up question to the Failure Coach). */
export async function askCoachFollowUp(p, makeDeps, question, save) {
  const modelId = pickCoachModel(usableModels(), state.settings.failureCoachModel);
  if (!modelId) return showMessage("No AI is ready to reply. Start Ollama (Settings > Models) or add a DeepSeek key, then try again.");
  const task = failedTask(p.run);
  const history = (p.messages ?? []).filter((m) => m.kind === "coach" || m.kind === "coach-ask");
  const prompt = coachFollowUpPrompt(p, task, history, question);
  await runCoachCall(p, makeDeps, { modelId, prompt, userText: question, task, save });
}

/** One-click action under a Failure Coach answer that suggested a rewritten prompt. */
export function coachActionButtons(p, m, onApply) {
  if (m?.kind !== "coach" || !m.suggested) return null;
  return h(
    "div",
    { class: "ws-save-row" },
    h("button", { type: "button", class: "btn btn-primary", onclick: () => onApply(m.suggested) }, "Apply suggested fix & plan again"),
  );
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
