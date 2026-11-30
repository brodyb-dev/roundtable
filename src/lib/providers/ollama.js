// providers/ollama.js – talk to local models through Ollama (https://ollama.com).
//
// Ollama runs a small web server on this computer at port 11434.
//   GET  /api/tags  -> list of downloaded models
//   POST /api/chat  -> an answer, streamed as NDJSON
//   POST /api/pull  -> download a model, progress streamed as NDJSON
//
// NDJSON = "newline-delimited JSON": one complete JSON object per line, e.g.
//   {"message":{"content":"Hel"},"done":false}
//   {"message":{"content":"lo"},"done":false}
//   {"done":true,"prompt_eval_count":12,"eval_count":40}

import { httpFetch, isTauri } from "../http.js";
import { readLines } from "../stream.js";
import { AppError } from "../errors.js";
import { ollamaCanSee } from "./vision.js";

export const OLLAMA_URL = "http://localhost:11434";

/** How long a model stays in memory after answering, unless Settings say otherwise. */
export const DEFAULT_KEEP_ALIVE = "1m";

/**
 * Models Ollama has in memory right now, e.g. [{ name: "qwen3:8b", sizeGb: 6.1 }].
 * Asking this does NOT load a model. Returns [] if Ollama is off.
 */
export async function loadedModels(baseUrl = OLLAMA_URL) {
  try {
    const res = await ollamaFetch("/api/ps", {}, baseUrl);
    if (!res.ok) return [];
    const data = await res.json();
    return (data.models ?? []).map((m) => ({ name: m.name, sizeGb: Math.round((m.size / 1e9) * 10) / 10 }));
  } catch {
    return [];
  }
}

/** Ask Ollama to free a model's memory now (keep_alive 0, no prompt). */
export async function unloadModel(name, baseUrl = OLLAMA_URL) {
  await ollamaFetch(
    "/api/generate",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: name, keep_alive: 0 }) },
    baseUrl,
  );
}

/** Free every loaded model. Returns how many were freed. */
export async function unloadAll(baseUrl = OLLAMA_URL) {
  const loaded = await loadedModels(baseUrl);
  for (const m of loaded) await unloadModel(m.name, baseUrl);
  return loaded.length;
}

/**
 * Start Ollama in the background (desktop app only).
 * Throws a plain-English Error if it can't (e.g. Ollama isn't installed).
 * Ollama takes a few seconds to start, so poll isRunning() afterwards.
 */
