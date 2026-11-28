import { test } from "node:test";
import assert from "node:assert/strict";
import { rankItems } from "../src/lib/goTo.js";

const items = [
  { kind: "Place", label: "Brain" },
  { kind: "Chat", label: "Trip budget for March" },
  { kind: "Note", label: "budget.md", detail: "projects/home/budget.md" },
  { kind: "Settings", label: "API keys" },
];

test("empty query keeps the given order", () => {
  assert.deepEqual(rankItems(items, "").map((i) => i.label), ["Brain", "Trip budget for March", "budget.md", "API keys"]);
});

test("label start beats word start; every word must match", () => {
  assert.deepEqual(rankItems(items, "bud").map((i) => i.label), ["budget.md", "Trip budget for March"]);
  assert.deepEqual(rankItems(items, "budget march").map((i) => i.label), ["Trip budget for March"]);
  assert.deepEqual(rankItems(items, "settings").map((i) => i.label), ["API keys"]); // kind counts too
  assert.deepEqual(rankItems(items, "zzz"), []);
});

test("a bare note name links to the note in the same folder first", async () => {
  const { findLinks } = await import("../src/lib/brain/mapLayout.js");
  const links = findLinks([
    { path: "projects/rpg/README.md", text: "See decisions.md" },
    { path: "projects/rpg/decisions.md", text: "" },
    { path: "projects/trip/decisions.md", text: "" },
  ]);
  assert.deepEqual(links, [["projects/rpg/README.md", "projects/rpg/decisions.md"]]);
});

test("filler words like 'done' or 'say' never match notes", async () => {
  const { wordsOf } = await import("../src/lib/brain/context.js");
  assert.deepEqual([...wordsOf("Use the echo tool, then say done")], ["echo", "tool"]);
});

test("workspace calls send named files in full but only a little of the rest", async () => {
  const { fileContext, OTHERS_BUDGET } = await import("../src/lib/workspace/loop.js");
  const big = "x".repeat(5000);
  const files = { list: async () => [["app.js", 5000], ["a.css", 5000], ["b.css", 5000], ["c.css", 5000]], read: async () => big };
  const { shown } = await fileContext(files, 60000, "Fix app.js");
  assert.ok(shown.has("app.js"));
  assert.ok(shown.size - 1 <= Math.floor(OTHERS_BUDGET / 5000));
});

test("long chats send only the newest part, starting with a question, with recent pictures", async () => {
  const { trimForSending } = await import("../src/lib/chats.js");
  const long = "y".repeat(10000);
  const msgs = [];
  for (let i = 0; i < 6; i++) msgs.push({ role: "user", content: long, images: [{ name: "p" }] }, { role: "assistant", content: long });
  msgs.push({ role: "user", content: "newest?", images: [{ name: "p" }] });
  const { messages, dropped } = trimForSending(msgs);
  assert.ok(dropped > 0);
  assert.equal(messages[0].role, "user");
  assert.equal(messages.at(-1).content, "newest?");
  assert.ok(messages.reduce((n, m) => n + m.content.length, 0) <= 24000 + 200);
  const withPics = messages.filter((m) => m.images?.length).length;
  assert.ok(withPics <= 2);
  assert.equal(trimForSending([{ role: "user", content: "hi" }]).messages.length, 1);
});
