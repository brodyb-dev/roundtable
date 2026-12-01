// workspace/syntaxGate.js – a free check of the files a Builder just wrote, BEFORE a paid Reviewer call.
// No AI and no tokens: plain text checks on this PC. When a file is plainly broken (a JSON file that
// can't be read, a brace that is never closed, a <script> tag that never ends), the exact line goes
// straight back to the Builder ($0) instead of paying a Reviewer to say "the file is broken".
//
// Checks (on purpose small, so they almost never flag a file that is fine):
//   .json            JSON.parse (the real reader), with the line of the error
//   .js .mjs .cjs    brackets ( ) [ ] { } match and close, strings, template strings and comments end
//   .scad            the same bracket check (OpenSCAD has // and /* */ comments and "..." strings)
//   .html .htm       <script>, <style>, <!-- --> and the html/head/body tags open and close, and
//                    the code inside each <script> passes the .js check
//
// Why not `new Function(code)` for .js? It only BUILDS a function (it never runs it), so it would be
// safe, but the app's security policy (CSP "script-src 'self'" in tauri.conf.json) blocks it in the
// desktop app, and it can't read files that use import/export. A small bracket scanner works everywhere.

/** Files bigger than this aren't checked (a huge file is rarely hand-written, and the check should stay instant). */
export const GATE_MAX_CHARS = 400_000;

const CHECKED = /\.(json|m?js|cjs|scad|html?)$/i;
const JSONC = /(^|\/)(tsconfig[^/]*|jsconfig[^/]*)\.json$|(^|\/)\.vscode\//i;

/** Pure: does the gate check files with this name? */
export const gateChecks = (path) => CHECKED.test(String(path ?? ""));

/** Pure: the line number (1 = first) of a character position in a text. */
export function lineAt(text, pos) {
  let line = 1;
  for (let i = 0; i < pos && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

/** Pure: the problem with a JSON text, or null. */
export function checkJson(text) {
  const t = String(text ?? "").replace(/^\uFEFF/, "");
  if (!t.trim()) return { line: 1, message: "The file is empty, so it isn't valid JSON." };
  try {
    JSON.parse(t);
    return null;
  } catch (err) {
    const msg = String(err?.message ?? err);
    const lineCol = /line (\d+)/i.exec(msg); // newer engines: "... (line 3 column 1)"
    const pos = /position (\d+)/i.exec(msg);
    const line = lineCol ? Number(lineCol[1]) : pos ? lineAt(t, Number(pos[1])) : null;
    return { line, message: `Not valid JSON: ${msg.replace(/\s*\(line \d+ column \d+\)/i, "").replace(/ in JSON at position \d+/i, "")}.` };
  }
}

const OPEN = { "(": ")", "[": "]", "{": "}" };
const CLOSE = { ")": "(", "]": "[", "}": "{" };
// After one of these, a "/" starts a regular expression (/abc/), not a division.
const REGEX_AFTER_CHAR = new Set([..."(,=:[!&|?{};+-*%<>~^"]);
const REGEX_AFTER_WORD = new Set(["return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw", "case", "do", "else", "yield", "await"]);

/**
 * Pure: the first bracket problem in JavaScript (lang "js") or OpenSCAD (lang "scad") code, or null.
 * It walks the text once, skipping strings and comments, and keeps a stack of open brackets.
 * @returns {{ line: number, message: string } | null}
 */
export function checkBrackets(code, lang = "js") {
  const text = String(code ?? "");
  const js = lang === "js";
  const stack = []; // { ch, line } – "`" marks a template string's ${ ... } part
  let line = 1;
  let lastSig = ""; // the last character that wasn't a space (for "/" = regex or division)
  let lastWord = "";
  let i = 0;
  const n = text.length;
  const problem = (l, message) => ({ line: l, message });

  // Read a template string from i (just after its opening `). Returns false at a ${ (the stack holds it).
  const readTemplate = () => {
    const start = line;
    while (i < n) {
      const c = text[i];
      if (c === "\\") {
        if (text[i + 1] === "\r" && text[i + 2] === "\n") { line++; i += 3; continue; }
        if (text[i + 1] === "\n") { line++; i += 2; continue; }
        i += 2;
        continue;
      }
      if (c === "\n") line++;
      if (c === "`") { i++; return null; }
      if (c === "$" && text[i + 1] === "{") { stack.push({ ch: "`", line }); i += 2; return null; }
      i++;
    }
    return problem(start, "A template string (`...`) is never closed.");
  };

  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (c === "\n") { line++; i++; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    // Comments
    if (c === "/" && next === "/") { while (i < n && text[i] !== "\n") i++; continue; }
    if (c === "/" && next === "*") {
      const start = line;
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return problem(start, "A comment (/* ...) is never closed with */.");
      for (let k = i; k < end; k++) if (text.charCodeAt(k) === 10) line++;
      i = end + 2;
      continue;
    }
    // Strings
    if (c === '"' || (js && c === "'")) {
      const start = line;
      i++;
      while (i < n && text[i] !== c) {
        if (text[i] === "\\") {
          // Handle both Unix (\\\n) and Windows (\\\r\n) line continuations and keep line counts accurate.
          if (text[i + 1] === "\r" && text[i + 2] === "\n") { line++; i += 3; continue; }
          if (text[i + 1] === "\n") { line++; i += 2; continue; }
          i += 2;
          continue;
        }
        if (text[i] === "\n" && js) return problem(start, `A string (${c}...) is never closed on its line.`);
        if (text[i] === "\n") line++;
        i++;
      }
      if (i >= n) return problem(start, `A string (${c}...) is never closed.`);
      i++;
      lastSig = c;
      lastWord = "";
      continue;
    }
    if (js && c === "`") {
      i++;
      const p = readTemplate();
      if (p) return p;
      lastSig = "`";
      lastWord = "";
      continue;
    }
    // Postfix ++ / -- before division ("x++ / 2", "a-- / b"): "/" is division, never a regex start.
    if (js && ((c === "+" && next === "+") || (c === "-" && next === "-"))) {
      lastWord = "";
      lastSig = c + c;
      i += 2;
      continue;
    }
    // A regular expression literal: /.../flags (only where a value can start, so "a / b" is a division).
    if (js && c === "/" && (lastSig === "" || REGEX_AFTER_CHAR.has(lastSig) || REGEX_AFTER_WORD.has(lastWord))) {
      const start = line;
      i++;
      let inClass = false;
      let closed = false;
      while (i < n) {
        const r = text[i];
        if (r === "\n" || r === "\r") return problem(start, "A regular expression (/.../) is never closed on its line.");
        if (r === "\\") {
          if (i + 1 >= n || text[i + 1] === "\n" || text[i + 1] === "\r") return problem(start, "A regular expression (/.../) is never closed.");
          i += 2;
          continue;
        }
        if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) { closed = true; break; }
        i++;
      }
      if (!closed) return problem(start, "A regular expression (/.../) is never closed.");
      i++;
      while (i < n && /[a-z]/i.test(text[i])) i++; // flags
      lastSig = "/";
      lastWord = "";
      continue;
    }
    // Words (for "return /re/" and friends)
    if (/[A-Za-z_$0-9]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z_$0-9]/.test(text[j])) j++;
      lastWord = text.slice(i, j);
      lastSig = "a";
      i = j;
      continue;
    }
    lastWord = "";
    if (OPEN[c]) stack.push({ ch: c, line });
    else if (CLOSE[c]) {
      const top = stack.pop();
      if (top?.ch === "`" && c === "}") {
        // the end of a ${ ... } part: back inside the template string
        i++;
        const p = readTemplate();
        if (p) return p;
        lastSig = "`";
        continue;
      }
      if (!top) return problem(line, `There's a "${c}" here with nothing open before it.`);
      if (top.ch !== CLOSE[c]) return problem(line, `A "${c}" here doesn't match the "${top.ch}" opened on line ${top.line}.`);
    }
    lastSig = c;
    i++;
  }
  const open = stack.pop();
  if (open) return open.ch === "`" ? problem(open.line, "A ${ ... } inside a template string is never closed.") : problem(open.line, `A "${open.ch}" opened here is never closed (the file may have been cut off).`);
  return null;
}

