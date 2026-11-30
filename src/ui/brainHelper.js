// brainHelper.js – "Ask an AI" on the Brain page: talk to an AI about your notes.
// The thinking (what it reads, how it suggests changes) is in lib/brain/helper.js.
// Every change it suggests goes to "Waiting for your OK"; nothing is saved
// until you approve it (one by one there, or all from one answer here).

import { h, icon, render, announce } from "./dom.js";
import { state, usableModels, saveSettings } from "../state.js";
import { send, modelLabel } from "../lib/providers/index.js";
import { renderMarkdown } from "./markdown.js";
import { confirmDialog } from "./focus.js";
import { isTauri } from "../lib/http.js";
import { helperSystem, takeChanges, takeTidy, tidyRequest, helperMessages, STARTERS } from "../lib/brain/helper.js";
import { listProjects } from "../lib/workspace/projects.js";
import { readAllNotes, proposeChange, approveChange } from "../lib/brain/store.js";
import { callCostChars } from "../lib/workspace/costGuard.js";

const NOTES_CHARS = 16000; // about how much of your notes the helper reads per question, at most
const NOTES_TOKENS = Math.ceil(NOTES_CHARS / 4); // the same in tokens (about 4 characters each)

const chat = {
  history: [], // { role: "user"|"assistant", text, modelId?, cost?, proposals?: [{id, file, action}], problems? }
  busy: false,
  live: "",
  controller: null,
};

/**
 * The helper panel.
 * @param {{ selected: string, onChanged: () => void }} opts  onChanged: redraw the page (the queue changed)
 */
