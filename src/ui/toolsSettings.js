// toolsSettings.js – Settings > Tools: connect MCP tool servers (files, GitHub, a browser,
// image makers, databases...). Any AI in Roundtable can then ask to use their tools;
// you approve each use in the chat.

import { h, icon, toggle, announce } from "./dom.js";
import { state, saveSettings, saveApiKeys } from "../state.js";
import { infoDialog, confirmDialog } from "./focus.js";
import { newId } from "../lib/chats.js";
import { listTools, disconnect, serverHandle, envKeyName, parseEnvLine, envLabel, MCP_PRESETS, SEAT_SCOPES, parseEnvLines, envText } from "../lib/mcp/servers.js";
import { listProjects } from "../lib/workspace/projects.js";
import { openExternal } from "../actions.js";

const servers = () => state.settings.mcpServers ?? [];
const save = (list) => saveSettings({ mcpServers: list });

/** The Tools page body. `rerender` redraws Settings. */
export function toolsPage(rerender) {
  const rows = servers().map((s) => serverRow(s, rerender));
  const add = h("button", { type: "button", class: "btn btn-primary" }, icon("plus"), "Add a tool server");
  add.addEventListener("click", () => editServer(null, rerender, add));
  return [
    h(
      "p",
      { class: "muted" },
      "Tool servers give your AIs new abilities: read and write files, search GitHub, browse the web, make pictures, query a database. They use the open Model Context Protocol (MCP). Every tool use asks for your OK in the chat first.",
    ),
    h("div", {}, add),
    rows.length ? h("div", { class: "tool-rows" }, rows) : h("p", { class: "faint" }, "No tool servers yet."),
    presetList(rerender),
    h(
      "p",
      { class: "faint" },
      "Find servers: ",
      h("button", { type: "button", class: "btn-text", onclick: () => openExternal("https://github.com/modelcontextprotocol/servers") }, "the official list on GitHub"),
      ". Only add servers you trust: a local server runs as a program on this PC.",
    ),
  ];
}

/**
 * Ready-made servers for 3D printing, CAD, spreadsheets and Word files. "Set up" opens the Add form
 * filled in; the person reads it and presses Add (nothing is installed or started before that).
 */
function presetList(rerender) {
  // The two printer presets share one program; PRINTER_TYPE tells them apart.
  const added = (p) => servers().some((s) => s.command === p.command && (!p.env?.PRINTER_TYPE || s.env?.PRINTER_TYPE === p.env.PRINTER_TYPE));
  return h(
    "details",
    { class: "tool-presets" },
    h("summary", {}, "Ready-made servers (3D printing, 3D printers, CAD, Excel, Word)"),
    h("p", { class: "faint" }, "Each one runs as a program on this PC, so it needs some free software installed first. The first time a chat starts one, it downloads the server's code from PyPI or npm (the public package stores). Their tools work in chats; every use asks for your OK."),
    MCP_PRESETS.map((p) => {
      // Already added: plain text, so it stays readable (a disabled button drops out of the Tab order).
      let end = h("span", { class: "faint" }, "Added");
      if (!added(p)) {
        end = h("button", { type: "button", class: "btn", "aria-label": `Set up ${p.name}` }, "Set up");
        end.addEventListener("click", () => editServer(null, rerender, end, { name: p.name, kind: "stdio", command: p.command, ...(p.env ? { env: { ...p.env } } : {}) }));
      }
      return h("div", { class: "setting-row" }, h("div", {}, h("div", { class: "setting-title" }, p.name), h("p", { class: "faint" }, p.what), h("p", { class: "faint" }, `Needs: ${p.needs}.`)), end);
    }),
  );
}

function serverRow(s, rerender) {
  const seats = s.roles?.length ? ` · only for: ${SEAT_SCOPES.filter((x) => s.roles.includes(x.role)).map((x) => x.label).join(", ")}` : "";
  const status = h("p", { class: "faint", role: "status" }, s.on ? "On" : "Off", s.projects?.length ? ` · only in: ${s.projects.join(", ")}` : " · every chat", seats);
  const test = h("button", { type: "button", class: "btn" }, "Test");
  test.addEventListener("click", async () => {
    test.disabled = true;
    status.textContent = "Connecting...";
    try {
      await disconnect(s);
      const tools = await listTools(s, { fresh: true });
      status.textContent = `Connected · ${tools.length} ${tools.length === 1 ? "tool" : "tools"}: ${tools.slice(0, 6).map((t) => t.name).join(", ")}${tools.length > 6 ? "..." : ""}`;
    } catch (err) {
      status.textContent = `Couldn't connect: ${err?.message ?? err}`;
    } finally {
      test.disabled = false;
    }
  });
  const edit = h("button", { type: "button", class: "btn" }, "Edit");
  edit.addEventListener("click", () => editServer(s, rerender, edit));
  return h(
    "article",
    { class: "sub-card tool-row", "aria-label": s.name },
    h(
      "div",
      { class: "setting-row" },
      h("div", {}, h("div", { class: "setting-title" }, s.name, " ", h("span", { class: "chip" }, s.kind === "stdio" ? "On this PC" : "Remote")), h("p", { class: "mono faint" }, s.kind === "stdio" ? s.command : s.url), status),
      toggle({
        label: `${s.name} is on`,
        checked: Boolean(s.on),
        onChange: async (on) => {
          await disconnect(s);
          await save(servers().map((x) => (x.id === s.id ? { ...x, on } : x)));
          announce(on ? `${s.name} is on` : `${s.name} is off`);
        },
      }),
    ),
    h("div", { class: "row-actions" }, test, edit),
  );
}

