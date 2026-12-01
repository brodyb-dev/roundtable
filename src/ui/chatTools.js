// chatTools.js – tool use in chats (MCP servers from Settings > Tools).
//
// How it works: the AI's instructions list the tools. When the AI writes a
// <rt-tool name="server.tool">{...}</rt-tool> block, Roundtable stops, shows you what
// it wants to do, and only runs it after you press Allow. The result goes back to the
// AI, which then carries on. At most 5 tool uses per answer.

import { h } from "./dom.js";
import { state, saveChats } from "../state.js";
import { infoDialog } from "./focus.js";
import { serversFor, toolsFor, callTool } from "../lib/mcp/servers.js";
import { toolsPrompt, takeToolCall, resultText, resultImages } from "../lib/mcp/protocol.js";
import { printGate } from "../lib/workspace/gates.js";

export const MAX_TOOL_ROUNDS = 5;

/** An older tool result is cut to this many letters once a newer result arrives. */
export const OLD_RESULT_CHARS = 300;

/**
 * Pure: the conversation with every tool result except the newest shortened.
 * Each tool use means one more AI call that re-reads the whole conversation, so five
 * full 12,000-letter results would be paid for again and again. The AI has already
 * read and used the older ones; a short start is enough to remember what they were.
 * @param {{role, content}[]} convo
 * @param {Set<number>} resultAt  indexes in `convo` of the tool-result messages
 */
export function maskOldResults(convo, resultAt) {
  const newest = Math.max(-1, ...resultAt);
  return convo.map((m, i) => {
    if (!resultAt.has(i) || i === newest || m.content.length <= OLD_RESULT_CHARS + 80) return m;
    const firstLine = m.content.slice(0, m.content.indexOf("\n") + 1); // "Result of server.tool:"
    const rest = m.content.slice(firstLine.length);
    return { ...m, content: `${firstLine}${rest.slice(0, OLD_RESULT_CHARS)}\n(... older result shortened to save cost; ask to run the tool again if you need all of it)` };
  });
}

/**
 * The tools a chat may use (none when no server is on).
 * `role`: the answering agent's role ("builder"), so servers kept to other seats are left out.
 */
export async function chatTools(chat, { role = null } = {}) {
  const servers = serversFor(state.settings.mcpServers, chat?.projectName ?? null, role);
  if (!servers.length) return { tools: [], servers: [], problems: [] };
  // Never hold up an answer for long: servers that haven't listed their tools in 25 s are skipped this time.
  let timer;
  const { tools, problems } = await Promise.race([
    toolsFor(servers),
    new Promise((resolve) => (timer = setTimeout(() => resolve({ tools: [], problems: ["The tool servers took too long to answer, so this answer has no tools."] }), 25000))),
  ]).finally(() => clearTimeout(timer));
  return { tools, servers, problems, prompt: toolsPrompt(tools) };
}

/**
 * Ask the person: run this tool? Resolves "once", "always" or "deny".
 * `safety`: a printGate() card (the tool starts, heats or moves a 3D printer): its warning is
 * shown and "Always allow" isn't offered, so it asks every time.
 */
function askToRun(chat, call, tool, modelName, key, priceNote, safety = null) {
  return new Promise((resolve) => {
    let answer = "deny";
    const pre = h("pre", { class: "tool-args" }, JSON.stringify(call.args ?? {}, null, 2));
    const once = h("button", { type: "button", class: "btn btn-primary" }, "Allow once");
    const always = safety ? null : h("button", { type: "button", class: "btn" }, "Always allow in this chat");
    const deny = h("button", { type: "button", class: "btn" }, "Don't allow");
    const close = infoDialog({
      title: safety?.title ?? "Use a tool?",
      content: [
        safety ? h("p", { role: "alert" }, h("b", {}, "Physical safety: "), safety.detail) : null,
        h("p", {}, h("b", {}, modelName), " wants to use ", h("b", {}, call.name), "."),
        tool?.description ? h("p", { class: "faint" }, tool.description.slice(0, 400)) : null,
        priceNote ? h("p", { class: "faint" }, priceNote, safety ? "" : " With \"Always allow\", later uses of this tool in this chat run without asking, each costing about the same.") : null,
        h("p", { class: "faint" }, "With these details:"),
        pre,
      ],
      actions: [deny, always, once].filter(Boolean),
    });
    once.addEventListener("click", () => ((answer = "once"), close()));
    always?.addEventListener("click", () => ((answer = "always"), close()));
    deny.addEventListener("click", () => close());
    // The panel closes on Esc too; resolve when it's gone.
    const dialog = once.closest("dialog");
    dialog.addEventListener("close", () => {
      if (answer === "always") {
        chat.allowedTools = [...new Set([...(chat.allowedTools ?? []), key])]; // by server id, so a new server with the same name isn't pre-approved
        saveChats();
      }
      resolve(answer);
    });
  });
}

