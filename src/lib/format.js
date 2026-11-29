// format.js – small helpers that turn numbers into the short text shown in the UI.

import { formatUsd } from "./costs.js";

/** "1.2 s" for durations. */
export function formatSeconds(ms) {
  return `${(ms / 1000).toFixed(1)} s`;
}

/** "4,200" with thousands separators. */
export function formatCount(n) {
  return Math.round(n).toLocaleString("en-US");
}

/** "950", "12.4k", "717k", "1.2M": a big count in a few characters (the full number goes in a tooltip). */
export function shortCount(n) {
  const v = Math.round(n);
  if (Math.abs(v) < 10_000) return v.toLocaleString("en-US");
  if (Math.abs(v) < 99_950) return `${(v / 1000).toFixed(1)}k`; // 99,950 would round to "100.0k"
  if (Math.abs(v) < 999_500) return `${Math.round(v / 1000)}k`; // 999,500 would round to "1000k"
  return `${(v / 1_000_000).toFixed(1)}M`;
}

/** "Free", "$0.002", or "Cost unknown". */
export function formatCost(costUsd) {
  if (costUsd === null || costUsd === undefined) return "Cost unknown";
  if (costUsd === 0) return "Free";
  return formatUsd(costUsd, { precise: true });
}

/**
 * The line under an answer.
 * Normal:          "1.2 s · 84 tokens · Free"
 * Token meter on:  "1.2 s · 312 in / 840 out · about $0.003"
 * @param {{ms, inputTokens, outputTokens, costUsd}} stats
 */
export function formatStats(stats, { tokenMeter = false } = {}) {
  const parts = [formatSeconds(stats.ms)];
  if (stats.subscription) {
    // Subscription apps: no per-question price, it counts toward the plan's limits.
    parts.push(`about ${formatCount(stats.outputTokens)} tokens`, "Your plan (no extra cost)");
    return parts.join(" · ");
  }
  if (tokenMeter) {
    const cost = stats.costUsd ? `about ${formatCost(stats.costUsd)}` : formatCost(stats.costUsd);
    parts.push(`${formatCount(stats.inputTokens)} in / ${formatCount(stats.outputTokens)} out`, cost);
  } else {
    parts.push(`${formatCount(stats.outputTokens)} tokens`, formatCost(stats.costUsd));
  }
  return parts.join(" · ");
}

/** Show an API key without revealing it: "sk-....9f2a". */
export function maskKey(key) {
  const k = (key ?? "").trim();
  if (k.length <= 8) return "....";
  return `${k.slice(0, 3)}....${k.slice(-4)}`;
}
