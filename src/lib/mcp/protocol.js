// protocol.js – the MCP message shapes (Model Context Protocol, version 2026-07-28).
// Pure functions only, so they're tested. The connections live in mcp/servers.js.
//
// In this version there's no handshake: every request carries the protocol version
// and what the client can do in `_meta`, and `server/discover` says what a server offers.
// Older servers (before 2026-07-28) still need the old `initialize` step; see servers.js.

export const PROTOCOL = "2026-07-28";
export const LEGACY_PROTOCOL = "2025-06-18";
export const CLIENT_INFO = { name: "Roundtable", version: "1.0" };

/** One JSON-RPC request with the `_meta` every 2026-07-28 request must carry. */
export function request(id, method, params = {}, { legacy = false } = {}) {
  if (legacy) return { jsonrpc: "2.0", id, method, params };
  return {
    jsonrpc: "2.0",
    id,
    method,
    params: {
      ...params,
      _meta: {
        ...(params._meta ?? {}),
        "io.modelcontextprotocol/protocolVersion": PROTOCOL,
        "io.modelcontextprotocol/clientInfo": CLIENT_INFO,
        // We can answer a server's mid-call questions (multi round-trip requests).
        "io.modelcontextprotocol/clientCapabilities": { elicitation: {} },
      },
    },
  };
}

/** The HTTP headers for one request (Streamable HTTP in 2026-07-28). */
export function httpHeaders(msg, { legacy = false, sessionId = null, token = "" } = {}) {
  const h = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (token) h.Authorization = `Bearer ${token}`;
  if (legacy) {
    h["MCP-Protocol-Version"] = LEGACY_PROTOCOL;
    if (sessionId) h["Mcp-Session-Id"] = sessionId;
    return h;
  }
  h["MCP-Protocol-Version"] = PROTOCOL;
  if (msg.method) h["Mcp-Method"] = msg.method;
  const name = msg.params?.name ?? msg.params?.uri;
  if (name && ["tools/call", "prompts/get", "resources/read"].includes(msg.method)) {
    h["Mcp-Name"] = /^[\x20-\x7e]*$/.test(name) ? name : `=?base64?${btoa(unescape(encodeURIComponent(name)))}?=`;
  }
  return h;
}

/**
 * Pull the JSON-RPC answer for `id` out of an HTTP body, which is either plain JSON
 * or a server-sent event stream ("data: {...}" lines; progress notes may come first).
 */
export function answerFrom(body, contentType, id) {
  if (!/event-stream/i.test(contentType ?? "")) {
    const msg = body ? JSON.parse(body) : null;
    return Array.isArray(msg) ? msg.find((m) => m.id === id) ?? null : msg;
  }
  let found = null;
  for (const block of String(body).split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!data) continue;
    try {
      const msg = JSON.parse(data);
      if (msg.id === id && ("result" in msg || "error" in msg)) found = msg;
    } catch {
      /* not JSON: skip */
    }
  }
  return found;
}

/**
 * Pure: feed one line of a server-sent event stream. Returns the finished event's
 * data text at the blank line that ends it, or null while an event is still coming.
 * `buf` keeps the event's "data:" lines between calls; start with { data: [] }.
 */
export function sseLine(buf, line) {
  if (line === "") {
    const data = buf.data.join("\n");
    buf.data = [];
    return data || null;
  }
  if (line.startsWith("data:")) buf.data.push(line.slice(5).trimStart());
  return null;
}

/**
 * Pure: our answer when a server asks US something (a message with a method AND an id).
 * "ping" gets an empty result, as the protocol asks; anything else we don't offer gets
 * "method not found", so the server never waits forever. null for answers and notifications.
 */
export function replyTo(msg) {
  if (!msg || typeof msg.method !== "string" || msg.id == null || "result" in msg || "error" in msg) return null;
  if (msg.method === "ping") return { jsonrpc: "2.0", id: msg.id, result: {} };
  return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Roundtable doesn't support ${msg.method}.` } };
}

// JSON-RPC codes an older server gives for a method it doesn't know yet or a call it can't take
// before `initialize` (-32000 is "Server not initialized" in the 2025 SDKs), and HTTP answers
// an older Streamable HTTP server gives a request without its session.
const LEGACY_RPC = new Set([-32601, -32600, -32602, -32000]);
const LEGACY_HTTP = new Set([400, 404, 405, 406]);

/**
 * Does this error mean "an old server that doesn't know 2026-07-28"? (Then use `initialize`.)
 * Only protocol and version refusals count. A wrong key (401/403), a server error (5xx), no
 * connection or no answer in time are real problems: trying the old handshake wouldn't help,
 * and would hide the real reason from the person.
 */
export function looksLegacy(error) {
  if (!error) return false;
  // Modern servers answer with these when only the version is wrong; that's not legacy.
  if (error.code === -32022 || error.code === -32020) return false;
  if (LEGACY_RPC.has(error.code) || LEGACY_HTTP.has(error.code)) return true;
  return /initiali[sz]|protocol version|session|method not found|unknown method/i.test(String(error.message ?? ""));
}

