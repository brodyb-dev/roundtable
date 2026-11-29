// retired.js – models that companies are shutting down, and what replaces them.
// Pure data and functions, so they're tested.
//
// If someone saved a model that's about to stop working, Settings shows a note
// with the replacement and a one-click switch, instead of a failed answer later.
// Dates come from each company's own deprecations page, checked 2026-11-27:
//   OpenAI:    https://developers.openai.com/docs/deprecations
//   Anthropic: https://platform.claude.com/docs/en/about-claude/model-deprecations
//   Google:    https://aistudio.google.com/docs/deprecations
//
// Keys are Roundtable model ids: "api:<service>/<model>" for "Add an AI" models,
// the plain id for built-in ones (Claude).

export const RETIRED = {
  // OpenAI picture models, 2026-12-01 (used by "Make a picture")
  "image:openai/gpt-image-1-mini": { date: "2026-12-01", replacement: "image:openai/gpt-image-2.6-flare" },
  "image:openai/gpt-image-1.5": { date: "2026-12-01", replacement: "image:openai/gpt-image-2.6-flare" },
  // OpenAI, 2026-12-11
  "api:openai/gpt-5": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-sol" },
  "api:openai/gpt-5-2025-08-07": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-sol" },
  "api:openai/gpt-5-mini": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-terra" },
  "api:openai/gpt-5-mini-2025-08-07": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-terra" },
  "api:openai/gpt-5-nano": { date: "2026-12-11", replacement: "api:openai/gpt-6-luna" },
  "api:openai/gpt-5-nano-2025-08-07": { date: "2026-12-11", replacement: "api:openai/gpt-6-luna" },
  "api:openai/gpt-5-pro": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-sol" },
  "api:openai/gpt-5-pro-2025-10-06": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-sol" },
  "api:openai/o3": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-sol" },
  "api:openai/o3-2025-04-16": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-sol" },
  "api:openai/o3-pro": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-sol" },
  "api:openai/o3-pro-2025-06-10": { date: "2026-12-11", replacement: "api:openai/gpt-6.1-sol" },
  // OpenAI, 2027-01-14 (dated snapshots only)
  "api:openai/gpt-4o-2024-08-06": { date: "2027-01-14", replacement: "api:openai/gpt-6-luna" },
  "api:openai/gpt-4o-2024-11-20": { date: "2027-01-14", replacement: "api:openai/gpt-6-luna" },
  "api:openai/gpt-4o-mini-2024-07-18": { date: "2027-01-14", replacement: "api:openai/gpt-6-luna" },
  "api:openai/gpt-4.1-2025-04-14": { date: "2027-01-14", replacement: "api:openai/gpt-6-luna" },
  "api:openai/gpt-4.1-mini-2025-04-14": { date: "2027-01-14", replacement: "api:openai/gpt-6-luna" },
  // Google: these keep answering after 2026-12-01, but from a newer model at its price.
  "api:gemini/gemini-2.5-pro": { date: "2026-12-01", replacement: "api:gemini/gemini-3.8-flash", rerouted: true },
  "api:gemini/gemini-2.5-flash": { date: "2026-12-01", replacement: "api:gemini/gemini-3.5-flash-lite", rerouted: true },
  "api:gemini/gemini-omni-1.1-flash": { date: "2026-12-03", replacement: "api:gemini/gemini-omni-1.2-flash", rerouted: true },
  // Anthropic
  "claude-sonnet-4-5": { date: "2026-11-30", replacement: "claude-sonnet-5-5" },
  "claude-sonnet-4-5-20250929": { date: "2026-11-30", replacement: "claude-sonnet-5-5" },
  "claude-opus-4-5": { date: "2027-01-22", replacement: "claude-opus-5-5" },
  "claude-opus-4-5-20251101": { date: "2027-01-22", replacement: "claude-opus-5-5" },
};

/** Days from `today` to the date "YYYY-MM-DD" (negative once it has passed). */
function daysUntil(date, today) {
  const [y, m, d] = date.split("-").map(Number);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((new Date(y, m - 1, d) - start) / 86400000);
}

