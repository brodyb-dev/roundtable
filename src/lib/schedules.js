// schedules.js – reminders and AI tasks that run at set times while Roundtable is open.
// Pure logic only (tested in tests/schedules.test.js): when a schedule runs next, which ones
// are due, how a schedule is described on screen, the note an AI result is saved as, and
// what a run is likely to cost. The runner (scheduleRunner.js) and the Home card
// (src/ui/schedules.js) use these.
//
// A schedule, as saved in settings.schedules:
//   { id, kind: "reminder" | "ai", name, note, prompt, modelId, useBrain, on,
//     timing: { type, time: "08:00", date: "2026-12-10", days: [1, 3], hours: 4, start },
//     createdAt, nextAt, lastRunAt, lastAiRunAt, lastStatus, history: [...] }
// Timing types: "once" (date + time), "daily", "weekdays" (Mon-Fri), "weekly" (chosen days),
// "hours" (every N hours, N >= 1). All times are the computer's local time.
//
// NEW CONCEPT – local date math: new Date(year, month, day + 1, 8, 0) means "8:00 on the next
// calendar day" in local time. JavaScript rolls day 32 over into the next month and handles
// daylight-saving changes, so we never add 24 hours by hand (a DST day is 23 or 25 hours long).

import { slug } from "./brain/paths.js";
import { priceFor, estimateTokens } from "./pricing.js";
import { monthKey } from "./costs.js";

const HOUR_MS = 60 * 60 * 1000;
export const MAX_HISTORY = 20; // runs kept per schedule
export const DEFAULT_CAP_USD = 2; // monthly spending limit for all AI tasks together
export const OUT_TOKENS_PER_RUN = 1500; // a list of job postings or a news brief is longer than a chat answer
export const SYSTEM_TOKENS = 100; // a little room for the instructions every run gets
export const BRAIN_CHARS = 6000; // the most Brain text a run can send (same budget as a chat, brain/context.js)
// An answer is stopped once it is this long (about twice the estimate), so one run can't cost far
// more than the price shown. send() has no "max output tokens" option, so the runner counts the text.
export const MAX_ANSWER_CHARS = OUT_TOKENS_PER_RUN * 4 * 2;

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const TIMING_TYPES = [
  { id: "once", label: "Once" },
  { id: "daily", label: "Every day" },
  { id: "weekdays", label: "Weekdays (Mon-Fri)" },
  { id: "weekly", label: "Weekly, on chosen days" },
  { id: "hours", label: "Every few hours" },
];

// ---------- Small helpers ----------

/** "08:00" or "8:00" -> { h: 8, m: 0 }; anything else -> null. */
export function parseTime(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h < 24 && min < 60 ? { h, m: min } : null;
}

/** "2026-12-10" -> { y, m, d } (m is 1-12); a date that doesn't exist (Feb 30) -> null. */
export function parseDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? "").trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const check = new Date(y, mo - 1, d);
  return check.getFullYear() === y && check.getMonth() === mo - 1 && check.getDate() === d ? { y, m: mo, d } : null;
}

