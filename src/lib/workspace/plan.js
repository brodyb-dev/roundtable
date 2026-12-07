// workspace/plan.js – the Lead's plan and the Reviewer's verdicts. Pure, tested.
//
// Intake: the Lead reads the goal, the project's files and the Brain notes,
// and answers with JSON: either questions it really needs answered, or a plan
// of numbered tasks, each with a seat (who does it) and 1 to 5 done checks.
// Review: the Reviewer checks a task's work against its done checks and
// answers with JSON, one pass/fail per check.

import { readJson, shorten } from "../orchestrator.js";
import { FIT_MARGIN } from "../print3d.js";
import { isPrintProject } from "./fitGate.js";

export { isPrintProject }; // (kind, goal) -> is this a 3D-print project? (fitGate.js)

/**
 * The Lead's rule for 3D prints: a fit check names the real printable area, blocked areas and the margin.
 * (No printer model names here: they could be copied into the project's files, where the fit check looks for the printer.)
 */
export const PRINT_FIT_RULE = `This is a 3D print: the done check about fitting the printer must name the printer's printable area as its slicer profile gives it (not the brochure size), any blocked area of its plate (some printers can't print on a small area at one corner, for example 18 x 28 mm at the front-left), and a ${FIT_MARGIN} mm safety margin on every side. If the goal doesn't name the exact printer model, plan for the person to write it on the "Printer" line of printing.md. Roundtable measures the exported STL itself before review, and that measurement decides the check.`;

/** The Reviewer's rule whenever Roundtable measured (or tried to measure) a 3D model. */
export const REVIEW_FIT_RULE = `Rule for 3D prints: never pass a check that the part fits the bed or build volume from numbers in docs, notes or what the team member said. Use only the measured fit check below. If there is no measured result, that check fails. If the measured check says the part only fits when turned or moved, it passes only when printing.md or the readme tells the person exactly that; if it fits where the slicer places it, nothing about placement needs writing down. If the measured check says it MIGHT fit (tight, outline sampled), don't fail it for that alone and never ask to make the model smaller: the fit check passes only when printing.md tells the person to check the fit in the slicer, with the measured size; otherwise fail it with "add a 'check the fit in the slicer' line, with the measured size, to printing.md".`;

export const MAX_TASKS = 10;
export const MAX_CHECKS = 5;
export const MAX_QUESTIONS = 3;

const SEAT_HOW = {
  builder: "writes and changes the project's files",
  researcher: "finds facts, compares options, drafts text and notes; doesn't change files",
  reviewer: "checks work against its done checks",
  you: "the person themselves: ONLY for steps that truly can't be done without them (paying, signing, a decision only they can make, facts only they know)",
};

/** Today's date as YYYY-MM-DD (local), for due dates. */
export function today(now = new Date()) {
  const p2 = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
}

/**
 * What the Lead is asked. `seats`: the seats it may assign ({role, name}); the
 * person ("you") is one of them unless `noYou` (the project's "Don't give me tasks" switch).
 * `coach`: the person wants to do more themselves. `links`: "Builder <-> Researcher" lines the
 * person drew on the board (who should work with whom).
 */
