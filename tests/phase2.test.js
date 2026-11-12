// Tests for the phase-2 helpers: chats, files, formatting, disagree parsing,
// judge choice, model picker list, wizard choices, pull progress, costs per model.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  titleFromPrompt,
  toApiMessages,
  groupChats,
  searchChats,
  chatToMarkdown,
  compareToMarkdown,
  fileNameFor,
  shuffle,
} from "../src/lib/chats.js";
import { checkDroppedFile, fileBlock } from "../src/lib/files.js";
import { formatStats, formatCost, maskKey } from "../src/lib/format.js";
import { parseDisagreeOutput, pickJudgeModel } from "../src/lib/disagree.js";
import { listPickerModels } from "../src/lib/providers/index.js";
import { wizardChoices } from "../src/lib/ram.js";
import { addPullProgress, formatPullProgress } from "../src/lib/providers/ollama.js";
import { computeScoreboard, voteTotals } from "../src/lib/votes.js";
import { estimateTokens } from "../src/lib/pricing.js";

test("titleFromPrompt: first line, trimmed, max 40 characters", () => {
  assert.equal(titleFromPrompt("  What   is a CRS?\nmore"), "What is a CRS?");
  assert.equal(titleFromPrompt(""), "New chat");
  const long = titleFromPrompt("a".repeat(100));
  assert.equal(long.length, 40);
  assert.ok(long.endsWith("…"));
});