export function brainHelper({ selected, onChanged }) {
  const models = usableModels();
  const saved = state.settings.brainHelperModel;
  const modelId = models.some((m) => m.id === saved) ? saved : models[0]?.id ?? "";
  const picker = h("select", { class: "input bh-model", "aria-label": "AI for the Brain helper", disabled: chat.busy ? true : null }, models.map((m) => h("option", { value: m.id, selected: m.id === modelId ? true : null }, m.label)));
  picker.addEventListener("change", () => (saveSettings({ brainHelperModel: picker.value }), updateCost()));
  const box = h("textarea", { class: "input bh-input", rows: 3, placeholder: "Ask about your notes, or ask it to change them (you approve every change)", "aria-label": "Ask the Brain helper", disabled: chat.busy ? true : null });
  const cost = h("p", { class: "faint bh-cost", "aria-live": "polite" });
  const log = h("div", { class: "bh-log", role: "log", "aria-live": "polite" });
  const root = h("div", { class: "bh" });

  function updateCost() {
    // The notes it reads are about 16,000 characters at most; the estimate assumes that plus the question.
    // Counted from lengths (no 16,000-character dummy string on every key press).
    const c = callCostChars(picker.value, NOTES_CHARS + box.value.length + chat.history.slice(-8).reduce((n, m) => n + m.text.length, 0), "chat");
    cost.textContent = !picker.value ? "Add an AI first (+ Add an AI)." : c === null ? `${modelLabel(picker.value)}: price unknown.` : c === 0 ? `${modelLabel(picker.value)}: free (on this PC or your plan).` : `About $${c < 0.01 ? c.toFixed(4) : c.toFixed(2)} per question with ${modelLabel(picker.value)}. It reads your notes each time (about ${NOTES_TOKENS.toLocaleString()} tokens at most).`;
  }
  box.addEventListener("input", updateCost);

  async function ask(question, { tidy = false } = {}) {
    if (tidy) {
      // Tidy up: the request lists the Workspace projects too (names, status, last worked on).
      const projects = await listProjects().catch(() => []);
      question = tidyRequest(projects.map((p) => ({ name: p.name, status: p.status, modified: p.modified ? new Date(p.modified * 1000).toLocaleDateString() : "unknown" })));
    }
    const q = question.trim();
    if (!q || chat.busy || !picker.value) return;
    chat.busy = true;
    chat.live = "";
    chat.controller = new AbortController();
    const history = chat.history.slice();
    chat.history.push({ role: "user", text: q });
    box.value = "";
    draw();
    try {
      const { files, blocked } = await readAllNotes();
      const { system, sent } = helperSystem({ files, question: q, selected, blocked });
      chat.read = sent;
      const res = await send({
        modelId: picker.value,
        system,
        messages: helperMessages(history, q),
        kind: "chat",
        signal: chat.controller.signal,
        onToken: (t) => ((chat.live += t), drawLiveSoon()),
      });
      const { text, changes, problems } = tidy ? takeTidy(res.text) : takeChanges(res.text);
      const proposals = [];
      for (const c of changes) {
        const r = await proposeChange({ file: c.file, action: c.action, text: c.text, seat: "Brain helper", modelId: picker.value, from: "Brain helper", why: shortWhy(q) });
        if (r.ok) proposals.push({ id: r.proposal.id, file: r.proposal.file, action: r.proposal.action });
        else problems.push(`${c.file}: ${r.error}`);
      }
      chat.history.push({ role: "assistant", text: text || (proposals.length ? "Here are my suggested changes." : "(no answer)"), modelId: picker.value, cost: res.costUsd, proposals, problems, read: chat.read });
      if (proposals.length) {
        announce(`${proposals.length} suggested ${proposals.length === 1 ? "change is" : "changes are"} waiting for your OK`);
        onChanged();
      }
    } catch (err) {
      const message = err?.code === "ABORTED" ? "Stopped." : err?.message || "The helper couldn't answer. Try again or pick another AI.";
      chat.history.push({ role: "assistant", text: message, problems: [] });
    } finally {
      chat.busy = false;
      chat.live = "";
      chat.controller = null;
      draw();
    }
  }

  // Tokens can arrive 50+ times a second; the answer is redrawn at most once per screen frame
  // (requestAnimationFrame, the same idea as streamView.js), so slow PCs keep up.
  let liveFrame = 0;
  function drawLiveSoon() {
    if (!liveFrame) liveFrame = requestAnimationFrame(() => ((liveFrame = 0), drawLive()));
  }

  function drawLive() {
    const live = log.querySelector(".bh-live .md");
    if (live) live.innerHTML = renderMarkdown(chat.live.replace(/<brain-change\s+file="([^"]+)"[\s\S]*?(<\/brain-change>|$)/g, "[suggesting a change to $1]"));
    log.scrollTop = log.scrollHeight;
  }

  function draw() {
    const items = chat.history.map((m, i) => (m.role === "user" ? h("div", { class: "bh-msg is-you" }, m.text) : answerView(m, i)));
    if (chat.busy) items.push(h("div", { class: "bh-msg bh-live" }, h("div", { class: "bh-who" }, `${modelLabel(picker.value)} · writing...`), h("div", { class: "md" })));
    if (!chat.history.length && !chat.busy) {
      items.push(
        h(
          "div",
          { class: "bh-start" },
          h("p", { class: "muted" }, "Ask an AI about your Brain. It reads your notes, answers questions, and can suggest changes: tidy a note, start a project's notes, fix notes that disagree, or make a skill. Every change waits for your OK before it's saved."),
          h("div", { class: "bh-starters" }, STARTERS.map((s) => h("button", { type: "button", class: "btn", disabled: !picker.value || (s.label.includes("selected") && !selected) ? true : null, onclick: () => ask(s.text, { tidy: Boolean(s.tidy) }) }, s.label))),
        ),
      );
    }
    render(log, items);
    log.scrollTop = log.scrollHeight;
    box.disabled = chat.busy;
    picker.disabled = chat.busy;
    render(buttons, chat.busy ? h("button", { type: "button", class: "btn", onclick: () => chat.controller?.abort() }, icon("stop"), "Stop") : [h("button", { type: "button", class: "btn btn-primary", disabled: !picker.value ? true : null, onclick: () => ask(box.value) }, icon("send"), "Ask"), chat.history.length ? h("button", { type: "button", class: "btn", onclick: () => ((chat.history = []), draw()) }, "New conversation") : null]);
    updateCost();
  }

  function answerView(m, i) {
    const body = h("div", { class: "md" });
    body.innerHTML = renderMarkdown(m.text);
    const waiting = (m.proposals ?? []).filter((p) => !p.done);
    return h(
      "div",
      { class: "bh-msg" },
      h("div", { class: "bh-who" }, m.modelId ? modelLabel(m.modelId) : "Brain helper", m.cost ? ` · $${m.cost.toFixed(4)}` : ""),
      body,
      m.read?.length ? h("p", { class: "bh-read faint" }, `Read: ${m.read.slice(0, 12).join(", ")}${m.read.length > 12 ? ` and ${m.read.length - 12} more` : ""}`) : null,
      m.proposals?.length
        ? h(
            "div",
            { class: "bh-props" },
            h("p", { class: "faint" }, `Suggested ${m.proposals.length === 1 ? "change" : "changes"} (also listed under "Waiting for your OK"):`),
            h("ul", {}, m.proposals.map((p) => h("li", {}, h("span", { class: "bh-mono" }, { replace: "REPLACE", archive: "ARCHIVE", delete: "DELETE", append: "ADD TO" }[p.action] ?? "ADD TO"), ` ${p.file}`, p.done ? h("span", { class: "faint" }, ` · ${p.done}`) : null))),
            waiting.length
              ? h("button", { type: "button", class: "btn", onclick: async () => {
                  const replaces = waiting.filter((p) => p.action === "replace").map((p) => p.file);
                  const archives = waiting.filter((p) => p.action === "archive").map((p) => p.file);
                  const deletes = waiting.filter((p) => p.action === "delete").map((p) => p.file);
                  const ok = await confirmDialog({
                    title: `Save ${waiting.length === 1 ? "this change" : `these ${waiting.length} changes`}?`,
                    message: `${deletes.length ? `This DELETES ${deletes.join(", ")}${deletes.some((f) => f.endsWith("/")) ? " (folders with everything in them)" : ""}${isTauri() ? ", normally to the Windows Recycle Bin" : ""}. ` : ""}${archives.length ? `This moves ${archives.join(", ")} to the Archive. ` : ""}${replaces.length ? `This REPLACES the whole text of ${replaces.join(", ")} with the helper's version (any edits made since it was suggested are replaced too; the old text is kept under Earlier versions). ` : ""}To see each change line by line first, use "Waiting for your OK" on the right.`,
                    confirmLabel: deletes.length ? "Approve and delete" : "Save",
                    danger: deletes.length > 0,
                  });
                  if (!ok) return;
                  for (const p of waiting) {
                    const r = await approveChange(p.id);
                    p.done = r.ok ? (p.action === "delete" ? "deleted" : "saved") : /isn't waiting any more/.test(r.error ?? "") ? "dropped (its note was deleted)" : r.error;
                  }
                  announce("Saved the suggested changes");
                  onChanged();
                  draw();
                } }, `Approve ${waiting.length === 1 ? "it" : `all ${waiting.length}`}`)
              : null,
          )
        : null,
      m.problems?.length ? h("ul", { class: "bh-problems" }, m.problems.map((p) => h("li", {}, p))) : null,
    );
  }

  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      ask(box.value);
    }
  });
  const buttons = h("div", { class: "bh-buttons" });
  render(root, h("div", { class: "bh-top" }, h("span", { class: "faint" }, "AI:"), picker, selected ? h("span", { class: "faint bh-sel" }, `Selected note: ${selected}`) : null), log, h("div", { class: "bh-compose" }, box, h("div", { class: "bh-row" }, cost, buttons)));
  draw();
  return root;
}

const shortWhy = (q) => (q.length > 120 ? `You asked: "${q.slice(0, 117)}..."` : `You asked: "${q}"`);
