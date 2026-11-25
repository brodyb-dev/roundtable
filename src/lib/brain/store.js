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
import { cleanNotePath } from "./paths.js";
import { findSecrets, secretMessage } from "./secrets.js";
import { propose, dropProposal, editProposal, applyProposal } from "./queue.js";
import { changelogLine, appendChangelog } from "./changelog.js";
import { skillsFrom } from "./skills.js";
import { pickNotes } from "./context.js";
import { planMigration } from "./migrate.js";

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
  return {
    disk,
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
// Cleared after every save and when the Brain page reloads the list.
const cache = new Map(); // path -> { text, bom, modified }

/** The person's saved API keys, so they can be caught if pasted into a note. */
function knownKeys() {
  return Object.values(state.apiKeys ?? {}).filter((k) => typeof k === "string");
}

// ---------- Reading ----------

/** Every note: [{ path, bytes, modified }] (modified = seconds since 1970). */
export async function listNotes() {
  const rows = await folder().list();
  return rows.map(([path, bytes, modified]) => ({ path, bytes, modified }));
}

/** One note's text (with "\n" line endings), or null if it doesn't exist. */
export async function readNote(path, { modified } = {}) {
  const hit = cache.get(path);
  if (hit && (modified === undefined || hit.modified === modified)) return hit.text;
  try {
    const { text, bom } = fromDisk(await folder().read(path));
    cache.set(path, { text, bom, modified });
    return text;
  } catch {
    return null;
  }
}

/** Forget what was read (the Brain page's Refresh, or after Notepad edits). */
export function forgetReads() {
  cache.clear();
}

/** Open a note in Notepad, or the whole folder when `path` is empty. */
export async function openInNotepad(path = "") {
  return folder().open(path);
}

// ---------- Writing ----------

/**
 * Save a note and add a changelog line. Every write in the app goes through here.
 * Keeps the file's BOM if it had one, and always writes Windows line endings.
 * @returns {{ ok: true } | { ok: false, error }}
 */
export async function writeNote(path, text, { seat = "You", approver = "you", action = "edit" } = {}) {
  const clean = cleanNotePath(path);
  if (!clean) return { ok: false, error: `"${path}" isn't a note name the Brain can use.` };
  const secrets = findSecrets(text, knownKeys());
  if (secrets.length) return { ok: false, error: secretMessage(secrets) };
  const had = cache.get(clean) ?? (await readRaw(clean));
  try {
    await folder().write(clean, toDisk(text, had?.bom ?? false));
    cache.delete(clean);
    if (clean !== "changelog.md") await logChange({ file: clean, action: had ? action : "create", seat, approver });
  } catch (err) {
    return { ok: false, error: typeof err === "string" ? err : err?.message || "Couldn't save the note." };
  }
  emit("brain");
  return { ok: true };
}

async function readRaw(path) {
  try {
    return fromDisk(await folder().read(path));
  } catch {
    return null;
  }
}

async function logChange(entry) {
  const current = await readRaw("changelog.md");
  await folder().write("changelog.md", toDisk(appendChangelog(current?.text ?? "", changelogLine(entry)), current?.bom ?? false));
  cache.delete("changelog.md");
}

// ---------- The review queue ----------

export async function loadQueue() {
  return get("brainQueue", []);
}

/**
 * An AI (or the person) suggests a change. Nothing is written yet.
 * @returns {{ ok: true, proposal } | { ok: false, error }}
 */
export async function proposeChange(input) {
  const result = propose(await loadQueue(), input, { knownKeys: knownKeys() });
  if (!result.ok) return result;
  await set("brainQueue", result.queue);
  emit("brain");
  return { ok: true, proposal: result.proposal };
}

/** "Approve": write the change to its note and log it. */
export async function approveChange(id, { approver = "you" } = {}) {
  const queue = await loadQueue();
  const p = queue.find((x) => x.id === id);
  if (!p) return { ok: false, error: "That change isn't waiting any more." };
  const current = (await readRaw(p.file))?.text ?? null;
  const result = await writeNote(p.file, applyProposal(current, p), { seat: p.seat, approver, action: p.action });
  if (!result.ok) return result;
  await set("brainQueue", dropProposal(await loadQueue(), id));
  emit("brain");
  return { ok: true, file: p.file };
}

/** "Reject": drop it. The note is never touched. */
export async function rejectChange(id) {
  await set("brainQueue", dropProposal(await loadQueue(), id));
  emit("brain");
}

/** "Edit": change the suggested text (or file) before approving. Checked like a new proposal. */
export async function editChange(id, patch) {
  if (patch.text !== undefined) {
    const secrets = findSecrets(patch.text, knownKeys());
    if (secrets.length) return { ok: false, error: secretMessage(secrets) };
  }
  if (patch.file !== undefined && !cleanNotePath(patch.file)) return { ok: false, error: `"${patch.file}" isn't a note name the Brain can use.` };
  await set("brainQueue", editProposal(await loadQueue(), id, patch));
  emit("brain");
  return { ok: true };
}

// ---------- Using the brain ----------

/** Read every note (small ones only), for picking context and skills. */
async function readAll({ limit = 80, maxBytes = 20_000 } = {}) {
  const list = (await listNotes()).filter((f) => f.bytes <= maxBytes).slice(0, limit);
  const out = [];
  for (const f of list) {
    const text = await readNote(f.path, { modified: f.modified });
    if (text != null) out.push({ path: f.path, text });
  }
  return out;
}

/** True when the brain should be sent with questions (Brain page switch, on by default). */
export function brainOn() {
  return state.settings.brainInPrompts !== false;
}

/** The notes to send with a question: [{ path, text, why, cut }]. Empty when the Brain is off or unreadable. */
export async function notesFor(question) {
  if (!brainOn()) return [];
  try {
    return pickNotes(question, await readAll());
  } catch (err) {
    console.warn("Roundtable: couldn't read the Brain for this question.", err);
    return [];
  }
}

/** Skills (/commands) from skills/*.md. */
export async function loadSkills() {
  try {
    return skillsFrom(await readAll());
  } catch {
    return [];
  }
}

/** Every note with its text, for the map's links and search. */
export async function readAllNotes() {
  return readAll({ limit: 150 });
}

// ---------- Moving old data in (once) ----------

/**
 * Move Notes, pinned insights and saved prompts into the brain. The old saved
 * data stays where it was. Runs once (settings.brainMigrated).
 * @returns {{ moved: number, skipped: number }}
 */
export async function migrateOldData() {
  const existing = new Set((await listNotes()).map((f) => f.path));
  const plan = planMigration({
    notes: await get("notes", []),
    insights: await get("insights", []),
    prompts: await get("prompts", []),
    existing,
    learnings: (await readRaw("learnings.md"))?.text ?? null,
    knownKeys: knownKeys(),
  });
  let moved = 0;
  for (const w of plan.writes) {
    const current = (await readRaw(w.path))?.text ?? null;
    const text = w.action === "append" ? applyProposal(current, { action: "append", text: w.text }) : w.text;
    const result = await writeNote(w.path, text, { seat: "Roundtable (moved from the old version)", approver: "you", action: "move" });
    if (result.ok) moved++;
  }
  return { moved, skipped: plan.skipped };
}
