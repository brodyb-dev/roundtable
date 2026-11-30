// pictureStore.js – where attached pictures are kept.
//
// Desktop app: each picture is its own file in the app's data folder,
// %APPDATA%\com.brucietheg.roundtable\pictures\<id>.jpg (written by Rust, see
// src-tauri/src/lib.rs). The message only remembers { name, mediaType, file }.
// Why: the chat data file is rewritten several times per question, and
// rewriting hundreds of KB of picture text each time is slow on low-end PCs.
//
// Browser preview (`npm run dev`) and tests: there's no Rust, so the picture
// stays inside the message as { name, mediaType, data } (base64), like before.
// Old chats saved that way keep working everywhere.
//
// The picture data is loaded again when a picture is shown or sent.

import { isTauri } from "./http.js";
import { newId } from "./chats.js";
import { PICTURE_FILE, pictureFileName, pictureFilesIn } from "./files.js";
import { get } from "./storage.js";

// Recently used pictures, so showing a chat and then sending it reads each file once.
// Kept small on purpose (memory): about 12 pictures of ~300 KB each.
const recent = new Map(); // file name -> base64 data
const RECENT_MAX = 12;

function remember(file, data) {
  recent.delete(file); // re-adding moves it to the end (= most recently used)
  recent.set(file, data);
  if (recent.size > RECENT_MAX) recent.delete(recent.keys().next().value); // drop the oldest
}

async function invoke(command, args) {
  const { invoke: tauriInvoke } = await import("@tauri-apps/api/core");
  return tauriInvoke(command, args);
}

/**
 * Save one picture as a file (desktop app only) and return what the message keeps.
 * A picture that already has a file (e.g. the * repeat shortcut) is returned
 * as it is, so both messages point at the same file instead of a copy.
 * @param {{name: string, mediaType: string, data?: string, file?: string}} img
 * @returns {Promise<{name, mediaType, file} | {name, mediaType, data}>}
 */
export async function storePicture(img) {
  if (img.file || !isTauri()) return img;
  const file = pictureFileName(newId(), img.mediaType);
  await invoke("save_picture", { file, data: img.data });
  remember(file, img.data);
  return { name: img.name, mediaType: img.mediaType, file };
}

/**
 * Save every picture of a new message. If saving fails (disk full, no
 * permission), the pictures stay inside the message so nothing is lost.
 * @returns {Promise<{images: object[], error: string|null}>}
 */
export async function storePictures(images) {
  const stored = [];
  try {
    for (const img of images ?? []) stored.push(await storePicture(img));
    return { images: stored, error: null };
  } catch (err) {
    // Remove the files this call already wrote (not ones that existed before,
    // like a * repeat's), so nothing is left behind when we fall back to inline.
    const fresh = stored.filter((img, i) => img.file && !images[i].file);
    await deletePicturesIn([{ images: fresh }]);
    return { images, error: `Couldn't save the picture as a file (${err}), so it's kept inside the chat instead.` };
  }
}

/**
 * The base64 data of a picture, wherever it's kept.
 * Throws a plain-English Error if its file is missing.
 */
export async function pictureData(img) {
  if (typeof img?.data === "string") return img.data; // kept inline (browser, old chats)
  const file = img?.file;
  if (!PICTURE_FILE.test(file ?? "")) throw new Error("This picture has no saved data.");
  if (recent.has(file)) {
    const data = recent.get(file);
    remember(file, data);
    return data;
  }
  if (!isTauri()) throw new Error("Saved picture files can only be opened in the desktop app.");
  const data = await invoke("read_picture", { file });
  remember(file, data);
  return data;
}

/**
 * Messages with every picture's data filled in, ready to send to an AI.
 * A picture whose file is missing is left out, and the message gets a short
 * note so the AI (and the answer) know something was missing.
 */
export async function withPictureData(messages) {
  const out = [];
  for (const m of messages ?? []) {
    if (!m.images?.length || m.images.every((img) => typeof img.data === "string")) {
      out.push(m);
      continue;
    }
    const images = [];
    const missing = [];
    for (const img of m.images) {
      try {
        images.push({ name: img.name, mediaType: img.mediaType, data: await pictureData(img) });
      } catch {
        missing.push(img.name || "picture");
      }
    }
    const note = missing.length ? `[A picture couldn't be found on this PC and wasn't sent: ${missing.join(", ")}]` : "";
    const content = [m.content ?? "", note].filter((s) => s.trim()).join("\n\n");
    const { images: _old, ...rest } = m; // every field except the old picture list
    out.push(images.length ? { ...rest, content, images } : { ...rest, content });
  }
  return out;
}

/** Pure: the picture files of these messages that no other chat or comparison uses (`keep`). */
export function picturesToDelete(messages, keep = new Set()) {
  return pictureFilesIn(messages).filter((file) => !keep.has(file));
}

/**
 * The picture files that chats and comparisons NOT being deleted still use. A picture file can be
 * shared (the * repeat shortcut points a new message at the same file, and a saved comparison keeps
 * the files of its question), so deleting one chat must not delete a picture another one shows.
 * @param {{id: string, messages?: object[]}[]} chats  the chats that stay (open ones have their messages loaded)
 * @param {{id: string}[]} compares  the saved comparisons that stay
 * @returns {Promise<Set<string>>}
 */
export async function picturesStillUsed(chats = [], compares = []) {
  const used = new Set();
  if (!isTauri()) return used; // only the desktop app keeps pictures as shared files
  const addAll = (messages) => pictureFilesIn(messages).forEach((f) => used.add(f));
  for (const chat of chats) {
    try {
      addAll(chat.messages ?? (await get(`chat:${chat.id}`, [])));
    } catch {
      /* a chat that can't be read doesn't stop the delete */
    }
  }
  for (const c of compares) {
    try {
      addAll([{ images: (await get(`compare:${c.id}`, null))?.images ?? [] }]);
    } catch {
      /* the same */
    }
  }
  return used;
}

/**
 * Delete the picture files of these messages (when a chat is deleted).
 * Missing files are fine. Problems are returned, never thrown, so deleting a
 * chat always works even if a picture file can't be removed.
 * keep: picture files another chat or comparison still shows (see picturesStillUsed); they stay.
 * @returns {Promise<number>} how many files couldn't be deleted
 */
export async function deletePicturesIn(messages, { keep = new Set() } = {}) {
  if (!isTauri()) return 0;
  let failed = 0;
  for (const file of picturesToDelete(messages, keep)) {
    recent.delete(file);
    try {
      await invoke("delete_picture", { file });
    } catch {
      failed++;
    }
  }
  return failed;
}