/** A server's question in the middle of a tool use: one simple form, or decline. */
function askForInput(serverName, requests) {
  return new Promise((resolve) => {
    const answers = {};
    const fields = Object.entries(requests).map(([key, req]) => {
      const msg = req?.params?.message ?? "The tool needs more information.";
      const input = h("input", { class: "input", "aria-label": msg });
      answers[key] = input;
      return h("label", { class: "field" }, h("span", {}, msg), input);
    });
    let ok = false;
    const send = h("button", { type: "button", class: "btn btn-primary" }, "Send");
    const no = h("button", { type: "button", class: "btn" }, "Decline");
    const close = infoDialog({ title: `${serverName} needs more information`, content: fields, actions: [no, send] });
    send.addEventListener("click", () => ((ok = true), close()));
    no.addEventListener("click", () => close());
    send.closest("dialog").addEventListener("close", () => {
      const out = {};
      for (const [key, input] of Object.entries(answers)) out[key] = ok ? { action: "accept", content: { value: input.value } } : { action: "decline" };
      resolve(out);
    });
  });
}

/**
 * Run one answer, letting the AI use tools along the way.
 * `sendOnce(messages)` makes one call and returns the provider result.
 * Returns the combined result: text with notes about the tools used, summed cost and tokens.
 */
export async function runWithTools({ chat, messages, tools, servers, sendOnce, modelName, onNote, signal, priceOf }) {
  const stopped = () => {
    if (signal?.aborted) throw Object.assign(new Error("Stopped."), { code: "ABORTED" });
  };
  let convo = messages;
  const resultAt = new Set(); // where the tool results sit in `convo`
  let shown = "";
  let total = null;
  const images = [];
  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const result = await sendOnce(convo);
    total = total ? { ...result, costUsd: (total.costUsd ?? 0) + (result.costUsd ?? 0), inputTokens: (total.inputTokens ?? 0) + (result.inputTokens ?? 0), outputTokens: (total.outputTokens ?? 0) + (result.outputTokens ?? 0), ms: (total.ms ?? 0) + (result.ms ?? 0), estimated: total.estimated || result.estimated } : result;
    const call = tools.length && round < MAX_TOOL_ROUNDS ? takeToolCall(result.text) : null;
    if (!call) {
      return { ...total, text: `${shown}${result.text}`, toolImages: images };
    }
    const tool = tools.find((t) => `${t.server}.${t.name}` === call.name);
    const server = servers.find((s) => s.id === tool?.serverId);
    let outcome;
    if (call.error || !tool || !server) {
      // Don't make another (possibly paid) call on our own: stop here and say why.
      const why = call.error ? "asked for a tool with details Roundtable couldn't read" : `asked for a tool that doesn't exist (${call.name})`;
      return { ...total, text: `${shown}${call.before ? `${call.before}\n\n` : ""}> The AI ${why}, so it stopped there. Ask again, or check Settings > Tools.`, toolImages: images };
    } else {
      const key = `${server.id}:${tool.name}`;
      // Each tool use means one more AI call (it re-reads the conversation and the result): say what that costs.
      const priceNote = priceOf ? priceOf(convo) : "";
      // A tool that starts, heats or moves a 3D printer asks every time, even after "Always allow".
      // Non-secret program settings (e.g. PRINTER_TYPE=octoprint) help spot printer servers too.
      const envHints = Object.entries(server.env ?? {})
        .filter(([k]) => !/key|token|secret|pass|auth|cred/i.test(k))
        .map(([k, v]) => `${k}=${v}`);
      const safety = printGate(call.name, call.args, modelName, [server.name, server.command, server.url, ...envHints, tool.description].filter(Boolean).join(" "));
      const allowed = chat.allowedTools?.includes(key) && !safety ? "always" : await askToRun(chat, call, tool, modelName, key, priceNote, safety);
      stopped();
      if (allowed === "deny") outcome = "The person didn't allow this tool use. Carry on without it, or ask them.";
      else {
        onNote?.(`Using ${call.name}...`);
        try {
          // Stop works while a tool runs: the answer ends; the tool's own result is ignored.
          let onAbort;
          const r = await Promise.race([
            callTool(server, tool.name, call.args, { askPerson: (reqs) => askForInput(server.name, reqs) }),
            new Promise((_, reject) => signal?.addEventListener("abort", (onAbort = () => reject(Object.assign(new Error("Stopped."), { code: "ABORTED" }))), { once: true })),
          ]).finally(() => onAbort && signal?.removeEventListener("abort", onAbort));
          outcome = resultText(r).slice(0, 12000);
          images.push(...resultImages(r));
        } catch (err) {
          if (err.code === "ABORTED") throw err;
          outcome = `The tool failed: ${err.message}`;
        }
      }
    }
    shown += `${call.before ? `${call.before}\n\n` : ""}> Used tool **${call.name}**${outcome.startsWith("The person didn't") ? " (not allowed)" : ""}\n\n`;
    convo = [...convo, { role: "assistant", content: result.text.slice(0, result.text.indexOf("</rt-tool>") + 10) }, { role: "user", content: `Result of ${call.name}:\n${outcome}` }];
    resultAt.add(convo.length - 1);
    convo = maskOldResults(convo, resultAt); // only the newest result is sent in full
  }
  return { ...total, text: shown, toolImages: images };
}
