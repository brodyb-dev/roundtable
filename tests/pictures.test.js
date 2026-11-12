// Tests for attaching pictures: the file rules (files.js), the per-service
// message shapes (providers/vision.js), and the places that read messages as text.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fileKind,
  checkDroppedFile,
  sortFiles,
  fitWithin,
  hasTransparency,
  outputMediaType,
  parseDataUrl,
  pictureSrc,
  pictureNote,
  messageText,
  MAX_IMAGES,
  MAX_IMAGE_BYTES,
} from "../src/lib/files.js";
import {
  hasImages,
  imageSupport,
  stripImages,
  toClaudeMessages,
  toOpenAiMessages,
  toOllamaMessages,
  contentText,
  ollamaCanSee,
} from "../src/lib/providers/vision.js";
import { estimateTokens, estimateStoppedCost } from "../src/lib/pricing.js";
import { toApiMessages, chatToMarkdown, chatToText, compareToMarkdown } from "../src/lib/chats.js";
import { discussionMarkdown, threadText, currentThread } from "../src/lib/discussion.js";
import { questionRows } from "../src/lib/questions.js";
import { cacheKey } from "../src/lib/cache.js";
import { findModel, send, CLOUD_MODELS } from "../src/lib/providers/index.js";
import * as openai from "../src/lib/providers/openai.js";
import * as deepseek from "../src/lib/providers/deepseek.js";
import { set } from "../src/lib/storage.js";

// A tiny fake picture. Real ones are much longer, which is why base64 must never count as words.
const BIG_BASE64 = "A".repeat(40000);
const cat = { name: "cat.jpg", mediaType: "image/jpeg", data: BIG_BASE64 };
const dog = { name: "dog.png", mediaType: "image/png", data: "iVBORw0KGgo=" };

// ---------- files.js: which files are allowed ----------

test("fileKind: text, pictures, and refused types", () => {
  assert.equal(fileKind({ name: "notes.md" }), "text");
  assert.equal(fileKind({ name: "Photo.JPG" }), "image");
  assert.equal(fileKind({ name: "a.jpeg" }), "image");
  assert.equal(fileKind({ name: "anim.gif" }), "image");
  assert.equal(fileKind({ name: "x.webp" }), "image");
  assert.equal(fileKind({ name: "", type: "image/png" }), "image"); // pasted screenshot with no name
  assert.equal(fileKind({ name: "report.pdf" }), "document");
  assert.equal(fileKind(undefined), "unsupported");
});

test("SVG is never accepted, by name or by type", () => {
  assert.equal(fileKind({ name: "logo.svg" }), "unsupported");
  assert.equal(fileKind({ name: "logo.SVG", type: "image/svg+xml" }), "unsupported");
  assert.equal(fileKind({ name: "", type: "image/svg+xml" }), "unsupported");
  assert.equal(fileKind({ name: "trick.png", type: "image/svg+xml" }), "unsupported");
  const check = checkDroppedFile({ name: "logo.svg", size: 10 });
  assert.equal(check.ok, false);
  assert.match(check.message, /SVG pictures can't be added.*PNG or JPG/);
});

test("checkDroppedFile: picture size limit with a friendly message", () => {
  assert.deepEqual(checkDroppedFile({ name: "big.png", size: MAX_IMAGE_BYTES }), { ok: true, kind: "image" });
  const tooBig = checkDroppedFile({ name: "huge.jpg", size: 12.5 * 1024 * 1024 });
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.message, /^huge\.jpg is too big \(12\.5 MB\)\. Pictures up to 10 MB work/);
  assert.match(checkDroppedFile({ name: "movie.mp4", size: 10 }).message, /Text files \(\.txt, \.md, \.csv\), PDF and Word \(\.docx\) files, and pictures/);
});

