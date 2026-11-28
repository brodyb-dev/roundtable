// Tests for the short model lists and the "Which way should I connect?" data (src/lib/recommended.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { RECOMMENDED, TAGS, BIG_SERVICES, WAYS, isChatModel, recommendedFor, typicalAnswerCost } from "../src/lib/recommended.js";
import { CLI_MODELS } from "../src/lib/providers/cli.js";
import { providerById } from "../src/lib/providers/catalog.js";
import { apiModelName, DEEPSEEK_MODELS } from "../src/lib/providers/deepseek.js";
import { priceFor } from "../src/lib/pricing.js";

test("only models the service really lists are recommended", () => {
  const got = recommendedFor("openai", ["gpt-6-luna", "text-embedding-3-small", "gpt-6.2-astra"]);
  assert.deepEqual(got.map((r) => r.model), ["gpt-6.2-astra", "gpt-6-luna"]); // in Smartest -> Small order
  assert.deepEqual(recommendedFor("openai", []), []);
  assert.deepEqual(recommendedFor("groq", ["llama-3.1-8b-instant"]), []); // no list for this service
});

test("each recommended list uses the known tags, at most 4 models", () => {
  for (const [id, list] of Object.entries(RECOMMENDED)) {
    assert.ok(list.length <= 4, id);
    for (const r of list) assert.ok(TAGS.includes(r.tag), `${id}: ${r.tag}`);
  }
});

test("models that aren't for chatting are hidden by default", () => {
  for (const id of ["text-embedding-3-large", "tts-1", "whisper-1", "dall-e-3", "omni-moderation-latest", "gpt-image-1", "gpt-4o-realtime-preview", "imagen-3"]) {
    assert.equal(isChatModel(id), false, id);
  }
  for (const id of ["gpt-6-luna", "gemini-3.6-flash", "llama-3.1-8b-instant"]) assert.equal(isChatModel(id), true, id);
});

test("typical answer cost in plain words", () => {
  assert.equal(typicalAnswerCost(null), null);
  assert.equal(typicalAnswerCost({ input: 0.1, output: 0.5 }), "well under a cent per typical answer");
  assert.equal(typicalAnswerCost({ input: 2, output: 10 }), "about 0.6¢ per typical answer");
  assert.equal(typicalAnswerCost({ input: 10, output: 50 }), "about 3¢ per typical answer");
});

test("every big-service way points at something that exists", () => {
  for (const s of BIG_SERVICES) {
    for (const w of s.ways) {
      assert.ok(WAYS[w.way], w.way);
      if (w.tool) assert.ok(CLI_MODELS.some((m) => m.tool === w.tool), w.tool);
      if (w.keyProvider && !["claude", "deepseek"].includes(w.keyProvider)) assert.ok(providerById(w.keyProvider), w.keyProvider);
    }
  }
  assert.deepEqual(BIG_SERVICES.map((s) => s.name), ["Claude", "ChatGPT", "Gemini", "Grok", "DeepSeek"]);
});

test("DeepSeek: the retired name isn't sent any more, and both models have prices", () => {
  assert.equal(apiModelName("deepseek-chat"), "deepseek-flash");
  assert.equal(apiModelName("deepseek-v4-pro"), "deepseek-v4-pro");
  for (const m of DEEPSEEK_MODELS) assert.ok(priceFor(m.id), m.id);
  assert.equal(priceFor("api:openai/gpt-6-luna").input, 0.1);
});