/**
 * Find the real closing `</script` of an inline JS `<script>` tag, skipping over `</script>`
 * text inside JS strings, template literals (including nested `${...}` expressions), regex
 * literals, and comments.
 */
function findScriptEnd(text, from) {
  const lower = text.toLowerCase();
  const n = text.length;
  const braces = []; // "tpl" for template `${ ... }` interpolation, "{" for nested braces inside it
  let lastSig = "";
  let lastWord = "";
  let i = from;

  const readTemplate = () => {
    while (i < n) {
      const c = text[i];
      if (c === "\\") {
        i += text[i + 1] === "\r" && text[i + 2] === "\n" ? 3 : 2;
        continue;
      }
      if (c === "`") { i++; return; }
      if (c === "$" && text[i + 1] === "{") { braces.push("tpl"); i += 2; return; }
      i++;
    }
  };

  while (i < n) {
    const c = text[i];
    const next = text[i + 1];
    if (c === " " || c === "\t" || c === "\r" || c === "\n") { i++; continue; }
    if (c === "/" && next === "/") {
      while (i < n && text[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return -1;
      i = end + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < n && text[i] !== c && text[i] !== "\n") {
        if (text[i] === "\\") i += text[i + 1] === "\r" && text[i + 2] === "\n" ? 3 : 2;
        else i++;
      }
      if (i < n && text[i] === c) i++;
      lastSig = c;
      lastWord = "";
      continue;
    }
    if (c === "`") {
      i++;
      readTemplate();
      lastSig = "`";
      lastWord = "";
      continue;
    }
    if ((c === "+" && next === "+") || (c === "-" && next === "-")) {
      lastSig = c + c;
      lastWord = "";
      i += 2;
      continue;
    }
    // Skip JS regex literals (/.../) so quotes inside a regex don't look like string openers.
    if (c === "/" && (lastSig === "" || REGEX_AFTER_CHAR.has(lastSig) || REGEX_AFTER_WORD.has(lastWord))) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < n) {
        const r = text[j];
        if (r === "\n" || r === "\r") break;
        if (r === "\\") {
          if (j + 1 >= n || text[j + 1] === "\n" || text[j + 1] === "\r") break;
          j += 2;
          continue;
        }
        if (r === "[") inClass = true;
        else if (r === "]") inClass = false;
        else if (r === "/" && !inClass) { closed = true; break; }
        j++;
      }
      if (closed) {
        i = j + 1;
        while (i < n && /[a-z]/i.test(text[i])) i++;
        lastSig = "/";
        lastWord = "";
        continue;
      }
    }
    if (/[A-Za-z_$0-9]/.test(c)) {
      let j = i;
      while (j < n && /[A-Za-z_$0-9]/.test(text[j])) j++;
      lastWord = text.slice(i, j);
      lastSig = "a";
      i = j;
      continue;
    }
    lastWord = "";
    if (c === "{" && braces.length) {
      braces.push("{");
      lastSig = "{";
      i++;
      continue;
    }
    if (c === "}" && braces.length) {
      const top = braces.pop();
      i++;
      if (top === "tpl") {
        readTemplate();
        lastSig = "`";
      } else {
        lastSig = "}";
      }
      continue;
    }
    if (c === "<" && lower.startsWith("</script", i) && /^[\s>/]/.test(text[i + 8] ?? "")) return i;
    lastSig = c;
    i++;
  }
  return -1;
}

