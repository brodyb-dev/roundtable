// workspace/seatBrain.js – the Brain at every seat of a project, and teammate questions ("Lifelines").
// No screen code, so it can be tested on its own.
//
// What it adds to a seat's work (loop.js calls these):
//   1. A small, project-scoped slice of Brain notes in each seat's instructions (the project brief,
//      corrections, notes that match the task, and reusable assets saved in earlier projects).
//   2. Look-ups on demand: a seat may write <rt-brain-search query="..."/> or <rt-brain-read path="..."/>
//      (2 at most per turn). The app looks them up on this PC (free) and asks the seat once more.
//   3. Learning: a seat may record something reusable for FUTURE projects with <rt-brain-learn>,
//      handled only when its task passes review.
//      What happens then depends on the Growth Mode (AI Agent Training): "manual" (every one waits
//      in Brain suggestions), "guided" (assets and sources are saved, rules wait) or "auto" (all saved).
//      Saved ones go through the same suggestion queue and are approved at once, so the Brain's
//      changelog and version history still record them, and they can be undone.
//   4. Lifelines: how many questions a seat may ask a teammate per task. A paid AI: 1. A free local
//      AI (Ollama): up to 5, a guard against two AIs asking each other forever.

import { shorten } from "../orchestrator.js";
import { newestFirst } from "../brain/context.js";
import { parseFrontmatter } from "../brain/frontmatter.js";

/** About 1,000 tokens of Brain notes per seat call (a chat gets 6,000 characters; a seat needs less). */
export const SEAT_BRAIN_BUDGET = 4000;
/** Each reusable asset is shortened to this, and all of them share ASSETS_BUDGET (on top of the notes). */
export const ASSET_CHARS = 1200;
export const ASSETS_BUDGET = 2400;
export const PAID_LIFELINES = 1;
export const LOCAL_LIFELINE_GUARD = 5;
export const MAX_LOOKUPS = 2;
export const MAX_LEARNINGS = 2;
export const GROWTH_MODES = ["manual", "guided", "auto"];
/** Nothing is saved to the Brain without the person's OK until they choose otherwise. */
export const DEFAULT_GROWTH_MODE = "manual";

export const BRAIN_TOOLS_HOW = `If you need more from the person's Brain (their notes) than the notes shown, you may look up to ${MAX_LOOKUPS} things instead of guessing. Write only the look-ups and nothing else; you'll get the results and then do the task:
<rt-brain-search query="short keywords"/>
<rt-brain-read path="folder/note.md"/>`;

export const BRAIN_LEARN_HOW = `If you found something reusable that will help in FUTURE projects (a data source, a color ramp, a formula, a measurement, a verified lesson), you may record up to ${MAX_LEARNINGS} short entries at the end of your answer:
<rt-brain-learn folder="assets" name="short-name.md" tags="colors,template">
# Short title
- Source or values: ...
- When to reuse it: ...
</rt-brain-learn>
Folders: assets, sources, learnings. Only what you checked works. Never include keys, passwords or private details.`;

/**
 * Pure: BRAIN_LEARN_HOW for the kinds that are on in Train (word for word the same text when all are on,
 * so the prompt's cached start doesn't change for most people). null when every kind is off.
 */
export function learnHow(captureFolders) {
  const on = ["assets", "sources", "learnings"].filter((f) => captureAllowed(f, captureFolders));
  if (!on.length) return null;
  if (on.length === 3) return BRAIN_LEARN_HOW;
  return BRAIN_LEARN_HOW.replace('folder="assets"', `folder="${on[0]}"`).replace("Folders: assets, sources, learnings.", `Folders: ${on.join(", ")}.`);
}

// Not "corrections": corrections.md is the person's own fixes, always read; an AI's note there would look like theirs.
const LEARN_FOLDERS = new Set(["assets", "sources", "learnings"]);
const SEARCH_TAG = /<rt-brain-search\s+query\s*=\s*["']([^"'<>]{1,120})["']\s*\/?>(?:\s*<\/rt-brain-search>)?/gi;
const READ_TAG = /<rt-brain-read\s+path\s*=\s*["']([^"'<>]{1,200})["']\s*\/?>(?:\s*<\/rt-brain-read>)?/gi;
const LEARN_TAG = /<rt-brain-learn\s+([^>]{1,300})>([\s\S]*?)<\/rt-brain-learn>/gi;

