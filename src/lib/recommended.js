// recommended.js – a short, plain-English list of models per service, and the
// "Which way should I connect?" choices for the big services.
// Pure data and functions, so they're tested.
//
// Model names come from each service's own docs. Checked 2026-11-27:
//   OpenAI:   https://developers.openai.com/api/docs/pricing
//   xAI:      https://docs.x.ai/docs/models
//   Gemini:   https://aistudio.google.com/docs/models
//   DeepSeek: https://api-docs.deepseek.com/quick_start/pricing (built in, see deepseek.js)
// A recommended model only shows if the service's live list really has it,
// so an outdated name here just disappears instead of breaking anything.

/** Tags, in the order they're shown. */
export const TAGS = ["Smartest", "Balanced", "Fast and cheap", "Small"];

/**
 * Per service: 3-4 chat models with a plain label, a short note, and the price
 * per million tokens (input/output, US dollars) when the docs give one.
 */
export const RECOMMENDED = {
  openai: [
    { model: "gpt-6.2-astra", tag: "Smartest", note: "OpenAI's most capable model (Nov 2026). Slower and costs the most.", price: { input: 8, output: 40 } },
    { model: "gpt-6.2-sol", tag: "Balanced", note: "Nearly as good for everyday questions, at a quarter of the price.", price: { input: 2, output: 10 } },
    { model: "gpt-6.1-terra", tag: "Fast and cheap", note: "Quick answers at a low price.", price: { input: 1, output: 5 } },
    { model: "gpt-6-luna", tag: "Small", note: "OpenAI's most efficient model. A fair match for local AIs.", price: { input: 0.1, output: 0.5 } },
  ],
  gemini: [
    { model: "gemini-3.8-flash", tag: "Smartest", note: "Google's newest and most intelligent Flash model (marked New, not yet Stable).", price: { input: 0.75, output: 3.75 } },
    { model: "gemini-3.6-flash", tag: "Balanced", note: "Stable, quick and good at most things.", price: { input: 0.75, output: 3.75 } },
    { model: "gemini-3.5-flash-lite", tag: "Fast and cheap", note: "Google's fastest, lowest-cost model in this line.", price: { input: 0.3, output: 2.5 } },
    { model: "gemini-3.1-flash-lite", tag: "Small", note: "A lighter model. A fair match for local AIs.", price: { input: 0.25, output: 1.5 } },
  ],
  grok: [
    { model: "grok-4.7", tag: "Smartest", note: "xAI's newest and most capable model." },
    { model: "grok-4.6", tag: "Balanced", note: "The previous version. Good at most things." },
  ],
};

/**
 * Model names that aren't for chatting: embeddings, speech, pictures,
 * moderation, search and similar. Hidden unless "Show all models" is on.
 */
const NOT_CHAT = /(embed|tts|whisper|transcri|speech|audio|realtime|dall-e|image|imagen|veo|moderation|rerank|guard|davinci|babbage|search|computer-use|sora|aqa|learnlm)/i;

/** Is this a model you can chat with? (Goes by its name only.) */
export function isChatModel(id) {
  return !NOT_CHAT.test(id ?? "");
}

/**
 * The recommended models a service really offers right now.
 * @param {string} providerId
 * @param {string[]} liveIds  the model names the service listed
 * @returns {{model: string, tag: string, note: string, price?: {input: number, output: number}}[]}
 */
export function recommendedFor(providerId, liveIds) {
  const live = new Set(liveIds ?? []);
  return (RECOMMENDED[providerId] ?? []).filter((r) => live.has(r.model));
}

/** "about 1.2¢ per typical answer" (500 tokens in, 500 out) from a price per million tokens. */
export function typicalAnswerCost(price) {
  if (!price) return null;
  const usd = (price.input * 500 + price.output * 500) / 1e6;
  if (usd < 0.001) return "well under a cent per typical answer";
  if (usd < 0.01) return `about ${(usd * 100).toFixed(1)}¢ per typical answer`;
  return `about ${Math.round(usd * 100)}¢ per typical answer`;
}

/**
 * "Which way should I connect?" One line each, plus "Pick this if…".
 * `way`: "plan" (a subscription app), "key" (pay per question), "free" (free tier, still a key).
 */
export const WAYS = {
  plan: {
    title: "Your plan",
    line: "Uses the monthly plan you already pay for. No extra cost per question, but plan limits apply.",
    pickIf: "Pick this if you already pay for it monthly.",
  },
  key: {
    title: "API key",
    line: "Pay per question (often a fraction of a cent). Works for anyone; needs a card on file with the company.",
    pickIf: "Pick this if you don't have a plan, or want to choose the exact model.",
  },
  free: {
    title: "Free tier",
    line: "A free API key with daily limits. Good for trying it out.",
    pickIf: "Pick this if you want to try it without paying.",
  },
};

/**
 * The big services shown first in "Add an AI", and how each can be connected.
 * `tool` = the subscription app (cli.js); `keyProvider` = SERVICES (claude, deepseek)
 * or a catalog service id (openai, gemini).
 */
export const BIG_SERVICES = [
  { name: "Claude", company: "Anthropic", ways: [{ way: "plan", tool: "claude-code" }, { way: "key", keyProvider: "claude" }] },
  { name: "ChatGPT", company: "OpenAI", ways: [{ way: "plan", tool: "codex" }, { way: "key", keyProvider: "openai" }] },
  // Google ended Google-account sign-in for Gemini CLI on 2026-06-18, so Gemini is offered with a free AI Studio key only.
  { name: "Gemini", company: "Google", ways: [{ way: "free", keyProvider: "gemini" }] },
  { name: "Grok", company: "xAI", ways: [{ way: "key", keyProvider: "grok" }] },
  { name: "DeepSeek", company: "DeepSeek", ways: [{ way: "key", keyProvider: "deepseek" }] },
];
