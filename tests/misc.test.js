// Tests for ram.js, disagree.js, errors.js, the model registry, and the Claude error mapping.
import { test } from "node:test";
import assert from "node:assert/strict";
import Anthropic from "@anthropic-ai/sdk";
import { suggestModel } from "../src/lib/ram.js";
import { buildDisagreePrompt, SECTIONS } from "../src/lib/disagree.js";
import { AppError, friendlyError } from "../src/lib/errors.js";
import { listPickerModels, findModel, send } from "../src/lib/providers/index.js";
import { toAppError, loadSdk } from "../src/lib/providers/claude.js";
import { set } from "../src/lib/storage.js";

test("suggestModel picks by rounded RAM", () => {
  assert.equal(suggestModel(4).model, "qwen3:1.7b");
  assert.equal(suggestModel(7.8).model, "qwen3:4b"); // an "8 GB" laptop reports ~7.8
  assert.equal(suggestModel(12).model, "qwen3:4b");
  assert.equal(suggestModel(15.8).model, "qwen3:8b"); // a "16 GB" laptop reports ~15.8
  assert.equal(suggestModel(64).model, "qwen3:8b");
  assert.match(suggestModel(12).reason, /12 GB/);
});

test("suggestModel with unknown RAM picks the small, safe model", () => {
  for (const bad of [null, undefined, 0, -1, Number.NaN]) {
    const s = suggestModel(bad);
    assert.equal(s.model, "qwen3:1.7b");
    assert.match(s.reason, /couldn't check/);
  }
});

test("disagree prompt has the three sections and labeled answers", () => {
  const { system, messages } = buildDisagreePrompt("Is Pluto a planet?", ["Yes.", "No, a dwarf planet."]);
  for (const s of SECTIONS) assert.ok(system.includes(s));
  assert.match(messages[0].content, /### Answer A\nYes\./);
  assert.match(messages[0].content, /### Answer B\nNo, a dwarf planet\./);
  assert.throws(() => buildDisagreePrompt("q", ["only one"]), /2 or 3/);
  assert.throws(() => buildDisagreePrompt("q", ["1", "2", "3", "4"]), /2 or 3/);
});

test("friendlyError: our codes, HTTP statuses, network failures, and unknowns", () => {
  const notRunning = friendlyError(new AppError("OLLAMA_NOT_RUNNING", "", { provider: "ollama" }));
  assert.equal(notRunning.action, "startOllama");
  assert.equal(notRunning.actionLabel, "Start Ollama");

  const noKey = friendlyError(new AppError("NO_KEY", "", { provider: "deepseek" }));
  assert.equal(noKey.message, "DeepSeek needs an API key before it can answer.");
  assert.equal(noKey.action, "openApiKeys");

  assert.equal(friendlyError({ status: 401 }).code, "BAD_KEY");
  assert.equal(friendlyError({ status: 429 }).code, "RATE_LIMIT");
  assert.equal(friendlyError(new TypeError("fetch failed")).code, "OFFLINE");
  assert.equal(friendlyError(new Error("weird")).code, "UNKNOWN");
  assert.equal(friendlyError(undefined).code, "UNKNOWN");
});

test("Claude SDK errors become friendly AppErrors", async () => {
  await loadSdk(); // the SDK is loaded lazily in the app
  const headers = new Headers();
  const auth = toAppError(new Anthropic.AuthenticationError(401, {}, "bad key", headers));
  assert.equal(auth.code, "BAD_KEY");
  assert.equal(auth.message, "That Claude API key didn't work. Check it in Settings > API keys.");
  assert.equal(toAppError(new Anthropic.RateLimitError(429, {}, "slow", headers)).code, "RATE_LIMIT");
  assert.equal(toAppError(new Anthropic.APIConnectionError({ message: "down" })).code, "OFFLINE");
  assert.equal(toAppError(new Anthropic.InternalServerError(529, {}, "overloaded", headers)).code, "SERVICE_DOWN");
});

test("registry: cloud models need a key; private mode hides them", () => {
  const local = [{ name: "qwen3:8b", sizeGb: 5.2 }];
  const ids = (list) => list.map((m) => m.id);
  // The models that can answer: the picker's list without the turned-off ones (as usableModels() in state.js).
  const usable = (...args) => listPickerModels(...args).filter((m) => !m.disabled);

  assert.deepEqual(ids(usable(local, {}, {})), ["ollama:qwen3:8b"]);
  assert.deepEqual(ids(usable(local, {}, { claude: "   " })), ["ollama:qwen3:8b"]); // blank key doesn't count
  assert.deepEqual(ids(usable(local, {}, { claude: "sk-x" })), [
    "ollama:qwen3:8b",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
    "claude-fable-5-2",
  ]);
  assert.deepEqual(ids(usable(local, { privateMode: true }, { claude: "k", deepseek: "k" })), ["ollama:qwen3:8b"]);
  assert.deepEqual(ids(usable([], {}, { deepseek: "k" })), ["deepseek-chat", "deepseek-v4-pro"]);
});

test("findModel knows cloud ids and any ollama: id", () => {
  assert.equal(findModel("claude-opus-5-5").kind, "cloud");
  assert.equal(findModel("ollama:llama3.2:1b").kind, "local");
  assert.equal(findModel("nope"), null);
});

test("send refuses cloud models in private mode and when there's no key", async () => {
  await set("settings", { privateMode: true });
  await assert.rejects(send({ modelId: "claude-opus-5-5", messages: [] }), (e) => e.code === "PRIVATE_MODE");
  await set("settings", {});
  await set("apiKeys", {});
  await assert.rejects(send({ modelId: "deepseek-chat", messages: [] }), (e) => e.code === "NO_KEY");
  await assert.rejects(send({ modelId: "claude-haiku-5-5", messages: [] }), (e) => e.code === "NO_KEY");
  await assert.rejects(send({ modelId: "nope", messages: [] }), (e) => e.code === "UNKNOWN");
});
