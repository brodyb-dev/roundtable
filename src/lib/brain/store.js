// store.js – the brain as the app uses it: reading and saving notes, the
// review queue, the changelog, skills and the notes picked for a question.
//
// Files live in Documents\Round Table Brain (Rust: src-tauri/src/brain.rs).
// In the browser preview and in tests a small in-memory folder stands in.
// The queue is saved with the app's data under "brainQueue".
//
// The one rule: a change an AI suggests is only a proposal. It reaches a file
// only through approveChange(), which the person triggers with "Approve".

import { get, set } from "../storage.js";
import { isTauri } from "../http.js";
import { state, emit } from "../../state.js";
import { fromDisk, toDisk } from "./text.js";
import { cleanNotePath, cleanFolderPath, isProtectedPath } from "./paths.js";
import { findSecrets, secretMessage } from "./secrets.js";
import { propose, dropProposal, editProposal, applyProposal } from "./queue.js";
import { changelogLine, appendChangelog } from "./changelog.js";
import { skillsFrom } from "./skills.js";
import { pickNotes } from "./context.js";
import { meaningMatchesQuick, MAX_MEANING } from "./meaning.js";
import { planMigration } from "./migrate.js";
import { MAX_NOTE_BYTES } from "./health.js";
import { hasPrivateFrontmatter } from "./frontmatter.js";

// ---------- Where the files are ----------

/** Starter notes for the in-memory folder (browser preview and tests). */
const MEMORY_STARTERS = {
  "map.md": "# Map\r\n\r\nThe front door of the table's notes.\r\n",
  "learnings.md": "# Learnings\r\n\r\nWhat worked, with the date and the project it came from.\r\n",
  "corrections.md": "# Corrections\r\n\r\nFixes you made to an AI's work, so the table doesn't repeat the mistake.\r\n",
  "changelog.md": "# Changelog\r\n\r\nEvery change to these notes: what, which seat, when, and who approved it.\r\n",
  "me/README.md": "# About me\r\n\r\nYour preferences, writing voice and rules.\r\n",
  "projects/README.md": "# Projects\r\n\r\nOne folder per project.\r\n",
  "skills/README.md": "# Skills\r\n\r\nReusable instructions. Each file here becomes a /command.\r\n",
};

/** A folder kept in memory: same calls as the Rust commands. */
export function memoryIO(files = MEMORY_STARTERS) {
  const disk = new Map(Object.entries(files));
  const versions = new Map(); // path -> [{ id, text }] newest first
  let clock = 1_700_000_000_000;
  return {
    disk,
    versions,
    async saveVersion(path, text) {
      const id = String(clock++);
      versions.set(path, [{ id, text }, ...(versions.get(path) ?? [])].slice(0, 30));
      return id;
    },
    async listVersions(path) {
      return (versions.get(path) ?? []).map((v) => [v.id, v.text.length]);
    },
    async readVersion(path, id) {
      const v = (versions.get(path) ?? []).find((x) => x.id === id);
      if (!v) throw new Error("That earlier version isn't there any more.");
      return v.text;
    },
    async list() {
      return [...disk.keys()].sort().map((path) => [path, disk.get(path).length, 0]);
    },
    async read(path) {
      if (!disk.has(path)) throw new Error(`${path} isn't in the notes folder any more.`);
      return disk.get(path);
    },
    async write(path, text) {
      disk.set(path, text);
    },
    async move(from, to) {
      if (!disk.has(from)) throw new Error(`${from} isn't in the notes folder any more.`);
      let name = to;
      for (let n = 2; disk.has(name); n++) name = `${to.replace(/\.md$/, "")} (${n}).md`;
      disk.set(name, disk.get(from));
      disk.delete(from);
      return name;
    },
    async remove(path) {
      const folder = /\.md$/i.test(path) ? null : `${path.replace(/\/+$/, "")}/`;
      const hits = folder ? [...disk.keys()].filter((k) => k.startsWith(folder)) : disk.has(path) ? [path] : [];
      if (!hits.length) throw new Error(`${path} isn't in the Brain any more.`);
      for (const k of hits) disk.delete(k);
    },
    async open() {},
  };
}

