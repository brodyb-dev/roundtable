// today.js – the Today page's thinking: your open tasks across projects, the
// next step per project, "What should I do now?", gentle reminders, a calendar
// file, and the prompts for "Break it down", the weekly review and "Tidy up".
// Pure (no screen, no AI calls), so it's tested. Everything here except the
// prompts costs nothing: it only reads what's already saved.

import { readJson, shorten } from "./orchestrator.js";
import { today as todayText } from "./workspace/plan.js";

const DAY = 24 * 60 * 60 * 1000;

/** Days from today to a YYYY-MM-DD date (negative = overdue). */
export function daysUntil(due, now = new Date()) {
  if (!due) return null;
  const [y, m, d] = String(due).split("-").map(Number);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((new Date(y, m - 1, d) - start) / DAY);
  return Number.isNaN(days) ? null : days; // a date that can't be read ("next week") counts as no date, not NaN
}

/** "today", "tomorrow", "in 3 days", "2 days late" */
export function dueText(due, now = new Date()) {
  const d = daysUntil(due, now);
  if (d === null) return "";
  if (d === 0) return "due today";
  if (d === 1) return "due tomorrow";
  if (d > 1) return `due in ${d} days`;
  return `${-d} ${d === -1 ? "day" : "days"} late`;
}

/**
 * Your open tasks in every project, soonest due first (no due date last).
 * @param {object[]} projects  project records (project.json)
 */
export function yourTasks(projects, now = new Date()) {
  const out = [];
  for (const p of projects) {
    for (const t of p.run?.plan?.tasks ?? []) {
      if (t.seat !== "you" || t.state === "passed") continue;
      out.push({ folder: p.folder, project: p.name, n: t.n, title: t.title, due: t.due ?? "", checks: t.checks ?? [], waiting: p.run.status === "waiting" && t.state === "yours", days: daysUntil(t.due, now) });
    }
  }
  return out.sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999) || Number(b.waiting) - Number(a.waiting));
}

/** The one next step for a project, in plain words (free, from its saved plan). */
export function nextStep(p) {
  const run = p.run;
  // The Lead's questions come before any plan exists, so this is checked first (it was never reached before).
  if (run?.status === "questions") return "Answer the Lead's questions.";
  if (!run?.plan) return p.goal ? "Press Plan it so the Lead can plan the first steps." : "Write down what you want to get done.";
  const open = run.plan.tasks.find((t) => t.state !== "passed");
  if (!open) return run.status === "done" ? "All done. Start the next step, or save it as a template." : "Every task passed: press Continue so the Lead can sum up.";
  if (open.seat === "you") return `Your step: ${open.title}${open.due ? ` (${dueText(open.due)})` : ""}`;
  if (run.status === "ready") return "Look over the plan and press Run.";
  if (run.status === "paused" && run.pausedFor === "needs-you") return `The table needs you on task ${open.n}: open the project to see what's missing.`;
  if (["paused", "stopped", "stuck"].includes(run.status)) return `The table is ${run.status === "stuck" ? "stuck on" : "paused at"} task ${open.n}: open the project to continue.`;
  return `The table is on task ${open.n}: ${open.title}`;
}

/**
 * "What should I do now?" — one of your tasks that fits the time and energy you have.
 * Overdue and due-soon tasks first; with little time or energy, smaller tasks win.
 * @param {"low"|"ok"|"high"} energy
 */
export function pickForNow(tasks, minutes = 30, energy = "ok") {
  if (!tasks.length) return null;
  const size = (t) => t.checks.length + t.title.split(/\s+/).length / 6; // a rough "how big is it"
  const urgency = (t) => (t.days === null ? 0 : t.days <= 0 ? 3 : t.days <= 2 ? 2 : t.days <= 7 ? 1 : 0);
  const small = minutes <= 20 || energy === "low";
  return [...tasks].sort((a, b) => urgency(b) - urgency(a) || (small ? size(a) - size(b) : 0) || (a.days ?? 9999) - (b.days ?? 9999))[0];
}

/**
 * "What should I do now?" that always answers:
 *   1. one of your own tasks that fits (pickForNow), else
 *   2. a project that's waiting on you (a plan to approve, questions, a pause), else
 *   3. a project that hasn't been planned yet, else
 *   4. something small and useful: capture a thought, or start one goal.
 * @returns {{ kind: "task"|"project"|"start", title: string, detail: string, task?: object, folder?: string }}
 */
