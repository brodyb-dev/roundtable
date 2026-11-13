// discussion.js – the Roundtable discussion (idea from AI Hub v0.2's
// "Follow-up round" and "Combine"). Pure functions, so they're tested.
//
// After a question has answers, the chosen AIs take turns, one at a time.
// Each sees your question plus every answer so far, then adds to it.
// You pick the speaking order, how many rounds (1-5), and optionally one AI
// to combine everything into a final answer.
// The whole discussion is also saved as a Markdown file (see actions).

import { messageText } from "./files.js";
import { formatUsd } from "./costs.js";

/** The most rounds the dialog offers. */
export const MAX_ROUNDS = 5;

/** Guess used for the cost estimate: each new turn is about this many tokens long. */
export const TURN_TOKENS = 300;

/** The latest question in a chat and every answer given to it since. */
export function currentThread(messages) {
  const qi = messages.findLastIndex((m) => m.role === "user" && !m.reworkOf);
  if (qi === -1) return null;
  const answers = messages.slice(qi + 1).filter((m) => m.role === "assistant" && !m.error && m.content);
  return { questionIndex: qi, question: messages[qi], answers };
}

/** "Claude (your plan) · Software engineer · round 2" */
export function speakerName(msg, labelOf, agentName = () => null) {
  const parts = [labelOf(msg.servedBy ?? msg.modelId)];
  const agent = msg.agentId ? agentName(msg.agentId) : null;
  if (agent) parts.push(agent);
  if (msg.summary) parts.push("summary");
  else if (msg.round) parts.push(`round ${msg.round}`);
  return parts.join(" · ");
}

/** The question and answers as text, for prompts. */
export function threadText(thread, labelOf, agentName) {
  const lines = [`The person asked:\n${messageText(thread.question).trim()}`];
  for (const a of thread.answers) lines.push(`Answer from ${speakerName(a, labelOf, agentName)}:\n${a.content.trim()}`);
  return lines.join("\n\n");
}

/** What one AI is asked on its turn. */
export function turnPrompt({ thread, me, others, round, rounds, filePath, labelOf, agentName }) {
  const where = filePath ? `\nThe full discussion is also saved as a file at: ${filePath}\n` : "";
  return [
    `You are ${me}, taking part in a roundtable discussion with ${others.length ? others.join(", ") : "other AIs"}. This is round ${round} of ${rounds}.`,
    "Below is the person's question and every answer so far, in order.",
    where,
    threadText(thread, labelOf, agentName),
    "",
    "Your turn: read everything above, then reply. Build on good points, politely correct mistakes, " +
      "point out anything important that was missed, and say clearly where you agree or disagree. " +
      "Don't repeat what was already said. Keep it focused and fairly short.",
  ].join("\n");
}

/** What the chosen AI is asked when summarizing everything. */
export function summaryPrompt({ thread, filePath, labelOf, agentName }) {
  const where = filePath ? `\nThe full discussion is also saved as a file at: ${filePath}\n` : "";
  return [
    "Below is a person's question and the answers several AIs gave, including any roundtable discussion.",
    where,
    threadText(thread, labelOf, agentName),
    "",
    "Combine everything into one final answer for the person. Start with the best answer in plain words. " +
      "Then briefly list where the AIs agreed, where they disagreed (and who seems right), and anything still uncertain.",
  ].join("\n");
}

/** The whole chat as a Markdown file, with who said what. */
export function discussionMarkdown(chat, labelOf, agentName) {
  const lines = [`# ${chat.title}`, "", `_Roundtable discussion, saved ${new Date().toLocaleString()}_`, ""];
  for (const m of chat.messages) {
    if (m.error || !(m.content || m.images?.length)) continue;
    lines.push(m.role === "user" ? "## You" : `## ${speakerName(m, labelOf, agentName)}`, "", messageText(m).trim(), "");
  }
  return lines.join("\n");
}

