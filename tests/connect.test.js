// Tests for Connect helpers, link safety, backup-model naming, cache key and history rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPastedKey, checkKeyShape, connectionStatus } from "../src/lib/keys.js";
import { isSafeExternalUrl } from "../src/lib/urls.js";
import { resolveServedBy } from "../src/lib/providers/index.js";
import { cacheKey } from "../src/lib/cache.js";
import { toApiMessages } from "../src/lib/chats.js";

test("cleanPastedKey removes spaces, line breaks and quotes", () => {
  assert.equal(cleanPastedKey('  "sk-ant-abc\n123"  '), "sk-ant-abc123");
  assert.equal(cleanPastedKey(undefined), "");
});

test("checkKeyShape catches obvious mistakes before going online", () => {
  assert.equal(checkKeyShape("claude", "").ok, false);
  assert.match(checkKeyShape("claude", "sk-ant-short").message, /too short/);
  assert.match(checkKeyShape("claude", "sk-proj-aaaaaaaaaaaaaaaaaaaaaaaa").message, /start with "sk-ant-"/);
  assert.equal(checkKeyShape("claude", "sk-ant-api03-aaaaaaaaaaaaaaaaaaaa").ok, true);
  assert.equal(checkKeyShape("deepseek", "sk-aaaaaaaaaaaaaaaaaaaaaaaa").ok, true);
});

test("connectionStatus shows only the last 4 characters", () => {
  assert.equal(connectionStatus("sk-ant-abcdefgh9f2a"), "Connected: key ending 9f2a");
  assert.equal(connectionStatus(""), "Not connected");
  assert.equal(connectionStatus(undefined), "Not connected");
});

test("isSafeExternalUrl: plain http(s) links only (same rules as the Rust check)", () => {
  for (const ok of ["https://ollama.com/download", "HTTPS://platform.claude.com/settings/keys", "http://example.com/a?b=1#c"]) {
    assert.equal(isSafeExternalUrl(ok), true, ok);
  }
  for (const bad of [
    "javascript:alert(1)",
    "file:///C:/Windows",
    "https://",
    "https://.evil",
    "https://user@evil.com",
    "https://a.com/x y",
    'https://a.com/"x',
    "https://a.com/a,b",
    "https://a.com/a&b", // "&" only after the "?" (see tests/rust-mirrors.test.js)
    "https://a.com/|calc",
    "https://a.com/^x",
    "https://a.com/\u0007",
    "https://a.com/<x>",
    null,
  ]) {
    assert.equal(isSafeExternalUrl(bad), false, String(bad));
  }
});

test("resolveServedBy maps what the API reports to our model ids", () => {
  assert.equal(resolveServedBy("claude-opus-5-5", undefined), "claude-opus-5-5");
  assert.equal(resolveServedBy("claude-opus-5-5", "claude-opus-5-5"), "claude-opus-5-5");
  assert.equal(resolveServedBy("claude-opus-5-5", "claude-opus-5-5-20261001"), "claude-opus-5-5");
  assert.equal(resolveServedBy("claude-opus-5-5", "claude-sonnet-5-5"), "claude-sonnet-5-5");
  assert.equal(resolveServedBy("claude-opus-5-5", "some-new-model"), "some-new-model");
});

test("cache key changes when 'think first' changes", async () => {
  const msgs = [{ role: "user", content: "hi" }];
  assert.notEqual(await cacheKey("ollama:qwen3:8b", "", msgs, { think: true }), await cacheKey("ollama:qwen3:8b", "", msgs, { think: false }));
  assert.equal(await cacheKey("m", "", msgs), await cacheKey("m", "", msgs, { think: false }));
});

test("refusal notes are never sent back to the model", () => {
  const msgs = [
    { role: "user", content: "q" },
    { role: "assistant", content: "Claude chose not to answer this one.", refused: true },
    { role: "user", content: "q2" },
  ];
  assert.deepEqual(toApiMessages(msgs), [
    { role: "user", content: "q" },
    { role: "user", content: "q2" },
  ]);
});
