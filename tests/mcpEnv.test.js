// Settings > Tools: the optional "Key for the program" (NAME=value) for a local tool server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseEnvLine, envFor, envKeyName, envLabel } from "../src/lib/mcp/servers.js";
import { saveKeysWith, loadKeysWith } from "../src/lib/secrets.js";

const FAKE = "test-value-not-a-real-key-123";

test("parseEnvLine reads NAME=value; blank means no key", () => {
  assert.deepEqual(parseEnvLine(`MESHY_API_KEY=${FAKE}`), { env: { MESHY_API_KEY: FAKE }, error: "" });
  assert.deepEqual(parseEnvLine(`  MESHY_API_KEY = ${FAKE}  `), { env: { MESHY_API_KEY: FAKE }, error: "" }, "spaces around are trimmed");
  assert.deepEqual(parseEnvLine("TOKEN=abc=def"), { env: { TOKEN: "abc=def" }, error: "" }, "split at the first =");
  assert.deepEqual(parseEnvLine(""), { env: {}, error: "" });
  assert.deepEqual(parseEnvLine(null), { env: {}, error: "" });
  assert.deepEqual(parseEnvLine(`KEY="${FAKE}"`).env, { KEY: FAKE }, "one pair of quotes is taken off");
  assert.deepEqual(parseEnvLine("KEY='abc'").env, { KEY: "abc" });
  assert.deepEqual(parseEnvLine(`KEY="abc'`).env, { KEY: `"abc'` }, "quotes that don't match stay");
});

test("envLabel shows which name is saved, never the value", () => {
  assert.equal(envLabel(`MESHY_API_KEY=${FAKE}`), "MESHY_API_KEY=••••");
  assert.equal(envLabel(""), "");
  assert.equal(envLabel("broken"), "");
});

test("parseEnvLine refuses bad input with a next step, and never repeats the value", () => {
  for (const bad of [FAKE, `=${FAKE}`, "NAME=", `MY KEY=${FAKE}`, `1KEY=${FAKE}`, `PATH=${FAKE}`, `path=${FAKE}`, `WINDIR=${FAKE}`, `UserProfile=${FAKE}`, `LOCALAPPDATA=${FAKE}`]) {
    const { env, error } = parseEnvLine(bad);
    assert.deepEqual(env, {}, bad);
    assert.ok(error.length > 0, `${bad} gives an error`);
    assert.ok(!error.includes(FAKE), `the message for "${bad}" doesn't show the value`);
  }
  assert.match(parseEnvLine(FAKE).error, /NAME=value/);
  assert.match(parseEnvLine(`PATH=${FAKE}`).error, /set by Windows/);
});

test("envFor adds the saved key to the server's environment, only for that server", () => {
  const server = { id: "s1", env: { LOG_LEVEL: "info" } };
  const keys = { [envKeyName("s1")]: `MESHY_API_KEY=${FAKE}`, [envKeyName("s2")]: "OTHER=x", "mcp:s1": "token" };
  assert.deepEqual(envFor(server, keys), { LOG_LEVEL: "info", MESHY_API_KEY: FAKE });
  assert.deepEqual(envFor({ id: "s3" }, keys), {}, "no key saved: nothing added");
  assert.deepEqual(envFor({ id: "s1" }, { [envKeyName("s1")]: "broken" }), {}, "an unreadable saved key adds nothing");
  assert.deepEqual(envFor({ id: "s1" }), {});
});

test("the program key is saved locked with the API keys and comes back after a restart", async () => {
  // Fake storage and a fake lock (the real one is Windows DPAPI in Rust).
  const store = new Map();
  const io = {
    get: async (k, d) => (store.has(k) ? store.get(k) : d),
    set: async (k, v) => store.set(k, v),
    remove: async (k) => store.delete(k),
    lock: async (text) => `locked:${Buffer.from(text).toString("base64")}`,
    unlock: async (locked) => Buffer.from(String(locked).slice(7), "base64").toString(),
  };
  const keys = { anthropic: "abc", [envKeyName("s1")]: `MESHY_API_KEY=${FAKE}` };
  await saveKeysWith(keys, io);
  assert.ok(!JSON.stringify([...store.values()]).includes(FAKE), "nothing is saved as plain text");
  const { keys: back } = await loadKeysWith(io);
  assert.deepEqual(envFor({ id: "s1" }, back), { MESHY_API_KEY: FAKE });
});
