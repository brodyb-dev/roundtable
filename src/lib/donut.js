// donut.js – pure math for the Usage pie chart (tested).
// Up to 7 AIs get their own slice; the rest are added up as "Other".
// Colors follow the AI, not its rank: `colorOrder` (all AIs sorted by tokens)
// decides which color each one gets, so switching metrics never repaints them.

import { modelLabel } from "./providers/index.js";

export const MAX_SLICES = 7;
const COLORS = ["--series-1", "--series-2", "--series-3", "--series-4", "--series-5", "--series-6", "--series-7"];

/**
 * @param {object[]} rows  per-model usage rows ({modelId, ...})
 * @param {(row) => number} valueOf  e.g. tokens, answers or cost
 * @param {string[]} colorOrder  model ids in color order
 * @returns {{modelId: string|null, label: string, value: number, pct: number, color: string}[]}
 */
export function donutSlices(rows, valueOf, colorOrder, labelOf = modelLabel) {
  const colorFor = new Map(colorOrder.slice(0, MAX_SLICES).map((id, i) => [id, COLORS[i]]));
  const withValue = rows.map((r) => ({ modelId: r.modelId, value: valueOf(r) || 0 })).filter((r) => r.value > 0);
  const total = withValue.reduce((s, r) => s + r.value, 0);
  if (!total) return [];
  // AIs that own a color get their own slice; everyone else goes in "Other".
  const own = withValue.filter((r) => colorFor.has(r.modelId)).sort((a, b) => b.value - a.value);
  const otherValue = withValue.filter((r) => !colorFor.has(r.modelId)).reduce((s, r) => s + r.value, 0);
  const slices = own.map((r) => ({ modelId: r.modelId, label: labelOf(r.modelId), value: r.value, color: colorFor.get(r.modelId) }));
  if (otherValue) slices.push({ modelId: null, label: "Other", value: otherValue, color: "--series-other" });
  return slices.map((s) => ({ ...s, pct: Math.round((s.value / total) * 100) }));
}
