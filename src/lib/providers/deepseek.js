// providers/deepseek.js – talk to DeepSeek's cloud API.
//
// DeepSeek uses the same request format as OpenAI. Streaming answers come as
// SSE ("server-sent events"): lines that start with "data: ", e.g.
//   data: {"choices":[{"delta":{"content":"Hel"}}]}
//   data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":40}}
//   data: [DONE]
// Blank lines separate events. `stream_options.include_usage` asks for the
// token counts in the last chunk so we can work out the cost.

import { httpFetch } from "../http.js";
import { readLines } from "../stream.js";
import { AppError } from "../errors.js";
import { stripImages } from "./vision.js";

export const DEEPSEEK_URL = "https://api.deepseek.com/chat/completions";

// Checked against https://api-docs.deepseek.com/quick_start/pricing on 2026-11-11.
// DeepSeek retired the old name "deepseek-chat" on 2026-07-24. Roundtable keeps
// "deepseek-chat" as its own id (so saved chats, usage and settings keep working)
// but sends DeepSeek the current name in `apiModel`.
export const DEEPSEEK_MODELS = [
  {
    id: "deepseek-chat",
    apiModel: "deepseek-flash",
    label: "DeepSeek V4.1 Flash",
    description: "Fast and cheap · usually well under a cent · DeepSeek's name for it is deepseek-flash",
  },
  {
    id: "deepseek-v4-pro",
    apiModel: "deepseek-v4-pro",
    label: "DeepSeek V4 Pro",
    description: "Smarter, slower, costs more · still about a cent per answer · DeepSeek's name for it is deepseek-v4-pro",
  },
];

/** The model name DeepSeek's API expects for one of Roundtable's ids. */
export function apiModelName(id) {
  return DEEPSEEK_MODELS.find((m) => m.id === id)?.apiModel ?? id;
}

/**
 * Parse one SSE line. Returns null for lines with no data (blank lines, comments).
 * Exported for tests.
 * @returns {{done: true} | {token: string, thinking: string, inputTokens?: number, outputTokens?: number} | null}
 */
export function parseSseLine(line) {
  if (!line.startsWith("data:")) return null; // blank line, ": keep-alive", "event: ..."
  const data = line.slice(5).trim();
  if (data === "[DONE]") return { done: true };
  if (!data) return null;
  const obj = JSON.parse(data);
  const delta = obj.choices?.[0]?.delta ?? {};
  return {
    token: delta.content ?? "",
    // Reasoning models send their thinking separately (DeepSeek: reasoning_content; OpenRouter/Groq: reasoning).
    thinking: delta.reasoning_content ?? (typeof delta.reasoning === "string" ? delta.reasoning : ""),
    inputTokens: obj.usage?.prompt_tokens,
    outputTokens: obj.usage?.completion_tokens,
  };
}

/** Map an HTTP status to a friendly AppError. */
function statusError(status) {
  const opts = { provider: "deepseek" };
  if (status === 401) return new AppError("BAD_KEY", "That DeepSeek API key didn't work. Check it in Settings > API keys.", opts);
  if (status === 402) return new AppError("OUT_OF_CREDIT", "Your DeepSeek account is out of credit. Top it up at platform.deepseek.com.", opts);
  if (status === 429) return new AppError("RATE_LIMIT", "DeepSeek is getting too many requests. Wait a minute, then try again.", opts);
  if (status >= 500) return new AppError("SERVICE_DOWN", "DeepSeek is busy or having problems right now. Try again in a few minutes.", opts);
  return new AppError("UNKNOWN", `DeepSeek couldn't answer (error ${status}). Try again or pick another model.`, opts);
}

/**
 * Check a key without spending money: listing models is free.
 * Resolves if the key works; throws a friendly AppError if not.
 */
export async function testKey(apiKey) {
  if (!apiKey?.trim()) throw new AppError("NO_KEY", "", { provider: "deepseek" });
  let res;
  try {
    res = await httpFetch("https://api.deepseek.com/models", { headers: { Authorization: `Bearer ${apiKey.trim()}` } });
  } catch (err) {
    throw new AppError("OFFLINE", "Couldn't reach DeepSeek. Check your internet connection, then try again.", {
      cause: err,
      provider: "deepseek",
    });
  }
  if (!res.ok) throw statusError(res.status);
}

/**
 * Stream a DeepSeek answer. Same inputs/outputs as the Claude provider.
 * @returns {Promise<{text: string, inputTokens: number, outputTokens: number, ms: number}>}
 */
export async function chatStream({ apiKey, model = "deepseek-chat", messages, system, onToken, onThinking, signal }) {
  if (!apiKey) throw new AppError("NO_KEY", "", { provider: "deepseek" });
  const started = performance.now();
  // DeepSeek's chat API reads text only, so any pictures are left out (with a short note).
  const textOnly = stripImages(messages);
  const allMessages = system ? [{ role: "system", content: system }, ...textOnly] : textOnly;

  let res;
  try {
    res = await httpFetch(DEEPSEEK_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: apiModelName(model),
        messages: allMessages,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw new AppError("ABORTED", "", { cause: err, provider: "deepseek" });
    throw new AppError("OFFLINE", "Couldn't reach DeepSeek. Check your internet connection, then try again.", {
      cause: err,
      provider: "deepseek",
    });
  }
  if (!res.ok) throw statusError(res.status);

  let text = "";
  let thinking = "";
  let inputTokens = 0;
  let outputTokens = 0;
  try {
    await readLines(res, (line) => {
      const part = parseSseLine(line);
      if (!part || part.done) return;
      if (part.thinking) {
        thinking += part.thinking;
        onThinking?.(part.thinking);
      }
      if (part.token) {
        text += part.token;
        onToken?.(part.token);
      }
      if (part.inputTokens !== undefined) inputTokens = part.inputTokens;
      if (part.outputTokens !== undefined) outputTokens = part.outputTokens;
    });
  } catch (err) {
    if (signal?.aborted) throw new AppError("ABORTED", "", { cause: err, provider: "deepseek" });
    throw err;
  }

  return { text, thinking, inputTokens, outputTokens, ms: Math.round(performance.now() - started) };
}
