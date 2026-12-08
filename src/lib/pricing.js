// pricing.js – how much an answer cost.
//
// Prices are US dollars per 1 million tokens (a token is roughly ¾ of a word).
// "input" = what you sent (your question + chat history + persona),
// "output" = what the model wrote back.
// Users can override any price in Settings (settings.priceOverrides) if a
// provider changes its prices.

import { contentText } from "./providers/vision.js";

export const PRICES = {
  "claude-fable-5-2": { input: 8, output: 40 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  // From https://api-docs.deepseek.com/quick_start/pricing (2026-11-11), peak-hour prices
  // (off-peak is half), cache-miss input. Marked "est." because the real price depends on the hour.
  "deepseek-chat": { input: 0.3, output: 1.2, estimate: true }, // sent as deepseek-flash
  "deepseek-v4-pro": { input: 1.32, output: 3.96, estimate: true },
  // From https://developers.openai.com/api/docs/pricing (2026-11-27), for the API key route.
  "api:openai/gpt-6.2-astra": { input: 8, output: 40 },
  "api:openai/gpt-6.2-sol": { input: 2, output: 10 },
  "api:openai/gpt-6-astra": { input: 10, output: 50 },
  "api:openai/gpt-6.1-sol": { input: 2, output: 10 },
  "api:openai/gpt-6.1-terra": { input: 1, output: 5 },
  "api:openai/gpt-6-luna": { input: 0.1, output: 0.5 },
  // From https://ai.google.dev/gemini-api/docs/pricing (2026-12-01), paid tier (USD per 1M tokens).
  "api:gemini/gemini-4-argon": { input: 4, output: 20 },
  "api:gemini/gemini-4-carbon": { input: 4, output: 20 },
  "api:gemini/gemini-4-neon": { input: 3, output: 15 },
  "api:gemini/gemini-4-hydrogen": { input: 1.5, output: 7.5 },
  "api:gemini/gemini-3.8-flash": { input: 0.75, output: 3.75 },
  "api:gemini/gemini-3.6-flash": { input: 0.75, output: 3.75 },
  "api:gemini/gemini-3.5-flash-lite": { input: 0.3, output: 2.5 },
  "api:gemini/gemini-3.1-flash-lite": { input: 0.25, output: 1.5 },
  "api:gemini/gemini-3.1-pro": { input: 2, output: 12 },
  "api:gemini/gemini-3.1-pro-preview": { input: 2, output: 12 },
  "api:gemini/gemini-2.5-pro": { input: 1.25, output: 10 },
  "api:gemini/gemini-2.5-flash": { input: 0.3, output: 2.5 },
  "api:gemini/gemini-2.5-flash-lite": { input: 0.1, output: 0.4 },
};

/** When the built-in prices above were last checked (shown in Settings > Pricing). */
export const PRICES_UPDATED = "2026-12-01";

/**
 * Rough token count: about 4 characters per token for English text.
 * Also accepts a list of content parts; only their text is counted (never a picture's base64).
 */
export function estimateTokens(text) {
  return Math.ceil(contentText(text ?? "").length / 4);
}

/** Models that run on this PC and are always free: Ollama ("ollama:..."), LM Studio ("api:lmstudio/...") and Jan ("api:jan/..."). */
export function isLocalModel(modelId) {
  const id = String(modelId ?? ""); // a missing id is simply not local (no crash)
  return id.startsWith("ollama:") || id.startsWith("api:lmstudio/") || id.startsWith("api:jan/");
}

/**
 * The price used for a model, after applying any user overrides.
 * @returns {{input: number, output: number, estimate?: boolean} | null}  null if unknown
 */
export function priceFor(modelId, overrides = {}) {
  modelId = String(modelId ?? "");
  if (isLocalModel(modelId)) return { input: 0, output: 0 }; // Ollama and LM Studio run on this PC
  if (modelId.startsWith("sub:")) return { input: 0, output: 0, subscription: true }; // covered by the user's plan
  const base = PRICES[modelId];
  const override = overrides?.[modelId];
  if (!base && !override) return null;
  // If the user typed their own price, it's no longer our estimate.
  return override ? { ...base, ...override, estimate: false } : base;
}

/**
 * Prompt-cache prices, as a share of the normal input price (checked 2026-12-01 against the
 * audit in docs/audit-2026-11-30 and Gemini API pricing): input tokens a service read from its cache cost less, and
 * Claude charges a little extra to write the cache. Services not listed get no discount,
 * so a cached token is never priced lower than we can vouch for.
 * @returns {{read: number, write: number}}
 */
export function cacheRates(modelId) {
  const id = String(modelId ?? "");
  if (id.startsWith("claude-")) return { read: 0.1, write: 1.25 };
  if (id.startsWith("deepseek-")) return { read: 0.1, write: 1 };
  if (id.startsWith("api:openai/")) return { read: 0.5, write: 1 };
  if (id.startsWith("api:gemini/")) return { read: 0.1, write: 1 };
  return { read: 1, write: 1 };
}

/** Pure: the input tokens split into fresh, cache-read and cache-write (never negative, never more than the total). */
function splitInput(inputTokens, { cacheReadTokens = 0, cacheWriteTokens = 0 } = {}) {
  const total = Math.max(0, Number(inputTokens) || 0);
  const read = Math.min(total, Math.max(0, Number(cacheReadTokens) || 0));
  const write = Math.min(total - read, Math.max(0, Number(cacheWriteTokens) || 0));
  return { fresh: total - read - write, read, write };
}

/**
 * Cost in US dollars for one answer.
 * @example costFor("claude-opus-5-5", 1000, 1000) -> 0.024
 * @param {{cacheReadTokens?: number, cacheWriteTokens?: number}} [cache]  how many of the
 *        input tokens came from / went into the service's prompt cache (see cacheRates)
 * @returns {number | null}  null if we don't know the model's price
 */
export function costFor(modelId, inputTokens, outputTokens, overrides = {}, cache = {}) {
  const price = priceFor(modelId, overrides);
  if (!price) return null;
  const rates = cacheRates(modelId);
  const { fresh, read, write } = splitInput(inputTokens, cache);
  const inputUnits = fresh + read * rates.read + write * rates.write;
  return (inputUnits * price.input + (Number(outputTokens) || 0) * price.output) / 1_000_000;
}

/**
 * What the prompt cache saved on one answer, in dollars (the price without the cache minus the price with it).
 * Can be a little below 0 on a call that only wrote Claude's cache. 0 when the price is unknown.
 */
export function promptCacheSaving(modelId, inputTokens, overrides = {}, cache = {}) {
  const full = costFor(modelId, inputTokens, 0, overrides);
  const withCache = costFor(modelId, inputTokens, 0, overrides, cache);
  return full == null || withCache == null ? 0 : full - withCache;
}

/**
 * Estimate for an answer stopped early. Paid APIs still charge for the
 * words written before Stop, but we never got token counts, so we guess
 * from the text (about 4 characters per token).
 * @returns {{inTok: number, outTok: number, costUsd: number}}
 */
export function estimateStoppedCost(modelId, messages, system, partialText, overrides = {}) {
  const prompt = [system ?? "", ...messages.map((m) => contentText(m.content))].join("\n");
  const inTok = estimateTokens(prompt);
  const outTok = estimateTokens(partialText);
  return { inTok, outTok, costUsd: costFor(modelId, inTok, outTok, overrides) ?? 0 };
}
