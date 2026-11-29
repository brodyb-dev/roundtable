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

test("an UNKNOWN error shown to the person logs the real error text (so it can be traced)", async () => {
  const { shownErrorText } = await import("../src/lib/applog.js");
  const generic = { code: "UNKNOWN", message: "An unexpected error happened." };
  assert.equal(shownErrorText(generic, new TypeError("x is undefined")), "[UNKNOWN] An unexpected error happened. (error: x is undefined)");
  assert.equal(shownErrorText(generic, "plain text thrown"), "[UNKNOWN] An unexpected error happened. (error: plain text thrown)");
  assert.equal(shownErrorText(generic, null), "[UNKNOWN] An unexpected error happened.", "nothing to add");
  // Known codes keep their friendly message only (it already says what happened), plus any cause.
  const known = { code: "OLLAMA_NOT_RUNNING", message: "Ollama isn't running." };
  assert.equal(shownErrorText(known, Object.assign(new Error("Ollama isn't running."), { cause: new Error("connection refused") })), "[OLLAMA_NOT_RUNNING] Ollama isn't running. (cause: connection refused)");
});

test("the harmless ResizeObserver browser message isn't logged as an error", async () => {
  const { isHarmlessNoise } = await import("../src/lib/applog.js");
  assert.equal(isHarmlessNoise("ResizeObserver loop completed with undelivered notifications."), true);
  assert.equal(isHarmlessNoise("ResizeObserver loop limit exceeded"), true);
  assert.equal(isHarmlessNoise("ReferenceError: usageStrip is not defined"), false);
  assert.equal(isHarmlessNoise(undefined), false);
});
