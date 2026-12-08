// workspace/loop.js – the table at work on a project. No screen code, so the
// whole loop is tested with fake AIs (tests/fakes/).
//
//   1. Intake: the Lead reads the goal, the project's files and the Brain, then
//      asks the questions it really needs, or writes a plan of tasks with done checks.
//   2. You see the plan and its cost estimate, and press Run (nothing is spent before).
//   3. Each task: its seat works (the Builder changes files), then the Reviewer
//      checks it against the done checks. A failed check goes back to the Builder,
//      up to `cap` rounds (3 by default). Still failing after that: the run stops
//      and says what's failing, in plain words. A seat that changed nothing and only
//      asked for something (or said nothing) stops the task after its first failed
//      round and waits on the person, so no more rounds are paid for.
//   4. Finish: the Lead sums up and may suggest Brain notes (they wait for your OK).
//
// Safety: a checkpoint before every file change; deletes, commands, installs and
// pushes wait for your Approve click; before every AI call the cost guard checks
// the run's limit and pauses with "Continue" if it would go over. The project's
// state is saved after every step, so pausing or closing the app loses nothing.
//
// Everything outside (AIs, files, approvals, the Brain) comes in through `deps`:
//   ask({ seat, modelId, system, prompt, kind }) -> { text, costUsd }
//   runAgent?({ seat, modelId, prompt, system }) -> { text, costUsd }   (subscription apps in agent mode;
//     `system` is sent as standing instructions at the top of the app's prompt)
//   isAgent?(modelId) -> boolean
//   canEdit(modelId) -> boolean                                 (seats.canEditFiles for that model)
//   files: { list(), read(path), write(path, text), remove(path), checkpoint(label, paths|null), run(program, args) }
//   approve(gate) -> Promise<boolean>                           (the approval card)
//   notes?(question, {role, mode, budget}) -> { notes: {path, text}[] }  (the Brain; role = whose agent rules)
//   queueSuggestions?(suggestions, info)                        (Brain suggestions -> review queue)
//   priceOverrides?() -> { [modelId]: {input, output} }          (the person's own prices, Settings)
//   save(project), emit?(event), stopped?() -> boolean, labelOf?(modelId), now?() -> Date

import { countCall } from "./usage.js";
import { seatByKey, seatKey } from "./seats.js";
import { teamLinks, canTalk, takeHandoff, takeAsk, reviewerCantSee, today } from "./plan.js";
import { intakePrompt, parseIntake, reviewPrompt, parseReview, stuckMessage, REVIEW_FIT_RULE } from "./plan.js";
import { readJson, shorten } from "../orchestrator.js";
import { takeActions, applySingleEdit, ACTIONS_HOW, FIX_ROUND_HOW } from "./actions.js";
import { gateFor } from "./gates.js";
import { callCost, overLimit, estimateRun, dollars, DEFAULT_LIMIT } from "./costGuard.js";
import { systemWithBrain } from "../brain/context.js";
import { takeSuggestions, SUGGEST_HOW } from "../brain/suggest.js";
import { seatSystem, takeBrainLookups, runLookups, takeBrainLearnings, processLearnings, lifelinesRemaining, PAID_LIFELINES } from "./seatBrain.js";
import { friendlyError } from "../errors.js";
import { syntaxProblems, gateFeedback } from "./syntaxGate.js";
import { fitCheck, fitFacts, fitFeedback, fitRunNote, findPrinter, isPrintProject, buildBoundaryRule, asByteArray, FIT_FILES, FIT_MAX_BYTES } from "./fitGate.js";
import { restrictionsPrompt, normalizeRestrictions, isLockedFile } from "./restrictions.js";
import { createCircuitBreaker, buildRunAuditMarkdown, RUN_AUDIT_FILE } from "./safetyLoop.js";
import { projectOutline } from "./outline.js";
import { lessonDraft } from "./failureCoach.js";
import { contextWindowFor } from "../contextBudget.js";
import { redactKnownKeys } from "../brain/secrets.js";

export const DEFAULT_CAP = 3;
/** About how much of the project's text goes into a prompt (characters). The Builder gets more. */
export const FILE_BUDGET = 24000;
export const BUILDER_BUDGET = 60000;
/** Of a budget, at most this much goes to files the task doesn't name (about 2,000 tokens). */
export const OTHERS_BUDGET = 8000;

/**
 * Pure: clamp the project-file prompt budget for small local Ollama context windows (4K/8K on 8-16 GB PCs)
 * so system instructions, Brain rules, and output headroom are never silently truncated.
 */
export function fileBudgetFor(baseBudget, modelId, { localCtx = 0, isLocal = false } = {}) {
  const local = isLocal || String(modelId ?? "").startsWith("ollama:");
  if (!local) return baseBudget;
  const win = contextWindowFor(modelId, { localCtx: localCtx || 8192 });
  return Math.min(baseBudget, Math.max(4000, Math.floor(win * 4 * 0.55)));
}
const TEXT_FILE = /\.(html?|css|js|mjs|json|md|txt|py|csv|svg|xml|ya?ml|toml|ini|sql|r|ts|scad)$/i; // .scad: OpenSCAD 3D models are text

const ROLE_HOW = {
  lead: "You are the Lead of a small AI team in the Roundtable app. You plan the work, keep it small and clear, and sum up at the end in plain words for someone who isn't technical.",
  builder: "You are the Builder of a small AI team in the Roundtable app. You do the task you're given by changing the project's files. Make small, clear changes that meet every done check. Use plain, readable code.",
  reviewer: "You are the Reviewer of a small AI team in the Roundtable app. You check work against its done checks by reading the files. Answer only in the JSON you're asked for.",
  researcher: "You are the Researcher of a small AI team in the Roundtable app. You find facts, compare options and write short, clear notes. Say when you're not sure. You don't change files.",
};

/** At most this much of a Builder's own words goes to its Reviewer (the Reviewer reads the files themselves). */
export const WORKER_TEXT_CHARS = 1200;

/**
 * Pure: text cut to about `max` characters, keeping its start and its end (where a Builder's answer
 * lists what was saved and its note for the team), with a marker where the middle was left out.
 */
export function clip(text, max) {
  const t = String(text ?? "");
  if (t.length <= max) return t;
  const tail = Math.floor(max / 4);
  return `${t.slice(0, max - tail)}\n(... shortened ...)\n${t.slice(-tail)}`;
}

/** A fresh project record (saved as .roundtable/project.json). */
export function newProject({ folder, name, kind, goal = "", checks = [], seats = [] }) {
  return { v: 1, folder, name, kind, goal, checks, seats, messages: [], run: null, spentTotal: 0, created: new Date().toISOString() };
}

/** After a restart: a run that was mid-step can't still be running, so it's paused, and waiting cards expire. */
export function resumeState(project) {
  for (const m of project.messages ?? []) if (m.gate?.state === "waiting") m.gate.state = "expired";
  if (project.run && ["running", "planning"].includes(project.run.status)) {
    project.run.status = project.run.plan ? "paused" : "idle";
    project.run.pausedFor = "closed";
  }
  return project;
}

/** The texts the printer is looked for in, besides the goal: { printing, readme } (empty when missing). */
async function printerDocs(files, paths = null) {
  const list = paths ?? (await files.list()).map(([p]) => p);
  const readText = async (re) => {
    const p = list.find((x) => re.test(x));
    return p ? await files.read(p).catch(() => "") : "";
  };
  return { printing: await readText(/^printing\.md$/i), readme: await readText(/^readme(\.md|\.txt)?$/i) };
}

/**
 * The printer the project's files name when a run starts (a bed id, or ""). Before the run, only the person has
 * written them; later the team may have guessed a printer there. A run planned again keeps the first run's answer.
 */
export async function personPrinterAtStart(project, deps) {
  if (!isPrintProject(project.kind, project.goal)) return "";
  const found = findPrinter(await printerDocs(deps.files).catch(() => ({})));
  return found.named ? found.bed.id : "";
}

