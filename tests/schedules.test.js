// Schedules: when each timing runs next (month ends, weekday rollover, DST, once-in-the-past),
// the words on screen, the result note, and the runner's decisions (due, catch-up, monthly limit,
// Private mode, 15-minute cooldown, no double runs) with a fake clock and a fake AI.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseTime,
  parseDate,
  nextRun,
  dueSchedules,
  describe,
  formatWhen,
  nextLine,
  lastLine,
  validateSchedule,
  makeSchedule,
  estimateRunCost,
  capOf,
  spendThisMonth,
  addSpend,
  looksLikeWebSearch,
  suggestModelId,
  jobsPrompt,
  resultNotePath,
  resultNote,
  AI_TEMPLATES,
  MAX_HISTORY,
  DEFAULT_CAP_USD,
  normalizeSchedules,
  MAX_ANSWER_CHARS,
} from "../src/lib/schedules.js";
import { decide, applyOutcome, createRunner, combineNotices, limitedCall, COOLDOWN_MS, STARTUP_GRACE_MS } from "../src/lib/scheduleRunner.js";
import { setBrainIO, memoryIO, readAllNotes, readOrder } from "../src/lib/brain/store.js";
import { cleanNotePath } from "../src/lib/brain/paths.js";
import { parseFrontmatter } from "../src/lib/brain/frontmatter.js";

// Local times, so the tests mean the same on any PC's time zone.
const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const timed = (timing, extra = {}) => ({ on: true, timing, ...extra });
const same = (a, b) => assert.equal(a?.getTime(), b.getTime(), `${a} should be ${b}`);

// ---------- Small parsers ----------

test("parseTime and parseDate accept real times and dates only", () => {
  assert.deepEqual(parseTime("8:00"), { h: 8, m: 0 });
  assert.deepEqual(parseTime("08:05"), { h: 8, m: 5 });
  assert.deepEqual(parseTime("23:59"), { h: 23, m: 59 });
  for (const bad of ["24:00", "8:60", "8", "", null, "8:5", "abc"]) assert.equal(parseTime(bad), null, String(bad));
  assert.deepEqual(parseDate("2026-12-10"), { y: 2026, m: 12, d: 10 });
  assert.equal(parseDate("2026-02-30"), null, "Feb 30 doesn't exist");
  assert.equal(parseDate("2026-13-01"), null);
  assert.equal(parseDate("12/10/2026"), null);
});

// ---------- nextRun ----------

test("daily: later today, or tomorrow once the time has passed (strictly after)", () => {
  const s = timed({ type: "daily", time: "08:00" });
  same(nextRun(s, at(2026, 12, 7, 7, 59)), at(2026, 12, 7, 8, 0));
  same(nextRun(s, at(2026, 12, 7, 8, 0)), at(2026, 12, 8, 8, 0));
  same(nextRun(s, at(2026, 12, 7, 23, 30)), at(2026, 12, 8, 8, 0));
});

test("daily: month and year ends roll over", () => {
  const s = timed({ type: "daily", time: "08:00" });
  same(nextRun(s, at(2026, 1, 31, 9)), at(2026, 2, 1, 8));
  same(nextRun(s, at(2026, 2, 28, 9)), at(2026, 3, 1, 8)); // 2026 isn't a leap year
  same(nextRun(s, at(2028, 2, 28, 9)), at(2028, 2, 29, 8)); // 2028 is
  same(nextRun(s, at(2026, 12, 31, 9)), at(2027, 1, 1, 8));
});

test("weekdays: Friday evening and the weekend roll over to Monday", () => {
  const s = timed({ type: "weekdays", time: "08:00" });
  const friday = at(2026, 12, 11, 9);
  assert.equal(friday.getDay(), 5);
  same(nextRun(s, friday), at(2026, 12, 14, 8));
  same(nextRun(s, at(2026, 12, 12, 7)), at(2026, 12, 14, 8)); // Saturday morning
  same(nextRun(s, at(2026, 12, 14, 7)), at(2026, 12, 14, 8)); // Monday before 8
  assert.equal(nextRun(s, at(2026, 12, 14, 7)).getDay(), 1);
});

test("weekly: the next chosen day, including today if the time is still ahead", () => {
  const monWed = timed({ type: "weekly", time: "18:30", days: [1, 3] });
  const wed = at(2026, 12, 9, 9);
  assert.equal(wed.getDay(), 3);
  same(nextRun(monWed, wed), at(2026, 12, 9, 18, 30));
  same(nextRun(monWed, at(2026, 12, 9, 19)), at(2026, 12, 14, 18, 30));
  const onlyWed = timed({ type: "weekly", time: "08:00", days: [3] });
  same(nextRun(onlyWed, at(2026, 12, 9, 9)), at(2026, 12, 16, 8), "a week later when today's time has passed");
  assert.equal(nextRun(timed({ type: "weekly", time: "08:00", days: [] }), wed), null, "no days, no run");
});

