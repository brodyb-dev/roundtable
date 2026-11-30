// markdown.js – turn a model's answer into safe HTML.
//
// SAFETY FIRST: model text could contain HTML like <img onerror=...> that
// would run code if we put it on the page as-is. So we ESCAPE everything
// first (< becomes &lt; and so on), and only then add our own few tags.
// Text from the model can therefore never become a real tag.
//
// Supported (on purpose, a small set): ``` code blocks ```, `inline code`,
// **bold**, *italic*, # headings, - bullet and 1. numbered lists, | pipe | tables |,
// > quotes, --- lines,
// [links](https://...), pictures ![description](https://...png), a line that
// is just a picture's web address, and paragraphs. Links must start with
// http(s):// and are opened in the user's browser by the app (see data-external).
// Pictures can be turned off in Settings > Privacy (then they show as links).

/** Replace the 5 characters that matter in HTML with safe "entities". */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// A safe link target, checked AFTER escaping: http(s) only, no spaces or quotes.
const SAFE_URL = /^https?:\/\/[^\s<>"']+$/i;
// Pictures an AI sends inline as data: common photo formats only (never SVG, which can hold code).
const SAFE_DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i;
// A web address that points at a picture file.
export const IMAGE_URL = /^https?:\/\/[^\s<>"']+\.(png|jpe?g|gif|webp)(\?[^\s<>"']*)?$/i;

let showImages = true;
/** Settings > Privacy > "Show pictures from links". */
export function setShowImages(on) {
  showImages = on;
}

/**
 * An <img> for a safe address (inside a button, so the bigger view opens with
 * the keyboard too), or null. `url` and `alt` are already escaped.
 */
function imageTag(url, alt) {
  if (!SAFE_URL.test(url) && !SAFE_DATA_IMAGE.test(url)) return null;
  if (!showImages) return SAFE_URL.test(url) ? `<a href="${url}" data-external="true" rel="noopener noreferrer">${alt || "Picture"}</a>` : "[picture]";
  const img = `<img class="chat-img" src="${url}" alt="${alt || "Picture"}" decoding="async" loading="lazy" referrerpolicy="no-referrer">`;
  return `<button type="button" class="pic-btn" aria-label="View picture ${alt || ""} larger">${img}</button>`.replace("picture  larger", "picture larger");
}

/** Inline formatting on one already-escaped line. */
function renderInline(escaped) {
  // 1. Pull out `code` first so nothing inside it gets formatted.
  //    \u0000 never appears in input (we strip it), so it's a safe marker.
  const codes = [];
  let out = escaped.replace(/`([^`]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });

  // 2a. Pictures: ![description](url). Unsafe addresses stay as plain text.
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, alt, url) => imageTag(url, alt) ?? whole);

  // 2b. Links: [text](url). Unsafe urls (javascript:, data:, ...) stay as plain text.
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (whole, label, url) =>
    SAFE_URL.test(url) ? `<a href="${url}" data-external="true" rel="noopener noreferrer">${label}</a>` : whole,
  );

  // 3. Bold, then italic.
  out = out.replace(/\*\*([^*]+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\*)/g, "$1<em>$2</em>");

  // 4. Put the code back.
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)]}</code>`);
}

// A table's second line: | --- | :---: | ---: | (at least two columns). Until it arrives (while an
// answer streams in) the first line stays plain text, so the page doesn't flicker into a table.
const TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/;
const MAX_TABLE_COLS = 20;

/** "| a | b |" -> ["a", "b"] (already-escaped text, so a cell can never become a tag). */
function tableCells(line) {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|")) t = t.slice(0, -1);
  return t.split("|").map((c) => c.trim());
}

/** A table from its header line, its --- line and its rows (all escaped). */
function tableHtml(head, sep, rows) {
  const cols = tableCells(head).slice(0, MAX_TABLE_COLS);
  const align = tableCells(sep).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : ""));
  const cell = (tag, text, i) => `<${tag}${align[i] ? ` style="text-align:${align[i]}"` : ""}>${renderInline(text ?? "")}</${tag}>`;
  const body = rows.map((r) => {
    const cells = tableCells(r);
    return `<tr>${cols.map((_, i) => cell("td", cells[i], i)).join("")}</tr>`;
  });
  return `<div class="md-table-wrap"><table class="md-table"><thead><tr>${cols.map((c, i) => cell("th", c, i)).join("")}</tr></thead><tbody>${body.join("")}</tbody></table></div>`;
}

/** Render lines that are not inside a code block. */
function renderBlocks(text) {
  const html = [];
  let paragraph = [];
  let list = null; // { tag: "ul" | "ol", items: [] }
  let quote = [];

  const flushParagraph = () => {
    if (paragraph.length) html.push(`<p>${paragraph.map(renderInline).join("<br>")}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (list) html.push(`<${list.tag}>${list.items.map((i) => `<li>${renderInline(i)}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  const flushQuote = () => {
    if (quote.length) html.push(`<blockquote><p>${quote.map(renderInline).join("<br>")}</p></blockquote>`);
    quote = [];
  };
  const flushAll = () => (flushParagraph(), flushList(), flushQuote());

  const lines = escapeHtml(text).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // A table: a line with pipes, then a | --- | line. Its rows go on until a blank or pipe-less line.
    if (line.includes("|") && TABLE_SEP.test(lines[i + 1] ?? "")) {
      flushAll();
      let j = i + 2;
      while (j < lines.length && lines[j].trim() && lines[j].includes("|")) j++;
      html.push(tableHtml(line, lines[i + 1], lines.slice(i + 2, j)));
      i = j - 1;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    const quoted = line.match(/^\s*&gt;\s?(.*)$/); // ">" is already escaped here
    const rule = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line);

    if (!line.trim()) {
      flushAll();
    } else if (rule) {
      flushAll();
      html.push("<hr>");
    } else if (quoted) {
      flushParagraph();
      flushList();
      quote.push(quoted[1]);
    } else if (heading) {
      flushAll();
      // Big headings look shouty in a chat, so # and ## both become a small heading.
      const level = Math.min(heading[1].length + 2, 6);
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
    } else if (bullet || numbered) {
      flushParagraph();
      flushQuote();
      const tag = bullet ? "ul" : "ol";
      if (list && list.tag !== tag) flushList();
      list ??= { tag, items: [] };
      list.items.push((bullet ?? numbered)[1]);
    } else if (IMAGE_URL.test(line.trim())) {
      // A line that's just a picture's address: show the picture.
      flushAll();
      html.push(`<p>${imageTag(line.trim(), "Picture")}</p>`);
    } else {
      flushList();
      flushQuote();
      paragraph.push(line);
    }
  }
  flushAll();
  return html.join("");
}

/**
 * Markdown text -> safe HTML string.
 * Works on half-finished text too (while streaming), e.g. an unclosed ``` block.
 */
export function renderMarkdown(text, { images = true } = {}) {
  // { images: false } shows web pictures as links for this one render (e.g. answers that used tools).
  if (!images && showImages) {
    showImages = false;
    try {
      return renderMarkdown(text);
    } finally {
      showImages = true;
    }
  }
  const clean = String(text ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n");
  // Split on ``` fences. Odd-numbered pieces are code.
  const pieces = clean.split(/^```/m);
  return pieces
    .map((piece, i) => {
      if (i % 2 === 0) return renderBlocks(piece);
      // First line of a code piece is the language name (may be empty).
      const newline = piece.indexOf("\n");
      const lang = (newline === -1 ? piece : piece.slice(0, newline)).trim();
      const code = newline === -1 ? "" : piece.slice(newline + 1).replace(/\n$/, "");
      const safeLang = /^[\w+#-]{1,20}$/.test(lang) ? ` data-lang="${lang}"` : "";
      return `<pre${safeLang}><code>${escapeHtml(code)}</code></pre>`;
    })
    .join("");
}
