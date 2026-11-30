// servers.js – connections to MCP tool servers (Settings > Tools).
//
// A server is saved in settings.mcpServers as
//   { id, name, kind: "http" | "stdio", url?, command?, on, projects: [] }
// The access token (if any) is saved with the API keys as "mcp:<id>"; a local
// program's key (NAME=value, optional) as "mcpenv:<id>".
// `projects` empty = every chat; otherwise only chats/projects with those names.
// Local ("stdio") servers start only when first used (no cost at startup) and
// stop when Roundtable closes. Each tool use is approved by the person (chat side).

import { isTauri, httpFetch } from "../http.js";
import { request, httpHeaders, answerFrom, looksLegacy, splitCommand } from "./protocol.js";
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
];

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
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { env: {}, error: "That name can't be used: use letters, numbers and _ only, starting with a letter (for example MESHY_API_KEY)." };
  if (RESERVED.has(name.toUpperCase())) return { env: {}, error: `${name} is set by Windows and can't be replaced. Use the name from the server's instructions.` };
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

/** Servers that apply to a chat (on, and either for all projects or for this one). */
export function serversFor(all, projectName = null) {
  return (all ?? []).filter((s) => s.on && (!s.projects?.length || (projectName && s.projects.includes(projectName))));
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
    const p = msg.id != null && conn.pending.get(msg.id);
    if (p && ("result" in msg || "error" in msg)) {
      conn.pending.delete(msg.id);
      p.resolve(msg);
    }
  };
  const { command, args } = splitCommand(server.command);
  await invoke("mcp_start", { id: server.id, command, args, env: envFor(server, state.apiKeys), onLine: channel });
  conn.send = (msg, timeoutMs) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => (conn.pending.delete(msg.id), reject(new Error(`${server.name} didn't answer in time.`))), timeoutMs);
      conn.pending.set(msg.id, { resolve: (m) => (clearTimeout(timer), resolve(m)), reject: (e) => (clearTimeout(timer), reject(e)) });
      if (msg.id == null) (clearTimeout(timer), conn.pending.delete(msg.id), resolve(null));
      invoke("mcp_send", { id: server.id, line: JSON.stringify(msg) }).catch(async (e) => {
        clearTimeout(timer);
        conn.pending.delete(msg.id);
        // The program may have just quit (a wrong path, a missing package): wait a moment for its own error.
        await new Promise((r) => setTimeout(r, 400));
        reject(conn.closed ?? new Error(String(e)));
      });
    });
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
    let res;
    try {
      res = await httpFetch(server.url, { method: "POST", headers: httpHeaders(msg, { legacy: conn.legacy, sessionId: conn.sessionId, token: tokenOf(server) }), body: JSON.stringify(msg), signal: ctrl.signal });
    } catch (err) {
      clearTimeout(timer);
      throw new Error(ctrl.signal.aborted ? `${server.name} didn't answer in time. Check the address in Settings > Tools.` : `Couldn't reach ${server.name} (${err?.message ?? err}). Check the address and your internet connection.`);
    }
    const sid = res.headers.get("mcp-session-id");
    if (sid) conn.sessionId = sid;
    if (res.status === 202 || msg.id == null) return (clearTimeout(timer), null);
    // The time limit also covers reading the answer (an event stream may stay open).
    let body;
    try {
      body = await res.text();
    } catch {
      throw new Error(`${server.name} didn't finish answering in time. Try again, or check the server.`);
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401 || res.status === 403) throw new Error(`${server.name} said the key or sign-in isn't right (error ${res.status}). Check the token in Settings > Tools.`);
    if (!res.ok && !body) throw Object.assign(new Error(`${server.name} answered with error ${res.status}.`), { status: res.status });
    try {
      return answerFrom(body, res.headers.get("content-type"), msg.id) ?? { error: { code: res.status, message: `No answer (error ${res.status}).` } };
    } catch {
      return { error: { code: res.status, message: `Unreadable answer (error ${res.status}).` } };
    }
  };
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
  const conn = { legacy: false, sessionId: null, pending: new Map(), nextId: 1, info: null };
  live.set(server.id, conn);
  conn.ready = (async () => {
    if (server.kind === "stdio") await startStdio(server, conn);
    else await startHttp(server, conn);
    try {
      conn.info = await rpc(conn, "server/discover", {}, 15000);
    } catch (err) {
      if (!looksLegacy(err.rpc ?? { code: err.status })) throw err;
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
  live.delete(server.id);
  toolCache.delete(server.id);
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