test("once: its time if it's ahead, otherwise never", () => {
  const s = timed({ type: "once", date: "2026-12-10", time: "09:15" });
  same(nextRun(s, at(2026, 12, 7)), at(2026, 12, 10, 9, 15));
  assert.equal(nextRun(s, at(2026, 12, 10, 9, 15)), null);
  assert.equal(nextRun(s, at(2027, 1, 1)), null);
  assert.equal(nextRun(timed({ type: "once", date: "2026-02-30", time: "09:00" }), at(2026, 1, 1)), null);
});

test("every N hours: a fixed grid from when it was made; bad N never runs", () => {
  const start = at(2026, 12, 7, 8).toISOString();
  const s = timed({ type: "hours", hours: 4, start });
  same(nextRun(s, at(2026, 12, 7, 9)), at(2026, 12, 7, 12));
  same(nextRun(s, at(2026, 12, 7, 12)), at(2026, 12, 7, 16));
  same(nextRun(s, at(2026, 12, 7, 7)), at(2026, 12, 7, 8), "before the start: the start");
  for (const hours of [0, -2, 1.5, "x", 500]) assert.equal(nextRun(timed({ type: "hours", hours, start }), at(2026, 12, 7, 9)), null, String(hours));
});

test("daylight saving: a daily run stays at 8:00 local time across both changes", () => {
  const s = timed({ type: "daily", time: "08:00" });
  // US clocks change on Mar 8 and Nov 1, 2026; this holds in every time zone.
  for (const [y, m, d] of [[2026, 3, 6], [2026, 10, 30]]) {
    let t = at(y, m, d, 9);
    for (let i = 0; i < 4; i++) {
      t = nextRun(s, t);
      same(t, at(y, m, d + 1 + i, 8)); // day 32 of October rolls over to Nov 1
      assert.equal(t.getHours(), 8);
    }
  }
});

test("missing or broken timing never runs (and never throws)", () => {
  assert.equal(nextRun({}, at(2026, 12, 7)), null);
  assert.equal(nextRun(timed({ type: "daily", time: "nope" }), at(2026, 12, 7)), null);
  assert.equal(nextRun(timed({ type: "monthly", time: "08:00" }), at(2026, 12, 7)), null);
});

// ---------- dueSchedules ----------

test("dueSchedules: only schedules that are on and whose time has come, oldest first", () => {
  const now = at(2026, 12, 7, 9);
  const list = [
    { id: "late", on: true, nextAt: at(2026, 12, 7, 8).toISOString() },
    { id: "older", on: true, nextAt: at(2026, 12, 4, 8).toISOString() },
    { id: "future", on: true, nextAt: at(2026, 12, 7, 10).toISOString() },
    { id: "off", on: false, nextAt: at(2026, 12, 7, 8).toISOString() },
    { id: "none", on: true, nextAt: null },
  ];
  assert.deepEqual(dueSchedules(list, now).map((s) => s.id), ["older", "late"]);
  assert.deepEqual(dueSchedules([], now), []);
  assert.deepEqual(dueSchedules(undefined, now), []);
});

// ---------- Words ----------

test("describe: short plain words for each timing", () => {
  assert.equal(describe(timed({ type: "weekdays", time: "08:00" })), "Weekdays at 8:00");
  assert.equal(describe(timed({ type: "daily", time: "17:30" })), "Every day at 17:30");
  assert.equal(describe(timed({ type: "weekly", time: "18:30", days: [3, 1, 0] })), "Weekly on Mon, Wed, Sun at 18:30");
  assert.equal(describe(timed({ type: "hours", hours: 1 })), "Every hour");
  assert.equal(describe(timed({ type: "hours", hours: 4 })), "Every 4 hours");
  assert.equal(describe(timed({ type: "once", date: "2026-12-10", time: "09:15" })), "Once on Thu, Dec 10 at 9:15");
  assert.equal(describe({}), "Timing not set");
});

test("formatWhen, nextLine and lastLine", () => {
  const now = at(2026, 12, 7, 9);
  assert.equal(formatWhen(at(2026, 12, 7, 17, 5), now), "today at 17:05");
  assert.equal(formatWhen(at(2026, 12, 8, 8), now), "tomorrow at 8:00");
  assert.equal(formatWhen(at(2026, 12, 6, 8), now), "yesterday at 8:00");
  assert.equal(formatWhen(at(2026, 12, 14, 8), now), "Mon, Dec 14 at 8:00");
  assert.equal(formatWhen(null, now), "");
  assert.equal(nextLine({ on: false }, now), "Off");
  assert.equal(nextLine({ on: true, nextAt: at(2026, 12, 8, 8).toISOString() }, now), "Next: tomorrow at 8:00");
  assert.match(nextLine({ on: true, nextAt: null, timing: { type: "once" } }, now), /Done/);
  assert.equal(lastLine({ history: [] }, now), "Not run yet");
  assert.equal(lastLine({ history: [{ at: at(2026, 12, 7, 8).toISOString(), status: "skipped" }] }, now), "Last: today at 8:00, skipped");
});

