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
import { isProtectedPath } from "./paths.js";

/** About how much note text the helper reads per question (characters, about 4,000 tokens). */
export const HELPER_BUDGET = 16000;
/** At most this many suggested changes per answer. */
export const MAX_CHANGES = 6;

/** Ready-made requests for the buttons above the box. */
export const STARTERS = [
  { label: "Tidy up my Brain", text: "TIDY", tidy: true },
  { label: "Sort my inbox", text: "Sort my inbox.md: put each item into the right note (a project's progress or decisions, me/, learnings.md, or a new note), as suggested changes. Then suggest replacing inbox.md with just its heading, so it's empty again. Ask me if something is unclear." },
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
  for (const path of order) {
    const text = byPath.get(path).text.trim();
    if (text.length > left) continue;
    left -= text.length;
    sent.push(path);
  }
  // The notes are written in a fixed order (map.md first, then A to Z), not in the order they
  // were picked: the same notes then give exactly the same text for every question, so AI
  // services can re-read it from their prompt cache. What changes per question (the selected
  // note, what didn't fit) comes last, after the notes.
  const inOrder = [...sent].sort((a, b) => (a === "map.md" ? -1 : b === "map.md" ? 1 : a.localeCompare(b)));
  const parts = inOrder.map((path) => `### ${path}\n${byPath.get(path).text.trim()}`);
  const names = files.map((f) => f.path).sort((a, b) => a.localeCompare(b));
  const notSent = names.filter((p) => !sent.includes(p));
  const system = [
    HOW,
    `Every note in the Brain (${names.length}): ${names.join(", ") || "none yet"}.`,
    blocked.length ? `Left out because they look like they hold a key or password: ${[...blocked].sort().join(", ")}.` : "",
    parts.length ? `The notes:\n\n${parts.join("\n\n")}` : "",
    notSent.length ? `Only the names of these notes are included (their text didn't fit): ${notSent.join(", ")}. Ask the person to select one if you need its text.` : "",
    selected ? `The person has ${selected} selected on the Brain page.` : "",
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

/** The "Tidy up" request. `projects`: [{ name, status, modified (date text) }] from the Workspace. */
export function tidyRequest(projects = []) {
  return `Go through my whole Brain${projects.length ? " and my Workspace projects" : ""} and help me tidy up. For each note that needs it, suggest ONE of:
- delete (empty, a test, a duplicate, or no longer true): <brain-tidy file="name.md" action="delete">why</brain-tidy>
- delete a whole folder (a project that's finished, abandoned or only a test): <brain-tidy file="projects/folder-name/" action="delete">why</brain-tidy>
- archive (only for something finished that I'd still want to look back at): <brain-tidy file="name.md" action="archive">why</brain-tidy>
- merge two notes that say the same thing: a <brain-change file="keep.md" action="replace"> with the merged text, then delete the other one
- save as a template (a note or finished project worth reusing): <brain-tidy file="templates/short-name.md" action="template">the template text</brain-tidy>
Prefer delete over archive: a deleted note goes to the Windows Recycle Bin once I approve. Leave alone anything that's fine (say so briefly), and never touch map.md, changelog.md or the me/, projects/ and skills/ README notes. At most ${MAX_CHANGES} suggestions; start with the ones that help most. Give a one-line reason for each.${projects.length ? `\n\nMy Workspace projects:\n${projects.map((p) => `- ${p.name} (${p.status}, last worked on ${p.modified})`).join("\n")}` : ""}`;
}

const TIDY_BLOCK = /<brain-tidy\s+file\s*=\s*["']([^"'<>]{1,200})["']\s+action\s*=\s*["'](archive|delete|template)["']\s*>([\s\S]*?)<\/brain-tidy>/gi;

/**
 * Take the Tidy up blocks out of an answer (as well as normal change blocks).
 * delete -> to the Recycle Bin once approved (a note, or a folder ending in /);
 * archive -> a move to archive/ (the reason is kept); template -> a new note under templates/.
 * @returns {{ text, changes: { file, action, text }[], problems: string[] }}
 */
export function takeTidy(answer) {
  const tidy = [];
  const problems = [];
  const rest = String(answer ?? "").replace(TIDY_BLOCK, (_, file, action, body) => {
    const clean = body.trim();
    const f = file.trim();
    if (action !== "template" && (isProtectedPath(f) || (action === "archive" && /^archive\//i.test(f)))) {
      problems.push(`${f} is left as it is: Tidy up doesn't ${action} that one.`);
      return "";
    }
    if (action === "template") tidy.push({ file: f.startsWith("templates/") ? f : `templates/${f.split("/").pop()}`, action: "append", text: clean || "(empty template)" });
    else tidy.push({ file: f, action, text: clean || (action === "archive" ? "Archived by Tidy up." : "Deleted by Tidy up.") });
    return "";
  });
  const normal = takeChanges(rest);
  const all = [...tidy, ...normal.changes].slice(0, MAX_CHANGES);
  if (tidy.length + normal.changes.length > MAX_CHANGES) problems.push(`More than ${MAX_CHANGES} suggestions: the rest were left out. Run Tidy up again after these.`);
  return { text: normal.text, changes: all, problems: [...problems, ...normal.problems] };
}

/** The conversation so far as messages for the AI (the newest `keep` turns). */
export function helperMessages(history, question, keep = 8) {
  return [...history.slice(-keep).map((m) => ({ role: m.role, content: m.text })), { role: "user", content: question }];
}
