// helper.js – the Brain helper: an AI you talk to on the Brain page about your
// notes. Ask what the Brain knows, have it tidy a note, start notes for a new
// project, find notes that disagree, or turn a note into a skill.
//
// It reads your notes (as many as fit), and it can SUGGEST changes with blocks:
//
//   <brain-change file="learnings.md" action="replace">
//   ...the whole new text of the note...
//   </brain-change>
//
// action = "append" (add to the end, or start a new note) or "replace" (the
// whole new text). Every suggestion goes to the review queue ("Waiting for your
// OK"); nothing is written until you click Approve. Pure, so it's tested.

import { pickNotes } from "./context.js";
import { MAX_PROPOSAL_CHARS } from "./queue.js";

/** About how much note text the helper reads per question (characters, about 4,000 tokens). */
export const HELPER_BUDGET = 16000;
/** At most this many suggested changes per answer. */
export const MAX_CHANGES = 6;

/** Ready-made requests for the buttons above the box. */
export const STARTERS = [
  { label: "What do you know about me?", text: "Summarize what my Brain says about me, my preferences and my projects. Point out anything that looks out of date or missing." },
  { label: "Tidy up learnings.md", text: "Tidy up learnings.md: merge duplicates, group related items under short headings, and keep every date and project name. Suggest the new version." },
  { label: "Start notes for a project", text: "I want to start notes for a new project. Ask me what you need to know (one question at a time), then suggest the README, decisions and progress notes." },
  { label: "Find notes that disagree", text: "Look for notes that contradict each other or repeat the same thing in different places. List them and suggest fixes." },
  { label: "Make the selected note a skill", text: "Turn the note I have selected into a reusable skill in skills/ (a short, clear set of instructions an AI can follow). Suggest the new skill file." },
  { label: "Update map.md", text: "Read all my notes and suggest an updated map.md: a short front door that says who I am, what matters now and where things live." },
];

const HOW = `You are the Brain helper in the Roundtable app. The person keeps a "Brain": plain Markdown notes their AIs read (map.md is the front door; me/ holds their preferences; projects/<name>/ holds each project's README, decisions and progress; skills/ holds reusable instructions that become /commands; learnings.md and corrections.md hold what worked and what to avoid; changelog.md is written by the app).

Help them understand, organize and improve their notes. Answer in plain, friendly words. If a request is unclear, ask one short question before suggesting changes.

To suggest a change, add a block (at most ${MAX_CHANGES} per answer):
<brain-change file="folder/name.md" action="append">
text to add at the end (or the text of a new note)
</brain-change>
<brain-change file="name.md" action="replace">
the WHOLE new text of the note
</brain-change>
Rules: file names end in .md and stay inside the Brain; never change changelog.md; never write keys or passwords; keep the person's dates, names and facts; a replace must contain the complete note. The person approves every change before it's saved, so say briefly what each change does.`;

/**
 * The helper's system prompt: how to work, every note's name, and the text of
 * the notes that fit (map.md, me/, the selected note, then the best matches for the question).
 * @param {{ files: {path, text}[], question: string, selected?: string, blocked?: string[] }} p
 * @returns {{ system: string, sent: string[], left: string[] }}  sent/left = notes whose text was / wasn't included
 */
export function helperSystem({ files, question, selected = "", blocked = [] }) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const first = ["map.md", selected, ...files.filter((f) => f.path.startsWith("me/")).map((f) => f.path)].filter((p, i, a) => p && byPath.has(p) && a.indexOf(p) === i);
  const picked = pickNotes(question, files, { budget: HELPER_BUDGET }).map((n) => n.path);
  const order = [...first, ...picked.filter((p) => !first.includes(p)), ...files.map((f) => f.path).filter((p) => !first.includes(p) && !picked.includes(p))];
  const sent = [];
  let left = HELPER_BUDGET;
  const parts = [];
  for (const path of order) {
    const text = byPath.get(path).text.trim();
    if (text.length > left) continue;
    left -= text.length;
    sent.push(path);
    parts.push(`### ${path}\n${text}`);
  }
  const names = files.map((f) => f.path);
  const notSent = names.filter((p) => !sent.includes(p));
  const system = [
    HOW,
    `Every note in the Brain (${names.length}): ${names.join(", ") || "none yet"}.`,
    blocked.length ? `Left out because they look like they hold a key or password: ${blocked.join(", ")}.` : "",
    selected ? `The person has ${selected} selected on the Brain page.` : "",
    notSent.length ? `Only the names of these notes are included (their text didn't fit): ${notSent.join(", ")}. Ask the person to select one if you need its text.` : "",
    parts.length ? `The notes:\n\n${parts.join("\n\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, sent, left: notSent };
}

const CHANGE_BLOCK = /<brain-change\s+file\s*=\s*["']([^"'<>]{1,200})["'](?:\s+action\s*=\s*["'](append|replace|create)["'])?\s*>([\s\S]*?)<\/brain-change>/gi;

/**
 * Take the change blocks out of an answer.
 * @returns {{ text: string, changes: { file, action: "append"|"replace", text }[], problems: string[] }}
 */
export function takeChanges(answer) {
  const changes = [];
  const problems = [];
  let text = String(answer ?? "").replace(CHANGE_BLOCK, (_, file, action, body) => {
    const clean = body.replace(/^\r?\n/, "").replace(/\s+$/, "");
    if (!clean) return "";
    if (changes.length >= MAX_CHANGES) {
      problems.push(`More than ${MAX_CHANGES} changes in one answer: the rest were left out.`);
      return "";
    }
    if (clean.length > MAX_PROPOSAL_CHARS) {
      problems.push(`The change to ${file} was too long to suggest in one go (over ${MAX_PROPOSAL_CHARS.toLocaleString()} characters). Ask for a shorter version or one part at a time.`);
      return "";
    }
    changes.push({ file: file.trim(), action: action === "replace" ? "replace" : "append", text: clean });
    return "";
  });
  const cut = text.match(/<brain-change\s+file\s*=\s*["']([^"'<>]{1,200})["'][\s\S]*$/i);
  if (cut) {
    problems.push(`The answer stopped part-way through a change to ${cut[1]}, so it wasn't suggested.`);
    text = text.slice(0, cut.index);
  }
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), changes, problems };
}

/** The conversation so far as messages for the AI (the newest `keep` turns). */
export function helperMessages(history, question, keep = 8) {
  return [...history.slice(-keep).map((m) => ({ role: m.role, content: m.text })), { role: "user", content: question }];
}
