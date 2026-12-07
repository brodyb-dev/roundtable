// Home card data: project progress boxes and tokens per day (checked against the Usage page's totals).
import { test } from "node:test";
import assert from "node:assert/strict";
import { projectProgress, boxState, tokensPerDay, lastDays, progressWord, niceTicks, groupSeries, spreadLabels } from "../src/lib/homeStats.js";
import { filterPeriod, summarize, perModel, perDay } from "../src/lib/costs.js";

// ---------- projectProgress ----------

const teamProject = (states, status = "running") => ({
  folder: "C:/p/site",
  name: "Token test",
  kind: "website",
  messages: [],
  run: { status, plan: { tasks: states.map((state, i) => ({ n: i + 1, title: `Task ${i + 1}`, state })) } },
});

test("projectProgress: a box per task with its state", () => {
  const [row] = projectProgress([teamProject(["passed", "working", "todo", "failed"])]);
  assert.equal(row.kind, "tasks");
  assert.equal(row.mode, "team");
  assert.deepEqual(row.boxes.map((b) => b.state), ["passed", "active", "empty", "failed"]);
  assert.equal(row.boxes[1].title, "Task 2", "the task name is there for hover and focus");
  assert.equal(row.done, false);
});

test("projectProgress: done only when every task passed and the run finished", () => {
  assert.equal(projectProgress([teamProject(["passed", "passed"], "done")])[0].done, true);
  assert.equal(projectProgress([teamProject(["passed", "passed"])])[0].done, false, "the Lead hasn't summed up yet");
  assert.equal(projectProgress([teamProject(["passed", "review"])])[0].done, false);
});

test("boxState: waiting states are active, unknown ones empty", () => {
  assert.equal(boxState({ state: "review" }), "active");
  assert.equal(boxState({ state: "yours" }), "active");
  assert.equal(boxState({ state: "needs-you" }), "active");
  assert.equal(boxState({ state: "todo" }), "empty");
  assert.equal(boxState({}), "empty");
  assert.equal(boxState(null), "empty");
});

test("projectProgress: a Simple-mode project with no plan counts its saved notes", () => {
  const trip = {
    folder: "C:/p/trip",
    name: "Vacation planning",
    kind: "trip",
    run: { status: "idle", plan: null },
    messages: [
      { kind: "answer", text: "Options...", savedAs: "notes/1-options.md" },
      { kind: "answer", text: "Not saved" },
      { kind: "answer", text: "Budget...", savedAs: "notes/2-budget.md" },
    ],
  };
  const [row] = projectProgress([trip]);
  assert.equal(row.mode, "simple");
  assert.equal(row.kind, "notes");
  assert.equal(row.notes, 2);
  assert.deepEqual(row.boxes, []);
  assert.equal(row.done, false);
});

test("projectProgress: empty or odd input doesn't throw", () => {
  assert.deepEqual(projectProgress([]), []);
  assert.deepEqual(projectProgress(null), []);
  const [row] = projectProgress([{ name: "New", kind: "website" }]);
  assert.equal(row.kind, "notes");
  assert.equal(row.notes, 0);
});

// ---------- tokensPerDay ----------

const at = (m, d, hour = 12, min = 0) => new Date(2026, m, d, hour, min).toISOString(); // local time
const now = new Date(2026, 10, 28, 18); // 28 Nov 2026, evening
const events = [
  { at: at(9, 1), servedBy: "claude-haiku-5-5", inTok: 100, outTok: 200, costUsd: 0.5 }, // too old for 30 days
  { at: at(10, 1), servedBy: "claude-opus-5-5", inTok: 10, outTok: 20, costUsd: 0.02 },
  { at: at(10, 22, 23, 30), servedBy: "deepseek-chat", inTok: 5, outTok: 7, costUsd: 0 }, // late evening: still the 22nd
  { at: at(10, 23, 0, 15), modelId: "claude-opus-5-5", servedBy: "claude-sonnet-5-5", inTok: 5, outTok: 9, costUsd: 0.01 }, // a backup answered
  { at: at(10, 28, 9), servedBy: "deepseek-chat", inTok: 1000, outTok: 3000, costUsd: 0.001 },
  { at: at(10, 28, 10), servedBy: "claude-opus-5-5", inTok: 50, costUsd: 0.003 }, // no outTok
  { at: at(10, 28, 20), servedBy: "claude-opus-5-5", inTok: 999, outTok: 999, costUsd: 0.1 }, // after "now": not counted
];