// ---------- Editor checks ----------

test("validateSchedule: plain messages for what's missing", () => {
  const now = at(2026, 12, 7, 9);
  const ok = { kind: "ai", name: "Jobs", prompt: "Find jobs", modelId: "x", timing: { type: "weekdays", time: "08:00" } };
  assert.equal(validateSchedule(ok, now), "");
  assert.match(validateSchedule({ ...ok, name: " " }, now), /name/);
  assert.match(validateSchedule({ kind: "reminder", name: "", timing: ok.timing }, now), /title/);
  assert.match(validateSchedule({ ...ok, prompt: "" }, now), /prompt/);
  assert.match(validateSchedule({ ...ok, modelId: null }, now), /Pick an AI/);
  assert.match(validateSchedule({ ...ok, timing: { type: "daily", time: "" } }, now), /time/);
  assert.match(validateSchedule({ ...ok, timing: { type: "weekly", time: "08:00", days: [] } }, now), /day/);
  assert.match(validateSchedule({ ...ok, timing: { type: "hours", hours: 0 } }, now), /1 to 168/);
  assert.match(validateSchedule({ ...ok, timing: { type: "once", date: "2026-12-01", time: "08:00" } }, now), /already passed/);
  assert.equal(validateSchedule({ ...ok, timing: { type: "once", date: "2026-12-08", time: "08:00" } }, now), "");
  assert.equal(validateSchedule({ kind: "reminder", name: "Stretch", timing: { type: "hours", hours: 2 } }, now), "", "a reminder needs no AI");
});

test("makeSchedule: works out the next time, keeps history on edit, starts the hours grid", () => {
  const now = at(2026, 12, 7, 9);
  const s = makeSchedule({ kind: "reminder", name: " Stretch ", note: "Stand up", timing: { type: "daily", time: "10:00" } }, now, "s1");
  assert.equal(s.id, "s1");
  assert.equal(s.name, "Stretch");
  assert.equal(s.on, true);
  assert.equal(s.nextAt, at(2026, 12, 7, 10).toISOString());
  assert.equal(s.prompt, undefined, "a reminder has no prompt");
  const edited = makeSchedule({ ...s, history: [{ at: "x", status: "ok" }], timing: { type: "daily", time: "08:00" } }, now);
  assert.equal(edited.id, "s1");
  assert.equal(edited.history.length, 1);
  assert.equal(edited.nextAt, at(2026, 12, 8, 8).toISOString());
  const hourly = makeSchedule({ kind: "reminder", name: "Water", timing: { type: "hours", hours: 2 } }, now);
  assert.equal(hourly.timing.start, now.toISOString());
  assert.equal(hourly.nextAt, at(2026, 12, 7, 11).toISOString());
  const off = makeSchedule({ ...s, on: false }, now);
  assert.equal(off.nextAt, null);
});

// ---------- Cost and spend ----------

test("estimateRunCost: known price, free local AI, unknown price", () => {
  const haiku = estimateRunCost("claude-haiku-5-5", "x".repeat(400));
  // (100 prompt + 100 room) tokens in at $0.1/M + 1500 out at $0.5/M
  assert.ok(Math.abs(haiku - (200 * 0.1 + 1500 * 0.5) / 1e6) < 1e-12);
  assert.equal(estimateRunCost("ollama:qwen3:8b", "hi"), 0);
  assert.equal(estimateRunCost("api:perplexity/sonar", "hi"), null, "no built-in price");
  assert.ok(estimateRunCost("api:perplexity/sonar", "hi", { "api:perplexity/sonar": { input: 1, output: 1 } }) > 0, "a price set in Settings > Pricing counts");
  assert.equal(estimateRunCost(null, "hi"), null);
  assert.ok(estimateRunCost("claude-haiku-5-5", "hi", {}, 6000) > estimateRunCost("claude-haiku-5-5", "hi"), "Brain text adds to it");
});

test("monthly limit and spend: default $2, 0 allowed, a new month starts at 0", () => {
  assert.equal(capOf({}), DEFAULT_CAP_USD);
  assert.equal(capOf({ scheduleCapUsd: 0 }), 0);
  assert.equal(capOf({ scheduleCapUsd: -1 }), DEFAULT_CAP_USD);
  assert.equal(capOf({ scheduleCapUsd: "abc" }), DEFAULT_CAP_USD);
  const dec = at(2026, 12, 7);
  let spend = addSpend(null, 0.25, dec);
  spend = addSpend(spend, 0.5, dec);
  assert.equal(spendThisMonth(spend, dec), 0.75);
  assert.equal(spendThisMonth(spend, at(2027, 1, 1)), 0, "January starts fresh");
  assert.deepEqual(addSpend(spend, 0.1, at(2027, 1, 2)), { month: "2027-01", usd: 0.1 });
});

