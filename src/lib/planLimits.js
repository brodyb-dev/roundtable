// planLimits.js – how much of a subscription plan's limit is used.
// Pure functions, so they're tested.
//
// Where the numbers come from (owner's honesty rule: official sources only):
// - Claude Code reports a "rate_limit_event" in its own output after answers
//   (parsed in providers/cli.js). It doesn't always include the percentage,
//   so the meter only shows when it does. Nothing is ever sent just to check.
// - The other apps don't report limits, so Roundtable says so, links to the
//   service's own usage page where we know it, and shows its own count of what
//   it sent this week ("sent from Roundtable only").

/** The service's own usage page, where we know it. */
export const PLAN_USAGE_PAGES = {
  "claude-code": "https://claude.ai/settings/usage",
};

const WINDOW_NAMES = { five_hour: "5-hour limit", seven_day: "Weekly limit", seven_day_opus: "Weekly Opus limit", seven_day_sonnet: "Weekly Sonnet limit" };

/** "Weekly limit" for "seven_day", or a readable version of an unknown window name. */
export function windowName(window) {
  return WINDOW_NAMES[window] ?? (window ? `${String(window).replace(/_/g, "-")} limit` : "Plan limit");
}

/**
 * "Weekly limit: 62% used, resets Mon 9 AM" from what Claude Code reported.
 * @param {{pct: number, resetsAt?: number, window?: string}|null} usage  resetsAt is in seconds (Unix time)
 * @returns {string|null}  null when nothing (or nothing current) was reported
 */
export function planMeterText(usage, now = new Date()) {
  if (!usage || typeof usage.pct !== "number") return null;
  if (usage.resetsAt && usage.resetsAt * 1000 <= now.getTime()) return null; // that window is over
  const parts = [`${windowName(usage.window)}: ${usage.pct}% used`];
  if (usage.resetsAt) {
    const at = new Date(usage.resetsAt * 1000);
    const day = at.toLocaleDateString("en-US", { weekday: "short" });
    const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: at.getMinutes() ? "2-digit" : undefined });
    parts.push(`resets ${day} ${time}`);
  }
  return parts.join(", ");
}

/**
 * Roundtable's own count of what it sent to one plan in the last 7 days.
 * @param {object[]} events  usage events (costs.js)
 * @param {string} tool      e.g. "claude-code"
 * @returns {{questions: number, tokens: number}}
 */
export function roundtableWeekCount(events, tool, now = new Date()) {
  const since = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  const id = `sub:${tool}`;
  let questions = 0;
  let tokens = 0;
  for (const e of events ?? []) {
    const modelId = e.servedBy ?? e.modelId ?? "";
    // Ids may have the reported model added: "sub:claude-code@claude-opus-5-5".
    if (modelId !== id && !modelId.startsWith(`${id}@`)) continue;
    if (new Date(e.at).getTime() < since || e.cached) continue;
    questions++;
    tokens += (e.inTok ?? 0) + (e.outTok ?? 0);
  }
  return { questions, tokens };
}