/** Fast 32-bit FNV-1a content fingerprint so a resized binary STL of identical byte length still counts as changed. */
function quickHash(data) {
  const b = asByteArray(data);
  const step = b.length > 262144 ? Math.ceil(b.length / 262144) : 1;
  let h = 2166136261;
  for (let i = 0; i < b.length; i += step) {
    h ^= b[i];
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

/** "path:bytes:modified:hash" for one model file (.stl/.obj). */
async function modelStampFor(files, row, readBytes) {
  const [p, bytes, modified] = row;
  let hash = "";
  if (readBytes && (bytes ?? 0) <= FIT_MAX_BYTES) {
    try {
      hash = quickHash(await readBytes(p));
    } catch {
      /* unreadable file: fall back to size + mtime */
    }
  }
  return `${p}:${bytes}:${modified ?? ""}:${hash}`;
}

/** "path:bytes:modified:hash" for every model file (.stl/.obj), to tell which ones a round wrote or changed. */
export async function modelStamps(files) {
  const rows = (await files.list()).filter(([p]) => FIT_FILES.test(p));
  const readBytes = files.readBytes ? (p) => files.readBytes(p) : files.read ? (p) => files.read(p) : null;
  return new Set(await Promise.all(rows.map((row) => modelStampFor(files, row, readBytes))));
}

/**
 * Active printer for a 3D print project (selected project.printBed first, then goal, printing.md, readme),
 * or null when this isn't a 3D print project.
 */
async function activePrinter(project, deps, paths = null) {
  if (!isPrintProject(project.kind, project.goal)) return null;
  const docs = await printerDocs(deps.files, paths).catch(() => ({}));
  return findPrinter({ selectedBed: project.printBed ?? null, goal: project.goal ?? "", ...docs, personPrinter: project.run?.personPrinter ?? "" });
}

/**
 * Roundtable's own measurement of the project's 3D models (fitGate.js fitCheck), or null when the project
 * isn't a 3D print project (then a model in it, like a website's scene.obj, is none of the fit check's business).
 * The printer: the project's selected build volume first, then the goal, then the "Printer:" line of printing.md,
 * then the readme (fitGate.js findPrinter).
 * @param {{ before?: Set<string>|null, written?: string[] }} [o]  before: modelStamps from before the round; models
 *   that differ are this round's work (only those can send the task back), as are models in `written` (the files the
 *   round wrote). Left out: every model counts as an older file.
 */
export async function measuredFit(project, deps, { before = null, written = [] } = {}) {
  if (!isPrintProject(project.kind, project.goal)) return null;
  const rows = await deps.files.list();
  const paths = rows.map(([p]) => p);
  // Selected project build volume, goal, or the printer the files named before the run (the person's) can send a task back.
  const printer = await activePrinter(project, deps, paths);
  // Raw bytes when the file system can give them (binary STL); else the text reader, which is fine for text STL and OBJ.
  const readBytes = deps.files.readBytes ? (p) => deps.files.readBytes(p) : (p) => deps.files.read(p);
  const fresh = new Set((written ?? []).filter((p) => FIT_FILES.test(p)));
  if (before) {
    for (const row of rows) {
      const p = row[0];
      if (!FIT_FILES.test(p) || fresh.has(p)) continue;
      if (!before.has(await modelStampFor(deps.files, row, readBytes))) fresh.add(p);
    }
  }
  return fitCheck(paths, readBytes, { printer, fresh, sizes: new Map(rows.map(([p, bytes]) => [p, bytes])) });
}

/**
 * The project's files as prompt text: every name, plus the text of text files up to a budget.
 * Files named in `about` (the task and its checks) get room first, then the smallest; they're sent A-Z.
 * Options (token savers for a task's seat, see workOn):
 *   tasks: the task numbers whose notes (notes/task-N-....md) matter here; other task notes aren't sent
 *   skipTeamLog: leave out notes/team-log.md (the prompt already carries the teammates' notes)
 *   current: the note paths of the current plan (planNotes); task notes left from earlier plans aren't sent
 * @returns {{ text: string, shown: Set<string> }}  shown = files whose whole text was included
 *   (an AI may only replace a file it was shown; see applyActions)
 */
export async function fileContext(files, budget = FILE_BUDGET, about = "", { tasks = null, skipTeamLog = false, current = null, knownKeys = [] } = {}) {
  // Files the task names get the full budget; every other file shares a small part of it,
  // so a one-file task doesn't send the whole project on every call (it costs the person tokens).
  const othersBudget = Math.min(OTHERS_BUDGET, budget);
  const rows = await files.list();
  const shown = new Set();
  if (!rows.length) return { text: "The project has no files yet.", shown };
  const lines = [`Files in the project (${rows.length}): ${rows.map(([p]) => p).join(", ")}`];
  const blocks = []; // [path, text block]: picked in priority order, sent in A-Z order (see below)
  let left = budget;
  let othersLeft = othersBudget;
  const own = (path) => path.startsWith("notes/") || /^(plan|readme|rules)\.md$/i.test(path); // the project's own notes, rules and plan
  // "Resume.pdf.txt" (the text of a dropped PDF or Word file) counts as named when "Resume.pdf" is.
  const base = (path) => path.replace(/\.(pdf|docx)\.txt$/i, ".$1");
  const mentioned = (path) => (own(path) || about.includes(path) || about.includes(path.split("/").pop()) || about.includes(base(path).split("/").pop()) ? 0 : 1);
  const partial = new Set(); // named files too big for what's left: their start is shown
  // Left out on purpose (not for lack of room): their text is already in the prompt, or is about other tasks.
  const leftOut = (path) => {
    if (path === RUN_AUDIT_FILE) return true; // deterministic audit trail for the person, never burns AI tokens
    if (skipTeamLog && path === TEAM_LOG) return true;
    const n = /^notes\/task-(\d+)(-[^/]*)?\.md$/i.exec(path); // notesPath(): notes/task-3-compare-prices.md
    // Another task's note, or an old plan's note for the same number (a new plan retitles task 1, so its note gets a new name).
    const unwanted = n && ((tasks && !tasks.has(Number(n[1]))) || (current && !current.has(path)));
    return Boolean(unwanted) && !about.includes(path) && !about.includes(path.split("/").pop());
  };
  for (const [path, bytes] of [...rows].sort((a, b) => mentioned(a[0]) - mentioned(b[0]) || a[1] - b[1])) {
    if (leftOut(path)) continue;
    const named = mentioned(path) === 0;
    if (!TEXT_FILE.test(path) || (!named && bytes > othersLeft)) continue;
    // A named file bigger than the room left (e.g. a long README.md) used to be skipped, so the Reviewer
    // saw none of it and failed every check, round after round. Now its start is shown instead.
    const cut = bytes > left;
    if (cut && left < 2000) continue;
    let text;
    try {
      text = await files.read(path);
    } catch {
      continue;
    }
    if (knownKeys?.length) {
      const clean = redactKnownKeys(text, knownKeys);
      if (clean.redacted) text = clean.text;
    }
    if (cut || text.length > left) {
      const part = text.slice(0, left);
      left = 0;
      partial.add(path);
      blocks.push([path, `\n--- ${path} (only the first ${part.length} of ${text.length} characters fit here) ---\n${part}`]);
      continue;
    }
    left -= text.length;
    if (!named) othersLeft -= text.length;
    shown.add(path);
    blocks.push([path, `\n--- ${path} ---\n${text}`]);
  }
  // Which files fit is decided above (named first, then the smallest). They're SENT in A-Z order, so
  // the prompt's start stays the same from round to round even when a file grows (providers that
  // reuse the start of a prompt, like DeepSeek and OpenAI, then charge less for it).
  blocks.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  for (const [, block] of blocks) lines.push(block);
  if (partial.size) lines.push(`\nShortened here: ${[...partial].join(", ")}. Judge what you can see; don't replace these whole files, because you've only seen their start.`);
  const hidden = rows.map(([p]) => p).filter((p) => !shown.has(p) && !partial.has(p) && !leftOut(p)); // left out on purpose isn't "no room"
  // The outline (outline.js, about 150 tokens): for the files NOT shown in full, their size and what they
  // hold at a glance, right under the file names, so a seat knows the whole layout without their text.
  const outlineRows = rows.filter(([p]) => hidden.includes(p) || partial.has(p)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const outlineRead = knownKeys?.length
    ? async (p) => redactKnownKeys(await files.read(p), knownKeys).text
    : (p) => files.read(p);
  const outline = outlineRows.length ? await projectOutline(outlineRows, outlineRead, (p) => TEXT_FILE.test(p)) : [];
  if (outline.length) lines.splice(1, 0, `Outline of the files not shown in full (size, and what they hold):\n${outline.join("\n")}`);
  if (hidden.length) lines.push(`\nNot shown here (no room left, or not text): ${hidden.join(", ")}. Don't replace these files: you haven't seen their text. If the task needs one, say so and the person can ask for it.`);
  return { text: lines.join("\n"), shown };
}

const seatFor = (project, role) => project.seats.find((s) => s.role === role);
const stamp = (deps) => (deps.now ? deps.now() : new Date()).toISOString();
let counter = 0;
const newId = () => `m${Date.now().toString(36)}${(counter++).toString(36)}`;

function say(project, deps, msg) {
  const m = { id: newId(), at: stamp(deps), ...msg };
  project.messages.push(m);
  deps.emit?.({ type: "message", message: m });
  return m;
}

async function saveNow(project, deps) {
  await deps.save(project);
  deps.emit?.({ type: "status", run: project.run });
}

/**
 * Pure: has the person said "go on" for this AI although its price is unknown? Per AI, so saying yes
 * for one doesn't let another unknown-price AI spend. (`unknownOk: true` is from runs saved before.)
 */
export function unknownPriceOk(run, modelId) {
  return run?.unknownOk === true || (run?.unknownOkModels ?? []).includes(modelId);
}

/** Remember that the person said "go on" for this unknown-price AI (this run only). */
export function approveUnknownPrice(run, modelId) {
  const list = run.unknownOkModels ?? [];
  if (!list.includes(modelId)) run.unknownOkModels = [...list, modelId];
}

/**
 * Check the cost guard before a call. Returns false (and pauses the run) when the call could go over the limit.
 */
async function canSpend(project, deps, modelId, prompt, kind) {
  const run = project.run;
  const price = callCost(modelId, prompt, kind, deps.priceOverrides?.() ?? {}); // the person's own prices (Settings) count too
  if (price === null && !unknownPriceOk(run, modelId)) {
    run.status = "paused";
    run.pausedFor = "price";
    run.pausedModel = modelId; // Continue approves this AI only, not every AI with an unknown price
    say(project, deps, { from: "app", kind: "note", text: `Paused: Roundtable doesn't know the price of ${deps.labelOf?.(modelId) ?? modelId}, so it can't keep this run under its limit. Press Continue to go on anyway (it won't ask again about this AI this run), or pick an AI with a known price.` });
    await saveNow(project, deps);
    return false;
  }
  const next = price ?? 0;
  if (!overLimit(run.spent, next, run.limit)) return true;
  run.status = "paused";
  run.pausedFor = "limit";
  const more = project.limit ?? DEFAULT_LIMIT;
  say(project, deps, { from: "app", kind: "note", text: `Paused: the next step could take this run past its limit of ${dollars(run.limit)} (spent so far: ${dollars(run.spent)}). Press Continue to allow another ${dollars(more)}, or leave it here. Nothing is lost.` });
  await saveNow(project, deps);
  return false;
}

/**
 * Before a one-off call (a message to one seat, a simple-mode answer): why it can't be sent, or "".
 * Unlike canSpend it never pauses the run, because these calls aren't part of a plan's run.
 * An AI with an unknown price is stopped once; sending again goes on (remembered for this run).
 */
export function oneOffBlocked(project, deps, modelId, promptText, kind) {
  const run = project.run;
  const price = callCost(modelId, promptText, kind, deps.priceOverrides?.() ?? {});
  if (price === null && !unknownPriceOk(run, modelId)) {
    approveUnknownPrice(run, modelId); // the person was told: a second send means "go on anyway"
    return `Not sent: Roundtable doesn't know the price of ${deps.labelOf?.(modelId) ?? modelId}, so it can't keep this project under its limit. Send it again to go on anyway (it won't ask again about this AI), add its price in Settings, or pick an AI with a known price.`;
  }
  // With no plan running, the project's limit as it is now counts (lowering it works at once). During a
  // plan's run, that run's own limit counts (Continue raises it), or the project's if it was raised since.
  const limit = run.plan ? Math.max(run.limit ?? 0, project.limit ?? DEFAULT_LIMIT) : project.limit ?? DEFAULT_LIMIT;
  if (!overLimit(run.spent, price ?? 0, limit)) return "";
  return `Not sent: this message could take the run past its limit of ${dollars(limit)} (spent so far: ${dollars(run.spent)}). Raise "Stop and ask past" on the Plan tab, then send it again.`;
}

/** Pure: a seat's instructions with the person's chosen Agent added (the seat keeps its job and limits). */
export function withAgent(system, agent) {
  return agent?.instructions ? `${system}\n\nYou work as the person's agent "${agent.name}". Its instructions: ${agent.instructions}` : system;
}

/**
 * The standing instructions for a subscription app working as the Builder in agent mode: its job,
 * its slice of the Brain (the person's rules, corrections and notes) and its Agent, like any other
 * seat. No ACTIONS_HOW (the app edits the files itself) and no look-up or learn tags (nothing reads
 * the app's answer for them).
 */
async function agentSystem(deps, seat, question) {
  const system = await seatSystem(ROLE_HOW.builder, { deps, seat, question, systemWithBrain, learn: false, lookups: false });
  return seat.agentId ? withAgent(system, deps.agent?.(seat.agentId)) : system;
}

function ensureRunQid(project) {
  if (!project?.run) return undefined;
  if (!project.run.qid) project.run.qid = `run-${project.folder || "proj"}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  return project.run.qid;
}

function newMsgQid(project) {
  return `msg-${project?.folder || "proj"}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

async function askSeat(project, deps, seat, { system, prompt, kind, round, qid } = {}) {
  // A seat can be given one of the person's Agents (its name and instructions), in Team mode too.
  if (seat.agentId) system = withAgent(system, deps.agent?.(seat.agentId));
  const activeTask = project.run?.plan?.tasks?.[project.run.taskIndex];
  const attempt = round ?? (activeTask && ["working", "review"].includes(activeTask.state) ? (activeTask.round ?? 0) + 1 : 1);
  const res = await deps.ask({ seat, modelId: seat.modelId, system, prompt, kind, qid: qid ?? ensureRunQid(project), round: attempt });
  const cost = countCall(project, seat.modelId, res); // also adds to the project's total and per-AI tokens
  project.run.spent += cost;
  return { text: String(res.text ?? ""), cost };
}

// ---------- Simple mode: one AI answers, in one conversation ----------
// For life projects (a trip, a move, a job search) a whole team is overkill. In simple mode
// the person talks to one AI in the project's conversation; it sees the goal, the
// conversation so far and the project's notes, and answers in ONE call. "Plan and run with
// the team" is still there for when the person wants tasks and checking.

/** Life projects start in simple mode; code projects with the team. */
export const SIMPLE_KINDS = new Set(["trip", "job", "move", "learn", "habit", "paperwork", "blank"]);
export const modeOf = (project) => project.mode ?? (SIMPLE_KINDS.has(project.kind) ? "simple" : "team");

/** About 4,000 tokens of earlier conversation; the newest is kept, long answers are shortened. */
export const SIMPLE_HISTORY_CHARS = 12000;
/** About 2,500 tokens of the project's notes and files per answer (smallest first; the newest notes are usually what matters). */
export const SIMPLE_FILES_CHARS = 10000;

const SIMPLE_HOW =
  "You are the person's helper for this project in the Roundtable app. Answer directly and completely in one go: no team, no tasks, no asking to see files (what the project has is below). Build on the conversation so far and the project's notes. Be concise (under about 300 words unless asked for more); put comparisons in a small table. Nobody can browse the web here: give clearly labeled estimates and say what to check before booking or buying.";

/** Pure: the conversation so far as text, newest kept, within the budget. */
export function conversationText(messages, budget = SIMPLE_HISTORY_CHARS) {
  const rows = [];
  let left = budget;
  for (const m of [...messages].reverse()) {
    if (!["chat", "answer", "goal", "answers"].includes(m.kind)) continue; // the team's work is in the notes files
    const who = m.from === "you" ? "Person" : m.seat ?? "Helper";
    const text = String(m.text ?? "").slice(0, 3000);
    if (text.length + 20 > left) break;
    left -= text.length + 20;
    rows.unshift(`${who}: ${text}`);
  }
  return rows.join("\n\n");
}

/** Who answers in simple mode: the AI picked for it (else the Lead's), named after the picked Agent. */
const helperSeat = (project, agent = null) => {
  const lead = seatFor(project, "lead");
  return {
    role: "researcher",
    name: agent?.name ?? "Helper",
    color: lead?.color ?? "#7aa7ff",
    modelId: project.simpleModelId ?? agent?.modelId ?? lead?.modelId ?? project.seats.find((s) => s.modelId)?.modelId ?? null,
  };
};

export async function simpleAnswer(project, deps, text) {
  const agent = deps.agent?.(project.simpleAgentId) ?? null; // { name, instructions, modelId } from Agents
  const seat = helperSeat(project, agent);
  const history = conversationText(project.messages);
  say(project, deps, { from: "you", kind: "chat", text });
  if (!seat.modelId) {
    say(project, deps, { from: "app", kind: "note", text: "Pick an AI under Who answers (on the left) first." });
    return saveNow(project, deps);
  }
  project.run ??= { status: "idle", plan: null, taskIndex: 0, spent: 0, limit: project.limit ?? DEFAULT_LIMIT, cap: project.cap ?? DEFAULT_CAP, results: [] };
  const knownKeys = deps.isLocal?.(seat.modelId) ? [] : (deps.knownKeys?.() ?? []);
  const { text: files } = await fileContext(deps.files, fileBudgetFor(SIMPLE_FILES_CHARS, seat.modelId, { localCtx: deps.localCtx?.(), isLocal: deps.isLocal?.(seat.modelId) }), text, { knownKeys });
  // What stays the same (project, goal, files) comes first and the growing conversation after it, so
  // providers that reuse the start of a prompt (DeepSeek, OpenAI) charge less on every next turn.
  const prompt = `Today is ${today()}.\nProject: ${project.name}\nGoal: ${project.goal || "(not written yet)"}\n\n${files}\n\n${history ? `The conversation so far:\n${history}\n\n` : ""}The person says: ${text}`;
  try {
    const base = agent?.instructions ? `${SIMPLE_HOW}\n\nYour role (from the person's Agents): ${agent.instructions}` : SIMPLE_HOW;
    // The person's rules and corrections (Brain) reach this helper too, like every seat.
    const system = await seatSystem(base, { deps, seat, question: `${project.name} ${project.goal}`, systemWithBrain, learn: false, lookups: false });
    // The spending limit counts here too (it never pauses the project: a simple answer isn't a plan's run).
    const blocked = oneOffBlocked(project, deps, seat.modelId, system + prompt, "chat");
    if (blocked) {
      say(project, deps, { from: "app", kind: "note", text: blocked });
      return saveNow(project, deps);
    }
    const { text: answer, cost } = await askSeat(project, deps, seat, { system, prompt, kind: "chat", round: 1, qid: newMsgQid(project) });
    say(project, deps, { from: "helper", seat: seat.name, modelId: seat.modelId, kind: "answer", text: answer || "(no answer)", cost });
  } catch (err) {
    say(project, deps, { from: "app", kind: "error", text: err?.message ?? String(err) });
  }
  return saveNow(project, deps);
}

/** Pure: a file name for saving an answer ("notes/3-trip-options.md" from its first heading or line). */
export function answerFileName(text, n = 1) {
  const first = String(text ?? "").split("\n").find((l) => l.trim()) ?? "answer";
  const slug = first.replace(/^#+\s*/, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "answer";
  return `notes/${n}-${slug}.md`;
}

// ---------- 1. Intake ----------

/**
 * The Lead reads the goal and either asks questions or writes a plan.
 * @param {string} [answers]  the person's answers to the Lead's questions
 */
export async function intake(project, deps, { answers = "" } = {}) {
  const lead = seatFor(project, "lead");
  if (!lead?.modelId) {
    say(project, deps, { from: "app", kind: "note", text: "Pick an AI for the Lead seat first (Your table, on the left)." });
    return saveNow(project, deps);
  }
  // A new plan starts a new run: its own spending and the project's limit and rounds
  // (set on the Plan tab). Continue after the limit paused this very planning step keeps
  // what was spent and allows one more limit's worth.
  const prev = project.run;
  const base = project.limit ?? DEFAULT_LIMIT;
  const continuing = prev?.status === "paused" && prev.pausedFor === "limit" && !prev.plan;
  const priceOk = prev?.status === "paused" && prev.pausedFor === "price" && !prev.plan; // Continue after "price unknown" while planning (only then; a new plan asks again)
  // AIs the person already said "go on" for (unknown price) while planning stay approved when the limit
  // pauses planning afterwards, so Continue doesn't ask about the same AI again.
  const okModels = continuing || priceOk ? [...(prev.unknownOkModels ?? []), ...(priceOk && prev.pausedModel ? [prev.pausedModel] : [])] : [];
  const okAll = (priceOk && !prev.pausedModel) || (continuing && prev.unknownOk === true); // runs saved before approvals were per AI
  project.run = {
    status: "planning",
    plan: null,
    taskIndex: 0,
    spent: continuing ? prev.spent : 0,
    limit: continuing ? prev.limit + base : base,
    cap: project.cap ?? DEFAULT_CAP,
    answers: answers || (prev?.status === "questions" || continuing ? prev?.answers : "") || "",
    results: [],
    ...(okModels.length ? { unknownOkModels: [...new Set(okModels)] } : {}),
    ...(okAll ? { unknownOk: true } : {}),
    // The printer the person named in printing.md or the readme (fitGate.js findPrinter), worked out again on every
    // new plan. teamPrinter: the printer the team itself last wrote there. When the files still name exactly that one,
    // it's the team's guess, not the person's; a different printer there means the person changed it.
    personPrinter: await (async () => {
      const now = await personPrinterAtStart(project, deps).catch(() => "");
      return now && now === prev?.teamPrinter ? (prev?.personPrinter ?? "") : now;
    })(),
    teamPrinter: prev?.teamPrinter ?? "",
  };
  const cap = project.run.cap;
  await saveNow(project, deps);
  if (!continuing) await clearTeamLog(project, deps); // a new plan starts a new log
  // The Lead's own rules (Train agents, "(Lead)") come with the notes. (Still the chat mode: planning a
  // life project can need the notes about the person.)
  const { notes = [] } = (await deps.notes?.(`${project.name} ${project.goal}`, { role: "lead" })) ?? {};
  if (notes.length) deps.emit?.({ type: "brain-beam", direction: "pull", seat: lead.name, role: "lead", path: notes[0].path, paths: notes.map((n) => n.path) }); // the Brain map shows the Lead reading, like every seat
  const working = project.seats.filter((s) => s.role !== "lead" && s.modelId);
  const files = (await deps.files.list()).map(([p]) => p);
  const nameOf = (k) => seatByKey(project.seats, k)?.name ?? k;
  const links = (project.links ?? []).map((l) => `${nameOf(l.a)} <-> ${nameOf(l.b)}`);
  const buildBoundary = buildBoundaryRule(await activePrinter(project, deps, files));
  const restrictions = restrictionsPrompt(project);
  const prompt = intakePrompt({ goal: project.goal, projectName: project.name, kind: project.kind, checks: project.checks, files, seats: working.map((s) => ({ ...s, title: deps.agent?.(s.agentId)?.name ? `${s.name}, working as ${deps.agent(s.agentId).name}` : s.name })), answers: project.run.answers, coach: Boolean(project.coach), noYou: Boolean(project.noYouTasks), links, wantChecks: Boolean(project.autopilot) && !project.checks?.length, buildBoundary, restrictions });
  const system = systemWithBrain(ROLE_HOW.lead, notes);
  if (!(await canSpend(project, deps, lead.modelId, system + prompt, "plan"))) return;
  let res;
  try {
    res = await askSeat(project, deps, lead, { system, prompt, kind: "plan" });
    // A plan that can't be read: ask once more (cheaper than the person pressing Plan again).
    if (!readJson(res.text) && (await canSpend(project, deps, lead.modelId, system + prompt, "plan"))) {
      const again = await askSeat(project, deps, lead, { system, prompt: `${prompt}\n\nYour last answer couldn't be read. Reply with the JSON only.`, kind: "plan" });
      res = { text: again.text, cost: res.cost + again.cost };
    }
    if (project.run.status === "paused") return saveNow(project, deps); // the retry hit the limit: Continue picks it up
  } catch (err) {
    project.run.status = "idle";
    say(project, deps, { from: "app", kind: "error", text: errorText(err) });
    return saveNow(project, deps);
  }
  const parsed = parseIntake(res.text, working.map((s) => seatKey(s)), notes.map((n) => n.path), { noYou: Boolean(project.noYouTasks) });
  if (parsed.error) {
    project.run.status = "idle";
    say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "error", text: parsed.error, cost: res.cost });
  } else if (parsed.questions) {
    project.run.status = "questions";
    say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "questions", text: `Before I plan, I need to know:\n${parsed.questions.map((q, i) => `${i + 1}. ${q}`).join("\n")}`, cost: res.cost });
  } else {
    project.run.plan = parsed;
    project.run.status = "ready";
    // Autopilot: the Lead writes the project's done checks, so "run to the end" has something to check.
    if (project.autopilot && !project.checks?.length && parsed.projectChecks) {
      project.checks = parsed.projectChecks;
      say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "note", text: `Autopilot: I wrote the project's done checks (change them on the Plan tab):\n${parsed.projectChecks.map((c) => `- ${c}`).join("\n")}` });
    }
    project.run.promptChars = Math.max(system.length + 6000, (await deps.files.list()).reduce((n, [, b]) => n + Math.min(b, 20000), 4000)); // the real prompt size, for every estimate
    project.run.estimate = estimateRun({ tasks: parsed.tasks, seats: project.seats, promptChars: project.run.promptChars, growthChars: 5000, cap, asks: Boolean(project.allowAsk), fixRound: Boolean(project.runToEnd), overrides: deps.priceOverrides?.() ?? {} });
    say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "plan", text: parsed.summary || "Here's the plan.", chips: parsed.notesUsed, cost: res.cost });
  }
  return saveNow(project, deps);
}

