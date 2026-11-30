// roundtable-fixes-patch.js
// ============================================================================
// DROP-IN JAVASCRIPT FIXES FOR CLAUDE (ES Modules — matches Roundtable v1.0.3)
//
// Purpose: Hand this file directly to Claude alongside the 3 handoff .md docs.
// Every function below is written in Roundtable's exact JS style, conventions,
// and variable names so Claude can splice them straight into the target files
// with minimal token burn.
//
// Sections (grouped by target file):
//   1. src/lib/workspace/plan.js      -> Resilient handoffs, quote-safe <rt-ask>, Reviewer handoffs
//   2. src/lib/workspace/actions.js   -> On-demand Brain pull tags, CRLF-safe <rt-edit> helper
//   3. src/lib/workspace/loop.js      -> Token leak fixes, Lifeline rule, Project-scoped Brain,
//                                        per-model unknownOk Set, serialized team-log, cache-first prompts
//   4. src/lib/brain/context.js       -> Mode-aware pickNotes() to stop wasting tokens on code tasks
//   5. src/lib/pixelPerson.js         -> 6 new diverse pixel people (8 -> 14, light/tan/olive balance)
//   6. src/lib/workspace/office.js    -> Brain Terminal + 8 sci-fi Easter egg prop definitions
// ============================================================================


// ============================================================================
// 1. TARGET: src/lib/workspace/plan.js
// ============================================================================

const HANDOFF_XML = /<handoff>([\s\S]*?)<\/handoff>/i;
const HANDOFF_UNCLOSED = /<handoff>([\s\S]+)$/i;
const HANDOFF_MD = /(?:^|\n)(?:#{1,3}\s*Handoff|\*\*(?:Handoff|Note for (?:the )?team(?:mates)?):?\*\*)\s*\n?([\s\S]{10,900})$/i;
// Fix: accept both double quotes (to="Researcher") and single quotes (to='Researcher').
const ASK_TAG = /<rt-ask\s+to\s*=\s*["']([^"']+)["']\s*>([\s\S]*?)<\/rt-ask>/i;

/**
 * Pure: extract the hand-off note from a seat's answer.
 * Supports:
 *   1) Standard <handoff>...</handoff>
 *   2) Truncated/unclosed <handoff>... at end of output
 *   3) Markdown fallback (**Handoff:** or ## Handoff)
 *   4) Deterministic fallback if the model forgot to write one (so the chain never goes blank)
 */
export function takeHandoff(text, { shorten = (s, n) => String(s).slice(0, n), fallbackFiles = [] } = {}) {
  const raw = String(text ?? "");
  let clean = raw;
  let handoff = "";

  const mXml = HANDOFF_XML.exec(raw);
  if (mXml) {
    handoff = mXml[1];
    clean = raw.replace(new RegExp(HANDOFF_XML.source, "gi"), "");
  } else {
    const mUnclosed = HANDOFF_UNCLOSED.exec(raw);
    if (mUnclosed) {
      handoff = mUnclosed[1];
      clean = raw.slice(0, mUnclosed.index);
    } else {
      const mMd = HANDOFF_MD.exec(raw);
      if (mMd) {
        handoff = mMd[1];
        clean = raw.slice(0, mMd.index);
      }
    }
  }

  clean = clean.replace(/<rt-ask[^>]*>[\s\S]*?<\/rt-ask>|<\/?rt-ask[^>]*>/gi, "").trim();
  handoff = shorten(handoff.replace(/\s+/g, " ").trim(), 700);

  // Never let a handoff silently vanish if work actually happened
  if (!handoff && (clean || fallbackFiles.length)) {
    const firstLine = clean.split(/\r?\n/).find((l) => l.trim().length > 15) ?? "";
    const fileNote = fallbackFiles.length ? `Files touched: ${fallbackFiles.slice(0, 5).join(", ")}. ` : "";
    handoff = shorten(`${fileNote}${firstLine}`.trim(), 300);
  }

  return { text: clean, handoff };
}

/** Pure: quote-agnostic <rt-ask to="...">...</rt-ask> parser. */
export function takeAsk(text, { shorten = (s, n) => String(s).slice(0, n) } = {}) {
  const m = ASK_TAG.exec(String(text ?? ""));
  return m ? { to: m[1].trim(), question: shorten(m[2].replace(/\s+/g, " ").trim(), 500) } : null;
}

/**
 * Pure: upgraded reviewPrompt() that passes the worker's <handoff> reasoning
 * and lets the Reviewer leave an optional "handoff" caveat for downstream seats.
 */
export function reviewPromptPatch({ goal, task, files, workerText, workerHandoff = "", todayStr = "" }) {
  const last = (task.lastReview ?? []).length
    ? `\nYour check last round: ${task.lastReview.map((c, i) => `${i + 1} ${c.pass ? "passed" : "failed"}`).join(", ")}. Keep a check that passed as passed unless the new work broke it; judge the failed ones again.\n`
    : "";
  const handoffBlock = workerHandoff ? `\nWorker's handoff notes (why they made their choices):\n${workerHandoff}\n` : "";

  // Static prefix first (project goal + files) for provider prompt caching; dynamic task/worker tail last.
  return `You review one task of a project. Be strict but fair: a check passes only if the files really meet it.
Today is ${todayStr}. Nobody on the team can browse the web or book anything: clearly labeled estimates count as meeting price, cost or source checks; fail only what is missing, wrong or not done. A result Roundtable saved under notes/ counts as saved in the project.

Goal of the project: ${goal}

${files}

Task ${task.n}: ${task.title}
Done checks:
${task.checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}

What the team member said they did:
${workerText || "(nothing)"}${handoffBlock}${last}
Answer with JSON only:
{"checks": [{"pass": true, "why": "short reason"}, ...one per check, in order], "summary": "one sentence", "handoff": "optional 1-line note or caveat for the next teammate"}`;
}


// ============================================================================
// 2. TARGET: src/lib/workspace/actions.js
// ============================================================================

/** Lightweight, read-only Brain pull instructions (append to system prompt for any seat). */
export const BRAIN_TOOLS_HOW = `If you need extra context from the person's Brain vault beyond the notes shown, you may emit up to 2 read-only lookups instead of guessing:
<rt-brain-search query="short keywords"/>
<rt-brain-read path="folder/note.md"/>`;

const BRAIN_SEARCH_RE = /<rt-brain-search\s+query\s*=\s*["']([^"'<>]{1,120})["']\s*\/?>(?:\s*<\/rt-brain-search>)?/gi;
const BRAIN_READ_RE = /<rt-brain-read\s+path\s*=\s*["']([^"'<>]{1,200})["']\s*\/?>(?:\s*<\/rt-brain-read>)?/gi;

/**
 * Pure: extract on-demand Brain lookup tags (<rt-brain-search>, <rt-brain-read>) from any seat's answer.
 * Capped at 2 lookups per turn to prevent token loops.
 */
export function takeBrainLookups(answer, maxLookups = 2) {
  const lookups = [];
  let text = String(answer ?? "");
  text = text.replace(BRAIN_SEARCH_RE, (_, query) => {
    if (lookups.length < maxLookups) lookups.push({ type: "brain-search", query: query.trim() });
    return "";
  });
  text = text.replace(BRAIN_READ_RE, (_, path) => {
    if (lookups.length < maxLookups) lookups.push({ type: "brain-read", path: path.trim() });
    return "";
  });
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), lookups };
}