// ---------- Which AI ----------

test("web-search prompts suggest Perplexity Sonar when it's connected", () => {
  assert.ok(looksLikeWebSearch("find new junior data analyst job listings near Denver"));
  assert.ok(looksLikeWebSearch("Morning news brief"));
  assert.ok(!looksLikeWebSearch("Write a haiku about maps"));
  const models = [{ id: "claude-haiku-5-5" }, { id: "api:perplexity/sonar-pro" }, { id: "api:perplexity/sonar" }];
  assert.equal(suggestModelId("job listings near Denver", models, "claude-haiku-5-5"), "api:perplexity/sonar");
  assert.equal(suggestModelId("job listings", [{ id: "a" }, { id: "api:perplexity/sonar-pro" }]), "api:perplexity/sonar-pro");
  assert.equal(suggestModelId("job listings", models, "api:perplexity/sonar-pro"), "api:perplexity/sonar-pro", "a web model already picked stays");
  assert.equal(suggestModelId("a haiku", models, "claude-haiku-5-5"), "claude-haiku-5-5");
  assert.equal(suggestModelId("job listings", [{ id: "a" }], null), "a", "no web model connected: the first one");
  assert.equal(suggestModelId("x", [], null), null);
});

test("templates: job listings asks for title, company, location, link and date posted", () => {
  const p = jobsPrompt("junior data analyst", "Denver, CO");
  for (const word of ["junior data analyst", "Denver, CO", "last 24 hours", "job title", "company", "location", "link", "date posted"]) assert.ok(p.includes(word), word);
  const jobs = AI_TEMPLATES.find((t) => t.id === "jobs");
  assert.deepEqual(jobs.timing, { type: "weekdays", time: "08:00" });
  assert.ok(jobs.webSearch);
  assert.ok(AI_TEMPLATES.find((t) => t.id === "brain").useBrain);
});

// ---------- Result note ----------

