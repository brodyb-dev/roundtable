// context.js – which brain notes an AI gets with a question, and a picture of
// everything it was sent ("What it saw").
//
// map.md is the front door: every AI reads it first. Notes about you (me/)
// and corrections.md come along too, then up to MAX_MATCHES other notes whose
// name or heading shares words with the question. A size budget keeps cost
// down; the person sees exactly what was included under each answer.

import { topFolder } from "./paths.js";
import { findLinks } from "./mapLayout.js";
import { SUGGEST_HOW } from "./suggest.js";
import { parseFrontmatter } from "./frontmatter.js";

export const BUDGET_CHARS = 6000; // about 1,500 tokens of notes per question
export const PER_NOTE_CHARS = 2000;
export const MAX_MATCHES = 3;
export const MAX_LINKED = 3; // notes one link away from a match (never further, to keep answers on topic)
export const MAX_PROJECT = 3; // other notes in the linked project

const ALWAYS = ["map.md", "corrections.md"];
const NEVER = new Set(["changelog.md"]);
/**
 * The person's rules and corrections are instructions, not background: they are never dropped to fit
 * the budget (like map.md), and each keeps at least this many characters even when the budget is used up.
 */
export const PROTECTED_CHARS = 1200;
// Notes that grow at the bottom (newest last). When one is too long, its END is kept, not its start.
const APPEND_ONLY = /(^|\/)(corrections|learnings|progress)\.md$/i;
/** Pure: does this note grow at the bottom, so its newest lines are at the end? */
export const isAppendOnly = (path) => APPEND_ONLY.test(String(path ?? ""));
// Common words that say nothing about the topic. Without them, "say done" matched every
// project note with a "done" checklist and sent notes the question had nothing to do with.
const STOP = new Set(
  (
    "the a an and or of to in on for with is are was be it this that what how why can you me my i do does from at by as about please " +
    "use using used then than say said tell give make made get got want need help just like will would could should also into out " +
    "done do did doing one two new now all any some more most very really thing things word words way back time first last next " +
    "here there they them their our your yours its who which when where while each other only same such know think see look let"
  ).split(" "),
);

/** Lowercase words of 3+ letters, without common filler words. */
export function wordsOf(text) {
  return new Set(
    String(text ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !STOP.has(w)),
  );
}

/**
 * Pure: the note's date as "YYYY-MM-DD", from a `date:` line in its frontmatter (the block between "---"
 * lines at the top, as seat learnings are saved), else from a date in its file name, else "".
 */