export function intakePrompt({ goal, projectName, kind, checks = [], files = [], seats = [], answers = "", coach = false, noYou = false, links = [], wantChecks = false, buildBoundary = "", restrictions = "", now = new Date() }) {
  const all = [...seats.filter((s) => s.role !== "you"), ...(noYou ? [] : [{ role: "you", name: "You" }])];
  const seatList = all.map((s) => `- ${s.key ?? s.role}: ${s.title ?? s.name} (${SEAT_HOW[s.role] ?? "a custom role"})`).join("\n");
  return `You lead a small AI team helping the person finish a project. The person is the boss, like a company's CEO: your team does the work (aim for the AI seats to do 98% or more of it), and the person only approves the result.

Project: ${projectName} (${kind})
Goal: ${goal}
${checks.length ? `The person's done checks for the whole project:\n${checks.map((c) => `- ${c}`).join("\n")}\n` : ""}Files in the project now: ${files.length ? files.join(", ") : "none yet"}
${answers ? `\nThe person answered your questions:\n${answers}\n` : ""}
Seats (who can do a task, and who can check one):
${seatList}

Read the goal for what the person actually wants, and do exactly that; don't turn it into a bigger or different project (stick to what was asked for without expanding scope). If the goal has "Next request:" parts, plan only the newest one: the earlier requests are done (see the files), so don't redo them.
Nobody at the table can browse the web, see live prices or book anything: use typical figures and labeled estimates instead of live lookups, and write checks the AI seats can meet from what they know. A seat that can't change files still has its result saved as a note, so a Researcher's task can be checked.
You decide who works with whom: for each task pick who does it ("seat"), who checks it ("checker", a different seat; "none" only for the person's own tasks), and which earlier tasks it builds on ("uses", task numbers). Seats that build on each other's work pass notes along, so plan real teamwork: a Researcher's findings feed the Builder, the Reviewer checks, and so on.
${isPrintProject(kind, goal) ? `${PRINT_FIT_RULE}\n${buildBoundary ? `${buildBoundary}\n` : ""}` : ""}${restrictions ? `${restrictions}\n` : ""}${noYou ? "The person asked for no tasks of their own: give every task to an AI seat." : `Give the person ("you") a task ONLY when the work truly can't be done without them (paying, signing, a decision only they can make, facts only they know), with a due date when timing matters (today is ${today(now)}). Zero tasks for the person is normal and best; never ask them to look things up, check, or confirm what an AI seat can estimate.`}${coach && !noYou ? " The person wants to build their own skills: give them the parts worth learning (a first draft, a decision, a first attempt) and let the AI seats coach and check rather than do it all." : ""}${links.length ? `\nThe person wants these seats to work together: ${links.join("; ")}. Plan tasks so these pairs build on or check each other's work.` : ""}

If something essential is missing that you can't reasonably assume, ask at most ${MAX_QUESTIONS} short questions. Otherwise plan.
Answer with JSON only, in one of these two shapes:
{"questions": ["..."]}
{"summary": "one or two sentences on the approach", "notes_used": ["map.md"]${wantChecks ? `, "project_checks": ["2 to 4 pass/fail checks for the whole finished project"]` : ""}, "tasks": [{"title": "short task", "seat": "researcher", "checker": "reviewer", "uses": [], "due": "", "checks": ["a pass/fail check", "..."]}]}
Rules: use as FEW tasks as the goal needs (a small goal, like one file, is ONE task; never add extra files, READMEs or polish the person didn't ask for, because every task costs the person money); never plan a separate task that only reviews, tests or checks another task's work (each task's "checker" already does that, so it would be paid for twice); 1 to ${MAX_TASKS} tasks in order; each task has 1 to ${MAX_CHECKS} checks that can be marked pass or fail (usually 2 or 3; more only for a big task; most important first) (a README check asks only what it is and how to use it, never that it repeat figures from other files); "seat" and "checker" are the seat names before the colon above; "due" is YYYY-MM-DD or empty; "notes_used" lists the Brain notes (by file name) that shaped the plan, if any were given to you.`;
}

/**
 * Read the Lead's answer.
 * @param {string} text
 * @param {string[]} roles  roles that exist ("builder", "researcher")
 * @param {string[]} [sentNotes]  the Brain notes the Lead was given (only these can be cited)
 * @returns {{questions: string[]} | {summary: string, tasks: {n, title, seat, checks, state, round}[], notesUsed: string[]} | {error: string}}
 */
export function parseIntake(text, roles, sentNotes = [], { noYou = false } = {}) {
  const data = readJson(text);
  if (!data || typeof data !== "object") return { error: "The Lead's answer wasn't a plan the app could read. Try again, or pick another model for the Lead." };
  const questions = Array.isArray(data.questions) ? data.questions.map((q) => shorten(q, 300)).filter(Boolean).slice(0, MAX_QUESTIONS) : [];
  if (questions.length && !Array.isArray(data.tasks)) return { questions };
  const raw = Array.isArray(data.tasks) ? data.tasks : [];
  const can = [...new Set([...roles, ...(noYou ? [] : ["you"])])]; // the person is a seat unless they asked for no tasks
  const fallback = roles.includes("builder") ? "builder" : roles.find((r) => r !== "you") ?? "you";
  const checkers = [...new Set([...roles, "reviewer"])].filter((r) => r !== "you");
  // Tasks without a title are dropped BEFORE numbering, so the numbers have no gaps; "uses" written
  // with the Lead's own numbers are moved to the new ones (a task it used that was dropped is left out).
  // Duplicate review-only tasks assigned to a Reviewer (when real work tasks already exist) are also
  // dropped so we don't reassign them to the Builder and pay twice for checking work the checker already reviews.
  const titleOf = (t) => shorten(t?.title ?? t?.task ?? "", 140);
  const rawKept = raw.map((t, at) => ({ t, at })).filter(({ t }) => titleOf(t)).slice(0, MAX_TASKS);
  const isReviewOnlyTask = (t) => {
    const rawSeat = String(t?.seat ?? "").toLowerCase();
    if (!/^reviewer/.test(rawSeat)) return false;
    const title = titleOf(t);
    const reviewVerb = /^\s*(?:final\s+)?(?:review|verify|check|inspect|audit|validate|qa)\b/i.test(title);
    const buildVerb = /\b(create|write|build|design|implement|fix|add|update|edit|export|generate|make|draft)\b/i.test(title);
    return reviewVerb && !buildVerb;
  };
  const hasRealTask = rawKept.some(({ t }) => !isReviewOnlyTask(t));
  const kept = hasRealTask ? rawKept.filter(({ t }) => !isReviewOnlyTask(t)) : rawKept;
  const newNumber = new Map(kept.map(({ at }, i) => [at + 1, i + 1])); // the Lead's number -> ours
  const tasks = kept
    .map(({ t }, i) => {
      let seat = can.includes(String(t?.seat ?? "").toLowerCase()) ? String(t.seat).toLowerCase() : fallback;
      // Reviewers check work; they never do it (a Reviewer can't change files, so such a task could never pass).
      if (/^reviewer/.test(seat)) seat = fallback;
      let checker = String(t?.checker ?? "").toLowerCase();
      // Every AI task gets a checker that isn't its own doer; the person's own tasks may have none.
      if (!checkers.includes(checker) || checker === seat) {
        if (seat === "you" && (!checker || checker === "none")) checker = "none";
        else checker = checkers.find((c) => c === "reviewer" && c !== seat) ?? checkers.find((c) => c !== seat) ?? "none";
      }
      const due = /^\d{4}-\d{2}-\d{2}$/.test(String(t?.due ?? "")) ? String(t.due) : "";
      return {
        n: i + 1,
        title: titleOf(t),
        seat,
        checker,
        uses: (Array.isArray(t?.uses) ? t.uses : []).map((u) => newNumber.get(Number(u))).filter((u) => Number.isInteger(u) && u >= 1 && u <= i),
        ...(due ? { due } : {}),
        checks: (Array.isArray(t?.checks) ? t.checks : []).map((c) => shorten(c, 200)).filter(Boolean).slice(0, MAX_CHECKS),
        state: "todo",
        round: 0,
      };
    });
  if (!tasks.length) return { error: "The Lead didn't write any tasks. Try again with a clearer goal, or pick another model for the Lead." };
  for (const t of tasks) if (!t.checks.length) t.checks = ["The task is done as described"];
  const sent = new Set(sentNotes);
  const notesUsed = (Array.isArray(data.notes_used) ? data.notes_used : []).map(String).filter((p) => sent.has(p));
  const projectChecks = (Array.isArray(data.project_checks) ? data.project_checks : []).map((c) => shorten(c, 200)).filter(Boolean).slice(0, MAX_CHECKS);
  return { summary: shorten(data.summary ?? "", 400), tasks, notesUsed, ...(projectChecks.length ? { projectChecks } : {}) };
}

/** The plain-words picture of how a plan runs, for the Plan view. */
export function howItWorks(tasks) {
  const yours = tasks.filter((t) => t.seat === "you").length;
  return `The Lead split the goal into ${tasks.length} ${tasks.length === 1 ? "task" : "tasks"} and chose who does each one, who checks it, and what it builds on. Tasks run in order. When a task is done, its checker marks each done check pass or fail; a failed check goes back to whoever did it, up to the round limit. ${yours ? `${yours} ${yours === 1 ? "task is" : "tasks are"} yours: the table waits until you tick ${yours === 1 ? "it" : "each one"} done. ` : ""}When every task passes, the Lead sums up.`;
}

/** One task as "Researcher does it, Reviewer checks it, builds on 1 and 2, due 2026-12-01". */
export function taskFlow(task, nameOf = (r) => r) {
  const who = task.seat === "you" ? "You do it" : `${nameOf(task.seat)} does it`;
  const check = task.checker && task.checker !== "none" ? `, ${nameOf(task.checker)} checks it` : "";
  const uses = task.uses?.length ? `, builds on ${task.uses.join(" and ")}` : "";
  const due = task.due ? `, due ${task.due}` : "";
  return `${who}${check}${uses}${due}`;
}

/** "2 / 6 done" */
export function progressText(tasks = []) {
  return `${tasks.filter((t) => t.state === "passed").length} / ${tasks.length} done`;
}

/**
 * What the Reviewer is asked about one task. The parts that stay the same between rounds (goal, files)
 * come first, so providers that reuse the start of a prompt charge less on rounds 2 and 3.
 * workerHandoff: the worker's note for the team (why they did it that way). The Reviewer may leave
 * a short caveat of its own ("handoff" in the JSON), which later tasks are told.
 */
export function reviewPrompt({ goal, task, files, workerText, workerHandoff = "", fitFacts = "", restrictions = "" }) {
  const last = (task.lastReview ?? []).length ? `\nYour check last round: ${task.lastReview.map((c, i) => `${i + 1} ${c.pass ? "passed" : "failed"}`).join(", ")}. Keep a check that passed as passed unless the new work broke it; judge the failed ones again.\n` : "";
  return `You review one task of a project. Be strict but fair: a check passes only if the files really meet it.
Today is ${today()}. Nobody on the team can browse the web or book anything: clearly labeled estimates count as meeting price, cost or source checks; fail only what is missing, wrong or not done. A result Roundtable saved under notes/ counts as saved in the project.

Goal of the project: ${goal}
${restrictions ? `\n${restrictions}\n` : ""}
${files}

Task ${task.n}: ${task.title}
Done checks:
${task.checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}
${fitFacts ? `\n${REVIEW_FIT_RULE}\n${fitFacts}\n` : ""}
What the team member said they did (claims to check against the files, not evidence):
${workerText || "(nothing)"}
${workerHandoff ? `\nTheir note for the team (why they did it this way): ${workerHandoff}\n` : ""}${last}
Answer with JSON only:
{"checks": [{"why": "short reason", "pass": true}, ...one per check, in order], "summary": "one sentence", "handoff": "optional: one short caveat for the next teammate, or leave it out"}`;
}

/**
 * Read the Reviewer's answer.
 * @returns {{checks: {check, pass, why}[], pass: boolean, summary: string, failing: string[]}}
 *   An answer the app can't read counts as a fail, so nothing slips through unchecked.
 */
export function parseReview(text, task) {
  const data = readJson(text);
  const rows = Array.isArray(data?.checks) ? data.checks : [];
  const checks = task.checks.map((check, i) => {
    const r = rows[i];
    const pass = r === true || r?.pass === true || /^pass/i.test(String(r?.pass ?? r?.result ?? ""));
    return { check, pass, why: shorten(r?.why ?? r?.reason ?? (r ? "" : "The Reviewer didn't answer this check."), 200) };
  });
  const failing = checks.filter((c) => !c.pass).map((c) => c.check);
  const handoff = typeof data?.handoff === "string" ? shorten(data.handoff, 300) : "";
  return { checks, pass: failing.length === 0, summary: shorten(data?.summary ?? "", 300), failing, handoff };
}

/** The plain-words message when a task still fails after the last round. */
export function stuckMessage(task, failing, cap) {
  return `Task ${task.n} ("${task.title}") still fails after ${cap} ${cap === 1 ? "round" : "rounds"}, so the run stopped here. Still failing: ${failing.map((f) => `"${f}"`).join(", ")}. You can tell the Builder what to change (type @Builder ...), change the checks, or press "Try again".`;
}

// ---------- teamwork: who talks to whom, hand-off notes, one question to a teammate ----------

/**
 * Pure: the lines between seats on the Team board. With `links` (drawn by the person) those are the
 * "talks to" lines; the plan adds "checks" (doer to checker) and "hands off" (an earlier task's seat
 * to the seat that builds on it) lines. Each pair appears once.
 * @returns {{a: string, b: string, kind: "talks"|"checks"|"hands"}[]}  seat keys ("you" for the person)
 */
export function teamLinks(tasks = [], links = []) {
  const out = [];
  const key = (a, b) => [a, b].sort().join("|");
  const seen = new Set();
  const push = (a, b, kind) => {
    if (!a || !b || a === b || a === "none" || b === "none" || seen.has(key(a, b))) return;
    seen.add(key(a, b));
    out.push({ a, b, kind });
  };
  for (const l of links) push(l.a, l.b, "talks");
  for (const t of tasks) {
    if (t.checker && t.checker !== "none") push(t.seat, t.checker, "checks");
    for (const u of t.uses ?? []) push(tasks.find((x) => x.n === u)?.seat, t.seat, "hands");
  }
  return out;
}

/** Pure: may seat `from` ask seat `to` a question? Only along a line on the board. */
export function canTalk(tasks, links, from, to) {
  return teamLinks(tasks, links).some((l) => (l.a === from && l.b === to) || (l.a === to && l.b === from));
}

const HANDOFF = /<handoff>([\s\S]*?)<\/handoff>/i;
// The answer was cut off before </handoff>: only a tag that starts a line near the end counts,
// so a mention of "<handoff>" mid-answer (e.g. explaining the format) doesn't swallow the rest.
const HANDOFF_UNCLOSED = /(?:^|\n)[ \t]*<handoff>([\s\S]{1,1200})$/i;
// A model that forgot the tag: "## Handoff" alone on its line, or "**Handoff:**" / "**Note for the team:**"
// with the colon, at the end. ("## Handoff procedure" or "**Handoff** happens at noon" are real text.)
const HANDOFF_MD = /(?:^|\n)(?:#{1,3}[ \t]*Handoff:?[ \t]*\n|\*\*(?:Handoff|Note for (?:the )?team(?:mates)?)(?::\*\*|\*\*:))[ \t]*([\s\S]{10,900})$/i;
const ASK = /<rt-ask\s+to\s*=\s*(["'])(.+?)\1\s*>([\s\S]*?)<\/rt-ask>/i; // to="X" or to='X' (to="O'Brien" works too)

/**
 * Pure: take the hand-off note out of an answer. Returns the answer without it, and the note (short).
 * Reads, in order: <handoff>...</handoff>, a <handoff> cut off at the end, a "## Handoff" heading at the end.
 * With `fallbackFiles` (the files the seat changed), a seat that wrote no note still passes one on
 * (the files plus its first real line), so the chain of notes never goes blank.
 */
export function takeHandoff(text, { fallbackFiles = null } = {}) {
  const raw = String(text ?? "");
  let clean = raw;
  let handoff = "";
  const xml = HANDOFF.exec(raw);
  const unclosed = !xml && HANDOFF_UNCLOSED.exec(raw);
  const md = !xml && !unclosed && HANDOFF_MD.exec(raw);
  if (xml) (handoff = xml[1]), (clean = raw.replace(new RegExp(HANDOFF.source, "gi"), ""));
  else if (unclosed) (handoff = unclosed[1]), (clean = raw.slice(0, unclosed.index));
  else if (md) (handoff = md[1]), (clean = raw.slice(0, md.index));
  clean = clean.replace(/<rt-ask[^>]*>[\s\S]*?<\/rt-ask>|<\/?rt-ask[^>]*>/gi, "").trim();
  handoff = shorten(handoff, 700);
  if (!handoff && fallbackFiles && (clean || fallbackFiles.length)) {
    const first = clean.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 15) ?? "";
    const touched = fallbackFiles.length ? `Files touched: ${fallbackFiles.slice(0, 5).join(", ")}. ` : "";
    handoff = shorten(`${touched}${first}`, 300);
  }
  return { text: clean, handoff };
}

/** Pure: a question to a teammate in an answer (<rt-ask to="Researcher">...</rt-ask>), or null. */
export function takeAsk(text) {
  const m = ASK.exec(String(text ?? ""));
  return m ? { to: m[2].trim(), question: shorten(m[3].replace(/\s+/g, " ").trim(), 500) } : null;
}

/** Pure: does a Reviewer's feedback say it couldn't see the work (rather than judging it)? */
export function reviewerCantSee(text) {
  // Only phrases about the Reviewer itself not seeing the work ("I can't see the file", "provide the
  // README for review"), not judgments like "the total is not shown in the table".
  const t = String(text ?? "");
  return /\b(I|we)\s+(can(no|')t|could(n't| not)|am unable to|was unable to|did(n't| not))\s+(see|view|read|access|open)\s+(the\s+|any\s+|its\s+)?(file|files|readme|contents?|work|project|attachment)\b/i.test(t) ||
    /\b(provide|attach|paste|include)\b.{0,30}\b(the|existing)\s+(file|readme(\.md)?|contents?|text of)\b.{0,30}\b(review|to check|to verify)\b/i.test(t) ||
    /\b(no|not given|wasn't given|weren't given)\s+(file|content|access)\b.{0,20}\b(to review|was shown|were shown|to check)\b/i.test(t);
}
