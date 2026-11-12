// Tests for the Reviewer's sign-off on the Manager's plan (v0.99.5).
import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewerPrompt, parseReview, planDiff, reviewTurn, REVIEW_ERROR } from "../src/lib/planReview.js";
import { PLAN_TOKENS } from "../src/lib/orchestrator.js";
import { usageToCsv, USED_IN } from "../src/lib/usageExport.js";
import { summarize } from "../src/lib/costs.js";

const agents = [
  { id: "researcher", name: "Research Agent", description: "Finds facts", modelId: "ollama:qwen3:8b" },
  { id: "reviewer", name: "Reviewer Agent" },
  { id: "code-gis-architect", name: "Code & GIS Architect", description: "Designs pipelines" },
];
const usable = ["ollama:qwen3:8b", "api:deepseek/deepseek-v4.1-flash", "api:openai/gpt-5-mini"];
const plan = [
  { agentId: "researcher", modelId: "api:deepseek/deepseek-v4.1-flash", task: "Find sources", focus: "Primary sources" },
  { agentId: "reviewer", modelId: "ollama:qwen3:8b", task: "Check them" },
];

test("reviewerPrompt has the goal, the plan as JSON, the agents, the models with price class, and the JSON answer shape", () => {
  const p = reviewerPrompt("Compare QGIS and ArcGIS", plan, agents, [{ id: "ollama:qwen3:8b", label: "Qwen3 8B" }], (id) => (id.startsWith("ollama:") ? "Free" : "Paid"));
  assert.match(p, /Goal:\nCompare QGIS and ArcGIS/);
  assert.match(p, /"agent": "researcher"/);
  assert.match(p, /"focus": "Primary sources"/);
  assert.match(p, /id "code-gis-architect": Code & GIS Architect\. Designs pipelines/);
  assert.match(p, /"ollama:qwen3:8b": Qwen3 8B \(Free\)/);
  assert.match(p, /"verdict": "agree" or "disagree"/);
});

test("parseReview: agree", () => {
  const r = parseReview('{"verdict": "Agree", "summary": "Looks good.", "issues": [], "steps": []}', agents, usable);
  assert.deepEqual(r, { ok: true, verdict: "agree", summary: "Looks good.", issues: [], revisedSteps: null, notes: [] });
});

test("parseReview: disagree with a revised plan in a fenced block", () => {
  const reply = [
    "Some thoughts first.",
    "```json",
    JSON.stringify({
      verdict: "disagree",
      summary: "Use a cheaper model and add the architect.",
      issues: ["DeepSeek isn't needed for this", "", "Nobody designs the pipeline"],
      steps: [
        { agent: "researcher", model: "ollama:qwen3:8b", task: "Find sources" },
        { agent: "code-gis-architect", model: "api:openai/gpt-5-mini", task: "Design the pipeline", reason: "Missing role" },
      ],
    }),
    "```",
  ].join("\n");
  const r = parseReview(reply, agents, usable);
  assert.equal(r.ok, true);
  assert.equal(r.verdict, "disagree");
  assert.deepEqual(r.issues, ["DeepSeek isn't needed for this", "Nobody designs the pipeline"]); // blank issues dropped
  assert.deepEqual(r.revisedSteps.map((s) => [s.agentId, s.modelId]), [["researcher", "ollama:qwen3:8b"], ["code-gis-architect", "api:openai/gpt-5-mini"]]);
  assert.equal(r.revisedSteps[1].focus, "Designs pipelines"); // Focus defaults to the agent's description
});