/**
 * Pure: CRLF-safe <rt-edit> matcher for Windows.
 * Normalizes \r\n -> \n when exact match fails, preserving the file's original line ending style.
 * Returns { ok: true, text } or { ok: false, reason }.
 */
export function applySingleEdit(fileText, find, replace) {
  const raw = String(fileText ?? "");
  const usesCrlf = raw.includes("\r\n");

  // 1. Exact match first
  const exactIdx = raw.indexOf(find);
  if (exactIdx !== -1) {
    if (raw.indexOf(find, exactIdx + 1) !== -1) {
      return { ok: false, reason: "The <find> snippet appeared more than once; include 1-2 surrounding lines." };
    }
    return { ok: true, text: raw.slice(0, exactIdx) + replace + raw.slice(exactIdx + find.length) };
  }

  // 2. Line-ending normalized fallback (fixes most Windows <rt-edit> failures)
  const normFile = raw.replace(/\r\n/g, "\n");
  const normFind = String(find ?? "").replace(/\r\n/g, "\n");
  const normReplace = String(replace ?? "").replace(/\r\n/g, "\n");
  const normIdx = normFile.indexOf(normFind);
  if (normIdx === -1) {
    return { ok: false, reason: "The <find> snippet was not found in the file." };
  }
  if (normFile.indexOf(normFind, normIdx + 1) !== -1) {
    return { ok: false, reason: "The <find> snippet appeared more than once after normalizing line endings." };
  }
  let updated = normFile.slice(0, normIdx) + normReplace + normFile.slice(normIdx + normFind.length);
  if (usesCrlf) updated = updated.replace(/\n/g, "\r\n");
  return { ok: true, text: updated };
}


// ============================================================================
// 3. TARGET: src/lib/workspace/loop.js
// ============================================================================

/**
 * LIFELINE RULE (owner decision 2026-11-29):
 *   - Paid / cloud models: 1 Lifeline (<rt-ask>) per task.
 *   - Free / local models (Ollama): unlimited questions, soft-capped at 5 to prevent infinite loops.
 */
export const PAID_LIFELINES = 1;
export const LOCAL_LIFELINE_GUARD = 5;