// ---------- 2-3. Running the tasks ----------

/**
 * Pure: $0 heads-ups when a task's checker uses the same AI as a seat whose work it judges (an AI tends to
 * go easy on its own work), including the second Builder in a comparison. Only a note: with one local
 * model it's the only choice. Returns { key, text } per pair, so a pair is noted once per plan.
 */
export function sameAiReviewNotes(project) {
  const out = new Map();
  for (const t of project.run?.plan?.tasks ?? []) {
    if (t.checker === "none") continue;
    const checker = seatByKey(project.seats, t.checker ?? "reviewer") ?? seatFor(project, "reviewer");
    const doers = [seatByKey(project.seats, t.seat) ?? seatFor(project, "builder"), t.compareWith ? seatByKey(project.seats, t.compareWith) : null];
    for (const doer of doers) {
      if (!doer?.modelId || !checker || doer.modelId !== checker.modelId) continue;
      const key = `${seatKey(checker)}|${seatKey(doer)}`;
      if (out.has(key)) continue;
      out.set(key, doer === checker
        ? `Heads up: the ${checker.name} checks its own work, so the check may go easy. For a stricter check, have another seat check it.`
        : `Heads up: the ${checker.name} and the ${doer.name} use the same AI, so the check may go easy on its own work. For a stricter check, give the ${checker.name} a different AI in the seating.`);
    }
  }
  return [...out].map(([key, text]) => ({ key, text }));
}

/** Press Run (or Continue after a pause, or Try again after a stop). */
export async function runPlan(project, deps) {
  const run = project.run;
  if (!run?.plan) return intake(project, deps); // paused while planning: Continue plans again
  if (run.status === "paused" && run.pausedFor === "limit") run.limit += project.limit ?? DEFAULT_LIMIT; // Continue: one more limit's worth
  if (run.pausedFor === "price") {
    // The person said go on with this AI whose price is unknown. (A run paused before this was per AI has no pausedModel.)
    if (run.pausedModel) approveUnknownPrice(run, run.pausedModel);
    else run.unknownOk = true;
  }
  if (run.status === "stuck" || run.pausedFor === "needs-you") {
    // Try again (or Continue after the person added what a seat asked for): a fresh set of rounds
    const t = run.plan.tasks[run.taskIndex];
    if (t) (t.round = 0), (t.state = "todo"), (t.asked = false), (t.lifelinesUsed = 0), (t.paidAsks = 0), (t.askReply = undefined), (t.lookedUp = undefined), (t.rescued = false), (t.exportNudged = false), (t.fitNoted = undefined), (t.gateFailed = false);
  }
  run.status = "running";
  run.pausedFor = undefined;
  // Checked on every Run/Continue, so seats changed mid-run or a fix round's tasks are noted too (each pair once).
  const noted = new Set(run.sameAiNoted ?? []);
  for (const n of sameAiReviewNotes(project).filter((x) => !noted.has(x.key))) {
    noted.add(n.key);
    say(project, deps, { from: "app", kind: "note", text: n.text });
  }
  run.sameAiNoted = [...noted];
  await saveNow(project, deps);
  while (run.taskIndex < run.plan.tasks.length) {
    if (deps.stopped?.()) return stopRun(project, deps);
    const task = run.plan.tasks[run.taskIndex];
    if (task.state === "passed") {
      run.taskIndex++;
      continue;
    }
    const outcome = await doTask(project, deps, task);
    if (outcome !== "passed") return; // paused, stuck, stopped or failed: already saved
    run.taskIndex++;
    await saveNow(project, deps);
  }
  return finish(project, deps);
}

/**
 * The person ticks their own task done. If the run was waiting on it, it carries on.
 * @param {string} [note]  what they did, kept with the task (the next seats see it)
 */
export async function markYoursDone(project, deps, n, note = "") {
  const task = project.run?.plan?.tasks.find((t) => t.n === n);
  if (!task || task.seat !== "you") return;
  task.state = "passed";
  project.run.results = [...(project.run.results ?? []).filter((r) => r.n !== n), { n, seat: "You", text: note.trim() || `Done: ${task.title}` }];
  say(project, deps, { from: "you", kind: "done", text: `Done: task ${n}, "${task.title}"${note.trim() ? `. ${note.trim()}` : ""}` });
  // Only carry on when this was the task the run waited on and the AIs are available (the Workspace).
  if (project.run.status === "waiting" && deps.ask && !project.run.plan.tasks.some((t) => t.state === "yours")) return runPlan(project, deps);
  return saveNow(project, deps);
}

async function stopRun(project, deps) {
  project.run.status = "stopped";
  say(project, deps, { from: "app", kind: "note", text: "Stopped. Press Continue to pick up where the table left off." });
  return saveNow(project, deps);
}