test("sortFiles: splits text and pictures and keeps to 4 pictures per message", () => {
  const files = [
    { name: "a.png", size: 1 },
    { name: "notes.txt", size: 1 },
    { name: "b.jpg", size: 1 },
    { name: "c.gif", size: 1 },
    { name: "bad.exe", size: 1 },
  ];
  const sorted = sortFiles(files, 2); // 2 pictures already waiting
  assert.deepEqual(sorted.texts.map((f) => f.name), ["notes.txt"]);
  assert.deepEqual(sorted.images.map((f) => f.name), ["a.png", "b.jpg"]);
  assert.equal(sorted.messages.length, 2);
  assert.match(sorted.messages[0], /bad\.exe can't be added/);
  assert.equal(sorted.messages[1], `You can add up to ${MAX_IMAGES} pictures per message, so c.gif wasn't added.`);
  assert.match(sortFiles([{ name: "x.png", size: 1 }, { name: "y.png", size: 1 }], 4).messages[0], /x\.png, y\.png weren't added/);
});

test("sortFiles: nothing in, nothing out", () => {
  assert.deepEqual(sortFiles([]), { texts: [], images: [], messages: [] });
  assert.deepEqual(sortFiles(undefined), { texts: [], images: [], messages: [] });
});

// ---------- files.js: shrinking and saving ----------

test("fitWithin keeps the shape, caps the longest side, never enlarges", () => {
  assert.deepEqual(fitWithin(4000, 3000, 1568), { width: 1568, height: 1176 });
  assert.deepEqual(fitWithin(1000, 5000, 1568), { width: 314, height: 1568 });
  assert.deepEqual(fitWithin(800, 600, 1568), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(1568, 10, 1568), { width: 1568, height: 10 });
  assert.deepEqual(fitWithin(100000, 1, 1568), { width: 1568, height: 1 }); // never 0 px tall
});

test("hasTransparency reads every 4th number (alpha); PNG only when see-through", () => {
  assert.equal(hasTransparency(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255])), false);
  assert.equal(hasTransparency(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 0])), true);
  assert.equal(hasTransparency(new Uint8ClampedArray([])), false);
  assert.equal(outputMediaType(true), "image/png");
  assert.equal(outputMediaType(false), "image/jpeg");
});

test("parseDataUrl and pictureSrc only allow safe picture types", () => {
  assert.deepEqual(parseDataUrl("data:image/png;base64,iVBOR="), { mediaType: "image/png", data: "iVBOR=" });
  assert.equal(parseDataUrl("data:image/svg+xml;base64,PHN2Zz4="), null);
  assert.equal(parseDataUrl("data:,"), null); // what a broken canvas returns
  assert.equal(parseDataUrl(undefined), null);
  assert.equal(pictureSrc(dog), "data:image/png;base64,iVBORw0KGgo=");
  assert.equal(pictureSrc({ name: "x", mediaType: "image/svg+xml", data: "PHN2Zz4=" }), null);
  assert.equal(pictureSrc({ name: "x", mediaType: "image/png", data: 'abc" onerror="alert(1)' }), null);
  assert.equal(pictureSrc(null), null);
});

test("pictureNote and messageText describe pictures in words", () => {
  assert.equal(pictureNote([cat, dog]), "[picture: cat.jpg] [picture: dog.png]");
  assert.equal(pictureNote(undefined), "");
  assert.equal(messageText({ content: "What breed?", images: [cat] }), "What breed?\n\n[picture: cat.jpg]");
  assert.equal(messageText({ content: "", images: [cat] }), "[picture: cat.jpg]");
  assert.equal(messageText({ content: "Old message" }), "Old message"); // old chats have no images
});

// ---------- vision.js: each service's message shape ----------

const withPics = [
  { role: "user", content: "What breed?", images: [cat] },
  { role: "assistant", content: "A tabby." },
  { role: "user", content: "", images: [dog] }, // a message that is only a picture
];