/**
 * Is this model being retired? Returns null, or
 * { id, date, replacement, rerouted, days, passed, text }.
 * `text` is the plain-English note shown in Settings.
 */
export function retiredInfo(id, today = new Date()) {
  const r = RETIRED[id];
  if (!r) return null;
  const days = daysUntil(r.date, today);
  const passed = days <= 0;
  const name = id.replace(/^(api|image):[a-z0-9]+\//, "");
  const next = r.replacement.replace(/^(api|image):[a-z0-9]+\//, "");
  const when = new Date(`${r.date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const text = r.rerouted
    ? passed
      ? `${name} now answers with ${next}, at ${next}'s price.`
      : `From ${when}, ${name} will answer with ${next}, at ${next}'s price.`
    : passed
      ? `${name} stopped working on ${when}. Switch to ${next}.`
      : `${name} stops working on ${when} (in ${days} ${days === 1 ? "day" : "days"}). ${next} replaces it.`;
  return { id, ...r, rerouted: Boolean(r.rerouted), days, passed, text };
}

/** Pure: every saved model id (from a list) that is being retired, soonest first. */
export function retiringModels(ids, today = new Date()) {
  return [...new Set(ids)]
    .map((id) => retiredInfo(id, today))
    .filter(Boolean)
    .sort((a, b) => a.days - b.days);
}

/**
 * Pure: settings with one model id swapped for another everywhere it's saved
 * (added models, the default, compare picks, the judge, think-first, hidden, price overrides).
 * Returns only the changed fields.
 */
export function swapModelInSettings(settings, fromId, toId) {
  const out = {};
  const m = /^api:([a-z0-9]+)\/(.+)$/.exec(toId);
  const from = /^api:([a-z0-9]+)\/(.+)$/.exec(fromId);
  if (from && m) {
    const list = (settings.addedModels ?? []).filter((a) => !(a.provider === from[1] && a.model === from[2]));
    if (!list.some((a) => a.provider === m[1] && a.model === m[2])) list.push({ provider: m[1], model: m[2] });
    out.addedModels = list;
  }
  if (settings.defaultModelId === fromId) out.defaultModelId = toId;
  if (settings.judgeModelId === fromId) out.judgeModelId = toId;
  if ((settings.compareModelIds ?? []).includes(fromId)) {
    out.compareModelIds = [...new Set(settings.compareModelIds.map((x) => (x === fromId ? toId : x)))];
  }
  // Per-model settings: "think first" moves to the new model; the old one leaves the hidden list
  // (you're switching to its replacement, which stays visible); an old price override is dropped,
  // because the new model has its own price.
  if (settings.thinkModels && fromId in settings.thinkModels) {
    const { [fromId]: think, ...rest } = settings.thinkModels;
    out.thinkModels = think ? { ...rest, [toId]: true } : rest;
  }
  if ((settings.hiddenModels ?? []).includes(fromId)) out.hiddenModels = settings.hiddenModels.filter((x) => x !== fromId && x !== toId);
  const priceKeys = [fromId, from?.[2]].filter(Boolean);
  if (priceKeys.some((k) => k in (settings.priceOverrides ?? {}))) {
    out.priceOverrides = Object.fromEntries(Object.entries(settings.priceOverrides).filter(([k]) => !priceKeys.includes(k)));
  }
  return out;
}

/** Pure: every model id the app has saved in settings and agents (where a retired one can hide). */
export function savedModelIds(settings = {}, personas = []) {
  return [
    ...(settings.addedModels ?? []).map((a) => `api:${a.provider}/${a.model}`),
    settings.defaultModelId,
    settings.judgeModelId,
    ...(settings.compareModelIds ?? []),
    ...personas.map((p) => p.modelId),
  ].filter(Boolean);
}

/** Pure: a project's seats with one model swapped. Returns null when nothing changes. */
export function swapModelInSeats(seats, fromId, toId) {
  if (!(seats ?? []).some((s) => s.modelId === fromId)) return null;
  return seats.map((s) => (s.modelId === fromId ? { ...s, modelId: toId } : s));
}
