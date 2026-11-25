// migrate.js – once, move the old Notes, pinned insights and saved prompts
// into the brain as files. The old saved data is kept as it was (nothing is
// deleted); this only writes new brain files or adds to learnings.md.

import { slug, cleanNotePath } from "./paths.js";
import { skillFileText } from "./skills.js";
import { findSecrets } from "./secrets.js";

const day = (iso) => (iso ? String(iso).slice(0, 10) : "");

/**
 * The files to write.
 * @param {{ notes: {text, createdAt}[], insights: {text, at}[], prompts: {text}[], existing: Set<string>, learnings: string|null, skillBodies?: string[], knownKeys?: string[] }} input
 *   skillBodies = the text of skills already in the Brain, so a prompt moved before isn't copied twice
 * @returns {{ writes: {path, text, action: "create" | "append"}[], skipped: number }}
 *   skipped = items left out because they looked like they held a key or password
 */
export function planMigration({ notes = [], insights = [], prompts = [], existing = new Set(), learnings = null, skillBodies = [], knownKeys = [] }) {
  const writes = [];
  let skipped = 0;
  const clean = (list) =>
    list.filter((item) => {
      const bad = findSecrets(item.text, knownKeys).length > 0;
      if (bad) skipped++;
      return !bad && String(item.text ?? "").trim();
    });

  const okNotes = clean(notes);
  if (okNotes.length && !existing.has("me/notes-from-roundtable.md")) {
    const body = okNotes.map((n) => `- ${day(n.createdAt) ? `${day(n.createdAt)}: ` : ""}${oneBlock(n.text)}`).join("\n");
    writes.push({ path: "me/notes-from-roundtable.md", action: "create", text: `# Notes from Roundtable\n\nWhat you wrote about each AI on the old Notes page.\n\n${body}\n` });
  }

  const okInsights = clean(insights);
  if (okInsights.length && !String(learnings ?? "").includes("## Pinned insights")) {
    const body = okInsights.map((p) => `- ${day(p.at) ? `${day(p.at)}: ` : ""}${oneBlock(p.text)}`).join("\n");
    writes.push({ path: "learnings.md", action: "append", text: `## Pinned insights\n\nAnswers you pinned in older versions of Roundtable.\n\n${body}` });
  }

  // Windows ignores capital letters in file names, so compare them in lower case.
  const used = new Set([...existing].map((p) => p.toLowerCase()));
  const same = (t) => String(t).replace(/\r\n?/g, "\n").trim();
  const haveSkill = new Set(skillBodies.map(same));
  for (const p of clean(prompts)) {
    if (haveSkill.has(same(p.text))) continue; // already moved in
    const words = p.text.trim().split(/\s+/).slice(0, 6).join(" ");
    let name = slug(words, "prompt");
    let path = `skills/${name}.md`;
    for (let n = 2; used.has(path.toLowerCase()); n++) path = `skills/${name}-${n}.md`;
    if (!cleanNotePath(path)) continue;
    used.add(path.toLowerCase());
    writes.push({ path, action: "create", text: skillFileText(words, p.text) });
  }
  return { writes, skipped };
}

/** Keep a multi-line item inside one list bullet (indent its extra lines). */
function oneBlock(text) {
  return String(text).trim().replace(/\r?\n/g, "\n  ");
}
