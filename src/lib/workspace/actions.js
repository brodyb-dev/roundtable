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

import { cleanFilePath, isDeviceName } from "./fs.js";

export { isDeviceName };

/** At most this many files per answer (a runaway answer can't flood the project). */
export const MAX_ACTIONS = 25;

/** Programs a project command may start (the same list as ALLOWED_PROGRAMS in project_fs.rs). */
export const ALLOWED_PROGRAMS = ["python", "py", "node", "npm", "git", "openscad", "prusa-slicer-console", "orca-slicer"];

/** The 3D-print slicers in ALLOWED_PROGRAMS: they only run in the shapes slicerArgsProblem() allows. */
export const SLICERS = ["prusa-slicer-console", "orca-slicer"];

/** The instructions given to a seat that may change files. */
export const ACTIONS_HOW = `You can change the project's files. To create or replace a file, write its WHOLE new text in a block:
<rt-file path="folder/name.ext">
...the complete file...
</rt-file>
To change PART of an existing file (best for small fixes: much cheaper than rewriting it), copy the exact text you're changing:
<rt-edit path="folder/name.ext"><find>exact text that is in the file now</find><replace>the new text</replace></rt-edit>
(Several find/replace pairs can go in one rt-edit. Each "find" must appear exactly once in the file.)
To delete a file: <rt-delete path="name.ext"/>
To run a command in the project folder (python, py, node, npm, git, openscad or a slicer only): <rt-run>python main.py</rt-run> (export a 3D model: <rt-run>openscad -o model.stl model.scad</rt-run>; a picture of it: <rt-run>openscad -o model.png --imgsize 800,600 --autocenter --viewall model.scad</rt-run>; G-code: <rt-run>prusa-slicer-console --export-gcode --load printer.ini -o model.gcode model.stl</rt-run>)
Rules: paths are relative to the project folder; never write outside it; no secrets or keys in files; the person approves deletes and commands before they happen; Brain note paths (projects/..., me/...) aren't project files, so never create them; run only commands the task needs (an export, a test), never to look around (the files are shown above). Keep a README under about 150 words: what it is, how to open or use it, what to check; link to other files instead of copying their tables or figures. Outside the blocks, say briefly what you changed and why.`;

/**
 * Added to a Builder's prompt on a fix round (after the Reviewer sent the work back). It's in the
 * prompt, not in ACTIONS_HOW, so the instructions stay word for word the same every round (cheaper).
 */
export const FIX_ROUND_HOW = "The files already exist: change only what the fixes need with <rt-edit> (find/replace), instead of rewriting whole files with <rt-file>. Rewrite a whole file only if most of it changes.";

// One pattern for all four blocks, so they're carried out in the order the AI wrote them (a whole
// file and then a part-of-file edit to it must happen in that order, not the other way round).
const ANY_BLOCK = /<rt-file\s+path\s*=\s*["']([^"'<>]{1,240})["']\s*>([\s\S]*?)<\/rt-file>|<rt-delete\s+path\s*=\s*["']([^"'<>]{1,240})["']\s*\/?>(?:\s*<\/rt-delete>)?|<rt-run>([\s\S]{1,500}?)<\/rt-run>|<rt-edit\s+path\s*=\s*["']([^"'<>]{1,240})["']\s*>([\s\S]*?)<\/rt-edit>/gi;

// Blocks cut off before their end (Stop, or the answer hit its length limit). Complete blocks are
// already taken out when these are looked for, so what's left is an unfinished one.
const CUT_BLOCKS = [
  [/<rt-file\s+path\s*=\s*["']([^"'<>]{1,240})["'][\s\S]*$/i, (p) => `The answer stopped part-way through ${p}, so that file wasn't written.`],
  [/<rt-edit\s+path\s*=\s*["']([^"'<>]{1,240})["']?[\s\S]*$/i, (p) => `The answer stopped part-way through a change to ${p}, so that change wasn't made.`],
  [/<rt-delete\b[\s\S]*$/i, () => "The answer stopped part-way through a delete, so nothing was deleted."],
  [/<rt-run>[\s\S]*$/i, () => "The answer stopped part-way through a command, so it wasn't run."],
];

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
  const text = String(line ?? "").trim();
  for (let m = re.exec(text); m; m = re.exec(text)) parts.push(m[1] ?? m[2]);
  if (!parts.length) return null;
  const program = parts[0].toLowerCase().replace(/\.exe$/, "");
  if (!ALLOWED_PROGRAMS.includes(program)) return null;
  return { program, args: parts.slice(1) };
}

