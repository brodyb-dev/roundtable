// ticker.js – what the top-right ticker cycles through: this month's spend
// per AI, then the total. Pure (no screen code), so it's tested.
//
// It only says what Roundtable knows for sure: spend comes from the Usage log
// (every send() call writes one record), plan percentages only when the
// subscription app itself reported them.

import { formatUsd } from "./costs.js";

/**
 * The ticker's lines, in order:
 *   1. each cloud API model with spend this month, most spent first ("DeepSeek V4.1 Flash: $0.002 so far")
 *   2. each subscription model: its % ring when the app reported one, else "Claude: Pro/Max plan"
 *   3. each model on this PC used this month ("Qwen3 8B: $0.00 (Local)")
 *   4. always last: "Total this month: $0.004"
 * @param {object} p
 * @param {{modelId: string, costUsd: number, answers: number}[]} p.monthRows  perModel(filterPeriod(events, "month"))
 * @param {object[]} p.models  the models that can answer (state.models); subscription ones have `subscription`, `tool`, `service`, `plan`
 * @param {Record<string, {pct?: number, window?: string}>} p.usage  plan use reported by the subscription apps
 * @param {number} p.monthTotal  dollars spent this month
 * @param {(id: string) => string} p.labelOf  a model's display name
 * @param {(id: string) => boolean} p.isLocal  does this model run on this PC?
 * @param {(tool: string) => string|null} [p.colorOf]  a subscription app's brand color (for the ring)
 * @returns {{text: string, label?: string, pct?: number, name?: string, color?: string|null}[]}
 */
export function tickerLines({ monthRows = [], models = [], usage = {}, monthTotal = 0, labelOf = (id) => id, isLocal = () => false, colorOf = () => null }) {
  const lines = [];
  const money = (usd) => formatUsd(usd, { precise: true });

  // 1. Cloud API models that cost something this month (perModel already sorts by spend).
  for (const row of monthRows) {
    if (isLocal(row.modelId) || row.modelId.startsWith("sub:") || !(row.costUsd > 0)) continue;
    lines.push({ text: `${labelOf(row.modelId)}: ${money(row.costUsd)} so far` });
  }

  // 2. Subscription plans (no per-question price).
  for (const m of models.filter((x) => x.subscription && !x.disabled)) {
    const pct = usage[m.tool]?.pct;
    if (typeof pct === "number") {
      const win = (usage[m.tool].window ?? "").replace("_", "-");
      lines.push({ pct, name: m.service, color: colorOf(m.tool), text: `${pct}%`, label: `${m.service} plan: ${pct}% of your ${win || "current"} limit used` });
    } else {
      lines.push({ text: `${m.service}: ${m.plan}` });
    }
  }

  // 3. Models on this PC that answered this month: always free.
  for (const row of monthRows) {
    if (isLocal(row.modelId)) lines.push({ text: `${labelOf(row.modelId)}: $0.00 (Local)` });
  }

  // 4. The total, always last.
  lines.push({ text: `Total this month: ${money(monthTotal)}` });
  return lines;
}

/** What the ticker shows when the computer asks for less motion: only the total (the last line). */
export function reducedMotionLines(lines) {
  return lines.slice(-1);
}

/** How long each line stays, in milliseconds. */
export const TICKER_MS = 3500;
