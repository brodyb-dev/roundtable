// meaning.js – "Find notes by meaning": a small free model on this PC (through
// Ollama) turns each note into a list of numbers (an "embedding") that captures
// what it's about. A question gets one too, and the notes whose numbers point the
// same way are the closest in meaning, even when they share no words
// ("my trip budget" finds "vacation-costs.md").
//
// Opt-in (Brain page), free and private: nothing leaves the PC. If Ollama or the
// model isn't there, the Brain quietly falls back to matching words.
// Numbers are saved per note (with a fingerprint of its text), so a note is only
// processed again after it changes.

import { ollamaFetch } from "../providers/ollama.js";
import { get, set } from "../storage.js";

export const EMBED_MODEL = "nomic-embed-text";
/** How close (0 to 1) a note must be to count as a match. */
export const MIN_SCORE = 0.6;
export const MAX_MEANING = 2;
const STORE = "brainVectors";

/** How alike two lists of numbers are: 1 = same direction, 0 = unrelated. */
export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** A short fingerprint of a note's text, to know when it changed. */
export function fingerprint(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return `${text.length}:${h >>> 0}`;
}

/** Ask Ollama for the numbers of some texts (nomic-embed-text wants a task prefix). */
async function embed(texts, kind = "search_document") {
  // ollamaFetch removes the app's Origin header (Ollama refuses it with 403 otherwise).
  // keep_alive "1m": the small model leaves memory soon after, so a local chat model has room.
  const res = await ollamaFetch("/api/embed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, input: texts.map((t) => `${kind}: ${t.slice(0, 4000)}`), keep_alive: "1m" }),
  });
  if (!res.ok) throw new Error(`Ollama couldn't make embeddings (error ${res.status}).`);
  const data = await res.json();
  return data.embeddings ?? [];
}

/** How long the first question may wait for notes to be processed before falling back to words. */
export const WAIT_MS = 8000;

let inFlight = null; // one shared run, so several AIs asking at once don't each process every note

/**
 * meaningMatches with a time limit and one shared run at a time. On a slow PC the
 * first question after switching on falls back to words; processing goes on and the
 * next question gets the results.
 */
export async function meaningMatchesQuick(question, files, opts) {
  const run = (inFlight ??= meaningMatches(question, files, opts).finally(() => (inFlight = null)));
  const ownRun = run;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), WAIT_MS));
  const first = await Promise.race([ownRun, timeout]);
  if (first === null) return [];
  // The shared run answered a different question: ask again for this one (notes are cached now).
  return first.question === question ? first.hits : (await meaningMatches(question, files, opts)).hits;
}

/** True when the embedding model is downloaded in Ollama. */
export async function modelReady(listModels) {
  try {
    return (await listModels()).some((m) => m.name === EMBED_MODEL || m.name.startsWith(`${EMBED_MODEL}:`));
  } catch {
    return false;
  }
}

/**
 * The notes closest in meaning to a question, best first.
 * @param {string} question
 * @param {{path, text}[]} files
 * @param {{ embedFn?: Function, store?: {get, set} }} [opts]  for tests
 * @returns {Promise<{path: string, score: number}[]>}
 */
export async function meaningMatches(question, files, { embedFn = embed, store = { get, set } } = {}) {
  if (!question.trim() || !files.length) return { question, hits: [] };
  const saved = (await store.get(STORE, null)) ?? {};
  const vectors = saved.model === EMBED_MODEL ? { ...saved.items } : {};
  const stale = files.filter((f) => vectors[f.path]?.fp !== fingerprint(f.text));
  // Only new or changed notes are processed, a few at a time.
  const keep = new Set(files.map((f) => f.path));
  for (const path of Object.keys(vectors)) if (!keep.has(path)) delete vectors[path]; // notes that are gone
  for (let i = 0; i < stale.length; i += 16) {
    const batch = stale.slice(i, i + 16);
    const got = await embedFn(batch.map((f) => `${f.path}\n${f.text}`), "search_document");
    batch.forEach((f, j) => {
      if (got[j]) vectors[f.path] = { fp: fingerprint(f.text), vec: got[j].map((n) => Math.round(n * 10000) / 10000) };
    });
    await store.set(STORE, { model: EMBED_MODEL, items: vectors }); // saved after each batch, so nothing is redone
  }
  if (!stale.length && Object.keys(saved.items ?? {}).length !== Object.keys(vectors).length) await store.set(STORE, { model: EMBED_MODEL, items: vectors });
  const [q] = await embedFn([question], "search_query");
  if (!q) return { question, hits: [] };
  const hits = files
    .map((f) => ({ path: f.path, score: vectors[f.path] ? cosine(q, vectors[f.path].vec) : 0 }))
    .filter((x) => x.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score);
  return { question, hits };
}
