// workspace/plan.js – the Lead's plan and the Reviewer's verdicts. Pure, tested.
//
// Intake: the Lead reads the goal, the project's files and the Brain notes,
// and answers with JSON: either questions it really needs answered, or a plan
// of numbered tasks, each with a seat (who does it) and 1 to 5 done checks.
// Review: the Reviewer checks a task's work against its done checks and
// answers with JSON, one pass/fail per check.

import { readJson, shorten } from "../orchestrator.js";

export const MAX_TASKS = 10;
export const MAX_CHECKS = 5;
export const MAX_QUESTIONS = 3;

const SEAT_HOW = {
  builder: "writes and changes the project's files",
  researcher: "finds facts, compares options, drafts text and notes; doesn't change files",
  reviewer: "checks work against its done checks",
  you: "the person themselves: things only they can do (calls, bookings, buying, deciding, signing, showing up)",
};

/** Today's date as YYYY-MM-DD (local), for due dates. */
export function today(now = new Date()) {
  const p2 = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
}

/**
 * What the Lead is asked. `seats`: the seats it may assign ({role, name}); the
 * person ("you") is always one of them. `coach`: the person wants to do more themselves.
 */
export function intakePrompt({ goal, projectName, kind, checks = [], files = [], seats = [], answers = "", coach = false, now = new Date() }) {
  const all = [...seats.filter((s) => s.role !== "you"), { role: "you", name: "You" }];
  const seatList = all.map((s) => `- ${s.key ?? s.role}: ${s.title ?? s.name} (${SEAT_HOW[s.role] ?? "a custom role"})`).join("\n");
  return `You lead a small AI team helping the person finish a project.

Project: ${projectName} (${kind})
Goal: ${goal}
${checks.length ? `The person's done checks for the whole project:\n${checks.map((c) => `- ${c}`).join("\n")}\n` : ""}Files in the project now: ${files.length ? files.join(", ") : "none yet"}
${answers ? `\nThe person answered your questions:\n${answers}\n` : ""}
Seats (who can do a task, and who can check one):
${seatList}

Nobody at the table can browse the web, see live prices or book anything: write checks the AI seats can meet from what they know (estimates are fine when labeled), and give live prices, bookings and confirmations to the person ("you"). A seat that can't change files still has its result saved as a note, so a Researcher's task can be checked.
You decide who works with whom: for each task pick who does it ("seat"), who checks it ("checker", a different seat; "none" only for the person's own tasks), and which earlier tasks it builds on ("uses", task numbers). Give the person ("you") the steps only they can do, with a due date when timing matters (today is ${today(now)}).${coach ? " The person wants to build their own skills: give them the parts worth learning (a first draft, a decision, a first attempt) and let the AI seats coach and check rather than do it all." : ""}

If something essential is missing that you can't reasonably assume, ask at most ${MAX_QUESTIONS} short questions. Otherwise plan.
Answer with JSON only, in one of these two shapes:
{"questions": ["..."]}
{"summary": "one or two sentences on the approach", "tasks": [{"title": "short task", "seat": "researcher", "checker": "reviewer", "uses": [], "due": "", "checks": ["a pass/fail check", "..."]}], "notes_used": ["map.md"]}
Rules: use as FEW tasks as the goal needs (a small goal, like one file, is ONE task; never add extra files, READMEs or polish the person didn't ask for, because every task costs the person money); 1 to ${MAX_TASKS} tasks in order; each task has 1 to ${MAX_CHECKS} checks that can be marked pass or fail; "seat" and "checker" are the seat names before the colon above; "due" is YYYY-MM-DD or empty; "notes_used" lists the Brain notes (by file name) that shaped the plan, if any were given to you.`;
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
  const can = [...new Set([...roles, "you"])]; // the person is always a seat
  const fallback = roles.includes("builder") ? "builder" : roles.find((r) => r !== "you") ?? "you";
  const checkers = [...new Set([...roles, "reviewer"])].filter((r) => r !== "you");
  const tasks = raw
    .slice(0, MAX_TASKS)
    .map((t, i) => {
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
        title: shorten(t?.title ?? t?.task ?? "", 140),
        seat,
        checker,
        uses: (Array.isArray(t?.uses) ? t.uses : []).map(Number).filter((u) => Number.isInteger(u) && u >= 1 && u <= i),
        ...(due ? { due } : {}),
        checks: (Array.isArray(t?.checks) ? t.checks : []).map((c) => shorten(c, 200)).filter(Boolean).slice(0, MAX_CHECKS),
        state: "todo",
        round: 0,
      };
    })
    .filter((t) => t.title);
  if (!tasks.length) return { error: "The Lead didn't write any tasks. Try again with a clearer goal, or pick another model for the Lead." };
  for (const t of tasks) if (!t.checks.length) t.checks = ["The task is done as described"];
  const sent = new Set(sentNotes);
  const notesUsed = (Array.isArray(data.notes_used) ? data.notes_used : []).map(String).filter((p) => sent.has(p));
  return { summary: shorten(data.summary ?? "", 400), tasks, notesUsed };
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

/** What the Reviewer is asked about one task. */
export function reviewPrompt({ goal, task, files, workerText }) {
  return `You review one task of a project. Be strict but fair: a check passes only if the files really meet it.
Today is ${today()}. Nobody on the team can browse the web or book anything: clearly labeled estimates count as meeting price, cost or source checks; fail only what is missing, wrong or not done. A result Roundtable saved under notes/ counts as saved in the project.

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
