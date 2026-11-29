// brain/select.js – the Brain list's Select mode: which picked notes and folders get deleted.
// Pure (no screen code), so it's tested.
//
// Folders are picked as "folder/" (with the slash), notes as their path ("ideas/x.md").

/**
 * Pure: what to delete for a set of picked paths, in a safe order.
 * - A note or folder inside a picked folder is left out (the folder takes it with it).
 * - Notes and folders Roundtable needs (isProtected) are skipped and listed in `kept`.
 * - Deeper folders come first, so nothing is deleted twice.
 * @param {Iterable<string>} picked
 * @param {(path: string) => boolean} isProtected  gets a note path or a folder path without the slash
 * @returns {{ targets: string[], kept: string[] }}
 */
export function pickedTargets(picked, isProtected = () => false) {
  const all = [...new Set(picked ?? [])].filter(Boolean);
  const folders = all.filter((p) => p.endsWith("/"));
  const insideOther = (p) => folders.some((f) => f !== p && p.startsWith(f));
  const kept = [];
  const targets = [];
  for (const p of all) {
    if (insideOther(p)) continue;
    if (isProtected(p.endsWith("/") ? p.slice(0, -1) : p)) kept.push(p);
    else targets.push(p);
  }
  const depth = (p) => p.replace(/\/$/, "").split("/").length; // "b/" and "a.md" are both at the top
  targets.sort((a, b) => depth(b) - depth(a) || a.localeCompare(b));
  return { targets, kept };
}

/** Pure: how many notes a delete removes (picked notes plus every note inside picked folders). */
export function notesCovered(targets, files) {
  const paths = (files ?? []).map((f) => f.path ?? f);
  return paths.filter((p) => targets.some((t) => (t.endsWith("/") ? p.startsWith(t) : p === t))).length;
}
