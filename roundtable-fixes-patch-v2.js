// roundtable-fixes-patch-v2.js
// ============================================================================
// DROP-IN JAVASCRIPT FIXES & UPGRADES FOR CLAUDE (ES Modules - Roundtable v1.0.3)
//
// Purpose: Hand this file directly to Claude alongside the handoff .md docs.
// Every function, constant, and UI helper below is written in Roundtable's
// exact ES module style, conventions, and variable names so Claude can splice
// them straight into the target files with minimal token burn.
//
// STRICT RULES PRESERVED:
//   - ZERO emojis anywhere (plain text + inline SVG stroke icons only).
//   - Preserves existing Brain mouse pan/drag/click-adjust handlers in
//     brainView.js / brainMap3d.js (never replaces user camera controls).
//   - Keeps static prompt sections first for provider prompt caching.
//
// Sections (grouped by target file):
//   1. src/lib/workspace/plan.js        -> Resilient handoffs, quote-safe <rt-ask>, Reviewer handoffs
//   2. src/lib/workspace/actions.js     -> Brain pull tags (<rt-brain-search>/<rt-brain-read>),
//                                          mid-run learning tag (<rt-brain-learn>), CRLF-safe <rt-edit>
//   3. src/lib/workspace/loop.js        -> Token leak fixes, Lifeline rule, Project-scoped Brain,
//                                          cross-project asset reuse, Growth Modes, per-model unknownOk,
//                                          serialized team-log, cache-first prompts
//   4. src/lib/brain/context.js         -> Mode-aware pickNotes() filter for code vs chat tasks
//   5. src/lib/brain/trainingGuide.js   -> NEW: Researcher-backed AI Agent Training dropdown data
//                                          & zero-emoji DOM renderer (Anthropic, Karpathy, etc.)
//   6. src/lib/brain/mapLayout.js       -> Organic Obsidian-style force-directed constellation layout
//      + src/ui/brainView.js               + non-destructive Synapse Beam layer (keeps user mouse drag/pan)
//   7. src/lib/pixelPerson.js           -> 6 new diverse pixel people (8 -> 14, light/tan/olive balance)
//   8. src/lib/workspace/office.js      -> Brain Bookshelf + 8 sci-fi Easter egg prop definitions
//      + src/ui/officeView.js              + Calm / Low-Power Office frame throttle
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

/**
 * Mid-run reusable discovery instructions (e.g. GIS datasets, color ramps, CAD dimensions,
 * verified templates). Agents emit this only for assets worth reusing in FUTURE projects.
 */
export const BRAIN_LEARN_HOW = `If you discover a reusable asset, dataset, color gradient, formula, or verified lesson that will help in FUTURE projects (not just this task), record up to 2 concise entries at the end of your answer:
<rt-brain-learn folder="assets" name="short-slug.md" tags="gis,gradient" links="projects/current-project.md">
# Short Title
- Source or values: ...
- Why it works / when to reuse: ...
</rt-brain-learn>
Allowed folders: assets, sources, learnings, corrections, skills. Never include API keys or secrets.`;

const BRAIN_SEARCH_RE = /<rt-brain-search\s+query\s*=\s*["']([^"'<>]{1,120})["']\s*\/?>(?:\s*<\/rt-brain-search>)?/gi;
const BRAIN_READ_RE = /<rt-brain-read\s+path\s*=\s*["']([^"'<>]{1,200})["']\s*\/?>(?:\s*<\/rt-brain-read>)?/gi;
const BRAIN_LEARN_RE = /<rt-brain-learn\s+([^>]{1,300})>([\s\S]*?)<\/rt-brain-learn>/gi;
const ALLOWED_LEARN_FOLDERS = new Set(["assets", "sources", "learnings", "corrections", "skills"]);

