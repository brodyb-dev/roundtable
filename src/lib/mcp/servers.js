// servers.js – connections to MCP tool servers (Settings > Tools).
//
// A server is saved in settings.mcpServers as
//   { id, name, kind: "http" | "stdio", url?, command?, on, projects: [], roles?: [], env?: {} }
// `roles` empty = every seat; otherwise only agents with those roles get its tools.
// `env`: plain program settings (like PRINTER_HOST=octopi.local), never secrets.
// The access token (if any) is saved with the API keys as "mcp:<id>"; a local
// program's key (NAME=value, optional) as "mcpenv:<id>".
// `projects` empty = every chat; otherwise only chats/projects with those names.
// Local ("stdio") servers start only when first used (no cost at startup) and
// stop when Roundtable closes. Each tool use is approved by the person (chat side).

import { isTauri, httpFetch } from "../http.js";
import { request, httpHeaders, answerFrom, looksLegacy, splitCommand, sseLine, replyTo } from "./protocol.js";
import { splitLines } from "../stream.js";
import { state } from "../../state.js";

/**
 * Ready-made local servers for making things beyond web pages (Settings > Tools > Ready-made).
 * Picking one only fills in the Add form; nothing is added or started until the person presses Add.
 * Package names checked 2026-11-30 on PyPI and npm. `needs` says what must be installed first.
 */
export const MCP_PRESETS = [
  { id: "openscad", name: "OpenSCAD (3D printing)", command: "uvx openscad-mcp", needs: "uv (Python) and OpenSCAD from openscad.org", what: "Render .scad models to pictures and export STL files for 3D printing." },
  { id: "freecad", name: "FreeCAD (CAD)", command: "uvx freecad-mcp --only-text-feedback", needs: "uv (Python), FreeCAD, and the FreeCAD MCP addon running inside FreeCAD", what: "Make and change parts in FreeCAD. It can also run Python code inside FreeCAD." },
  { id: "excel", name: "Excel files", command: "npx --yes @negokaz/excel-mcp-server", needs: "Node.js 20 or newer", what: "Read and write .xlsx spreadsheets: sheets, values and formulas." },
  { id: "word", name: "Word documents", command: "uvx --from office-word-mcp-server word_mcp_server", needs: "uv (Python)", what: "Create and edit .docx documents: headings, tables and formatting." },
  // 3D printers on your network (mcp-3d-printer-server 1.2.81 on npm, checked 2026-11-30; one
  // package for both, PRINTER_TYPE picks which). The printer's address goes in "Program settings",
  // its API key in "Key for the program" (API_KEY=..., locked with your keys). Starting, heating or
  // moving the printer always asks you first (printGate in workspace/gates.js).
  {
    id: "octoprint",
    name: "OctoPrint (3D printer)",
    command: "npx --yes mcp-3d-printer-server@1.2.81",
    env: { PRINTER_TYPE: "octoprint", PRINTER_HOST: "octopi.local", PRINTER_PORT: "80" },
    needs: "Node.js 20 or newer, and OctoPrint running on your network (its API key from OctoPrint > Settings > API)",
    what: "See the printer's status, upload G-code and, only after you say yes each time, start a print or heat the printer.",
  },
  {
    id: "moonraker",
    name: "Klipper / Moonraker (3D printer)",
    command: "npx --yes mcp-3d-printer-server@1.2.81",
    env: { PRINTER_TYPE: "klipper", PRINTER_HOST: "mainsailos.local", PRINTER_PORT: "7125" },
    needs: "Node.js 20 or newer, and Moonraker running on your network (Mainsail or Fluidd)",
    what: "See the printer's status, upload G-code and, only after you say yes each time, start a print or heat the printer.",
  },
];

/**
 * Pure: read "Program settings": one NAME=value per line (blank lines skipped).
 * These are plain settings like a printer's address, kept in the settings file, so the
 * Key field (locked) is for secrets. Returns the first problem in plain words, or "".
 * @returns {{ env: object, error: string }}
 */
