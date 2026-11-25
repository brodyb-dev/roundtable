// skills.js – reusable instructions in the brain's skills/ folder become
// /commands in the message box. skills/explain-simply.md -> /explain-simply
//
// A skill file:
//   # Explain simply            <- title (optional)
//   Use plain words, ...        <- the instructions sent with your message

import { baseName, slug } from "./paths.js";

/** Skills from brain files [{ path, text }]: [{ name, title, body, path }]. skills/README.md is skipped. */
export function skillsFrom(files) {
  const out = [];
  for (const f of files) {
    if (!f.path.startsWith("skills/") || f.path.split("/").length !== 2) continue;
    const file = baseName(f.path);
    if (file.toLowerCase() === "readme.md") continue;
    const name = slug(file.replace(/\.md$/i, ""), "");
    if (!name || out.some((s) => s.name === name)) continue;
    const lines = String(f.text ?? "").split("\n");
    const titleLine = lines.find((l) => l.trim());
    const hasTitle = /^#\s+/.test(titleLine ?? "");
    const title = hasTitle ? titleLine.replace(/^#\s+/, "").trim() : name;
    const body = (hasTitle ? lines.slice(lines.indexOf(titleLine) + 1) : lines).join("\n").trim();
    if (body) out.push({ name, title, body, path: f.path });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * "/explain-simply what is a CRS?" -> the skill's instructions followed by the rest.
 * Returns null when the text doesn't start with a known /command.
 */
export function expandSkill(text, skills) {
  const m = /^\/([a-z0-9-]+)(?:\s+([\s\S]*))?$/i.exec(String(text ?? "").trim());
  if (!m) return null;
  const skill = skills.find((s) => s.name === m[1].toLowerCase());
  if (!skill) return null;
  const rest = (m[2] ?? "").trim();
  return { skill, text: rest ? `${skill.body}\n\n${rest}` : skill.body };
}

/** Skills whose name starts with what's typed after "/" (for the suggestions under the box). */
export function matchSkills(text, skills) {
  const m = /^\/([a-z0-9-]*)$/i.exec(String(text ?? ""));
  if (!m) return [];
  const q = m[1].toLowerCase();
  return skills.filter((s) => s.name.startsWith(q)).slice(0, 6);
}

/** A saved prompt -> a skill file's text. */
export function skillFileText(title, body) {
  return `# ${String(title).replace(/\s+/g, " ").trim().slice(0, 80)}\n\n${String(body).trim()}\n`;
}