test("the result note: a safe Brain path and frontmatter the Brain can read", () => {
  const schedule = { id: "smiqk3x2a", name: 'Job "listings" / Denver', prompt: "Find jobs" };
  const when = new Date(2026, 11, 7, 8, 5, 9);
  const path = resultNotePath(schedule, when);
  assert.equal(path, "schedules/job-listings-denver-qk3x2a/2026-12-07 080509.md");
  assert.equal(cleanNotePath(path), path, "the Brain accepts the name");
  assert.ok(!/^private\//.test(path));
  assert.equal(resultNotePath({ id: "s1", name: "!!!" }, when), "schedules/schedule-s1/2026-12-07 080509.md");
  const text = resultNote({ schedule, at: when, modelName: "Perplexity sonar", answer: "1. Data Analyst, Acme, Denver, https://example.com/job, Dec 7" });
  const fm = parseFrontmatter(text);
  assert.ok(fm.hasFrontmatter);
  assert.deepEqual(fm.tags, ["schedule"]);
  assert.equal(fm.date, "2026-12-07");
  assert.match(text, /source: "Job 'listings' \/ Denver"/);
  assert.match(text, /model: "Perplexity sonar"/);
  assert.match(text, /## Prompt\n\nFind jobs/);
  assert.match(text, /## Answer\n\n1\. Data Analyst/);
  assert.ok(!fm.isPrivate);
  assert.match(resultNote({ schedule, at: when, modelName: "x", answer: "" }), /empty answer/);
});

// ---------- Runner: decide ----------

const aiTask = (extra = {}) => ({ id: "a1", kind: "ai", name: "Jobs", prompt: "Find jobs", modelId: "m", on: true, timing: { type: "weekdays", time: "08:00" }, history: [], ...extra });
const ctx = (extra = {}) => ({ now: at(2026, 12, 7, 8), privateMode: false, capUsd: 2, spentUsd: 0, estimateUsd: 0.01, connected: true, modelName: "Model", ...extra });

test("decide: reminders always show; AI tasks run only when every check passes", () => {
  assert.equal(decide({ kind: "reminder" }, ctx({ privateMode: true })).action, "remind", "Private mode doesn't stop reminders");
  assert.equal(decide(aiTask(), ctx()).action, "run");
  const priv = decide(aiTask(), ctx({ privateMode: true }));
  assert.equal(priv.action, "skip");
  assert.match(priv.reason, /Private mode/);
  const off = decide(aiTask(), ctx({ connected: false }));
  assert.equal(off.status, "error");
  assert.match(off.reason, /isn't connected/);
  assert.match(decide(aiTask(), ctx({ estimateUsd: null })).reason, /Settings > Pricing/);
  const cap = decide(aiTask(), ctx({ spentUsd: 1.995, estimateUsd: 0.01 }));
  assert.equal(cap.action, "skip");
  assert.match(cap.reason, /monthly limit/);
  assert.equal(decide(aiTask(), ctx({ spentUsd: 1.99, estimateUsd: 0.01 })).action, "run", "exactly at the limit is allowed");
  assert.equal(decide(aiTask(), ctx({ capUsd: 0, estimateUsd: 0 })).action, "run", "a $0 limit still lets free AIs run");
  assert.equal(decide(aiTask(), ctx({ capUsd: 0, estimateUsd: 0.001 })).action, "skip");
  assert.equal(decide(aiTask(), ctx({ capUsd: 2, spentUsd: 2.02, estimateUsd: 0 })).action, "run", "free AIs still run once the month is over the limit");
});

test("decide: at most one AI run per schedule every 15 minutes", () => {
  const now = at(2026, 12, 7, 8);
  const recent = aiTask({ lastAiRunAt: new Date(now.getTime() - COOLDOWN_MS + 1000).toISOString() });
  assert.match(decide(recent, ctx({ now })).reason, /15 minutes/);
  const old = aiTask({ lastAiRunAt: new Date(now.getTime() - COOLDOWN_MS).toISOString() });
  assert.equal(decide(old, ctx({ now })).action, "run");
});

// ---------- Runner: applyOutcome ----------

test("applyOutcome: catch-up moves to the next FUTURE time, never one run per missed slot", () => {
  const now = at(2026, 12, 7, 9); // Monday
  const missed = aiTask({ nextAt: at(2026, 12, 2, 8).toISOString() }); // last Wednesday
  const after = applyOutcome(missed, { status: "ok", cost: 0.01, ranAi: true }, now);
  assert.equal(after.nextAt, at(2026, 12, 8, 8).toISOString());
  assert.equal(after.history.length, 1);
  assert.equal(after.lastAiRunAt, now.toISOString());
  assert.equal(dueSchedules([after], now).length, 0);
});

test("applyOutcome: history keeps the last 20; Run now keeps a future time; once turns off", () => {
  const now = at(2026, 12, 7, 9);
  let s = aiTask({ nextAt: at(2026, 12, 8, 8).toISOString() });
  for (let i = 0; i < 25; i++) s = applyOutcome(s, { status: "skipped", detail: `#${i}` }, now, { manual: true });
  assert.equal(s.history.length, MAX_HISTORY);
  assert.equal(s.history.at(-1).detail, "#24");
  assert.equal(s.nextAt, at(2026, 12, 8, 8).toISOString(), "Run now doesn't move tomorrow's run");
  assert.equal(s.lastAiRunAt, undefined, "a skip isn't an AI run");
  const once = { id: "o", kind: "reminder", name: "Call", on: true, timing: { type: "once", date: "2026-12-07", time: "08:00" }, nextAt: at(2026, 12, 7, 8).toISOString() };
  const done = applyOutcome(once, { status: "ok" }, now);
  assert.equal(done.on, false);
  assert.equal(done.nextAt, null);
});

// ---------- Runner: with a fake clock and a fake AI ----------

function fakeApp({ schedules, now = at(2026, 12, 7, 9), privateMode = false, cap = 2, price = 0.01, connected = true, call, saveNote } = {}) {
  const app = { schedules: structuredClone(schedules), spend: null, now, calls: [], notes: new Map(), notices: [] };
  app.deps = {
    now: () => app.now,
    getSchedules: () => app.schedules,
    settings: () => ({ privateMode, capUsd: cap, spentUsd: spendThisMonth(app.spend, app.now) }),
    isConnected: () => connected,
    modelName: (id) => `Model ${id}`,
    estimate: () => price,
    buildSystem: async () => "Brain notes",
    call:
      call ??
      (async (req) => {
        app.calls.push(req);
        return { text: "Three jobs found.", costUsd: price };
      }),
    saveNote:
      saveNote ??
      (async (path, text) => {
        app.notes.set(path, text);
        return { ok: true };
      }),
    errorText: (err) => err.message,
    update: async (id, fn, usd) => {
      app.schedules = app.schedules.map((s) => (s.id === id ? fn(s) : s));
      app.spend = addSpend(app.spend, usd, app.now);
    },
    notify: (n) => app.notices.push(n),
  };
  return app;
}

test("runner: a task missed while the app was closed runs once, saves a note and records the cost", async () => {
  const app = fakeApp({ schedules: [aiTask({ nextAt: at(2026, 12, 2, 8).toISOString() })] });
  const runner = createRunner(app.deps);
  await runner.tick();
  await runner.tick(); // a second tick right after: nothing more is due
  assert.equal(app.calls.length, 1);
  const s = app.schedules[0];
  assert.equal(s.lastStatus, "ok");
  assert.equal(s.history.length, 1);
  assert.equal(s.history[0].notePath, "schedules/jobs-a1/2026-12-07 090000.md");
  assert.ok(app.notes.has("schedules/jobs-a1/2026-12-07 090000.md"));
  assert.equal(s.nextAt, at(2026, 12, 8, 8).toISOString());
  assert.equal(spendThisMonth(app.spend, app.now), 0.01);
  assert.equal(app.notices[0].path, "schedules/jobs-a1/2026-12-07 090000.md");
  assert.ok(app.notices[0].ok);
});

test("runner: Private mode skips AI tasks (recorded) but reminders still show", async () => {
  const due = at(2026, 12, 7, 8).toISOString();
  const app = fakeApp({ privateMode: true, schedules: [aiTask({ nextAt: due }), { id: "r1", kind: "reminder", name: "Stretch", note: "Stand up", on: true, timing: { type: "daily", time: "08:00" }, nextAt: due }] });
  await createRunner(app.deps).tick();
  assert.equal(app.calls.length, 0);
  const [ai, reminder] = app.schedules;
  assert.equal(ai.lastStatus, "skipped");
  assert.match(ai.history[0].detail, /Private mode/);
  assert.equal(ai.nextAt, at(2026, 12, 8, 8).toISOString(), "a skip still moves on to the next time");
  assert.equal(reminder.lastStatus, "ok");
  assert.equal(app.notices.length, 1, "one banner for the whole check");
  assert.match(app.notices[0].message, /^2 schedule notices: .*Reminder: Stretch\. Stand up/);
});

test("runner: the monthly limit stops the run that would go past it", async () => {
  const due = at(2026, 12, 7, 8).toISOString();
  const app = fakeApp({ cap: 0.015, price: 0.01, schedules: [aiTask({ id: "a", nextAt: due }), aiTask({ id: "b", name: "News", nextAt: due })] });
  await createRunner(app.deps).tick();
  assert.equal(app.calls.length, 1, "the second run would pass $0.015");
  assert.equal(app.schedules[0].lastStatus, "ok");
  assert.equal(app.schedules[1].lastStatus, "skipped");
  assert.match(app.schedules[1].history[0].detail, /monthly limit/);
});

test("runner: an AI that isn't connected, an AI error and a failed save are recorded, never thrown", async () => {
  const due = at(2026, 12, 7, 8).toISOString();
  const offline = fakeApp({ connected: false, schedules: [aiTask({ nextAt: due })] });
  const offRunner = createRunner(offline.deps);
  offline.now = new Date(offline.now.getTime() + STARTUP_GRACE_MS + 1000); // past the start-up wait
  await offRunner.tick();
  assert.equal(offline.schedules[0].lastStatus, "error");
  assert.match(offline.schedules[0].history[0].detail, /isn't connected/);
  assert.equal(offline.calls.length, 0);

  const failing = fakeApp({
    schedules: [aiTask({ nextAt: due })],
    call: async () => {
      throw Object.assign(new Error("The service is busy. Try again in a minute."), { estimatedCostUsd: 0.002 });
    },
  });
  await createRunner(failing.deps).tick();
  assert.equal(failing.schedules[0].lastStatus, "error");
  assert.match(failing.schedules[0].history[0].detail, /busy/);
  assert.equal(spendThisMonth(failing.spend, failing.now), 0.002, "a part answer that was charged still counts");
  assert.ok(failing.schedules[0].lastAiRunAt, "the cooldown starts even after an error");

  const noSave = fakeApp({ schedules: [aiTask({ nextAt: due })], saveNote: async () => ({ ok: false, error: "It looks like a key." }) });
  await createRunner(noSave.deps).tick();
  assert.equal(noSave.schedules[0].lastStatus, "error");
  assert.match(noSave.schedules[0].history[0].detail, /couldn't be saved to the Brain: It looks like a key/);
});

test("runner: Run now twice in 15 minutes calls the AI once", async () => {
  const app = fakeApp({ schedules: [aiTask({ nextAt: at(2026, 12, 8, 8).toISOString() })] });
  const runner = createRunner(app.deps);
  await runner.runNow("a1");
  app.now = new Date(app.now.getTime() + 5 * 60 * 1000);
  await runner.runNow("a1");
  assert.equal(app.calls.length, 1);
  assert.equal(app.schedules[0].history.length, 2);
  assert.match(app.schedules[0].history[1].detail, /15 minutes/);
  assert.equal(app.schedules[0].nextAt, at(2026, 12, 8, 8).toISOString(), "tomorrow's run is kept");
});

test("runner: the same schedule never runs twice at once (Run now during a tick)", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const app = fakeApp({ schedules: [aiTask({ nextAt: at(2026, 12, 7, 8).toISOString() })] });
  app.deps.call = async (req) => {
    app.calls.push(req);
    await gate; // the AI is still answering...
    return { text: "ok", costUsd: 0 };
  };
  const runner = createRunner(app.deps);
  const ticking = runner.tick();
  await new Promise((r) => setTimeout(r, 0));
  assert.ok(runner.isRunning("a1"));
  const second = await runner.runNow("a1");
  assert.deepEqual(second, { busy: true });
  assert.deepEqual(await runner.tick(), [], "an overlapping tick does nothing");
  release();
  await ticking;
  assert.equal(app.calls.length, 1);
  assert.ok(!runner.isRunning("a1"));
});

test("runner: a schedule deleted or turned off while waiting its turn doesn't run", async () => {
  const due = at(2026, 12, 7, 8).toISOString();
  const app = fakeApp({ schedules: [aiTask({ id: "a", nextAt: due }), aiTask({ id: "b", nextAt: due })] });
  const call = app.deps.call;
  app.deps.call = async (req) => {
    app.schedules = app.schedules.filter((s) => s.id !== "b"); // deleted while "a" ran
    return call(req);
  };
  await createRunner(app.deps).tick();
  assert.equal(app.calls.length, 1);
  assert.deepEqual(app.schedules.map((s) => s.id), ["a"]);
});

test("runner: Brain notes go with the prompt only when the task asks for them", async () => {
  const due = at(2026, 12, 7, 8).toISOString();
  const app = fakeApp({ schedules: [aiTask({ id: "a", nextAt: due, useBrain: true }), aiTask({ id: "b", nextAt: due, lastAiRunAt: undefined })] });
  await createRunner(app.deps).tick();
  assert.equal(app.calls[0].system, "Brain notes");
  assert.equal(app.calls[1].system, undefined);
});

// ---------- Review fixes: damaged data, unique note paths, Brain order, combined notices, answer length ----------

test("normalizeSchedules: damaged or hand-edited data gets safe defaults", () => {
  assert.deepEqual(normalizeSchedules(null), []);
  assert.deepEqual(normalizeSchedules({ a: 1 }), []);
  const [s] = normalizeSchedules([null, "x", { name: "no id" }, { id: "a", kind: "weird", history: { 0: "bad" }, timing: "daily", nextAt: "not a date", on: "yes" }]);
  assert.equal(s.id, "a");
  assert.equal(s.kind, "reminder");
  assert.equal(s.name, "Untitled schedule");
  assert.deepEqual(s.history, []);
  assert.deepEqual(s.timing, {});
  assert.equal(s.nextAt, undefined, "a broken time is worked out again at start-up");
  assert.equal(s.on, false, "only a real true turns it on");
  assert.equal(normalizeSchedules([{ id: "b", nextAt: null }])[0].nextAt, null, "null still means 'won't run again'");
  assert.equal(normalizeSchedules([{ id: "c", history: Array.from({ length: 30 }, () => ({ at: "x" })) }])[0].history.length, MAX_HISTORY);
});

test("runner: a history that isn't a list doesn't stop the save (no repeat paid call)", async () => {
  const app = fakeApp({ schedules: [aiTask({ history: { broken: true }, nextAt: at(2026, 12, 7, 8).toISOString() })] });
  const runner = createRunner(app.deps);
  await runner.tick();
  app.now = new Date(app.now.getTime() + 60 * 1000);
  await runner.tick();
  assert.equal(app.calls.length, 1);
  assert.equal(app.schedules[0].history.length, 1);
  assert.equal(app.schedules[0].nextAt, at(2026, 12, 8, 8).toISOString());
});

test("runner: if saving always fails, the AI is still called once, and the spend still counts", async () => {
  const due = at(2026, 12, 7, 8).toISOString();
  const app = fakeApp({ cap: 0.015, price: 0.01, schedules: [aiTask({ id: "a", nextAt: due }), aiTask({ id: "b", nextAt: due })] });
  app.deps.update = async () => {
    throw new Error("disk full");
  };
  const runner = createRunner(app.deps);
  for (let i = 0; i < 5; i++) {
    await runner.tick(); // the saved list never changes, so both still look due every time
    app.now = new Date(app.now.getTime() + 45 * 1000);
  }
  assert.equal(app.calls.length, 1, "a once per due time; b over the limit because a's spend is remembered");
  assert.match(app.notices[0].message, /couldn't save that it did/);
  await runner.runNow("a");
  assert.equal(app.calls.length, 1, "the 15-minute guard is remembered too");
});

test("result notes: two schedules whose names make the same slug never share a folder", () => {
  const when = at(2026, 12, 7, 8);
  const a = resultNotePath({ id: "sabc123", name: "Jobs!" }, when);
  const b = resultNotePath({ id: "sxyz789", name: "Jobs?" }, when);
  assert.notEqual(a, b);
  const c = resultNotePath({ id: "s1", name: "Работа" }, when);
  const d = resultNotePath({ id: "s2", name: "仕事" }, when);
  assert.notEqual(c, d, "names with no a-z letters");
  for (const path of [a, b, c, d]) assert.equal(cleanNotePath(path), path);
  assert.notEqual(resultNotePath({ id: "s1", name: "x" }, when), resultNotePath({ id: "s1", name: "x" }, new Date(when.getTime() + 1000)), "seconds in the name");
});

test("Brain: schedule results are read last, so they never push other notes out of the cap", async () => {
  assert.equal(readOrder("schedules/jobs-a1/2026-12-07 080000.md"), 4);
  assert.ok(readOrder("trips/plan.md") < readOrder("schedules/x/y.md"));
  const files = { "map.md": "# Map\n", "trips/plan.md": "# Trip\nRome in May" };
  for (let i = 0; i < 320; i++) files[`schedules/jobs-a1/2026-12-07 ${String(i).padStart(6, "0")}.md`] = `# Jobs ${i}\n`;
  setBrainIO(memoryIO(files));
  const { files: read } = await readAllNotes(); // reads at most 300
  const paths = read.map((f) => f.path);
  assert.ok(paths.includes("trips/plan.md"), "before the fix, sorting by name left trips/ out");
  assert.ok(paths.includes("map.md"));
  assert.equal(paths.at(-1).startsWith("schedules/"), true);
  setBrainIO(memoryIO());
});

test("combineNotices: one notice as it is; several as one banner, none lost", () => {
  assert.equal(combineNotices([]), null);
  const one = { message: "Reminder: Stretch", ok: true };
  assert.equal(combineNotices([one]), one);
  const two = combineNotices([one, { message: '"Jobs": Skipped: Private mode is on.', warn: true }]);
  assert.match(two.message, /^2 schedule notices: Reminder: Stretch\. "Jobs": Skipped: Private mode is on\.$/);
  assert.equal(two.ok, false);
  assert.equal(two.warn, true);
  const many = combineNotices(Array.from({ length: 6 }, (_, i) => ({ message: `Reminder: R${i}`, ok: true })));
  assert.match(many.message, /^6 schedule notices: Reminder: R2\. .*R5\. And 2 more: see History/);
  assert.ok(many.ok);
});

test("limitedCall: an answer that runs far past the estimate is stopped and kept", async () => {
  // A fake send() that streams until it's stopped, then throws like the real one (ABORTED + an estimate).
  const endless = async ({ signal, onToken }) => {
    for (let i = 0; i < 10000; i++) {
      if (signal.aborted) throw Object.assign(new Error("stopped"), { code: "ABORTED", estimatedCostUsd: 0.003 });
      onToken("word ");
    }
    return { text: "never", costUsd: 1 };
  };
  const res = await limitedCall(endless, { modelId: "m", prompt: "p" }, 100);
  assert.ok(res.text.length < 200);
  assert.match(res.text, /length limit/);
  assert.equal(res.costUsd, 0.003);
  const short = await limitedCall(async ({ onToken }) => (onToken("hi"), { text: "hi", costUsd: 0.001 }), { modelId: "m" }, 100);
  assert.deepEqual(short, { text: "hi", costUsd: 0.001 });
  await assert.rejects(limitedCall(async () => Promise.reject(Object.assign(new Error("busy"), { code: "RATE" })), {}, 100), /busy/, "other errors still reach the runner");
  assert.equal(MAX_ANSWER_CHARS, 12000);
});

test("finished once-schedules say when they ran", () => {
  const now = at(2026, 12, 7, 9);
  const done = { on: false, timing: { type: "once" }, history: [{ at: at(2026, 12, 7, 8).toISOString(), status: "ok" }] };
  assert.equal(nextLine(done, now), "Done (ran once today at 8:00)");
  assert.equal(nextLine({ on: false, timing: { type: "daily" }, history: done.history }, now), "Off");
});

test("runner fixes: start-up wait for a local AI, error with no cost counts the estimate, Run now on a due reminder", async () => {
  const due = at(2026, 12, 7, 8).toISOString();
  // Right after start-up an AI that isn't listed yet is left due, not recorded as an error.
  let connected = false;
  const early = fakeApp({ schedules: [aiTask({ nextAt: due })] });
  early.deps.isConnected = () => connected;
  const runner = createRunner(early.deps);
  await runner.tick();
  assert.ok(!early.schedules[0].history?.length, "nothing recorded while waiting");
  connected = true;
  await runner.tick();
  assert.equal(early.calls.length, 1, "it runs once the AI shows up");

  // A paid call that fails without saying what it cost counts the estimate toward the limit.
  const noCost = fakeApp({ price: 0.01, schedules: [aiTask({ nextAt: due })], call: async () => { throw new Error("Couldn't write the Usage log."); } });
  await createRunner(noCost.deps).tick();
  assert.equal(spendThisMonth(noCost.spend, noCost.now), 0.01);

  // Run now on a due reminder whose save fails: the next check doesn't show it again.
  const rem = fakeApp({ schedules: [{ id: "r1", kind: "reminder", name: "Stretch", on: true, timing: { type: "daily", time: "08:00" }, nextAt: due }] });
  rem.deps.update = async () => { throw new Error("disk full"); };
  const rr = createRunner(rem.deps);
  await rr.runNow("r1");
  await rr.tick();
  assert.equal(rem.notices.length, 1, "shown once");
});