/** One task: work, then review, up to `cap` rounds. Returns "passed", "paused", "stuck", "stopped" or "failed". */
async function doTask(project, deps, task) {
  const run = project.run;
  if (task.seat === "you") {
    // The person's own task: the table waits until they tick it done (Plan tab or Today page).
    task.state = "yours";
    run.status = "waiting";
    say(project, deps, { from: "app", kind: "yours", task: task.n, text: `Your turn: task ${task.n}, "${task.title}"${task.due ? ` (due ${task.due})` : ""}. Tick it done when it's finished, and the table carries on.${task.checks.length ? `\nDone when: ${task.checks.join("; ")}` : ""}` });
    await saveNow(project, deps);
    return "waiting";
  }
  const seat = seatByKey(project.seats, task.seat) ?? seatFor(project, "builder");
  const reviewer = task.checker === "none" ? null : seatByKey(project.seats, task.checker ?? "reviewer") ?? seatFor(project, "reviewer");
  if (!seat?.modelId) return blocked(project, deps, `Task ${task.n} needs an AI in the ${seat?.name ?? task.seat} seat. Pick one under Your table, then press Continue.`);
  if (seat.role === "builder" && !deps.canEdit(seat.modelId)) {
    return blocked(project, deps, `The AI in the Builder seat (${deps.labelOf?.(seat.modelId) ?? seat.modelId}) can't change files (its badge says "Chat only"). Pick a bigger or cloud AI for the Builder, then press Continue.`);
  }
  if (task.compareWith && reviewer?.modelId) {
    const outcome = await compareBuilders(project, deps, task, seat, reviewer);
    if (outcome !== "continue") return outcome;
    return doTask(project, deps, task); // the winner carries on (only if the checks didn't all pass)
  }
  // Stopped or closed while the Reviewer was about to check: the work is saved, so it isn't bought again.
  let resumed = task.reviewPending ? (run.results ?? []).find((r) => r.n === task.n) : null;
  const breaker = createCircuitBreaker();
  while (task.round < run.cap) {
    if (deps.stopped?.()) {
      await stopRun(project, deps);
      return "stopped";
    }
    // Work
    task.state = resumed ? "review" : "working";
    deps.emit?.({ type: "task", task });
    // A 3D print reviewed by a checker: note the model files first, to tell which ones this round wrote or changed.
    const printCheck = Boolean(reviewer?.modelId) && isPrintProject(project.kind, project.goal);
    const modelsBefore = printCheck && !resumed ? await modelStamps(deps.files).catch(() => null) : null;
    const work = resumed ? { status: "done", text: resumed.text, changed: true, answer: resumed.text, note: resumed.note, handoff: resumed.handoff } : await workOn(project, deps, seat, task, { breaker });
    resumed = null;
    if (work.status !== "done") return work.status;
    if (work.breakerTripped) {
      run.status = "paused";
      run.pausedFor = "error";
      say(project, deps, { from: "app", kind: "error", task: task.n, text: work.breakerTripped });
      await writeRunAudit(project, deps);
      await saveNow(project, deps);
      return "paused";
    }
    // Free patch-integrity check ($0, no AI): if a Builder's edit missed completely or a file block was cut off
    // and no valid file change landed, send it straight back to the Builder instead of paying the Reviewer.
    if (reviewer?.modelId && seat.role === "builder" && work.actionFailures?.length && !work.changed) {
      task.round++;
      task.gateFailed = "patch";
      task.feedback = `Your file changes didn't apply:\n${work.actionFailures.map((x) => `- ${x}`).join("\n")}\nFix the block format or quote the exact text from the file and try again.`;
      task.lessonFrom ??= task.feedback;
      say(project, deps, { from: "app", kind: "note", task: task.n, text: `Free check before review (no AI, $0): the ${seat.name}'s file changes didn't apply, so task ${task.n} went straight back instead of paying the ${reviewer.name} (round ${task.round} of ${run.cap}).` });
      await saveNow(project, deps);
      continue;
    }
    // Free syntax check (syntaxGate.js, $0, no AI): a .js/.json/.html/.scad file the Builder just wrote that is
    // plainly broken goes straight back to it with the exact line, instead of paying a Reviewer to find it.
    // It counts as a round, so a Builder that can't fix it still stops after `cap` rounds.
    if (reviewer?.modelId && work.written?.length) {
      const problems = await syntaxProblems(work.written, (p) => deps.files.read(p));
      if (problems.length) {
        task.round++;
        task.gateFailed = true;
        task.feedback = `The free syntax check found broken code (fix it first):\n${gateFeedback(problems)}`;
        task.lessonFrom ??= task.feedback;
        say(project, deps, { from: "app", kind: "note", task: task.n, text: `Free check before review (no AI, $0): ${problems.length === 1 ? "a file has" : `${problems.length} files have`} broken code, so task ${task.n} went straight back to the ${seat.name} instead of paying the ${reviewer.name} (round ${task.round} of ${run.cap}).\n${gateFeedback(problems)}` });
        await saveNow(project, deps);
        continue;
      }
    }
    // Free fit check (fitGate.js, $0, no AI), in 3D print projects only: Roundtable measures the project's .stl/.obj
    // files itself and checks them against the printer the project names (printable area, height and blocked areas,
    // with a safety margin). A model this round made that can't fit goes straight back to the Builder with the
    // measured numbers; otherwise the Reviewer gets those numbers, so it never judges "fits the bed" from the docs.
    let fitText = "";
    if (printCheck) {
      let fit;
      try {
        fit = await measuredFit(project, deps, { before: modelsBefore, written: work.written });
      } catch (err) {
        fit = { error: String(err?.message ?? err) }; // the Reviewer is told there's no measured result, so it can't pass from the docs
      }
      const failing = Boolean(fit?.printer?.trusted) && (fit.models ?? []).some((m) => !m.fit.fits);
      // The Builder changed nothing and only asked for something: the person is needed, not another paid round on an old model.
      if (failing && seat.role === "builder" && !work.changed && (!work.answer?.trim() || asksForSomething(work.answer))) {
        task.reviewPending = false;
        return needsPerson(project, deps, task, seat, work.answer);
      }
      // The Builder changed the .scad model but no STL changed: the file the check measures is out of date. Sent back
      // once per task for free ("export it again"); skipped when the person just rejected running the export command,
      // and never sent round and round.
      const scadChanged = (work.written ?? []).some((p) => /\.scad$/i.test(p));
      const modelChanged = (fit?.changed ?? []).length > 0;
      if (fit && !fit.error && seat.role === "builder" && scadChanged && !modelChanged && !work.rejectedRun && !task.exportNudged) {
        task.exportNudged = true;
        task.round++;
        task.gateFailed = "export";
        task.reviewPending = false;
        const stl = (fit.models ?? []).find((m) => /\.stl$/i.test(m.path))?.path ?? "model.stl";
        const scadFile = (work.written ?? []).find((p) => /\.scad$/i.test(p));
        const failedScad = (work.failedRuns ?? []).find((r) => /^openscad\b/i.test(r.command));
        if (failedScad) {
          task.feedback = `Running "${failedScad.command}" failed (exit code ${failedScad.code}):\n${shorten(failedScad.output || "no error text", 900)}\nFix ${scadFile} so OpenSCAD compiles cleanly, then run "${failedScad.command}" again.`;
          say(project, deps, { from: "app", kind: "note", task: task.n, text: `Free fit check before review (no AI, $0): OpenSCAD failed to export ${stl} (exit code ${failedScad.code}), so task ${task.n} went back to the ${seat.name} with the compiler error (round ${task.round} of ${run.cap}).` });
        } else {
          task.feedback = `You changed the .scad model, but the STL wasn't exported again, so the free fit check would measure an old file. Export the STL again (openscad -o ${stl} ${scadFile}).`;
          say(project, deps, { from: "app", kind: "note", task: task.n, text: `Free fit check before review (no AI, $0): the .scad model changed but the STL didn't, so task ${task.n} went back to the ${seat.name} once to export it again (round ${task.round} of ${run.cap}).` });
        }
        await saveNow(project, deps);
        continue;
      }
      if (fit?.sendBack && seat.role === "builder") {
        task.round++;
        task.gateFailed = "fit";
        task.reviewPending = false; // like the other send-backs: this round's work is redone, not reviewed
        task.feedback = fitFeedback(fit);
        task.lessonFrom ??= task.feedback;
        say(project, deps, { from: "app", kind: "note", task: task.n, text: `Free fit check before review (no AI, $0): the model doesn't fit the printer, so task ${task.n} went straight back to the ${seat.name} instead of paying the ${reviewer.name} (round ${task.round} of ${run.cap}).
${task.feedback}` });
        await saveNow(project, deps);
        continue;
      }
      const runNote = fitRunNote(fit);
      if (runNote && runNote !== task.fitNoted) {
        task.fitNoted = runNote; // said once, not again every round
        say(project, deps, { from: "app", kind: "note", task: task.n, text: runNote });
      }
      // The team wrote printing.md or the readme this round: note the printer it named there (see intake: personPrinter).
      if (fit?.printer?.named && fit.printer.from !== "goal" && (work.written ?? []).some((p) => /^(printing\.md|readme(\.md|\.txt)?)$/i.test(p))) run.teamPrinter = fit.printer.bed.id;
      fitText = fitFacts(fit);
    }
    task.gateFailed = false;
    // A Builder that answered nothing and changed no file: nothing to review, so the Reviewer isn't paid. Like an
    // empty answer after review (below): the Lead may retry it once with a clearer instruction, else the person is asked.
    if (reviewer?.modelId && seat.role === "builder" && !work.changed && !work.answer?.trim()) {
      task.round++;
      task.feedback = "Your last answer was empty and changed no file. Do the task now: change the files with the blocks described above.";
      const r = await leadRescue(project, deps, task, "the worker answered nothing and changed no file", work.answer);
      if (r === "paused") return "paused";
      if (r === "retry") return doTask(project, deps, task);
      return needsPerson(project, deps, task, seat, work.answer);
    }
    // Review
    if (!reviewer?.modelId) {
      task.state = "passed";
      await learnFrom(project, deps, seat, task);
      say(project, deps, { from: "app", kind: "note", text: `Task ${task.n} done. (${task.checker === "none" ? "The plan has no checker for it" : "Its checker's seat has no AI"}, so it wasn't checked.)` });
      return "passed";
    }
    task.state = "review";
    task.reviewPending = true; // the work is saved; if the run stops before the verdict, Continue reviews it instead of redoing it
    await saveNow(project, deps);
    deps.emit?.({ type: "task", task });
    const reviewTasks = new Set([...(task.uses ?? []), task.n]);
    const revBudget = fileBudgetFor(FILE_BUDGET, reviewer.modelId, { localCtx: deps.localCtx?.(), isLocal: deps.isLocal?.(reviewer.modelId) });
    const revKnownKeys = deps.isLocal?.(reviewer.modelId) ? [] : (deps.knownKeys?.() ?? []);
    const { text: files, shown } = await fileContext(deps.files, revBudget, `${task.title} ${task.checks.join(" ")} ${work.text}`, { tasks: reviewTasks, skipTeamLog: true, current: planNotes(project), knownKeys: revKnownKeys });
    // A Researcher's whole answer is in its note, which the Reviewer sees below: don't send it twice.
    const note = shownNote(work.note, shown);
    const notes = pendingNotes(project, reviewer);
    // A Builder's files are shown to the Reviewer, so its long explanation is clipped (it'd be paid for twice).
    const said = note ? `Its whole result is saved in ${note} (shown below).` : seat.role === "builder" ? clip(work.text, WORKER_TEXT_CHARS) : work.text;
    const prompt = reviewPrompt({ goal: project.goal, task, files, workerText: said, workerHandoff: work.handoff, fitFacts: fitText, restrictions: restrictionsPrompt(project) }) + notes.text;
    // The Reviewer gets the person's rules ("(Reviewer)" and "(Every agent)"), corrections and its Brain slice
    // too; before, it judged with none of them and passed work that broke a rule. The question stays the same
    // every round, so the instructions do too (cheaper on rounds 2 and 3).
    const reviewSystem = await seatSystem(ROLE_HOW.reviewer, { deps, seat: reviewer, question: `${project.name} ${project.goal} ${task.title}`, systemWithBrain, learn: false, lookups: false });
    if (!(await canSpend(project, deps, reviewer.modelId, reviewSystem + prompt, "review"))) return "paused";
    let res;
    try {
      res = await askSeat(project, deps, reviewer, { system: reviewSystem, prompt, kind: "review" });
      // An answer that can't be read would fail every check and cost a whole Builder round: ask once more first.
      if (!readJson(res.text)?.checks && (await canSpend(project, deps, reviewer.modelId, reviewSystem + prompt, "review"))) {
        const again = await askSeat(project, deps, reviewer, { system: reviewSystem, prompt: `${prompt}\n\nYour last answer couldn't be read. Reply with the JSON only.`, kind: "review" });
        res = { text: again.text, cost: res.cost + again.cost };
      }
    } catch (err) {
      return failed(project, deps, err);
    }
    if (run.status === "paused") return "paused";
    notes.markRead();
    const verdict = parseReview(res.text, task);
    task.reviewPending = false;
    if (verdict.handoff) {
      // The Reviewer's caveat goes to the later tasks with the worker's own note.
      const r = (run.results ?? []).find((x) => x.n === task.n);
      if (r) r.reviewNote = verdict.handoff;
    }
    task.round++;
    task.lastReview = verdict.checks;
    const roundText = `round ${task.round} of ${run.cap}`;
    say(project, deps, { from: "reviewer", seat: reviewer.name, modelId: reviewer.modelId, kind: "review", task: task.n, round: task.round, checks: verdict.checks, text: verdict.pass ? `Task ${task.n} passes every check (${roundText}). ${verdict.summary}`.trim() : `Task ${task.n}: ${verdict.failing.length} of ${task.checks.length} ${task.checks.length === 1 ? "check fails" : "checks fail"} (${roundText}). ${verdict.summary}`.trim(), cost: res.cost });
    if (verdict.pass) {
      task.state = "passed";
      task.feedback = undefined;
      await learnFrom(project, deps, seat, task);
      // It passed only after being sent back: offer the lesson (one click sends it to Brain suggestions).
      if (task.lessonFrom) offerLesson(project, deps, task, "passed");
      deps.emit?.({ type: "task", task });
      return "passed";
    }
    task.feedback = verdict.checks.filter((c) => !c.pass).map((c) => `- ${c.check}${c.why ? `: ${c.why}` : ""}`).join("\n");
    task.lessonFrom ??= task.feedback; // what the Reviewer caught first: the lesson, if the task passes later
    // The seat changed nothing and only asked for something (or said nothing): another round
    // would cost money and end the same way, so stop and ask the person (KNOWN_ISSUES #4).
    if (!work.changed && (!work.answer.trim() || asksForSomething(work.answer))) {
      const r = await leadRescue(project, deps, task, "the worker changed nothing and asked for something instead", work.answer);
      if (r === "paused") return "paused";
      if (r === "retry") return doTask(project, deps, task);
      return needsPerson(project, deps, task, seat, work.answer);
    }
    // The Reviewer keeps saying it can't see the work (not that the work is wrong): two rounds of
    // that and the run stops, instead of paying for rounds that can't end differently.
    task.cantSee = reviewerCantSee([verdict.summary, ...verdict.checks.map((c) => c.why ?? "")].join(" ")) ? (task.cantSee ?? 0) + 1 : 0; // the Reviewer's own words, not the check text
    if (task.cantSee >= 2) {
      const r = await leadRescue(project, deps, task, "the checker says twice it can't see the work");
      if (r === "paused") return "paused";
      if (r === "retry") return doTask(project, deps, task);
      task.cantSee = 0;
      task.state = "needs-you";
      run.status = "paused";
      run.pausedFor = "needs-you";
      say(project, deps, { from: "app", kind: "stuck", task: task.n, text: `The ${reviewer.name} said twice that it can't see the work for task ${task.n} ("${shorten(verdict.summary || task.feedback, 200)}"), so the run stopped instead of paying for more rounds. Check that the file is in the project (Files tab), or pick another AI for the ${reviewer.name}, then press Continue.` });
      deps.emit?.({ type: "task", task });
      await saveNow(project, deps);
      return "paused";
    }
    await saveNow(project, deps);
  }
  {
    const r = await leadRescue(project, deps, task, `it still fails after ${run.cap} rounds`);
    if (r === "paused") return "paused";
    if (r === "retry") return doTask(project, deps, task);
  }
  task.state = "failed";
  run.status = "stuck";
  // The last round's failures; when only the free syntax check failed (no Reviewer verdict), say that instead.
  const failing = task.gateFailed === "export" ? ["the STL wasn't exported again after the .scad model changed (openscad -o model.stl model.scad)"] : task.gateFailed === "fit" ? ["the model doesn't fit the printer (see the free fit check above): change the model and export the STL again after the change, or, if the printer is wrong, name your printer in the goal or on the \"Printer\" line of printing.md"] : task.gateFailed ? ["the code has syntax errors (see the free check above)"] : (task.lastReview ?? []).filter((c) => !c.pass).map((c) => c.check);
  offerLesson(project, deps, task, "stuck"); // before the stuck message, so "what's failing" stays the last word
  say(project, deps, { from: "app", kind: "stuck", text: stuckMessage(task, failing, run.cap) });
  await writeRunAudit(project, deps);
  await saveNow(project, deps);
  return "stuck";
}

/**
 * A lesson from a hard task (failureCoach.js), shown as a message with "Suggest for learnings" and
 * "Suggest for corrections.md" buttons. Nothing is written here: a click sends it to Brain suggestions,
 * and it's saved only when the person approves it there. Free (no AI call).
 */
function offerLesson(project, deps, task, outcome) {
  const draft = lessonDraft(task, { project: project.name, date: today(deps.now ? deps.now() : new Date()), outcome, firstFeedback: outcome === "passed" ? task.lessonFrom : task.feedback });
  task.lessonFrom = undefined;
  if (!draft) return;
  say(project, deps, { from: "app", kind: "lesson", task: task.n, text: `${draft.summary} Keep the lesson for next time? It goes to Brain suggestions and is saved only when you approve it there.`, lesson: { learning: draft.learning, correction: draft.correction } });
}

/**
 * The Lead steps in once per task before the person is bothered (owner: "the team handles it"): it may
 * retry with a clearer instruction, give the task to another seat, rewrite checks that can't be met,
 * or say the person really is needed. Returns "retry", "paused", or null (ask the person).
 */
async function leadRescue(project, deps, task, why, workerAnswer = "") {
  const lead = seatFor(project, "lead");
  if (!lead?.modelId || task.rescued) return null;
  const current = seatByKey(project.seats, task.seat);
  // Only seats with the same job, and not the task's checker (a Researcher can't build files; nobody checks their own work).
  const doers = project.seats.filter((s) => s.modelId && s.role === (current?.role ?? "builder") && seatKey(s) !== (task.checker ?? "reviewer"));
  const restrictions = restrictionsPrompt(project);
  const prompt = `You lead the team. Task ${task.n} ("${task.title}") is stuck: ${why}
The person's request: ${shorten(project.goal, 600)}
Done checks now:
${task.checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}
${restrictions ? `\n${restrictions}\n` : ""}${task.feedback ? `What the checker said:\n${task.feedback}\n` : ""}${workerAnswer ? `What the worker said: ${shorten(workerAnswer, 600)}\n` : ""}Seats that can do tasks: ${doers.map((s) => `${seatKey(s)} (${s.name})`).join(", ")}

The person is the boss and shouldn't have to step in if the team can fix this. Pick ONE:
- "retry": same seat, with a clearer instruction in "note"
- "reassign": give it to another seat ("seat" = its key)
- "rewrite": the checks can't be met as written (e.g. they need the web); give better ones in "checks": the full list, with only the checks that can't be met replaced and the rest kept word for word; never drop or lower a number or requirement the person asked for${task.gateFailed === "fit" ? " (NEVER use rewrite to waive or weaken a printer build-volume limit: the printer's physical build plate is a hard boundary that the model itself must be resized, reshaped, or split to fit)" : ""}
- "person": only if it truly can't be done without the person
Answer with JSON only: {"action": "retry", "seat": "", "checks": [], "note": "one short instruction"}`;
  // The Lead steps in with its rules, corrections and Brain slice (before, it had none of them).
  const system = await seatSystem(ROLE_HOW.lead, { deps, seat: lead, question: `${project.name} ${project.goal} ${task.title}`, systemWithBrain, learn: false, lookups: false });
  if (!(await canSpend(project, deps, lead.modelId, system + prompt, "plan"))) return "paused";
  task.rescued = true; // only now: a pause above leaves the rescue for Continue
  let data;
  try {
    const res = await askSeat(project, deps, lead, { system, prompt, kind: "plan" });
    data = readJson(res.text) ?? {};
    const action = String(data.action ?? "").toLowerCase();
    if (!["retry", "reassign", "rewrite"].includes(action)) {
      say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "note", task: task.n, text: `I looked at task ${task.n}, and I think you're needed for it.${data.note ? ` ${shorten(data.note, 300)}` : ""}`, cost: res.cost });
      return null;
    }
    const to = doers.find((s) => seatKey(s) === String(data.seat ?? "").toLowerCase());
    if (action === "reassign" && to) task.seat = seatKey(to);
    const checks = (Array.isArray(data.checks) ? data.checks : []).map((c) => shorten(c, 200)).filter(Boolean).slice(0, 5);
    const rewritten = action === "rewrite" && checks.length > 0;
    if (rewritten) task.checks = checks;
    // The Lead's note is ADDED to what the checker said (before, it replaced the list of failing checks).
    // Only rewritten checks start clean: the old failures and passes were about checks that are gone.
    const leadNote = data.note ? `The Lead says: ${shorten(data.note, 300)}` : "";
    task.feedback = [rewritten ? "" : task.feedback, leadNote].filter(Boolean).join("\n") || undefined;
    task.round = 0;
    task.state = "todo";
    task.cantSee = 0;
    if (rewritten) task.lastReview = undefined; // else kept, so "these checks already pass" still reaches the worker
    const did = action === "reassign" && to ? `the ${to.name} takes it over` : action === "rewrite" && checks.length ? `the checks were rewritten so they can be met: ${checks.join("; ")}` : "trying again with a clearer instruction";
    say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "note", task: task.n, text: `I stepped in on task ${task.n}: ${did}.${data.note ? ` ${shorten(data.note, 300)}` : ""}`, cost: res.cost });
    await saveNow(project, deps);
    return "retry";
  } catch {
    return null; // the Lead couldn't help: the person is asked as before
  }
}

