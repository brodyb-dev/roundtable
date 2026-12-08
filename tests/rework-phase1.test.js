// Rework phase 1: removals keep every old store, keys move to a locked store
// safely, and starter agents get their roles.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { KEYS, get, set } from "../src/lib/storage.js";
import { loadKeysWith, saveKeysWith, PLAIN_KEY, LOCKED_KEY, UNLOCK_FAILED } from "../src/lib/secrets.js";
import { addRoles, roleOf, BUILDER_PRESET, DEFAULT_PERSONAS } from "../src/lib/personas.js";

// ---------- No data is dropped ----------

test("every store from before the rework is still allowed (nothing is dropped)", () => {
  const before = ["settings", "apiKeys", "chats", "votes", "costs", "cache", "insights", "personas", "notes", "prompts", "reviews", "planUsage", "discussionPrefs", "compares"];
  for (const key of before) assert.ok(KEYS.includes(key), `${key} must stay in KEYS`);
  assert.ok(KEYS.includes(LOCKED_KEY));
});

// ---------- Locked keys ----------

/** A fake store plus a fake lock (reverses the text and tags it), like Rust would. */
function fakeIo(initial = {}, { brokenUnlock = false } = {}) {
  const data = new Map(Object.entries(structuredClone(initial)));
  return {
    data,
    get: async (k, fallback = null) => (data.has(k) ? structuredClone(data.get(k)) : fallback),
    set: async (k, v) => void data.set(k, structuredClone(v)),
    remove: async (k) => void data.delete(k),
    lock: async (text) => `x1:${[...text].reverse().join("")}`,
    unlock: async (locked) => {
      if (brokenUnlock || !locked.startsWith("x1:")) throw new Error("can't unlock");
      return [...locked.slice(3)].reverse().join("");
    },
  };
}

const KEYS_PLAIN = { claude: "sk-ant-test-1234567890abcdef", deepseek: "sk-test-abcdef1234567890" };

test("keys: first start locks plain keys and keeps the plain copy as a backup", async () => {
  const io = fakeIo({ [PLAIN_KEY]: KEYS_PLAIN });
  const { keys, notice } = await loadKeysWith(io);
  assert.deepEqual(keys, KEYS_PLAIN);
  assert.equal(notice, null);
  assert.ok(io.data.has(LOCKED_KEY));
  assert.ok(!io.data.get(LOCKED_KEY).includes("sk-ant"), "the locked text must not show the key");
  assert.deepEqual(io.data.get(PLAIN_KEY), KEYS_PLAIN, "backup kept until the next start");
});

test("keys: the next start unlocks them and deletes the plain backup", async () => {
  const io = fakeIo({ [PLAIN_KEY]: KEYS_PLAIN });
  await loadKeysWith(io); // first start
  const { keys } = await loadKeysWith(io); // second start
  assert.deepEqual(keys, KEYS_PLAIN);
  assert.equal(io.data.has(PLAIN_KEY), false);
});

test("keys: saving writes only the locked store", async () => {
  const io = fakeIo();
  await saveKeysWith({ groq: "gsk_1234567890abcdefghij" }, io);
  assert.equal(io.data.has(PLAIN_KEY), false);
  assert.deepEqual((await loadKeysWith(io)).keys, { groq: "gsk_1234567890abcdefghij" });
});

test("keys: if locking fails the plain keys are kept and still work", async () => {
  const io = fakeIo({ [PLAIN_KEY]: KEYS_PLAIN }, { brokenUnlock: true });
  const { keys } = await loadKeysWith(io);
  assert.deepEqual(keys, KEYS_PLAIN);
  assert.equal(io.data.has(LOCKED_KEY), false);
  assert.deepEqual(io.data.get(PLAIN_KEY), KEYS_PLAIN);
});

test("keys: locked keys from another PC give a plain-English message, not a crash", async () => {
  const io = fakeIo({ [LOCKED_KEY]: "d1:somethingelse" });
  const { keys, notice } = await loadKeysWith(io);
  assert.deepEqual(keys, {});
  assert.equal(notice, UNLOCK_FAILED);
});

test("keys: newer plain keys written by an older build win, and aren't deleted before they're locked", async () => {
  const io = fakeIo({ [PLAIN_KEY]: KEYS_PLAIN });
  await loadKeysWith(io); // locked
  await loadKeysWith(io); // backup deleted
  const newer = { ...KEYS_PLAIN, groq: "gsk_newkey_1234567890abcd" };
  await io.set(PLAIN_KEY, newer); // an older Roundtable saved keys the old way
  assert.deepEqual((await loadKeysWith(io)).keys, newer);
  assert.deepEqual(io.data.get(PLAIN_KEY), newer, "kept until the lock is confirmed");
  assert.deepEqual((await loadKeysWith(io)).keys, newer);
  assert.equal(io.data.has(PLAIN_KEY), false);
});