const SCAD_FORMATS = ["stl", "binstl", "asciistl", "off", "amf", "3mf", "png", "svg", "dxf", "pdf"];
/**
 * A file name inside the project: no drive ("C:"), no leading slash, no "..", no ":" anywhere,
 * no hidden names (".roundtable", ".git", "."), no trailing dots/spaces, no invalid Windows
 * characters, no empty parts and no Windows device names ("NUL"). Same rule as project_fs.rs.
 */
const insideProject = (p) => {
  const s = String(p ?? "").replace(/\\/g, "/");
  return (
    Boolean(s) &&
    !s.startsWith("/") &&
    !s.includes(":") &&
    s.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(" ") && !/[*?"<>|\u0000-\u001f]/.test(part) && !isDeviceName(part))
  );
};
/** "-D width=40" or "-D solid=true": a name and a plain number or true/false (no strings, no paths). */
const defineOk = (d) => /^[A-Za-z_]\w*=(true|false|-?\d+(\.\d+)?)$/.test(String(d ?? ""));
/** "--imgsize 800,600": two whole numbers from 1 to 4096 (a picture of the model). */
const imgsizeOk = (v) => /^\d{1,4},\d{1,4}$/.test(String(v ?? "")) && String(v).split(",").every((n) => Number(n) >= 1 && Number(n) <= 4096);
/** "--camera 0,0,0,55,0,25,140": 6 or 7 plain numbers (where the picture is taken from). */
const cameraOk = (v) => {
  const parts = String(v ?? "").split(",");
  return (parts.length === 6 || parts.length === 7) && parts.every((n) => /^-?\d+(\.\d+)?$/.test(n));
};
/** OpenSCAD picture options that take a value, and the check for that value. */
// A Map, not a plain {} object: a plain object would also "have" names like "constructor".
const SCAD_PICTURE_VALUES = new Map([
  ["--imgsize", imgsizeOk],
  ["--camera", cameraOk],
]);
/** OpenSCAD picture options with no value. */
const SCAD_PICTURE_FLAGS = ["--autocenter", "--viewall"];

/**
 * Pure: why an OpenSCAD command can't run, or "" when it can. It runs in one shape only:
 * openscad -o out.stl [--export-format stl] [-D name=number] model.scad
 * plus, for a picture (out.png): --imgsize W,H  --camera numbers  --autocenter  --viewall
 * Every other option is refused (some start other programs or write elsewhere), so the files it
 * reads and writes are named inside the project. The same rule is in project_fs.rs (openscad_args_problem).
 */
export function openscadArgsProblem(args = []) {
  const refuse = (what) => `Roundtable runs openscad only as "openscad -o out.stl model.scad" (with --export-format or -D name=number if needed, and --imgsize, --camera, --autocenter or --viewall for a .png picture), with files inside the project. Not allowed: "${what}".`;
  let out = false;
  let input = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const next = args[i + 1];
    // "--imgsize=800,600" is the same as "--imgsize 800,600".
    const [flag, joined] = a.startsWith("--") && a.includes("=") ? [a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)] : [a, undefined];
    if (SCAD_PICTURE_FLAGS.includes(a)) continue;
    if (SCAD_PICTURE_VALUES.has(flag)) {
      const value = joined ?? next;
      if (!SCAD_PICTURE_VALUES.get(flag)(value)) return refuse(value ?? a);
      if (joined === undefined) i++;
      continue;
    }
    if (a === "-o") {
      if (!insideProject(next)) return refuse(next ?? a);
      out = true;
      i++;
    } else if (a === "--export-format") {
      if (!SCAD_FORMATS.includes(String(next ?? "").toLowerCase())) return refuse(next ?? a);
      i++;
    } else if (a === "-D") {
      if (!defineOk(next)) return refuse(next ?? a);
      i++;
    } else if (a.startsWith("-")) return refuse(a);
    else if (/\.scad$/i.test(a) && insideProject(a)) input = true;
    else return refuse(a);
  }
  return out && input ? "" : refuse("a command without both -o and a .scad file");
}

/**
 * One slicer file or folder path: inside the project, with no list separators (; , |), wildcards
 * or quotes. A slicer could read "a.ini;b.ini" as one name or two, so such a path is refused and
 * the file checked is always the file used. The same rule is in project_fs.rs (slicer_path_ok).
 */