/** Pure: the first problem in an HTML page, or null (a basic check: HTML forgives a lot, so only clear breaks count). */
export function checkHtml(html) {
  const text = String(html ?? "");
  const comment = text.lastIndexOf("<!--");
  if (comment >= 0 && text.indexOf("-->", comment) < 0) return { line: lineAt(text, comment), message: "A comment (<!-- ...) is never closed with -->." };
  // <script> and <style>: each must end, and the script's code passes the JavaScript check.
  for (const tag of ["script", "style"]) {
    const open = new RegExp(`<${tag}\\b([^>]*)>`, "gi");
    let m;
    while ((m = open.exec(text))) {
      if (/\/\s*$/.test(m[1])) continue; // <script src="x" /> (not valid HTML, but browsers cope)
      const bodyStart = m.index + m[0].length;
      const type = /type\s*=\s*["']?([^"'\s>]+)/i.exec(m[1])?.[1]?.toLowerCase() ?? "";
      const isJs = tag === "script" && (!type || /javascript|module|ecmascript/.test(type));
      const end = isJs ? findScriptEnd(text, bodyStart) : text.toLowerCase().indexOf(`</${tag}`, bodyStart);
      if (end < 0) return { line: lineAt(text, m.index), message: `A <${tag}> tag opened here is never closed with </${tag}>.` };
      if (isJs) {
        const p = checkBrackets(text.slice(bodyStart, end), "js");
        if (p) return { line: lineAt(text, bodyStart) + p.line - 1, message: `In the <script>: ${p.message}` };
      }
      open.lastIndex = end;
    }
  }
  // The page's frame: an <html>, <head> or <body> that opens must close (a cut-off answer often loses the end).
  for (const tag of ["html", "head", "body"]) {
    const open = new RegExp(`<${tag}\\b`, "i").exec(text);
    if (open && !new RegExp(`</${tag}\\s*>`, "i").test(text)) return { line: lineAt(text, open.index), message: `<${tag}> is never closed with </${tag}> (the file may have been cut off).` };
  }
  return null;
}

/** Pure: the problem with one file's text, by its name, or null when it looks fine (or isn't checked). */
export function checkFile(path, text) {
  const t = String(text ?? "");
  if (!gateChecks(path) || t.length > GATE_MAX_CHARS) return null;
  const ext = String(path).toLowerCase().split(".").pop();
  // tsconfig.json, jsconfig.json and VS Code's settings may hold comments ("JSON with comments"): not checked.
  if (ext === "json") return JSONC.test(String(path)) ? null : checkJson(t);
  if (ext === "scad") return checkBrackets(t, "scad");
  if (ext === "html" || ext === "htm") return checkHtml(t);
  return checkBrackets(t.replace(/^#!.*/, ""), "js"); // a "#!/usr/bin/env node" first line is fine
}

/**
 * Check the files a round wrote. read(path) -> text. Files that can't be read are skipped (never a reason to stop).
 * @returns {Promise<{ path, line, message }[]>}
 */
export async function syntaxProblems(paths, read) {
  const out = [];
  for (const path of [...new Set(paths)].filter(gateChecks)) {
    let text;
    try {
      text = await read(path);
    } catch {
      continue;
    }
    const p = checkFile(path, text);
    if (p) out.push({ path, ...p });
  }
  return out;
}

/** Pure: the problems as the Builder's fix list (the same "- check: why" shape as a Reviewer's feedback). */
export function gateFeedback(problems) {
  return problems.map((p) => `- ${p.path}${p.line ? ` line ${p.line}` : ""}: ${p.message}`).join("\n");
}
