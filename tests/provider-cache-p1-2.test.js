// Audit 2026-11-30, P1-2 (Builder C): provider reliability, prompt-cache billing, cache-friendly
// prompts, and the MCP fixes. Every test runs offline (a fake fetch stands in for the services).
import { test } from "node:test";
import assert from "node:assert/strict";
import { contextSizeFor, parseNdjsonLine } from "../src/lib/providers/ollama.js";
import { parseSseLine } from "../src/lib/providers/deepseek.js";
import * as openai from "../src/lib/providers/openai.js";
import { withCacheMarks, maxTokensLimitFrom, CACHE_MIN_CHARS } from "../src/lib/providers/claude.js";
import { send } from "../src/lib/providers/index.js";
import { costFor, cacheRates, promptCacheSaving } from "../src/lib/pricing.js";
import { loadUsage, summarize, resetUsage } from "../src/lib/costs.js";
import { looksLegacy, argsSignature, toolsPrompt, replyTo, sseLine } from "../src/lib/mcp/protocol.js";
import { trimForSending, searchChats, splitChatNotes, withQuestionNotes } from "../src/lib/chats.js";
import { pickNotes, systemWithBrain } from "../src/lib/brain/context.js";
import { helperSystem } from "../src/lib/brain/helper.js";
import { maskOldResults, OLD_RESULT_CHARS } from "../src/ui/chatTools.js";
import { attachmentsForStep } from "../src/ui/orchestrationRun.js";
import { set } from "../src/lib/storage.js";

/** Replace fetch for one test. Records each request and answers with `responses` in order. */
function fakeFetch(responses) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (init?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
    calls.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return new Response(next.body, { status: next.status, headers: next.headers ?? {} });
  };
  return { calls, restore: () => (globalThis.fetch = original) };
}

const sse = (...objs) => `${objs.map((o) => `data: ${JSON.stringify(o)}\n\n`).join("")}data: [DONE]\n\n`;

// ---------- Ollama ----------

test("Ollama's context window grows with this PC's memory, with a safe middle size when unknown", () => {
  assert.equal(contextSizeFor(null), 8192);
  assert.equal(contextSizeFor(NaN), 8192);
  assert.equal(contextSizeFor(0), 8192);
  assert.equal(contextSizeFor(4), 4096);
  assert.equal(contextSizeFor(7.8), 4096); // Windows reports 8 GB as about 7.8
  assert.equal(contextSizeFor(8), 4096);
  assert.equal(contextSizeFor(12), 8192);
  assert.equal(contextSizeFor(15.8), 8192);
  assert.equal(contextSizeFor(16), 8192);
  assert.equal(contextSizeFor(24), 16384);
  assert.equal(contextSizeFor(64), 16384);
});

test("send() always tells Ollama the context window (its 2k default cut off long prompts)", async () => {
  await set("settings", {});
  const fake = fakeFetch([{ status: 200, body: '{"message":{"content":"OK."},"done":true}\n' }]);
  try {
    await send({ modelId: "ollama:qwen3:8b", messages: [{ role: "user", content: "hi" }] });
  } finally {
    fake.restore();
  }
  const body = fake.calls[0].body;
  assert.ok([4096, 8192, 16384].includes(body.options?.num_ctx), `num_ctx sent: ${body.options?.num_ctx}`);
});

test("a broken NDJSON or SSE line is skipped, never a crash", () => {
  assert.equal(parseNdjsonLine('{"message":{"content":"Hel'), null);
  assert.equal(parseSseLine("data: {oops"), null);
  assert.equal(parseSseLine('data: {"choices":[{"delta":{"content":"Hi"}}]}').token, "Hi");
});

// ---------- Cached tokens from the services ----------

test("cached prompt tokens are read from DeepSeek and from OpenAI-style usage", () => {
  const ds = parseSseLine('data: {"choices":[],"usage":{"prompt_tokens":1000,"completion_tokens":5,"prompt_cache_hit_tokens":768,"prompt_cache_miss_tokens":232}}');
  assert.equal(ds.cacheReadTokens, 768);
  const oa = parseSseLine('data: {"choices":[],"usage":{"prompt_tokens":2000,"completion_tokens":5,"prompt_tokens_details":{"cached_tokens":1536}}}');
  assert.equal(oa.cacheReadTokens, 1536);
  assert.equal(parseSseLine('data: {"choices":[{"delta":{"content":"x"}}]}').cacheReadTokens, undefined, "no usage, no cache count");
});