test("toApiMessages skips failed answers and stops at the index", () => {
  const msgs = [
    { role: "user", content: "q1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "q2" },
    { role: "assistant", content: "", error: { code: "OFFLINE" } },
  ];
  assert.deepEqual(toApiMessages(msgs), [
    { role: "user", content: "q1" },
    { role: "assistant", content: "a1" },
    { role: "user", content: "q2" },
  ]);
  assert.deepEqual(toApiMessages(msgs, 0), [{ role: "user", content: "q1" }]);
});

test("groupChats: newest first, Today vs Earlier, empty groups dropped", () => {
  const now = new Date(2026, 10, 7, 12);
  const chats = [
    { id: "old", updatedAt: new Date(2026, 10, 1).toISOString() },
    { id: "new", updatedAt: new Date(2026, 10, 7, 11).toISOString() },
    { id: "newer", updatedAt: new Date(2026, 10, 7, 11, 30).toISOString() },
  ];
  const groups = groupChats(chats, now);
  assert.deepEqual(groups.map((g) => g.label), ["Today", "Earlier"]);
  assert.deepEqual(groups[0].chats.map((c) => c.id), ["newer", "new"]);
  assert.deepEqual(groupChats([], now), []);
});

test("searchChats matches titles and message text, any case", () => {
  const chats = [
    { title: "Maps", messages: [{ content: "What is EPSG:4326?" }] },
    { title: "Email", messages: [{ content: "Help me write" }] },
  ];
  assert.equal(searchChats(chats, "epsg").length, 1);
  assert.equal(searchChats(chats, "EMAIL").length, 1);
  assert.equal(searchChats(chats, "  ").length, 2);
  assert.equal(searchChats(chats, "zzz").length, 0);
});

test("markdown exports and file names", () => {
  const chat = {
    title: "Capital",
    messages: [
      { role: "user", content: "Capital of Australia?" },
      { role: "assistant", content: "Canberra.", modelId: "m1" },
      { role: "assistant", content: "", modelId: "m1", error: {} },
    ],
  };
  const md = chatToMarkdown(chat, (id) => `Model ${id}`);
  assert.match(md, /^# Capital/);
  assert.match(md, /## You\n\nCapital of Australia\?/);
  assert.match(md, /## Model m1\n\nCanberra\./);
  const cmp = compareToMarkdown("Q?", [{ modelId: "a", status: "done", text: "A!" }, { modelId: "b", status: "error", text: "" }]);
  assert.match(cmp, /## A: a\n\nA!/);
  assert.match(cmp, /## B: b\n\n_No answer \(error\)\._/);
  assert.equal(fileNameFor("What's a CRS? (EPSG)"), "what-s-a-crs-epsg.md");
  assert.equal(fileNameFor("!!!"), "roundtable-export.md");
});

test("shuffle keeps every item and uses the random function", () => {
  assert.deepEqual(shuffle(["a", "b"], () => 0), ["b", "a"]);
  assert.deepEqual(shuffle(["a", "b"], () => 0.99), ["a", "b"]);
  assert.deepEqual(shuffle([1, 2, 3, 4]).sort(), [1, 2, 3, 4]);
});

test("checkDroppedFile: type and size rules", () => {
  assert.deepEqual(checkDroppedFile({ name: "notes.TXT", size: 100 }), { ok: true, kind: "text" });
  assert.equal(checkDroppedFile({ name: "data.csv", size: 200 * 1024 }).ok, true);
  assert.match(checkDroppedFile({ name: "data.csv", size: 200 * 1024 + 1 }).message, /too big \(200 KB\)/);
  assert.deepEqual(checkDroppedFile({ name: "photo.png", size: 10 }), { ok: true, kind: "image" }); // pictures work now
  assert.deepEqual(checkDroppedFile({ name: "report.pdf", size: 10 }), { ok: true, kind: "document" }); // PDFs work since v0.95
  assert.equal(checkDroppedFile({ name: "movie.mp4", size: 10 }).ok, false);
  assert.equal(checkDroppedFile(undefined).ok, false);
  assert.equal(fileBlock("a.txt", "hi\n\n"), "--- a.txt ---\nhi\n--- end of a.txt ---");
});

test("formatStats and friends", () => {
  const s = { ms: 1234, inputTokens: 312, outputTokens: 840, costUsd: 0.003 };
  assert.equal(formatStats(s), "1.2 s · 840 tokens · $0.003");
  assert.equal(formatStats(s, { tokenMeter: true }), "1.2 s · 312 in / 840 out · about $0.003");
  assert.equal(formatStats({ ...s, costUsd: 0 }), "1.2 s · 840 tokens · Free");
  assert.equal(formatCost(null), "Cost unknown");
  assert.equal(formatCost(0.43), "$0.43");
  assert.equal(maskKey("sk-ant-abcdefgh9f2a"), "sk-....9f2a");
  assert.equal(maskKey("short"), "....");
  assert.equal(estimateTokens("a".repeat(8001)), 2001);
});

test("parseDisagreeOutput: reads the three sections, forgiving about format", () => {
  const reply = `## They agree on
- Canberra is the capital
- It is in the ACT

**They disagree on:**
1. Population: A says 460k, C says 430k

### Worth double-checking
Nothing important.`;
  assert.deepEqual(parseDisagreeOutput(reply), {
    agree: ["Canberra is the capital", "It is in the ACT"],
    differ: ["Population: A says 460k, C says 430k"],
    check: [],
  });
  assert.deepEqual(parseDisagreeOutput("random text"), { agree: [], differ: [], check: [] });
});

test("pickJudgeModel: never defaults to a paid cloud model", () => {
  const models = [
    { id: "ollama:qwen3:8b", kind: "local" },
    { id: "ollama:llama3.2:3b", kind: "local" },
    { id: "claude-haiku-5-5", kind: "cloud" },
  ];
  // No earlier pick: a free local model, preferring one that answered.
  assert.equal(pickJudgeModel(models, null), "ollama:qwen3:8b");
  assert.equal(pickJudgeModel(models, null, ["ollama:llama3.2:3b"]), "ollama:llama3.2:3b");
  // The user's own earlier pick wins, even a cloud one.
  assert.equal(pickJudgeModel(models, "claude-haiku-5-5"), "claude-haiku-5-5");
  // A saved pick that can't answer now (e.g. private mode) is ignored.
  const priv = models.map((m) => (m.kind === "cloud" ? { ...m, disabled: true } : m));
  assert.equal(pickJudgeModel(priv, "claude-haiku-5-5"), "ollama:qwen3:8b");
  // Only cloud models and no pick: wait for the user.
  assert.equal(pickJudgeModel([{ id: "claude-haiku-5-5", kind: "cloud" }], null), null);
  assert.equal(pickJudgeModel([], null), null);
});

test("listPickerModels: private mode disables cloud, hidden models are left out", () => {
  const local = [{ name: "qwen3:8b", canThink: true }];
  const keys = { claude: "k" };
  const priv = listPickerModels(local, { privateMode: true }, keys);
  assert.equal(priv.find((m) => m.id === "claude-haiku-5-5").disabled, true);
  assert.equal(priv.find((m) => m.id === "claude-haiku-5-5").disabledReason, "Turn off private mode to use");
  assert.equal(priv[0].canThink, true);
  const hidden = listPickerModels(local, { hiddenModels: ["ollama:qwen3:8b"] }, {});
  assert.deepEqual(hidden, []);
  assert.equal(listPickerModels(local, { hiddenModels: ["ollama:qwen3:8b"] }, {}, { includeHidden: true }).length, 1);
});

test("wizardChoices: suggestion first, too-big models disabled", () => {
  const small = wizardChoices(7.8);
  assert.equal(small[0].suggested, true);
  assert.equal(small[0].name, "qwen3:4b");
  assert.equal(small[2].name, "qwen3:8b");
  assert.equal(small[2].disabled, true);
  assert.equal(small[2].disabledReason, "Needs 16 GB memory");
  const tiny = wizardChoices(4);
  assert.deepEqual(tiny.map((c) => c.disabled), [false, false, true]);
  const unknown = wizardChoices(null);
  assert.ok(unknown.every((c) => !c.disabled));
});

test("pull progress adds up all download parts", () => {
  const layers = new Map();
  addPullProgress(layers, { status: "pulling a", digest: "a", total: 1e9, completed: 5e8 });
  const p = addPullProgress(layers, { status: "pulling b", digest: "b", total: 1e9, completed: 0 });
  assert.deepEqual(p, { status: "pulling b", completed: 5e8, total: 2e9 });
  assert.equal(addPullProgress(layers, { status: "verifying" }).completed, 5e8);
  assert.equal(formatPullProgress(1.2e9, 2e9, 180_000), "1.2 of 2.0 GB, about 2 min left");
  assert.equal(formatPullProgress(1.9e9, 2e9, 30_000), "1.9 of 2.0 GB, less than a minute left");
  assert.equal(formatPullProgress(0, 2e9, 0), "0.0 of 2.0 GB");
});

test("scoreboard: a model tested against itself counts one round; vote totals", () => {
  const votes = [
    { models: ["m", "m"], winner: "m" },
    { models: ["m", "n"], winner: null },
  ];
  assert.deepEqual(computeScoreboard(votes), [
    { modelId: "m", wins: 1, rounds: 2 },
    { modelId: "n", wins: 0, rounds: 1 },
  ]);
  assert.deepEqual(voteTotals(votes), { total: 2, ties: 1 });
});
