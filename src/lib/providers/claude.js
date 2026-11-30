// providers/claude.js – talk to Claude through Anthropic's official SDK.
//
// The SDK handles streaming, retries and error types for us. We give it our
// `httpFetch` so that inside the Tauri app the request goes out through Rust.
//
// `dangerouslyAllowBrowser: true` – the SDK warns against browser use because
// a website would leak its key to visitors. Here it's the user's OWN key on
// their OWN computer, so that risk doesn't apply.
//
// Server-side fallback: if the chosen model declines a request for policy
// reasons, `fallbacks: "default"` lets Anthropic retry it on a substitute
// model automatically (needs the beta header below).
//
// Memory: the SDK is fairly big, so it's only loaded the first time a Claude
// call happens (dynamic import). People who only use local models never load it.

import { httpFetch } from "../http.js";
import { AppError, isContextTooLong, isImageTooLarge, contextTooLongError, picturesTooLargeError } from "../errors.js";
import { toClaudeMessages, hasImages } from "./vision.js";

export const CLAUDE_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", description: "Very smart, costs more · about 1¢ per answer", isDefault: true },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", description: "Smart and quicker · about 0.6¢ per answer" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", description: "Fastest and cheapest · a fraction of a cent" },
  // Last on purpose: "first usable model" must never be the most expensive one.
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", description: "Anthropic's most capable model · slowest, costs the most · about 2¢ per answer" },
];

const REFUSAL_TEXT =
  "Claude chose not to answer this one. Try rewording the question, or ask a different model.";

let Anthropic = null; // the SDK class, once loaded

/** Load the Claude SDK on first use (and only once). */
export async function loadSdk() {
  if (!Anthropic) Anthropic = (await import("@anthropic-ai/sdk")).default;
  return Anthropic;
}

/**
 * Turn an SDK error into one of our friendly AppErrors. Call loadSdk() first.
 * @param {unknown} err
 * @param {AbortSignal} [signal]
 * @param {boolean} [hadImages]  whether the request had pictures (changes the "too large" wording)
 */
export function toAppError(err, signal, hadImages = false) {
  if (!Anthropic) return new AppError("UNKNOWN", "", { cause: err, provider: "claude" });
  const opts = { cause: err, provider: "claude" };
  // Order matters: more specific error types first.
  if (err instanceof Anthropic.APIUserAbortError || signal?.aborted) return new AppError("ABORTED", "", opts);
  if (err instanceof Anthropic.AuthenticationError) {
    return new AppError("BAD_KEY", "That Claude API key didn't work. Check it in Settings > API keys.", opts);
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return new AppError("BAD_KEY", "That Claude API key isn't allowed to use this model. Check your Anthropic account.", opts);
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new AppError("RATE_LIMIT", "Claude is getting too many requests from this key. Wait a minute, then try again.", opts);
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new AppError("OFFLINE", "Couldn't reach Claude. Check your internet connection, then try again.", opts);
  }
  if (err instanceof Anthropic.APIError) {
    if (err.status >= 500) {
      return new AppError("SERVICE_DOWN", "Claude is busy or having problems right now. Try again in a few minutes.", opts);
    }
    if (err.status === 400 && /credit balance/i.test(err.message)) {
      return new AppError("OUT_OF_CREDIT", "Your Anthropic account is out of credit. Add credit at console.anthropic.com.", opts);
    }
    // Too much to send. Blame the pictures only when the error is about a picture.
    if (err.status === 400 && isImageTooLarge(err.message)) return picturesTooLargeError("Claude", "claude");
    if (err.status === 400 && isContextTooLong(err.message)) return contextTooLongError("Claude", "claude"); // "prompt is too long"
    if (err.status === 413) return hadImages ? picturesTooLargeError("Claude", "claude") : contextTooLongError("Claude", "claude");
    return new AppError("UNKNOWN", `Claude couldn't answer (error ${err.status}). Try again or pick another model.`, opts);
  }
  return new AppError("UNKNOWN", "", opts);
}

/**
 * Check a key without spending money: listing models is free.
 * Resolves if the key works; throws a friendly AppError if not.
 */
export async function testKey(apiKey) {
  if (!apiKey?.trim()) throw new AppError("NO_KEY", "", { provider: "claude" });
  await loadSdk();
  const client = new Anthropic({ apiKey: apiKey.trim(), dangerouslyAllowBrowser: true, fetch: httpFetch, maxRetries: 0 });
  try {
    await client.models.list({ limit: 1 });
  } catch (err) {
    throw toAppError(err);
  }
}

/** The most an answer may be (output tokens) unless Claude has told us a lower limit for that model. */
export const DEFAULT_MAX_TOKENS = 64000;

// Lower limits Claude reported this session ("max_tokens: 64000 > 32000"), by model id.
const learnedMaxTokens = new Map();

/** The max_tokens to ask for with this model. */
export function maxTokensFor(model) {
  return learnedMaxTokens.get(model) ?? CLAUDE_MODELS.find((m) => m.id === model)?.maxTokens ?? DEFAULT_MAX_TOKENS;
}

/**
 * Pure: the model's own limit from a "max_tokens is too large" error, or null.
 * Claude says e.g. "max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens".
 */