/** Add or edit a server in the side panel. */
async function editServer(existing, rerender, returnTo, preset = null) {
  // preset: a ready-made server's name, kind and command, filled in for the person to check and Add.
  const s = existing ?? { id: newId(), name: "", kind: "http", url: "", command: "", token: "", on: true, projects: [], ...(preset ?? {}) };
  const name = h("input", { class: "input", id: "mcp-name", value: s.name, placeholder: "e.g. GitHub" });
  const kind = h(
    "select",
    { class: "input", id: "mcp-kind" },
    h("option", { value: "http", selected: s.kind === "http" }, "Remote (an https address)"),
    h("option", { value: "stdio", selected: s.kind === "stdio" }, "On this PC (a program to start)"),
  );
  const url = h("input", { class: "input", id: "mcp-url", value: s.url ?? "", placeholder: "https://example.com/mcp" });
  const token = h("input", { class: "input", id: "mcp-token", type: "password", value: state.apiKeys[`mcp:${s.id}`] ?? "", placeholder: "Only if the server asks for one", autocomplete: "off" });
  const command = h("input", { class: "input", id: "mcp-cmd", value: s.command ?? "", placeholder: "npx -y @modelcontextprotocol/server-filesystem C:\\Users\\me\\Documents" });
  const remoteBox = h("div", { class: "field-group" }, h("label", { class: "field" }, h("span", {}, "Address"), url), h("label", { class: "field" }, h("span", {}, "Access token (optional)"), token));
  // Optional key the program reads from its environment (e.g. MESHY_API_KEY=...). A password
  // field, so it isn't shown on screen; it's saved with the API keys, never in the settings file.
  const envKey = h("input", { class: "input", id: "mcp-env", type: "password", value: state.apiKeys[envKeyName(s.id)] ?? "", placeholder: "NAME=value, e.g. MESHY_API_KEY=your-key", autocomplete: "off", "aria-describedby": "mcp-env-hint" });
  // Plain settings the program reads (a printer's address, for example). Not for secrets: those go in the Key field.
  const envSettings = h("textarea", { class: "input", id: "mcp-env-plain", rows: "3", placeholder: "NAME=value, one per line (e.g. PRINTER_HOST=octopi.local)", "aria-describedby": "mcp-env-plain-hint" });
  envSettings.value = envText(s.env);
  const localBox = h(
    "div",
    { class: "field-group" },
    h("label", { class: "field" }, h("span", {}, "Program and arguments"), command),
    h("p", { class: "faint" }, "Roundtable starts this program when a chat first needs it and stops it when Roundtable closes."),
    h("label", { class: "field" }, h("span", {}, "Program settings (optional)"), envSettings),
    h("p", { class: "faint", id: "mcp-env-plain-hint" }, "Plain settings like a printer's address, saved with your settings. Put passwords and API keys in the Key field below instead."),
    h("label", { class: "field" }, h("span", {}, "Key for the program (optional)"), envKey),
    h(
      "p",
      { class: "faint", id: "mcp-env-hint" },
      envLabel(envKey.value) ? `Saved: ${envLabel(envKey.value)}. ` : "",
      "Only if the server's instructions ask for one. It's locked with your API keys and given to this program only. If the program fails, its own error text (shown under Test) could repeat the key, so don't share a screenshot of it.",
    ),
  );
  const showKind = () => ((remoteBox.hidden = kind.value !== "http"), (localBox.hidden = kind.value !== "stdio"));
  kind.addEventListener("change", showKind);
  showKind();

  let projects = [];
  try {
    projects = await listProjects();
  } catch {
    /* none */
  }
  const picks = new Set(s.projects ?? []);
  const projectBoxes = projects.length
    ? h(
        "fieldset",
        { class: "radio-group" },
        h("legend", {}, "Use only in these projects (none ticked = every chat)"),
        projects.map((p) => {
          const box = h("input", { type: "checkbox", checked: picks.has(p.name) });
          box.addEventListener("change", () => (box.checked ? picks.add(p.name) : picks.delete(p.name)));
          return h("label", { class: "model-check" }, box, h("span", {}, p.name));
        }),
      )
    : null;
  // Per-seat scoping: only the ticked seats get this server's tools (none ticked = every seat).
  const roles = new Set(s.roles ?? []);
  const seatBoxes = h(
    "fieldset",
    { class: "radio-group" },
    h("legend", {}, "Only for these seats (none ticked = every seat)"),
    h("p", { class: "faint" }, "Each seat that gets a server is sent its list of tools on every turn, which costs tokens. Keep it to the seats that need it, e.g. web search for the Researcher, OpenSCAD or a slicer for the Builder. A chat without an agent always gets it."),
    SEAT_SCOPES.map((x) => {
      const box = h("input", { type: "checkbox", checked: roles.has(x.role) });
      box.addEventListener("change", () => (box.checked ? roles.add(x.role) : roles.delete(x.role)));
      return h("label", { class: "model-check" }, box, h("span", {}, x.label));
    }),
  );
  const error = h("p", { class: "saw-save-error", role: "alert", hidden: true });

  const saveBtn = h("button", { type: "button", class: "btn btn-primary" }, existing ? "Save" : "Add");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const remove = existing ? h("button", { type: "button", class: "btn btn-danger" }, "Remove") : null;
  const close = infoDialog({
    title: existing ? `Edit ${s.name}` : "Add a tool server",
    content: [h("label", { class: "field" }, h("span", {}, "Name"), name), h("label", { class: "field" }, h("span", {}, "Kind"), kind), remoteBox, localBox, projectBoxes, seatBoxes, error],
    actions: [cancel, remove, saveBtn].filter(Boolean),
  });
  setTimeout(() => name.focus(), 0);
  cancel.addEventListener("click", () => close());
  remove?.addEventListener("click", async () => {
    if (!(await confirmDialog({ title: `Remove ${s.name}?`, message: "Its tools stop being offered to your AIs.", confirmLabel: "Remove", danger: true }))) return;
    await disconnect(s);
    delete state.apiKeys[`mcp:${s.id}`];
    delete state.apiKeys[envKeyName(s.id)];
    await saveApiKeys();
    await save(servers().filter((x) => x.id !== s.id));
    close();
    rerender();
  });
  saveBtn.addEventListener("click", async () => {
    const next = { ...s, name: name.value.trim(), kind: kind.value, url: url.value.trim(), command: command.value.trim(), projects: [...picks], roles: [...roles] };
    delete next.token;
    const plain = next.kind === "stdio" ? parseEnvLines(envSettings.value) : { env: {}, error: "" };
    if (plain.error) return Object.assign(error, { hidden: false, textContent: plain.error });
    if (Object.keys(plain.env).length) next.env = plain.env;
    else delete next.env;
    const problem = !next.name ? "Give it a name." : next.kind === "http" && !/^https?:\/\//.test(next.url) ? "The address starts with https://" : next.kind === "stdio" && !next.command ? "Type the program to start." : "";
    if (problem) return Object.assign(error, { hidden: false, textContent: problem });
    if (servers().some((x) => x.id !== s.id && serverHandle(x) === serverHandle(next))) return Object.assign(error, { hidden: false, textContent: "Another server has that name. Pick a different one." });
    const envProblem = next.kind === "stdio" ? parseEnvLine(envKey.value).error : "";
    if (envProblem) return Object.assign(error, { hidden: false, textContent: envProblem });
    await disconnect(s);
    // The token goes with the API keys (locked on Windows), not in the settings file.
    if (token.value.trim()) state.apiKeys[`mcp:${s.id}`] = token.value.trim();
    else delete state.apiKeys[`mcp:${s.id}`];
    // The program's key, the same way (kept only for a program on this PC).
    if (next.kind === "stdio" && envKey.value.trim()) state.apiKeys[envKeyName(s.id)] = envKey.value.trim();
    else delete state.apiKeys[envKeyName(s.id)];
    await saveApiKeys();
    await save(existing ? servers().map((x) => (x.id === s.id ? next : x)) : [...servers(), next]);
    close();
    announce(existing ? "Saved" : `${next.name} added. Press Test to check it.`);
    rerender();
    // The page was redrawn: put focus on the new Add button (the old one is gone).
    setTimeout(() => (returnTo?.isConnected ? returnTo : [...document.querySelectorAll("#view-settings button")].find((b) => b.textContent.includes("Add a tool server")))?.focus(), 0);
  });
}