const slicerPathOk = (p) => insideProject(p) && !/[;,|*?"<>\u0000-\u001f\u007f-\u009f]/.test(String(p));
/** A project file with one of these endings ("model.STL" counts). */
const fileWithEnding = (p, endings) => slicerPathOk(p) && endings.some((e) => String(p).toLowerCase().endsWith(`.${e}`));
/**
 * Model files a slicer may read. Plain shapes only: a .3mf project can carry its own slicer
 * settings, including a "post-processing script" (a program the slicer starts), so it's refused.
 */
const SLICER_INPUTS = ["stl", "obj"];

/**
 * Pure: why a slicer command can't run, or "" when it can. Two programs, each in one shape:
 *   prusa-slicer-console --export-gcode [--load printer.ini ...] -o out.gcode model.stl
 *   orca-slicer --slice 0 [--load-settings "a.json;b.json"] [--load-filaments f.json]
 *               [--outputdir out] [--export-3mf out.3mf] [--arrange 1] [--orient 1] model.stl
 * Every file is a plain, visible file inside the project. Any other option is refused (some
 * upload to printers, change the slicer's own settings folder or start other programs).
 * project_fs.rs has the same rule (slicer_args_problem) and also refuses settings files that
 * name a post-processing script.
 */
export function slicerArgsProblem(program, args = []) {
  const shape = program === "orca-slicer" ? 'orca-slicer --slice 0 [--load-settings "a.json;b.json"] model.stl' : "prusa-slicer-console --export-gcode --load printer.ini -o model.gcode model.stl";
  const refuse = (what) => `Roundtable runs ${program} only as "${shape}", with files inside the project. Not allowed: "${what}".`;
  if (!SLICERS.includes(program)) return refuse(program);
  const jsonList = (v) => String(v ?? "").split(";").every((f) => fileWithEnding(f, ["json"]));
  let input = false;
  let action = false; // --export-gcode (Prusa) or --slice (Orca)
  let output = program === "orca-slicer"; // Orca writes next to the project by itself; Prusa needs -o
  // Options that take a value, and the check for that value (per program).
  const valueChecks =
    program === "prusa-slicer-console"
      ? { "--load": (v) => fileWithEnding(v, ["ini"]), "-o": (v) => fileWithEnding(v, ["gcode", "bgcode"]), "--output": (v) => fileWithEnding(v, ["gcode", "bgcode"]) }
      : {
          "--slice": (v) => /^\d{1,2}$/.test(String(v ?? "")),
          "--load-settings": jsonList,
          "--load-filaments": jsonList,
          "--outputdir": slicerPathOk,
          "--export-3mf": (v) => fileWithEnding(v, ["3mf"]),
          "--arrange": (v) => v === "0" || v === "1",
          "--orient": (v) => v === "0" || v === "1",
        };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const next = args[i + 1];
    if (program === "prusa-slicer-console" && (a === "--export-gcode" || a === "-g")) {
      action = true; // an option with no value
    } else if (Object.hasOwn(valueChecks, a)) {
      if (!valueChecks[a](next)) return refuse(next ?? a);
      if (a === "-o" || a === "--output") output = true;
      if (a === "--slice") action = true;
      i++; // the value was checked: skip it
    } else if (!a.startsWith("-") && fileWithEnding(a, SLICER_INPUTS)) {
      input = true; // the model file
    } else {
      return refuse(a);
    }
  }
  if (!action || !output || !input) return refuse(program === "orca-slicer" ? "a command without --slice and a .stl file" : "a command without --export-gcode, -o out.gcode and a .stl file");
  return "";
}

/** True for commands that install things (they always ask, and say so). */
export function isInstall({ program, args }) {
  const a = args.map((x) => x.toLowerCase());
  if (program === "npm") a.splice(0, a.length, ...a.slice(npmCommandAt(a)));
  if (program === "npm") return ["install", "i", "in", "ins", "inst", "insta", "instal", "isnt", "isnta", "isntal", "isntall", "add", "ci", "clean-install", "ic", "install-clean", "isntall-clean", "it", "install-test", "cit", "clean-install-test", "sit", "exec", "x", "create", "init", "innit", "update", "up", "upgrade", "udpate", "audit", "rebuild", "rb", "link", "ln"].includes(a[0]);
  if (program === "python" || program === "py") return a.includes("pip") && a.includes("install");
  return false;
}

/** Where npm's command is, after leading options ("npm --prefix . install x" -> 2). */
export function npmCommandAt(args) {
  const withValue = ["--prefix", "--otp", "--registry", "--userconfig", "--cache", "-w", "--workspace", "-C"];
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) i += withValue.includes(args[i]) && !args[i].includes("=") ? 2 : 1;
  return i;
}

/** git's subcommand, after any global options ("git -c a=b -C x push" -> "push"). */
export function gitSubcommand(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path"].includes(a)) {
      i++; // that option's value
      continue;
    }
    if (a.startsWith("-")) continue;
    return a.toLowerCase();
  }
  return "";
}

