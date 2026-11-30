// Tests for @mentions (AI + agent per message) and the subscription-app provider.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleFor, mentionTargets, parseMentions, findMentions, mentionAtCursor, mentionMenu } from "../src/lib/mentions.js";
import { parseCliLine, flatten, looksLikeLogin, CLI_MODELS } from "../src/lib/providers/cli.js";
import { listPickerModels, subscriptionModels, findModel } from "../src/lib/providers/index.js";
import { priceFor, costFor } from "../src/lib/pricing.js";
import { formatStats } from "../src/lib/format.js";
import { DEFAULT_PERSONAS } from "../src/lib/personas.js";

const models = [
  { id: "sub:claude-code", label: "Claude (your plan)", handle: "claude" },
  { id: "deepseek-chat", label: "DeepSeek Chat" },
  { id: "ollama:llama3.2:3b", label: "Llama 3.2 3B" },
];
const targets = mentionTargets(models, DEFAULT_PERSONAS);

test("handleFor makes simple @handles", () => {
  assert.equal(handleFor("Claude Opus 5.5"), "claude-opus-5.5");
  assert.equal(handleFor("Devil's advocate"), "devil-s-advocate");
});

test("two AIs, each with its own agent and job", () => {
  const r = parseMentions("@claude @software-engineer write the script @deepseek @researcher find sources", targets);
  assert.deepEqual(r.jobs, [
    { modelId: "sub:claude-code", agentId: "software-engineer", prompt: "write the script" },
    { modelId: "deepseek-chat", agentId: "researcher", prompt: "find sources" },
  ]);
});

test("short prefixes work, and text before the first AI is shared", () => {
  const r = parseMentions("About my GIS project: @deep @research find sources @llama summarize", targets);
  assert.equal(r.jobs[0].modelId, "deepseek-chat");
  assert.equal(r.jobs[0].agentId, "researcher");
  assert.equal(r.jobs[0].prompt, "About my GIS project:\n\nfind sources");
  assert.equal(r.jobs[1].modelId, "ollama:llama3.2:3b");
  assert.equal(r.jobs[1].prompt, "About my GIS project:\n\nsummarize");
});

test("an agent named before its AI still attaches to it", () => {
  const r = parseMentions("@proofreader @claude fix this: teh cat", targets);
  assert.deepEqual(r.jobs, [{ modelId: "sub:claude-code", agentId: "proofreader", prompt: "fix this: teh cat" }]);
});

test("only an agent: the chat's own AI answers with it", () => {
  const r = parseMentions("@summarizer this long text", targets);
  assert.deepEqual(r.jobs, [{ modelId: null, agentId: "summarizer", prompt: "this long text" }]);
});

test("no mentions, emails and unknown names are left alone", () => {
  assert.equal(parseMentions("hello there", targets), null);
  assert.equal(parseMentions("mail bob@claude.com please", targets), null);
  assert.equal(parseMentions("@nobody hi", targets), null);
  assert.equal(findMentions("ask @claude, then", targets).length, 1);
});

test("@ menu: cursor detection and filtering", () => {
  assert.deepEqual(mentionAtCursor("hi @cla"), { query: "cla", start: 3 });
  assert.equal(mentionAtCursor("bob@cla"), null);
  const items = mentionMenu("re", targets);
  assert.ok(items.some((i) => i.kind === "agent" && i.id === "researcher"));
  assert.equal(mentionMenu("", targets).length, 8);
});

test("parseCliLine reads Claude Code, Codex and Gemini output", () => {
  assert.deepEqual(parseCliLine('{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"po"}}}'), { text: "po" });
  assert.deepEqual(parseCliLine('{"type":"result","is_error":true,"result":"Not logged in"}'), { error: "Not logged in" });
  assert.equal(parseCliLine('{"type":"result","result":"pong","usage":{"output_tokens":4}}').resultText, "pong");
  const plan = parseCliLine('{"type":"rate_limit_event","rate_limit_info":{"rateLimitType":"five_hour","unifiedWindows":{"five_hour":{"utilization":0.13,"resetsAt":1}}}}');
  assert.equal(plan.plan.pct, 13);
  assert.deepEqual(parseCliLine('{"type":"item.completed","item":{"type":"agent_message","text":"hi"}}'), { text: "hi" });
  assert.deepEqual(parseCliLine('{"type":"message","role":"assistant","content":"yo"}'), { text: "yo" });
  assert.deepEqual(parseCliLine("plain words"), { text: "plain words\n" });
  assert.deepEqual(parseCliLine('{"type":"assistant","message":{}}'), {}); // full copy of streamed text: ignored
});

test("flatten writes the conversation and agent instructions as one message", () => {
  assert.equal(flatten([{ role: "user", content: "hi" }]), "hi");
  const t = flatten([{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }], "Be brief.");
  assert.ok(t.startsWith("Standing instructions for you:\nBe brief."));
  assert.ok(t.includes("Me: a") && t.includes("You: b") && t.includes("Me: c"));
  assert.ok(looksLikeLogin("Please run /login"));
  assert.ok(!looksLikeLogin("network timeout"));
});

test("subscription models: only when installed AND turned on, never in private mode", () => {
  const on = { subscriptions: { "claude-code": true, codex: true } };
  assert.deepEqual(subscriptionModels(on, ["claude-code"]).map((m) => m.id), ["sub:claude-code"]);
  assert.equal(subscriptionModels({}, ["claude-code"]).length, 0);
  assert.equal(listPickerModels([], { ...on, privateMode: true }, {}, { cliFound: ["claude-code"] }).filter((m) => !m.disabled).length, 0);
  assert.equal(findModel("sub:codex").app, "Codex CLI");
  assert.equal(CLI_MODELS.length, 3);
});

test("subscription answers cost $0 and say 'Your plan', not 'Free'", () => {
  assert.equal(costFor("sub:claude-code", 1000, 1000), 0);
  assert.ok(priceFor("sub:claude-code").subscription);
  const line = formatStats({ ms: 1200, inputTokens: 10, outputTokens: 84, costUsd: 0, subscription: true });
  assert.match(line, /Your plan/);
  assert.doesNotMatch(line, /Free/);
});