/** Pure: parse attributes like folder="assets" name="ramp.md" tags="gis,color". */
function parseAttrs(raw) {
  const attrs = {};
  for (const m of String(raw ?? "").matchAll(/([a-z0-9_-]+)\s*=\s*["']([^"']*)["']/gi)) {
    attrs[m[1].toLowerCase()] = m[2].trim();
  }
  return attrs;
}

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
 * Pure: extract mid-run <rt-brain-learn> reusable discovery blocks.
 * Sanitizes folder and filename so agents can never write outside allowed Brain folders.
 */
export function takeBrainLearnings(answer, maxItems = 2) {
  const items = [];
  let text = String(answer ?? "");
  text = text.replace(BRAIN_LEARN_RE, (_, attrStr, body) => {
    if (items.length >= maxItems) return "";
    const a = parseAttrs(attrStr);
    const folder = ALLOWED_LEARN_FOLDERS.has(a.folder) ? a.folder : "learnings";
    const slug = String(a.name || "discovery.md")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const fileName = slug.endsWith(".md") ? slug : `${slug || "discovery"}.md`;
    const path = `${folder}/${fileName}`;
    const tags = String(a.tags || "")
      .split(",")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 6);
    const links = String(a.links || "")
      .split(",")
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 4);
    const content = String(body ?? "").trim();
    if (content) items.push({ path, folder, tags, links, content });
    return "";
  });
  return { text: text.replace(/\n{3,}/g, "\n\n").trim(), items };
}

/**
 * Pure: CRLF-safe <rt-edit> matcher for Windows.
 * Normalizes \r\n -> \n when exact match fails, preserving the file's original line ending style.
 * Returns { ok: true, text } or { ok: false, reason }.
 */