/** Where a Builder's attempt goes in a comparison. */
export const attemptFolder = (seat) => `attempts/${seatKey(seat)}/`;

/** What the checker is asked in a comparison. */
export function comparePrompt({ goal, task, files, a, b, restrictions = "", fitFacts = "" }) {
  return `Two Builders did the same task, each in its own folder. Check both against the done checks and pick the better one.
Today is ${today()}. Nobody can browse the web; judge what is in the files.

Goal of the project: ${goal}${restrictions ? `\n\n${restrictions}` : ""}
Task ${task.n}: ${task.title}
Done checks:
${task.checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}${fitFacts ? `\n\n${REVIEW_FIT_RULE}\n${fitFacts}` : ""}

Attempt A: files in ${a.dir}
Attempt B: files in ${b.dir}

${files}

Answer with JSON only:
{"why": "one or two sentences comparing them", "winner": "A" or "B", "checks": [{"why": "for the WINNER, one per check", "pass": true}], "summary": "one sentence"}`;
}

/** Pure: read the comparison answer. Unreadable = attempt A (a random one of the two) wins with every check failing, so nothing slips through. */
export function parseCompare(text, task) {
  const data = readJson(text);
  const winner = String(data?.winner ?? "").trim().toUpperCase() === "B" ? "B" : "A";
  const review = parseReview(JSON.stringify({ checks: data?.checks ?? [], summary: data?.summary ?? "" }), task);
  return { winner, why: shorten(String(data?.why ?? ""), 400), ...review };
}

/**
 * Two Builders, one task: each works in its own folder, the checker picks the better
 * attempt, and the winner's files are copied to the project (the attempts folders stay,
 * so the person can look at both). Returns "passed", "continue" (the winner fixes the
 * failing checks in the normal rounds), or a stop status.
 */
async function compareBuilders(project, deps, task, seatA, reviewer) {
  const seatB = seatByKey(project.seats, task.compareWith);
  if (!seatB?.modelId || seatB === seatA) {
    task.compareWith = undefined;
    return "continue";
  }
  const pair = [seatA, seatB];
  // Which attempt is "A" is random, so the checker can't simply favour the first one it reads. The folders are
  // neutral (attempts/1/ is A, attempts/2/ is B), so A's files are also sent first and no seat name shows.
  const order = (deps.random ?? Math.random)() < 0.5 ? [0, 1] : [1, 0];
  const dirs = order[0] === 0 ? ["attempts/1/", "attempts/2/"] : ["attempts/2/", "attempts/1/"]; // dirs[i] is pair[i]'s
  // Clear any leftover files from an earlier comparison so stale attempts never bleed into this one or overwrite root files.
  if (deps.files.remove) {
    for (const [p] of await deps.files.list()) {
      if (dirs.some((d) => p.startsWith(d))) await deps.files.remove(p).catch(() => {});
    }
  }
  const results = [];
  for (const [i, seat] of pair.entries()) {
    if (deps.stopped?.()) return (await stopRun(project, deps), "stopped");
    task.state = "working";
    deps.emit?.({ type: "task", task });
    const breaker = createCircuitBreaker();
    const work = await workOn(project, deps, seat, task, { attemptDir: dirs[i], breaker });
    if (work.status !== "done") return work.status;
    if (work.breakerTripped) {
      project.run.status = "paused";
      project.run.pausedFor = "error";
      say(project, deps, { from: "app", kind: "error", task: task.n, text: work.breakerTripped });
      await writeRunAudit(project, deps);
      await saveNow(project, deps);
      return "paused";
    }
    results.push(work);
  }
  task.state = "review";
  deps.emit?.({ type: "task", task });
  const cmpBudget = fileBudgetFor(BUILDER_BUDGET, reviewer.modelId, { localCtx: deps.localCtx?.(), isLocal: deps.isLocal?.(reviewer.modelId) });
  const cmpKnownKeys = deps.isLocal?.(reviewer.modelId) ? [] : (deps.knownKeys?.() ?? []);
  const files = (await fileContext(deps.files, cmpBudget, `${dirs.join(" ")} ${(await deps.files.list()).map(([p]) => p).filter((p) => dirs.some((d) => p.startsWith(d))).join(" ")}`, { knownKeys: cmpKnownKeys })).text;
  let cmpFit = "";
  if (isPrintProject(project.kind, project.goal)) {
    try {
      cmpFit = fitFacts(await measuredFit(project, deps));
    } catch (err) {
      cmpFit = fitFacts({ error: String(err?.message ?? err) });
    }
  }
  const prompt = comparePrompt({ goal: project.goal, task, files, a: { dir: dirs[order[0]] }, b: { dir: dirs[order[1]] }, restrictions: restrictionsPrompt(project), fitFacts: cmpFit });
  const system = await seatSystem(ROLE_HOW.reviewer, { deps, seat: reviewer, question: `${project.name} ${project.goal} ${task.title}`, systemWithBrain, learn: false, lookups: false });
  if (!(await canSpend(project, deps, reviewer.modelId, system + prompt, "review"))) return "paused";
  let res;
  try {
    res = await askSeat(project, deps, reviewer, { system, prompt, kind: "review" });
  } catch (err) {
    return failed(project, deps, err);
  }
  const verdict = parseCompare(res.text, task);
  const winIndex = order[verdict.winner === "B" ? 1 : 0];
  const winner = pair[winIndex];
  const winDir = dirs[winIndex];
  // Copy the winner's files to the project through applyActions (checkpointed, locked-file checked, askWrites gated, and tracked in run.made).
  const theirs = (await deps.files.list()).map(([p]) => p).filter((p) => p.startsWith(winDir));
  const copies = [];
  const copyNotes = [];
  for (const path of theirs) {
    const dest = path.slice(winDir.length);
    if (!TEXT_FILE.test(path)) {
      if (deps.files.readBytes && deps.files.writeBytes) {
        try {
          copies.push({ type: "writeBytes", path: dest, data: asByteArray(await deps.files.readBytes(path)) });
        } catch {
          copyNotes.push(`Couldn't read binary file ${path} to copy to ${dest}.`);
        }
      }
      continue;
    }
    try {
      copies.push({ type: "write", path: dest, text: await deps.files.read(path) });
    } catch {
      copyNotes.push(`Couldn't read ${path} as text to copy to ${dest}.`);
    }
  }
  const lines = [...(copies.length ? await applyActions(project, deps, copies, `${winner.name} won task ${task.n}`, winner.name) : []), ...copyNotes];
  // What later tasks and the Lead's summary read: the WINNER's work, now in the project itself.
  const win = results[winIndex] ?? {};
  // The winner's note for the team goes on with its result (before, it was lost here).
  project.run.results = [...(project.run.results ?? []).filter((r) => r.n !== task.n), { n: task.n, seat: winner.name, text: `${winner.name} won the comparison; its files were copied to the project (${copies.map((c) => c.path).join(", ") || "none"}). ${win.text ?? ""}`.slice(0, 1500), ...(win.handoff ? { handoff: win.handoff } : {}) }];
  task.round++;
  task.lastReview = verdict.checks;
  task.seat = seatKey(winner); // the winner owns the task from here
  task.compareWith = undefined;
  say(project, deps, {
    from: "reviewer",
    seat: reviewer.name,
    modelId: reviewer.modelId,
    kind: "review",
    task: task.n,
    round: task.round,
    checks: verdict.checks,
    text: `Comparison for task ${task.n}: ${winner.name} wins (Attempt A was the ${pair[order[0]].name}, B the ${pair[order[1]].name}). ${verdict.why} Its files were copied to the project; both attempts stay in attempts/.${lines.length ? `\n${lines.join("\n")}` : ""}`.trim(),
    cost: res.cost,
  });
  if (verdict.pass) {
    task.state = "passed";
    task.learned = undefined; // two Builders ran: whose learnings are kept is unclear, so neither is saved
    deps.emit?.({ type: "task", task });
    await saveNow(project, deps);
    return "passed";
  }
  task.feedback = verdict.checks.filter((c) => !c.pass).map((c) => `- ${c.check}${c.why ? `: ${c.why}` : ""}`).join("\n");
  await saveNow(project, deps);
  return "continue";
}

async function blocked(project, deps, text) {
  project.run.status = "paused";
  project.run.pausedFor = "seat";
  say(project, deps, { from: "app", kind: "note", text });
  await saveNow(project, deps);
  return "paused";
}

async function failed(project, deps, err) {
  if (deps.stopped?.()) {
    await stopRun(project, deps); // Stop ended the AI's answer: not an error
    return "stopped";
  }
  project.run.status = "paused";
  project.run.pausedFor = "error";
  say(project, deps, { from: "app", kind: "error", text: `${errorText(err)} The run is paused; press Continue to try this step again.` });
  await saveNow(project, deps);
  return "failed";
}

// Phrases a seat uses when it can't go on without the person: it asks to see something,
// or says it can't do this kind of task. A regular expression (/.../i) matches text
// patterns; "i" makes it ignore upper/lower case, and \b marks the edge of a word.
// Requests: the seat asks the person for something it needs.
const ASKS = [
  /\b(please|could you|can you|would you)\s+(please\s+)?(share|send|provide|upload|paste|attach|show)\b/i,
  /\bi\s+(would\s+)?need\s+(to\s+see|access|you\s+to)\b/i,
  /\bwithout\s+(seeing|access\s+to|the\s+file)\b/i,
];
// A "can't" only counts when the answer OPENS with it (after an optional "Sorry,"), is short,
// and doesn't go on to deliver work. "I can't check live prices" inside a real answer is a hedge.
// ^ means "at the very start of the text"; \s+ is one or more spaces.
const CANT = /^(sorry[,.!]?\s*|unfortunately[,]?\s*)?(i\s+(can't|cannot|can\s+not|don't\s+have\s+access)|i'm\s+(unable|not\s+able)|i\s+am\s+(unable|not\s+able))\b/i;
const DELIVERS = /\b(here\s+(is|are)|here's|below|but\s+here)\b|\|/i; // "here is a table...", a markdown table
/** Answers longer than this are real work, even if they ask something at the end. */
const ASK_MAX = 1200;
/** A "can't" answer longer than this is more than a refusal. */
const CANT_MAX = 400;

/** Pure: true when a seat's answer is mainly a request (to see a file, for access) or a "can't". */
export function asksForSomething(text) {
  const t = String(text ?? "").trim().replace(/[‘’]/g, "'"); // curly apostrophes (I can’t) count as straight ones
  if (!t || t.length > ASK_MAX) return false;
  return ASKS.some((re) => re.test(t)) || (t.length <= CANT_MAX && CANT.test(t) && !DELIVERS.test(t));
}

/** Pure: the plain-words message when a seat can't go on without the person. */
export function needsPersonMessage(task, seatName, answer) {
  const said = String(answer ?? "").trim();
  const what = said ? `It said: "${shorten(said, 300)}"` : "It gave no usable answer.";
  return `Task ${task.n} ("${task.title}") is waiting on you: the ${seatName} changed nothing and can't go on alone, so the table stopped instead of paying for another round. ${what}\nWhat to do next: add what it needs to the project (put the file in the project folder, or write it in a note under notes/), or press "Plan again" so the Lead gives the task to a seat that can do it. Then press Continue.`;
}

/** Stop the task and wait on the person (nothing more is spent until they press Continue). */
async function needsPerson(project, deps, task, seat, answer) {
  // "Don't give me tasks" / Autopilot: before asking the person, the Lead re-reads their request and why the task
  // failed, and revises the rest of the plan (at most MAX_REPLANS times a run, so it can't go round forever).
  const replanned = await replanAfterFailure(project, deps, task, answer);
  if (replanned === "paused") return "paused";
  if (replanned) return doTask(project, deps, project.run.plan.tasks[project.run.taskIndex]);
  task.state = "needs-you";
  project.run.status = "paused";
  project.run.pausedFor = "needs-you";
  say(project, deps, { from: "app", kind: "stuck", task: task.n, text: needsPersonMessage(task, seat.name, answer) });
  deps.emit?.({ type: "task", task });
  await saveNow(project, deps);
  return "paused";
}

export const MAX_REPLANS = 2;

/**
 * Hands-off runs: a task failed, so the Lead re-reads the person's request and the reasons, and replaces this task
 * and the ones after it with a revised plan. Returns true (revised), "paused" (spending limit) or false (ask the person).
 */
async function replanAfterFailure(project, deps, task, answer) {
  const run = project.run;
  const lead = seatFor(project, "lead");
  if (!project.noYouTasks || !lead?.modelId || task.seat === "you" || (run.replans ?? 0) >= MAX_REPLANS) return false;
  const working = project.seats.filter((s) => s.role !== "lead" && s.modelId);
  const rest = run.plan.tasks.slice(run.taskIndex);
  const why = [task.feedback, answer?.trim() ? `What the worker said: ${shorten(answer, 600)}` : ""].filter(Boolean).join("\n") || "Its done checks didn't pass.";
  const goal = `${project.goal}

Revise the plan. Task ${task.n} ("${task.title}") failed, and the person asked not to be given tasks, so the team must find another way.
Why it failed:
${why}
Re-read the person's request above, then plan only the remaining work (it replaces these tasks):
${rest.map((t) => `- ${t.title}`).join("\n")}
Don't repeat the approach that failed.`;
  const files = (await deps.files.list()).map(([p]) => p);
  const buildBoundary = buildBoundaryRule(await activePrinter(project, deps, files));
  const restrictions = restrictionsPrompt(project);
  const prompt = intakePrompt({ goal, projectName: project.name, kind: project.kind, files, seats: working, coach: Boolean(project.coach), noYou: true, links: (project.links ?? []).map((l) => `${seatByKey(project.seats, l.a)?.name ?? l.a} <-> ${seatByKey(project.seats, l.b)?.name ?? l.b}`), buildBoundary, restrictions });
  const system = await seatSystem(ROLE_HOW.lead, { deps, seat: lead, question: goal, systemWithBrain, learn: false, lookups: false });
  if (!(await canSpend(project, deps, lead.modelId, system + prompt, "plan"))) return "paused";
  try {
    const res = await askSeat(project, deps, lead, { system, prompt, kind: "plan" });
    const parsed = parseIntake(res.text, working.map((s) => seatKey(s)), [], { noYou: true });
    if (!parsed.tasks?.length) return false;
    const start = run.taskIndex;
    const tasks = parsed.tasks.slice(0, 4).map((t) => ({ ...t, n: start + t.n, uses: (t.uses ?? []).map((u) => start + u), replan: true }));
    run.plan.tasks.splice(start, run.plan.tasks.length - start, ...tasks);
    run.replans = (run.replans ?? 0) + 1;
    say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "note", task: task.n, text: `Task ${task.n} failed, so I re-read your request and revised the plan:
${tasks.map((t) => `${t.n}. ${t.title}`).join("\n")}`, cost: res.cost });
    deps.emit?.({ type: "plan" });
    await saveNow(project, deps);
    return true;
  } catch (err) {
    say(project, deps, { from: "app", kind: "error", text: `The Lead couldn't revise the plan: ${errorText(err)}` });
    return false;
  }
}