const tauriIO = {
  async list() {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_list");
  },
  async read(path) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_read", { path });
  },
  async write(path, text) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_write", { path, text });
  },
  async open(path = "") {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_open", { path });
  },
  async move(from, to) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_move", { from, to });
  },
  async remove(path) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_delete", { path }); // Windows: to the Recycle Bin
  },
  async saveVersion(path, text) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_version_save", { path, text });
  },
  async listVersions(path) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_version_list", { path });
  },
  async readVersion(path, id) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke("brain_version_read", { path, id });
  },
};

let io = null;
/** Which folder to use (tests pass memoryIO()). */
export function setBrainIO(next) {
  io = next;
  cache.clear();
}
function folder() {
  io ??= isTauri() ? tauriIO : memoryIO();
  return io;
}

// Notes already read, so building a prompt doesn't re-read every file.
// Only used for the many quick reads behind a question (checked against the
// file's last-change time). Anything that saves reads fresh from disk.
const cache = new Map(); // path -> { text, modified }

/** The person's saved API keys, so they can be caught if pasted into a note. */
function knownKeys() {
  // A tool program's key is saved as "NAME=value": watch for the value on its own too.
  return Object.entries(state.apiKeys ?? {})
    .filter(([, k]) => typeof k === "string")
    .flatMap(([name, k]) => (name.startsWith("mcpenv:") ? [k, k.slice(k.indexOf("=") + 1)] : [k]));
}

// ---------- Reading ----------

const MISSING = "isn't in the notes folder any more";

/** Every note: [{ path, bytes, modified }] (modified = seconds since 1970). */
export async function listNotes() {
  const rows = await folder().list();
  return rows.map(([path, bytes, modified]) => ({ path, bytes, modified }));
}

/**
 * Read a note straight from disk (no cache).
 * @returns {Promise<{ text, bom } | null>}  null = the note doesn't exist
 * @throws  when it exists but can't be read (too big, not UTF-8, locked...)
 */
async function readFresh(path) {
  try {
    return fromDisk(await folder().read(path));
  } catch (err) {
    const message = typeof err === "string" ? err : err?.message ?? "";
    if (message.includes(MISSING)) return null;
    throw new Error(message || `Couldn't read ${path}.`);
  }
}

/**
 * Open a note for the editor, always fresh from disk, so edits made in Notepad show up.
 * @returns {{ ok: true, text, exists } | { ok: false, error }}
 */