export async function startOllama() {
  if (!isTauri()) {
    throw new Error("Open the Ollama app from your Start menu, then try again.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    await invoke("start_ollama");
  } catch (message) {
    // Rust's Err("...") text arrives here as the rejection value.
    throw new Error(String(message));
  }
}

/** Wrap fetch so "connection refused" becomes a friendly OLLAMA_NOT_RUNNING error. */
export async function ollamaFetch(path, init = {}, baseUrl = OLLAMA_URL) {
  // In the desktop app, send an empty Origin so the HTTP plugin removes the
  // header. The packaged app's origin (http://tauri.localhost) isn't on
  // Ollama's allow-list, and Ollama would answer 403 Forbidden.
  const headers = isTauri() ? { ...init.headers, Origin: "" } : init.headers;
  let res;
  try {
    res = await httpFetch(baseUrl + path, { ...init, headers });
  } catch (err) {
    if (init.signal?.aborted) {
      throw new AppError("ABORTED", "", { cause: err, provider: "ollama" });
    }
    // Any network failure to localhost means Ollama isn't running (or is still starting).
    throw new AppError("OLLAMA_NOT_RUNNING", "", { cause: err, provider: "ollama" });
  }
  if (res.status === 403) {
    throw new AppError("OLLAMA_FORBIDDEN", "", { provider: "ollama" });
  }
  return res;
}

/** True if Ollama answers within 2 seconds. Never throws. */
export async function isRunning(baseUrl = OLLAMA_URL) {
  try {
    // AbortSignal.timeout(ms) cancels the request automatically after ms.
    const res = await ollamaFetch("/api/version", { signal: AbortSignal.timeout(2000) }, baseUrl);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Downloaded models, e.g. [{ name: "qwen3:8b", sizeGb: 5.2, params: "8.2B", canThink: true, canSee: false }].
 * Throws AppError OLLAMA_NOT_RUNNING if Ollama is off.
 */
export async function listModels(baseUrl = OLLAMA_URL) {
  const res = await ollamaFetch("/api/tags", {}, baseUrl);
  if (!res.ok) throw new AppError("UNKNOWN", `Ollama replied with error ${res.status}.`, { provider: "ollama" });
  const data = await res.json();
  return (data.models ?? []).map((m) => ({
    name: m.name,
    sizeGb: Math.round((m.size / 1e9) * 10) / 10,
    params: m.details?.parameter_size ?? "",
    canThink: (m.capabilities ?? []).includes("thinking"),
    canSee: ollamaCanSee(m.name, m.capabilities), // can it look at pictures?
  }));
}

/**
 * Parse one NDJSON line from /api/chat. Returns null for blank lines.
 * Exported so tests can check it without a running Ollama.
 * @returns {{token: string, thinking: string, done: boolean, inputTokens?: number, outputTokens?: number, error?: string} | null}
 */
export function parseNdjsonLine(line) {
  if (!line.trim()) return null;
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return null; // a broken or partial line: skip it instead of failing the whole answer
  }
  if (obj.error) return { token: "", thinking: "", done: true, error: obj.error };
  return {
    token: obj.message?.content ?? "",
    // Thinking models (like qwen3, with "Let it think first" on) send their reasoning here.
    thinking: obj.message?.thinking ?? "",
    done: Boolean(obj.done),
    inputTokens: obj.prompt_eval_count,
    outputTokens: obj.eval_count,
  };
}

/**
 * How many tokens a local model may read at once ("context window", Ollama's num_ctx).
 * Without it Ollama uses its small default (about 2,000 tokens) and silently cuts off
 * the START of long prompts, which drops the instructions and Brain notes.
 * A bigger window needs more memory, so it grows with this PC's RAM.
 * Pure, exported for tests.
 * @param {number|null} ramGb  this PC's memory (null when unknown)
 * @returns {number}
 */
export function contextSizeFor(ramGb) {
  if (!Number.isFinite(ramGb) || ramGb <= 0) return 8192; // unknown: a safe middle size
  const gb = Math.round(ramGb); // Windows reports "16 GB" as about 15.8
  if (gb <= 8) return 4096;
  if (gb < 24) return 8192;
  return 16384;
}

/** POST /api/chat. Split out so chatStream can retry without `think`. */
function postChat(model, messages, think, keepAlive, signal, baseUrl, numCtx) {
  // keep_alive: how long Ollama keeps the model in memory after answering
  // ("0" = free it right away, "1m", "5m").
  const body = { model, messages, stream: true, keep_alive: keepAlive };
  if (numCtx) body.options = { num_ctx: numCtx };
  if (think !== undefined) body.think = think;
  return ollamaFetch(
    "/api/chat",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal },
    baseUrl,
  );
}

/**
 * Stream a chat answer.
 * @param {string} model     e.g. "qwen3:8b"
 * @param {{role: string, content: string, images?: string[]}[]} messages  may include a "system" message first;
 *        `images` is a list of base64 pictures (vision models only, see vision.js)
 * @param {(token: string) => void} onToken  called with each new piece of text
 * @param {AbortSignal} [signal]  lets the user press "Stop"
 * @param {object} [options]
 * @param {boolean} [options.think=false]  let "thinking" models reason before answering
 *        (slower, sometimes smarter). Off by default so low-end PCs answer sooner.
 * @param {number} [options.numCtx=8192]  context window in tokens (see contextSizeFor)
 * @returns {Promise<{text: string, inputTokens: number, outputTokens: number, ms: number}>}
 */
export async function chatStream(model, messages, onToken, signal, { think = false, keepAlive = DEFAULT_KEEP_ALIVE, baseUrl = OLLAMA_URL, onThinking, numCtx = contextSizeFor(null) } = {}) {
  const started = performance.now();
  let res = await postChat(model, messages, think, keepAlive, signal, baseUrl, numCtx);

  // Models that can't think may reject the `think` field. Try once without it.
  if (res.status === 400) {
    const detail = await res.text();
    if (/think/i.test(detail)) res = await postChat(model, messages, undefined, keepAlive, signal, baseUrl, numCtx);
    else throw new AppError("UNKNOWN", `Ollama couldn't answer: ${detail.slice(0, 200)}`, { provider: "ollama" });
  }
  if (res.status === 404) {
    throw new AppError("OLLAMA_MODEL_MISSING", `The model "${model}" isn't on this PC yet.`, { provider: "ollama", model });
  }
  if (!res.ok) {
    throw new AppError("UNKNOWN", `Ollama replied with error ${res.status}. Try restarting Ollama.`, { provider: "ollama" });
  }

  let text = "";
  let thinking = "";
  let inputTokens = 0;
  let outputTokens = 0;
  try {
    await readLines(res, (line) => {
      const part = parseNdjsonLine(line);
      if (!part) return;
      if (part.error) throw new AppError("UNKNOWN", `Ollama: ${part.error}`, { provider: "ollama" });
      if (part.thinking) {
        thinking += part.thinking;
        onThinking?.(part.thinking);
      }
      if (part.token) {
        text += part.token;
        onToken?.(part.token); // ?.() means "call it only if it exists"
      }
      if (part.done) {
        inputTokens = part.inputTokens ?? 0;
        outputTokens = part.outputTokens ?? 0;
      }
    });
  } catch (err) {
    if (signal?.aborted) throw new AppError("ABORTED", "", { cause: err, provider: "ollama" });
    throw err;
  }

  return { text, thinking, inputTokens, outputTokens, ms: Math.round(performance.now() - started) };
}

/**
 * Pure helper for download progress. Ollama downloads a model in several
 * parts ("layers"), each with its own total/completed bytes. Feed every
 * progress line in; it keeps a running total across all parts.
 * @param {Map<string, {total: number, completed: number}>} layers  updated in place
 * @param {object} line  one parsed /api/pull line, e.g. {status, digest, total, completed}
 * @returns {{status: string, completed: number, total: number}}
 */
export function addPullProgress(layers, line) {
  if (line.digest && line.total) {
    layers.set(line.digest, { total: line.total, completed: line.completed ?? 0 });
  }
  let completed = 0;
  let total = 0;
  for (const layer of layers.values()) {
    completed += layer.completed;
    total += layer.total;
  }
  return { status: line.status ?? "", completed, total };
}

/**
 * "1.2 of 2.0 GB, about 3 min left". Time left is a guess from the speed so far.
 * @param {number} completed bytes done
 * @param {number} total     bytes in all
 * @param {number} elapsedMs time since the download started
 */
export function formatPullProgress(completed, total, elapsedMs) {
  const gb = (bytes) => (bytes / 1e9).toFixed(1);
  let text = `${gb(completed)} of ${gb(total)} GB`;
  if (completed > 0 && completed < total && elapsedMs > 2000) {
    const secondsLeft = ((total - completed) / completed) * (elapsedMs / 1000);
    text += secondsLeft < 60 ? ", less than a minute left" : `, about ${Math.round(secondsLeft / 60)} min left`;
  }
  return text;
}

/**
 * Download a model. Calls onProgress({status, completed, total, text}) as it goes.
 * Resolves when Ollama says "success". Pulling a model you already have is quick.
 */
export async function pullModel(name, onProgress, signal, baseUrl = OLLAMA_URL) {
  const started = performance.now();
  const res = await ollamaFetch(
    "/api/pull",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model: name, stream: true }), signal },
    baseUrl,
  );
  if (!res.ok) throw new AppError("UNKNOWN", `Ollama couldn't download ${name} (error ${res.status}).`, { provider: "ollama" });

  const layers = new Map();
  let finished = false;
  try {
    await readLines(res, (raw) => {
      if (!raw.trim()) return;
      let line;
      try {
        line = JSON.parse(raw);
      } catch {
        return; // a broken progress line: skip it, the next one carries on
      }
      if (line.error) {
        throw new AppError("UNKNOWN", `Couldn't download ${name}: ${line.error}. Check the name and your internet connection.`, {
          provider: "ollama",
        });
      }
      if (line.status === "success") finished = true;
      const p = addPullProgress(layers, line);
      onProgress?.({ ...p, text: p.total ? formatPullProgress(p.completed, p.total, performance.now() - started) : p.status });
    });
  } catch (err) {
    if (signal?.aborted) throw new AppError("ABORTED", "", { cause: err, provider: "ollama" });
    throw err;
  }
  if (!finished) throw new AppError("UNKNOWN", `The download of ${name} stopped early. Try again.`, { provider: "ollama" });
}
