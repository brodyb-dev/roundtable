// Tests for the memory-saving helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { firstVisibleIndex } from "../src/lib/chats.js";
import { memoryNeedGb } from "../src/lib/providers/index.js";

test("firstVisibleIndex: long chats show only the newest 50 messages", () => {
  assert.equal(firstVisibleIndex(30, false), 0);
  assert.equal(firstVisibleIndex(50, false), 0);
  assert.equal(firstVisibleIndex(80, false), 30);
  assert.equal(firstVisibleIndex(80, true), 0);
});

test("memoryNeedGb is file size plus about 20%", () => {
  assert.equal(memoryNeedGb(5.2), 6.2);
  assert.equal(memoryNeedGb(2), 2.4);
});
