// cache.js – EXPERIMENT (off by default): reuse an earlier answer when the
// exact same question is sent to the exact same model with the same settings.
//
// The cache key is a SHA-256 "hash" (a fingerprint) of modelId + system +
// messages. Same input -> same fingerprint, any change -> a different one.
//
// LRU = "least recently used": we keep at most 200 answers. Each time an
// answer is used it moves to the end of the list; when the list is full, the
// one at the front (unused for longest) is dropped.

import { get, set } from "./storage.js";

export const MAX_ENTRIES = 200;

/**
 * Fingerprint for a request. Same inputs always give the same 64-character hex string.
 * NEW CONCEPT – crypto.subtle is the browser's (and Node's) built-in crypto
 * toolbox. digest() works on bytes, so TextEncoder turns our text into bytes first.
 */
export async function cacheKey(modelId, system, messages, { think = false } = {}) {
  // Keep only role + content (+ pictures) so extra fields (timestamps, ids) don't change the key.
  // `think` is included because "think first" can change the answer.
  // Pictures are only added when there are some, so keys for text-only questions stay the same as before.
  const payload = JSON.stringify({
    modelId,
    system: system ?? "",
    think: Boolean(think),
    // A picture counts by its data, or by its saved file name when the data wasn't loaded
    // (models that can't see pictures never load it).
    messages: messages.map((m) => ({ role: m.role, content: m.content, ...(m.images?.length ? { images: m.images.map((img) => img.data ?? img.file) } : {}) })),
  });
  const bytes = new TextEncoder().encode(payload);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  // Turn the bytes into hex text, e.g. [255, 1] -> "ff01".
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Pure helper: move `key` to the end of the list (most recently used). Returns a new list. */
export function touch(entries, key) {
  const found = entries.find((e) => e.key === key);
  if (!found) return entries;
  return [...entries.filter((e) => e.key !== key), found];
}

/** Pure helper: add or replace an entry, then trim the oldest ones. Returns a new list. */
export function insert(entries, key, value, max = MAX_ENTRIES) {
  const next = [...entries.filter((e) => e.key !== key), { key, value, savedAt: new Date().toISOString() }];
  return next.slice(-max); // keep the newest `max`
}

/** Saved answer for this key, or null. Marks it as recently used. */
export async function getCached(key) {
  const entries = await get("cache", []);
  const found = entries.find((e) => e.key === key);
  if (!found) return null;
  await set("cache", touch(entries, key));
  return found.value;
}

/** Save an answer (e.g. {text, inputTokens, outputTokens}) under this key. */
export async function putCached(key, value) {
  const entries = await get("cache", []);
  await set("cache", insert(entries, key, value));
}
