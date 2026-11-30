// storage.js – save and load app data (settings, API keys, chats, ...).
//
// Where data goes:
//   - Tauri app: JSON files in the app-data folder via the store plugin
//     (on Windows: %APPDATA%\com.brucietheg.roundtable\). Never inside the repo.
//     API keys get their own file so they're easy to find and delete.
//   - Browser (`npm run dev`): localStorage, for testing only.
//   - Node (tests): a plain in-memory Map.
//
// Every function is `async` because the Tauri store talks to Rust, which
// takes a moment. Browser/memory versions are async too so callers don't care.

import { isTauri } from "./http.js";

/**
 * The only keys we allow. A typo like get("setings") throws instead of silently returning nothing.
 * "votes" (old Blind test votes and picks) and "reviews" are no longer shown, but stay here so
 * every user keeps that data (rework rule: delete nothing). "apiKeysEnc" holds the locked keys.
 * "brainQueue" holds changes the AIs suggest for the Brain, waiting for the person's OK.
 * "brainApproved" holds the last 10 approved Brain suggestions, so each can be undone (Brain > Suggestions).
 */
export const KEYS = ["settings", "apiKeys", "chats", "votes", "costs", "cache", "insights", "personas", "notes", "prompts", "reviews", "planUsage", "discussionPrefs", "compares", "apiKeysEnc", "brainQueue", "brainVectors", "brainApproved"];

const DATA_FILE = "roundtable-data.json";
const KEYS_FILE = "api-keys.json";
const BROWSER_PREFIX = "roundtable:";

const memory = new Map(); // used only when there's no Tauri and no localStorage
const openStores = new Map(); // file name -> promise of the loaded Tauri store (load each file once)

// Each chat's messages live under their own key, "chat:<id>", so only the
// open chat has to be loaded into memory. Ids are letters and numbers only.
// A saved comparison's question and answers live under "compare:<id>" the same way.
const CHAT_KEY = /^(chat|compare):[a-z0-9]+$/;

function checkKey(key) {
  if (!KEYS.includes(key) && !CHAT_KEY.test(key)) {
    throw new Error(`Unknown storage key "${key}". Use one of: ${KEYS.join(", ")}, chat:<id> or compare:<id>`);
  }
}

function tauriStoreFor(key) {
  const file = key === "apiKeys" || key === "apiKeysEnc" ? KEYS_FILE : DATA_FILE; // keys (plain backup or locked) get their own file
  // The PROMISE of the loaded store is kept, at once: two reads at startup used to both see "not open
  // yet" and load the file twice, each with its own copy, so a save to one could be lost.
  if (!openStores.has(file)) {
    const opening = import("@tauri-apps/plugin-store").then(({ load }) => load(file, { autoSave: true }));
    openStores.set(file, opening);
    opening.catch(() => openStores.delete(file)); // a failed open is tried again next time
  }
  return openStores.get(file);
}

/** Pure: saved browser text as a value; text that isn't valid JSON (damaged, or edited by hand) gives `fallback`. */
export function parseSaved(raw, fallback) {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    console.warn("Roundtable: a saved value couldn't be read, so its default is used.");
    return fallback;
  }
}

function hasLocalStorage() {
  try {
    return typeof localStorage !== "undefined";
  } catch {
    return false; // some browsers throw when storage is disabled
  }
}

/**
 * Read a value. Returns `fallback` if nothing is saved yet.
 * @example const settings = await get("settings", {});
 */
export async function get(key, fallback = null) {
  checkKey(key);
  if (isTauri()) {
    const store = await tauriStoreFor(key);
    const value = await store.get(key);
    return value ?? fallback;
  }
  if (hasLocalStorage()) {
    return parseSaved(localStorage.getItem(BROWSER_PREFIX + key), fallback);
  }
  // structuredClone gives back a copy, so callers can't change saved data by accident.
  return memory.has(key) ? structuredClone(memory.get(key)) : fallback;
}

// The browser preview keeps data in localStorage, which only holds about 5 MB.
// Pictures fill it quickly. When it's full, this function is told (main.js
// shows a message) instead of the app crashing.
let storageFullHandler = (message) => console.warn(message);

/** Choose what happens when the browser's storage is full (main.js shows a banner). */
export function onStorageFull(fn) {
  storageFullHandler = fn;
}

export const STORAGE_FULL_MESSAGE =
  "The browser preview is out of storage space (pictures take a lot), so the latest change wasn't saved. " +
  "Delete some chats with pictures, or use the desktop app, which saves pictures as files.";

/** True for the browser's "storage is full" error (its name differs between browsers). */
export function isQuotaError(err) {
  return err?.name === "QuotaExceededError" || err?.name === "NS_ERROR_DOM_QUOTA_REACHED" || err?.code === 22;
}

/** Save a value (anything JSON can hold: objects, arrays, numbers, text). */
export async function set(key, value) {
  checkKey(key);
  if (isTauri()) {
    const store = await tauriStoreFor(key);
    await store.set(key, value); // autoSave writes the file shortly after
    return;
  }
  if (hasLocalStorage()) {
    try {
      localStorage.setItem(BROWSER_PREFIX + key, JSON.stringify(value));
    } catch (err) {
      if (!isQuotaError(err)) throw err;
      storageFullHandler(STORAGE_FULL_MESSAGE); // tell the person; keep the app running
    }
    return;
  }
  memory.set(key, structuredClone(value));
}

/** Delete a saved value (e.g. a deleted chat's messages). */
export async function remove(key) {
  checkKey(key);
  if (isTauri()) {
    const store = await tauriStoreFor(key);
    await store.delete(key);
    return;
  }
  if (hasLocalStorage()) {
    localStorage.removeItem(BROWSER_PREFIX + key);
    return;
  }
  memory.delete(key);
}