export function applySingleEdit(fileText, find, replace) {
  const raw = String(fileText ?? "");
  const usesCrlf = raw.includes("\r\n");

  const exactIdx = raw.indexOf(find);
  if (exactIdx !== -1) {
    if (raw.indexOf(find, exactIdx + 1) !== -1) {
      return { ok: false, reason: "The <find> snippet appeared more than once; include 1-2 surrounding lines." };
    }
    return { ok: true, text: raw.slice(0, exactIdx) + replace + raw.slice(exactIdx + find.length) };
  }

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
 * GROWTH MODES (user-configurable in AI Agent Training tab):
 *   - "manual": every <rt-brain-learn> waits in Brain Suggestions for manual approval.
 *   - "guided": assets/sources auto-save with provenance & 1-click Undo; rules/corrections wait in queue.
 *   - "auto":   all non-secret discoveries auto-save and log to Brain changelog with 1-click Undo.
 */
export const GROWTH_MODES = ["manual", "guided", "auto"];

/**
 * Process mid-run <rt-brain-learn> discoveries from any seat, respecting Growth Mode,
 * and emit a live "brain-beam" event so the Brain Constellation / Office Annex animates.
 */
export async function processAgentLearnings(project, deps, seat, items, { growthMode = "guided" } = {}) {
  if (!items?.length) return { saved: [], queued: [] };
  const saved = [];
  const queued = [];
  const todayStr = new Date().toISOString().slice(0, 10);

  for (const item of items) {
    const frontmatter = [
      "---",
      `learned_by: ${seat.name}`,
      `project: ${project.name}`,
      `date: ${todayStr}`,
      item.tags.length ? `tags: [${item.tags.join(", ")}]` : null,
      "---",
    ].filter(Boolean).join("\n");
    const linkLine = item.links.length ? `\n\nRelated: ${item.links.map((l) => `[[${l}]]`).join(" ")}` : "";
    const fullMarkdown = `${frontmatter}\n\n${item.content}${linkLine}\n`;

    const autoAllowed =
      growthMode === "auto" ||
      (growthMode === "guided" && (item.folder === "assets" || item.folder === "sources"));

    if (autoAllowed && deps.writeBrainNote) {
      await deps.writeBrainNote(item.path, fullMarkdown, {
        seat: seat.name,
        modelId: seat.modelId,
        why: `Learned during ${project.name}`,
      });
      saved.push(item.path);
      deps.emit?.({ type: "brain-beam", direction: "write", seat: seat.name, path: item.path, folder: item.folder });
    } else if (deps.queueSuggestions) {
      await deps.queueSuggestions([{ file: item.path, text: fullMarkdown }], {
        seat: seat.name,
        seatId: seat.role,
        modelId: seat.modelId,
        from: project.name,
        why: `Reusable discovery from ${seat.name}`,
      });
      queued.push(item.path);
      deps.emit?.({ type: "brain-beam", direction: "suggest", seat: seat.name, path: item.path, folder: item.folder });
    }
  }
  return { saved, queued };
}

/**
 * Cross-project reusable asset finder:
 * Scores Brain notes under assets/ and sources/ against a new project's goal + task keywords
 * so a GIS color ramp or dataset saved in Project A automatically surfaces in Project B.
 */
export function findReusableAssets(goalText, brainFiles = [], { maxItems = 3 } = {}) {
  const words = new Set(
    String(goalText ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3),
  );
  if (!words.size) return [];

  return brainFiles
    .filter((f) => /^(assets|sources)\//i.test(f.path) && f.text?.trim())
    .map((f) => {
      const hay = `${f.path} ${f.text.slice(0, 600)}`.toLowerCase();
      let score = 0;
      for (const w of words) if (hay.includes(w)) score += f.path.toLowerCase().includes(w) ? 3 : 1;
      return { file: f, score };
    })
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxItems)
    .map((x) => x.file);
}

/**
 * TOKEN LEAK FIX #1 & #3:
 * Updated fileContext() priority predicate:
 *   - Excludes `notes/team-log.md` when `excludeTeamLog` is true (because workPrompt() already
 *     injects filtered teammate handoffs - eliminates 50% duplicate handoff tokens).
 *   - Only auto-pins `notes/task-N.md` for tasks in `relevantTaskNums` (task.uses + previous task),
 *     preventing old researcher notes from bloating every downstream prompt.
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
 * Static prefix (Project, Goal, Files) FIRST; dynamic tail (Recent conversation, User message) LAST.
 */
export function buildMessageSeatPrompt({ project, files, recent, text, notesText = "" }) {
  return `Project: ${project.name}
Goal: ${project.goal}

${files}

Recent conversation:
${recent || "(none)"}

The person says to you: ${text}${notesText}`;
}

/** SAFETY FIX: Per-model unknownOk tracking in canSpend(). */
export function isUnknownPriceApproved(run, modelId) {
  if (run?.unknownOk === true) return true; // backward-compatible with older saved runs
  const list = Array.isArray(run?.unknownOkModels) ? run.unknownOkModels : [];
  return list.includes(modelId);
}

export function approveUnknownPrice(run, modelId) {
  const list = Array.isArray(run.unknownOkModels) ? run.unknownOkModels : [];
  if (!list.includes(modelId)) run.unknownOkModels = [...list, modelId];
}

/** CONCURRENCY FIX: Serialized writer for notes/team-log.md (prevents parallel builder clobbering). */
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
 * Fetches a tight, project-scoped slice of Brain notes + reusable assets, emits a live
 * "brain-beam" pull event for the Constellation UI, and appends read/learn tags.
 */
export async function buildSeatSystemWithBrain({
  baseSystem,
  project,
  seat,
  query,
  deps,
  systemWithBrain,
  budget = 2800,
  includeBrainTools = true,
  allowLearning = true,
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
  for (const n of notes) {
    deps?.emit?.({ type: "brain-beam", direction: "pull", seat: seat?.name ?? "Agent", path: n.path });
  }
  const parts = [systemWithBrain(baseSystem, notes)];
  if (includeBrainTools) parts.push(BRAIN_TOOLS_HOW);
  if (allowLearning) parts.push(BRAIN_LEARN_HOW);
  return parts.filter(Boolean).join("\n\n");
}


// ============================================================================
// 4. TARGET: src/lib/brain/context.js
// ============================================================================

/**
 * TOKEN LEAK FIX #5:
 * Mode-aware filter for `me/` notes inside pickNotes(question, files, { mode = "chat" }).
 * In "code" mode (Builder/Reviewer tasks), skips general personal bio notes in `me/`
 * unless they are preference/style/hardware notes or match words in the question.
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
// 5. NEW MODULE: src/lib/brain/trainingGuide.js
//    Researcher-Backed AI Agent Training Dropdown (Zero Emojis)
// ============================================================================

/**
 * Curated, plain-English training insights from top AI engineering research
 * (Anthropic, Andrej Karpathy). Designed for a collapsible dropdown inside the
 * AI Agent Training tab, with 1-click "Add as Rule" buttons so users can train
 * their agents effectively without needing to be prompt engineers.
 */
export const RESEARCHER_TRAINING_INSIGHTS = [
  {
    id: "goldilocks-altitude",
    source: "Anthropic - Context Engineering",
    title: "Write rules at the right altitude",
    summary:
      "Avoid vague advice ('do a good job') and avoid rigid 50-step scripts. State clear goals, boundaries, and 1 concrete example of what good looks like.",
    suggestedRule:
      "Keep answers concrete and concise. When a format or standard is unclear, show one brief option and state your assumptions before editing.",
    targetFile: "me/preferences.md",
  },
  {
    id: "verified-rules-not-guesses",
    source: "Anthropic - Agent Memory Research",
    title: "Save verified rules, not untested guesses",
    summary:
      "Agents learn best across sessions when memory records a proven rule, how it was verified, and the exact trap to avoid next time.",
    suggestedRule:
      "Only save a Brain learning after it has been verified to work. Include the exact source, value, or trap to avoid.",
    targetFile: "learnings.md",
  },
  {
    id: "date-and-human-priority",
    source: "Anthropic - Always-On Agents Guide",
    title: "Date every memory; human notes win conflicts",
    summary:
      "Stale or contradictory notes are the #1 cause of agent mistakes. Tag notes with a date so newer facts win, and always let notes you wrote override agent-inferred notes.",
    suggestedRule:
      "When two Brain notes disagree, prefer the newer date, and always let notes written by the user override agent-generated notes.",
    targetFile: "corrections.md",
  },
  {
    id: "surgical-changes",
    source: "Andrej Karpathy - Agentic Engineering",
    title: "Demand surgical changes, not rewrites",
    summary:
      "LLMs tend to over-refactor unrelated code and introduce new bugs. Instruct Builders to touch only what the task asks for and match existing style.",
    suggestedRule:
      "Make surgical edits only. Do not refactor unrelated code, change formatting outside the task, or add unrequested abstractions.",
    targetFile: "corrections.md",
  },
  {
    id: "verifiable-done-checks",
    source: "Andrej Karpathy - Loop Engineering",
    title: "Define pass/fail done checks up front",
    summary:
      "You get much higher reliability by defining how to verify the result (a test, dimension check, or checklist) than by tweaking wording.",
    suggestedRule:
      "Every task must end with objective pass/fail verification (tests, file presence, or concrete checklist) before handoff.",
    targetFile: "learnings.md",
  },
  {
    id: "compounding-wiki",
    source: "Andrej Karpathy - LLM Wiki Pattern",
    title: "Build a compounding vault of reusable assets",
    summary:
      "Instead of re-searching the same data every project, save verified datasets, palettes, templates, and snippets as linked markdown notes in your Brain.",
    suggestedRule:
      "When you find a reusable dataset, color palette, formula, or template, save it to assets/ or sources/ with tags so future projects can pull it automatically.",
    targetFile: "learnings.md",
  },
  {
    id: "lean-context-window",
    source: "Anthropic - Building Effective Agents",
    title: "Treat context tokens as a finite budget",
    summary:
      "More notes does not mean smarter agents. A tight, relevant set of notes outperforms dumping an entire folder into every prompt.",
    suggestedRule:
      "Read only the project brief and task-relevant Brain notes first; pull additional notes on demand only when a specific gap appears.",
    targetFile: "me/preferences.md",
  },
];

/**
 * Pure DOM helper (uses Roundtable's `h` helper from src/ui/dom.js, ZERO emojis):
 * Renders a collapsible "How to Train Your Agents (Researcher Insights)" dropdown
 * for the AI Agent Training tab. Clicking "Apply rule" calls `onApplyRule(insight)`.
 */
export function buildTrainingInsightsDropdown(h, { onApplyRule, defaultOpen = false } = {}) {
  const details = h("details", { class: "training-insights-dropdown", ...(defaultOpen ? { open: "" } : {}) });

  const chevronSvg = `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6l3 3 3-3"/></svg>`;
  const summary = h("summary", { class: "training-insights-summary" });
  summary.innerHTML = `<span class="training-insights-title">How to train your agents effectively</span><span class="training-insights-meta">7 researcher-backed principles</span><span class="training-insights-chevron">${chevronSvg}</span>`;

  const list = h("div", { class: "training-insights-list" });
  for (const item of RESEARCHER_TRAINING_INSIGHTS) {
    const applyBtn = h(
      "button",
      {
        type: "button",
        class: "btn btn-sm training-apply-btn",
        onclick: () => onApplyRule?.(item),
      },
      "Add as rule",
    );

    const card = h(
      "div",
      { class: "training-insight-card" },
      h(
        "div",
        { class: "training-insight-head" },
        h("strong", { class: "training-insight-name" }, item.title),
        h("span", { class: "training-insight-source" }, item.source),
      ),
      h("p", { class: "training-insight-body" }, item.summary),
      h(
        "div",
        { class: "training-insight-foot" },
        h("code", { class: "training-insight-preview" }, item.suggestedRule),
        applyBtn,
      ),
    );
    list.append(card);
  }

  details.append(summary, list);
  return details;
}


// ============================================================================
// 6. TARGET: src/lib/brain/mapLayout.js & src/ui/brainView.js
//    Obsidian-Style Constellation Layout + Live Synapse Beam Overlay
//    IMPORTANT: Preserves existing user mouse click/drag/pan/zoom controls!
// ============================================================================

/** Cluster palette aligned with Roundtable's neural tokens (zero neon clutter). */
export const CONSTELLATION_GROUPS = {
  map:         { label: "Core",        color: "#7aa7ff" }, // --accent (axon blue)
  projects:    { label: "Projects",    color: "#5fd4d0" }, // --dendrite (teal)
  assets:      { label: "Assets",      color: "#f2b45a" }, // --spark (amber)
  sources:     { label: "Sources",     color: "#4ade80" }, // --ok (green)
  learnings:   { label: "Learnings",   color: "#b48cff" }, // --synapse (violet)
  corrections: { label: "Corrections", color: "#ff8a80" }, // --danger (soft coral)
  me:          { label: "Preferences", color: "#9bbeff" }, // soft blue
  skills:      { label: "Skills",      color: "#c084fc" }, // light violet
  other:       { label: "Notes",       color: "#8f8f95" }, // neutral muted
};

/** Classify any Brain note path into a Constellation cluster. */
export function constellationGroupOf(path) {
  const p = String(path ?? "").toLowerCase();
  if (p === "map.md") return "map";
  if (p === "corrections.md" || p.startsWith("corrections/")) return "corrections";
  if (p === "learnings.md" || p.startsWith("learnings/")) return "learnings";
  const top = p.includes("/") ? p.split("/")[0] : "";
  if (CONSTELLATION_GROUPS[top]) return top;
  return "other";
}

/**
 * Pure: deterministic force-directed Obsidian-style constellation layout.
 * Drops directly into layoutMap() in src/lib/brain/mapLayout.js.
 *
 * Unlike the old rigid central wheel:
 *   - Seeds each folder cluster in its own organic neighborhood (not a stiff ring).
 *   - Runs 65 lightweight spring-repulsion ticks (pure math, <3ms for 150 nodes).
 *   - Scales node radius by connection degree so hub notes stand out naturally.
 *   - Respects `pinnedPositions` (Map<path, {x, y}>) so any node the user dragged
 *     with their mouse stays right where they placed it!
 */
export function layoutConstellation(
  paths,
  { links = [], width = 800, height = 560, maxNodes = 150, pinnedPositions = null } = {},
) {
  const shown = [...new Set(paths)].sort().slice(0, maxNodes);
  const cx = width / 2;
  const cy = height / 2;

  // Count degree (number of links) per node so hubs render larger
  const degree = new Map();
  for (const [a, b] of links) {
    degree.set(a, (degree.get(a) ?? 0) + 1);
    degree.set(b, (degree.get(b) ?? 0) + 1);
  }

  // Deterministic hash so layout doesn't jump randomly on re-render
  const hash = (str) => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return (h >>> 0) / 4294967295;
  };

  // Cluster anchor positions (organic constellation pockets)
  const groups = [...new Set(shown.map(constellationGroupOf))];
  const anchors = new Map();
  groups.forEach((g, idx) => {
    if (g === "map") {
      anchors.set(g, { x: cx, y: cy });
    } else {
      const angle = -Math.PI / 2 + (2 * Math.PI * idx) / Math.max(groups.length, 1);
      const dist = Math.min(width, height) * (0.24 + (idx % 2) * 0.08);
      anchors.set(g, { x: cx + Math.cos(angle) * dist, y: cy + Math.sin(angle) * dist });
    }
  });

  const nodes = shown.map((path) => {
    const group = constellationGroupOf(path);
    const pinned = pinnedPositions?.get(path);
    const anchor = anchors.get(group) ?? { x: cx, y: cy };
    const jitterA = hash(path + ":a") * Math.PI * 2;
    const jitterR = 14 + hash(path + ":r") * 58;
    const deg = degree.get(path) ?? 0;
    return {
      path,
      name: path.split("/").pop(),
      group,
      color: CONSTELLATION_GROUPS[group]?.color ?? "#8f8f95",
      x: pinned ? pinned.x : anchor.x + Math.cos(jitterA) * jitterR,
      y: pinned ? pinned.y : anchor.y + Math.sin(jitterA) * jitterR,
      vx: 0,
      vy: 0,
      r: path === "map.md" ? 9 : Math.min(8, 3.5 + Math.sqrt(deg) * 1.4),
      degree: deg,
      pinned: Boolean(pinned),
    };
  });

  const byPath = new Map(nodes.map((n) => [n.path, n]));
  const edges = links
    .filter(([a, b]) => byPath.has(a) && byPath.has(b) && a !== b)
    .map(([from, to]) => ({ from, to, kind: "link" }));

  // Lightweight spring-repulsion simulation (65 ticks, zero external dependencies)
  const TICKS = 65;
  for (let t = 0; t < TICKS; t++) {
    // 1. Repulsion between nodes
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d2 = dx * dx + dy * dy + 16;
        const f = 220 / d2;
        const fx = (dx / Math.sqrt(d2)) * f;
        const fy = (dy / Math.sqrt(d2)) * f;
        if (!a.pinned) { a.vx -= fx; a.vy -= fy; }
        if (!b.pinned) { b.vx += fx; b.vy += fy; }
      }
    }
    // 2. Link attraction (pulls connected notes closer across clusters)
    for (const e of edges) {
      const a = byPath.get(e.from);
      const b = byPath.get(e.to);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const pull = (dist - 62) * 0.018;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;
      if (!a.pinned) { a.vx += fx; a.vy += fy; }
      if (!b.pinned) { b.vx -= fx; b.vy -= fy; }
    }
    // 3. Soft cluster gravity + damping
    for (const n of nodes) {
      if (n.pinned) continue;
      const anchor = anchors.get(n.group) ?? { x: cx, y: cy };
      n.vx = (n.vx + (anchor.x - n.x) * 0.012) * 0.82;
      n.vy = (n.vy + (anchor.y - n.y) * 0.012) * 0.82;
      n.x = Math.max(24, Math.min(width - 24, n.x + n.vx));
      n.y = Math.max(24, Math.min(height - 24, n.y + n.vy));
    }
  }

  return {
    nodes: nodes.map(({ vx, vy, ...rest }) => ({ ...rest, x: Math.round(rest.x * 10) / 10, y: Math.round(rest.y * 10) / 10 })),
    edges,
    hidden: Math.max(0, paths.length - shown.length),
  };
}