const tidy = (text) => text.replace(/\n{3,}/g, "\n\n").trim();

/** Pure: attributes like folder="assets" name="ramp.md" as an object. */
function attrsOf(raw) {
  const out = {};
  for (const m of String(raw ?? "").matchAll(/([a-z0-9_-]+)\s*=\s*(["'])(.*?)\2/gi)) out[m[1].toLowerCase()] = m[3].trim();
  return out;
}

/**
 * Pure: the Brain look-ups in an answer (at most `max`), and the answer without them.
 * @returns {{ text: string, lookups: ({type: "search", query} | {type: "read", path})[] }}
 */
export function takeBrainLookups(answer, max = MAX_LOOKUPS) {
  const lookups = [];
  // One pattern for both tags, so the look-ups are taken in the order the seat wrote them.
  const either = new RegExp(`${SEARCH_TAG.source}|${READ_TAG.source}`, "gi");
  const text = String(answer ?? "").replace(either, (_, query, path) => {
    if (lookups.length < max) lookups.push(query !== undefined ? { type: "search", query: query.trim() } : { type: "read", path: path.trim() });
    return "";
  });
  return { text: tidy(text), lookups };
}

/**
 * Pure: the <rt-brain-learn> entries in an answer (at most `max`), and the answer without them.
 * The folder must be one of the allowed ones (else "learnings") and the name is made safe,
 * so a seat can never write anywhere else in the Brain.
 * @returns {{ text: string, items: {path, folder, tags: string[], links: string[], content}[] }}
 */
export function takeBrainLearnings(answer, max = MAX_LEARNINGS) {
  const items = [];
  const text = String(answer ?? "").replace(LEARN_TAG, (_, rawAttrs, body) => {
    const a = attrsOf(rawAttrs);
    const content = String(body ?? "").trim();
    if (items.length >= max || !content) return "";
    const folder = LEARN_FOLDERS.has(String(a.folder ?? "").toLowerCase()) ? a.folder.toLowerCase() : "learnings";
    const slug = String(a.name ?? "").toLowerCase().replace(/\.md$/, "").replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "discovery";
    const list = (s, n) => String(s ?? "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, n);
    items.push({ path: `${folder}/${slug}.md`, folder, tags: list(a.tags, 6).map((t) => t.toLowerCase()), links: list(a.links, 4), content });
    return "";
  });
  return { text: tidy(text), items };
}

/** Pure: the note text a learning is saved as (who found it, where, when, and its tags first). */
export function learningMarkdown(item, { seat, project, date }) {
  const head = ["---", `learned_by: ${seat}`, `project: ${project}`, `date: ${date}`, item.tags.length ? `tags: [${item.tags.join(", ")}]` : null, "---"].filter(Boolean).join("\n");
  const related = item.links.length ? `\n\nRelated: ${item.links.map((l) => `[[${l.replace(/\.md$/i, "")}]]`).join(" ")}` : "";
  return `${head}\n\n${item.content}${related}\n`;
}

/** Train > What agents may record: the three kinds of finds (each a Brain folder), with what they hold. */
export const CAPTURE_KINDS = [
  { folder: "sources", label: "Data sources and links", note: "Where data came from: sites, APIs, files" },
  { folder: "assets", label: "Palettes, templates and formulas", note: "Color ramps, measurements, starter files" },
  { folder: "learnings", label: "Lessons and patterns", note: "Reusable patterns, tips and checklists that worked" },
];

/** Pure: may seats record finds of this folder? (Train > What agents may record; all on unless turned off.) */
export function captureAllowed(folder, captureFolders) {
  return captureFolders?.[folder] !== false;
}

/** Pure: is this learning saved straight away in this Growth Mode (true), or does it wait for an OK? */
export function savesAtOnce(folder, growthMode = DEFAULT_GROWTH_MODE) {
  if (growthMode === "auto") return true;
  if (growthMode === "guided") return folder === "assets" || folder === "sources";
  return false;
}

/**
 * Save or queue a seat's learnings, following the Growth Mode, and tell the screen (a "brain-beam"
 * event: "write" = saved, "suggest" = waiting for an OK) so the Brain map can show it.
 * deps: queueSuggestions(suggestions, info) -> [{file, ok}], saveLearning?(file, text, info) -> {ok},
 *       growthMode?() -> "manual" | "guided" | "auto", captureFolders?() -> {sources, assets, learnings: boolean},
 *       emit?(event), now?() -> Date
 * @returns {Promise<{ saved: string[], queued: string[] }>}
 */
export async function processLearnings(project, deps, seat, items) {
  const saved = [];
  const queued = [];
  const mode = deps.growthMode?.() ?? DEFAULT_GROWTH_MODE;
  const date = (deps.now ? deps.now() : new Date()).toISOString().slice(0, 10);
  const info = { seat: seat.name, seatId: seat.role, modelId: seat.modelId, from: project.name, why: `Found by the ${seat.name} while working on ${project.name}` };
  const allowed = deps.captureFolders?.();
  for (const item of items ?? []) {
    if (!captureAllowed(item.folder, allowed)) continue; // that kind of find is turned off in Train
    const text = learningMarkdown(item, { seat: seat.name, project: project.name, date });
    try {
      const now = savesAtOnce(item.folder, mode) && deps.saveLearning ? await deps.saveLearning(item.path, text, info) : null;
      if (now?.ok) {
        saved.push(item.path);
        deps.emit?.({ type: "brain-beam", direction: "write", seat: seat.name, role: seat.role, path: item.path });
      } else if (deps.queueSuggestions) {
        // Manual mode, or it couldn't be saved straight away (e.g. the note exists): it waits for an OK.
        const [r] = await deps.queueSuggestions([{ file: item.path, text }], info);
        if (r?.ok === false) continue;
        queued.push(item.path);
        deps.emit?.({ type: "brain-beam", direction: "suggest", seat: seat.name, role: seat.role, path: item.path });
      }
    } catch {
      /* a learning that can't be saved never stops the run */
    }
  }
  return { saved, queued };
}

/**
 * Pure: notes saved under assets/, sources/ or learnings/ in earlier projects that match this project's words,
 * so a color ramp or data source found once comes back by itself next time.
 * @param {{path, text}[]} brainFiles
 */
export function findReusableAssets(goalText, brainFiles = [], { max = 3 } = {}) {
  const words = new Set(String(goalText ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3));
  if (!words.size) return [];
  return brainFiles
    // learnings/ too: a lesson a seat recorded (or one you kept from a hard task) comes back by itself.
    .filter((f) => /^(assets|sources|learnings)\//i.test(f.path) && f.text?.trim())
    .map((f) => {
      const fm = parseFrontmatter(f.text);
      const name = f.path.toLowerCase();
      const meta = `${fm.tags.join(" ")} ${fm.aliases.join(" ")}`.toLowerCase();
      const hay = `${name} ${meta} ${fm.body.slice(0, 600).toLowerCase()}`;
      let score = 0;
      for (const w of words) {
        if (name.includes(w)) score += 3;
        else if (meta.includes(w)) score += 2;
        else if (hay.includes(w)) score += 1;
      }
      return { f, score };
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score || newestFirst(a.f, b.f)) // equal matches: the newest `date:` first, then A to Z
    .slice(0, max)
    .map((x) => ({ path: x.f.path, text: x.f.text.slice(0, ASSET_CHARS), cut: x.f.text.length > ASSET_CHARS, why: /^learnings\//i.test(x.f.path) ? "A lesson from an earlier project" : "Reusable from an earlier project" }));
}

/**
 * Pure: Brain notes that match a search, best first (name and frontmatter tags count more), for <rt-brain-search>.
 * Preview uses frontmatter summary / first heading / body line (never raw "---").
 * @returns {{path, line}[]}  line = the note's summary, first heading or line
 */
export function searchNotes(query, files = [], { max = 5 } = {}) {
  const words = String(query ?? "").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  if (!words.length) return [];
  return files
    .map((f) => {
      const fm = parseFrontmatter(f.text);
      const name = f.path.toLowerCase();
      const meta = `${fm.tags.join(" ")} ${fm.aliases.join(" ")}`.toLowerCase();
      const body = fm.body.toLowerCase();
      const score = words.reduce((s, w) => s + (name.includes(w) ? 3 : 0) + (meta.includes(w) ? 2 : 0) + (body.includes(w) ? 1 : 0), 0);
      return { f, fm, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.f.path.localeCompare(b.f.path))
    .slice(0, max)
    .map(({ f, fm }) => {
      const firstBodyLine = fm.body.split(/\r?\n/).find((l) => l.trim()) ?? "";
      const baseLine = fm.summary || firstBodyLine || f.path;
      const tagHint = fm.tags.length ? ` [${fm.tags.slice(0, 3).join(", ")}]` : "";
      return { path: f.path, line: shorten(`${baseLine}${tagHint}`, 120) };
    });
}

/**
 * Run a seat's look-ups (free: they read the Brain on this PC) and write the results as prompt text.
 * deps: brainSearch(query) -> {path, line}[], brainRead(path) -> string | null, emit?(event)
 */
export async function runLookups(deps, seat, lookups, { readChars = 3000 } = {}) {
  const parts = [];
  for (const l of lookups) {
    try {
      if (l.type === "search") {
        const hits = (await deps.brainSearch?.(l.query)) ?? [];
        parts.push(`Search "${l.query}": ${hits.length ? `\n${hits.map((x) => `- ${x.path}: ${x.line}`).join("\n")}` : "nothing found."}`);
      } else {
        const text = await deps.brainRead?.(l.path, seat.role); // the role: the agent rules note shows only this seat's rules
        if (text != null) deps.emit?.({ type: "brain-beam", direction: "pull", seat: seat.name, role: seat.role, path: l.path });
        parts.push(text == null ? `${l.path}: not in the Brain (or private).` : `--- ${l.path} ---\n${text.slice(0, readChars)}${text.length > readChars ? "\n(shortened)" : ""}`);
      }
    } catch {
      parts.push(`${l.type === "search" ? `Search "${l.query}"` : l.path}: couldn't be read.`);
    }
  }
  return parts.join("\n\n");
}

/**
 * A seat's instructions with its slice of the Brain: the notes for this task (mode "code", a small
 * budget) plus reusable assets, then how to look things up and how to record a learning.
 * deps: notes?(question, {mode, budget}) -> {notes}, brainAssets?(question) -> {path, text}[],
 *       brainSearch?, queueSuggestions?, emit?
 * systemWithBrain: context.js's function, passed in so this module needs no Brain store.
 * learn / lookups: false leaves out those instructions where the caller doesn't read the tags.
 */
export async function seatSystem(base, { deps, seat, question, systemWithBrain, learn = true, lookups = true }) {
  let notes = [];
  try {
    notes = (await deps.notes?.(question, { mode: "code", budget: SEAT_BRAIN_BUDGET, role: seat.role }))?.notes ?? [];
    let room = ASSETS_BUDGET; // assets never push a seat past its budget (they're paid on every call)
    for (const a of (await deps.brainAssets?.(question)) ?? []) {
      if (room < 200) break; // too little room left to be useful
      if (notes.some((n) => n.path === a.path)) continue;
      const text = String(a.text ?? "").slice(0, Math.min(ASSET_CHARS, room));
      notes.push({ ...a, text, cut: a.cut || text.length < String(a.text ?? "").length });
      room -= text.length;
    }
  } catch {
    notes = []; // the Brain is a help, never a reason to stop
  }
  // One event for the whole slice (the map draws a line to each note, with one label).
  if (notes.length) deps.emit?.({ type: "brain-beam", direction: "pull", seat: seat.name, role: seat.role, path: notes[0].path, paths: notes.map((n) => n.path) });
  // With every kind of find turned off in Train, the how-to-record text isn't sent at all (fewer tokens).
  const how = learn && deps.queueSuggestions ? learnHow(deps.captureFolders?.()) : null;
  const tools = [lookups && deps.brainSearch ? BRAIN_TOOLS_HOW : "", how ?? ""].filter(Boolean);
  return [systemWithBrain(base, notes), ...tools].filter(Boolean).join("\n\n");
}

/** Pure: how many more teammate questions a seat may ask in this task (see the top of this file). */
export function lifelinesRemaining(task, { isLocal = false } = {}) {
  const used = Number(task?.lifelinesUsed ?? (task?.asked ? 1 : 0)) || 0;
  return Math.max(0, (isLocal ? LOCAL_LIFELINE_GUARD : PAID_LIFELINES) - used);
}
