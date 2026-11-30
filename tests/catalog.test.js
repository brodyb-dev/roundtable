// Tests for the long list of services (catalog) and model weight classes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PROVIDERS, apiModelId, parseApiModelId, chatModelsOnly, sizeClass } from "../src/lib/providers/catalog.js";
import { addedModels, findModel, listPickerModels } from "../src/lib/providers/index.js";
import { priceFor } from "../src/lib/pricing.js";

test("the catalog has the AI Hub services", () => {
  const ids = PROVIDERS.map((p) => p.id);
  for (const id of ["openai", "gemini", "grok", "perplexity", "groq", "openrouter", "mistral", "lmstudio"]) assert.ok(ids.includes(id), id);
  for (const p of PROVIDERS) assert.match(p.baseUrl, /^https?:\/\//);
});

test("model ids round-trip, including slashes and colons in the model name", () => {
  const id = apiModelId("openrouter", "meta-llama/llama-3.2-3b-instruct:free");
  assert.equal(id, "api:openrouter/meta-llama/llama-3.2-3b-instruct:free");
  assert.deepEqual(parseApiModelId(id), { provider: "openrouter", model: "meta-llama/llama-3.2-3b-instruct:free" });
  assert.equal(parseApiModelId("ollama:qwen3:8b"), null);
});

test("chatModelsOnly drops image, voice and embedding models", () => {
  assert.deepEqual(chatModelsOnly(["models/gemini-2.5-flash", "text-embedding-3-small", "whisper-1", "gpt-4o-mini-tts", "llama-3.1-8b-instant"]), [
    "gemini-2.5-flash",
    "llama-3.1-8b-instant",
  ]);
});

test("sizeClass groups models into weight classes", () => {
  assert.equal(sizeClass("llama-3.1-8b-instant"), "small");
  assert.equal(sizeClass("meta-llama/llama-3.2-3b-instruct:free"), "small");
  assert.equal(sizeClass("qwen3-32b"), "medium");
  assert.equal(sizeClass("llama-3.3-70b-versatile"), "large");
  assert.equal(sizeClass("mixtral-8x7b"), "large");
  assert.equal(sizeClass("gemini-2.5-flash-lite"), "small");
  assert.equal(sizeClass("gpt-5-mini"), "small");
  assert.equal(sizeClass("sonar-pro"), null);
});

test("added models show only when the service is connected; LM Studio needs no key", () => {
  const settings = { addedModels: [{ provider: "groq", model: "llama-3.1-8b-instant" }, { provider: "lmstudio", model: "qwen3-4b" }] };
  assert.deepEqual(addedModels(settings, {}).map((m) => m.id), ["api:lmstudio/qwen3-4b"]);
  assert.equal(addedModels(settings, { groq: "gsk_x" }).length, 2);
  const lm = findModel("api:lmstudio/qwen3-4b");
  assert.equal(lm.kind, "local");
  assert.equal(findModel("api:groq/llama-3.1-8b-instant").label, "Groq llama-3.1-8b-instant");
  // Private mode keeps local ones (LM Studio) and turns cloud ones off.
  assert.deepEqual(listPickerModels([], { ...settings, privateMode: true }, { groq: "gsk_x" }).filter((m) => !m.disabled).map((m) => m.id), ["api:lmstudio/qwen3-4b"]);
  const picker = listPickerModels([], { ...settings, privateMode: true }, { groq: "gsk_x" });
  assert.ok(picker.find((m) => m.id === "api:groq/llama-3.1-8b-instant").disabled);
  assert.equal(priceFor("api:lmstudio/qwen3-4b").input, 0);
});
