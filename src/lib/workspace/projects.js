// workspace/projects.js – making, opening and saving Workspace projects.
//
// A project is a real folder (Documents\Round Table Projects\<folder>) with
// its starter files, plus Roundtable's own record of it in
// .roundtable\project.json: the goal, the seats, the conversation and the run.
// A new project also gets its notes folder in the Brain (projects/<folder>/),
// so every AI that works on it later finds its goal, decisions and progress.

import { projectIO, folderFor } from "./fs.js";
import { starterFiles, templateById } from "./templates.js";
import { newProject, resumeState } from "./loop.js";
import { projectFiles as brainProjectFiles } from "../brain/projects.js";

/** Every project, newest first: [{ folder, name, kind, status, modified }]. */
export async function listProjects() {
  const io = projectIO();
  const rows = await io.listProjects();
  const out = [];
  for (const [folder, modified] of rows) {
    let meta = null;
    try {
      meta = parseMeta(await io.readMeta(folder));
    } catch {
      // a project without a readable record still shows, by its folder name
    }
    out.push({ folder, name: meta?.name ?? folder, kind: meta?.kind ?? "blank", status: statusOf(meta), modified });
  }
  return out;
}

/** "Working", "Needs you", "Done", "Paused" or "New", for the project list. */
export function statusOf(meta) {
  const s = meta?.run?.status;
  if (!s || s === "idle") return meta?.messages?.length ? "Idle" : "New";
  return { planning: "Working", running: "Working", ready: "Needs you", questions: "Needs you", stuck: "Needs you", waiting: "Your turn", paused: meta.run.pausedFor === "needs-you" ? "Needs you" : "Paused", stopped: "Paused", done: "Done" }[s] ?? "Idle";
}

function parseMeta(text) {
  if (!text) return null;
  const data = JSON.parse(text);
  return data && typeof data === "object" ? data : null;
}

/**
 * Make a project: its folder, starter files, record and Brain notes.
 * @param {{ name: string, kind: string, goal?: string, seats: object[], writeBrainNote?: (path, text) => Promise<{ok}> }} p
 * @returns {Promise<object>} the project record
 */
export async function createProject({ name, kind, goal = "", seats, writeBrainNote }) {
  const io = projectIO();
  const folder = await io.createProject(folderFor(name));
  for (const f of starterFiles(name, kind, goal)) await io.writeFile(folder, f.path, f.text);
  const t = templateById(kind);
  const project = newProject({ folder, name: String(name).trim() || folder, kind: t.id, goal: goal.trim(), checks: t.checks, seats });
  await saveProject(project);
  if (writeBrainNote) {
    // Brain notes for the project (never replacing notes that are already there).
    for (const f of brainProjectFiles(project.name, t.id, goal)) {
      try {
        await writeBrainNote(f.path.replace(/^projects\/[^/]+/, `projects/${folder}`), f.text);
      } catch {
        // the project works without its Brain notes
      }
    }
  }
  return project;
}

/** Open a project's record (after a restart, a half-done step becomes "paused"). */
export async function loadProject(folder) {
  const meta = parseMeta(await projectIO().readMeta(folder));
  if (!meta) throw new Error(`The project "${folder}" has no Roundtable record yet.`);
  meta.folder = folder;
  return resumeState(meta);
}

/**
 * Delete a project. Its folder moves to Round Table Projects\.deleted (kept,
 * not erased), so it leaves the project list and its tasks leave Home.
 * @returns {Promise<string>} where the files went
 */
export async function deleteProject(folder) {
  return projectIO().removeProject(folder);
}

// Saves of one project wait their turn (one queue per folder), so an older save that finishes
// late can't overwrite a newer one. Another project's saves don't wait on these.
const saveQueues = new Map();

/** Save a project's record. The conversation is trimmed to the newest 400 messages. */
export async function saveProject(project) {
  // The text is made now (not when its turn comes), so the save holds the project as it is at this call.
  const keep = { ...project, messages: (project.messages ?? []).slice(-400) };
  const text = JSON.stringify(keep, null, 1);
  const folder = project.folder;
  const run = (saveQueues.get(folder) ?? Promise.resolve()).then(() => projectIO().writeMeta(folder, text));
  const settled = run.catch(() => {}); // the queue goes on after a failed save; the caller still sees the error
  saveQueues.set(folder, settled);
  settled.then(() => saveQueues.get(folder) === settled && saveQueues.delete(folder)); // forget an idle queue
  return run;
}

/** Commands running now (run ids), so Stop can end them. */
const running = new Set();
let runCount = 0;

/** Stop every command that's running (the Stop button). */
export async function stopCommands() {
  for (const id of running) await projectIO().stopRun?.(id);
}

/** Encode binary data (Uint8Array / ArrayBuffer) as base64 for projectIO().writeBytes. */
function toBase64(data) {
  if (typeof data === "string") return data;
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** The files API the run loop uses, bound to one project folder. */
export function filesFor(folder) {
  const io = projectIO();
  return {
    list: () => io.listFiles(folder),
    read: (path) => io.readFile(folder, path),
    readBytes: (path) => io.readBytes(folder, path), // raw bytes, for the free fit check of binary STL models
    write: (path, text) => io.writeFile(folder, path, text),
    writeBytes: (path, data) => io.writeBytes(folder, path, toBase64(data)), // raw bytes (or base64), for restoring locked binary files
    remove: (path) => io.deleteFile(folder, path),
    checkpoint: (label, paths) => io.checkpoint(folder, label, paths),
    run: async (program, args) => {
      const id = `r${Date.now().toString(36)}${(runCount++).toString(36)}`;
      running.add(id);
      try {
        return await io.run(folder, program, args, id);
      } finally {
        running.delete(id);
      }
    },
  };
}