test("costFor discounts cache reads (Claude/DeepSeek 0.1x, OpenAI 0.5x), charges Claude cache writes 1.25x, and never discounts unknown services", () => {
  const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);
  // Opus: $4 in / $20 out per million.
  close(costFor("claude-opus-5-5", 1000, 0), 0.004);
  close(costFor("claude-opus-5-5", 1000, 0, {}, { cacheReadTokens: 800 }), ((200 + 80) * 4) / 1e6);
  close(costFor("claude-opus-5-5", 1000, 0, {}, { cacheWriteTokens: 1000 }), (1250 * 4) / 1e6);
  close(costFor("deepseek-chat", 1000, 0, {}, { cacheReadTokens: 1000 }), (100 * 0.3) / 1e6);
  close(costFor("api:openai/gpt-6-luna", 1000, 0, {}, { cacheReadTokens: 1000 }), (500 * 0.1) / 1e6);
  assert.deepEqual(cacheRates("api:groq/llama"), { read: 1, write: 1 });
  // More cached tokens than input tokens (a bad report) can't make the cost negative.
  assert.ok(costFor("claude-opus-5-5", 100, 0, {}, { cacheReadTokens: 5000, cacheWriteTokens: 5000 }) >= 0);
  // Old callers (no cache argument) get the same price as before.
  close(costFor("claude-opus-5-5", 1000, 1000), 0.024);
  close(promptCacheSaving("claude-opus-5-5", 1000, {}, { cacheReadTokens: 1000 }), (900 * 4) / 1e6);
  assert.equal(promptCacheSaving("api:unknown/x", 1000, {}, { cacheReadTokens: 1000 }), 0);
});

test("send(): DeepSeek's cached tokens lower the recorded cost, and Usage shows what the cache saved", async () => {
  await set("settings", {});
  await set("apiKeys", { deepseek: "k" });
  await resetUsage();
  const body = sse({ choices: [{ delta: { content: "OK." } }] }, { choices: [], usage: { prompt_tokens: 10000, completion_tokens: 10, prompt_cache_hit_tokens: 8000 } });
  const fake = fakeFetch([{ status: 200, body }]);
  let answer;
  try {
    answer = await send({ modelId: "deepseek-chat", messages: [{ role: "user", content: "hi" }] });
  } finally {
    fake.restore();
  }
  const full = costFor("deepseek-chat", 10000, 10);
  assert.ok(answer.costUsd < full, "cached tokens are cheaper");
  const t = summarize(await loadUsage());
  assert.equal(t.promptCacheTok, 8000);
  assert.ok(t.promptCacheSavedUsd > 0);
});

test("DeepSeek: a 400 'context_length_exceeded' becomes the plain 'too long' message", async () => {
  await set("settings", {});
  await set("apiKeys", { deepseek: "k" });
  const fake = fakeFetch([{ status: 400, body: '{"error":{"message":"This model\'s maximum context length is 65536 tokens","code":"context_length_exceeded"}}' }]);
  try {
    await assert.rejects(send({ modelId: "deepseek-chat", messages: [{ role: "user", content: "hi" }] }), (err) => err.code === "TOO_LARGE" && /too long for DeepSeek/.test(err.message));
  } finally {
    fake.restore();
  }
});

test("send(): Stop before any words still records the question's estimated cost on a paid model", async () => {
  await set("settings", {});
  await set("apiKeys", { deepseek: "k" });
  await resetUsage();
  const ctrl = new AbortController();
  ctrl.abort();
  const fake = fakeFetch([{ status: 200, body: sse() }]);
  try {
    await assert.rejects(send({ modelId: "deepseek-chat", messages: [{ role: "user", content: "x".repeat(4000) }], signal: ctrl.signal }), (err) => err.code === "ABORTED" && err.estimatedCostUsd > 0);
  } finally {
    fake.restore();
  }
  const events = await loadUsage();
  assert.equal(events.length, 1);
  assert.equal(events[0].estimated, true);
  assert.ok(events[0].inTok >= 1000);
});

