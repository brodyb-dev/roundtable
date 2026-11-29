import { test } from "node:test";
import assert from "node:assert/strict";
import { request, httpHeaders, answerFrom, looksLegacy, resultText, splitCommand, takeToolCall, toolsPrompt } from "../src/lib/mcp/protocol.js";
import { serversFor, serverHandle } from "../src/lib/mcp/servers.js";

test("every 2026-07-28 request carries _meta with version, client info and capabilities", () => {
  const r = request(1, "tools/list");
  assert.equal(r.params._meta["io.modelcontextprotocol/protocolVersion"], "2026-07-28");
  assert.deepEqual(r.params._meta["io.modelcontextprotocol/clientInfo"].name, "Roundtable");
  assert.ok(r.params._meta["io.modelcontextprotocol/clientCapabilities"]);
  assert.equal(request(2, "initialize", { a: 1 }, { legacy: true }).params._meta, undefined);
});

test("HTTP headers name the method and the tool", () => {
  const h = httpHeaders(request(3, "tools/call", { name: "get_weather", arguments: {} }), { token: "t" });
  assert.equal(h["Mcp-Method"], "tools/call");
  assert.equal(h["Mcp-Name"], "get_weather");
  assert.equal(h["MCP-Protocol-Version"], "2026-07-28");
  assert.equal(h.Authorization, "Bearer t");
  assert.match(h.Accept, /application\/json/);
  assert.match(h.Accept, /text\/event-stream/);
});

test("answers come from plain JSON or an event stream", () => {
  assert.deepEqual(answerFrom('{"jsonrpc":"2.0","id":4,"result":{"ok":1}}', "application/json", 4).result, { ok: 1 });
  const sse = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\ndata: {"jsonrpc":"2.0","id":5,"result":{"tools":[]}}\n\n';
  assert.deepEqual(answerFrom(sse, "text/event-stream", 5).result, { tools: [] });
});

test("version errors are modern; other errors mean an older server", () => {
  assert.equal(looksLegacy({ code: -32022 }), false);
  assert.equal(looksLegacy({ code: -32601 }), true);
});

test("tool results become plain text; errors say so", () => {
  assert.equal(resultText({ content: [{ type: "text", text: "sunny" }, { type: "image", data: "x" }] }), "sunny\n[a picture]");
  assert.match(resultText({ content: [{ type: "text", text: "nope" }], isError: true }), /^The tool reported an error/);
  assert.equal(resultText({ content: [], structuredContent: { t: 1 } }), '{"t":1}');
});

test("command lines split with quotes", () => {
  assert.deepEqual(splitCommand('npx -y pkg "C:\My Docs"'), { command: "npx", args: ["-y", "pkg", "C:\My Docs"] });
});

test("an AI's tool request is found, with bad JSON reported", () => {
  const c = takeToolCall('Let me look.\n<rt-tool name="github.search">{"q":"bug"}</rt-tool> trailing');
  assert.deepEqual([c.server, c.tool, c.args, c.before], ["github", "search", { q: "bug" }, "Let me look."]);
  assert.ok(takeToolCall('<rt-tool name="a.b">{oops</rt-tool>').error);
  assert.equal(takeToolCall("no tools here"), null);
  assert.match(toolsPrompt([{ server: "fs", name: "read", description: "Read a file", inputSchema: { type: "object" } }]), /fs\.read: Read a file/);
});

test("servers apply to every chat, or only to their projects", () => {
  const all = [{ name: "GitHub", on: true, projects: [] }, { name: "Files", on: true, projects: ["Garden"] }, { name: "Off", on: false }];
  assert.deepEqual(serversFor(all, null).map((s) => s.name), ["GitHub"]);
  assert.deepEqual(serversFor(all, "Garden").map((s) => s.name), ["GitHub", "Files"]);
  assert.equal(serverHandle({ name: "GitHub tools!" }), "github_tools");
});

test("a Team run pauses at its spending limit", async () => {
  const { runLimitReached, stepPrompt } = await import("../src/lib/orchestrator.js");
  assert.equal(runLimitReached(0.5, 1), null);
  assert.match(runLimitReached(1.2, 1), /This run has spent \$1\.20/);
  assert.equal(runLimitReached(50, 0), null); // 0 = no limit
  assert.match(stepPrompt("Goal", { task: "Find facts" }, []), /Never reply to the person directly/);
});

test("Team Continue after the spending limit allows one more limit's worth; a new plan starts over", async () => {
  const { nextExtraLimit, resetForReplan } = await import("../src/lib/orchestrator.js");
  assert.equal(nextExtraLimit({ steps: [{ limitPaused: true }] }, 1), 1, "a paused step: one more limit");
  assert.equal(nextExtraLimit({ steps: [], finalLimitPaused: true, extraLimit: 1 }, 1), 2, "paused again before the final answer");
  assert.equal(nextExtraLimit({ steps: [{}], extraLimit: 1 }, 1), 1, "not paused: unchanged");
  assert.equal(nextExtraLimit({ steps: [{ limitPaused: true }] }, 0), 0, "no limit set: nothing extra");
  const reset = resetForReplan();
  assert.ok("extraLimit" in reset && reset.extraLimit === undefined && reset.finalLimitPaused === undefined);
});