const sum = (list) => list.reduce((a, b) => a + b, 0);

test("tokensPerDay: every day is there, oldest first, with zero days filled in", () => {
  const { days, series } = tokensPerDay(events, { days: 7, now });
  assert.deepEqual(days, ["2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28"]);
  assert.equal(series.length, 1);
  assert.deepEqual(series[0].values, [12, 14, 0, 0, 0, 0, 4050]);
  assert.equal(series[0].total, 4076);
});

test("tokensPerDay matches the Usage page: same days and same token totals (last 30 days)", () => {
  const usage = filterPeriod(events, "30d", now); // what the Usage page shows for "Last 30 days"
  const { days, series } = tokensPerDay(events, { days: 30, now });
  assert.deepEqual(days, perDay(usage, "30d", now).map((d) => d.day), "the same 30 local days as the Usage chart");
  const totals = summarize(usage);
  assert.equal(sum(series[0].values), totals.inTok + totals.outTok);
  // Split by model: each line's total matches that model's row in the Usage table.
  const split = tokensPerDay(events, { days: 30, mode: "split", now }).series;
  for (const row of perModel(usage)) {
    const line = split.find((s) => s.modelId === row.modelId);
    assert.equal(line?.total ?? 0, row.inTok + row.outTok, row.modelId);
  }
});

test("tokensPerDay: one model, and split by model (most tokens first, by who really answered)", () => {
  const one = tokensPerDay(events, { days: 7, mode: "one", modelId: "claude-sonnet-5-5", now });
  assert.deepEqual(one.series.map((s) => s.values), [[0, 14, 0, 0, 0, 0, 0]]);
  const split = tokensPerDay(events, { days: 7, mode: "split", now });
  assert.deepEqual(split.series.map((s) => s.modelId), ["deepseek-chat", "claude-opus-5-5", "claude-sonnet-5-5"]);
  assert.deepEqual(split.series[0].values, [12, 0, 0, 0, 0, 0, 4000]);
});

test("tokensPerDay: no events, no model picked, or bad days still give a safe answer", () => {
  assert.deepEqual(tokensPerDay([], { days: 3, now }).series[0].values, [0, 0, 0]);
  assert.deepEqual(tokensPerDay(null, { days: 3, now }).series[0].values, [0, 0, 0]);
  assert.deepEqual(tokensPerDay(events, { mode: "one", now }).series, []);
  assert.deepEqual(tokensPerDay([], { days: 3, mode: "split", now }).series, []);
  assert.equal(tokensPerDay(events, { days: -2, now }).days.length, 7, "falls back to 7 days");
  assert.equal(tokensPerDay(events, { days: 90, now }).days.length, 90);
});

test("lastDays crosses month ends in local time", () => {
  assert.deepEqual(lastDays(3, new Date(2026, 11, 1, 8)), ["2026-11-29", "2026-11-30", "2026-12-01"]);
});

// ---------- words and chart helpers ----------

test("progressWord: a word and a count on every row (never color alone)", () => {
  const word = (p) => progressWord(projectProgress([p])[0]);
  assert.deepEqual(word(teamProject(["passed", "passed"], "done")), { word: "Done", detail: "2 of 2 passed" });
  assert.deepEqual(word({ ...teamProject(["passed", "yours", "todo"]), run: { status: "waiting", plan: { tasks: [{ n: 1, state: "passed" }, { n: 2, state: "yours" }, { n: 3, state: "todo" }] } } }), { word: "Your turn", detail: "1 of 3 passed" });
  assert.deepEqual(word({ ...teamProject(["passed", "needs-you"]), run: { status: "paused", pausedFor: "needs-you", plan: { tasks: [{ n: 1, state: "passed" }, { n: 2, state: "needs-you" }] } } }), { word: "Needs you", detail: "1 of 2 passed" });
  assert.equal(word(teamProject(["working"])).word, "Working");
  assert.deepEqual(word(teamProject(["passed", "passed", "failed"], "done")), { word: "Finished", detail: "2 of 3 passed" }, "a finished run with a failed task isn't Done");
  assert.deepEqual(word({ name: "Recipes", kind: "trip", messages: [{ savedAs: "notes/1.md" }] }), { word: "Older project", detail: "1 saved note" });
  assert.deepEqual(word({ name: "Trip", kind: "trip", messages: [] }), { word: "Not started", detail: "no plan yet" }, "a new life project isn't called an older project");
  assert.deepEqual(word({ name: "Site", kind: "website", messages: [] }), { word: "Not started", detail: "no plan yet" });
});

