import { test } from "node:test";
import assert from "node:assert/strict";
import { redact, logLine } from "../src/lib/applog.js";

test("the error log never keeps keys or tokens", () => {
  assert.equal(redact("failed with sk-ant-api03-abcdefghijklmnop123"), "failed with [key hidden]");
  assert.match(redact("Authorization: Bearer abcdefghij1234567890"), /Bearer \[hidden\]/);
  assert.match(redact('{"api_key": "AIzaSyD-123456789abcdefg"}'), /\[hidden\]|\[key hidden\]/);
  assert.equal(redact("plain error: model not found"), "plain error: model not found");
});

test("one log line has the time, level and place", () => {
  const line = logLine("error", "ai:test", "Boom\nsecond line", new Date(2026, 10, 28, 8, 15, 2));
  assert.match(line, /^2026-11-28 08:15:02 ERROR ai:test: Boom second line$/);
});