test("send(): a failure that isn't Stop, before any words, records nothing (nothing was billed)", async () => {
  await set("settings", {});
  await set("apiKeys", { deepseek: "k" });
  await resetUsage();
  const fake = fakeFetch([{ status: 401, body: "bad key" }]);
  try {
    await assert.rejects(send({ modelId: "deepseek-chat", messages: [{ role: "user", content: "hi" }] }), (err) => err.code === "BAD_KEY");
  } finally {
    fake.restore();
  }
  assert.equal((await loadUsage()).length, 0);
});

test("the answer cache keeps the AI's thinking too", async () => {
  await set("settings", {});
  await set("apiKeys", { deepseek: "k" });
  const body = sse({ choices: [{ delta: { reasoning_content: "Let me think." } }] }, { choices: [{ delta: { content: "42" } }] }, { choices: [], usage: { prompt_tokens: 5, completion_tokens: 5 } });
  const fake = fakeFetch([{ status: 200, body }]);
  const messages = [{ role: "user", content: `cache-thinking-${Date.now()}` }];
  try {
    await send({ modelId: "deepseek-chat", messages, cacheMode: "refresh" });
    const again = await send({ modelId: "deepseek-chat", messages, cacheMode: "on" });
    assert.equal(again.cached, true);
    assert.equal(again.thinking, "Let me think.");
    assert.equal(fake.calls.length, 1, "the second answer came from the cache");
  } finally {
    fake.restore();
  }
});

// ---------- Claude ----------

test("Claude: long system prompts and conversations get cache marks; short one-off prompts don't", () => {
  const short = withCacheMarks("Be brief.", [{ role: "user", content: "hi" }]);
  assert.equal(short.system, "Be brief.");
  assert.equal(short.messages[0].content, "hi");

  const long = "x".repeat(CACHE_MIN_CHARS);
  const chat = [
    { role: "user", content: "a" },
    { role: "assistant", content: "b" },
    { role: "user", content: [{ type: "image", source: {} }, { type: "text", text: "c" }] },
  ];
  const marked = withCacheMarks(long, chat);
  assert.deepEqual(marked.system, [{ type: "text", text: long, cache_control: { type: "ephemeral" } }]);
  assert.deepEqual(marked.messages.at(-1).content.at(-1), { type: "text", text: "c", cache_control: { type: "ephemeral" } });
  assert.equal(marked.messages[0].content, "a", "earlier messages are unchanged");
  assert.equal(chat[2].content[1].cache_control, undefined, "the input isn't changed");
});

test("Claude: a model's own max_tokens limit is read from its refusal", () => {
  assert.equal(maxTokensLimitFrom("max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for claude-x"), 32000);
  assert.equal(maxTokensLimitFrom("prompt is too long"), null);
});

// ---------- OpenAI-compatible services ----------

test("OpenRouter's '-1' or unreadable prices count as unknown, never as a negative price", async () => {
  assert.equal(openai.perMillion("-1"), null);
  assert.equal(openai.perMillion("abc"), null);
  assert.equal(openai.perMillion("0.000002"), 2);
  const p = { id: "openrouter", name: "OpenRouter", baseUrl: "https://example.test/v1", needsKey: true };
  const fake = fakeFetch([{ status: 200, body: JSON.stringify({ data: [{ id: "a/chat-model", pricing: { prompt: "-1", completion: "-1" } }, { id: "b/chat-model", pricing: { prompt: "0.000001", completion: "0.000002" } }] }) }]);
  try {
    const list = await openai.listModels(p, "k");
    assert.equal(list.find((m) => m.id === "a/chat-model")?.price, undefined);
    assert.deepEqual(list.find((m) => m.id === "b/chat-model")?.price, { input: 1, output: 2 });
  } finally {
    fake.restore();
  }
});