/** A tool result as plain text for the AI (text parts, a note for pictures and files). */
export function resultText(result) {
  if (!result) return "(no result)";
  const parts = (result.content ?? []).map((c) => {
    if (c.type === "text") return c.text;
    if (c.type === "image") return "[a picture]";
    if (c.type === "audio") return "[audio]";
    if (c.type === "resource_link") return `[link: ${c.uri}]`;
    if (c.type === "resource") return c.resource?.text ?? `[file: ${c.resource?.uri ?? ""}]`;
    return "";
  });
  if (!parts.length && result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent));
  const text = parts.filter(Boolean).join("\n").trim() || "(empty result)";
  return result.isError ? `The tool reported an error: ${text}` : text;
}

/** Pictures in a tool result (for the canvas): [{ mimeType, data }] */
export function resultImages(result) {
  return (result?.content ?? []).filter((c) => c.type === "image" && c.data).map((c) => ({ mimeType: c.mimeType ?? "image/png", data: c.data }));
}

/** Split a typed command line into a program and its arguments ("npx -y pkg" -> npx, ["-y","pkg"]). Quotes keep spaces. */
export function splitCommand(line) {
  const parts = String(line ?? "").match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  const clean = parts.map((p) => p.replace(/^["']|["']$/g, ""));
  return { command: clean[0] ?? "", args: clean.slice(1) };
}

/**
 * The tools part of an AI's instructions: what's available and how to ask for one.
 * Roundtable uses a text block (like its file blocks) so every AI can use tools,
 * including ones without native tool calling.
 */
export const TOOLS_PROMPT_CHARS = 6000; // about 1,500 tokens at most, added to each question while tools are on

/** Pure: one argument's type in short form: string, number, "stl"|"png", string[], object. */
function typeText(schema = {}) {
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum.slice(0, 8).map((v) => JSON.stringify(v)).join("|");
  if (Array.isArray(schema.anyOf ?? schema.oneOf)) return [...new Set((schema.anyOf ?? schema.oneOf).map(typeText))].join("|");
  const type = Array.isArray(schema.type) ? schema.type.filter((t) => t !== "null").join("|") : schema.type;
  if (type === "array") return `${typeText(schema.items)}[]`;
  if (type === "integer") return "number";
  return type || "any";
}

/**
 * Pure: a tool's arguments as one short line instead of its whole JSON schema, e.g.
 * {path: string, format?: "stl"|"png"}  (? = may be left out). About a third of the tokens,
 * and never cut off part-way through like a sliced schema would be.
 */
export function argsSignature(schema) {
  const props = Object.entries(schema?.properties ?? {});
  if (!props.length) return "{}";
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const shown = props.slice(0, 20).map(([name, s]) => `${name}${required.has(name) ? "" : "?"}: ${typeText(s)}`);
  if (props.length > 20) shown.push(`...${props.length - 20} more`);
  return `{${shown.join(", ")}}`;
}

export function toolsPrompt(tools) {
  if (!tools.length) return "";
  const lines = [];
  let used = 0;
  for (const t of tools) {
    const line = `- ${t.server}.${t.name}: ${(t.description ?? "").replace(/\s+/g, " ").slice(0, 200)}\n  arguments: ${argsSignature(t.inputSchema)}`;
    if (used + line.length > TOOLS_PROMPT_CHARS) {
      lines.push(`- (${tools.length - lines.length} more tools not listed to save cost: limit a server to certain projects in Settings > Tools)`);
      break;
    }
    lines.push(line);
    used += line.length;
  }
  const list = lines.join("\n");
  return [
    "You can use these tools. To use one, write exactly one block and then stop writing:",
    '<rt-tool name="server.tool">{"argument": "value"}</rt-tool>',
    "The person approves each use. You'll then get the result and can continue. Use a tool only when it helps; never invent results.",
    "Each tool's arguments are shown as {name: type}; a name ending in ? may be left out.",
    "",
    list,
  ].join("\n");
}

/** The first tool request in an AI's answer: { name, server, tool, args, before } or null. Bad JSON gives { error }. */
export function takeToolCall(answer) {
  const m = /<rt-tool\s+name="([^".]+)\.([^"]+)"\s*>([\s\S]*?)<\/rt-tool>/.exec(answer ?? "");
  if (!m) return null;
  const before = answer.slice(0, m.index).trim();
  try {
    const args = m[3].trim() ? JSON.parse(m[3]) : {};
    return { server: m[1], tool: m[2], name: `${m[1]}.${m[2]}`, args, before };
  } catch {
    return { server: m[1], tool: m[2], name: `${m[1]}.${m[2]}`, error: "The arguments weren't valid JSON.", before };
  }
}
