// workspace/dropped.js – files the person drops into a project (tested).
// Decides, for each file, where it goes and how it's saved. The saving itself is
// in workspaceView.js (it needs the desktop app).
//
//   text      (.txt, .md, .csv, code...)  -> an exact copy
//   document  (.pdf, .docx)               -> an exact copy, plus "<name>.txt" with its text, which
//                                            the AIs read (in full when a task names the file)
//   bytes     (pictures, anything else)   -> an exact copy
//
// Files land in the project's top folder. Nothing is replaced without asking.

import { cleanFilePath } from "./fs.js";
import { fileKind, DOCUMENT_TYPES, extensionOf } from "../files.js";

export const MAX_DROP_BYTES = 25 * 1024 * 1024; // same as MAX_DROP_BYTES in project_fs.rs
export const MAX_DROP_FILES = 20; // per drop

/**
 * @param {{name: string, size: number, type?: string}[]} files
 * @param {string[]} existing  paths already in the project
 * @returns {{ name, path, how: "text"|"document"|"bytes", textPath?: string, replaces: string[], problem?: string }[]}
 */
export function planDrop(files, existing = []) {
  const have = new Set(existing.map((p) => p.toLowerCase())); // Windows names ignore case
  const taken = new Set(); // paths already used by an earlier file in this same drop
  return files.slice(0, MAX_DROP_FILES).map((f, index) => {
    const name = f?.name ?? "";
    const path = cleanFilePath(name.replace(/[:*?"<>|]/g, "-"));
    if (!path || path.includes("/")) return { index, name, path: null, how: "bytes", replaces: [], problem: `${name || "That file"} has a name Windows or Roundtable can't use. Rename it, then drop it again.` };
    if (path && taken.has(path.toLowerCase())) return { index, name, path, how: "bytes", replaces: [], problem: `${name}: another dropped file has the same name, so only the first was added.` };
    if (f.size > MAX_DROP_BYTES) return { index, name, path, how: "bytes", replaces: [], problem: `${name} is over 25 MB, so it wasn't added. Put big files in the project folder yourself (Files > Open folder).` };
    const kind = fileKind(f);
    const how = kind === "text" ? "text" : DOCUMENT_TYPES[extensionOf(name)] ? "document" : "bytes";
    const textPath = how === "document" ? `${path}.txt` : undefined;
    const replaces = [path, textPath].filter((p) => p && have.has(p.toLowerCase()));
    taken.add(path.toLowerCase());
    return { index, name, path, how, textPath, replaces };
  });
}

/** "Added 3 files: a.pdf (+ its text), b.png, c.csv." for the conversation. */
export function dropNote(done) {
  if (!done.length) return "";
  const list = done.map((d) => (d.textPath ? `${d.path} (+ ${d.textPath} with its text)` : d.path)).join(", ");
  return `You added ${done.length === 1 ? "a file" : `${done.length} files`} to the project: ${list}.`;
}