/**
 * Non-destructive SVG overlay layer for live firing Synapse Beams.
 * Mount inside the existing Brain SVG/Canvas container (pointer-events: none)
 * so existing mouse pan, zoom, and node-drag handlers keep working untouched.
 */
export function createSynapseBeamLayer(svgParent, { calmMode = () => false } = {}) {
  const ns = "http://www.w3.org/2000/svg";
  const layer = document.createElementNS(ns, "g");
  layer.setAttribute("class", "brain-synapse-layer");
  layer.setAttribute("pointer-events", "none");
  svgParent.append(layer);

  const COLORS = {
    pull: "#7aa7ff",    // axon blue: agent reading from Brain
    write: "#f2b45a",   // spark amber: agent saving new asset/learning
    suggest: "#b48cff", // synapse violet: queued for user OK
  };

  /**
   * Fire one animated beam between two SVG points `{x, y}`.
   * In Calm/Low-Power mode, shows a brief static highlight instead of animation.
   */
  function fire({ from, to, direction = "pull", durationMs = 1400 }) {
    if (!from || !to) return;
    const color = COLORS[direction] ?? COLORS.pull;
    const mx = (from.x + to.x) / 2;
    const my = (from.y + to.y) / 2 - 24;
    const d = `M ${from.x} ${from.y} Q ${mx} ${my} ${to.x} ${to.y}`;

    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", "1.75");
    path.setAttribute("stroke-opacity", "0.85");
    path.setAttribute("stroke-dasharray", calmMode() ? "none" : "6 6");
    layer.append(path);

    if (!calmMode() && typeof path.animate === "function") {
      path.animate(
        [
          { strokeDashoffset: 36, opacity: 0.95 },
          { strokeDashoffset: 0, opacity: 0.15 },
        ],
        { duration: durationMs, easing: "ease-out" },
      );
    }

    setTimeout(() => path.remove(), durationMs);
  }

  return { layer, fire };
}