test("niceTicks: a tidy top value at or above the highest point", () => {
  assert.deepEqual(niceTicks(0), [0, 1]);
  assert.deepEqual(niceTicks(4050), [0, 2500, 5000]);
  assert.deepEqual(niceTicks(180), [0, 100, 200]);
  assert.deepEqual(niceTicks(1000), [0, 500, 1000]);
  assert.deepEqual(niceTicks(7), [0, 5, 10]);
});

test("groupSeries: at most 5 lines, the rest added up as Other", () => {
  const s = (id, v) => ({ modelId: id, values: [v, 0], total: v });
  const six = [s("a", 6), s("b", 5), s("c", 4), s("d", 3), s("e", 2), s("f", 1)];
  const out = groupSeries(six);
  assert.deepEqual(out.map((x) => x.modelId), ["a", "b", "c", "d", "other"]);
  assert.deepEqual(out[4].values, [3, 0]);
  assert.equal(out[4].total, 3);
  assert.equal(groupSeries(six.slice(0, 5)).length, 5, "five or fewer stay as they are");
});

test("spreadLabels: names at least 14px apart, inside the plot, in the original order", () => {
  assert.deepEqual(spreadLabels([50, 50, 50], 14, 0, 200), [50, 64, 78], "three lines ending at the same value");
  assert.deepEqual(spreadLabels([100, 20], 14, 0, 200), [100, 20], "far apart: unchanged");
  assert.deepEqual(spreadLabels([195, 195], 14, 0, 200), [186, 200], "near the bottom: pushed up, not out");
  assert.deepEqual(spreadLabels([-5], 14, 10, 200), [10], "clamped to the top");
  assert.deepEqual(spreadLabels([]), []);
});

// ---------- Phase 5: the still spend pill and the Home starters ----------
import { spendPill, HOME_STARTERS } from "../src/lib/homeStats.js";
import { TEMPLATES as ALL_TEMPLATES } from "../src/lib/workspace/templates.js";

test("spend pill: today's spend per AI (most first) and this month's total, from the usage log", () => {
  const now = new Date(2026, 10, 30, 15, 0);
  const at = (d, h = 10) => new Date(2026, 10, d, h).toISOString();
  const events = [
    { at: at(30), modelId: "claude-sonnet-5-5", costUsd: 0.31 },
    { at: at(30), modelId: "deepseek-chat", servedBy: "deepseek-chat", costUsd: 0.09 },
    { at: at(30, 11), modelId: "claude-sonnet-5-5", costUsd: 0.02 },
    { at: at(12), modelId: "claude-sonnet-5-5", costUsd: 5 },
    { at: new Date(2026, 9, 30).toISOString(), modelId: "x", costUsd: 100 }, // last month
  ];
  const s = spendPill(events, now);
  assert.ok(Math.abs(s.today - 0.42) < 1e-9);
  assert.ok(Math.abs(s.month - 5.42) < 1e-9);
  assert.deepEqual(s.rows.map((r) => r.modelId), ["claude-sonnet-5-5", "deepseek-chat"]);
  assert.deepEqual(spendPill([], now), { today: 0, month: 0, rows: [] });
});

test("Home starters open real project kinds", () => {
  assert.equal(HOME_STARTERS.length, 4);
  for (const s of HOME_STARTERS) assert.ok(ALL_TEMPLATES.some((t) => t.id === s.id), s.id);
});
