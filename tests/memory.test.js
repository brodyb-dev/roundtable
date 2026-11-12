// Tests for the memory-saving helpers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { planColumnRuns } from "../src/lib/ram.js";
import { firstVisibleIndex } from "../src/lib/chats.js";
import { memoryNeedGb } from "../src/lib/providers/index.js";

const isLocal = (id) => id.startsWith("ollama:");

test("planColumnRuns: two different local models take turns on PCs under 16 GB", () => {
  assert.equal(planColumnRuns(["ollama:a", "ollama:b"], isLocal, 8).oneAtATime, true);
  assert.equal(planColumnRuns(["ollama:a", "ollama:b"], isLocal, 8).note, "Running one at a time to save memory");
  assert.equal(planColumnRuns(["ollama:a", "ollama:b"], isLocal, 15.8).oneAtATime, false); // a "16 GB" PC
  assert.equal(planColumnRuns(["ollama:a", "ollama:a"], isLocal, 8).oneAtATime, false); // same model shares memory
  assert.equal(planColumnRuns(["ollama:a", "claude-haiku-5-5"], isLocal, 8).oneAtATime, false);
  assert.equal(planColumnRuns(["ollama:a", "ollama:b"], isLocal, null).oneAtATime, true); // unknown: be careful
});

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