export function lifelinesRemaining(task, { isLocal = false } = {}) {
  const used = Number(task?.lifelinesUsed ?? (task?.asked ? 1 : 0));
  const limit = isLocal ? LOCAL_LIFELINE_GUARD : PAID_LIFELINES;
  return Math.max(0, limit - used);
}

/**
 * TOKEN LEAK FIX #1 & #3:
 * Updated fileContext() priority predicate:
 *   - Excludes `notes/team-log.md` when `excludeTeamLog` is true (because workPrompt() already
 *     injects filtered teammate handoffs — eliminates 50% duplicate handoff tokens!).
 *   - Only auto-pins `notes/task-N.md` for tasks in `relevantTaskNums` (task.uses + previous task),
 *     preventing 5-10 old researcher notes from bloating every downstream prompt.
 */
export function isPinnedProjectFile(path, { relevantTaskNums = new Set(), excludeTeamLog = false } = {}) {
  if (excludeTeamLog && path === "notes/team-log.md") return false;
  if (/^(plan|readme)\.md$/i.test(path)) return true;
  if (path === "notes/team-log.md") return true;
  const m = /^notes\/task-(\d+)\.md$/i.exec(path);
  if (m) return relevantTaskNums.has(Number(m[1]));
  return false;
}

/**
 * TOKEN LEAK FIX #4:
 * Cache-friendly prompt ordering for messageSeat():
 * Places static prefix (Project, Goal, Files) FIRST and dynamic tail (Recent conversation, User message) LAST
 * so OpenAI / DeepSeek / Anthropic prompt caches hit on follow-up @Seat messages.
 */
export function buildMessageSeatPrompt({ project, files, recent, text, notesText = "" }) {
  return `Project: ${project.name}
Goal: ${project.goal}

${files}

Recent conversation:
${recent || "(none)"}

The person says to you: ${text}${notesText}`;
}

/**
 * SAFETY FIX: Per-model unknownOk tracking in canSpend().
 * Replaces the single boolean `run.unknownOk = true` so approving one unknown-price model
 * does NOT silently bypass warnings for a different expensive unknown-price model later in the run.
 */
export function isUnknownPriceApproved(run, modelId) {
  if (run?.unknownOk === true) return true; // backward-compatible with older saved runs
  const list = Array.isArray(run?.unknownOkModels) ? run.unknownOkModels : [];
  return list.includes(modelId);
}

export function approveUnknownPrice(run, modelId) {
  const list = Array.isArray(run.unknownOkModels) ? run.unknownOkModels : [];
  if (!list.includes(modelId)) run.unknownOkModels = [...list, modelId];
}

/**
 * CONCURRENCY FIX: Serialized writer for notes/team-log.md.
 * Prevents parallel builders (e.g., compareBuilders) from clobbering each other's handoffs.
 */
let teamLogQueue = Promise.resolve();
export function addToTeamLogSafe(deps, line, teamLogPath = "notes/team-log.md") {
  const task = async () => {
    try {
      const files = await deps.files.list();
      const old = files.some(([p]) => p === teamLogPath) ? await deps.files.read(teamLogPath) : "";
      const entries = old
        .split("\n")
        .filter((l) => l.startsWith("- "))
        .concat(String(line).slice(0, 320))
        .slice(-8);
      await deps.files.write(
        teamLogPath,
        `# Team log\n\nWhat each teammate decided and passed on (newest last).\n\n${entries.join("\n")}\n`,
      );
    } catch {
      // The log is a helper, never a reason to abort a run
    }
  };
  teamLogQueue = teamLogQueue.then(task, task);
  return teamLogQueue;
}

/**
 * PROJECT-SCOPED BRAIN HOOK (for workOn, fixRound, and messageSeat):
 * Fetches a tight, project-scoped slice of Brain notes so every seat—not just Lead intake—
 * knows your project brief, corrections.md, and relevant vault notes without wasting tokens.
 */
export async function buildSeatSystemWithBrain({
  baseSystem,
  project,
  query,
  deps,
  systemWithBrain,
  budget = 2800,
  includeBrainTools = true,
}) {
  let notes = [];
  if (deps?.notes) {
    try {
      const res = await deps.notes(query, { project: project.brainProject ?? project.name, budget, mode: "code" });
      notes = res?.notes ?? [];
    } catch {
      notes = [];
    }
  }
  const withBrain = systemWithBrain(baseSystem, notes);
  return includeBrainTools ? `${withBrain}\n\n${BRAIN_TOOLS_HOW}` : withBrain;
}


// ============================================================================
// 4. TARGET: src/lib/brain/context.js
// ============================================================================