test("imageSupport: who can see pictures", () => {
  assert.equal(imageSupport(findModel("claude-haiku-5-5")), "yes");
  assert.equal(imageSupport(findModel("deepseek-chat")), "no");
  assert.equal(imageSupport(findModel("sub:claude-code")), "no"); // subscription apps take text only
  assert.equal(imageSupport(findModel("api:openai/gpt-5")), "try");
  assert.equal(imageSupport(findModel("ollama:llava:7b")), "yes");
  assert.equal(imageSupport(findModel("ollama:qwen3:8b")), "no");
  assert.equal(imageSupport(null), "no");
});

test("ollamaCanSee prefers what Ollama reports, else knows common names", () => {
  assert.equal(ollamaCanSee("qwen3:8b", ["completion", "vision"]), true);
  assert.equal(ollamaCanSee("gemma3:4b", ["completion"]), false); // Ollama said no
  assert.equal(ollamaCanSee("gemma3:4b"), true);
  assert.equal(ollamaCanSee("llama3.2-vision:11b", []), true);
  assert.equal(ollamaCanSee("qwen3:8b"), false);
});

test("hasImages", () => {
  assert.equal(hasImages(withPics), true);
  assert.equal(hasImages([{ role: "user", content: "hi" }]), false);
  assert.equal(hasImages(undefined), false);
});

test("Claude: image blocks first, then a text block; text-only messages unchanged", () => {
  const out = toClaudeMessages(withPics);
  assert.deepEqual(out[0], {
    role: "user",
    content: [
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: BIG_BASE64 } },
      { type: "text", text: "What breed?" },
    ],
  });
  assert.deepEqual(out[1], { role: "assistant", content: "A tabby." });
  assert.deepEqual(out[2].content, [{ type: "image", source: { type: "base64", media_type: "image/png", data: dog.data } }]); // no empty text block
});

test("OpenAI-compatible: text part plus image_url data URLs", () => {
  const out = toOpenAiMessages(withPics);
  assert.deepEqual(out[0].content, [
    { type: "text", text: "What breed?" },
    { type: "image_url", image_url: { url: `data:image/jpeg;base64,${BIG_BASE64}` } },
  ]);
  assert.deepEqual(out[1], { role: "assistant", content: "A tabby." });
  assert.equal(out[2].content.length, 1);
  assert.equal("images" in out[0], false); // our own field never reaches the service
});

test("Ollama: plain base64 in message.images", () => {
  const out = toOllamaMessages(withPics);
  assert.deepEqual(out[0], { role: "user", content: "What breed?", images: [BIG_BASE64] });
  assert.deepEqual(out[1], { role: "assistant", content: "A tabby." });
  assert.deepEqual(out[2], { role: "user", content: "", images: [dog.data] });
});

