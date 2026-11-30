// P0-2 (audit 2026-11-30): spending limits under a cent, the person's own prices, and the calls that
// skipped the limit (simple mode, @messages). Fake AIs only (no real calls, $0).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { memoryIO, setProjectIO } from "../src/lib/workspace/fs.js";
import { createProject, filesFor, saveProject } from "../src/lib/workspace/projects.js";
import { intake, messageSeat, simpleAnswer } from "../src/lib/workspace/loop.js";
import { estimateRun, overLimit, callCost, rangeText, dollars, limitFrom, DEFAULT_LIMIT } from "../src/lib/workspace/costGuard.js";
import { isLocalModel, priceFor } from "../src/lib/pricing.js";
import { summarize } from "../src/lib/costs.js";

beforeEach(() => setProjectIO(memoryIO()));

const SEATS = [
  { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
  { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  { role: "reviewer", name: "Reviewer", modelId: "deepseek-chat" },
];

/** Fake AIs that record every call; the Lead answers with a one-task plan. */
function fakeDeps(project, more = {}) {
  const calls = [];
  const ask = async ({ seat, system = "", prompt, kind }) => {
    calls.push({ role: seat.role, kind, system, prompt });
    if (kind === "plan") return { text: JSON.stringify({ summary: "s", tasks: [{ title: "Do it", seat: "builder", checks: ["done"] }] }), costUsd: 0 };
    return { text: "Answer.", costUsd: 0 };
  };
  return { calls, deps: { ask, canEdit: () => true, files: filesFor(project.folder), approve: async () => true, notes: async () => ({ notes: [] }), save: (p) => saveProject(p), ...more } };
}

test("a typed limit keeps 4 decimals and never rounds down to 0 (0 would mean no limit)", () => {
  assert.equal(limitFrom("0.005"), 0.005);
  assert.equal(limitFrom(0.004), 0.004, "before, 0.004 was rounded to 0.00, which turned the limit off");
  assert.ok(limitFrom("0.00001") > 0, "a tiny positive amount stays a limit");
  assert.equal(limitFrom("0"), DEFAULT_LIMIT);
  assert.equal(limitFrom("abc"), DEFAULT_LIMIT);
  assert.equal(limitFrom("-1"), DEFAULT_LIMIT);
});

test("a $0.005 limit stops the next call that would pass it", () => {
  assert.equal(overLimit(0.0029, 0.0015, 0.005), false);
  assert.equal(overLimit(0.0029, 0.003, 0.005), true);
  assert.equal(overLimit(10, 10, 0), false, "0 = no limit");
});

test("amounts under a cent are shown with their decimals, not as $0.00 or $0.01", () => {
  assert.equal(dollars(0.005), "$0.005");
  assert.equal(dollars(0.0029), "$0.0029");
  assert.equal(dollars(1), "$1.00");
  assert.equal(dollars(0), "$0.00");
  assert.equal(dollars(0.00001), "under $0.0001");
  assert.equal(rangeText({ low: 0.004, high: 0.02 }), "$0.004 to $0.02");
  assert.equal(rangeText({ low: 0, high: 0 }), "Free (local AIs or your plan)");
  assert.match(rangeText({ low: 0.01, high: 0.5, unknown: true }), /plus AIs with no known price$/);
});

test("the estimate counts 'Run to the end' fix rounds once (they were counted twice in the high end)", () => {
  const seats = [{ role: "lead", modelId: "claude-opus-5-5" }, { role: "builder", modelId: "claude-sonnet-5-5" }, { role: "reviewer", modelId: "deepseek-chat" }];
  const tasks = [{ seat: "builder", checker: "reviewer" }, { seat: "builder", checker: "reviewer" }];
  const p = "x".repeat(4000);
  const c = (m, k) => callCost(m, p, k);
  const perTask = 3 * c("claude-sonnet-5-5", "build") + 3 * c("deepseek-chat", "review"); // cap 3 rounds of work and review
  const summary = c("claude-opus-5-5", "summary");
  const stepIns = 2 * c("claude-opus-5-5", "plan") + perTask; // a Lead step-in per task, plus one more task's worth
  const fix = 3 * (c("claude-opus-5-5", "review") + c("claude-opus-5-5", "plan") + 2 * perTask);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  near(estimateRun({ tasks, seats, cap: 3 }).high, 2 * perTask + stepIns + summary);
  near(estimateRun({ tasks, seats, cap: 3, fixRound: true }).high, 2 * perTask + fix + stepIns + summary);
});

test("LM Studio models count as local (free) everywhere, and a missing id doesn't crash", () => {
  assert.equal(isLocalModel("api:lmstudio/qwen3"), true);
  assert.equal(isLocalModel("ollama:qwen3:8b"), true);
  assert.equal(isLocalModel("claude-opus-5-5"), false);
  assert.equal(isLocalModel(undefined), false);
  assert.equal(priceFor(undefined), null);
  assert.deepEqual(priceFor("api:lmstudio/qwen3"), { input: 0, output: 0 });
  assert.equal(summarize([{ servedBy: "api:lmstudio/qwen3", costUsd: 0 }, { servedBy: "ollama:x", costUsd: 0 }, { servedBy: "claude-opus-5-5", costUsd: 0.1 }]).freeLocal, 2);
});

test("the person's own prices (Settings) reach the cost guard: a custom model is held to the limit, not 'price unknown'", async () => {
  const seats = [{ role: "lead", name: "Lead", modelId: "api:custom/big" }, { role: "builder", name: "Builder", modelId: "api:custom/big" }];
  const project = await createProject({ name: "Custom", kind: "website", goal: "A page", seats });
  project.limit = 0.005;
  const { deps, calls } = fakeDeps(project, { priceOverrides: () => ({ "api:custom/big": { input: 1000, output: 1000 } }) });
  await intake(project, deps);
  assert.equal(project.run.pausedFor, "limit", "known (custom) price, over the limit");
  assert.equal(calls.length, 0, "nothing was spent");
  const other = await createProject({ name: "Custom 2", kind: "website", goal: "A page", seats: structuredClone(seats) });
  await intake(other, fakeDeps(other).deps);
  assert.equal(other.run.pausedFor, "price", "without the person's price it's unknown");
});

test("Continue after a limit pause while planning keeps the AIs already approved at an unknown price", async () => {
  const project = await createProject({ name: "Keep", kind: "website", goal: "A page", seats: structuredClone(SEATS) });
  project.run = { status: "paused", pausedFor: "limit", plan: null, spent: 0.01, limit: 1, taskIndex: 0, results: [], unknownOkModels: ["api:custom/x"] };
  await intake(project, fakeDeps(project).deps);
  assert.deepEqual(project.run.unknownOkModels, ["api:custom/x"]);
  assert.equal(project.run.spent, 0.01, "still the same run");
});

test("an @message respects a LOWERED project limit, and an unknown price is asked about once", async () => {
  const project = await createProject({ name: "Msg", kind: "website", goal: "A page", seats: structuredClone(SEATS) });
  project.run = { status: "idle", plan: null, taskIndex: 0, spent: 0.004, limit: 1, cap: 3, results: [] }; // made when the limit was $1
  project.limit = 0.005; // lowered since
  const { deps, calls } = fakeDeps(project);
  const builder = project.seats.find((s) => s.role === "builder");
  await messageSeat(project, deps, builder, "make it blue");
  assert.equal(calls.length, 0);
  assert.match(project.messages.at(-1).text, /Not sent: .*past its limit of \$0\.005 \(spent so far: \$0\.004\)/);
  // An AI with no known price: the first send is held (it used to count as $0), a second one goes on.
  builder.modelId = "api:custom/unknown";
  project.limit = 1;
  await messageSeat(project, deps, builder, "make it blue");
  assert.equal(calls.length, 0);
  assert.match(project.messages.at(-1).text, /doesn't know the price/);
  await messageSeat(project, deps, builder, "make it blue");
  assert.equal(calls.length, 1, "sent the second time");
  assert.equal(project.run.status, "idle", "a message never pauses the run");
});

test("simple mode checks the limit before answering, and puts the project's files before the growing conversation", async () => {
  const project = await createProject({ name: "Trip", kind: "trip", goal: "Plan a weekend", seats: structuredClone(SEATS) });
  project.limit = 0.00001;
  const { deps, calls } = fakeDeps(project);
  await simpleAnswer(project, deps, "Where should we stay?");
  assert.equal(calls.length, 0, "over the limit: no paid call");
  assert.match(project.messages.at(-1).text, /Not sent/);
  project.limit = 1;
  await simpleAnswer(project, deps, "And where should we eat?");
  assert.equal(calls.length, 1);
  const prompt = calls[0].prompt;
  assert.ok(prompt.indexOf("Files in the project") < prompt.indexOf("The conversation so far"), "files first (cache-friendly)");
  assert.ok(prompt.indexOf("The conversation so far") < prompt.indexOf("The person says: And where should we eat?"));
});
