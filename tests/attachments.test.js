// Tests for the v0.9 attachment work:
// - text files as cards (files: [{ name, text }]) reaching every AI and every text-only place
// - pictures saved as files (pictureStore.js), file-name checks, picture size from headers
// - "Text only" based on the NEWEST question, refusals remembered, "too large" errors
// - the browser preview's storage-full message
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkDroppedFile,
  sortFiles,
  fileBlock,
  filesBlock,
  fileNote,
  expandFiles,
  messageText,
  nameForType,
  base64Size,
  imageDimensions,
  sizeText,
  PICTURE_FILE,
  pictureFileName,
  pictureFilesIn,
  MAX_PIXELS,
} from "../src/lib/files.js";
import { latestHasImages } from "../src/lib/providers/vision.js";
import { toApiMessages, chatToMarkdown, chatToText, compareToMarkdown, searchableText } from "../src/lib/chats.js";
import { threadText, currentThread, discussionMarkdown } from "../src/lib/discussion.js";
import { questionRows } from "../src/lib/questions.js";
import { cacheKey } from "../src/lib/cache.js";
import { estimateStoppedCost } from "../src/lib/pricing.js";
import { flatten } from "../src/lib/providers/cli.js";
import { send } from "../src/lib/providers/index.js";
import * as openai from "../src/lib/providers/openai.js";
import { loadSdk, toAppError } from "../src/lib/providers/claude.js";
import { storePicture, storePictures, pictureData, withPictureData, deletePicturesIn } from "../src/lib/pictureStore.js";
import { friendlyError, AppError, isContextTooLong, isImageTooLarge } from "../src/lib/errors.js";
import { set, get, onStorageFull, STORAGE_FULL_MESSAGE } from "../src/lib/storage.js";

const notes = { name: "notes.md", text: "# Shopping\n- milk\n- eggs\n" };
const data = { name: "data.csv", text: "a,b\n1,2" };
const cat = { name: "cat.jpg", mediaType: "image/jpeg", data: "A".repeat(4000) };
const savedCat = { name: "cat.jpg", mediaType: "image/jpeg", file: "k3x9f2a1m0ab.jpg" };

// ---------- Text files: rules and text forms ----------

test("text files are still limited to 200 KB each; pictures waiting don't block them", () => {
  assert.equal(checkDroppedFile({ name: "big.txt", size: 300 * 1024 }).ok, false);
  assert.match(checkDroppedFile({ name: "big.txt", size: 300 * 1024 }).message, /200 KB/);
  const sorted = sortFiles([{ name: "a.txt", size: 10 }], 4); // 4 pictures already waiting
  assert.equal(sorted.texts.length, 1);
  assert.deepEqual(sorted.messages, []);
});

