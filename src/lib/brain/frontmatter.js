// frontmatter.js – pure YAML frontmatter and Obsidian-style [[wikilink]] helpers for the Brain.
// Zero dependencies, safe on untrusted Markdown text, and tested directly in tests/.

const FRONTMATTER_RE = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const CODE_BLOCK_RE = /```[\s\S]*?```/g;
const INLINE_CODE_RE = /`[^`\n]*`/g;
const WIKILINK_RE = /\[\[([^\]|#\n]{1,160})(?:[#|][^\]]*)?\]\]/g;

/** Strip surrounding quotes from a simple YAML scalar value. */
function unquote(raw) {
  const s = String(raw ?? "").trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1).trim();
  return s;
}

/** Parse an inline YAML array (`[a, b]`) or comma-separated scalar (`a, b`) into clean strings. */
function parseListValue(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return [];
  const inner = s.startsWith("[") && s.endsWith("]") ? s.slice(1, -1) : s;
  return inner.split(",").map((x) => unquote(x)).filter(Boolean);
}

/**
 * Pure: parse leading YAML frontmatter (`--- ... ---`) and extract metadata + clean preview text.
 * Never returns `"---"` as a preview line.
 * @returns {{ hasFrontmatter: boolean, raw: string, body: string, date: string, tags: string[], aliases: string[], summary: string, status: string, supersedes: string, isPrivate: boolean, heading: string, preview: string }}
 */
export function parseFrontmatter(text) {
  const str = String(text ?? "");
  const m = FRONTMATTER_RE.exec(str);
  const raw = m ? m[1] : "";
  const body = m ? str.slice(m[0].length) : str;

  let date = "";
  const tags = [];
  const aliases = [];
  let summary = "";
  let status = "";
  let supersedes = "";
  let isPrivate = false;

  if (raw) {
    const lines = raw.split(/\r?\n/);
    let listKey = null;
    for (const line of lines) {
      const listItem = /^\s*-\s+(.+)$/.exec(line);
      if (listItem && listKey) {
        const val = unquote(listItem[1]);
        if (val) {
          if (listKey === "tags") tags.push(val.toLowerCase());
          else if (listKey === "aliases") aliases.push(val);
        }
        continue;
      }
      const kv = /^\s*([a-zA-Z0-9_-]+)\s*:\s*(.*)$/.exec(line);
      if (!kv) {
        if (line.trim()) listKey = null;
        continue;
      }
      const key = kv[1].toLowerCase();
      const val = kv[2].trim();
      listKey = null;
      if (key === "date" || key === "updated_at") {
        const d = /^["']?(\d{4}-\d{2}-\d{2})/.exec(val)?.[1];
        if (d && (!date || key === "date")) date = d;
      } else if (key === "tags" || key === "tag") {
        if (!val) listKey = "tags";
        else for (const t of parseListValue(val)) tags.push(t.toLowerCase());
      } else if (key === "aliases" || key === "alias") {
        if (!val) listKey = "aliases";
        else for (const a of parseListValue(val)) aliases.push(a);
      } else if (key === "summary" || key === "description") {
        if (!summary) summary = unquote(val);
      } else if (key === "status") {
        status = unquote(val).toLowerCase();
      } else if (key === "supersedes") {
        supersedes = unquote(val);
      } else if (key === "private") {
        const cleanPrivate = unquote(val.replace(/\s+#.*$/, ""));
        if (/^(true|yes)$/i.test(cleanPrivate)) isPrivate = true;
      }
    }
  }

  const bodyLines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const headingLine = bodyLines.find((l) => /^#{1,3}\s+/.test(l)) ?? "";
  const heading = headingLine.replace(/^#{1,3}\s+/, "").trim();
  const firstLine = bodyLines.find((l) => !/^---+$/.test(l)) ?? "";
  const preview = summary || heading || firstLine.replace(/^#{1,6}\s+/, "").trim();

  return {
    hasFrontmatter: Boolean(m),
    raw,
    body,
    date,
    tags: [...new Set(tags)],
    aliases: [...new Set(aliases)],
    summary,
    status,
    supersedes,
    isPrivate,
    heading,
    preview,
  };
}

/**
 * Pure: true when a note marks itself private via `private: true` / `private: yes`,
 * anywhere inside its YAML frontmatter (even past line 5) or in its first 5 lines (the older rule,
 * which still counts when the note also has frontmatter, so no note that was private stops being private).
 */
export function hasPrivateFrontmatter(text) {
  if (parseFrontmatter(text).isPrivate) return true;
  return /^\s*private\s*:\s*["']?(true|yes)["']?(?:\s+#.*)?\s*$/im.test(String(text ?? "").split(/\r?\n/).slice(0, 5).join("\n"));
}

/** Pure: strip fenced code blocks and inline code spans before scanning for note links. */
export function stripCodeForLinks(text) {
  return String(text ?? "").replace(CODE_BLOCK_RE, "").replace(INLINE_CODE_RE, "");
}

/**
 * Pure: Obsidian-compatible [[wikilink]] target extraction.
 * Ignores code blocks/spans, strips `#heading` and `|alias`, normalizes slashes, and deduplicates.
 * @returns {string[]}
 */
export function extractWikiTargets(text) {
  const clean = stripCodeForLinks(text);
  const out = [];
  const seen = new Set();
  for (const m of clean.matchAll(WIKILINK_RE)) {
    const target = m[1].trim().replace(/\\/g, "/");
    if (!target) continue;
    const key = target.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(target);
  }
  return out;
}
