// paths.js – note names inside the brain folder (Documents\Round Table Brain).
// Same rules as safe_join in src-tauri/src/brain.rs, so the app never offers a
// name the Rust side would refuse.

import { isDeviceName } from "../workspace/fs.js";

const BAD_CHARS = /[:*?"<>|\u0000-\u001f]/;

/** True when one folder or file name part is unsafe (empty, hidden, trailing dot/space, bad chars, or Windows device name). */
const isBadPart = (part) => !part || part === "." || part === ".." || part.startsWith(".") || part.endsWith(".") || part.endsWith(" ") || BAD_CHARS.test(part) || isDeviceName(part);

/**
 * "projects\\Bakery\\goal.md" -> "projects/Bakery/goal.md", or null if it isn't a safe note name:
 * plain names only (no "..", no drive letter, no leading slash, no Windows device names), ending in .md.
 */
export function cleanNotePath(rel) {
  const text = String(rel ?? "").trim();
  if (!text || text.length > 200 || !text.toLowerCase().endsWith(".md")) return null;
  const parts = text.split(/[\\/]/);
  for (const part of parts) {
    if (isBadPart(part)) return null;
  }
  return parts.join("/");
}

/**
 * "projects\\old-trip\\" -> "projects/old-trip", or null if it isn't a safe folder name
 * (same part rules as cleanNotePath, no .md needed). Used by Delete for whole folders.
 */
export function cleanFolderPath(rel) {
  const text = String(rel ?? "").trim().replace(/[\\/]+$/, "");
  if (!text || text.length > 200) return null;
  const parts = text.split(/[\\/]/);
  for (const part of parts) {
    if (isBadPart(part)) return null;
  }
  return parts.join("/");
}

/** Notes and folders Roundtable needs (same list as is_protected in brain.rs): never deleted. */
const KEEP = new Set(["map.md", "learnings.md", "corrections.md", "changelog.md", "me/readme.md", "projects/readme.md", "skills/readme.md", "me", "projects", "skills"]);
export function isProtectedPath(rel) {
  return KEEP.has(String(rel ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase());
}

/** "Explain like I'm 5!" -> "explain-like-i-m-5" (for skill and file names). */
export function slug(text, fallback = "note") {
  const s = String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return s || fallback;
}

/** The top folder of a note ("projects/bakery/goal.md" -> "projects"), or "" for files at the top. */
export function topFolder(path) {
  const i = path.indexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

/** "projects/bakery/goal.md" -> "goal.md" */
export function baseName(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}