export function parseEnvLines(text) {
  const env = {};
  for (const line of String(text ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    const one = parseEnvLine(line);
    if (one.error) return { env: {}, error: `Program settings: ${one.error}` };
    Object.assign(env, one.env);
  }
  return { env, error: "" };
}

/** Pure: a server's program settings as text for the form ("NAME=value" lines). */
export const envText = (env) =>
  Object.entries(env ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

/** A server's access token is kept with the API keys (locked on Windows), never in settings. */
const tokenOf = (server) => state.apiKeys?.[`mcp:${server.id}`] ?? "";

// ---------- "Key for the program" (local servers) ----------
// Some programs need a key in their environment, e.g. MESHY_API_KEY=... The person types it
// as NAME=value; it's saved with the API keys (locked on Windows) under "mcpenv:<id>" and
// handed to the program when it starts. The value is never logged or shown in messages.

/** Where a server's program key is kept in the API keys. */
export const envKeyName = (id) => `mcpenv:${id}`;

/** Names the program needs from Windows itself; replacing them would stop it from starting. */
const RESERVED = new Set(["PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA"]);
/** Names that make Node, Python or macOS load other code when a program starts (mirrors BLOCKED_ENV in src-tauri/src/mcp.rs). */
const BLOCKED_ENV = new Set(["NODE_OPTIONS", "NODE_PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONUSERBASE", "PYTHONEXECUTABLE"]);

/** Pure: why a tool server's environment variable name can't be used, or "" when it's allowed. */
export function envKeyProblem(name) {
  const upper = String(name ?? "").trim().toUpperCase();
  if (!/^[A-Z_][A-Z0-9_]*$/.test(upper)) return "That name can't be used: use letters, numbers and _ only, starting with a letter (for example MESHY_API_KEY).";
  if (RESERVED.has(upper)) return `${name} is set by Windows and can't be replaced. Use the name from the server's instructions.`;
  if (BLOCKED_ENV.has(upper) || upper.startsWith("DYLD_")) return `${name} can't be set for a tool server because it changes which code or libraries run. Remove it and use the setting name from the server's instructions.`;
  return "";
}

/**
 * Pure: read "NAME=value". Blank means no key.
 * @returns {{ env: object, error: string }}  error is "" when it's fine (it never repeats the value)
 */
export function parseEnvLine(text) {
  const line = String(text ?? "").trim();
  if (!line) return { env: {}, error: "" };
  const at = line.indexOf("="); // split at the FIRST "=": a key may itself contain "="
  const name = at > 0 ? line.slice(0, at).trim() : "";
  // NAME="abc" or NAME='abc': one pair of surrounding quotes is taken off, like in a .env file.
  // (["']) catches the opening quote; \1 means "the same quote again" at the end.
  const value = at > 0 ? line.slice(at + 1).trim().replace(/^(["'])(.*)\1$/, "$2") : "";
  if (!name || !value) return { env: {}, error: "Type the key as NAME=value, for example MESHY_API_KEY=your-key (the server's instructions say which name to use)." };
  const bad = envKeyProblem(name);
  if (bad) return { env: {}, error: bad };
  return { env: { [name]: value }, error: "" };
}

/** Pure: "NAME=••••" for a saved key, so the person sees which name is saved but not the value. */
export function envLabel(text) {
  const name = Object.keys(parseEnvLine(text).env)[0];
  return name ? `${name}=••••` : "";
}

/** Pure: the environment a local server starts with: its saved settings plus its program key. */
export function envFor(server, keys = {}) {
  return { ...(server?.env ?? {}), ...parseEnvLine(keys?.[envKeyName(server?.id)]).env };
}

const live = new Map(); // server id -> { legacy, sessionId, pending: Map, nextId, ready: Promise }
const toolCache = new Map(); // server id -> tools[]

const slug = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "tools";
/** The short name the AI uses for a server ("GitHub tools" -> "github_tools"). */
export const serverHandle = (server) => slug(server.name);

/**
 * Seat roles a server can be kept to (Settings > Tools > "Only for these seats").
 * "custom" is every other agent (one the person made).
 */
export const SEAT_SCOPES = [
  { role: "lead", label: "Lead" },
  { role: "builder", label: "Builder" },
  { role: "reviewer", label: "Reviewer" },
  { role: "researcher", label: "Researcher" },
  { role: "custom", label: "Other agents" },
];

/**
 * Servers that apply to a chat: on; for all projects or for this one; and for every seat or
 * for this seat's role. A server's `roles` empty (the default, and every server saved before
 * this setting) = every seat. Only the servers kept here have their tool lists sent to the AI,
 * so keeping a server to the seats that need it saves those tokens on every other seat's turn.
 * @param {object[]} all  settings.mcpServers
 * @param {string|null} [projectName]
 * @param {string|null} [role]  the answering agent's role ("builder"); null = a plain chat with
 *   no agent, which gets every server (seat scoping is about agents' seats)
 */
export function serversFor(all, projectName = null, role = null) {
  return (all ?? []).filter((s) => s.on && (!s.projects?.length || (projectName && s.projects.includes(projectName))) && (!s.roles?.length || !role || s.roles.includes(role)));
}

// ---------- local (stdio) ----------

async function startStdio(server, conn) {
  if (!isTauri()) throw new Error("Local tool servers work in the desktop app only.");
  const { invoke, Channel } = await import("@tauri-apps/api/core");
  const channel = new Channel();
  channel.onmessage = (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return; // not a message (some servers print other text)
    }
    if (msg.roundtable === "closed") {
      const why = msg.stderr ? ` It said: "${String(msg.stderr).slice(-300)}"` : "";
      const err = new Error(`${server.name} stopped.${why} Check the program in Settings > Tools, then press Test.`);
      for (const [, p] of conn.pending) p.reject(err);
      conn.pending.clear();
      conn.closed = err;
      if (live.get(server.id) === conn) live.delete(server.id); // never drop a newer connection
      return;
    }
    // The server asking US something (it has a method and an id): answer, so it never waits forever.
    const reply = replyTo(msg);
    if (reply) {
      invoke("mcp_send", { id: server.id, line: JSON.stringify(reply) }).catch(() => {});
      return;
    }
    const p = msg.id != null && conn.pending.get(msg.id);
    if (p && ("result" in msg || "error" in msg)) {
      conn.pending.delete(msg.id);
      p.resolve(msg);
    }
  };
  const { command, args } = splitCommand(server.command);
  await invoke("mcp_start", { id: server.id, command, args, env: envFor(server, state.apiKeys), onLine: channel });
  conn.send = (msg, timeoutMs) => {
    // A notification (no id) gets no answer: just send it.
    if (msg.id == null) return invoke("mcp_send", { id: server.id, line: JSON.stringify(msg) }).then(() => null);
    return new Promise((resolve, reject) => {
      // `timeout: true` lets connect() tell "no answer" (an older server may ignore new methods) from other errors.
      const timer = setTimeout(() => (conn.pending.delete(msg.id), reject(Object.assign(new Error(`${server.name} didn't answer in time.`), { timeout: true }))), timeoutMs);
      conn.pending.set(msg.id, { resolve: (m) => (clearTimeout(timer), resolve(m)), reject: (e) => (clearTimeout(timer), reject(e)) });
      invoke("mcp_send", { id: server.id, line: JSON.stringify(msg) }).catch(async (e) => {
        clearTimeout(timer);
        conn.pending.delete(msg.id);
        // The program may have just quit (a wrong path, a missing package): wait a moment for its own error.
        await new Promise((r) => setTimeout(r, 400));
        reject(conn.closed ?? new Error(String(e)));
      });
    });
  };
}

// ---------- remote (Streamable HTTP) ----------

async function startHttp(server, conn) {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("mcp_allow_url", { url: server.url }); // let the app reach this one address
  }
  conn.send = async (msg, timeoutMs = 60000) => {
    // A server that stops answering must never hang a chat: give up after the time limit.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    conn.inflight.add(ctrl); // so disconnect() can stop it
    try {
      let res;
      try {
        res = await httpFetch(server.url, { method: "POST", headers: httpHeaders(msg, { legacy: conn.legacy, sessionId: conn.sessionId, token: tokenOf(server) }), body: JSON.stringify(msg), signal: ctrl.signal });
      } catch (err) {
        if (conn.closed) throw conn.closed;
        throw new Error(ctrl.signal.aborted ? `${server.name} didn't answer in time. Check the address in Settings > Tools.` : `Couldn't reach ${server.name} (${err?.message ?? err}). Check the address and your internet connection.`);
      }
      const sid = res.headers.get("mcp-session-id");
      if (sid) conn.sessionId = sid;
      // Notifications and our own replies to the server (no method) get no answer back.
      if (res.status === 202 || msg.id == null || !msg.method) return null;
      if (res.status === 401 || res.status === 403) throw new Error(`${server.name} said the key or sign-in isn't right (error ${res.status}). Check the token in Settings > Tools.`);
      const type = res.headers.get("content-type");
      // The time limit also covers reading the answer.
      if (res.ok && res.body && /event-stream/i.test(type ?? "")) {
        // An event stream may stay open after our answer, so read it line by line and stop at the answer
        // (waiting for the whole stream to end would hang until the time limit).
        try {
          const answer = await readStreamAnswer(res, msg.id, (reply) => conn.send(reply, 10000).catch(() => {}));
          return answer ?? { error: { code: res.status, message: `No answer (error ${res.status}).` } };
        } catch {
          if (conn.closed) throw conn.closed;
          throw new Error(`${server.name} didn't finish answering in time. Try again, or check the server.`);
        }
      }
      let body;
      try {
        body = await res.text();
      } catch {
        if (conn.closed) throw conn.closed;
        throw new Error(`${server.name} didn't finish answering in time. Try again, or check the server.`);
      }
      if (!res.ok && !body) throw Object.assign(new Error(`${server.name} answered with error ${res.status}.`), { status: res.status });
      try {
        return answerFrom(body, type, msg.id) ?? { error: { code: res.status, message: `No answer (error ${res.status}).` } };
      } catch {
        return { error: { code: res.status, message: `Unreadable answer (error ${res.status}).` } };
      }
    } finally {
      clearTimeout(timer);
      conn.inflight.delete(ctrl);
    }
  };
}

/**
 * Read a server-sent event stream until the answer to request `id` arrives, then close it.
 * The server's own requests on the stream (like "ping") are answered with `sendReply`.
 * Returns the answer, or null if the stream ended without one.
 */
async function readStreamAnswer(res, id, sendReply) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const buf = { data: [] };
  let text = "";
  const take = (line) => {
    const data = sseLine(buf, line);
    if (!data) return null;
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return null; // not JSON: skip it
    }
    const reply = replyTo(msg);
    if (reply) sendReply(reply);
    return msg.id === id && ("result" in msg || "error" in msg) ? msg : null;
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      const { lines, rest } = splitLines(text);
      text = rest;
      for (const line of lines) {
        const found = take(line);
        if (found) return found;
      }
    }
    // The stream ended: the last event may have no blank line after it.
    for (const line of [...(text + decoder.decode()).split(/\r?\n/), ""]) {
      const found = take(line);
      if (found) return found;
    }
    return null;
  } finally {
    reader.cancel().catch(() => {}); // we have what we need: close the connection
  }
}