test("at most 4 text files per message, 500 KB together, with a friendly message", () => {
  const many = Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.txt`, size: 10 }));
  const sorted = sortFiles(many);
  assert.equal(sorted.texts.length, 4);
  assert.equal(sorted.messages.length, 1);
  assert.match(sorted.messages[0], /up to 4 text files per message \(500 KB together\), so f4\.txt, f5\.txt weren't added/);
  // Files already waiting count too.
  assert.equal(sortFiles([{ name: "x.txt", size: 10 }], 0, { count: 4, bytes: 40 }).texts.length, 0);
  // Total size: three 190 KB files = 570 KB, so the third is left out.
  const big = [1, 2, 3].map((i) => ({ name: `b${i}.md`, size: 190 * 1024 }));
  const bySize = sortFiles(big);
  assert.deepEqual(bySize.texts.map((f) => f.name), ["b1.md", "b2.md"]);
  assert.match(bySize.messages[0], /b3\.md wasn't added/);
  assert.equal(sortFiles([{ name: "c.md", size: 100 * 1024 }], 0, { count: 1, bytes: 450 * 1024 }).texts.length, 0);
});

test("error text matching: context too long vs pictures too large", () => {
  for (const t of ["prompt is too long: 250000 tokens > 200000 maximum", "This model's maximum context length is 128000 tokens", '{"code":"context_length_exceeded"}', "Input is too long"]) {
    assert.equal(isContextTooLong(t), true, t);
    assert.equal(isImageTooLarge(t), false, t);
  }
  for (const t of ["image exceeds 5 MB maximum", "Image too large", "The picture size is over the limit", "exceeds the maximum image size"]) assert.equal(isImageTooLarge(t), true, t);
  assert.equal(isImageTooLarge("this model does not support image input"), false);
  assert.equal(isContextTooLong("this model does not support image input"), false);
});

test("filesBlock and fileNote", () => {
  assert.equal(filesBlock([notes]), fileBlock("notes.md", notes.text));
  assert.equal(filesBlock([notes, data]), `${fileBlock("notes.md", notes.text)}\n\n${fileBlock("data.csv", data.text)}`);
  assert.equal(filesBlock(undefined), "");
  assert.equal(fileNote([notes, data]), "[file: notes.md] [file: data.csv]");
  assert.equal(fileNote([]), "");
});

test("expandFiles puts the file text before the question and drops the files list", () => {
  const [m] = expandFiles([{ role: "user", content: "What should I buy?", files: [notes], images: [cat] }]);
  assert.equal(m.content, `${fileBlock("notes.md", notes.text)}\n\nWhat should I buy?`);
  assert.equal("files" in m, false);
  assert.deepEqual(m.images, [cat]); // pictures ride along untouched
  // A file-only question is just the file.
  assert.equal(expandFiles([{ role: "user", content: "", files: [data] }])[0].content, fileBlock("data.csv", data.text));
  // Old messages (no files) are returned exactly as they were.
  const old = { role: "user", content: "hi" };
  assert.equal(expandFiles([old])[0], old);
});

test("messageText: full file blocks for exports, [file: name] when short", () => {
  const msg = { content: "Summarize", files: [notes], images: [cat] };
  assert.equal(messageText(msg), `Summarize\n\n${fileBlock("notes.md", notes.text)}\n\n[picture: cat.jpg]`);
  assert.equal(messageText(msg, { short: true }), "Summarize\n\n[file: notes.md]\n\n[picture: cat.jpg]");
  assert.equal(messageText({ content: "Old message" }), "Old message");
});

test("toApiMessages keeps files and file-only questions; old messages keep their old shape", () => {
  const msgs = [
    { id: "1", role: "user", content: "", files: [notes], at: "x" },
    { id: "2", role: "assistant", content: "Milk and eggs.", modelId: "m" },
    { id: "3", role: "user", content: "Thanks" },
  ];
  assert.deepEqual(toApiMessages(msgs), [
    { role: "user", content: "", files: [notes] },
    { role: "assistant", content: "Milk and eggs." },
    { role: "user", content: "Thanks" },
  ]);
});

test("exports, discussion, questions list and search handle files", () => {
  const chat = { title: "Shopping", messages: [{ role: "user", content: "What to buy?", files: [notes] }, { role: "assistant", content: "Milk.", modelId: "m" }] };
  assert.ok(chatToMarkdown(chat).includes(fileBlock("notes.md", notes.text)));
  assert.ok(chatToText(chat).includes("--- notes.md ---"));
  assert.ok(discussionMarkdown(chat, (id) => id).includes("--- notes.md ---"));
  // The AIs in a roundtable discussion get the file's text too.
  assert.ok(threadText(currentThread(chat.messages), (id) => id).includes("- milk"));
  const md = compareToMarkdown("What to buy?", [{ modelId: "m", status: "done", text: "Milk." }], (id) => id, [], [notes]);
  assert.ok(md.includes(fileBlock("notes.md", notes.text)));
  const [row] = questionRows([{ id: "c", title: "Shopping", createdAt: "2026-11-08", messages: chat.messages }]);
  assert.equal(row.text, "What to buy?\n\n[file: notes.md]");
  assert.equal(searchableText(chat.messages[0]), "What to buy? [file: notes.md]");
});

test("cache key: file text changes it; questions without files keep the same key", async () => {
  const plain = await cacheKey("m", "", expandFiles([{ role: "user", content: "Sum" }]));
  const same = await cacheKey("m", "", [{ role: "user", content: "Sum" }]);
  const withA = await cacheKey("m", "", expandFiles([{ role: "user", content: "Sum", files: [notes] }]));
  const withB = await cacheKey("m", "", expandFiles([{ role: "user", content: "Sum", files: [data] }]));
  assert.equal(plain, same);
  assert.notEqual(plain, withA);
  assert.notEqual(withA, withB);
});

test("token estimates count file text", () => {
  const without = estimateStoppedCost("claude-opus-5-5", [{ role: "user", content: "Sum" }], "", "x");
  const withFile = estimateStoppedCost("claude-opus-5-5", expandFiles([{ role: "user", content: "Sum", files: [{ name: "a.txt", text: "word ".repeat(400) }] }]), "", "x");
  assert.ok(withFile.inTok > without.inTok + 400);
});

test("subscription apps (CLI) get the file text in their prompt", () => {
  const prompt = flatten(expandFiles([{ role: "user", content: "What to buy?", files: [notes] }]));
  assert.ok(prompt.includes("- eggs"));
  assert.ok(prompt.includes("What to buy?"));
});

test("sizeText for file cards", () => {
  assert.equal(sizeText(10), "1 KB");
  assert.equal(sizeText(150 * 1024), "150 KB");
  assert.equal(sizeText(2.5 * 1024 * 1024), "2.5 MB");
});

// ---------- Pictures: names, sizes, headers ----------

test("nameForType: a GIF saved as JPEG gets a .jpg name", () => {
  assert.equal(nameForType("funny.gif", "image/jpeg"), "funny.jpg");
  assert.equal(nameForType("photo.webp", "image/jpeg"), "photo.jpg");
  assert.equal(nameForType("logo.png", "image/png"), "logo.png");
  assert.equal(nameForType("logo.gif", "image/png"), "logo.png");
  assert.equal(nameForType("me.jpeg", "image/jpeg"), "me.jpeg");
  assert.equal(nameForType("big.PNG", "image/jpeg"), "big.jpg");
  assert.equal(nameForType("Pasted picture", "image/jpeg"), "Pasted picture.jpg");
  assert.equal(nameForType("v1.2 notes", "image/png"), "v1.2 notes.png"); // ".2 notes" isn't a picture ending
});

test("base64Size", () => {
  assert.equal(base64Size("TWFu"), 3);
  assert.equal(base64Size("TWE="), 2);
  assert.equal(base64Size("TQ=="), 1);
  assert.equal(base64Size(""), 0);
});

/** Bytes from numbers, with zero padding up to `length`. */
function bytes(list, length = 40) {
  const out = new Uint8Array(Math.max(length, list.length));
  out.set(list);
  return out;
}
const be32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le16 = (n) => [n & 255, (n >> 8) & 255];
const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

test("imageDimensions reads PNG, GIF, JPEG and WebP sizes without decoding", () => {
  const png = bytes([0x89, ...ascii("PNG"), 13, 10, 26, 10, 0, 0, 0, 13, ...ascii("IHDR"), ...be32(8000), ...be32(6000)]);
  assert.deepEqual(imageDimensions(png), { width: 8000, height: 6000 });

  const gif = bytes([...ascii("GIF89a"), ...le16(320), ...le16(200)]);
  assert.deepEqual(imageDimensions(gif), { width: 320, height: 200 });

  // JPEG: an APP0 segment first (it must be skipped), then the frame header.
  const app0 = [0xff, 0xe0, 0, 16, ...new Array(14).fill(0)];
  const sof2 = [0xff, 0xc2, 0, 17, 8, 0x0b, 0xb8 /* height 3000 */, 0x0f, 0xa0 /* width 4000 */, 3];
  assert.deepEqual(imageDimensions(bytes([0xff, 0xd8, ...app0, ...sof2], 60)), { width: 4000, height: 3000 });

  const vp8x = bytes([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), ...ascii("VP8X"), 10, 0, 0, 0, 0, 0, 0, 0, 0x7f, 0x07, 0 /* 1919+1 */, 0x37, 0x04, 0 /* 1079+1 */]);
  assert.deepEqual(imageDimensions(vp8x), { width: 1920, height: 1080 });

  assert.equal(imageDimensions(bytes(ascii("hello, not a picture"))), null);
  assert.equal(imageDimensions(new Uint8Array(4)), null);
  assert.equal(imageDimensions(null), null);
});

test("the 40-megapixel guard catches a huge PNG from its header alone", () => {
  const huge = bytes([0x89, ...ascii("PNG"), 13, 10, 26, 10, 0, 0, 0, 13, ...ascii("IHDR"), ...be32(20000), ...be32(20000)]);
  const { width, height } = imageDimensions(huge);
  assert.ok(width * height > MAX_PIXELS);
});

test("picture file names: only [a-z0-9-] plus .jpg or .png", () => {
  assert.equal(pictureFileName("k3x9f2a1m0ab", "image/jpeg"), "k3x9f2a1m0ab.jpg");
  assert.equal(pictureFileName("k3x9f2a1m0ab", "image/png"), "k3x9f2a1m0ab.png");
  assert.throws(() => pictureFileName("../evil", "image/jpeg"));
  for (const bad of ["../a.jpg", "a\\b.jpg", "A.jpg", "a.gif", "a.jpg.exe", "", ".jpg", "a b.jpg", "con.jpg", "com1.png", "abcdefg.jpg"]) assert.equal(PICTURE_FILE.test(bad), false, bad);
  const msgs = [{ images: [savedCat, cat, { file: "../x.jpg" }] }, { images: [savedCat] }, { content: "no pictures" }];
  assert.deepEqual(pictureFilesIn(msgs), ["k3x9f2a1m0ab.jpg"]); // no repeats, unsafe names ignored
});

// ---------- pictureStore.js outside the desktop app ----------

test("pictureStore: the browser and tests keep pictures inline; missing files are explained", async () => {
  assert.equal(await storePicture(cat), cat); // no Tauri: stays inline
  assert.equal(await storePicture(savedCat), savedCat); // already a file (the * repeat): reused, never copied
  assert.deepEqual(await storePictures([cat]), { images: [cat], error: null });
  assert.equal(await pictureData(cat), cat.data);
  await assert.rejects(pictureData(savedCat), /desktop app/);
  await assert.rejects(pictureData({ name: "x", file: "../evil.jpg" }), /no saved data/);

  const inline = [{ role: "user", content: "Breed?", images: [cat] }];
  assert.equal((await withPictureData(inline))[0], inline[0]); // unchanged, same object
  const [missing] = await withPictureData([{ role: "user", content: "Breed?", images: [savedCat], files: [notes] }]);
  assert.equal("images" in missing, false);
  assert.match(missing.content, /^Breed\?\n\n\[A picture couldn't be found on this PC and wasn't sent: cat\.jpg\]$/);
  assert.deepEqual(missing.files, [notes]); // other fields are kept
  assert.equal(await deletePicturesIn([{ images: [savedCat] }]), 0); // nothing to delete outside the app
});

// ---------- "Text only" is about the newest question ----------

test("latestHasImages looks only at the newest question", () => {
  assert.equal(latestHasImages([{ role: "user", content: "a", images: [cat] }, { role: "assistant", content: "b" }, { role: "user", content: "c" }]), false);
  assert.equal(latestHasImages([{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c", images: [cat] }]), true);
  assert.equal(latestHasImages([]), false);
});

// ---------- Sending (with a fake network) ----------

/** Replace fetch for one test. Records each request body and answers with `responses` in order. */
function fakeFetch(responses) {
  const bodies = [];
  const answers = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    bodies.push({ url: String(url), body: init?.body ? JSON.parse(init.body) : null });
    const next = responses[Math.min(bodies.length - 1, responses.length - 1)];
    const res = new Response(next.body, { status: next.status });
    answers.push(res);
    return res;
  };
  return { bodies, answers, restore: () => (globalThis.fetch = original) };
}

const SSE_OK = 'data: {"choices":[{"delta":{"content":"OK."}}]}\n\ndata: [DONE]\n\n';
const service = { id: "groq", name: "Groq", baseUrl: "https://example.test/v1", needsKey: true };

test("send(): file text reaches DeepSeek, Ollama and Add-an-AI services", async () => {
  await set("settings", { addedModels: [{ provider: "groq", model: "llama-3.1-8b-instant" }] });
  await set("apiKeys", { deepseek: "k", groq: "k" });
  const ndjson = '{"message":{"content":"OK."},"done":true}\n';
  const fake = fakeFetch([{ status: 200, body: SSE_OK }, { status: 200, body: ndjson }, { status: 200, body: SSE_OK }]);
  const messages = [{ role: "user", content: "What to buy?", files: [notes] }];
  try {
    await send({ modelId: "deepseek-chat", messages });
    await send({ modelId: "ollama:qwen3:8b", messages });
    await send({ modelId: "api:groq/llama-3.1-8b-instant", messages });
    for (const { body } of fake.bodies) {
      const last = body.messages.at(-1);
      assert.ok(last.content.includes("- milk"), "file text sent");
      assert.ok(last.content.endsWith("What to buy?"), "question after the file");
      assert.equal("files" in last, false);
    }
  } finally {
    fake.restore();
  }
});

test("send(): pictures earlier in the chat don't mark a text-only answer as 'Text only'", async () => {
  await set("settings", {});
  await set("apiKeys", { deepseek: "k" });
  const fake = fakeFetch([{ status: 200, body: SSE_OK }]);
  try {
    const result = await send({
      modelId: "deepseek-chat",
      messages: [
        { role: "user", content: "Breed?", images: [cat] },
        { role: "assistant", content: "A tabby." },
        { role: "user", content: "How old do they get?" },
      ],
    });
    assert.equal(result.imagesDropped, false);
    assert.equal(JSON.stringify(fake.bodies[0].body).includes(cat.data.slice(0, 50)), false); // still never sent
  } finally {
    fake.restore();
  }
});

test("OpenAI-compatible: a refusal is remembered, so the next question skips the failing request", async () => {
  const fake = fakeFetch([{ status: 400, body: "this model does not support image input" }, { status: 200, body: SSE_OK }, { status: 200, body: SSE_OK }]);
  try {
    const msgs = [{ role: "user", content: "Breed?", images: [cat] }];
    const first = await openai.chatStream({ p: service, apiKey: "k", model: "text-only-1", messages: msgs });
    assert.equal(first.imagesDropped, true);
    assert.equal(fake.answers[0].bodyUsed, true, "the refused answer was read before asking again");
    const second = await openai.chatStream({ p: service, apiKey: "k", model: "text-only-1", messages: msgs });
    assert.equal(second.imagesDropped, true);
    assert.equal(fake.bodies.length, 3, "only one request for the second question");
    assert.equal(typeof fake.bodies[2].body.messages[0].content, "string");
  } finally {
    fake.restore();
  }
});

test("OpenAI-compatible: 413 with pictures retries text only, says 'too large', and isn't remembered", async () => {
  const fake = fakeFetch([{ status: 413, body: "Request Entity Too Large" }, { status: 200, body: SSE_OK }, { status: 200, body: SSE_OK }]);
  try {
    const msgs = [{ role: "user", content: "Breed?", images: [cat] }];
    const result = await openai.chatStream({ p: service, apiKey: "k", model: "vision-2", messages: msgs });
    assert.equal(result.imagesDropped, "too-large");
    assert.equal(fake.answers[0].bodyUsed, true);
    await openai.chatStream({ p: service, apiKey: "k", model: "vision-2", messages: msgs });
    assert.equal(fake.bodies[2].body.messages[0].content[1].type, "image_url", "pictures tried again next time");
  } finally {
    fake.restore();
  }
});

test("OpenAI-compatible: 413 without pictures, and a 400 about size, are plain 'too large' errors", async () => {
  const fake = fakeFetch([{ status: 413, body: "too big" }, { status: 400, body: "image too large" }]);
  try {
    const text = [{ role: "user", content: "hi" }];
    await assert.rejects(openai.chatStream({ p: service, apiKey: "k", model: "m", messages: text }), (err) => err.code === "TOO_LARGE" && /too long for Groq/.test(err.message));
    await assert.rejects(openai.chatStream({ p: service, apiKey: "k", model: "m", messages: text }), (err) => err.code === "TOO_LARGE");
    assert.equal(fake.bodies.length, 2, "no retry when the request had no pictures");
  } finally {
    fake.restore();
  }
});

test("OpenAI-compatible: if the text-only retry also fails, the error isn't about pictures", async () => {
  const fake = fakeFetch([{ status: 400, body: "no images" }, { status: 400, body: "bad request" }]);
  try {
    await assert.rejects(
      openai.chatStream({ p: service, apiKey: "k", model: "broken-3", messages: [{ role: "user", content: "Breed?", images: [cat] }] }),
      (err) => err.code === "UNKNOWN" && /error 400/.test(err.message),
    );
  } finally {
    fake.restore();
  }
});

test("Claude: 413, and a 400 about an image, become a plain 'too many or too large pictures' message", async () => {
  const Anthropic = await loadSdk();
  const tooBig = Anthropic.APIError.generate(413, { error: { message: "Request too large" } }, "Request too large", new Headers());
  const image = Anthropic.APIError.generate(400, { error: { message: "image exceeds 5 MB maximum" } }, "image exceeds 5 MB maximum", new Headers());
  const other = Anthropic.APIError.generate(400, { error: { message: "max_tokens is wrong" } }, "max_tokens is wrong", new Headers());
  const a = toAppError(tooBig, undefined, true);
  assert.equal(a.code, "TOO_LARGE");
  assert.equal(a.message, "This chat has too many or too large pictures for Claude. Start a new chat, or ask without the picture.");
  assert.equal(toAppError(image, undefined, true).code, "TOO_LARGE");
  assert.match(toAppError(tooBig, undefined, false).message, /too long for Claude/);
  assert.equal(toAppError(other, undefined, false).code, "UNKNOWN");
  // "prompt is too long" is about the chat, even when it has pictures.
  const long = Anthropic.APIError.generate(400, { error: { message: "prompt is too long: 250000 tokens > 200000 maximum" } }, "prompt is too long: 250000 tokens > 200000 maximum", new Headers());
  const l = toAppError(long, undefined, true);
  assert.equal(l.code, "TOO_LARGE");
  assert.equal(l.message, "This chat is too long for Claude. Start a new chat, or attach less.");
});

test("OpenAI-compatible: a context-length 400 that says 'exceed' isn't blamed on the pictures", async () => {
  const body = '{"error":{"message":"This request exceeds the maximum context length of 8192 tokens","code":"context_length_exceeded"}}';
  const fake = fakeFetch([{ status: 400, body }, { status: 200, body: SSE_OK }, { status: 400, body }]);
  try {
    const msgs = [{ role: "user", content: "Breed?", images: [cat] }];
    await assert.rejects(openai.chatStream({ p: service, apiKey: "k", model: "small-ctx-4", messages: msgs }), (err) => err.code === "TOO_LARGE" && /too long for Groq\. Start a new chat, or attach less/.test(err.message));
    assert.equal(fake.bodies.length, 1, "no text-only retry");
    // Not remembered as "can't see pictures": the next question still sends them.
    await openai.chatStream({ p: service, apiKey: "k", model: "small-ctx-4", messages: msgs });
    assert.equal(fake.bodies[1].body.messages[0].content[1].type, "image_url");
    // Without pictures, the same answer is the same plain message.
    await assert.rejects(openai.chatStream({ p: service, apiKey: "k", model: "small-ctx-4", messages: [{ role: "user", content: "hi" }] }), /too long for Groq/);
  } finally {
    fake.restore();
  }
});

test("pictureStore: if a save fails partway, the pictures already saved are deleted again", async () => {
  const calls = [];
  // A pretend desktop app: the first save works, the second fails.
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd, args) => {
        calls.push([cmd, args.file]);
        if (cmd === "save_picture" && calls.filter(([c]) => c === "save_picture").length === 2) throw "Disk full";
        return null;
      },
      transformCallback: () => 0,
    },
  };
  try {
    const dog = { name: "dog.jpg", mediaType: "image/jpeg", data: "QUJD" };
    const result = await storePictures([cat, savedCat, dog]);
    assert.match(result.error, /Disk full/);
    assert.deepEqual(result.images, [cat, savedCat, dog]); // back to inline (and the existing file reference)
    const saved = calls.filter(([c]) => c === "save_picture").map(([, f]) => f);
    const deleted = calls.filter(([c]) => c === "delete_picture").map(([, f]) => f);
    assert.deepEqual(deleted, [saved[0]], "only the file this call wrote is deleted, never the * repeat's");
  } finally {
    delete globalThis.window;
  }
});

test("friendlyError: TOO_LARGE offers 'Start a new chat'", () => {
  const info = friendlyError(new AppError("TOO_LARGE", "This chat has too many or too large pictures for Claude."));
  assert.equal(info.actionLabel, "Start a new chat");
  assert.equal(info.action, "newChat");
  assert.equal(friendlyError({ status: 413 }).code, "TOO_LARGE");
});

// ---------- Desktop app security settings ----------

test("CSP: connect-src covers the app's IPC and every AI address the app may call", async () => {
  const { readFile } = await import("node:fs/promises");
  const conf = JSON.parse(await readFile(new URL("../src-tauri/tauri.conf.json", import.meta.url), { encoding: "utf-8" }));
  const caps = JSON.parse(await readFile(new URL("../src-tauri/capabilities/default.json", import.meta.url), { encoding: "utf-8" }));
  const csp = conf.app.security.csp;
  assert.equal(typeof csp, "object", "a CSP is set (not null)");
  const connect = csp["connect-src"];
  for (const needed of ["ipc:", "http://ipc.localhost"]) assert.ok(connect.includes(needed), needed);
  const allowed = caps.permissions.find((p) => p.identifier === "http:default").allow.map((a) => new URL(a.url.replace("/*", "/")).origin);
  for (const origin of allowed) assert.ok(connect.includes(origin), `connect-src is missing ${origin}`);
  assert.match(csp["img-src"], /data:/);
  assert.equal(csp["object-src"], "'none'");
});

// ---------- Browser preview: storage full ----------

test("storage: a full browser storage shows a friendly message instead of crashing", async () => {
  const messages = [];
  onStorageFull((m) => messages.push(m));
  globalThis.localStorage = {
    getItem: () => null,
    removeItem: () => {},
    setItem: () => {
      const err = new Error("The quota has been exceeded.");
      err.name = "QuotaExceededError";
      throw err;
    },
  };
  try {
    await set("chats", [{ id: "x" }]); // must not throw
    assert.deepEqual(messages, [STORAGE_FULL_MESSAGE]);
    assert.match(STORAGE_FULL_MESSAGE, /desktop app/);
    globalThis.localStorage.setItem = () => {
      throw new TypeError("something else");
    };
    await assert.rejects(set("chats", []), TypeError); // other problems still surface
    assert.equal(await get("chats", "fallback"), "fallback");
  } finally {
    delete globalThis.localStorage;
  }
});