export function suggestNow(tasks, projects, minutes = 30, energy = "ok") {
  const t = pickForNow(tasks, minutes, energy);
  if (t) return { kind: "task", title: t.title, detail: `${t.project}${t.due ? `, ${dueText(t.due)}` : ""}`, task: t };
  const needsYou = projects.find((p) => ["ready", "questions", "paused", "stopped", "stuck"].includes(p.run?.status));
  if (needsYou) return { kind: "project", title: nextStep(needsYou), detail: needsYou.name, folder: needsYou.folder };
  const unplanned = projects.find((p) => !p.run?.plan && p.goal);
  if (unplanned) return { kind: "project", title: "Let the Lead plan the first steps (press Plan it)", detail: unplanned.name, folder: unplanned.folder };
  if (minutes <= 15 || energy === "low") return { kind: "start", title: "Write down one thing that's on your mind", detail: "Use the capture box at the top: it takes ten seconds and clears your head." };
  return { kind: "start", title: "Pick one thing you've been putting off and start it as a goal", detail: "The Workspace's \"Start with one goal\" box turns it into a plan with small steps." };
}

/**
 * A month as calendar weeks (Monday first), each day with your tasks due that day.
 * @returns {{ label: string, weeks: { date: string, day: number, inMonth: boolean, isToday: boolean, tasks: object[] }[][] }}
 */
export function monthGrid(year, month, tasks, now = new Date()) {
  const first = new Date(year, month, 1);
  const startOffset = (first.getDay() + 6) % 7; // Monday = 0
  const start = new Date(year, month, 1 - startOffset);
  const todayKey = todayText(now);
  const byDay = new Map();
  for (const t of tasks) if (t.due) byDay.set(t.due, [...(byDay.get(t.due) ?? []), t]);
  const weeks = [];
  for (let w = 0; w < 6; w++) {
    const week = [];
    for (let d = 0; d < 7; d++) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d);
      const key = todayText(date);
      week.push({ date: key, day: date.getDate(), inMonth: date.getMonth() === month, isToday: key === todayKey, tasks: byDay.get(key) ?? [] });
    }
    if (w >= 4 && week.every((x) => !x.inMonth)) break; // no empty 6th row
    weeks.push(week);
  }
  return { label: first.toLocaleDateString(undefined, { month: "long", year: "numeric" }), weeks };
}

/**
 * Gentle reminders, worked out from saved dates only (no AI).
 * @param {{ projects: {name, modified, status}[], notes: {path, modified}[], waitingOk: number, inbox: number }} p
 *   modified = seconds since 1970
 */
export function nudges({ projects = [], notes = [], waitingOk = 0, inbox = 0 }, now = new Date()) {
  const out = [];
  const ago = (secs) => Math.floor((now.getTime() / 1000 - secs) / 86400);
  for (const p of projects) {
    if (p.modified && p.status !== "Done" && ago(p.modified) >= 14) out.push(`"${p.name}" hasn't moved in ${ago(p.modified)} days. Open it and take one small step?`);
  }
  const learn = notes.find((n) => n.path === "learnings.md");
  if (learn?.modified && ago(learn.modified) >= 60) out.push(`learnings.md hasn't changed in ${ago(learn.modified)} days. Anything worth keeping from lately?`);
  if (waitingOk) out.push(`${waitingOk} Brain ${waitingOk === 1 ? "change is" : "changes are"} waiting for your OK on the Brain page.`);
  if (inbox) out.push(`${inbox} ${inbox === 1 ? "thing is" : "things are"} in your inbox. The Brain helper can sort ${inbox === 1 ? "it" : "them"} for you.`);
  return out;
}

/** Lines in inbox.md that are captured items ("- 2026-11-26 21:40 · call the dentist"). */
export function inboxItems(text) {
  return String(text ?? "").split(/\r?\n/).filter((l) => /^- \d{4}-\d{2}-\d{2}/.test(l.trim()));
}

/** One captured line for inbox.md. */
export function captureLine(text, now = new Date()) {
  const p2 = (n) => String(n).padStart(2, "0");
  return `- ${todayText(now)} ${p2(now.getHours())}:${p2(now.getMinutes())} · ${String(text).replace(/\s+/g, " ").trim()}`;
}

