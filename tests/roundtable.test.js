// Tests for reviews (Accept / rework / Reject) and the roundtable discussion helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setReview, reviewsByModel, approvalScore } from "../src/lib/reviews.js";
import { currentThread, turnPrompt, summaryPrompt, discussionMarkdown, discussionFileName, speakerName } from "../src/lib/discussion.js";

test("one review per answer; reviewing again replaces it; null clears it", () => {
  let r = setReview([], { msgId: "a", modelId: "m1", review: "accept" });
  r = setReview(r, { msgId: "a", modelId: "m1", review: "reject" });
  assert.equal(r.length, 1);
  assert.equal(r[0].review, "reject");
  r = setReview(r, { msgId: "b", modelId: "m1", review: "rework", comment: "shorter" });
  assert.equal(r[1].comment, "shorter");
  assert.equal(setReview(r, { msgId: "a", modelId: "m1", review: null }).length, 1);
});

test("approval: accept 1, rework 0.5, reject 0; best AI first", () => {
  const reviews = [
    { modelId: "m1", review: "accept" },
    { modelId: "m1", review: "rework" },
    { modelId: "m2", review: "reject" },
    { modelId: "m2", review: "accept" },
    { modelId: "m3", review: "accept" },
  ];
  const rows = reviewsByModel(reviews);
  assert.deepEqual(rows.map((r) => [r.modelId, r.score]), [["m3", 100], ["m1", 75], ["m2", 50]]);
  assert.equal(approvalScore(reviews), 70);
  assert.equal(approvalScore([]), null);
});

const chat = {
  id: "abc123",
  title: "Buy or lease?",
  messages: [
    { role: "user", content: "old question" },
    { role: "assistant", content: "old answer", modelId: "m1" },
    { role: "user", content: "Buy or lease a car?" },
    { role: "assistant", content: "Buy.", modelId: "m1" },
    { role: "assistant", content: "Lease.", modelId: "m2", agentId: "researcher" },
    { role: "user", content: "Rework for m1: shorter", reworkOf: "x" },
    { role: "assistant", content: "Buy, usually.", modelId: "m1", round: 1 },
    { role: "assistant", content: "failed", modelId: "m2", error: true },
  ],
};
const labelOf = (id) => ({ m1: "Claude", m2: "Llama" })[id] ?? id;
const agentName = (id) => ({ researcher: "Researcher" })[id] ?? null;

test("currentThread: the latest real question and its answers (rework notes and errors skipped)", () => {
  const t = currentThread(chat.messages);
  assert.equal(t.question.content, "Buy or lease a car?");
  assert.deepEqual(t.answers.map((a) => a.content), ["Buy.", "Lease.", "Buy, usually."]);
  assert.equal(speakerName(t.answers[1], labelOf, agentName), "Llama · Researcher");
  assert.equal(speakerName(t.answers[2], labelOf, agentName), "Claude · round 1");
});

test("turn and summary prompts include the question, every answer and the file path", () => {
  const thread = currentThread(chat.messages);
  const p = turnPrompt({ thread, me: "Llama", others: ["Claude"], round: 2, rounds: 3, filePath: "C:\\Docs\\x.md", labelOf, agentName });
  assert.match(p, /You are Llama/);
  assert.match(p, /round 2 of 3/);
  assert.match(p, /C:\\Docs\\x\.md/);
  assert.match(p, /Answer from Claude:\nBuy\./);
  assert.match(p, /Answer from Llama · Researcher:\nLease\./);
  const s = summaryPrompt({ thread, filePath: null, labelOf, agentName });
  assert.match(s, /Combine everything/);
  assert.doesNotMatch(s, /saved as a file/);
});

test("the discussion file has every turn with who said it, one file per chat", () => {
  const md = discussionMarkdown(chat, labelOf, agentName);
  assert.match(md, /^# Buy or lease\?/);
  assert.match(md, /## Claude · round 1\n\nBuy, usually\./);
  assert.doesNotMatch(md, /failed/);
  assert.equal(discussionFileName(chat), "buy-or-lease-abc123.md");
});