test("parseReview: unknown agents in the revision are dropped; an all-unknown revision keeps only the issues", () => {
  const some = parseReview(JSON.stringify({ verdict: "disagree", summary: "s", issues: ["x"], steps: [{ agent: "hacker", model: "ollama:qwen3:8b", task: "t" }, { agent: "reviewer", model: "ollama:qwen3:8b", task: "Check" }] }), agents, usable);
  assert.deepEqual(some.revisedSteps.map((s) => s.agentId), ["reviewer"]);
  assert.match(some.notes[0], /hacker/);
  const none = parseReview(JSON.stringify({ verdict: "disagree", summary: "s", issues: ["x"], steps: [{ agent: "hacker", model: "ollama:qwen3:8b", task: "t" }] }), agents, usable);
  assert.equal(none.ok, true);
  assert.equal(none.revisedSteps, null);
  assert.match(none.notes[0], /couldn't be used/);
  const noSteps = parseReview(JSON.stringify({ verdict: "disagree", summary: "s", issues: ["x"] }), agents, usable);
  assert.equal(noSteps.revisedSteps, null);
  assert.deepEqual(noSteps.notes, []);
});

test("parseReview: unreadable answers give the plain-English error", () => {
  for (const reply of ["", "Looks fine to me.", '{"verdict": "maybe"}', "[1, 2]", '{"summary": "no verdict"}', null]) {
    assert.deepEqual(parseReview(reply, agents, usable), { ok: false, error: REVIEW_ERROR }, String(reply));
  }
  assert.equal(REVIEW_ERROR, "The Reviewer's answer couldn't be read.");
});

test("planDiff marks changed models and tasks, added and removed steps", () => {
  const revised = [
    { agentId: "researcher", modelId: "ollama:qwen3:8b", task: "Find sources" }, // model changed
    { agentId: "code-gis-architect", modelId: "ollama:qwen3:8b", task: "Design" }, // added
  ];
  const d = planDiff(plan, revised);
  assert.deepEqual(d.map((r) => [r.change, r.step.agentId, r.fields.join("+")]), [
    ["changed", "researcher", "model"],
    ["added", "code-gis-architect", ""],
    ["removed", "reviewer", ""],
  ]);
  assert.equal(d[0].before.modelId, "api:deepseek/deepseek-v4.1-flash");
  // The same plan: every step "same".
  assert.ok(planDiff(plan, plan).every((r) => r.change === "same"));
  // Two steps for one agent match in order.
  const twice = planDiff([{ agentId: "a", modelId: "m", task: "1" }, { agentId: "a", modelId: "m", task: "2" }], [{ agentId: "a", modelId: "m", task: "1" }, { agentId: "a", modelId: "m", task: "2b" }]);
  assert.deepEqual(twice.map((r) => r.change), ["same", "changed"]);
});

test("reviewTurn: the Reviewer's call in the cost estimate", () => {
  assert.deepEqual(reviewTurn(100, "ollama:qwen3:8b", 50), { label: "Reviewer check", modelId: "ollama:qwen3:8b", inputTokens: 100 + 50 + 2 * PLAN_TOKENS, outputTokens: PLAN_TOKENS });
});

test("Usage: the Reviewer's call is its own kind, counted in the run's one question", () => {
  const events = [
    { modelId: "ollama:qwen3:8b", servedBy: "ollama:qwen3:8b", costUsd: 0, inTok: 10, outTok: 5, kind: "manager", qid: "r1" },
    { modelId: "api:openai/gpt-5-mini", servedBy: "api:openai/gpt-5-mini", costUsd: 0.002, inTok: 20, outTok: 8, kind: "reviewer", qid: "r1" },
    { modelId: "ollama:qwen3:8b", servedBy: "ollama:qwen3:8b", costUsd: 0, inTok: 30, outTok: 9, kind: "agent", qid: "r1" },
  ];
  assert.equal(USED_IN.reviewer, "Agent desk (Reviewer)");
  assert.match(usageToCsv(events), /Agent desk \(Reviewer\)/);
  const t = summarize(events);
  assert.equal(t.questions, 1);
  assert.equal(t.totalUsd, 0.002);
});

test("the Reviewer's revised plan keeps 'checks', and the designated Reviewer checks the step before it", () => {
  const reply = JSON.stringify({
    verdict: "disagree",
    summary: "s",
    issues: ["x"],
    steps: [
      { agent: "researcher", model: "ollama:qwen3:8b", task: "Find" },
      { agent: "code-gis-architect", model: "ollama:qwen3:8b", task: "Design" },
      { agent: "reviewer", model: "ollama:qwen3:8b", task: "Check" }, // no "checks": the default rule applies
    ],
  });
  const r = parseReview(reply, agents, usable, null, { reviewerId: "reviewer" });
  assert.equal(r.revisedSteps[2].checks, 1); // the architect, just before it
  const explicit = parseReview(JSON.stringify({ verdict: "disagree", summary: "s", issues: [], steps: [{ agent: "researcher", task: "Find", model: "ollama:qwen3:8b" }, { agent: "code-gis-architect", task: "D", model: "ollama:qwen3:8b" }, { agent: "reviewer", task: "Check", model: "ollama:qwen3:8b", checks: 1 }] }), agents, usable, null, { reviewerId: "reviewer" });
  assert.equal(explicit.revisedSteps[2].checks, 0); // the Reviewer said step 1
  // The plan the Reviewer reads shows checks as step numbers.
  const p = reviewerPrompt("G", [{ id: "s1", agentId: "researcher", modelId: "m", task: "Find" }, { id: "s2", agentId: "reviewer", modelId: "m", task: "Check", checks: "s1" }], agents, []);
  assert.match(p, /"checks": 1/);
});