/** Your tasks with due dates as a calendar file (.ics) any calendar app can import. */
export function toIcs(tasks, now = new Date()) {
  const esc = (t) => String(t).replace(/\\/g, "\\\\").replace(/[,;]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const events = tasks
    .filter((t) => t.due)
    .map((t) => {
      const day = t.due.replace(/-/g, "");
      const [y, m, d] = t.due.split("-").map(Number);
      const next = new Date(y, m - 1, d + 1);
      const end = `${next.getFullYear()}${String(next.getMonth() + 1).padStart(2, "0")}${String(next.getDate()).padStart(2, "0")}`;
      return ["BEGIN:VEVENT", `UID:${t.folder}-${t.n}@roundtable`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${end}`, `SUMMARY:${esc(`${t.title} (${t.project})`)}`, `DESCRIPTION:${esc(t.checks.length ? `Done when: ${t.checks.join("; ")}` : "From Roundtable")}`, "END:VEVENT"].join("\r\n");
    });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Roundtable//Today//EN", ...events, "END:VCALENDAR", ""].join("\r\n");
}

/** A focus session's note as a line for the project's progress.md in the Brain. */
export function progressLine(note, task, now = new Date()) {
  return `- ${todayText(now)}: ${String(note).replace(/\s+/g, " ").trim()} (focus session on "${task}")`;
}

// ---------- Prompts (these call an AI, so the screen shows their cost first) ----------

export const STEP_SIZES = { few: "3 to 4 steps", small: "5 to 7 small steps", tiny: "8 to 12 tiny steps, each one taking only a few minutes" };

/** "Too big? Break it down": split one task into smaller steps. */
export function breakdownPrompt(task, size = "small", project = "") {
  return `Break this task into ${STEP_SIZES[size] ?? STEP_SIZES.small} that a busy person can actually start on. The first step must be tiny and doable right now. Plain words, one line each, no explanations.
${project ? `Project: ${project}\n` : ""}Task: ${task.title}
${task.checks?.length ? `It's done when: ${task.checks.join("; ")}` : ""}
Answer with JSON only: {"steps": ["...", "..."]}`;
}

/** The steps from a breakdown answer (JSON, or a plain list as a fallback). */
export function parseSteps(text, max = 12) {
  const data = readJson(text);
  let steps = Array.isArray(data?.steps) ? data.steps : Array.isArray(data) ? data : null;
  if (!steps) steps = String(text ?? "").split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*]|\d+[.)])\s*/, "").trim()).filter((l) => l && !/^[{}[\]]/.test(l));
  return steps.map((s) => shorten(String(s), 160)).filter(Boolean).slice(0, max);
}

/** The morning note: a short, kind plan for today from what's due and waiting. */
export function morningPrompt(tasks, projects, reminders = []) {
  const mine = tasks.slice(0, 12).map((t) => `- ${t.title} (${t.project}${t.due ? `, ${dueText(t.due)}` : ""})`).join("\n");
  return `Write the person a short morning note (5 lines at most), warm but not gushing.
Their tasks:
${mine || "(none waiting on them)"}
Their projects: ${projects.map((p) => p.name).join(", ") || "(none yet)"}
${reminders.length ? `Reminders: ${reminders.join(" ")}\n` : ""}
Say what matters most today (one or two things, late or due-soon ones first), suggest the very first small step, and end with one encouraging line. Plain words, no lists longer than 3 items.`;
}

/** The weekly review: what moved, what's stuck, next week's three steps. */
export function weeklyPrompt(projects, tasks) {
  const rows = projects.map((p) => `- ${p.name} (${p.status ?? ""}): ${nextStep(p)}`).join("\n");
  const mine = tasks.map((t) => `- ${t.title} (${t.project}${t.due ? `, ${dueText(t.due)}` : ""})`).join("\n");
  return `Do a short, kind weekly review for the person.
Their projects and where each one stands:
${rows || "(none yet)"}
Their open tasks:
${mine || "(none)"}

In plain words: what moved this week, what seems stuck and a likely reason, and the THREE most important small steps for next week (one line each). Encourage without nagging.`;
}
