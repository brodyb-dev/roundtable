import { test } from "node:test";
import assert from "node:assert/strict";
import { cacheKey, insert, touch, getCached, putCached } from "../src/lib/cache.js";

const msgs = [{ role: "user", content: "What is a CRS?" }];

test("same input gives the same key, every time", async () => {
  const a = await cacheKey("claude-haiku-5-5", "Be brief", msgs);
  const b = await cacheKey("claude-haiku-5-5", "Be brief", [{ role: "user", content: "What is a CRS?" }]);
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test("extra message fields (ids, times) don't change the key", async () => {
  const a = await cacheKey("m", "", msgs);
  const b = await cacheKey("m", "", [{ ...msgs[0], id: 42, at: "2026-11-07" }]);
  assert.equal(a, b);
});

test("missing system prompt is the same as an empty one", async () => {
  assert.equal(await cacheKey("m", undefined, msgs), await cacheKey("m", "", msgs));
});

test("any real change gives a different key", async () => {
  const base = await cacheKey("m", "s", msgs);
  assert.notEqual(base, await cacheKey("other", "s", msgs));
  assert.notEqual(base, await cacheKey("m", "different", msgs));
  assert.notEqual(base, await cacheKey("m", "s", [{ role: "user", content: "What is a CRS!" }]));
});

test("LRU: insert trims the oldest entries", () => {
  let entries = [];
  for (let i = 0; i < 5; i++) entries = insert(entries, `k${i}`, i, 3);
  assert.deepEqual(entries.map((e) => e.key), ["k2", "k3", "k4"]);
});

test("LRU: touch moves an entry to the end so it survives longer", () => {
  let entries = [];
  for (let i = 0; i < 3; i++) entries = insert(entries, `k${i}`, i, 3);
  entries = touch(entries, "k0");
  entries = insert(entries, "k3", 3, 3);
  assert.deepEqual(entries.map((e) => e.key), ["k2", "k0", "k3"]);
});

test("LRU: re-inserting a key replaces it instead of duplicating it", () => {
  let entries = insert([], "k", 1);
  entries = insert(entries, "k", 2);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].value, 2);
});

test("getCached / putCached round trip, and a miss returns null", async () => {
  const key = await cacheKey("m", "", msgs);
  assert.equal(await getCached(key), null);
  await putCached(key, { text: "hi" });
  assert.deepEqual(await getCached(key), { text: "hi" });
});