test("stripImages: text only, with a note, never an empty message", () => {
  const out = stripImages(withPics);
  assert.equal(out.some((m) => "images" in m), false);
  assert.match(out[0].content, /^What breed\?\n\n\[The person attached a picture \(cat\.jpg\), but you can't see pictures/);
  assert.equal(out[1].content, "A tabby.");
  assert.ok(out[2].content.length > 0);
  assert.match(out[2].content, /dog\.png/);
  assert.match(stripImages([{ role: "user", content: "x", images: [cat, dog] }])[0].content, /2 pictures \(cat\.jpg, dog\.png\)/);
});

// ---------- Token estimates never count base64 ----------

test("contentText and estimateTokens ignore pictures", () => {
  assert.equal(contentText("hello"), "hello");
  assert.equal(contentText(toOpenAiMessages(withPics)[0].content), "What breed?");
  assert.equal(contentText(toClaudeMessages(withPics)[2].content), "");
  assert.equal(contentText(undefined), "");
  assert.equal(estimateTokens(toClaudeMessages(withPics)[0].content), estimateTokens("What breed?"));
  assert.equal(estimateTokens("abcd"), 1); // plain text still works as before
});

test("estimateStoppedCost doesn't count base64 (raw or converted messages)", () => {
  const raw = estimateStoppedCost("claude-haiku-5-5", withPics, "", "partial");
  const converted = estimateStoppedCost("claude-haiku-5-5", toOpenAiMessages(withPics), "", "partial");
  assert.ok(raw.inTok < 20, `expected a small count, got ${raw.inTok}`);
  assert.ok(converted.inTok < 20, `expected a small count, got ${converted.inTok}`);
});

// ---------- Places that read messages as text ----------

test("toApiMessages keeps pictures and picture-only questions; old messages unchanged", () => {
  const msgs = [
    { id: "1", role: "user", content: "Old question", at: "x" },
    { id: "2", role: "assistant", content: "Old answer" },
    { id: "3", role: "user", content: "", images: [dog] },
  ];
  assert.deepEqual(toApiMessages(msgs), [
    { role: "user", content: "Old question" },
    { role: "assistant", content: "Old answer" },
    { role: "user", content: "", images: [dog] },
  ]);
  assert.deepEqual(toApiMessages([{ role: "user", content: "" }]), []); // truly empty is still skipped
});

test("exports write [picture: name] instead of the picture data", () => {
  const chat = { title: "Pets", messages: [{ role: "user", content: "Breed?", images: [cat] }, { role: "assistant", content: "Tabby", modelId: "m" }] };
  const md = chatToMarkdown(chat);
  assert.match(md, /## You\n\nBreed\?\n\n\[picture: cat\.jpg\]/);
  assert.equal(md.includes(BIG_BASE64.slice(0, 50)), false);
  assert.match(chatToText(chat), /\[picture: cat\.jpg\]/);
  assert.match(compareToMarkdown("Breed?", [], (id) => id, [cat, dog]), /\[picture: cat\.jpg\] \[picture: dog\.png\]/);
  assert.doesNotMatch(compareToMarkdown("Breed?", []), /picture/); // old calls unchanged
});

test("discussion and questions list handle picture-only questions", () => {
  const chat = { id: "c1", title: "Pets", messages: [{ role: "user", content: "", images: [dog], at: "2026-11-08" }, { role: "assistant", content: "A pug.", modelId: "m" }] };
  assert.match(discussionMarkdown(chat, (id) => id), /## You\n\n\[picture: dog\.png\]/);
  assert.match(threadText(currentThread(chat.messages), (id) => id), /The person asked:\n\[picture: dog\.png\]/);
  const [row] = questionRows([chat]);
  assert.equal(row.text, "[picture: dog.png]");
  assert.equal(row.answers.length, 1);
});

test("cache key: pictures change it; text-only keys are the same as before", async () => {
  const text = [{ role: "user", content: "Breed?" }];
  const a = await cacheKey("m", "", text);
  const b = await cacheKey("m", "", [{ role: "user", content: "Breed?", images: [] }]);
  const c = await cacheKey("m", "", [{ role: "user", content: "Breed?", images: [cat] }]);
  const d = await cacheKey("m", "", [{ role: "user", content: "Breed?", images: [dog] }]);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.notEqual(c, d);
});

// ---------- Sending (with a fake network) ----------

/** Replace fetch for one test. Records each request body and answers with `responses` in order. */
function fakeFetch(responses) {
  const bodies = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    bodies.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    const next = responses[Math.min(bodies.length - 1, responses.length - 1)];
    return new Response(next.body, { status: next.status });
  };
  return { bodies, restore: () => (globalThis.fetch = original) };
}

const SSE_OK = 'data: {"choices":[{"delta":{"content":"A cat."}}]}\n\ndata: [DONE]\n\n';
const service = { id: "openai", name: "ChatGPT", baseUrl: "https://example.test/v1", needsKey: true };

test("OpenAI-compatible: sends pictures, and if refused asks again with text only", async () => {
  const fake = fakeFetch([{ status: 400, body: "no images" }, { status: 200, body: SSE_OK }]);
  try {
    const result = await openai.chatStream({ p: service, apiKey: "k", model: "text-model", messages: withPics.slice(0, 1) });
    assert.equal(fake.bodies.length, 2);
    assert.equal(fake.bodies[0].body.messages[0].content[1].type, "image_url");
    assert.equal(typeof fake.bodies[1].body.messages[0].content, "string"); // second try: text only
    assert.equal(result.text, "A cat.");
    assert.equal(result.imagesDropped, true);
    assert.ok(result.inputTokens < 50, "fallback token estimate must not count base64");
  } finally {
    fake.restore();
  }
});

test("OpenAI-compatible: a 400 without pictures is still a plain error (no retry)", async () => {
  const fake = fakeFetch([{ status: 400, body: "bad" }]);
  try {
    await assert.rejects(openai.chatStream({ p: service, apiKey: "k", model: "m", messages: [{ role: "user", content: "hi" }] }), /couldn't answer \(error 400\)/);
    assert.equal(fake.bodies.length, 1);
  } finally {
    fake.restore();
  }
});

test("OpenAI-compatible: a model that sees pictures gets them once", async () => {
  const fake = fakeFetch([{ status: 200, body: SSE_OK }]);
  try {
    const result = await openai.chatStream({ p: service, apiKey: "k", model: "vision-model", messages: withPics.slice(0, 1) });
    assert.equal(fake.bodies.length, 1);
    assert.equal(result.imagesDropped, false);
  } finally {
    fake.restore();
  }
});

test("DeepSeek gets text only, even if called with pictures directly", async () => {
  const fake = fakeFetch([{ status: 200, body: SSE_OK }]);
  try {
    await deepseek.chatStream({ apiKey: "k", messages: withPics });
    const sent = fake.bodies[0].body.messages;
    assert.ok(sent.every((m) => typeof m.content === "string" && !("images" in m)));
  } finally {
    fake.restore();
  }
});

test("send(): a text-only model gets the text and reports imagesDropped", async () => {
  await set("settings", {});
  await set("apiKeys", { deepseek: "k" });
  const fake = fakeFetch([{ status: 200, body: SSE_OK }]);
  try {
    const result = await send({ modelId: "deepseek-chat", messages: withPics.slice(0, 1) });
    assert.equal(result.imagesDropped, true);
    assert.equal(result.text, "A cat.");
    assert.equal(JSON.stringify(fake.bodies[0].body).includes(BIG_BASE64.slice(0, 50)), false);
  } finally {
    fake.restore();
  }
});

test("send(): an Ollama vision model gets message.images; old string messages still work", async () => {
  await set("settings", {});
  const ndjson = '{"message":{"content":"A cat."},"done":false}\n{"done":true,"prompt_eval_count":5,"eval_count":2}\n';
  const fake = fakeFetch([{ status: 200, body: ndjson }, { status: 200, body: ndjson }]);
  try {
    const seeing = await send({ modelId: "ollama:llava:7b", messages: withPics.slice(0, 1), system: "Be brief" });
    assert.equal(seeing.imagesDropped, false);
    const sent = fake.bodies[0].body.messages;
    assert.deepEqual(sent[0], { role: "system", content: "Be brief" });
    assert.deepEqual(sent[1].images, [BIG_BASE64]);

    const old = await send({ modelId: "ollama:qwen3:8b", messages: [{ role: "user", content: "hi" }] });
    assert.equal(old.text, "A cat.");
    assert.deepEqual(fake.bodies[1].body.messages, [{ role: "user", content: "hi" }]);
  } finally {
    fake.restore();
  }
});

test("send(): an Ollama model that can't see gets text only", async () => {
  await set("settings", {});
  const ndjson = '{"message":{"content":"ok"},"done":true}\n';
  const fake = fakeFetch([{ status: 200, body: ndjson }]);
  try {
    const result = await send({ modelId: "ollama:qwen3:8b", messages: withPics.slice(0, 1) });
    assert.equal(result.imagesDropped, true);
    assert.equal("images" in fake.bodies[0].body.messages[0], false);
  } finally {
    fake.restore();
  }
});

test("every built-in cloud model has a picture answer (no undefined)", () => {
  for (const m of CLOUD_MODELS) assert.ok(["yes", "no", "try"].includes(imageSupport(m)), m.id);
});