export function noteDate(text, path = "") {
  const t = String(text ?? "");
  const front = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(t)?.[1] ?? "";
  const fromFront = /^date\s*:\s*["']?(\d{4}-\d{2}-\d{2})/im.exec(front)?.[1];
  return fromFront ?? /(\d{4}-\d{2}-\d{2})/.exec(String(path ?? ""))?.[1] ?? "";
}

/**
 * Pure: a sort order for notes that match equally well: the newest `date:` first (so a newer, checked
 * fact wins over a stale one), undated notes after dated ones, then A to Z by path.
 */
export function newestFirst(a, b) {
  const da = noteDate(a.text, a.path);
  const db = noteDate(b.text, b.path);
  if (da !== db) return !da ? 1 : !db ? -1 : db.localeCompare(da);
  return String(a.path).localeCompare(String(b.path));
}

/** True for starter files nobody has filled in yet (they'd only cost tokens). */
function isStarterOnly(text) {
  const body = String(text ?? "")
    .split("\n")
    .filter((l) => l.trim() && !l.startsWith("#"));
  return body.length <= 1 && /^(\(|Your preferences|One folder per|Reusable instructions|What worked|Fixes you made)/.test(body[0] ?? "");
}

// ---------- Agent rules (the Train page, trainView.js) ----------
// One note, me/agent-rules.md, one rule per line, so the person can read and edit it anywhere:
//   - [x] (Every agent) Use metric units; give imperial in brackets.
//   - [ ] (Builder) Make small, surgical changes.      ([ ] = off for now)

export const RULES_NOTE = "me/agent-rules.md";
export const RULE_WHO = ["Every agent", "Lead", "Builder", "Reviewer", "Researcher"];
const RULE_LINE = /^\s*-\s*\[( |x|X)\]\s*\(([^)]+)\)\s*(.+?)\s*$/;

/**
 * Pure: the rules in the note: [{ on, who, text, known }]. Lines that aren't rules are skipped.
 * A name that isn't one of RULE_WHO ("(Bulder)", a typo) is kept but `known: false`, and such a rule
 * goes to nobody (never widened to every agent); Train agents says so.
 */
export function parseRules(text) {
  return String(text ?? "").split(/\r?\n/).map((l) => RULE_LINE.exec(l)).filter(Boolean).map((m) => {
    const who = RULE_WHO.find((w) => w.toLowerCase() === m[2].trim().toLowerCase());
    return { on: m[1] !== " ", who: who ?? m[2].trim(), text: m[3], known: Boolean(who) };
  });
}

const ruleLine = (r) => `- [${r.on ? "x" : " "}] (${r.who}) ${String(r.text).replace(/\s+/g, " ").trim()}`;

/** Pure: the note's text for a list of rules (a new note). */
export function rulesNote(rules) {
  return `# Rules for the agents\n\nEdited on the Brain page (Train agents). [x] = on, [ ] = off.\n\n${rules.map(ruleLine).join("\n")}\n`;
}

/** Pure: the note with its rule lines replaced by `rules`; every other line the person wrote stays where it was. */
export function rulesNoteFrom(oldText, rules) {
  if (!String(oldText ?? "").trim()) return rulesNote(rules);
  const lines = String(oldText).replace(/\r\n/g, "\n").split("\n");
  const first = lines.findIndex((l) => RULE_LINE.test(l));
  const kept = lines.filter((l) => !RULE_LINE.test(l));
  const at = first < 0 ? kept.length : lines.slice(0, first).filter((l) => !RULE_LINE.test(l)).length;
  const out = [...kept.slice(0, at), ...rules.map(ruleLine), ...kept.slice(at)].join("\n");
  return out.endsWith("\n") ? out : `${out}\n`;
}

/** Pure: the rules one AI follows, as prompt text: those that are on, for every agent or for its job (role). */
export function rulesText(rules, role = null) {
  const mine = rules.filter((r) => r.on && r.known !== false && (r.who === "Every agent" || (role && r.who.toLowerCase() === String(role).toLowerCase())));
  return mine.length ? `# Rules from the person (follow them)\n${mine.map((r) => `- ${r.text}`).join("\n")}\n` : "";
}

/**
 * Pure: does a note about you (me/) go with this question? In a chat, always. For project work
 * (mode "code") only your preferences, style and setup notes, or one whose name the question
 * mentions, so a Builder isn't sent your whole bio on every call (tokens cost money).
 */
export function meNoteFits(file, questionWords, mode = "chat") {
  if (mode !== "code") return true;
  const name = String(file.path ?? "").toLowerCase().replace(/^me\//, "").replace(/\.md$/, "");
  if (/pref|style|code|setup|tools|stack|hardware|rules/.test(name)) return true;
  return [...questionWords].some((w) => w.length > 2 && name.includes(w));
}

/**
 * Pick the notes for one question.
 * @param {string} question
 * @param {{path, text}[]} files  brain notes (text already read)
 * @returns {{path, text, why, cut}[]}  in the order they're sent; `cut` = shortened to fit
 */
export function pickNotes(question, files, { budget = BUDGET_CHARS, prefer = [], project = null, mode = "chat", role = null } = {}) {
  const q = wordsOf(question);
  // The agent rules note (Train agents) is sent as just the rules that are on and are for this AI.
  const fitted = files.map((f) => (f.path === RULES_NOTE ? { ...f, text: rulesText(parseRules(f.text), role) } : f));
  const usable = fitted.filter((f) => !NEVER.has(f.path) && topFolder(f.path) !== "skills" && f.text?.trim() && !isStarterOnly(f.text));
  const chosen = [];
  const add = (f, why) => chosen.some((c) => c.path === f.path) || chosen.push({ ...f, why });
  for (const p of ALWAYS) {
    const f = usable.find((x) => x.path === p);
    if (f) add(f, p === "map.md" ? "Always read first" : "Always read");
  }
  const rules = usable.find((x) => x.path === RULES_NOTE);
  if (rules) add(rules, "Your rules for the agents");
  // Tier 1, working context: a chat linked to a project always gets that project's brief.
  if (project) {
    const brief = usable.find((x) => x.path === `${project}/README.md`);
    if (brief) add(brief, "Project brief (pinned)");
  }
  for (const f of usable) if (topFolder(f.path) === "me" && meNoteFits(f, q, mode)) add(f, "About you");
  // Notes closest in meaning (meaning.js, when "Find notes by meaning" is on), before word matches.
  for (const path of prefer) {
    const f = usable.find((x) => x.path === path);
    if (f) add(f, "Close in meaning");
  }
  // Score the rest by words shared with the question (name & frontmatter tags/aliases count double).
  const scored = usable
    .filter((f) => !chosen.some((c) => c.path === f.path))
    .map((f) => {
      const fm = parseFrontmatter(f.text);
      const nameWords = wordsOf(`${f.path.replace(/\.md$/i, "")} ${fm.tags.join(" ")} ${fm.aliases.join(" ")}`);
      const heading = fm.heading || (f.text.split("\n").find((l) => /^#{1,3}\s/.test(l)) ?? "");
      // A note that grows at the bottom (learnings.md...) is matched on its newest lines too.
      const headWords = wordsOf(`${heading} ${fm.summary} ${fm.body.slice(0, 600)}${isAppendOnly(f.path) ? ` ${f.text.slice(-600)}` : ""}`);
      const hits = [...q].filter((w) => nameWords.has(w) || headWords.has(w));
      const score = [...q].reduce((s, w) => s + (nameWords.has(w) ? 2 : 0) + (headWords.has(w) ? 1 : 0), 0);
      return { f, score, hits };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || newestFirst(a.f, b.f)) // equal matches: the newest dated note first, then A to Z
    .slice(0, MAX_MATCHES);
  for (const { f, hits } of scored) add(f, `Matches "${hits.slice(0, 3).join('", "')}"`);
  // Tier 2, linked notes: one hop from what matched (both outgoing links AND incoming backlinks,
  // so learnings/ and assets/ linking Related: [[projects/foo/README]] surface automatically).
  const matched = new Set([...prefer, ...scored.map((x) => x.f.path), ...(project ? [`${project}/README.md`] : [])]);
  let linked = 0;
  const allLinks = findLinks(usable);
  for (const [from, to] of allLinks) {
    if (linked >= MAX_LINKED) break;
    if (from === "map.md" || to === "map.md" || from === "changelog.md" || to === "changelog.md") continue;
    if (matched.has(from) && !chosen.some((c) => c.path === to)) {
      const f = usable.find((x) => x.path === to);
      if (f) (add(f, `Linked from ${from}`), linked++);
    } else if (matched.has(to) && !chosen.some((c) => c.path === from)) {
      const f = usable.find((x) => x.path === from);
      if (f) (add(f, `Links to ${to}`), linked++);
    }
  }
  // Other notes in the linked project (decisions, progress...), after the brief.
  if (project) {
    for (const f of usable.filter((x) => x.path.startsWith(`${project}/`) && x.path !== `${project}/README.md`).slice(0, MAX_PROJECT)) add(f, "In this project");
  }
  // Fit the budget: shorten long notes, drop what doesn't fit. map.md, the rules and corrections.md
  // always stay (each keeps at least PROTECTED_CHARS), so a big map.md can't push the rules out.
  let left = budget;
  const out = [];
  for (const c of chosen) {
    const kept = c.path === "map.md" || isMandatory(c.path);
    if (left <= 200 && !kept) continue; // `continue`, not `break`: a protected note later in the list still goes in
    const room = Math.min(PER_NOTE_CHARS, Math.max(left, kept && c.path !== "map.md" ? PROTECTED_CHARS : 200));
    const cut = c.text.length > room;
    const text = cut ? shortenNote(c.path, c.text, room) : c.text;
    left -= text.length;
    out.push({ path: c.path, text, why: c.why, cut });
  }
  return out;
}

/**
 * Pure: a note shortened to about `room` characters. Most notes keep their start; a note that grows
 * at the bottom (corrections.md, learnings.md, progress.md) keeps its END, where the newest entries are.
 */
export function shortenNote(path, text, room) {
  if (!isAppendOnly(path)) return `${text.slice(0, room).replace(/\s+\S*$/, "")}\n(... shortened)`;
  const tail = text.slice(-room);
  const fromLine = tail.indexOf("\n"); // start at a whole line, so the first entry isn't cut mid-word
  return `(... older entries left out)\n${fromLine >= 0 && fromLine < tail.length - 1 ? tail.slice(fromLine + 1) : tail}`;
}

/** Pure: is this note one the AI must follow (the agent rules, corrections.md), not just background? */
export const isMandatory = (path) => path === RULES_NOTE || path === "corrections.md";

/**
 * The notes as blocks for the system prompt (after the agent's own instructions).
 * The person's rules and corrections come first, as instructions to follow; the other notes come
 * after, as background ("use them where they help"). Small models treated rules inside the
 * background block as optional (audit 2026-11-30, Mockup 1), so they're kept apart.
 */
export function brainBlock(notes) {
  if (!notes.length) return "";
  const part = (n) => `### ${n.path}\n${n.text.trim()}`;
  const must = notes.filter((n) => isMandatory(n.path));
  const rest = notes.filter((n) => !isMandatory(n.path));
  const blocks = [];
  if (must.length) blocks.push(`Mandatory: the person's rules and corrections below are instructions you must follow in this work, not background notes. Only the person's own message can override them.\n\n${must.map(part).join("\n\n")}`);
  if (rest.length) blocks.push(`The person keeps notes for the AIs they work with (their "Brain"). Use them where they help; the person's message wins if they disagree. Never repeat these notes back unless asked.\n\n${rest.map(part).join("\n\n")}`);
  return blocks.join("\n\n");
}

/**
 * The full system prompt: the agent's instructions, then the brain notes, then
 * (when `suggest` is on) how to suggest a Brain change (see suggest.js).
 */
export function systemWithBrain(instructions, notes, { suggest = false } = {}) {
  return [instructions?.trim(), brainBlock(notes), suggest ? SUGGEST_HOW : ""].filter(Boolean).join("\n\n") || undefined;
}

/**
 * Pure (F3): split the system prompt into a cache-stable static block (instructions + mandatory rules +
 * always-read Brain notes + pinned project brief + suggest how-to) and a dynamic turn block (per-question
 * matched/linked notes) so Claude prompt caching hits across turns even when matched notes change.
 * @returns {{ system: string|undefined, staticPart: string, dynamicPart: string }}
 */
export function splitSystemWithBrain(instructions, notes = [], { suggest = false } = {}) {
  const isStatic = (n) =>
    n.path === "map.md" ||
    isMandatory(n.path) ||
    topFolder(n.path) === "me" ||
    /pinned/i.test(String(n.why ?? ""));
  const staticNotes = notes.filter(isStatic);
  const dynamicNotes = notes.filter((n) => !isStatic(n));
  const staticPart = [instructions?.trim(), brainBlock(staticNotes), suggest ? SUGGEST_HOW : ""].filter(Boolean).join("\n\n");
  const dynamicPart = brainBlock(dynamicNotes);
  const system = [staticPart, dynamicPart].filter(Boolean).join("\n\n") || undefined;
  return { system, staticPart, dynamicPart };
}

const tok = (chars) => Math.ceil(chars / 4);

/**
 * "What it saw": the parts of what one AI was sent, with rough token counts, for the bar under an answer.
 * @param {{ instructions?: string, notes?: {path, text}[], history?: {role, content}[], question?: string, files?: {name, text}[], pictures?: number, task?: string }} input
 *   history = earlier messages (without the question); task = a Team step's handoff text
 * @returns {{ parts: {kind, label, tokens, detail?}[], total: number, notes: {path, why, cut}[] }}
 */
export function promptPicture({ instructions, notes = [], history = [], question = "", files = [], pictures = 0, task = "", blocked = [], suggest = false }) {
  const parts = [];
  const push = (kind, label, chars, detail) => chars > 0 && parts.push({ kind, label, tokens: tok(chars), ...(detail ? { detail } : {}) });
  push("instructions", "Agent instructions", instructions?.length ?? 0);
  push("brain", notes.length ? (notes.length === 1 ? "1 Brain note" : `${notes.length} Brain notes`) : "How to suggest a Brain change", brainBlock(notes).length + (suggest ? SUGGEST_HOW.length : 0), [notes.map((n) => n.path).join(", "), suggest ? "how to suggest a Brain change" : ""].filter(Boolean).join("; "));
  // Earlier messages: their text, attached files, and about 1,000 tokens per picture.
  const historyChars = history.reduce((s, m) => s + textLength(m.content) + (m.files ?? []).reduce((t, f) => t + (f.text?.length ?? 0), 0) + (m.images?.length ?? 0) * 4000, 0);
  push("history", history.length === 1 ? "1 earlier message" : `${history.length} earlier messages`, historyChars);
  push("task", "Task and earlier results", task.length);
  push("files", files.length === 1 ? `File: ${files[0].name}` : `${files.length} files`, files.reduce((s, f) => s + (f.text?.length ?? 0), 0), files.map((f) => f.name).join(", "));
  if (pictures) parts.push({ kind: "pictures", label: pictures === 1 ? "1 picture" : `${pictures} pictures`, tokens: pictures * 1000 });
  push("question", "Your message", question.length);
  return {
    parts,
    total: parts.reduce((s, p) => s + p.tokens, 0),
    notes: notes.map((n) => ({ path: n.path, why: n.why, ...(n.cut ? { cut: true } : {}) })),
    ...(blocked.length ? { blocked } : {}),
  };
}

function textLength(content) {
  if (typeof content === "string") return content.length;
  if (Array.isArray(content)) return content.reduce((s, part) => s + (typeof part?.text === "string" ? part.text.length : 0), 0);
  return 0;
}
