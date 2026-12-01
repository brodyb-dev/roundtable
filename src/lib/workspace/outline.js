// workspace/outline.js – a compact map of a project's files for every seat's prompt (about 150 tokens).
//
// fileContext (loop.js) sends the text of the files that fit. The files that DIDN'T fit used to be only
// names, so a seat guessed what was inside them. The outline adds, for those files, their size and what
// they hold at a glance: a Markdown note's first heading, an HTML page's <title>, or the function names
// a script or OpenSCAD model defines. It costs a few dozen tokens instead of the whole file.

/** About 150 tokens of outline at most (characters). */
export const OUTLINE_CHARS = 600;
/** Only the start of a file is read for its outline (a heading or the first functions are near the top). */
const HEAD_CHARS = 8000;
/** Kinds of file a gist can be found in, and the biggest one read for it (data files only get their size). */
const GIST_FILE = /\.(md|txt|html?|m?js|cjs|ts|py|scad)$/i;
const GIST_MAX_BYTES = 200_000;

/** Pure: a file size in plain words ("820 B", "4.2 KB", "1.3 MB"). */
export function sizeText(bytes) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

/** Pure: what a file holds at a glance (a heading, a title, or its function names), or "". */
export function fileGist(path, text) {
  const t = String(text ?? "").slice(0, HEAD_CHARS);
  const name = String(path ?? "").toLowerCase();
  const tidy = (s) => s.replace(/\s+/g, " ").trim().slice(0, 60);
  if (/\.(md|txt)$/.test(name)) {
    const h = /^#{1,3}\s+(.+)$/m.exec(t) ?? /^\s*(\S.{0,80})$/m.exec(t);
    return h ? tidy(h[1]) : "";
  }
  if (/\.html?$/.test(name)) {
    const title = /<title[^>]*>([^<]{1,120})<\/title>/i.exec(t) ?? /<h1[^>]*>([^<]{1,120})<\/h1>/i.exec(t);
    return title ? `"${tidy(title[1])}"` : "";
  }
  // Scripts and OpenSCAD: the names of what they define (exported first), at most 5.
  let names = [];
  if (/\.(m?js|cjs|ts|py)$/.test(name)) {
    const exported = [...t.matchAll(/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
    const defs = [...t.matchAll(/^(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)|^def\s+([A-Za-z_]\w*)|^class\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1] ?? m[2] ?? m[3]);
    names = exported.length ? exported : defs;
  } else if (/\.scad$/.test(name)) {
    names = [...t.matchAll(/^\s*(?:module|function)\s+([A-Za-z_]\w*)/gm)].map((m) => m[1]);
  } else if (/\.css$/.test(name)) {
    return "";
  }
  names = [...new Set(names)];
  return names.length ? `defines ${names.slice(0, 5).join(", ")}${names.length > 5 ? ", ..." : ""}` : "";
}

/**
 * The outline lines for files whose text isn't in the prompt: "- data.csv (1.3 MB)",
 * "- notes/plan.md (6.0 KB): Plan for the dashboard". Stops adding details once `max` characters are used
 * (the rest are named in the files line anyway).
 * @param {[string, number][]} rows  [path, bytes] of the files to outline
 * @param {(path: string) => Promise<string>} read
 * @param {(path: string) => boolean} isText  only text files are read for a gist
 */
export async function projectOutline(rows, read, isText, { max = OUTLINE_CHARS } = {}) {
  const lines = [];
  let used = 0;
  for (const [path, bytes] of rows) {
    if (used >= max) break;
    let gist = "";
    if (isText(path) && GIST_FILE.test(path) && bytes <= GIST_MAX_BYTES) {
      try {
        gist = fileGist(path, await read(path));
      } catch {
        gist = ""; // a file that can't be read just gets its size
      }
    }
    const line = `- ${path} (${sizeText(bytes)})${gist ? `: ${gist}` : ""}`;
    used += line.length + 1;
    lines.push(line);
  }
  return lines;
}
