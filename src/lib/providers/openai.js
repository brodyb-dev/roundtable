// providers/openai.js – one client for every "OpenAI-compatible" service in
// catalog.js (ChatGPT, Gemini, Grok, Perplexity, Groq, OpenRouter, Mistral, LM Studio).
// Same streaming format as DeepSeek, so it reuses DeepSeek's line parser.

import { httpFetch } from "../http.js";
import { readLines } from "../stream.js";
import { AppError, isContextTooLong, isImageTooLarge, contextTooLongError, picturesTooLargeError } from "../errors.js";
import { parseSseLine } from "./deepseek.js";
import { chatModelsOnly } from "./catalog.js";
import { hasImages, latestHasImages, stripImages, toOpenAiMessages, contentText } from "./vision.js";

const headers = (apiKey) => ({ "Content-Type": "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) });

// Models that refused pictures earlier in this session, as "service/model".
// Later questions to them skip the failing first try and go text only.
// Only kept in memory: a restart tries pictures again (the service may have changed).
const refusesPictures = new Set();

// Services that refused `stream_options` earlier in this session (by service id). They're asked without it.
const noUsageOption = new Set();

/** OpenRouter's price text ("0.000002" dollars per token) as dollars per million, or null if it isn't a real price ("-1", "abc"). */
export function perMillion(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n * 1e6 : null;
}

/**
 * The "too much to send" error, or null if the answer isn't about size.
 * Pictures are blamed only when the service's text is about a picture
 * (or a bare 413 for a request that had pictures).
 */
function tooLargeError(status, p, detail, hadImages) {
  if ([400, 413, 422].includes(status) && isImageTooLarge(detail)) return picturesTooLargeError(p.name, p.id);
  if ([400, 413, 422].includes(status) && isContextTooLong(detail)) return contextTooLongError(p.name, p.id); // context_length_exceeded etc.
  if (status === 413) return hadImages ? picturesTooLargeError(p.name, p.id) : contextTooLongError(p.name, p.id);
  return null;
}

/** Read an error answer's text (the first 2000 letters), or "" if it can't be read. */
async function errorText(res) {
  try {
    return (await res.text()).slice(0, 2000);
  } catch {
    return "";
  }
}

/**
 * Map an HTTP status to a friendly error that names the service.
 * @param {number} status
 * @param {object} p  the service (catalog.js)
 * @param {string} [detail]  the service's own error text, if we read it
 * @param {boolean} [hadImages]  whether the request had pictures
 */
function statusError(status, p, detail = "", hadImages = false) {
  const opts = { provider: p.id };
  const tooLarge = tooLargeError(status, p, detail, hadImages);
  if (tooLarge) return tooLarge;
  if (status === 401 || status === 403) return new AppError("BAD_KEY", `That ${p.name} API key didn't work. Open Add an AI and connect ${p.name} again.`, opts);
  if (status === 402) return new AppError("OUT_OF_CREDIT", `Your ${p.name} account is out of credit. Add credit on their website, or pick another AI.`, opts);
  if (status === 404) return new AppError("UNKNOWN", `${p.name} doesn't have that model (anymore). Open Add an AI and pick another ${p.name} model.`, opts);
  if (status === 429) return new AppError("RATE_LIMIT", `${p.name} says too many questions for now (free tiers have limits). Wait a minute, then try again.`, opts);
  if (status >= 500) return new AppError("SERVICE_DOWN", `${p.name} is busy or having problems right now. Try again in a few minutes.`, opts);
  return new AppError("UNKNOWN", `${p.name} couldn't answer (error ${status}). Try again or pick another AI.`, opts);
}

function offline(p, err) {
  if (p.local) return new AppError("OFFLINE", `Couldn't reach ${p.name}. Open ${p.name}, start its local server, then try again.`, { cause: err, provider: p.id });
  return new AppError("OFFLINE", `Couldn't reach ${p.name}. Check your internet connection, then try again.`, { cause: err, provider: p.id });
}

/**
 * The models this key can use. Also checks the key (listing models is free).
 * @returns {Promise<{id: string, price?: {input: number, output: number}}[]>}
 *   price is in dollars per million tokens, when the service says (OpenRouter does).
 */
export async function listModels(p, apiKey) {
  if (p.needsKey && !apiKey?.trim()) throw new AppError("NO_KEY", `${p.name} needs an API key first.`, { provider: p.id });
  if (p.models) {
    // This service doesn't list its models, so the key is checked on the first question.
    return p.models.map((id) => ({ id }));
  }
  let res;
  try {
    res = await httpFetch(`${p.baseUrl}/models`, { headers: headers(apiKey?.trim()) });
  } catch (err) {
    throw offline(p, err);
  }
  if (!res.ok) throw statusError(res.status, p, await errorText(res));
  const data = await res.json();
  const rows = data.data ?? data.models ?? [];
  const prices = new Map();
  for (const m of rows) {
    const pr = m.pricing; // OpenRouter: dollars per token, as text
    // A negative or unreadable price (OpenRouter uses "-1" for "varies") means "unknown", never a refund.
    const input = pr && pr.prompt !== undefined ? perMillion(pr.prompt) : null;
    const output = pr && pr.completion !== undefined ? perMillion(pr.completion) : null;
    if (input !== null && output !== null) prices.set(String(m.id), { input, output });
  }
  return chatModelsOnly(rows.map((m) => m.id ?? m.name)).map((id) => ({ id, price: prices.get(id) }));
}

/**
 * POST one chat request. Split out so chatStream can ask again without pictures.
 * `withUsage`: ask for token counts at the end (stream_options); a few services refuse that field.
 */
async function postChat(p, apiKey, model, messages, system, signal, withUsage = true) {
  const all = toOpenAiMessages(system ? [{ role: "system", content: system }, ...messages] : messages);
  const body = { model, messages: all, stream: true, ...(withUsage ? { stream_options: { include_usage: true } } : {}) };
  try {
    return await httpFetch(`${p.baseUrl}/chat/completions`, {
      method: "POST",
      headers: headers(apiKey),
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw new AppError("ABORTED", "", { cause: err, provider: p.id });
    throw offline(p, err);
  }
}

/**
 * Stream an answer. Same result shape as the other providers.
 * Pictures: we can't tell ahead of time which of a service's models can see
 * them. If the service refuses a request with pictures (error 400, 413 or 422),
 * we ask once more with the text only.
 * `imagesDropped` (only when the NEWEST question had pictures):
 *   true = this model can't see pictures; "too-large" = the pictures were too big to send.
 */
export async function chatStream({ p, apiKey, model, messages, system, onToken, onThinking, signal }) {
  if (p.needsKey && !apiKey) throw new AppError("NO_KEY", `${p.name} needs an API key first. Open Add an AI to connect it.`, { provider: p.id });
  const started = performance.now();
  const modelKey = `${p.id}/${model}`;
  const latest = latestHasImages(messages);

  let imagesDropped = false;
  if (hasImages(messages) && refusesPictures.has(modelKey)) {
    // It refused pictures earlier this session: don't send a request we know fails.
    messages = stripImages(messages);
    imagesDropped = latest;
  }
  let withUsage = !noUsageOption.has(p.id);
  let res = await postChat(p, apiKey, model, messages, system, signal, withUsage);
  let detail = null; // the service's error text, once read (a body can only be read once)
  if (withUsage && [400, 422].includes(res.status)) {
    detail = await errorText(res);
    if (/stream_options|include_usage/i.test(detail)) {
      // This service doesn't know `stream_options`: ask again without it (tokens are then estimated).
      noUsageOption.add(p.id);
      withUsage = false;
      res = await postChat(p, apiKey, model, messages, system, signal, withUsage);
      detail = null;
    }
  }
  if ([400, 413, 422].includes(res.status) && hasImages(messages)) {
    // Read the refusal (this also frees the first connection) before asking again.
    detail ??= await errorText(res);
    // The chat itself is too long (not the pictures' fault): say so, don't retry or remember.
    if (isContextTooLong(detail) && !isImageTooLarge(detail)) throw contextTooLongError(p.name, p.id);
    const tooBig = res.status === 413 || isImageTooLarge(detail);
    messages = stripImages(messages);
    imagesDropped = latest ? (tooBig ? "too-large" : true) : false;
    res = await postChat(p, apiKey, model, messages, system, signal, withUsage);
    detail = null;
    // Remember "can't see pictures" only when the text-only try worked: an error that has
    // nothing to do with pictures fails again here, and must not switch pictures off for the session.
    if (!tooBig && res.ok) refusesPictures.add(modelKey);
  }
  if (!res.ok) throw statusError(res.status, p, detail ?? (await errorText(res)), hasImages(messages));

  let text = "";
  let thinking = "";
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  try {
    await readLines(res, (line) => {
      let part;
      try {
        part = parseSseLine(line);
      } catch {
        return; // a line that isn't JSON (some services send extras): skip it
      }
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
      if (part.cacheReadTokens !== undefined) cacheReadTokens = part.cacheReadTokens;
    });
  } catch (err) {
    if (signal?.aborted) throw new AppError("ABORTED", "", { cause: err, provider: p.id });
    throw err;
  }
  // Some services don't report tokens; estimate (about 4 characters per token) and say so.
  const tokensEstimated = !outputTokens || !inputTokens;
  // Thinking is paid output too, so it counts in the estimate.
  if (!outputTokens) outputTokens = Math.max(1, Math.round((text.length + thinking.length) / 4));
  // Only the words count here: a picture's base64 letters aren't text.
  if (!inputTokens) inputTokens = Math.max(1, Math.round([system ?? "", ...messages.map((m) => contentText(m.content))].join(" ").length / 4));
  return { text, thinking, inputTokens, outputTokens, cacheReadTokens, tokensEstimated, ms: Math.round(performance.now() - started), imagesDropped };
}