/** "path:bytes#hash" for every file in the project, so equal-length edits still count as changed. */
async function fileSnapshot(files) {
  const rows = await files.list();
  const entries = await Promise.all(
    rows.map(async ([p, bytes, modified]) => {
      if (TEXT_FILE.test(p) && (bytes ?? 0) <= FILE_BUDGET && files.read) {
        try {
          return `${p}:${bytes}#${quickHash(await files.read(p))}`;
        } catch {
          /* unreadable file: fall back to size + mtime */
        }
      }
      return modified ? `${p}:${bytes}#m${modified}` : `${p}:${bytes}`;
    }),
  );
  return new Set(entries);
}

/** Snapshot existing locked files before external tools (agent mode or <rt-run>) run so any edit can be reverted. */
async function snapshotLockedFiles(files, locked) {
  if (!locked?.length) return [];
  const rows = (await files.list()).filter(([p]) => isLockedFile(p, locked));
  const out = [];
  for (const [p] of rows) {
    try {
      if (files.readBytes && files.writeBytes && !TEXT_FILE.test(p)) {
        const bytes = asByteArray(await files.readBytes(p));
        out.push({ path: p, binary: true, data: bytes, hash: quickHash(bytes) });
      } else {
        const text = await files.read(p);
        out.push({ path: p, binary: false, data: text, hash: quickHash(text) });
      }
    } catch {
      /* skip unreadable locked file */
    }
  }
  return out;
}

/** Restore any locked file that an external tool modified or deleted, returning plain warning lines. */
async function restoreLockedFiles(files, snap) {
  if (!snap?.length) return [];
  const restored = [];
  for (const item of snap) {
    let changed = false;
    try {
      const now = item.binary ? asByteArray(await files.readBytes(item.path)) : await files.read(item.path);
      changed = quickHash(now) !== item.hash;
    } catch {
      changed = true; // deleted by the command/agent
    }
    if (!changed) continue;
    try {
      if (item.binary && files.writeBytes) await files.writeBytes(item.path, item.data);
      else await files.write(item.path, item.data);
      restored.push(`Restored ${item.path}: it is locked read-only in Project restrictions. Unlock it in Guardrails if you want the team to edit it.`);
    } catch {
      restored.push(`${item.path} is locked read-only and was altered, but couldn't be restored automatically. Use Undo to put it back.`);
    }
  }
  return restored;
}

/** Pure: the paths that appeared, went away or changed size between two snapshots. */
export function changedPaths(before, after) {
  const path = (e) => e.slice(0, e.lastIndexOf(":"));
  const diff = [...[...before].filter((e) => !after.has(e)), ...[...after].filter((e) => !before.has(e))];
  return [...new Set(diff.map(path))];
}

/** Pure: did any file appear, go away or change size between two snapshots? `ignore` = a path not to count. */
export function filesChanged(before, after, ignore = "") {
  const counted = (s) => [...s].filter((e) => !ignore || !e.startsWith(`${ignore}:`));
  const a = counted(before);
  const b = new Set(counted(after));
  return a.length !== b.size || a.some((e) => !b.has(e));
}