/** One file per chat, so the same chat keeps updating its own file. */
export function discussionFileName(chat) {
  const base = (chat.title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "discussion"}-${chat.id}.md`;
}

// ---------------- Speaking order, rounds and the cost estimate ----------------

/** A whole number of rounds between 1 and MAX_ROUNDS (1 if the value is missing or odd). */
export function clampRounds(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 1;
  return Math.min(MAX_ROUNDS, Math.max(1, n));
}

/**
 * The speaking order for one round.
 * - random off: the order you chose, every round.
 * - random on: a fresh shuffle (the "Fisher-Yates" shuffle: walk from the end,
 *   swapping each item with a randomly chosen earlier one).
 * Always returns a NEW list, so the caller's list is never changed.
 * @param {string[]} ids     model ids in the chosen order
 * @param {boolean} random   shuffle for this round?
 * @param {() => number} [rng]  gives a number from 0 up to (not including) 1; tests pass their own
 */
export function orderForRound(ids, random = false, rng = Math.random) {
  const order = [...ids];
  if (!random) return order;
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]]; // swap two items
  }
  return order;
}

/**
 * A new list with the item at `index` moved one place up (step -1) or down (step 1).
 * Moving past either end returns the same order.
 */
export function moveItem(list, index, step) {
  const to = index + step;
  const copy = [...list];
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) return copy;
  [copy[index], copy[to]] = [copy[to], copy[index]];
  return copy;
}

/**
 * The rows of the "who takes part" list when the dialog opens.
 * Ticked first, in speaking order: the order saved last time, otherwise the
 * AIs that already answered. Then every other usable AI, unticked.
 * @param {string[]} usableIds    AIs that can answer right now
 * @param {string[]} [savedOrder] the order remembered from last time
 * @param {string[]} [answeredIds] AIs that already answered this question
 * @returns {{id: string, checked: boolean}[]}
 */
export function initialSpeakers(usableIds, savedOrder = [], answeredIds = []) {
  const usable = new Set(usableIds);
  // `new Set` drops repeats but keeps the order things were first seen in.
  const keep = (ids) => [...new Set((ids ?? []).filter((id) => usable.has(id)))];
  const saved = keep(savedOrder);
  const ticked = saved.length ? saved : keep(answeredIds);
  return [...ticked.map((id) => ({ id, checked: true })), ...usableIds.filter((id) => !ticked.includes(id)).map((id) => ({ id, checked: false }))];
}

/**
 * A rough cost for a discussion, worked out BEFORE anything is sent.
 * Each turn reads the thread so far plus about TURN_TOKENS for every turn
 * added before it, and writes about TURN_TOKENS.
 * @param {object} p
 * @param {number} p.threadTokens      tokens in the question and the answers so far
 * @param {string[]} p.speakerIds      who takes part, in order ([] when only combining)
 * @param {number} p.rounds            how many rounds (0 when only combining)
 * @param {string|null} [p.summarizerId]  the AI that writes the final answer, if any
 * @param {(id: string) => ({input: number, output: number, subscription?: boolean} | null)} p.priceOf
 *        price per million tokens, or null if unknown (priceFor in pricing.js)
 * @param {(id: string) => boolean} p.isLocal  does this AI run on this PC?
 * @returns {{turns: number, pricedTurns: number, costUsd: number, allLocal: boolean, planIds: string[], unknownIds: string[]}}
 */
export function estimateDiscussionCost({ threadTokens, speakerIds, rounds, summarizerId = null, priceOf, isLocal }) {
  const turnIds = []; // one entry per turn, in the order they'd run
  for (let round = 1; round <= rounds; round++) turnIds.push(...speakerIds);
  if (summarizerId) turnIds.push(summarizerId);
  // Each turn reads the thread plus every turn added before it.
  const turns = turnIds.map((id, earlierTurns) => ({ modelId: id, inputTokens: threadTokens + earlierTurns * TURN_TOKENS, outputTokens: TURN_TOKENS }));
  return estimateTurnsCost(turns, { priceOf, isLocal });
}

/**
 * The cost of any list of AI calls, worked out BEFORE anything is sent.
 * Shared by the discussion dialog and the Agent desk's plan card.
 * @param {{modelId: string, inputTokens: number, outputTokens: number, label?: string}[]} turns  one entry per call, in order
 * @param {object} p
 * @param {(id: string) => ({input: number, output: number, subscription?: boolean} | null)} p.priceOf
 * @param {(id: string) => boolean} p.isLocal
 * @returns {{turns: number, pricedTurns: number, costUsd: number, allLocal: boolean, planIds: string[], unknownIds: string[],
 *            calls: {label: string, modelId: string, costUsd: number|null, type: "local"|"plan"|"priced"|"unknown"}[]}}
 *          calls: the same estimate, one row per call (for the board in Chat's cost bar)
 */
export function estimateTurnsCost(turns, { priceOf, isLocal }) {
  let costUsd = 0;
  let pricedTurns = 0; // turns by AIs that charge per use and have a known price
  const planIds = new Set();
  const unknownIds = new Set();
  const calls = [];
  for (const turn of turns) {
    const id = turn.modelId;
    const call = { label: turn.label ?? id, modelId: id, costUsd: 0, type: "local", ...(turn.possible ? { possible: true } : {}) };
    calls.push(call);
    if (isLocal(id)) continue; // free
    const price = priceOf(id);
    if (!price) {
      unknownIds.add(id);
      Object.assign(call, { costUsd: null, type: "unknown" });
      continue;
    }
    if (price.subscription) {
      planIds.add(id);
      call.type = "plan";
      continue;
    }
    call.costUsd = (turn.inputTokens * price.input + turn.outputTokens * price.output) / 1_000_000;
    call.type = "priced";
    costUsd += call.costUsd;
    pricedTurns++;
  }
  return {
    turns: turns.length,
    pricedTurns,
    costUsd,
    allLocal: turns.length > 0 && turns.every((t) => isLocal(t.modelId)),
    planIds: [...planIds],
    unknownIds: [...unknownIds],
    calls,
  };
}

/**
 * The cost line shown before anything runs, built from an estimate above.
 * @param {ReturnType<typeof estimateTurnsCost>} estimate
 * @param {(id: string) => string} [labelOf]  display name for a model id
 * @param {{noun?: [string, string]}} [opts]  what one call is called, singular and plural
 */
export function costLine(estimate, labelOf = (id) => id, { noun = ["turn", "turns"] } = {}) {
  if (!estimate.turns) return "Cost: nothing to run yet.";
  if (estimate.allLocal) return "Cost: Free. Every AI picked runs on this PC.";
  const parts = [];
  if (estimate.pricedTurns) {
    // A possible call (the Team's feedback loop) only happens if a reviewing step asks for changes.
    const possible = estimate.calls?.filter((c) => c.possible).length ?? 0;
    const sure = estimate.turns - possible;
    const turns = `${sure} ${sure === 1 ? noun[0] : noun[1]}${possible ? ` (+${possible} ${possible === 1 ? "call" : "calls"} only if the Reviewer asks for changes)` : ""}`;
    parts.push(`Estimated cost: ${possible ? "up to" : "about"} ${formatUsd(estimate.costUsd, { precise: true })} for ${turns}. The real cost depends on how long the answers are.`);
  }
  for (const id of estimate.planIds) parts.push(`${labelOf(id)} uses your plan: no extra charge, but it counts toward your limits.`);
  for (const id of estimate.unknownIds) parts.push(`Cost unknown for ${labelOf(id)}. Set its price in Settings > Pricing.`);
  return parts.join(" ");
}
