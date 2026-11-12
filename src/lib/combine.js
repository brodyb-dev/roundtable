// combine.js – build the "Combine answers" request (Compare screen).
//
// One AI, chosen by the person, reads every finished answer and writes a
// single final answer that keeps the best parts of each. This only ever runs
// after the person clicks "Combine now", and the cost is shown before that.
// Like the "Where do they disagree?" check, answers are labeled A, B, C
// instead of by model name, so the AI can't favor its own family.

import { costFor, estimateTokens } from "./pricing.js";
import { formatUsd } from "./costs.js";

const SYSTEM = `You merge several AI answers to the same question into one final answer for a reader who is new to AI.
Keep the best parts of each answer: the most accurate facts, the clearest explanation, and any working code.
Leave out repetition. If the answers contradict each other, pick the best-supported version and say in one short line what to double-check.
Write the final answer directly, in plain English. Do not mention "Answer A" or "Answer B", and do not describe how you merged them.`;

/**
 * Build the request.
 * @param {string} question  the person's original question
 * @param {{letter: string, text: string}[]} answers  2 or more finished answers
 * @param {{letter: string, label: string}[]} [hints]  the person's "Pick the best" choices,
 *        e.g. { letter: "B", label: "Most accurate" }
 * @returns {{system: string, messages: {role: "user", content: string}[]}}
 */
export function buildCombinePrompt(question, answers, hints = []) {
  if (!Array.isArray(answers) || answers.length < 2) {
    throw new Error("Combining needs at least 2 finished answers.");
  }
  const blocks = answers.map((a) => `### Answer ${a.letter}\n${(a.text ?? "").trim()}`).join("\n\n");
  // Only use hints that point at an answer we're actually sending.
  const letters = new Set(answers.map((a) => a.letter));
  const hintLines = hints.filter((hint) => letters.has(hint.letter)).map((hint) => `- Answer ${hint.letter} was picked as: ${hint.label}`);
  const hintBlock = hintLines.length ? `\n\nThe reader's own picks (use them as a guide to which parts to keep):\n${hintLines.join("\n")}` : "";
  const content = `Question:\n${(question ?? "").trim()}\n\n${blocks}${hintBlock}\n\nWrite the one final answer.`;
  return { system: SYSTEM, messages: [{ role: "user", content }] };
}

/**
 * Which model the "Combine with" picker starts on. Rule: start on a free
 * local model whenever there is one.
 * 1. The person's earlier choice, if it's a local model that can still answer.
 * 2. Otherwise a local model; one that took part in the comparison first.
 * 3. No local models at all: the person's earlier cloud choice, if any.
 * 4. Otherwise null: the person has to pick one.
 * (Whatever is chosen, nothing is sent until they click "Combine now".)
 * @param {{id: string, kind: string, disabled?: boolean}[]} models
 * @param {string|null} savedId           the model picked last time
 * @param {string[]} [answerModelIds]     the models whose answers are combined
 * @returns {string|null}
 */
export function pickCombineModel(models, savedId, answerModelIds = []) {
  const usable = models.filter((m) => !m.disabled);
  const local = usable.filter((m) => m.kind === "local");
  if (local.some((m) => m.id === savedId)) return savedId;
  if (local.length) return (local.find((m) => answerModelIds.includes(m.id)) ?? local[0]).id;
  return usable.some((m) => m.id === savedId) ? savedId : null;
}

/**
 * Rough cost of one combine request, before sending it.
 * Input = everything we send. Output = we assume the final answer is about as
 * long as the longest answer it merges.
 * @param {string} modelId
 * @param {{system: string, messages: {content: string}[]}} request  from buildCombinePrompt
 * @param {string[]} answerTexts
 * @param {object} [overrides]  the user's own prices (settings.priceOverrides)
 * @returns {{inTok: number, outTok: number, costUsd: number|null}}  costUsd is null if the price is unknown
 */
export function estimateCombineCost(modelId, request, answerTexts, overrides = {}) {
  const inTok = estimateTokens([request.system, ...request.messages.map((m) => m.content)].join("\n"));
  const outTok = Math.max(0, ...answerTexts.map((text) => estimateTokens(text)));
  return { inTok, outTok, costUsd: costFor(modelId, inTok, outTok, overrides) };
}

/**
 * The plain-English cost line shown before "Combine now".
 * @param {{kind: string, subscription?: boolean}} model
 * @param {number|null} costUsd  from estimateCombineCost
 */
export function combineCostText(model, costUsd) {
  if (model?.kind === "local") return "Free. It runs on your PC.";
  if (model?.subscription) return "No extra cost: it uses your plan, and counts toward your plan's limits.";
  if (costUsd === null || costUsd === undefined) {
    return "Cost unknown: Roundtable doesn't have a price for this model. Check the service's price list first, or pick a local model (free).";
  }
  if (costUsd === 0) return "Free.";
  return `About ${formatUsd(costUsd, { precise: true })} (an estimate). You only pay if you click Combine now.`;
}