/** True for commands that reach other computers (git push/pull/fetch/clone..., npm publish). */
export function isPush({ program, args }) {
  if (program === "git") return ["push", "pull", "fetch", "clone", "remote", "ls-remote", "submodule", "send-email", "request-pull"].includes(gitSubcommand(args));
  if (program === "npm") return ["publish", "login", "adduser", "unpublish", "deprecate", "owner", "access"].includes((args[npmCommandAt(args)] ?? "").toLowerCase());
  return false;
}

/**
 * Pure: one find/replace inside a file's text, for <rt-edit>. The "find" must be there exactly once.
 * Windows files often end lines with "\r\n" while the AI writes "\n": when the exact text isn't found,
 * both sides are compared with "\n" line endings, and the file keeps its own style afterwards.
 * @returns {{ ok: true, text: string } | { ok: false, reason: string }}
 */
export function applySingleEdit(fileText, find, replace) {
  const raw = String(fileText ?? "");
  const needle = String(find ?? "");
  if (!needle) return { ok: false, reason: "not found" };
  // The new text gets the file's line endings (CRLF when the file uses them), so lines don't mix.
  const lf = String(replace ?? "").replace(/\r\n/g, "\n");
  const fitted = raw.includes("\r\n") ? lf.replace(/\n/g, "\r\n") : lf;
  // Each line break in "find" matches "\n" or "\r\n" in the file; only the matched part changes.
  const escaped = needle.replace(/\r\n/g, "\n").split("\n").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const matches = [...raw.matchAll(new RegExp(escaped.join("\\r?\\n"), "g"))];
  if (!matches.length) return { ok: false, reason: "not found" };
  if (matches.length > 1) return { ok: false, reason: "found more than once" };
  const { index, 0: hit } = matches[0];
  return { ok: true, text: raw.slice(0, index) + fitted + raw.slice(index + hit.length) };
}

/**
 * Take the action blocks out of an answer.
 * @returns {{ text: string, actions: ({type:"write",path,text}|{type:"edit",path,edits}|{type:"delete",path}|{type:"run",command,program,args})[], problems: string[] }}
 *   actions are in the order the AI wrote them.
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
  // Each block is removed from the text; the loop reports what happened ("Saved menu.html.").
  text = text.replace(ANY_BLOCK, (_, filePath, body, deletePath, runLine, editPath, editBody) => {
    if (editPath !== undefined) {
      // A part-of-file edit: <rt-edit path="..."><find>...</find><replace>...</replace></rt-edit>
      const clean = cleanFilePath(editPath);
      const edits = [...editBody.matchAll(/<find>([\s\S]*?)<\/find>\s*<replace>([\s\S]*?)<\/replace>/gi)].map((m) => ({ find: m[1], replace: m[2] })).filter((e) => e.find);
      if (!clean) problems.push(`"${editPath}" isn't a file name inside the project, so it wasn't changed.`);
      else if (!edits.length) problems.push(`The change to ${clean} had no find/replace pair, so nothing was changed.`);
      else add({ type: "edit", path: clean, edits });
    } else if (filePath !== undefined) {
      const clean = cleanFilePath(filePath);
      if (!clean) problems.push(`"${filePath}" isn't a file name inside the project, so it wasn't written.`);
      else add({ type: "write", path: clean, text: unfence(body) });
    } else if (deletePath !== undefined) {
      const clean = cleanFilePath(deletePath);
      if (!clean) problems.push(`"${deletePath}" isn't a file name inside the project, so it wasn't deleted.`);
      else add({ type: "delete", path: clean });
    } else {
      const command = runLine.trim().replace(/\s+/g, " ");
      const parsed = parseCommand(command);
      const scad = parsed?.program === "openscad" ? openscadArgsProblem(parsed.args) : SLICERS.includes(parsed?.program) ? slicerArgsProblem(parsed.program, parsed.args) : "";
      if (!parsed) problems.push(`"${command}" wasn't run: only ${ALLOWED_PROGRAMS.join(", ")} can run in a project.`);
      else if (scad) problems.push(scad);
      else add({ type: "run", command, ...parsed });
    }
    return "";
  });
  // A command too long to be one (over 500 characters) isn't run: say so.
  text = text.replace(/<rt-run>[\s\S]{501,}?<\/rt-run>/gi, () => {
    problems.push("A command over 500 characters long wasn't run. Ask for a shorter one.");
    return "";
  });
  // A block cut off (Stop, or the answer hit its length limit): drop it, and say so.
  for (const [pattern, message] of CUT_BLOCKS) {
    const cut = text.match(pattern);
    if (!cut) continue;
    problems.push(message(cut[1]));
    text = text.slice(0, cut.index);
  }
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), actions, problems };
}