test("keys: an unlock failure with a plain backup that can't be locked still returns the keys", async () => {
  const io = fakeIo({ [LOCKED_KEY]: "d1:fromAnotherPc", [PLAIN_KEY]: KEYS_PLAIN }, { brokenUnlock: true });
  const { keys, notice } = await loadKeysWith(io);
  assert.deepEqual(keys, KEYS_PLAIN);
  assert.equal(notice, null);
  assert.deepEqual(io.data.get(PLAIN_KEY), KEYS_PLAIN);
});

test("keys: no keys at all is fine", async () => {
  assert.deepEqual(await loadKeysWith(fakeIo()), { keys: {}, notice: null });
});

// ---------- Roles ----------

test("roles: starter agents get their role and the Builder is added once", () => {
  const out = addRoles(DEFAULT_PERSONAS);
  const byId = Object.fromEntries(out.map((p) => [p.id, p]));
  assert.equal(byId.manager.role, "lead");
  assert.equal(byId.reviewer.role, "reviewer");
  assert.equal(byId.researcher.role, "researcher");
  assert.equal(byId.builder.role, "builder");
  assert.equal(roleOf(byId.editor), "custom");
  assert.equal(out.length, DEFAULT_PERSONAS.length + 1);
  assert.equal(addRoles(out).length, out.length, "running it again adds nothing");
});

test("roles: nothing the person edited is renamed or removed", () => {
  const mine = [{ id: "manager", name: "Boss", instructions: "mine", manager: true }, { id: "x", name: "My agent", instructions: "hi" }];
  const out = addRoles(mine);
  assert.equal(out[0].name, "Boss");
  assert.equal(out[0].instructions, "mine");
  assert.deepEqual(out[1], { id: "x", name: "My agent", instructions: "hi" });
  assert.equal(out.at(-1).id, BUILDER_PRESET.id);
});

// ---------- Removed screens and emoji ----------

function filesIn(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? filesIn(full) : [full];
  });
}

test("removed screens can't be reached: no Blind test, Scoreboard or Pick the best in the code", () => {
  for (const file of filesIn("src").filter((f) => /\.(js|html)$/.test(f)).concat(["index.html"])) {
    const text = readFileSync(file, "utf8");
    for (const gone of ["blindView", "scoreboard.js", "pickBest", "rankPicker", "Clear votes", 'setMode("blind")', 'setMode("scoreboard")']) {
      assert.ok(!text.includes(gone), `${file} still mentions ${gone}`);
    }
  }
});

test("emoji scan: no emoji or pictographs in src/, docs/, README, ROADMAP or CLAUDE.md (rework rule)", () => {
  // Emoji and pictograph ranges, including medals, plus the variation selector that turns symbols into emoji.
  const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
  const files = [
    ...filesIn("src").filter((f) => /\.(js|css|html)$/.test(f)),
    ...filesIn("docs").filter((f) => /\.md$/.test(f)),
    "index.html",
    "README.md",
    "ROADMAP.md",
    "CLAUDE.md",
  ].filter((f) => existsSync(f)); // ROADMAP.md is local-only, not in the repo
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n");
    lines.forEach((line, i) => assert.ok(!EMOJI.test(line), `${file}:${i + 1} has an emoji: ${line.trim().slice(0, 80)}`));
  }
});

// ---------- Opening an old profile ----------

test("an old profile (every store filled) opens with no data lost", async () => {
  const { loadState, state } = await import("../src/state.js");
  const old = {
    settings: { theme: "dark", blindModelIds: ["a", "b"], compareModelIds: ["a"], experiments: { cache: true }, wizardDone: true },
    apiKeys: { claude: "sk-ant-old-profile-000000" },
    chats: [{ id: "c1", title: "Hi", updatedAt: "2026-11-01T00:00:00Z" }],
    "chat:c1": [{ role: "user", content: "Hi" }],
    votes: [{ models: ["a", "b"], winner: "a" }, { type: "pick", qid: "q1", category: "best", modelId: "a" }],
    costs: [{ modelId: "a", costUsd: 0.01 }],
    cache: [{ q: "x" }],
    insights: [{ id: "i1", text: "pinned" }],
    notes: [{ id: "n1", text: "a note" }],
    prompts: [{ id: "p1", text: "a prompt" }],
    reviews: [{ msgId: "m1", modelId: "a", review: "accept" }],
    planUsage: { claude: 10 },
    discussionPrefs: { rounds: 2 },
    compares: [{ id: "k1", title: "Q" }],
    "compare:k1": { prompt: "Q", runs: [{ modelId: "a", picks: ["best"] }] },
  };
  for (const [key, value] of Object.entries(old)) await set(key, value);
  await loadState();
  for (const [key, value] of Object.entries(old)) {
    if (key === "settings" || key === "chats") continue; // these gain new fields; checked below
    assert.deepEqual(await get(key), value, `${key} must be unchanged`);
  }
  const settings = await get("settings");
  assert.deepEqual(settings.blindModelIds, ["a", "b"], "old settings fields are kept");
  assert.deepEqual(settings.compareModelIds, ["a"]);
  assert.equal(settings.rolesAdded, true);
  assert.equal((await get("chats"))[0].id, "c1");
  assert.deepEqual(state.apiKeys, old.apiKeys);
  assert.ok(state.personas.some((p) => p.id === "builder"));
});