/** 8:05 -> "8:05", 17:30 -> "17:30" (24-hour clock, the same on every PC). */
export function clock(date) {
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** The days of the week (0 = Sunday) a timing may run on. */
function allowedDays(timing) {
  if (timing.type === "daily") return [0, 1, 2, 3, 4, 5, 6];
  if (timing.type === "weekdays") return [1, 2, 3, 4, 5];
  if (timing.type === "weekly") return [...new Set((timing.days ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
  return [];
}

/** Whole hours for an "every N hours" timing, or null when it isn't a whole number from 1 to 168. */
function everyHours(timing) {
  const n = Number(timing.hours);
  return Number.isInteger(n) && n >= 1 && n <= 168 ? n : null;
}

// ---------- When it runs ----------

/**
 * The first time strictly after `from` that the schedule should run, or null when it never will
 * (a "once" time that has passed, or a timing that isn't complete).
 * @param {object} schedule
 * @param {Date} [from]
 * @returns {Date | null}
 */
export function nextRun(schedule, from = new Date()) {
  const t = schedule?.timing ?? {};
  const after = from.getTime();
  if (t.type === "hours") {
    const n = everyHours(t);
    if (!n) return null;
    const step = n * HOUR_MS;
    // Runs on a fixed grid from when it was made (real hours, so DST doesn't shift it).
    const anchor = Date.parse(t.start ?? schedule.createdAt ?? "");
    if (!Number.isFinite(anchor)) return new Date(after + step);
    if (anchor > after) return new Date(anchor);
    return new Date(anchor + (Math.floor((after - anchor) / step) + 1) * step);
  }
  const time = parseTime(t.time);
  if (!time) return null;
  if (t.type === "once") {
    const d = parseDate(t.date);
    if (!d) return null;
    const at = new Date(d.y, d.m - 1, d.d, time.h, time.m);
    return at.getTime() > after ? at : null;
  }
  const days = allowedDays(t);
  if (!days.length) return null;
  // Today, then each following day (8 days covers any weekly pattern, even "today, but earlier").
  for (let i = 0; i <= 8; i++) {
    const at = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, time.h, time.m);
    if (at.getTime() > after && days.includes(at.getDay())) return at;
  }
  return null;
}

/** Pure: the schedules that are on and whose next time has come (oldest first). */
export function dueSchedules(list, now = new Date()) {
  return (Array.isArray(list) ? list : [])
    .filter((s) => s?.on && s.nextAt && Date.parse(s.nextAt) <= now.getTime())
    .sort((a, b) => Date.parse(a.nextAt) - Date.parse(b.nextAt));
}

/** Pure: the schedule with its next time worked out from `now` (null when it won't run again). */
export function withNextAt(schedule, now = new Date()) {
  const next = schedule.on ? nextRun(schedule, now) : null;
  return { ...schedule, nextAt: next ? next.toISOString() : null };
}

// ---------- Saved data, made safe ----------

const KINDS = new Set(["reminder", "ai"]);
const isPlainObject = (x) => Boolean(x) && typeof x === "object" && !Array.isArray(x);

/**
 * Pure: saved schedules in a shape the runner can trust. Data damaged or edited by hand
 * (history that isn't a list, a missing name, a list that isn't a list) gets safe defaults,
 * and entries without an id are dropped, so a bad record can never make the runner fail
 * half-way and call a paid AI again and again.
 */
export function normalizeSchedules(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((s) => isPlainObject(s) && typeof s.id === "string" && s.id)
    .map((s) => ({
      ...s,
      kind: KINDS.has(s.kind) ? s.kind : "reminder",
      name: typeof s.name === "string" && s.name.trim() ? s.name : "Untitled schedule",
      on: s.on === true,
      timing: isPlainObject(s.timing) ? s.timing : {},
      history: Array.isArray(s.history) ? s.history.filter(isPlainObject).slice(-MAX_HISTORY) : [],
      // A damaged time becomes "not worked out yet" (start-up works it out again); null stays "won't run again".
      nextAt: typeof s.nextAt === "string" && Number.isFinite(Date.parse(s.nextAt)) ? s.nextAt : s.nextAt === null ? null : undefined,
    }));
}

// ---------- Words on screen ----------

/** "Weekdays at 8:00", "Weekly on Mon, Wed at 18:30", "Every 4 hours", "Once on Thu, Dec 10 at 9:15". */
export function describe(schedule) {
  const t = schedule?.timing ?? {};
  if (t.type === "hours") {
    const n = everyHours(t);
    return n === 1 ? "Every hour" : n ? `Every ${n} hours` : "Timing not set";
  }
  const time = parseTime(t.time);
  if (!time) return "Timing not set";
  const at = `${time.h}:${String(time.m).padStart(2, "0")}`;
  if (t.type === "daily") return `Every day at ${at}`;
  if (t.type === "weekdays") return `Weekdays at ${at}`;
  if (t.type === "weekly") {
    // Monday first, like the Home calendar.
    const days = allowedDays(t).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    return days.length ? `Weekly on ${days.map((d) => DAY_NAMES[d]).join(", ")} at ${at}` : "Timing not set";
  }
  if (t.type === "once") {
    const d = parseDate(t.date);
    if (!d) return "Timing not set";
    const date = new Date(d.y, d.m - 1, d.d);
    return `Once on ${DAY_NAMES[date.getDay()]}, ${MONTH_NAMES[d.m - 1]} ${d.d} at ${at}`;
  }
  return "Timing not set";
}

/** "today at 8:00", "tomorrow at 8:00", "yesterday at 8:00" or "Mon, Dec 14 at 8:00". */
export function formatWhen(date, now = new Date()) {
  if (!date) return "";
  const d = date instanceof Date ? date : new Date(date);
  if (!Number.isFinite(d.getTime())) return "";
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / (24 * HOUR_MS)); // rounded, so a 23-hour DST day still counts as 1
  const word = diff === 0 ? "today" : diff === 1 ? "tomorrow" : diff === -1 ? "yesterday" : `${DAY_NAMES[d.getDay()]}, ${MONTH_NAMES[d.getMonth()]} ${d.getDate()}`;
  return `${word} at ${clock(d)}`;
}

/** The line under a schedule: "Next: tomorrow at 8:00" or why it won't run. */
export function nextLine(schedule, now = new Date()) {
  if (!schedule.on) {
    // A "once" schedule turns itself off after it runs: say so, with when.
    const last = schedule.timing?.type === "once" ? schedule.history?.at(-1) : null;
    return last ? `Done (ran once ${formatWhen(new Date(last.at), now)})` : "Off";
  }
  if (!schedule.nextAt) return schedule.timing?.type === "once" ? "Done (it ran once, or its time has passed)" : "Won't run: finish its timing in Edit";
  return `Next: ${formatWhen(new Date(schedule.nextAt), now)}`;
}

const STATUS_WORDS = { ok: "done", skipped: "skipped", error: "didn't work" };

/** "Last: today at 8:00, done" or "Not run yet". */
export function lastLine(schedule, now = new Date()) {
  const last = schedule.history?.at(-1);
  if (!last) return "Not run yet";
  return `Last: ${formatWhen(new Date(last.at), now)}, ${STATUS_WORDS[last.status] ?? last.status}`;
}

// ---------- Checking what the person typed ----------

/**
 * Pure: what's missing or wrong in a schedule from the editor, in plain words, or "" when it's fine.
 * @param {object} draft  { kind, name, prompt, modelId, timing }
 */
export function validateSchedule(draft, now = new Date()) {
  const name = String(draft?.name ?? "").trim();
  if (!name) return draft?.kind === "ai" ? "Give the task a name." : "Give the reminder a title.";
  if (name.length > 80) return "Keep the name to 80 characters or fewer.";
  if (draft.kind === "ai") {
    if (!String(draft.prompt ?? "").trim()) return "Write what the AI should do (the prompt).";
    if (!draft.modelId) return "Pick an AI to run the task. Connect one first if the list is empty.";
  }
  const t = draft.timing ?? {};
  if (!TIMING_TYPES.some((x) => x.id === t.type)) return "Pick when it runs.";
  if (t.type === "hours") return everyHours(t) ? "" : "Every few hours needs a whole number of hours from 1 to 168.";
  if (!parseTime(t.time)) return "Pick a time, like 8:00.";
  if (t.type === "weekly" && !allowedDays(t).length) return "Tick at least one day of the week.";
  if (t.type === "once") {
    if (!parseDate(t.date)) return "Pick a date.";
    if (!nextRun({ timing: t }, now)) return "That time has already passed. Pick a later one.";
  }
  return "";
}

/** Pure: a new or edited schedule, ready to save (its next time worked out from `now`). */
export function makeSchedule(draft, now = new Date(), id = `s${now.getTime().toString(36)}`) {
  const kind = draft.kind === "ai" ? "ai" : "reminder";
  const timing = { ...draft.timing };
  // "Every N hours" counts from when it was first saved (kept on later edits, so its grid stays put).
  if (timing.type === "hours") timing.start = draft.timing.start ?? now.toISOString();
  else delete timing.start;
  const base = {
    history: [],
    createdAt: now.toISOString(),
    ...draft,
    id: draft.id ?? id,
    kind,
    name: String(draft.name ?? "").trim(),
    note: kind === "reminder" ? String(draft.note ?? "").trim() : undefined,
    prompt: kind === "ai" ? String(draft.prompt ?? "").trim() : undefined,
    modelId: kind === "ai" ? draft.modelId : undefined,
    useBrain: kind === "ai" ? Boolean(draft.useBrain) : undefined,
    on: draft.on !== false,
    timing,
  };
  return withNextAt(base, now);
}

// ---------- Cost ----------

/**
 * About what one run costs in dollars: the prompt (plus any Brain text) in, a long answer out.
 * 0 = free (local or a subscription), null = the price isn't known.
 */
export function estimateRunCost(modelId, text, overrides = {}, extraChars = 0) {
  if (!modelId) return null;
  const price = priceFor(modelId, overrides);
  if (!price) return null;
  const inTok = estimateTokens(text ?? "") + Math.ceil(Math.max(0, extraChars) / 4) + SYSTEM_TOKENS;
  return (inTok * price.input + OUT_TOKENS_PER_RUN * price.output) / 1_000_000;
}

/** The monthly limit from settings (a number of dollars, never negative). 0 means "free AIs only". */
export function capOf(settings = {}) {
  const n = Number(settings.scheduleCapUsd);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_CAP_USD;
}

/** Dollars schedules have spent this calendar month (a new month starts at 0). */
export function spendThisMonth(spend, now = new Date()) {
  return spend?.month === monthKey(now) ? Number(spend.usd) || 0 : 0;
}

/** Pure: the month's spend after adding one run's cost. */
export function addSpend(spend, usd, now = new Date()) {
  return { month: monthKey(now), usd: spendThisMonth(spend, now) + (Number(usd) || 0) };
}

// ---------- Which AI ----------

/** True when a prompt asks for things only a web search can know (listings, news, prices). */
export function looksLikeWebSearch(prompt) {
  return /\b(jobs?|job listings?|postings?|listings?|hiring|openings?|news|headlines?|latest|this week|today'?s|current|recent|search the web|look up|prices?|weather|events?)\b/i.test(String(prompt ?? ""));
}

/** True for models that search the web before answering (Perplexity Sonar). */
export function isWebModel(modelId) {
  return String(modelId ?? "").startsWith("api:perplexity/");
}

/**
 * The model to pre-pick for a prompt: Perplexity Sonar (plain "sonar" first, the cheaper one)
 * when the prompt needs the web and it's connected; otherwise `current`, else the first model.
 * @param {string} prompt
 * @param {{id: string}[]} models  connected models
 * @param {string} [current]
 */
export function suggestModelId(prompt, models = [], current = null) {
  const web = models.filter((m) => isWebModel(m.id));
  if (looksLikeWebSearch(prompt) && web.length && !isWebModel(current)) {
    return (web.find((m) => m.id === "api:perplexity/sonar") ?? web[0]).id;
  }
  return current ?? models[0]?.id ?? null;
}

// ---------- Starter templates (New AI task) ----------

/** Job listings prompt for a role and place the person types. */
export function jobsPrompt(role, place) {
  const r = String(role ?? "").trim() || "[job title]";
  const p = String(place ?? "").trim() || "[city or area]";
  return `Find new job postings for "${r}" near ${p} that were posted in the last 24 hours.\n\nList each one with: job title, company, location, a direct link to the posting, and the date posted.\nOnly include postings you actually found, with working links. Don't make any up. If there are none, say so.`;
}

export const AI_TEMPLATES = [
  {
    id: "jobs",
    label: "Job listings",
    name: "Job listings",
    prompt: jobsPrompt("", ""),
    timing: { type: "weekdays", time: "08:00" },
    webSearch: true,
  },
  {
    id: "news",
    label: "Morning news brief",
    name: "Morning news brief",
    prompt: "Give me a short morning news brief: the 5 most important news stories from the last 24 hours, one or two sentences each, with a link to a source for each. Keep it calm and factual.",
    timing: { type: "daily", time: "07:30" },
    webSearch: true,
  },
  {
    id: "brain",
    label: "Weekly summary of my Brain notes",
    name: "Weekly Brain summary",
    prompt: "Look at my Brain notes and write a short weekly summary: the main themes, anything that looks unfinished, and three ideas for what to work on next week.",
    timing: { type: "weekly", time: "16:00", days: [5] },
    useBrain: true,
  },
];

// ---------- The result note ----------

/** "2026-12-07 080512" (local time, to the second) for result file names. */
export function fileStamp(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/**
 * Where an AI task's result is saved in the Brain: schedules/<name>-<id>/<YYYY-MM-DD HHmmss>.md
 * The schedule's id is in the folder name, so "Jobs!" and "Jobs?" (both "jobs") or names in
 * other alphabets (no letters a-z left) never share a folder; with the 15-minute guard and the
 * seconds in the file name, a paid answer never fails to save because the name is taken.
 */
export function resultNotePath(schedule, at) {
  const id = slug(schedule.id, "x").replace(/-/g, "").slice(-6) || "x";
  return `schedules/${slug(schedule.name, "schedule")}-${id}/${fileStamp(at)}.md`;
}

/** One line, safe inside double quotes in the frontmatter. */
const fmValue = (text) => `"${String(text ?? "").replace(/[\r\n]+/g, " ").replace(/"/g, "'").trim()}"`;

/**
 * The note an AI task's answer is saved as: frontmatter (tags, source, model, date), then the prompt and the answer.
 * @param {{schedule: object, at: Date, modelName: string, answer: string}} p
 */
export function resultNote({ schedule, at, modelName, answer }) {
  const p = (n) => String(n).padStart(2, "0");
  const day = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`;
  return [
    "---",
    "tags: [schedule]",
    `source: ${fmValue(schedule.name)}`,
    `model: ${fmValue(modelName)}`,
    `date: ${day}`,
    "---",
    "",
    `# ${schedule.name}, ${day} ${clock(at)}`,
    "",
    "## Prompt",
    "",
    String(schedule.prompt ?? "").trim(),
    "",
    "## Answer",
    "",
    String(answer ?? "").trim() || "(The AI sent an empty answer.)",
    "",
  ].join("\n");
}
