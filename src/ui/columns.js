// columns.js – one answer column, shared by Compare and Blind test.
// Each column streams its own answer and shows its own error, so one model
// failing doesn't stop the others.

import { h, render } from "./dom.js";
import { send, findModel, modelLabel } from "../lib/providers/index.js";
import { friendlyError } from "../lib/errors.js";
import { formatStats, formatCost } from "../lib/format.js";
import { createStream, createScroller } from "./streamView.js";
import { state } from "../state.js";
import { categorize } from "../lib/categories.js";
import { planRuns } from "../lib/lineup.js";
import { thinkingPanel } from "./thinking.js";

/** Refusal text that doesn't name the model (blind test, before the reveal). */
export const GENERIC_REFUSAL_TEXT = "This AI chose not to answer this one. Try rewording the question.";

/**
 * Build an empty column. `head` children go in the sticky header.
 * `think` is a strip above the answer for "Show thinking", and `extra` is a
 * strip under the footer (Compare puts its "Pick the best" buttons there).
 * Both stay hidden while they're empty.
 */
export function buildColumn(headChildren, { label } = {}) {
  const head = h("div", { class: "col-head" }, headChildren);
  const think = h("div", { class: "col-think" });
  const body = h("div", { class: "col-body", tabindex: "0", "aria-label": label ? `${label} answer` : "Answer" });
  const foot = h("div", { class: "col-foot" });
  const extra = h("div", { class: "col-extra" });
  const el = h("section", { class: "col", "aria-label": label }, head, think, body, foot, extra);
  return { el, head, think, body, foot, extra, scroller: createScroller(body, el) };
}

/**
 * Put the folded "Show thinking" button above a finished answer. If the model
 * didn't share any thinking, a short note says so instead.
 * (In a Blind test, only call this after the vote: thinking can give away who's who.)
 */
export function showThinking(col, text) {
  render(col.think, thinkingPanel(text));
}

/**
 * Stream one model's answer into a column.
 * @param {object} col  from buildColumn
 * @param {object} p
 * @param {string} p.modelId
 * @param {string} p.prompt
 * @param {{name, mediaType, data}[]} [p.images]  pictures attached to the question
 * @param {{name, text}[]} [p.files]  text files attached to the question (send() adds their text)
 * @param {string} [p.system]
 * @param {AbortSignal} p.signal
 * @param {boolean} [p.blind=false]  Blind test: hide stats, and never show
 *        anything that names the model (wake-up note, refusal text, errors)
 * @param {string} [p.qid]  question id shared by all columns (Usage page)
 * @param {(info: object) => void} p.onErrorAction  runs the error's button
 * @returns {Promise<{modelId, servedBy, status: "done"|"error"|"stopped", text, thinking, stats, error}>}
 *          `thinking` is the model's reasoning ("" if it didn't share any).
 */
export async function runInColumn(col, { modelId, prompt, images = [], files = [], system, signal, blind = false, qid, onErrorAction }) {
  const model = findModel(modelId);
  render(col.foot, "Writing...");
  render(col.think); // clear any "Show thinking" left from an earlier answer
  const wakeName = model?.kind === "local" ? (blind ? "a local model" : model.label) : null;
  const stream = createStream({ bodyEl: col.body, scroller: col.scroller, wakeName });
  try {
    const result = await send({
      modelId,
      messages: [{ role: "user", content: prompt, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) }],
      system,
      onToken: (t) => stream.push(t),
      signal,
      cacheMode: state.settings.experiments.cache ? "on" : "off",
      kind: blind ? "blind" : "compare",
      qid,
      category: categorize(prompt), // question type for the Usage page
    });
    // Claude's refusal note names Claude, which would give away a blind test.
    const text = blind && result.refused ? GENERIC_REFUSAL_TEXT : result.text;
    stream.finish(text);
    const stats = {
      ms: result.ms,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      costUsd: result.costUsd,
      cached: result.cached,
      estimated: result.estimated,
      imagesDropped: result.imagesDropped,
      subscription: result.subscription, // "Your plan (no extra cost)" instead of a price
    };
    render(col.foot, blind ? "Finished" : statsText(stats, modelId, result.servedBy));
    // A refusal note replaced the text, so there's no thinking to show for it.
    const thinking = blind && result.refused ? "" : result.thinking || "";
    if (!blind) showThinking(col, thinking); // Blind test: only after the vote
    return { modelId, servedBy: result.servedBy, status: "done", text, thinking, stats, error: null };
  } catch (err) {
    stream.fail();
    const info = friendlyError(err);
    if (info.code === "ABORTED") {
      const est = err.estimatedCostUsd ? ` · about ${formatCost(err.estimatedCostUsd)} (est.)` : "";
      render(col.foot, blind ? "Stopped" : `Stopped${est}`);
      return { modelId, servedBy: modelId, status: "stopped", text: stream.text(), thinking: "", stats: null, error: info };
    }
    // Show the error inside this column, not in the top banner. In a blind
    // test the message is generic, because most errors name the service.
    col.body.append(errorBox(info, { blind, onErrorAction }));
    render(col.foot, "No answer");
    return { modelId, servedBy: modelId, status: "error", text: "", thinking: "", stats: null, error: info };
  }
}

/** The error box inside a column: what went wrong, plus a button for the next step. */
export function errorBox(info, { blind = false, onErrorAction } = {}) {
  return h(
    "div",
    { class: "col-error", role: "alert" },
    h("p", {}, blind ? "This AI couldn't answer, so this round can't be voted on." : info.message),
    !blind && info.actionLabel ? h("button", { type: "button", class: "btn", onclick: () => onErrorAction?.(info) }, info.actionLabel) : null,
  );
}

/**
 * Footer text for a finished answer, respecting the token-meter experiment.
 * If a backup model answered, says so: "Answered by X (backup)".
 */
export function statsText(stats, modelId, servedBy) {
  let text = formatStats(stats, { tokenMeter: state.settings.experiments.tokenMeter });
  if (stats.estimated && stats.costUsd > 0) text += " (est.)";
  if (stats.cached) text = `Saved answer · $0 · ${text}`;
  if (servedBy && modelId && servedBy !== modelId) text += ` · Answered by ${modelLabel(servedBy)} (backup)`;
  if (stats.imagesDropped) text += stats.imagesDropped === "too-large" ? " · Text only (pictures too large)" : " · Text only (can't see pictures)";
  return text;
}

/**
 * Run every column. Cloud columns all start at once. Local columns run one
 * after another, so only one local model needs memory at a time (see
 * planRuns in lib/lineup.js).
 * @param {string[]} modelIds  one per column
 * @param {(i: number) => Promise<void>} runOne  starts column i
 * @param {(i: number) => void} [onQueued]  called for columns that must wait their turn
 * @returns {Promise<{note: string}>}  resolves when every column has finished
 */
export async function runColumns(modelIds, runOne, onQueued) {
  const plan = planRuns(modelIds, isLocalModelId);
  plan.queue.slice(1).forEach((i) => onQueued?.(i));
  // NEW CONCEPT – chaining promises: start with a finished promise, then add
  // "run the next column after the previous one is done" for each local column.
  const localChain = plan.queue.reduce((previous, i) => previous.then(() => runOne(i)), Promise.resolve());
  await Promise.all([...plan.together.map((i) => runOne(i)), localChain]);
  return plan;
}

/** Does this model run on this PC (through Ollama)? */
export function isLocalModelId(modelId) {
  return findModel(modelId)?.kind === "local";
}

/** The note shown while local models take turns ("" if nothing has to wait). */
export function runNote(modelIds) {
  return planRuns(modelIds, isLocalModelId).note;
}