export async function openNote(path) {
  try {
    const got = await readFresh(path);
    return { ok: true, text: got?.text ?? "", exists: Boolean(got) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/** One note's text (with "\n" line endings), or null if it doesn't exist or can't be read. Fresh from disk. */
export async function readNote(path) {
  try {
    return (await readFresh(path))?.text ?? null;
  } catch {
    return null;
  }
}

/** Forget what was read (the Brain page's Refresh). */
export function forgetReads() {
  cache.clear();
}

/** Open a note in Notepad, a folder in File Explorer, or the whole Brain when `path` is empty. */
export async function openInNotepad(path = "") {
  return folder().open(path);
}

// ---------- Writing ----------
// Saves run one at a time, so two at once can't lose a changelog line or a queue entry.
let chain = Promise.resolve();
function oneAtATime(fn) {
  const run = chain.then(fn, fn);
  chain = run.catch(() => {});
  return run;
}

const errorText = (err, fallback) => (typeof err === "string" ? err : err?.message || fallback);

/**
 * Save a note and add a changelog line. Every write in the app goes through here.
 * Keeps the file's BOM if it had one, and always writes Windows line endings.
 * @param {object} opts
 *   action: "edit" | "create" | "append" | "replace" | "move". "create" refuses to replace a note that exists.
 *   expect: the text the editor loaded. If the note changed since (in Notepad), the save is refused.
 * @returns {{ ok: true, warning? } | { ok: false, error }}
 */
export function writeNote(path, text, opts = {}) {
  return oneAtATime(() => writeNow(path, () => text, opts));
}

/** Add text to the end of a note (made if missing), from a fresh read. Used by pins, Approve and the move-in. */
export function appendToNote(path, text, opts = {}) {
  return oneAtATime(() => writeNow(path, (current) => applyProposal(current, { action: "append", text }), { action: "append", ...opts }));
}

async function writeNow(path, makeText, { seat = "You", approver = "you", action = "edit", expect } = {}) {
  const clean = cleanNotePath(path);
  if (!clean) return { ok: false, error: `"${path}" isn't a note name the Brain can use.` };
  let had;
  try {
    had = await readFresh(clean);
  } catch (err) {
    return { ok: false, error: `Not saved, so nothing is lost: ${err.message}` };
  }
  if (action === "create" && had) return { ok: false, error: `${clean} already exists, so it wasn't replaced. Open it from the list instead.` };
  if (expect !== undefined && (had?.text ?? "") !== expect) {
    return { ok: false, error: `${clean} was changed outside Roundtable (maybe in Notepad) since you opened it. Not saved, so nothing is lost. Copy your changes, click the note again to load the newer text, then paste them back in.` };
  }
  const text = makeText(had?.text ?? null);
  const secrets = findSecrets(text, knownKeys());
  if (secrets.length) return { ok: false, error: secretMessage(secrets) };
  if (had && had.text === text) return { ok: true }; // nothing changed
  // Keep the old text first, so any change can be put back (Earlier versions on the Brain page).
  // Not when the old text holds a key (say, one just removed in Notepad): copying it would keep the key.
  let versionWarning;
  let versionId = null; // the earlier text's version (Recently approved's Undo puts exactly this one back)
  if (had && findSecrets(had.text, knownKeys()).length) {
    versionWarning = `The earlier text of ${clean} wasn't kept as a version, because it looked like it held a key or password.`;
  } else if (had) {
    try {
      versionId = (await folder().saveVersion(clean, toDisk(had.text, had.bom))) ?? null;
    } catch (err) {
      return { ok: false, error: `Not saved, so nothing is lost: the earlier version of ${clean} couldn't be kept (${errorText(err, "unknown problem")}).` };
    }
  }
  try {
    await folder().write(clean, toDisk(text, had?.bom ?? false));
  } catch (err) {
    return { ok: false, error: errorText(err, "Couldn't save the note.") };
  }
  cache.delete(clean);
  let warning;
  if (clean !== "changelog.md") {
    try {
      await logChange({ file: clean, action: had ? action : "create", seat, approver });
    } catch (err) {
      // The note itself is saved; say so rather than failing (a retry would add the text twice).
      warning = `Saved ${clean}, but the changelog line couldn't be added (${errorText(err, "unknown problem")}).`;
    }
  }
  emit("brain");
  const note = [versionWarning, warning].filter(Boolean).join(" ");
  return { ok: true, created: !had, changed: true, versionId, text, ...(note ? { warning: note } : {}) };
}

async function logChange(entry) {
  const current = await readFresh("changelog.md");
  await folder().write("changelog.md", toDisk(appendChangelog(current?.text ?? "", changelogLine(entry)), current?.bom ?? false));
  cache.delete("changelog.md");
}

/**
 * Add an AI's own Brain suggestions (from suggest.js) to the review queue.
 * @returns {{ file, ok, error? }[]}  shown under the answer
 */
export async function queueSuggestions(suggestions, { seat, seatId, modelId, from, why }) {
  const out = [];
  for (const s of suggestions) {
    const r = await proposeChange({ file: s.file, action: "append", text: s.text, seat, seatId, modelId, from, why });
    out.push(r.ok ? { file: r.proposal.file, ok: true } : { file: s.file, ok: false, error: r.error });
  }
  return out;
}

// ---------- Earlier versions ----------

/** A note's earlier versions, newest first: [{ id, bytes, at: Date }]. */
export async function listVersions(path) {
  try {
    const rows = await folder().listVersions(path);
    return rows.map(([id, bytes]) => ({ id, bytes, at: new Date(Number(id)) }));
  } catch {
    return [];
  }
}

/** The text of one earlier version ("\n" line endings). */
export async function readVersion(path, id) {
  return fromDisk(await folder().readVersion(path, id)).text;
}

/**
 * "Put this version back": the note gets the earlier text again. The text it had
 * until now is kept as a version too, so this can be undone the same way.
 */
export function restoreVersion(path, id, { expect } = {}) {
  return oneAtATime(() => restoreNow(path, id, { expect }));
}

// The work of restoreVersion, for callers already in the oneAtATime queue (it would wait on itself).
async function restoreNow(path, id, { expect } = {}) {
  let text;
  try {
    text = await readVersion(path, id);
  } catch (err) {
    return { ok: false, error: errorText(err, "That earlier version couldn't be read.") };
  }
  return writeNow(path, () => text, { seat: "You", approver: "you", action: "restore", expect });
}

// ---------- The review queue ----------

export async function loadQueue() {
  return get("brainQueue", []);
}

/**
 * An AI (or the person) suggests a change. Nothing is written yet.
 * @returns {{ ok: true, proposal } | { ok: false, error }}
 */
export function proposeChange(input) {
  return oneAtATime(async () => {
    const result = propose(await loadQueue(), input, { knownKeys: knownKeys() });
    if (!result.ok) return result;
    if (result.duplicate) return { ok: true, proposal: result.proposal, duplicate: true };
    await set("brainQueue", result.queue);
    emit("brain");
    return { ok: true, proposal: result.proposal };
  });
}

/**
 * Delete a note, or a whole folder ("projects/old-trip/"), from the Brain. On Windows it
 * goes to the Recycle Bin. The page asks first; this just does it, logs it, and drops
 * any waiting suggestions for what was deleted.
 * @returns {Promise<{ ok: true, file } | { ok: false, error }>}
 */
export function deleteFromBrain(path, { seat = "You", approver = "you" } = {}) {
  return oneAtATime(() => removeNow(path, { seat, approver }));
}

async function removeNow(path, { seat, approver }) {
  const isNote = /\.md$/i.test(String(path ?? "").trim());
  const clean = isNote ? cleanNotePath(path) : cleanFolderPath(path);
  if (!clean) return { ok: false, error: `"${path}" isn't a note or folder in the Brain.` };
  if (isProtectedPath(clean)) return { ok: false, error: `${clean} is one of the notes Roundtable needs, so it can't be deleted. You can clear its text instead.` };
  try {
    await folder().remove(clean);
  } catch (err) {
    return { ok: false, error: errorText(err, `Couldn't delete ${clean}.`) };
  }
  const prefix = isNote ? null : `${clean}/`;
  const gone = (f) => (prefix ? String(f).startsWith(prefix) : f === clean);
  for (const k of [...cache.keys()]) if (gone(k)) cache.delete(k);
  await logChange({ file: isNote ? clean : prefix, action: isNote ? "deleted" : "folder deleted", seat, approver });
  // Suggestions for something that's gone can't be approved any more.
  await set("brainQueue", (await loadQueue()).filter((x) => !gone(x.file)));
  emit("brain");
  return { ok: true, file: isNote ? clean : prefix };
}

/** "Approve": write the change to its note (from a fresh read) and log it. */
export function approveChange(id, { approver = "you" } = {}) {
  return oneAtATime(async () => {
    const p = (await loadQueue()).find((x) => x.id === id);
    if (!p) return { ok: false, error: "That change isn't waiting any more." };
    if (p.action === "delete") {
      // Tidy up "delete", approved: gone from the Brain (Windows: the Recycle Bin).
      // removeNow also drops this suggestion (and any others for the same note) from the queue.
      return removeNow(p.file, { seat: p.seat, approver });
    }
    if (p.action === "archive") {
      // Tidy up "archive": the note moves to archive/, which the page keeps out of the way
      // (folded at the bottom of the list, off the map, never sent to the AIs).
      const to = `archive/${p.file}`;
      let moved;
      try {
        moved = await folder().move(p.file, to);
      } catch (err) {
        return { ok: false, error: errorText(err, `Couldn't move ${p.file}.`) };
      }
      cache.delete(p.file);
      await logChange({ file: p.file, action: `archived to ${moved}`, seat: p.seat, approver });
      await set("brainQueue", dropProposal(await loadQueue(), id));
      emit("brain");
      return { ok: true, file: moved };
    }
    const result = await writeNow(p.file, (current) => applyProposal(current, p), { seat: p.seat, approver, action: p.action });
    if (!result.ok) return result;
    await set("brainQueue", dropProposal(await loadQueue(), id));
    await rememberApproval(p, result);
    emit("brain");
    return { ...result, file: p.file };
  });
}

// ---------- Recently approved (Brain Suggestions), each with Undo ----------
// The last 10 approvals are kept (in app data, not in the notes). Undo of a new note deletes it
// (normally to the Recycle Bin); Undo of a change puts back the version saved just before it.
// Either way only if the note hasn't changed since, so nothing written later is lost.

export const MAX_RECENT = 10;

/** Pure: a short fingerprint of a note's text, so Undo can tell it changed without keeping a copy. */
export function textPrint(text) {
  const s = String(text ?? "");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `${s.length}:${(h >>> 0).toString(36)}`;
}

async function rememberApproval(p, result) {
  // Nothing changed, or the old text wasn't kept (it looked like it held a key): nothing safe to undo.
  if (!result.changed || (!result.created && !result.versionId)) return;
  const entry = { id: p.id, file: p.file, action: p.action, seat: p.seat ?? "", why: p.why ?? "", at: new Date().toISOString(), created: Boolean(result.created), versionId: result.versionId ?? null, after: textPrint(result.text) };
  const list = [entry, ...(await get("brainApproved", []))].slice(0, MAX_RECENT);
  await set("brainApproved", list);
}

/** The recent approvals, newest first: [{ id, file, action, seat, why, at, created, versionId }]. */
export async function recentApprovals() {
  return (await get("brainApproved", [])).map(({ after, ...rest }) => rest);
}

/**
 * Undo one approval.
 * @returns {Promise<{ ok: true } | { ok: false, error }>}
 */
export function undoApproval(id) {
  // In the same queue as every Brain write, so an approval or save at the same moment (Growth Mode
  // during a run) can't slip in between the checks below and the undo itself.
  return oneAtATime(async () => {
    const e = (await get("brainApproved", [])).find((x) => x.id === id);
    if (!e) return { ok: false, error: "That approval can't be undone any more." };
    const now = await readNote(e.file);
    if (now === null && !e.created) return { ok: false, error: `${e.file} isn't in the Brain any more, so there's nothing to put back.` };
    if (now !== null && textPrint(now) !== e.after) return { ok: false, error: `${e.file} has changed since it was approved, so Undo would lose that change. Open the note and use Earlier versions instead.` };
    let r;
    // removeNow / restoreNow, not deleteFromBrain / restoreVersion: those wait for this queue, which is busy with this undo.
    if (e.created) r = now === null ? { ok: true } : await removeNow(e.file, { seat: "You", approver: "you (undo)" });
    else if (e.versionId) r = await restoreNow(e.file, e.versionId, { expect: now }); // refused if it changes in between
    else r = { ok: false, error: `No earlier version of ${e.file} was kept, so it can't be put back. Open the note to change it.` };
    if (r.ok) await set("brainApproved", (await get("brainApproved", [])).filter((x) => x.id !== id));
    return r.ok ? { ok: true } : r;
  });
}

/** "Reject": drop it. The note is never touched. */
export function rejectChange(id) {
  return oneAtATime(async () => {
    await set("brainQueue", dropProposal(await loadQueue(), id));
    emit("brain");
  });
}

/** "Edit": change the suggested text (or file) before approving. Checked like a new proposal. */
export function editChange(id, patch) {
  return oneAtATime(async () => {
    const queue = await loadQueue();
    const p = queue.find((x) => x.id === id);
    if (!p) return { ok: false, error: "That change isn't waiting any more." };
    // Run the same checks as a new proposal (name, empty, length, secrets).
    const check = propose([], { ...p, ...patch }, { knownKeys: knownKeys() });
    if (!check.ok) return check;
    await set("brainQueue", editProposal(queue, id, patch));
    emit("brain");
    return { ok: true };
  });
}

// ---------- Using the brain ----------

/**
 * Private notes are never sent to an AI: anything in a private/ folder, or a note
 * whose first lines say "private: true" (or "Private: yes").
 */
export function isPrivateNote(path, text = "") {
  if (/^private\//i.test(path) || /\/private\//i.test(path)) return true;
  return hasPrivateFrontmatter(text);
}

/** Which notes to read first when there are many (only the first 200 or 300 are read): the ones every question uses, then skills. */
export function readOrder(path) {
  if (path === "map.md" || path === "corrections.md") return 0;
  // Archived and private folders are never sent to an AI: put them last so they never crowd live notes out of the 200-note limit.
  if (isArchived(path) || /^private\//i.test(path) || /\/private\//i.test(path)) return 5;
  if (path.startsWith("me/")) return 1;
  if (path.startsWith("skills/")) return 2;
  // Saved answers from Home > Schedules pile up fast: they come after live notes, so they never push your own notes out.
  if (/^schedules\//i.test(path)) return 4;
  return 3;
}

/**
 * Read the notes (small ones only), for picking context and skills.
 * Notes that look like they hold a key or password are left out (and named),
 * so a key typed into a note in Notepad never reaches an AI.
 * Notes over `maxBytes` (20 KB) are left out too, and NAMED in `tooBig` (before, they vanished from every
 * prompt without a word); the Brain page and "Check Brain health" show them.
 * @returns {{ files: {path, text}[], blocked: string[], tooBig: string[] }}
 */
async function readAll({ limit = 200, maxBytes = MAX_NOTE_BYTES } = {}) {
  const all = await listNotes();
  const tooBig = all.filter((f) => f.bytes > maxBytes && /\.md$/i.test(f.path) && !isArchived(f.path)).map((f) => f.path).sort();
  if (tooBig.length && tooBig.join() !== warnedTooBig && (warnedTooBig = tooBig.join())) console.warn(`Roundtable: ${tooBig.length === 1 ? "this note is" : "these notes are"} over ${maxBytes / 1000} KB, so no AI is sent ${tooBig.length === 1 ? "it" : "them"}: ${tooBig.join(", ")}`);
  const list = all
    .filter((f) => f.bytes <= maxBytes)
    .sort((a, b) => readOrder(a.path) - readOrder(b.path) || a.path.localeCompare(b.path))
    .slice(0, limit);
  const files = [];
  const privateNotes = [];
  const blocked = [];
  const unreadable = [];
  const searchOnly = []; // private and archived notes: searchable on the Brain page, never sent to an AI
  const keys = knownKeys();
  for (const f of list) {
    const hit = cache.get(f.path);
    // Same last-change time and size: the cached text is current.
    let text = hit && f.modified && hit.modified === f.modified && hit.bytes === f.bytes ? hit.text : null;
    if (text == null) {
      try {
        const got = await readFresh(f.path);
        if (!got) continue;
        text = got.text;
        cache.set(f.path, { text, modified: f.modified, bytes: f.bytes });
      } catch {
        unreadable.push(f.path); // not UTF-8, locked...: the Brain page lists these
        continue;
      }
    }
    if (findSecrets(text, keys).length) blocked.push(f.path);
    else if (isPrivateNote(f.path, text) || isArchived(f.path)) { privateNotes.push(f.path); searchOnly.push({ path: f.path, text }); } // archived: kept on the PC, never sent
    else files.push({ path: f.path, text });
  }
  return { files, blocked, unreadable, private: privateNotes, searchOnly, tooBig };
}
let warnedTooBig = ""; // the console warning is written once per list of too-big notes, not on every question

/** Notes in archive/ (Tidy up's Archive, and the old archive/deleted/): kept on the PC, out of the way. */
export function isArchived(path) {
  return /^archive\//i.test(path);
}

/** True when the brain should be sent with questions (Brain page switch, on by default). */
export function brainOn() {
  return state.settings.brainInPrompts !== false;
}

/**
 * The notes to send with a question.
 * @returns {{ notes: {path, text, why, cut}[], blocked: string[] }}  blocked = notes left out because they look like they hold a key
 */
/** meaning: false skips "Find notes by meaning" (no Ollama call), e.g. for the composer's preview while typing. */
export async function notesFor(question, { project = null, budget, mode = "chat", role = null, meaning = true } = {}) {
  if (!brainOn()) return { notes: [], blocked: [] };
  try {
    const { files, blocked } = await readAll();
    let prefer = [];
    if (meaning && state.settings.brainMeaning) {
      // "Find notes by meaning" (Brain page): free, on this PC; falls back to words if Ollama isn't there.
      prefer = await meaningMatchesQuick(question, files).then((m) => m.slice(0, MAX_MEANING).map((x) => x.path)).catch(() => []);
    }
    return { notes: pickNotes(question, files, { prefer, project, mode, role, ...(budget ? { budget } : {}) }), blocked };
  } catch (err) {
    console.warn("Roundtable: couldn't read the Brain for this question.", err);
    return { notes: [], blocked: [] };
  }
}

/**
 * The notes a project's seats may look at (search, read one, reusable assets): the same ones a chat
 * may be sent, so private, archived and key-like notes never reach a seat. Empty when the Brain is off.
 */
export async function notesForSeats() {
  if (!brainOn()) return [];
  try {
    return (await readAll()).files;
  } catch {
    return [];
  }
}

/**
 * Save a seat's learning straight away (Growth Mode "guided" or "auto"). It goes through the
 * suggestion queue and is approved at once, so the changelog and the note's versions record it
 * and it can be undone like any approved change.
 * @returns {Promise<{ ok: true } | { ok: false, error }>}
 */
export async function saveLearning(file, text, { seat, seatId, modelId, from, why }) {
  // Only a NEW note is saved straight away: adding to a note that's already there (maybe the person's
  // own, or the same learning from an earlier round) waits in Brain suggestions instead.
  if ((await readNote(file)) !== null) return { ok: false, error: `${file} is already in the Brain, so the addition waits for your OK.` };
  const r = await proposeChange({ file, action: "append", text, seat, seatId, modelId, from, why });
  if (!r.ok) return r;
  if (r.duplicate) return { ok: false, error: "The same addition is already waiting in Brain suggestions." };
  return approveChange(r.proposal.id, { approver: "Growth Mode" });
}

/** Skills (/commands) from skills/*.md (a skill that looks like it holds a key is left out). */
export async function loadSkills() {
  try {
    return skillsFrom((await readAll()).files);
  } catch {
    return [];
  }
}

/** Every note with its text (for the map's links and search), plus the ones left out: { files, blocked, unreadable }. */
export async function readAllNotes() {
  return readAll({ limit: 300 });
}

// ---------- Moving old data in (once) ----------

/**
 * Move Notes, pinned insights and saved prompts into the brain. The old saved
 * data stays where it was. main.js marks it done only when nothing failed.
 * @returns {{ moved: number, skipped: number, failed: number }}
 */
export async function migrateOldData() {
  const existing = new Set((await listNotes()).map((f) => f.path));
  const { files } = await readAll({ limit: 300 });
  const plan = planMigration({
    notes: await get("notes", []),
    insights: await get("insights", []),
    prompts: await get("prompts", []),
    existing,
    learnings: (await readNote("learnings.md")) ?? null,
    skillBodies: skillsFrom(files).map((s) => s.body),
    knownKeys: knownKeys(),
  });
  let moved = 0;
  let failed = 0;
  const seat = "Roundtable (moved from the old version)";
  for (const w of plan.writes) {
    const result = w.action === "append" ? await appendToNote(w.path, w.text, { seat, action: "move" }) : await writeNote(w.path, w.text, { seat, action: "create" });
    if (result.ok) moved++;
    else failed++;
  }
  return { moved, skipped: plan.skipped, failed };
}
