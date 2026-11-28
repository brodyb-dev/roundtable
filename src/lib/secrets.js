// secrets.js – API keys are saved locked, never as plain text (desktop app).
//
// The locking itself is done by Rust (src-tauri/src/secrets.rs): DPAPI on
// Windows, an owner-only file on Mac/Linux. This file decides WHEN to lock,
// and moves old plain-text keys over safely:
//
//   1st start after the update: the plain keys are locked into "apiKeysEnc",
//      checked by unlocking them again, and the plain copy is KEPT as a backup.
//   Next start: if "apiKeysEnc" unlocks fine, the plain backup is deleted
//      (keeping it would defeat the point of locking).
//
// The browser preview (`npm run dev`) and the tests have no Rust, so there the
// keys stay plain under "apiKeys", as before. Pure logic takes its helpers as
// arguments, so it's tested in Node with fake lock/unlock functions.

import { get, set, remove } from "./storage.js";
import { isTauri } from "./http.js";

export const PLAIN_KEY = "apiKeys";
export const LOCKED_KEY = "apiKeysEnc";

export const UNLOCK_FAILED =
  "Roundtable couldn't unlock your saved keys (they may come from another Windows user or PC). Add your keys again in Settings.";

let cached = null; // the unlocked keys, kept in memory only

const hasKeys = (keys) => Boolean(keys) && typeof keys === "object" && Object.keys(keys).length > 0;

/** Lock the keys, and only trust the result after unlocking it gives the same keys back. */
async function lockChecked(keys, { lock, unlock }) {
  const text = JSON.stringify(keys);
  const locked = await lock(text);
  if ((await unlock(locked)) !== text) throw new Error("The locked keys didn't unlock to the same text.");
  return locked;
}

/**
 * Pure (given its helpers): load the keys at startup, moving plain ones over.
 * @param {{get, set, remove, lock, unlock}} io
 * @returns {Promise<{keys: object, notice: string|null}>}
 */
export async function loadKeysWith(io) {
  const locked = await io.get(LOCKED_KEY, null);
  const plain = await io.get(PLAIN_KEY, null);
  let unlocked = null;
  if (locked) {
    try {
      unlocked = JSON.parse(await io.unlock(locked));
    } catch {
      unlocked = null; // another PC or Windows user, or a damaged file
    }
  }
  if (unlocked && plain !== null && JSON.stringify(plain) === JSON.stringify(unlocked)) {
    await io.remove(PLAIN_KEY); // the backup from the last start matches, so it isn't needed any more
    return { keys: unlocked, notice: null };
  }
  if (hasKeys(plain)) {
    // Plain keys that aren't (yet) the same as the locked ones: the first start after the
    // update, a backup after an unlock failure, or newer keys saved by an older build.
    // Lock them, but keep the plain copy until a later start confirms the lock.
    try {
      await io.set(LOCKED_KEY, await lockChecked(plain, io));
    } catch {
      // Locking failed: keep working with the plain keys rather than lose them; try again next start.
    }
    return { keys: plain, notice: null };
  }
  if (unlocked) return { keys: unlocked, notice: null };
  return { keys: {}, notice: locked ? UNLOCK_FAILED : null };
}

/** Pure (given its helpers): save the keys locked. */
export async function saveKeysWith(keys, io) {
  await io.set(LOCKED_KEY, await lockChecked(keys, io));
  // The locked copy is now the newest. An old plain backup must go, or the next start
  // would see "plain differs from locked" and bring the old keys back.
  await io.remove(PLAIN_KEY);
}

async function tauriIo() {
  const { invoke } = await import("@tauri-apps/api/core");
  return {
    get,
    set,
    remove,
    lock: (text) => invoke("protect_text", { text }),
    unlock: (locked) => invoke("unprotect_text", { locked }),
    secureFile: () => invoke("secure_keys_file").catch(() => {}),
  };
}

/** Load the keys (call once at startup). Returns a message to show, or null. */
export async function loadApiKeys() {
  if (!isTauri()) {
    cached = await get(PLAIN_KEY, {});
    return { keys: cached, notice: null };
  }
  const io = await tauriIo();
  const result = await loadKeysWith(io);
  cached = result.keys;
  await io.secureFile();
  return result;
}

/** Save the keys (Settings, Connect, Add an AI). */
export async function saveApiKeysLocked(keys) {
  cached = { ...keys };
  if (!isTauri()) return set(PLAIN_KEY, keys);
  const io = await tauriIo();
  try {
    await saveKeysWith(keys, io);
  } catch (err) {
    // Locking failed: save them plain rather than lose them. The next start tries to lock them again.
    console.warn("Roundtable: couldn't lock the keys, saved them unlocked for now.", err);
    await set(PLAIN_KEY, keys);
  }
  await io.secureFile();
}

/** The keys in memory, for sending a question. (Before startup, falls back to the old store.) */
export async function getApiKeys() {
  return cached ?? (await get(PLAIN_KEY, {}));
}