// ---------- shared ----------

async function rpc(conn, method, params, timeoutMs = 60000) {
  const msg = request(conn.nextId++, method, params, { legacy: conn.legacy });
  const res = await conn.send(msg, timeoutMs);
  if (res?.error) throw Object.assign(new Error(res.error.message || `The tool server refused (${res.error.code}).`), { rpc: res.error });
  return res?.result ?? null;
}

/** Connect (or reuse the connection). Tries 2026-07-28 first, then the older handshake. */
async function connect(server) {
  const have = live.get(server.id);
  if (have) return have.ready.then(() => have);
  const conn = { legacy: false, sessionId: null, pending: new Map(), inflight: new Set(), nextId: 1, info: null };
  live.set(server.id, conn);
  conn.ready = (async () => {
    if (server.kind === "stdio") await startStdio(server, conn);
    else await startHttp(server, conn);
    try {
      conn.info = await rpc(conn, "server/discover", {}, 15000);
    } catch (err) {
      // A local program that doesn't answer the new request at all may be an older server that
      // ignores unknown requests before `initialize`; a remote one that times out is just down.
      const older = looksLegacy(err.rpc ?? { code: err.status }) || (server.kind === "stdio" && err.timeout && !conn.closed);
      if (!older) throw err;
      // An older server: the 2025 handshake.
      conn.legacy = true;
      conn.info = await rpc(conn, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Roundtable", version: "1.0" } }, 20000);
      await conn.send({ jsonrpc: "2.0", method: "notifications/initialized" }, 5000).catch(() => {});
    }
  })();
  try {
    await conn.ready;
  } catch (err) {
    // Only clean up if this is still the current connection (an edit + Test may have started a newer one).
    if (live.get(server.id) === conn) {
      live.delete(server.id);
      await stopProgram(server);
    }
    throw err;
  }
  return conn;
}

/** The server's tools (cached until the server is changed or restarted). */
export async function listTools(server, { fresh = false } = {}) {
  if (!fresh && toolCache.has(server.id)) return toolCache.get(server.id);
  const conn = await connect(server);
  const tools = [];
  let cursor;
  for (let page = 0; page < 10; page++) {
    const r = await rpc(conn, "tools/list", cursor ? { cursor } : {}, 20000);
    tools.push(...(r?.tools ?? []));
    cursor = r?.nextCursor;
    if (!cursor) break;
  }
  const list = tools.map((t) => ({ ...t, server: serverHandle(server), serverId: server.id }));
  toolCache.set(server.id, list);
  return list;
}

/**
 * Use a tool. If the server needs answers mid-call (2026-07-28 "input required"),
 * `askPerson(requests)` is called and must return { key: { action, content } }.
 */
export async function callTool(server, name, args, { askPerson } = {}) {
  const conn = await connect(server);
  let params = { name, arguments: args ?? {} };
  for (let round = 0; round < 4; round++) {
    const r = await rpc(conn, "tools/call", params, 120000);
    if (r?.resultType !== "input_required") return r;
    if (!askPerson) throw new Error(`${server.name} needs more information to finish, and Roundtable couldn't ask you.`);
    const inputResponses = await askPerson(r.inputRequests ?? {});
    params = { name, arguments: args ?? {}, inputResponses, ...(r.requestState !== undefined ? { requestState: r.requestState } : {}) };
  }
  throw new Error(`${server.name} kept asking for more information. Try again.`);
}

async function stopProgram(server) {
  if (server.kind === "stdio" && isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("mcp_stop", { id: server.id }).catch(() => {});
  }
}

/** Forget a server's connection and tools (after editing or turning it off). */
export async function disconnect(server) {
  const conn = live.get(server.id);
  live.delete(server.id);
  toolCache.delete(server.id);
  if (conn) {
    // Anything still waiting for this server ends now with a plain message, instead of hanging until its time limit.
    const err = new Error(`${server.name} was disconnected (its settings changed or it was turned off). Try again.`);
    conn.closed = err;
    for (const [, p] of conn.pending) p.reject(err);
    conn.pending.clear();
    for (const ctrl of conn.inflight) ctrl.abort();
  }
  await stopProgram(server);
}

/** Every tool from the servers that apply (servers that fail are skipped and reported). */
export async function toolsFor(servers) {
  const tools = [];
  const problems = [];
  for (const s of servers) {
    try {
      tools.push(...(await listTools(s)));
    } catch (err) {
      problems.push(`${s.name}: ${err.message}`);
    }
  }
  return { tools, problems };
}
