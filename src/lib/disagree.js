// disagree.js – build the "Where do they disagree?" request.
//
// After 2 or more models answer the same question, a judge model (the user
// picks which) reads all the answers and writes three short sections. The
// answers are labeled "Answer A/B/C", not by model name, so the judge can't
// favor its own family of models.

import { letterFor } from "./lineup.js";

export const SECTIONS = ["They agree on", "They disagree on", "Worth double-checking"];

const SYSTEM = `You compare answers from different AI models for a reader who is new to AI.
Write in plain English. Be brief: short bullet points, no more than 5 per section.
Use exactly these three headings, in this order:
## ${SECTIONS[0]}
## ${SECTIONS[1]}
## ${SECTIONS[2]}
Under "${SECTIONS[1]}", say which answer said what (for example "A says..., B says...").
Under "${SECTIONS[2]}", list facts, numbers or claims the reader should verify elsewhere.
If a section has nothing, write "Nothing important."`;

/**
 * Build the judge request.
 * @param {string} question  the user's original question
 * @param {(string|{letter: string, text: string})[]} answers 2 or more answers in display order.
 *        Plain strings are labeled A, B, C; objects keep their own letter
 *        (so if only columns A and C finished, they stay "A" and "C").
 * @param {{max?: number}} [options]  the most answers allowed. It's 3 unless the
 *        caller says otherwise; Compare passes its own limit (6).
 * @returns {{system: string, messages: {role: "user", content: string}[]}}
 */
export function buildDisagreePrompt(question, answers, { max = 3 } = {}) {
  if (!Array.isArray(answers) || answers.length < 2 || answers.length > max) {
    throw new Error(max === 3 ? "Compare needs 2 or 3 answers." : `Compare needs 2 to ${max} answers.`);
  }
  const blocks = answers
    .map((a, i) => (typeof a === "string" ? { letter: letterFor(i), text: a } : a))
    .map((a) => `### Answer ${a.letter}\n${a.text.trim()}`)
    .join("\n\n");
  const content = `Question:\n${question.trim()}\n\n${blocks}\n\nCompare these answers.`;
  return { system: SYSTEM, messages: [{ role: "user", content }] };
}

/**
 * Split the judge's reply into three lists of bullet points.
 * Models don't always follow the format exactly, so this is forgiving:
 * headings may use #, ##, **bold** or a trailing colon, in any letter case.
 * @returns {{agree: string[], differ: string[], check: string[]}}
 */
export function parseDisagreeOutput(text) {
  const result = { agree: [], differ: [], check: [] };
  const keys = { [SECTIONS[0].toLowerCase()]: "agree", [SECTIONS[1].toLowerCase()]: "differ", [SECTIONS[2].toLowerCase()]: "check" };
  let current = null;
  for (const rawLine of (text ?? "").split(/\r?\n/)) {
    // Strip heading marks and bold stars to see if this line is a heading.
    const plain = rawLine.replace(/^#+\s*/, "").replace(/\*\*/g, "").replace(/:\s*$/, "").trim().toLowerCase();
    if (keys[plain]) {
      current = keys[plain];
      continue;
    }
    const bullet = rawLine.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    const item = (bullet ? bullet[1] : rawLine).trim();
    if (!current || !item || /^nothing important\.?$/i.test(item)) continue;
    result[current].push(item);
  }
  return result;
}

/**
 * The judge to use. Rule: never start a paid cloud call unless the user
 * picked a cloud judge themselves.
 * 1. The user's own earlier choice (savedId), if it can still answer.
 * 2. Otherwise a local model (free). If any answer came from a local model,
 *    prefer that same model.
 * 3. Otherwise null: the panel asks the user to pick one.
 * @param {{id: string, kind: string, disabled?: boolean}[]} models
 * @param {string|null} savedId       the judge the user picked before
 * @param {string[]} [answerModelIds] the models whose answers are compared
 */
export function pickJudgeModel(models, savedId, answerModelIds = []) {
  const usable = models.filter((m) => !m.disabled);
  if (savedId && usable.some((m) => m.id === savedId)) return savedId;
  const local = usable.filter((m) => m.kind === "local");
  const fromAnswers = local.find((m) => answerModelIds.includes(m.id));
  return (fromAnswers ?? local[0])?.id ?? null;
}
