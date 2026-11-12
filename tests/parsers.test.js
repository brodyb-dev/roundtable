// Tests for the streaming parsers, using made-up responses (no network needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { splitLines, readLines } from "../src/lib/stream.js";
import { parseNdjsonLine } from "../src/lib/providers/ollama.js";
import { parseSseLine } from "../src/lib/providers/deepseek.js";

test("splitLines keeps the unfinished last line", () => {
  assert.deepEqual(splitLines("a\nb\nc"), { lines: ["a", "b"], rest: "c" });
  assert.deepEqual(splitLines("a\r\nb\n"), { lines: ["a", "b"], rest: "" });
  assert.deepEqual(splitLines("no newline"), { lines: [], rest: "no newline" });
});

test("readLines handles lines and multi-byte letters split across chunks", async () => {
  const bytes = new TextEncoder().encode('{"x":"café"}\n{"x":"2"}');
  // Split in the middle of "é" (2 bytes) to prove the decoder copes.
  const cut = bytes.indexOf(0xc3) + 1;
  const body = new ReadableStream({
    start(c) {
      c.enqueue(bytes.slice(0, cut));
      c.enqueue(bytes.slice(cut));
      c.close();
    },
  });
  const lines = [];
  await readLines(new Response(body), (l) => lines.push(l));
  assert.deepEqual(lines, ['{"x":"café"}', '{"x":"2"}']);
});

test("Ollama NDJSON: tokens, final counts, blank lines, errors", () => {
  assert.deepEqual(parseNdjsonLine('{"message":{"role":"assistant","content":"Hel"},"done":false}'), {
    token: "Hel",
    thinking: "",
    done: false,
    inputTokens: undefined,
    outputTokens: undefined,
  });
  const last = parseNdjsonLine('{"message":{"content":""},"done":true,"prompt_eval_count":12,"eval_count":40}');
  assert.equal(last.done, true);
  assert.equal(last.inputTokens, 12);
  assert.equal(last.outputTokens, 40);
  assert.equal(parseNdjsonLine("   "), null);
  assert.equal(parseNdjsonLine('{"error":"model not found"}').error, "model not found");
  // Thinking text is not shown as answer text.
  assert.equal(parseNdjsonLine('{"message":{"content":"","thinking":"hmm"},"done":false}').token, "");
});

test("DeepSeek SSE: tokens, usage chunk, [DONE], and non-data lines", () => {
  assert.equal(parseSseLine('data: {"choices":[{"delta":{"content":"Hi"}}]}').token, "Hi");
  const usage = parseSseLine('data: {"choices":[],"usage":{"prompt_tokens":9,"completion_tokens":3}}');
  assert.equal(usage.token, "");
  assert.equal(usage.inputTokens, 9);
  assert.equal(usage.outputTokens, 3);
  assert.deepEqual(parseSseLine("data: [DONE]"), { done: true });
  assert.equal(parseSseLine(""), null);
  assert.equal(parseSseLine(": keep-alive"), null);
  assert.equal(parseSseLine("data:"), null);
});