/**
 * TOKEN LEAK FIX #5:
 * Mode-aware filter for `me/` notes inside pickNotes(question, files, { mode = "chat" }).
 * In "code" mode (Builder/Reviewer tasks), skips general personal bio notes in `me/`
 * unless they are preference/style notes or match words in the question.
 */
export function shouldIncludeMeNote(file, questionWords, mode = "chat") {
  if (mode !== "code") return true;
  const lowerPath = String(file.path ?? "").toLowerCase();
  if (/pref|style|code|setup|tools|stack|hardware/.test(lowerPath)) return true;
  for (const w of questionWords) {
    if (lowerPath.includes(w)) return true;
  }
  return false;
}


// ============================================================================
// 5. TARGET: src/lib/pixelPerson.js
// ============================================================================

/**
 * Expanded skin & hair palettes with fair, peach, warm olive, and sunlit tan tones
 * to balance the existing palette (owner request 2026-11-29).
 */
export const SKIN_TONES_EXPANDED = [
  "#fce5d4", // 0: porcelain
  "#f9dfc8", // 1: fair
  "#f6d3b3", // 2: light peach (original 0)
  "#f1c27d", // 3: warm light (original 1)
  "#e2b48c", // 4: warm olive
  "#e0ac69", // 5: golden tan (original 2)
  "#d69f72", // 6: sunlit tan
  "#c68642", // 7: medium tan (original 3)
  "#a8693e", // 8: bronze (original 4)
  "#8d5524", // 9: deep brown (original 5)
  "#5c3a21", // 10: rich dark (original 6)
];

export const HAIR_COLORS_EXPANDED = [
  "#2b1d14", // dark brown
  "#141414", // black
  "#7a3e1d", // auburn
  "#c98e4a", // honey blonde
  "#5a3a28", // chestnut
  "#9a9aa3", // silver/grey
  "#e6c27a", // light blonde
  "#b84a27", // copper red
  "#d9b26f", // sandy blonde
];

/**
 * 6 new diverse office people to merge into PIXEL_LOOKS (expanding 8 -> 14 total).
 * Keep all 8 original keys intact so saved agents never lose their avatar!
 */
export const NEW_PIXEL_LOOKS = {
  architect: { skin: "#f9dfc8", hair: "#b84a27", look: "glasses" },    // Claire (Fair / Copper)
  systems:   { skin: "#f4cbb2", hair: "#d9b26f", look: "headphones" }, // Liam (Light Peach / Sandy Blonde)
  designer:  { skin: "#e2b48c", hair: "#2e231d", look: "" },           // Sofia (Warm Olive / Espresso)
  analyst:   { skin: "#d69f72", hair: "#1f1b18", look: "" },           // Mateo (Sunlit Tan / Short Fade)
  reviewer2: { skin: "#fce5d4", hair: "#5c4332", look: "glasses" },    // Hannah (Porcelain / Chestnut)
  planner:   { skin: "#eac29b", hair: "#1a1d24", look: "suit" },       // Kenji (Light Warm Tan / Suit)
};


// ============================================================================
// 6. TARGET: src/lib/workspace/office.js & src/ui/officeView.js
// ============================================================================

/**
 * New Brain Bookshelf / Terminal anchor (sits cleanly against the back wall at x=174..186,
 * right before the kitchen wall at x=188 — zero collision with DESKS or walkways).
 */
export const BRAIN_SHELF = {
  box: { x: 174, y: 1, w: 12, d: 6 },
  stand: { x: 180, y: 11 }, // walkable spot where agents stand during <rt-brain-read>
};

/**
 * 8 new sci-fi Easter egg props (wall-mounted or desk-anchored so they never block walking paths).
 * Pair with a hover tooltip in officeView.js and respect `settings.calmOffice` for any animations.
 */
export const SCIFI_PROPS = [
  { id: "stargate",       kind: "wall",  x: 118, y: 0,   tip: "Chevron 7, locked." },
  { id: "rocinante_mug",  kind: "desk",  seatRole: "builder",    tip: "Remember the Cant (and save your checkpoints)." },
  { id: "firefly_dinos",  kind: "desk",  seatRole: "builder",    tip: "Curse your sudden but inevitable betrayal!" },
  { id: "companion_cube", kind: "shelf", x: 176, y: 1,   tip: "The Enrichment Center reminds you that the Companion Cube will never threaten to stab you." },
  { id: "towel_42",       kind: "desk",  seatRole: "researcher", tip: "Don't Panic — always know where your towel is." },
  { id: "b5_blueprint",   kind: "wall",  x: 32,  y: 0,   tip: "No one ever listens to Zathras. Quietly fixing the code." },
  { id: "mini_tardis",    kind: "desk",  seatRole: "lead",       tip: "Bigger on the inside (just like your Brain vault)." },
  { id: "severance_crt",  kind: "floor", x: 248, y: 130, w: 10, d: 10, tip: "The work is mysterious and important." },
];