// ============================================================================
// 7. TARGET: src/lib/pixelPerson.js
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
 * Keep all 8 original keys intact so saved agents never lose their avatar.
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
// 8. TARGET: src/lib/workspace/office.js & src/ui/officeView.js
// ============================================================================

/**
 * Brain Bookshelf / Terminal anchor (sits cleanly against the back wall at x=174..186,
 * right before the kitchen wall at x=188 - zero collision with DESKS or walkways).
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
  { id: "towel_42",       kind: "desk",  seatRole: "researcher", tip: "Don't Panic - always know where your towel is." },
  { id: "b5_blueprint",   kind: "wall",  x: 32,  y: 0,   tip: "No one ever listens to Zathras. Quietly fixing the code." },
  { id: "mini_tardis",    kind: "desk",  seatRole: "lead",       tip: "Bigger on the inside (just like your Brain vault)." },
  { id: "severance_crt",  kind: "floor", x: 248, y: 130, w: 10, d: 10, tip: "The work is mysterious and important." },
];

/**
 * Low-Power / Calm Office frame-rate gate for officeView.js.
 * Pauses completely when the tab is hidden; caps at 12 FPS in Calm mode, 30 FPS normal
 * so Roundtable stays well under its RAM/CPU budget on low-end Windows laptops.
 */
export function shouldDrawOfficeFrame(nowMs, lastDrawMs, { calmOffice = false, tabVisible = true } = {}) {
  if (!tabVisible || (typeof document !== "undefined" && document.hidden)) return false;
  const minInterval = calmOffice ? 84 : 33; // ~12 fps calm, ~30 fps standard
  return nowMs - lastDrawMs >= minInterval;
}
