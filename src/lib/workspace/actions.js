// workspace/actions.js – how an AI changes a project.
//
// Any AI (cloud, local or "Add an AI") can change files by writing blocks like
// these in its answer. This works with every model, without each service's own
// tool format:
//
//   <rt-file path="menu.html">
//   ...the whole new text of the file...
//   </rt-file>
//   <rt-delete path="old-index.html"/>
//   <rt-run>python main.py</rt-run>
//
// takeActions() pulls the blocks out of the answer, so the person sees a clean
// answer plus a list of what the AI wants to do. Nothing happens here: the run
// loop (loop.js) takes a checkpoint, applies file writes, and asks the person
// before deleting a file or running a command (gates.js).

import { cleanFilePath } from "./fs.js";

/** At most this many files per answer (a runaway answer can't flood the project). */
export const MAX_ACTIONS = 25;

/** Programs a project command may start (the same list as ALLOWED_PROGRAMS in project_fs.rs). */
export const ALLOWED_PROGRAMS = ["python", "py", "node", "npm", "git"];

/** The instructions given to a seat that may change files. */
export const ACTIONS_HOW = `You can change the project's files. To create or replace a file, write its WHOLE new text in a block:
<rt-file path="folder/name.ext">
...the complete file...
</rt-file>
To delete a file: <rt-delete path="name.ext"/>
To run a command in the project folder (python, py, node, npm or git only): <rt-run>python main.py</rt-run>
Rules: paths are relative to the project folder; never write outside it; no secrets or keys in files; the person approves deletes and commands before they happen. Outside the blocks, say briefly what you changed and why.`;

const FILE_BLOCK = /<rt-file\s+path\s*=\s*["']([^"'<>]{1,240})["']\s*>([\s\S]*?)<\/rt-file>/gi;
const DELETE_BLOCK = /<rt-delete\s+path\s*=\s*["']([^"'<>]{1,240})["']\s*\/?>(?:\s*<\/rt-delete>)?/gi;
const RUN_BLOCK = /<rt-run>([\s\S]{1,500}?)<\/rt-run>/gi;

/** A file's text without a surrounding ``` code fence (some models add one), and with one final newline. */
export function unfence(text) {
  let t = String(text ?? "").replace(/^\r?\n/, "");
  const fenced = t.match(/^\s*```[\w.+-]*\r?\n([\s\S]*?)\r?\n?```\s*$/);
  if (fenced) t = fenced[1];
  return t.replace(/\s+$/, "") + "\n";
}

/**
 * Split a command line into a program and its arguments ("python main.py --n 3"),
 * honouring "double quotes". Returns null when the program isn't allowed.
 */
export function parseCommand(line) {
  const parts = [];
  const re = /"([^"]*)"|(\S+)/g;
  for (let m = re.exec(String(line ?? "").trim()); m; m = re.exec(line)) parts.push(m[1] ?? m[2]);
  if (!parts.length) return null;
  const program = parts[0].toLowerCase().replace(/\.exe$/, "");
  if (!ALLOWED_PROGRAMS.includes(program)) return null;
  return { program, args: parts.slice(1) };
}

/** True for commands that install things (they always ask, and say so). */
export function isInstall({ program, args }) {
  const a = args.map((x) => x.toLowerCase());
  if (program === "npm") return ["install", "i", "ci", "add"].includes(a[0]);
  if (program === "python" || program === "py") return a.includes("pip") && a.includes("install");
  return false;
}

/** True for git commands that send things off this PC. */
export function isPush({ program, args }) {
  return program === "git" && ["push", "remote"].includes((args[0] ?? "").toLowerCase());
}

/**
 * Take the action blocks out of an answer.
 * @returns {{ text: string, actions: ({type:"write",path,text}|{type:"delete",path}|{type:"run",command,program,args})[], problems: string[] }}
 *   problems: blocks that were refused (bad path, program not allowed, too many), in plain words
 */
export function takeActions(answer) {
  const actions = [];
  const problems = [];
  let text = String(answer ?? "");
  const add = (a) => {
    if (actions.length >= MAX_ACTIONS) return problems.push(`More than ${MAX_ACTIONS} changes in one answer: the rest were left out.`);
    actions.push(a);
  };
  text = text.replace(FILE_BLOCK, (_, path, body) => {
    const clean = cleanFilePath(path);
    if (!clean) problems.push(`"${path}" isn't a file name inside the project, so it wasn't written.`);
    else add({ type: "write", path: clean, text: unfence(body) });
    return clean ? `[wrote ${clean}]` : "";
  });
  text = text.replace(DELETE_BLOCK, (_, path) => {
    const clean = cleanFilePath(path);
    if (!clean) problems.push(`"${path}" isn't a file name inside the project, so it wasn't deleted.`);
    else add({ type: "delete", path: clean });
    return clean ? `[asks to delete ${clean}]` : "";
  });
  text = text.replace(RUN_BLOCK, (_, line) => {
    const command = line.trim().replace(/\s+/g, " ");
    const parsed = parseCommand(command);
    if (!parsed) problems.push(`"${command}" wasn't run: only ${ALLOWED_PROGRAMS.join(", ")} can run in a project.`);
    else add({ type: "run", command, ...parsed });
    return parsed ? `[asks to run: ${command}]` : "";
  });
  // A file block cut off (Stop, or the answer hit its length limit): drop it, and say so.
  const cut = text.match(/<rt-file\s+path\s*=\s*["']([^"'<>]{1,240})["'][\s\S]*$/i);
  if (cut) {
    problems.push(`The answer stopped part-way through ${cut[1]}, so that file wasn't written.`);
    text = text.slice(0, cut.index);
  }
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), actions, problems };
}
