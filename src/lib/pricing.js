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
};

/** When the built-in prices above were last checked (shown in Settings > Pricing). */
export const PRICES_UPDATED = "2026-11-27";

/**
 * Rough token count: about 4 characters per token for English text.
 * Also accepts a list of content parts; only their text is counted (never a picture's base64).
 */
export function estimateTokens(text) {
  return Math.ceil(contentText(text ?? "").length / 4);
}

/** Local Ollama model ids start with "ollama:" and are always free. */
export function isLocalModel(modelId) {
  return modelId.startsWith("ollama:");
}

/**
 * The price used for a model, after applying any user overrides.
 * @returns {{input: number, output: number, estimate?: boolean} | null}  null if unknown
 */
export function priceFor(modelId, overrides = {}) {
  if (isLocalModel(modelId)) return { input: 0, output: 0 };
  if (modelId.startsWith("sub:")) return { input: 0, output: 0, subscription: true }; // covered by the user's plan
  if (modelId.startsWith("api:lmstudio/")) return { input: 0, output: 0 }; // runs on this PC
  const base = PRICES[modelId];
  const override = overrides[modelId];
  if (!base && !override) return null;
  // If the user typed their own price, it's no longer our estimate.
  return override ? { ...base, ...override, estimate: false } : base;
}

/**
 * Cost in US dollars for one answer.
 * @example costFor("claude-opus-5-5", 1000, 1000) -> 0.024
 * @returns {number | null}  null if we don't know the model's price
 */
export function costFor(modelId, inputTokens, outputTokens, overrides = {}) {
  const price = priceFor(modelId, overrides);
  if (!price) return null;
  return (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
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