/** The worker's prompt for a task (with the Reviewer's notes on a later round). */
/** Where a seat that can't change files has its result saved (so the Reviewer and later tasks can read it). */
export function notesPath(task) {
  const slug = String(task.title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "result";
  return `notes/task-${task.n}-${slug}.md`;
}

/** The note paths of the current plan's tasks (fileContext's `current`), or null with no plan. */
export function planNotes(project) {
  const tasks = project.run?.plan?.tasks;
  return tasks?.length ? new Set(tasks.map(notesPath)) : null;
}

/**
 * Notes the person dropped for a seat while the team worked (the office's "Drop note"). They go into
 * that seat's next prompt once: markRead() is called only after the call succeeded, so a pause
 * for the cost limit, an error or Stop doesn't lose them.
 * @returns {{text: string, markRead: () => void}}
 */
export function pendingNotes(project, seat) {
  const mine = (project.messages ?? []).filter((m) => m.kind === "note" && m.from === "you" && m.to === seat?.name && !m.readAt);
  return {
    text: mine.length ? `\n\nNotes from the person for you (take them into account):\n${mine.map((m) => `- ${m.text}`).join("\n")}` : "",
    markRead: () => { const at = new Date().toISOString(); for (const m of mine) m.readAt = at; },
  };
}

/**
 * Pure: the note a result was saved to this run, if the AI is shown that note's file.
 * Then the prompt points to it instead of sending the same text twice (tokens cost money).
 */
export function shownNote(note, shown) {
  return note && shown?.has(note) ? note : null;
}

/** Notes from earlier tasks outside wantedTasks: at most this many, each cut to OLDER_NOTE_CHARS. */
export const OLDER_NOTES = 5;
export const OLDER_NOTE_CHARS = 160;

/** The earlier tasks a task hears about: the ones it uses, and the last 3 results. */
function wantedTasks(project, task) {
  return new Set([...(task.uses ?? []), ...(project.run.results ?? []).slice(-3).map((r) => r.n)]);
}

/**
 * The worker's prompt. editsFirst: a seat that changes files is told, on a fix round, to change only the
 * parts that need it (<rt-edit>), which costs far fewer output tokens than rewriting whole files.
 */
function workPrompt(project, task, files, { savesFor = false, shown = null, teammates = [], manyAsks = false, editsFirst = false, buildBoundary = "", restrictions = "" } = {}) {
  const results = project.run.results ?? [];
  const wanted = wantedTasks(project, task);
  // Teamwork (owner request 2026-11-29): each seat leaves a short note for the next, and reads the notes left for it.
  const handoffs = results
    .filter((r) => wanted.has(r.n) && r.n !== task.n)
    .flatMap((r) => [r.handoff ? `- The ${r.seat} (task ${r.n}): ${r.handoff}` : null, r.reviewNote ? `- The Reviewer of task ${r.n}: ${r.reviewNote}` : null])
    .filter(Boolean);
  // Older notes (tasks this one doesn't build on, before the last 3) used to be dropped: the team log that
  // holds them isn't sent (it'd repeat the notes above). One short line each keeps them in view, cheaply.
  const older = results
    .filter((r) => !wanted.has(r.n) && r.n !== task.n && r.handoff)
    .slice(-OLDER_NOTES)
    .map((r) => `- Earlier, the ${r.seat} (task ${r.n}), in short: ${shorten(r.handoff, OLDER_NOTE_CHARS)}`);
  if (older.length) handoffs.unshift(...older);
  const teamwork = `${handoffs.length ? `\nNotes from your teammates (take them into account, and say so briefly if one changes what you do):\n${handoffs.join("\n")}\n` : ""}
At the very end of your answer, leave a short note for your teammates: <handoff>2 or 3 lines: what you assumed, and what the next person should check or watch out for</handoff>${teammates.length ? `\nIf you truly need something from a teammate first (${teammates.join(", ")}), you may ask ${manyAsks ? "a short question" : "ONE short question"} instead of doing the task: <rt-ask to="NAME">your question</rt-ask>. You'll get their answer and then do the task.` : ""}`;
  // Exclude this task's own earlier failed round (r.n !== task.n): resending its own failed draft wastes tokens.
  const earlier = results
    .filter((r) => wanted.has(r.n) && r.n !== task.n)
    .map((r) => (shownNote(r.note, shown) ? `Task ${r.n} (${r.seat}): its result is saved in ${r.note} (shown below).` : `Task ${r.n} (${r.seat}): ${r.text}`))
    .join("\n\n");
  // The parts that stay the same between rounds come first (project, goal, files); what changes
  // (the task, the Reviewer's feedback, notes) comes last, so providers that reuse the start of a
  // prompt (DeepSeek, OpenAI) can charge less for the repeated part.
  return `Today is ${today()}.
Project: ${project.name}
Goal: ${project.goal}

${files}

Your task (${task.n} of ${project.run.plan.tasks.length}): ${task.title}${savesFor ? `\nYou don't change files: write your whole result as your answer. Roundtable saves it to ${notesPath(task)} for you, and that counts as saved in the project. Keep it short (about 300 words at most, no intro or recap; put comparisons in a small table): every extra word costs the person money.` : ""}
It's done when every check passes:
${task.checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}${buildBoundary ? `\n\n${buildBoundary}` : ""}${restrictions ? `\n\n${restrictions}` : ""}
${task.feedback ? `\nThe Reviewer sent it back. Fix these:\n${task.feedback}\n${editsFirst ? `${FIX_ROUND_HOW}\n` : ""}` : ""}${passing(task)}${earlier ? `\nWhat the team did before:\n${earlier}\n` : ""}${teamwork}`;
}

/** F6: the checks that already passed last round, so a fix doesn't break them. */
function passing(task) {
  const ok = (task.lastReview ?? []).filter((c) => c.pass).map((c) => c.check);
  return ok.length ? `\nThese checks already pass; keep them passing:\n${ok.map((c) => `- ${c}`).join("\n")}\n` : "";
}

/** A passed task's learnings (seatBrain.js): saved or suggested now, then dropped from the task. */
async function learnFrom(project, deps, seat, task) {
  if (!task.learned?.length) return;
  const items = task.learned;
  task.learned = undefined;
  await processLearnings(project, deps, seat, items);
}

/** Pure: may `seat` ask `target` during `task`? Along a line on the Team board, always the Lead,
 * and the seats whose earlier tasks this one builds on (task.uses), with no line needed. */
export function mayAsk(project, task, seat, target) {
  const tasks = project.run?.plan?.tasks ?? [];
  if (target.role === "lead") return true;
  if ((task.uses ?? []).some((u) => tasks.find((t) => t.n === u)?.seat === seatKey(target))) return true;
  return canTalk(tasks, project.links ?? [], seatKey(seat), seatKey(target));
}

/**
 * One question to a teammate (the person's "Let teammates ask each other" switch): the Lead, a seat
 * whose task this one uses, or one with a line on the Team board; Lifelines per task (seatBrain.js). The teammate answers briefly; returns
 * { text, name }, null when it can't be asked, or { status } when the run had to stop.
 */
/** The teammate a question is for ("Researcher", "the Lead", a seat key), or undefined. */
function findTeammate(project, seat, ask) {
  const want = ask.to.toLowerCase().replace(/^the\s+/, "");
  return project.seats.find((s) => s !== seat && s.modelId && (s.name.toLowerCase() === want || seatKey(s) === want));
}

async function askTeammate(project, deps, seat, task, ask) {
  const target = findTeammate(project, seat, ask);
  if (!target || !mayAsk(project, task, seat, target)) {
    const why = target ? "there's no line between them on the Team board" : "no seat at the table has that name";
    say(project, deps, { from: "app", kind: "note", task: task.n, text: `The ${seat.name} wanted to ask "${ask.to}", but ${why}, so it carried on without asking.` });
    return null;
  }
  const prompt = `Today is ${today()}.
Project: ${project.name}
Goal: ${project.goal}

Your teammate, the ${seat.name}, is working on task ${task.n}: ${task.title}
They ask you: ${ask.question}
${(project.run.results ?? []).length ? `\nWhat the team has done so far:\n${project.run.results.slice(-3).map((r) => `- Task ${r.n} (${r.seat}): ${String(r.text).slice(0, 400)}`).join("\n")}\n` : ""}
Answer in a few sentences (under 150 words), in plain words. You don't change files.`;
  const base = `You are the ${target.name} of a small AI team in the Roundtable app, answering a teammate's question. Be brief and concrete; say when you're not sure.`;
  // The teammate answers with its own rules, corrections and Brain slice (its job's rules, not the asker's).
  const system = await seatSystem(base, { deps, seat: target, question: `${project.name} ${project.goal} ${ask.question}`, systemWithBrain, learn: false, lookups: false });
  if (!(await canSpend(project, deps, target.modelId, system + prompt, "research"))) return { status: "paused" };
  // The question shows first (and its "?" in the office) while the teammate answers.
  say(project, deps, { from: seat.role, seat: seat.name, modelId: seat.modelId, kind: "ask", task: task.n, text: `Question for the ${target.name}: ${ask.question}` });
  let res;
  try {
    res = await askSeat(project, deps, target, { system, prompt, kind: "research" });
  } catch (err) {
    return { status: await failed(project, deps, err) };
  }
  say(project, deps, { from: target.role, seat: target.name, modelId: target.modelId, kind: "reply", task: task.n, text: res.text, cost: res.cost });
  return { text: String(res.text ?? "").slice(0, 1500), name: target.name };
}

/**
 * The seat does its part of the task.
 * Returns { status: "done", text, changed, answer } or { status } when the run had to stop.
 *   text: what's shown (answer + file lines); changed: did any file change; answer: the AI's own words
 */
async function workOn(project, deps, seat, task, { attemptDir = "", breaker = null } = {}) {
  const about = `${task.title} ${task.checks.join(" ")} ${task.feedback ?? ""}`;
  // Only the task notes this task builds on are sent (the ones workPrompt points to: its "uses" and the
  // last 3 results, plus its own last round), and not the team log: workPrompt already carries the
  // teammates' notes, so it would be paid for twice.
  const relevant = new Set([...wantedTasks(project, task), task.n]);
  const isLocal = Boolean(deps.isLocal?.(seat.modelId));
  const workBudget = fileBudgetFor(seat.role === "builder" ? BUILDER_BUDGET : FILE_BUDGET, seat.modelId, { localCtx: deps.localCtx?.(), isLocal });
  const knownKeys = isLocal ? [] : (deps.knownKeys?.() ?? []);
  const { text: files, shown } = await fileContext(deps.files, workBudget, about, { tasks: relevant, skipTeamLog: true, current: planNotes(project), knownKeys });
  const notes = pendingNotes(project, seat);
  const agentMode = seat.role === "builder" && deps.isAgent?.(seat.modelId);
  // Lifelines: a paid AI may ask a teammate 1 question per task, a free local one up to 5 (seatBrain.js).
  const left = project.allowAsk && !agentMode ? lifelinesRemaining(task, { isLocal }) : 0;
  const teammates = left ? project.seats.filter((s) => s !== seat && s.modelId && mayAsk(project, task, seat, s)).map((s) => s.name) : [];
  const earlierAnswer = task.askReply ? `\n\nYou asked the ${task.askReply.name} earlier; their answer: ${task.askReply.text}` : ""; // paid for before a pause: reused, not asked again
  // The same for Brain look-ups (once per task): found before a pause or an earlier round, not looked up again.
  const earlierLookups = task.lookedUp ? `\n\nWhat you looked up in the Brain earlier:\n${task.lookedUp}\nYou already looked things up; don't look anything up again.` : "";
  const editsFirst = seat.role === "builder" && !agentMode && !attemptDir; // an app in agent mode edits files its own way; a comparison makes new files
  const buildBoundary = buildBoundaryRule(await activePrinter(project, deps));
  const restrictions = restrictionsPrompt(project);
  const prompt = workPrompt(project, task, files, { savesFor: seat.role !== "builder", shown, teammates, manyAsks: left > 1, editsFirst, buildBoundary, restrictions }) + earlierAnswer + earlierLookups + notes.text + (attemptDir ? `\n\nThis task is a comparison between two Builders. Put EVERY file you make inside the folder ${attemptDir} (same names you'd use at the top, e.g. ${attemptDir}index.html). Don't change anything outside it.` : "");
  const kind = seat.role === "builder" ? "build" : "research";
  const base = seat.role === "builder" ? `${ROLE_HOW.builder}\n\n${ACTIONS_HOW}` : ROLE_HOW[seat.role] ?? ROLE_HOW.researcher;
  // Every seat gets its own small slice of the Brain (an app in agent mode too, without the tags it can't use).
  // The slice is picked by what stays the same all task long (not the Reviewer's feedback), so rounds 2
  // and 3 send word-for-word the same instructions and providers can reuse them more cheaply.
  const question = `${project.name} ${project.goal} ${task.title} ${task.checks.join(" ")}`;
  const system = agentMode ? await agentSystem(deps, seat, question) : await seatSystem(base, { deps, seat, question, systemWithBrain });
  if (!(await canSpend(project, deps, seat.modelId, system + prompt, kind))) return { status: "paused" };
  const before = await fileSnapshot(deps.files);
  let wrote = 0;
  let rejectedRun = false;
  let breakerTripped = null;
  const failedRuns = [];
  const actionFailures = [];
  const written = new Set(); // the files this round saved (the free syntax check reads them before review)
  let text;
  let cost;
  let lines = [];
  try {
    if (seat.role === "builder" && deps.isAgent?.(seat.modelId)) {
      // A subscription app edits the files itself (files only). Checkpoint the whole project first.
      await deps.files.checkpoint(`${seat.name}: task ${task.n} (before ${deps.labelOf?.(seat.modelId) ?? "the app"} ran)`, null);
      const lockedSnap = await snapshotLockedFiles(deps.files, normalizeRestrictions(project).lockedFiles);
      const res = await deps.runAgent({ seat, modelId: seat.modelId, prompt, system, qid: ensureRunQid(project), round: (task.round ?? 0) + 1 });
      lines = await restoreLockedFiles(deps.files, lockedSnap);
      cost = countCall(project, seat.modelId, res);
      project.run.spent += cost;
      text = String(res.text ?? "");
    } else {
      ({ text, cost } = await askSeat(project, deps, seat, { system, prompt, kind }));
      // Each follow-up call repeats the first prompt word for word and adds to its end, so providers
      // that reuse the start of a prompt charge less for the repeated part.
      let sofar = prompt;
      const followUp = async (added) => {
        sofar = `${sofar}\n\n${added}`;
        if (!(await canSpend(project, deps, seat.modelId, system + sofar, kind))) return false;
        const next = await askSeat(project, deps, seat, { system, prompt: sofar, kind });
        text = next.text;
        cost += next.cost;
        return true;
      };
      // Brain look-ups first (free, on this PC), then the seat does the task with what they found (once).
      const looked = deps.brainSearch && !task.lookedUp ? takeBrainLookups(text) : { lookups: [] };
      if (looked.lookups.length) {
        task.lookedUp = await runLookups(deps, seat, looked.lookups); // kept, so a pause doesn't buy the look-ups again
        if (deps.stopped?.()) return { status: (await stopRun(project, deps), "stopped") };
        if (!(await followUp(`What you looked up in the Brain:\n${task.lookedUp}\n\nNow do the task. Don't look anything up again.`))) return { status: "paused" };
      }
      // Questions to a teammate: ask, then the seat does the task with the answer, while Lifelines are left.
      let ask = teammates.length ? takeAsk(text) : null;
      while (ask) {
        if (deps.stopped?.()) return { status: (await stopRun(project, deps), "stopped") }; // no new paid question after Stop
        const reuse = task.askReply?.question === ask.question ? task.askReply : null; // a Continue reuses an answer already paid for
        // More questions are free only when the one answering is free too: a paid teammate answers at most once per task.
        const target = findTeammate(project, seat, ask);
        const paidTarget = target && !deps.isLocal?.(target.modelId);
        if (!reuse && paidTarget && (task.paidAsks ?? 0) >= PAID_LIFELINES) {
          say(project, deps, { from: "app", kind: "note", task: task.n, text: `The ${seat.name} wanted to ask the ${target.name} again, but a paid AI answers one question per task, so it carried on without asking.` });
          if (!(await followUp("That question can't be asked: the teammate already answered one. Now do the task. Don't ask again."))) return { status: "paused" };
          break;
        }
        const reply = reuse ?? (await askTeammate(project, deps, seat, task, ask));
        if (reply?.status) return reply;
        task.asked = true;
        task.lifelinesUsed = (task.lifelinesUsed ?? 0) + (reuse ? 0 : 1);
        if (!reuse && reply && paidTarget) task.paidAsks = (task.paidAsks ?? 0) + 1;
        if (reply) task.askReply = { ...reply, question: ask.question };
        if (deps.stopped?.()) return { status: (await stopRun(project, deps), "stopped") }; // Stop pressed after the answer: no more calls
        const more = lifelinesRemaining(task, { isLocal }) > 0;
        const answerText = reply ? `You asked the ${reply.name}: ${ask.question}\nTheir answer: ${reply.text}` : "Your question couldn't be asked.";
        if (!(await followUp(`${answerText}\n\nNow do the task.${more ? " Ask again only if you truly must." : " Don't ask again."}`))) return { status: "paused" };
        ask = more ? takeAsk(text) : null;
      }
      // Something reusable for future projects? Kept with the result and saved or suggested (as the
      // Growth Mode says) only when the task passes, so work that fails review teaches nothing.
      const learned = takeBrainLearnings(text);
      text = takeBrainLookups(learned.text, Infinity).text; // look-up tags left in a later answer aren't part of the result
      task.learned = learned.items;
      if (seat.role === "builder") {
        const taken = takeActions(text);
        text = taken.text;
        // A comparison keeps each Builder's work in its own folder.
        // (A part-of-file edit remembers the original: its copy in the attempt folder doesn't exist yet.)
        if (attemptDir) for (const a of taken.actions) if (a.path && !a.path.startsWith(attemptDir)) (a.type === "edit" && (a.from = a.path)), (a.path = attemptDir + String(a.path).replace(/^[\\/]+/, ""));
        // Count the writes and deletes that really happen ({ ...x } copies an object, so only
        // this call's `files` is swapped), since a rewrite can keep a file's size.
        const counting = { ...deps.files, write: async (p, t) => (await deps.files.write(p, t), written.add(p), wrote++), remove: async (p) => (await deps.files.remove(p), wrote++) };
        lines = await applyActions(project, { ...deps, files: counting }, taken.actions, `${seat.name}: task ${task.n}`, seat.name, { shown, breaker, onBreakerTrip: (reason) => (breakerTripped = reason), onRunFailed: (info) => failedRuns.push(info), onEditMissed: (msg) => actionFailures.push(msg), onRejectRun: () => (rejectedRun = true) });
        if (taken.problems.length) actionFailures.push(...taken.problems);
        lines.push(...taken.problems);
      }
    }
  } catch (err) {
    return { status: await failed(project, deps, err) };
  }
  notes.markRead(); // only now: a failed or stopped call keeps the notes for the next try
  let handoff = "";
  // The note for teammates, kept apart from the answer. A Builder that wrote none: the files it changed
  // stand in. (Not for other seats: their whole answer is saved as a note already, so it'd be sent twice.)
  const fallbackFiles = seat.role === "builder" ? changedPaths(before, await fileSnapshot(deps.files)) : null;
  ({ text, handoff } = takeHandoff(text, { fallbackFiles }));
  // A seat that can't change files (Researcher...): its result is saved as a note in the project,
  // so the work is kept and the Reviewer can check it (before, such tasks could never pass).
  let saved = null; // the note this round's answer went to (later prompts point to it instead of repeating it)
  // A whole answer written inside <handoff> left `text` empty, and the note was skipped: the hand-off is the result then.
  const result = seat.role !== "builder" ? text?.trim() || handoff : "";
  if (result) {
    try {
      await deps.files.write(notesPath(task), `# Task ${task.n}: ${task.title}\n\n_By the ${seat.name}, ${today()}._\n\n${result}\n`);
      saved = notesPath(task);
      lines.push(`Saved to ${notesPath(task)}.`);
      noteMade(project, notesPath(task), "saved");
    } catch (err) {
      lines.push(`Couldn't save the result to ${notesPath(task)} (${err?.message ?? err}).`);
    }
  }
  const said = [text, ...lines, handoff ? `Note for the team: ${handoff}` : ""].filter(Boolean).join("\n\n");
  say(project, deps, { from: seat.role, seat: seat.name, modelId: seat.modelId, kind: "work", task: task.n, text: said || "(no answer)", cost });
  project.run.results = [...(project.run.results ?? []).filter((r) => r.n !== task.n), { n: task.n, seat: seat.name, text: (text || lines.join(" ")).slice(0, 1500), ...(saved ? { note: saved } : {}), ...(handoff ? { handoff } : {}) }];
  await saveNow(project, deps);
  // changed: did the round change any file? (A note saved for a Researcher doesn't count:
  // it only holds the answer, which is judged by its words.) answer: the AI's own words.
  const changed = wrote > 0 || filesChanged(before, await fileSnapshot(deps.files), seat.role === "builder" ? "" : notesPath(task));
  if (handoff) await addToTeamLog(project, deps, `- Task ${task.n}, ${seat.name}: ${handoff}`); // after the check above: the log isn't "work"
  // written: what this round saved, plus what changed size (an app in agent mode edits files itself). Builders only.
  const writtenNow = seat.role === "builder" ? [...new Set([...written, ...(fallbackFiles ?? [])])] : [];
  return { status: "done", text: said, changed, answer: text || result || "", note: saved, handoff, written: writtenNow, rejectedRun, breakerTripped, failedRuns, actionFailures };
}

/** The team log (notes/team-log.md): the last 8 hand-off notes, newest last, cleared with each new plan. Every seat reads it. */
export const TEAM_LOG = "notes/team-log.md";
// Writes to a project's log wait their turn, so two seats can't overwrite each other's line.
// One queue per project FOLDER (a name, not the files object: a new files object is made for each
// run, so keying on it let two runs of the same project write at once). An idle queue is forgotten.
const teamLogQueues = new Map();
function inTeamLogQueue(project, deps, job) {
  const key = project?.folder ?? deps.files; // a project without a folder (tests) falls back to its files object
  const next = (teamLogQueues.get(key) ?? Promise.resolve()).then(job).catch(() => {}); // never rejects
  teamLogQueues.set(key, next);
  next.then(() => teamLogQueues.get(key) === next && teamLogQueues.delete(key));
  return next;
}
function addToTeamLog(project, deps, line) {
  return inTeamLogQueue(project, deps, () => writeTeamLog(deps, line));
}
function clearTeamLog(project, deps) {
  return inTeamLogQueue(project, deps, async () => {
    if ((await deps.files.list()).some(([p]) => p === TEAM_LOG)) await deps.files.write(TEAM_LOG, "# Team log\n\nWhat each teammate decided and passed on (newest last).\n\n");
  });
}
async function writeTeamLog(deps, line) {
  try {
    const old = (await deps.files.list()).some(([p]) => p === TEAM_LOG) ? await deps.files.read(TEAM_LOG) : "";
    const same = line.slice(0, line.indexOf(": ") + 2); // "- Task 2, Builder: ": a retry's note replaces that seat's older note for the task
    const entries = old.split("\n").filter((l) => l.startsWith("- ") && !(same.length > 2 && l.startsWith(same))).concat(line.slice(0, 320)).slice(-8); // short: every seat reads it
    await deps.files.write(TEAM_LOG, `# Team log\n\nWhat each teammate decided and passed on (newest last).\n\n${entries.join("\n")}\n`);
  } catch {
    /* the log is a help, never a reason to stop the run */
  }
}

/**
 * What happened to each file in this run ("saved", "deleted", or "kept" after you said no).
 * The Result card lists it, and the Lead's summary is told it, so the summary can't claim
 * something that didn't happen (it once said a file "still needs your approval" after you'd approved).
 */
function noteMade(project, path, what) {
  if (!project.run) return;
  project.run.made = { ...(project.run.made ?? {}), [path]: what };
}

/** Pure: the run's file changes as plain lines for a prompt ("Saved index.html", "Deleted styles.css"). */
export function madeLines(made = {}) {
  const word = { saved: "Saved", deleted: "Deleted", kept: "Kept (you said no to deleting it)" };
  return Object.entries(made).map(([path, what]) => (what === "ran" ? `Ran ${path} (it may have changed other files)` : `${word[what] ?? what} ${path}`));
}

/**
 * Apply an AI's file actions: one checkpoint first, writes straight away,
 * deletes and commands only after the person approves each one.
 * @returns {string[]} plain-words lines for the conversation
 */
export async function applyActions(project, deps, actions, label, seatName = "An AI", { shown = null, breaker = null, onBreakerTrip = null, onRunFailed = null, onEditMissed = null, onRejectRun = null } = {}) {
  const lines = [];
  const locked = normalizeRestrictions(project).lockedFiles;
  if (locked.length) {
    // Hard boundary: locked files are strictly read-only and can never be modified or deleted by an agent.
    actions = actions.filter((a) => {
      if (!["write", "writeBytes", "edit", "delete"].includes(a.type) || !isLockedFile(a.path, locked)) return true;
      lines.push(`${a.path} wasn't changed: it is locked read-only in Project restrictions. Unlock it in Guardrails if you want the team to edit it.`);
      return false;
    });
  }
  if (shown) {
    // A file the AI never saw (too big for its prompt) is never replaced blindly.
    const existing = new Set((await deps.files.list()).map(([p]) => p));
    actions = actions.filter((a) => {
      if (a.type !== "write" || !existing.has(a.path) || shown.has(a.path)) return true; // edits change only text the AI quoted, so they're fine
      lines.push(`${a.path} wasn't changed: ${seatName} wasn't shown its text (there wasn't room for it in the prompt), so replacing it could lose work. Ask @${seatName} to work on that file on its own.`);
      return false;
    });
  }
  const touched = [...new Set(actions.filter((a) => a.type === "write" || a.type === "writeBytes" || a.type === "edit" || a.type === "delete").map((a) => a.path))];
  if (touched.length) await deps.files.checkpoint(label, touched);
  for (const a of actions) {
    if (deps.stopped?.()) {
      lines.push("Stopped: the rest of this answer's changes weren't made.");
      break;
    }
    const gate = gateFor(a.type === "edit" || a.type === "writeBytes" ? { type: "write", path: a.path } : a, seatName, { askWrites: Boolean(project.askWrites) });
    if (gate) {
      const card = say(project, deps, { from: "app", kind: "approval", gate: { ...gate, state: "waiting" }, text: gate.title });
      await deps.save(project);
      const ok = await deps.approve(card.gate);
      card.gate.state = ok ? "approved" : "rejected";
      deps.emit?.({ type: "gate", message: card });
      if (!ok) {
        lines.push(a.type === "delete" ? `You said no, so ${a.path} was kept.` : a.type === "write" || a.type === "writeBytes" || a.type === "edit" ? `You said no, so ${a.path} wasn't saved.` : `You said no, so "${a.command}" didn't run.`);
        if (a.type === "delete") noteMade(project, a.path, "kept");
        if (a.type === "run") onRejectRun?.(a);
        continue;
      }
    }
    try {
      if (a.type === "write") {
        await deps.files.write(a.path, a.text);
        lines.push(`Saved ${a.path}.`);
        noteMade(project, a.path, "saved");
      } else if (a.type === "writeBytes") {
        await deps.files.writeBytes(a.path, a.data);
        lines.push(`Saved ${a.path}.`);
        noteMade(project, a.path, "saved");
      } else if (a.type === "edit") {
        // Each "find" must be in the file exactly once, so the change lands where the AI meant.
        // In a comparison the attempt's copy may not exist yet: start from the project's own file.
        let text = await deps.files.read(a.path).catch((err) => (a.from ? deps.files.read(a.from) : Promise.reject(err)));
        const missed = [];
        for (const e of a.edits) {
          const done = applySingleEdit(text, e.find, e.replace); // also matches when only the line endings differ
          if (done.ok) text = done.text;
          else missed.push(e.find.slice(0, 40));
        }
        if (missed.length === a.edits.length) {
          const msg = `${a.path} wasn't changed: the text to replace wasn't found exactly once ("${missed[0]}..."). Send the whole file instead.`;
          lines.push(msg);
          onEditMissed?.(msg);
          continue;
        }
        await deps.files.write(a.path, text);
        lines.push(`Changed part of ${a.path}.${missed.length ? ` (${missed.length} of the changes weren't found exactly once and were skipped.)` : ""}`);
        noteMade(project, a.path, "saved");
      } else if (a.type === "delete") {
        await deps.files.remove(a.path);
        lines.push(`Deleted ${a.path}.`);
        noteMade(project, a.path, "deleted");
      } else if (a.type === "run") {
        if (breaker) {
          const check = breaker.canRun();
          if (!check.ok) {
            lines.push(check.reason);
            onBreakerTrip?.(check.reason);
            break;
          }
        }
        // A command can change any file, so the whole project is saved first (and locked files are restored if touched).
        await deps.files.checkpoint(`Before running "${a.command}"`, null);
        const lockedSnap = await snapshotLockedFiles(deps.files, locked);
        const [code, output] = await deps.files.run(a.program, a.args);
        const restored = await restoreLockedFiles(deps.files, lockedSnap);
        const out = String(output ?? "").trim();
        noteMade(project, `"${a.command}"`, "ran"); // a command can change files the list doesn't name
        lines.push(`Ran "${a.command}" (${code === 0 ? "finished OK" : `exit code ${code}`}).${out ? `\n${out.slice(0, 2000)}` : ""}`);
        if (restored.length) lines.push(...restored);
        if (code !== 0) onRunFailed?.({ command: a.command, code, output: out });
        if (breaker) {
          const res = breaker.record({ program: a.program, args: a.args, command: a.command, exitCode: code, output: out });
          if (res.tripped) {
            lines.push(res.reason);
            onBreakerTrip?.(res.reason);
            break;
          }
        }
      }
    } catch (err) {
      lines.push(`Couldn't ${a.type === "run" ? `run "${a.command}"` : `${a.type} ${a.path}`}: ${errorText(err)}`);
    }
  }
  return lines;
}

// ---------- 4. Finish ----------

/** At most this many automatic fix rounds in "Run to the end" mode. */
export const MAX_FIX_ROUNDS = 3;

/**
 * "Run to the end": the Lead checks the project's own done checks. If some fail,
 * it adds a short round of fix tasks and the run goes on. Returns true when it added tasks.
 */
async function fixRound(project, deps) {
  const run = project.run;
  const lead = seatFor(project, "lead");
  if (!project.runToEnd || !lead?.modelId || !project.checks?.length || (run.fixRounds ?? 0) >= MAX_FIX_ROUNDS) return false;
  const fixBudget = fileBudgetFor(FILE_BUDGET, lead.modelId, { localCtx: deps.localCtx?.(), isLocal: deps.isLocal?.(lead.modelId) });
  const fixKnownKeys = deps.isLocal?.(lead.modelId) ? [] : (deps.knownKeys?.() ?? []);
  const { text: files, shown } = await fileContext(deps.files, fixBudget, project.checks.join(" "), { skipTeamLog: true, current: planNotes(project), knownKeys: fixKnownKeys });
  const pseudo = { n: 0, title: "The whole project", checks: project.checks };
  // Results whose note is shown below are pointed to, not repeated (tokens cost money).
  const workerText = (run.results ?? []).map((r) => `Task ${r.n} (${r.seat}): ${shownNote(r.note, shown) ? `its result is saved in ${r.note} (shown below).` : r.text}`).join("\n");
  // In a 3D print project, measure the models for the whole-project check too so the Lead never guesses fit.
  let fitText = "";
  if (isPrintProject(project.kind, project.goal)) {
    try {
      fitText = fitFacts(await measuredFit(project, deps));
    } catch (err) {
      fitText = fitFacts({ error: String(err?.message ?? err) });
    }
  }
  const restrictions = restrictionsPrompt(project);
  const prompt = reviewPrompt({ goal: project.goal, task: pseudo, files, workerText, fitFacts: fitText, restrictions });
  let verdict = run.finalVerdict ?? null; // checked already, then paused before the fix was planned: don't pay again
  // The Lead checks the whole project with its rules, corrections and Brain slice (before, it had none).
  const checkSystem = verdict ? "" : await seatSystem(ROLE_HOW.reviewer, { deps, seat: lead, question: `${project.name} ${project.goal}`, systemWithBrain, learn: false, lookups: false });
  if (!verdict && !(await canSpend(project, deps, lead.modelId, checkSystem + prompt, "review"))) return "paused";
  if (!verdict) try {
    let res = await askSeat(project, deps, lead, { system: checkSystem, prompt, kind: "review" });
    // An unreadable whole-project review would falsely fail every check and pay for an entire fix round: re-ask once first.
    if (!readJson(res.text)?.checks && (await canSpend(project, deps, lead.modelId, checkSystem + prompt, "review"))) {
      const again = await askSeat(project, deps, lead, { system: checkSystem, prompt: `${prompt}\n\nYour last answer couldn't be read. Reply with the JSON only.`, kind: "review" });
      res = { text: again.text, cost: res.cost + again.cost };
    }
    if (run.status === "paused") return "paused";
    verdict = parseReview(res.text, pseudo);
    say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "review", checks: verdict.checks, text: verdict.pass ? "Every project done check passes." : `Run to the end: ${verdict.failing.length} project ${verdict.failing.length === 1 ? "check still fails" : "checks still fail"}, so I'm adding a fix round (${(run.fixRounds ?? 0) + 1} of ${MAX_FIX_ROUNDS}).`, cost: res.cost });
  } catch (err) {
    say(project, deps, { from: "app", kind: "error", text: `Couldn't check the project's done checks: ${errorText(err)}` });
    return false;
  }
  run.finalVerdict = verdict;
  if (verdict.pass) return false;
  // Ask the Lead for a few fix tasks, aimed at the failing checks only.
  const working = project.seats.filter((s) => s.role !== "lead" && s.modelId);
  const fixFiles = (await deps.files.list()).map(([p]) => p);
  const buildBoundary = buildBoundaryRule(await activePrinter(project, deps, fixFiles));
  const fixGoal = `${project.goal}\n\nThe work so far is done, but these project done checks still fail. Plan only the tasks needed to fix them:\n${verdict.checks.filter((c) => !c.pass).map((c) => `- ${c.check}${c.why ? ` (${c.why})` : ""}`).join("\n")}`;
  const fixPrompt = intakePrompt({ goal: fixGoal, projectName: project.name, kind: project.kind, files: fixFiles, seats: working, coach: Boolean(project.coach), noYou: Boolean(project.noYouTasks), links: (project.links ?? []).map((l) => `${seatByKey(project.seats, l.a)?.name ?? l.a} <-> ${seatByKey(project.seats, l.b)?.name ?? l.b}`), buildBoundary, restrictions });
  const leadSystem = await seatSystem(ROLE_HOW.lead, { deps, seat: lead, question: fixGoal, systemWithBrain, learn: false, lookups: false }); // the Lead plans with its Brain slice (code mode, the seat budget)
  if (!(await canSpend(project, deps, lead.modelId, leadSystem + fixPrompt, "plan"))) return "paused";
  try {
    const res = await askSeat(project, deps, lead, { system: leadSystem, prompt: fixPrompt, kind: "plan" });
    const parsed = parseIntake(res.text, working.map((s) => seatKey(s)), [], { noYou: Boolean(project.noYouTasks) }); // fix tasks respect "Don't give me tasks" too
    if (!parsed.tasks?.length) return false;
    const start = run.plan.tasks.length;
    for (const t of parsed.tasks.slice(0, 4)) run.plan.tasks.push({ ...t, n: start + t.n, uses: (t.uses ?? []).map((u) => start + u), fix: true });
    run.fixRounds = (run.fixRounds ?? 0) + 1;
    run.finalVerdict = undefined; // new work: the next whole-project check is a fresh one
    return true;
  } catch (err) {
    say(project, deps, { from: "app", kind: "error", text: `Couldn't plan the fix round: ${errorText(err)}` });
    return false;
  }
}

/** F5: deterministically write notes/run-audit.md ($0, zero AI tokens) without ever interrupting a run. */
async function writeRunAudit(project, deps) {
  try {
    await deps.files?.write?.(RUN_AUDIT_FILE, buildRunAuditMarkdown(project, { now: deps.now ? deps.now() : new Date() }));
  } catch {
    /* never fail a run because of the audit note */
  }
}

async function finish(project, deps) {
  const run = project.run;
  const added = await fixRound(project, deps);
  if (added === "paused") return;
  if (added) return runPlan(project, deps);
  const lead = seatFor(project, "lead");
  const summaryPrompt = `The team finished every task for "${project.name}".
Goal: ${project.goal}
Tasks:
${run.plan.tasks.map((t) => `${t.n}. ${t.title}: ${t.state === "passed" ? "passed" : t.state}`).join("\n")}
What the team said:
${(run.results ?? []).map((r) => `Task ${r.n} (${r.seat}): ${r.text}`).join("\n\n")}

What really happened to the files in this run (these are facts; trust them over what the team said):
${madeLines(run.made).join("\n") || "No files were changed."}

Sum up for the person in at most 5 short plain sentences (under 120 words, no headings or tables): what was made, how to open or use it, and anything they should check themselves. Only mention file changes listed above.`;
  // The Lead sums up with its rules and Brain slice too; how to suggest a Brain note stays last.
  const system = lead?.modelId ? `${await seatSystem(ROLE_HOW.lead, { deps, seat: lead, question: `${project.name} ${project.goal}`, systemWithBrain, learn: false, lookups: false })}\n\n${SUGGEST_HOW}` : "";
  if (lead?.modelId && (await canSpend(project, deps, lead.modelId, system + summaryPrompt, "summary"))) {
    try {
      const res = await askSeat(project, deps, lead, { system, prompt: summaryPrompt, kind: "summary" });
      const { text, suggestions } = takeSuggestions(res.text);
      let queued = [];
      if (suggestions.length && deps.queueSuggestions) queued = await deps.queueSuggestions(suggestions, { seat: lead.name, seatId: "lead", modelId: lead.modelId, from: project.name, why: `From the "${project.name}" project` });
      say(project, deps, { from: "lead", seat: lead.name, modelId: lead.modelId, kind: "summary", text, cost: res.cost, brainQueued: queued.filter((q) => q.ok).map((q) => q.file) });
    } catch (err) {
      say(project, deps, { from: "app", kind: "error", text: `Every task passed, but the Lead's summary failed: ${errorText(err)}` });
    }
  } else if (run.status === "paused") {
    return; // the cost guard paused before the summary
  }
  run.status = "done";
  await writeRunAudit(project, deps);
  return saveNow(project, deps);
}

// ---------- Talking to one seat (@Builder ...) ----------

/**
 * Send a message to one seat only. A Builder may change files (checkpointed, gated).
 */
export async function messageSeat(project, deps, seat, text, { viaOffice = false } = {}) {
  say(project, deps, { from: "you", kind: "chat", to: seat.name, text: `@${seat.name} ${text}`, ...(viaOffice ? { viaOffice: true } : {}) });
  if (!seat.modelId) {
    say(project, deps, { from: "app", kind: "note", text: `Pick an AI for the ${seat.name} seat first.` });
    return saveNow(project, deps);
  }
  project.run ??= { status: "idle", plan: null, taskIndex: 0, spent: 0, limit: project.limit ?? DEFAULT_LIMIT, cap: project.cap ?? DEFAULT_CAP, results: [] };
  const builder = seat.role === "builder" && deps.canEdit(seat.modelId);
  const isLocal = Boolean(deps.isLocal?.(seat.modelId));
  const msgBudget = fileBudgetFor(builder ? BUILDER_BUDGET : FILE_BUDGET, seat.modelId, { localCtx: deps.localCtx?.(), isLocal });
  const knownKeys = isLocal ? [] : (deps.knownKeys?.() ?? []);
  const { text: files, shown } = await fileContext(deps.files, msgBudget, text, { knownKeys });
  const recent = project.messages.slice(-8, -1).map((m) => `${m.from === "you" ? "Person" : m.seat ?? "App"}: ${String(m.text ?? "").slice(0, 600)}`).join("\n");
  const notes = pendingNotes(project, seat); // notes left on this seat's desk while the team worked
  const buildBoundary = buildBoundaryRule(await activePrinter(project, deps));
  const restrictions = restrictionsPrompt(project);
  // What stays the same (project, goal, files) first, so providers can reuse it more cheaply; the conversation last.
  const prompt = `Project: ${project.name}\nGoal: ${project.goal}${buildBoundary ? `\n\n${buildBoundary}` : ""}${restrictions ? `\n\n${restrictions}` : ""}\n\n${files}\n\nRecent conversation:\n${recent || "(none)"}\n\nThe person says to you: ${text}${notes.text}`;
  const base = builder ? `${ROLE_HOW.builder}\n\n${ACTIONS_HOW}` : ROLE_HOW[seat.role] ?? ROLE_HOW.researcher;
  const question = `${project.name} ${project.goal} ${text}`;
  const system = builder && deps.isAgent?.(seat.modelId) ? await agentSystem(deps, seat, question) : await seatSystem(base, { deps, seat, question, systemWithBrain, learn: false, lookups: false });
  // Over the limit (or an unknown price): say so, but don't pause the run (a message isn't part of the plan's run).
  const blocked = oneOffBlocked(project, deps, seat.modelId, system + prompt, builder ? "build" : "chat");
  if (blocked) {
    say(project, deps, { from: "app", kind: "note", text: blocked });
    return saveNow(project, deps);
  }
  try {
    let answer;
    let cost;
    let lines = [];
    if (builder && deps.isAgent?.(seat.modelId)) {
      await deps.files.checkpoint(`${seat.name}: your message (before ${deps.labelOf?.(seat.modelId) ?? "the app"} ran)`, null);
      const lockedSnap = await snapshotLockedFiles(deps.files, normalizeRestrictions(project).lockedFiles);
      const res = await deps.runAgent({ seat, modelId: seat.modelId, prompt, system, qid: newMsgQid(project), round: 1 });
      lines = await restoreLockedFiles(deps.files, lockedSnap);
      cost = countCall(project, seat.modelId, res);
      project.run.spent += cost;
      answer = String(res.text ?? "");
    } else {
      ({ text: answer, cost } = await askSeat(project, deps, seat, { system, prompt, kind: builder ? "build" : "chat", round: 1, qid: newMsgQid(project) }));
      if (builder) {
        const taken = takeActions(answer);
        answer = taken.text;
        lines = [...(await applyActions(project, deps, taken.actions, `${seat.name}: your message`, seat.name, { shown })), ...taken.problems];
      }
    }
    say(project, deps, { from: seat.role, seat: seat.name, modelId: seat.modelId, kind: "chat", text: [answer, ...lines].filter(Boolean).join("\n\n") || "(no answer)", cost });
    notes.markRead();
  } catch (err) {
    say(project, deps, { from: "app", kind: "error", text: errorText(err) });
  }
  return saveNow(project, deps);
}

function errorText(err) {
  if (typeof err === "string") return err;
  try {
    return friendlyError(err).message || err?.message || "Something went wrong.";
  } catch {
    return err?.message || "Something went wrong.";
  }
}
