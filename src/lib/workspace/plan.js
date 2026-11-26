// workspace/plan.js – the Lead's plan and the Reviewer's verdicts. Pure, tested.
//
// Intake: the Lead reads the goal, the project's files and the Brain notes,
// and answers with JSON: either questions it really needs answered, or a plan
// of numbered tasks, each with a seat (who does it) and 1 to 5 done checks.
// Review: the Reviewer checks a task's work against its done checks and
// answers with JSON, one pass/fail per check.

import { readJson, shorten } from "../orchestrator.js";

export const MAX_TASKS = 8;
export const MAX_CHECKS = 5;
export const MAX_QUESTIONS = 3;

/** What the Lead is asked. `seats`: the working seats it may assign ({role, name}). */
export function intakePrompt({ goal, projectName, kind, checks = [], files = [], seats = [], answers = "" }) {
  const seatList = seats.map((s) => `- ${s.role}: ${s.name}${s.role === "builder" ? " (writes and changes the project's files)" : s.role === "researcher" ? " (finds facts, compares options, writes notes; doesn't change files)" : ""}`).join("\n");
  return `You lead a small AI team building a project for the person.

Project: ${projectName} (${kind})
Goal: ${goal}
${checks.length ? `The person's done checks for the whole project:\n${checks.map((c) => `- ${c}`).join("\n")}\n` : ""}Files in the project now: ${files.length ? files.join(", ") : "none yet"}
${answers ? `\nThe person answered your questions:\n${answers}\n` : ""}
Seats you can give tasks to:
${seatList}

If something essential is missing that you can't reasonably assume, ask at most ${MAX_QUESTIONS} short questions. Otherwise plan.
Answer with JSON only, in one of these two shapes:
{"questions": ["..."]}
{"summary": "one or two sentences on the approach", "tasks": [{"title": "short task", "seat": "builder", "checks": ["a pass/fail check", "..."]}], "notes_used": ["map.md"]}
Rules: 1 to ${MAX_TASKS} tasks in order; each task has 1 to ${MAX_CHECKS} checks that a reviewer can mark pass or fail by reading the files; "seat" is one of the roles listed; "notes_used" lists the Brain notes (by file name) that shaped the plan, if any were given to you.`;
}

/**
 * Read the Lead's answer.
 * @param {string} text
 * @param {string[]} roles  roles that exist ("builder", "researcher")
 * @param {string[]} [sentNotes]  the Brain notes the Lead was given (only these can be cited)
 * @returns {{questions: string[]} | {summary: string, tasks: {n, title, seat, checks, state, round}[], notesUsed: string[]} | {error: string}}
 */
export function parseIntake(text, roles, sentNotes = []) {
  const data = readJson(text);
  if (!data || typeof data !== "object") return { error: "The Lead's answer wasn't a plan the app could read. Try again, or pick another model for the Lead." };
  const questions = Array.isArray(data.questions) ? data.questions.map((q) => shorten(q, 300)).filter(Boolean).slice(0, MAX_QUESTIONS) : [];
  if (questions.length && !Array.isArray(data.tasks)) return { questions };
  const raw = Array.isArray(data.tasks) ? data.tasks : [];
  const fallback = roles.includes("builder") ? "builder" : roles[0];
  const tasks = raw
    .slice(0, MAX_TASKS)
    .map((t, i) => ({
      n: i + 1,
      title: shorten(t?.title ?? t?.task ?? "", 140),
      seat: roles.includes(String(t?.seat ?? "").toLowerCase()) ? String(t.seat).toLowerCase() : fallback,
      checks: (Array.isArray(t?.checks) ? t.checks : []).map((c) => shorten(c, 200)).filter(Boolean).slice(0, MAX_CHECKS),
      state: "todo",
      round: 0,
    }))
    .filter((t) => t.title);
  if (!tasks.length) return { error: "The Lead didn't write any tasks. Try again with a clearer goal, or pick another model for the Lead." };
  for (const t of tasks) if (!t.checks.length) t.checks = ["The task is done as described"];
  const sent = new Set(sentNotes);
  const notesUsed = (Array.isArray(data.notes_used) ? data.notes_used : []).map(String).filter((p) => sent.has(p));
  return { summary: shorten(data.summary ?? "", 400), tasks, notesUsed };
}

/** "2 / 6 done" */
export function progressText(tasks = []) {
  return `${tasks.filter((t) => t.state === "passed").length} / ${tasks.length} done`;
}

/** What the Reviewer is asked about one task. */
export function reviewPrompt({ goal, task, files, workerText }) {
  return `You review one task of a project. Be strict but fair: a check passes only if the files really meet it.

Goal of the project: ${goal}
Task ${task.n}: ${task.title}
Done checks:
${task.checks.map((c, i) => `${i + 1}. ${c}`).join("\n")}

What the team member said they did:
${workerText || "(nothing)"}

${files}

Answer with JSON only:
{"checks": [{"pass": true, "why": "short reason"}, ...one per check, in order], "summary": "one sentence"}`;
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
  return { checks, pass: failing.length === 0, summary: shorten(data?.summary ?? "", 300), failing };
}

/** The plain-words message when a task still fails after the last round. */
export function stuckMessage(task, failing, cap) {
  return `Task ${task.n} ("${task.title}") still fails after ${cap} ${cap === 1 ? "round" : "rounds"}, so the run stopped here. Still failing: ${failing.map((f) => `"${f}"`).join(", ")}. You can tell the Builder what to change (type @Builder ...), change the checks, or press "Try again".`;
}