export function maxTokensLimitFrom(message) {
  const m = /max_tokens:\s*\d+\s*>\s*(\d+)/i.exec(String(message ?? ""));
  return m ? Number(m[1]) : null;
}

/** Prompts shorter than this (letters) aren't worth caching: Claude needs about 1,024+ tokens before it caches. */
export const CACHE_MIN_CHARS = 2000;

/**
 * Pure: the system prompt and messages with prompt-cache marks ("cache_control") added.
 * NEW CONCEPT – prompt caching: Claude can keep the start of a prompt for about 5 minutes.
 * The next call that starts with exactly the same text reads it from the cache at
 * a tenth of the price. A mark says "cache everything up to here".
 * - The system prompt (persona, Brain notes, tools) gets a mark when it's long enough.
 * - In a conversation (3+ messages), the newest message gets a mark, so the next
 *   question reuses everything before it.
 * Short one-off prompts get no mark (writing a cache costs a little more than a normal read).
 * @param {string|undefined} system
 * @param {{role: string, content: string|object[]}[]} messages  already in Claude's shape (toClaudeMessages)
 */
export function withCacheMarks(system, messages) {
  const mark = { type: "ephemeral" };
  const sys = system && system.length >= CACHE_MIN_CHARS ? [{ type: "text", text: system, cache_control: mark }] : system;
  if (messages.length < 3) return { system: sys, messages };
  const last = messages.at(-1);
  const blocks = typeof last.content === "string" ? [{ type: "text", text: last.content }] : [...last.content];
  if (!blocks.length || (blocks.at(-1).type === "text" && !blocks.at(-1).text)) return { system: sys, messages }; // nothing to mark (an empty text block can't be cached)
  blocks[blocks.length - 1] = { ...blocks.at(-1), cache_control: mark };
  return { system: sys, messages: [...messages.slice(0, -1), { ...last, content: blocks }] };
}

/**
 * Stream a Claude answer.
 * @param {object} p
 * @param {string} p.apiKey
 * @param {string} p.model       e.g. "claude-opus-5-5"
 * @param {{role: "user"|"assistant", content: string, images?: object[]}[]} p.messages
 *        pictures are turned into Claude "image blocks" (see vision.js)
 * @param {string} [p.system]    instructions like a persona
 * @param {(token: string) => void} [p.onToken]
 * @param {AbortSignal} [p.signal]
 * @returns {Promise<{text: string, inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, ms: number, refused: boolean, servedBy: string}>}
 *   inputTokens counts every input token; cacheReadTokens / cacheWriteTokens say how many of them were read from / written to the prompt cache.
 */
export async function chatStream({ apiKey, model, messages, system, onToken, onThinking, signal }) {
  if (!apiKey) throw new AppError("NO_KEY", "", { provider: "claude" });
  const started = performance.now();
  await loadSdk();
  // maxRetries 0: the SDK would otherwise quietly re-send a paid request that timed out
  // part-way through, and both tries would be billed.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, fetch: httpFetch, maxRetries: 0 });
  const marked = withCacheMarks(system, toClaudeMessages(messages));
  /** Start one streamed request and wait for the whole answer. */
  const ask = () => {
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: maxTokensFor(model),
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        // `...(cond ? {a: 1} : {})` adds the `system` field only when we have one.
        ...(marked.system ? { system: marked.system } : {}),
        messages: marked.messages,
      },
      { signal },
    );
    // NEW CONCEPT – events: the stream "emits" a "text" event for each new
    // piece of the answer, and runs our function every time.
    stream.on("text", (delta) => onToken?.(delta));
    // If Claude shares its thinking, it arrives as separate "thinking" pieces.
    stream.on("thinking", (delta) => onThinking?.(delta));
    return stream.finalMessage();
  };

  try {
    let final;
    try {
      final = await ask();
    } catch (err) {
      // This model writes less than DEFAULT_MAX_TOKENS: remember its limit and ask once more.
      // That refusal comes before any text and isn't billed. Any other problem goes to the outer catch.
      const limit = err?.status === 400 ? maxTokensLimitFrom(err.message) : null;
      if (!limit || limit >= maxTokensFor(model) || signal?.aborted) throw err;
      learnedMaxTokens.set(model, limit);
      final = await ask();
    }
    const refused = final.stop_reason === "refusal";
    const text = refused
      ? REFUSAL_TEXT
      : final.content
          .filter((block) => block.type === "text")
          .map((block) => block.text)
          .join("");

    const u = final.usage ?? {};
    const thinking = final.content
      .filter((block) => block.type === "thinking" && block.thinking)
      .map((block) => block.thinking)
      .join("\n\n");
    return {
      text,
      thinking,
      // Cached prompt tokens are still input tokens, so count them too. They're priced
      // differently (pricing.js: reads at 0.1x, writes at 1.25x), so they're also reported apart.
      inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      outputTokens: u.output_tokens ?? 0,
      ms: Math.round(performance.now() - started),
      refused,
      servedBy: final.model ?? model, // may differ from `model` if a fallback answered
    };
  } catch (err) {
    throw toAppError(err, signal, hasImages(messages));
  }
}