test("a service that refuses stream_options is asked again without it", async () => {
  const p = { id: "oldcompat", name: "Old Compat", baseUrl: "https://example.test/v1", needsKey: false };
  const fake = fakeFetch([{ status: 400, body: '{"error":"Unrecognized request argument supplied: stream_options"}' }, { status: 200, body: sse({ choices: [{ delta: { content: "OK." } }] }) }]);
  try {
    const r = await openai.chatStream({ p, model: "m", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r.text, "OK.");
    assert.equal(fake.calls.length, 2);
    assert.ok(fake.calls[0].body.stream_options);
    assert.equal(fake.calls[1].body.stream_options, undefined);
  } finally {
    fake.restore();
  }
});

test("an unrelated 400 doesn't switch pictures off for the rest of the session", async () => {
  const p = { id: "flaky", name: "Flaky", baseUrl: "https://example.test/v1", needsKey: false };
  const pic = { name: "a.png", mediaType: "image/png", data: "AAAA" };
  const messages = [{ role: "user", content: "what is this?", images: [pic] }];
  // 1st try (with picture) 400, text-only retry also 400: not the picture's fault.
  let fake = fakeFetch([{ status: 400, body: '{"error":"temperature must be <= 2"}' }]);
  try {
    await assert.rejects(openai.chatStream({ p, model: "m", messages }));
  } finally {
    fake.restore();
  }
  fake = fakeFetch([{ status: 200, body: sse({ choices: [{ delta: { content: "A cat." } }] }) }]);
  try {
    const r = await openai.chatStream({ p, model: "m", messages });
    assert.equal(r.imagesDropped, false);
    assert.ok(JSON.stringify(fake.calls[0].body).includes("data:image/png;base64,AAAA"), "the picture was sent again");
  } finally {
    fake.restore();
  }
});

test("when a service reports no tokens, the estimate counts its thinking as output too", async () => {
  const p = { id: "nousage", name: "No Usage", baseUrl: "https://example.test/v1", needsKey: false };
  const fake = fakeFetch([{ status: 200, body: sse({ choices: [{ delta: { reasoning: "t".repeat(400) } }] }, { choices: [{ delta: { content: "ok" } }] }) }]);
  try {
    const r = await openai.chatStream({ p, model: "m", messages: [{ role: "user", content: "hi" }] });
    assert.equal(r.tokensEstimated, true);
    assert.ok(r.outputTokens >= 100);
  } finally {
    fake.restore();
  }
});

// ---------- MCP ----------

test("MCP: only protocol and version refusals mean an older server; key, network and server errors don't", () => {
  assert.equal(looksLegacy({ code: -32601 }), true); // method not found
  assert.equal(looksLegacy({ code: 400 }), true);
  assert.equal(looksLegacy({ code: 404 }), true);
  assert.equal(looksLegacy({ code: -32022 }), false);
  assert.equal(looksLegacy({ code: 401 }), false);
  assert.equal(looksLegacy({ code: 403 }), false);
  assert.equal(looksLegacy({ code: 500 }), false);
  assert.equal(looksLegacy({ code: undefined }), false); // no connection / no answer in time
  assert.equal(looksLegacy({ code: -32603, message: "Server not initialized" }), true);
  assert.equal(looksLegacy(null), false);
});

test("MCP: tool arguments are a short signature, never a JSON schema cut off mid-way", () => {
  const schema = { type: "object", properties: { path: { type: "string", description: "x".repeat(900) }, format: { enum: ["stl", "png"] }, n: { type: ["integer", "null"] }, tags: { type: "array", items: { type: "string" } } }, required: ["path"] };
  assert.equal(argsSignature(schema), '{path: string, format?: "stl"|"png", n?: number, tags?: string[]}');
  assert.equal(argsSignature({}), "{}");
  const prompt = toolsPrompt([{ server: "cad", name: "export", description: "Export a model", inputSchema: schema }]);
  assert.match(prompt, /cad\.export: Export a model/);
  assert.match(prompt, /arguments: \{path: string/);
  assert.ok(!prompt.includes('"properties"'), "no raw schema");
  // The same 12 tools take far fewer letters than the old 500-letter schema dumps.
  const tools = Array.from({ length: 12 }, (_, i) => ({ server: "s", name: `t${i}`, description: "Does a thing.", inputSchema: schema }));
  assert.ok(toolsPrompt(tools).length < 12 * 250);
});

test("MCP: a server's ping is answered, other server requests get 'not supported', answers and notifications get nothing", () => {
  assert.deepEqual(replyTo({ jsonrpc: "2.0", id: 9, method: "ping" }), { jsonrpc: "2.0", id: 9, result: {} });
  assert.equal(replyTo({ jsonrpc: "2.0", id: 3, method: "roots/list" }).error.code, -32601);
  assert.equal(replyTo({ jsonrpc: "2.0", method: "notifications/progress" }), null);
  assert.equal(replyTo({ jsonrpc: "2.0", id: 4, result: {} }), null);
});

test("MCP: event-stream lines are gathered into whole events", () => {
  const buf = { data: [] };
  assert.equal(sseLine(buf, "event: message"), null);
  assert.equal(sseLine(buf, 'data: {"a":'), null);
  assert.equal(sseLine(buf, "data: 1}"), null);
  assert.equal(sseLine(buf, ""), '{"a":\n1}');
  assert.equal(sseLine(buf, ""), null, "an empty event gives nothing");
});

test("MCP: older tool results are shortened; the newest stays whole", () => {
  const big = (n) => `Result of s.t:\n${String(n).repeat(5000)}`;
  const convo = [{ role: "user", content: "q" }, { role: "assistant", content: "<rt-tool>" }, { role: "user", content: big(1) }, { role: "assistant", content: "<rt-tool>" }, { role: "user", content: big(2) }];
  const out = maskOldResults(convo, new Set([2, 4]));
  assert.ok(out[2].content.length < OLD_RESULT_CHARS + 200);
  assert.match(out[2].content, /^Result of s\.t:\n1+/);
  assert.match(out[2].content, /older result shortened/);
  assert.equal(out[4].content, big(2));
  assert.equal(out[0], convo[0]);
  // Masking again gives exactly the same text (so the shortened part stays cacheable).
  assert.deepEqual(maskOldResults(out, new Set([2, 4])), out);
});

// ---------- Chat history ----------

test("long chats drop old messages in chunks, so the start stays the same for several questions", () => {
  const msgs = [];
  const drops = [];
  const firsts = [];
  for (let turn = 0; turn < 30; turn++) {
    msgs.push({ role: "user", content: `q${turn} ${"y".repeat(1500)}` });
    const r = trimForSending(msgs);
    drops.push(r.dropped);
    firsts.push(r.messages[0].content);
    assert.equal(r.messages[0].role, "user");
    assert.ok(r.messages.reduce((n, m) => n + m.content.length, 0) <= 24000);
    msgs.push({ role: "assistant", content: `a${turn} ${"z".repeat(1500)}` });
  }
  const changes = drops.filter((d, i) => i > 0 && d !== drops[i - 1]).length;
  assert.ok(changes > 0, "it did drop messages");
  assert.ok(changes <= 8, `the start moved ${changes} times in 30 questions (one at a time would be about 22)`);
  // Never goes backwards.
  for (let i = 1; i < drops.length; i++) assert.ok(drops[i] >= drops[i - 1]);
});

test("attached text files are re-sent with the last 2 questions only; older ones become a note", () => {
  const msgs = [
    { role: "user", content: "Look at this", files: [{ name: "data.csv", text: "a,b\n1,2" }] },
    { role: "assistant", content: "Seen." },
    { role: "user", content: "And?" },
    { role: "assistant", content: "Fine." },
    { role: "user", content: "More?", files: [{ name: "b.txt", text: "hello" }] },
  ];
  const { messages } = trimForSending(msgs);
  assert.equal(messages[0].files, undefined);
  assert.match(messages[0].content, /^Look at this\n\(attached data\.csv already discussed earlier, not sent again/);
  assert.deepEqual(messages[4].files, [{ name: "b.txt", text: "hello" }]);
  // Two questions back still has its file.
  const two = trimForSending(msgs.slice(0, 3)).messages;
  assert.deepEqual(two[0].files, [{ name: "data.csv", text: "a,b\n1,2" }]);
});

test("searchChats doesn't crash on messages without text or chats without a title", () => {
  const chats = [{ title: "Maps", messages: [{ role: "user", images: [{ name: "a.png" }] }, { role: "user", content: "EPSG codes" }] }, { messages: [{ role: "user" }] }];
  assert.equal(searchChats(chats, "epsg").length, 1);
  assert.equal(searchChats(chats, "zzz").length, 0);
});

test("chat: the system prompt is the same for every question; matched notes go with the newest question", () => {
  const files = [
    { path: "map.md", text: "# Map\nSam makes GIS maps." },
    { path: "corrections.md", text: "# Corrections\n- never use EPSG:3857 for area" },
    { path: "me/style.md", text: "# Style\nShort answers." },
    { path: "garden.md", text: "# Garden\nTomatoes need sun." },
    { path: "cars.md", text: "# Cars\nOil every 5000 miles." },
  ];
  const systemFor = (question) => {
    const { steady, forQuestion } = splitChatNotes(pickNotes(question, files));
    return { system: systemWithBrain("Be kind.", steady), forQuestion };
  };
  const a = systemFor("How do I grow garden tomatoes?");
  const b = systemFor("When should I change my cars oil?");
  assert.equal(a.system, b.system, "token 0 never changes between questions");
  assert.match(a.system, /### map\.md/);
  assert.match(a.system, /### corrections\.md/);
  assert.match(a.system, /### me\/style\.md/);
  assert.ok(!a.system.includes("Tomatoes"), "matched notes are not in the system prompt");
  assert.deepEqual(a.forQuestion.map((n) => n.path), ["garden.md"]);
  const history = [{ role: "user", content: "earlier" }, { role: "assistant", content: "ok" }, { role: "user", content: "How do I grow garden tomatoes?" }];
  const sent = withQuestionNotes(history, a.forQuestion);
  assert.equal(sent[0], history[0], "earlier messages are untouched");
  assert.match(sent[2].content, /### garden\.md\n# Garden\nTomatoes need sun\./);
  assert.ok(sent[2].content.endsWith("How do I grow garden tomatoes?"), "the question comes last");
  assert.equal(history[2].content, "How do I grow garden tomatoes?", "the saved chat isn't changed");
  assert.equal(withQuestionNotes(history, []), history);
});

test("Brain helper: the system prompt doesn't change with the question, and the selected note comes last", () => {
  const files = [
    { path: "projects/trip/README.md", text: "# Trip\nBudget $500." },
    { path: "map.md", text: "# Map" },
    { path: "learnings.md", text: "# Learnings\n- halos help" },
    { path: "me/README.md", text: "# Me" },
  ];
  const a = helperSystem({ files, question: "How much is my trip budget?" }).system;
  const b = helperSystem({ files, question: "What did I learn about halos?" }).system;
  assert.equal(a, b);
  assert.ok(a.indexOf("### map.md") < a.indexOf("### learnings.md"));
  assert.ok(a.indexOf("### learnings.md") < a.indexOf("### me/README.md"), "A to Z after map.md");
  const sel = helperSystem({ files, question: "x", selected: "learnings.md" }).system;
  assert.ok(sel.startsWith(a), "selecting a note only adds to the end");
  assert.match(sel, /learnings\.md selected on the Brain page\.$/);
});

// ---------- Team runs ----------

test("Team: the first step gets the attachments; later steps only when their task asks for them", () => {
  const att = { files: [{ name: "Data.csv", text: "a,b" }], images: [{ name: "map.png" }] };
  assert.equal(attachmentsForStep(att, { task: "Anything" }, 0), att);
  assert.deepEqual(attachmentsForStep(att, { task: "Check the wording of the summary" }, 2), {});
  assert.equal(attachmentsForStep(att, { task: "Check the totals against data.csv" }, 2), att);
  assert.equal(attachmentsForStep(att, { task: "Compare with the attached picture" }, 1), att);
  assert.equal(attachmentsForStep(att, { task: "Describe MAP.PNG" }, 1), att);
  assert.deepEqual(attachmentsForStep({}, { task: "x" }, 1), {});
});
