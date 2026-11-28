// brainSaw.js – "What it saw" under an answer (and on Team cards): a bar
// showing what that AI was sent (instructions, Brain notes, earlier chat,
// files, your message) and a chip for each Brain note it used. Clicking a
// chip opens that note on the Brain page with the notes this AI read lit up.
//
// Also: the "Save to Brain" dialog, which never writes a note directly. It
// adds a proposal to the Brain's review queue for the person to approve.

import { h, icon, announce } from "./dom.js";
import { infoDialog } from "./focus.js";
import { proposeChange } from "../lib/brain/store.js";
import { showBanner } from "./banner.js";

/** Set by brainView.js: open a note on the Brain page with some notes lit up. */
export const brainLinks = { show: null };

const KIND_LABEL = {
  instructions: "Agent instructions",
  brain: "Brain notes",
  history: "Earlier chat",
  task: "Task and earlier results",
  files: "Files",
  pictures: "Pictures",
  question: "Your message",
};

const fmt = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/**
 * The "What it saw" block. `saw` is from promptPicture() in lib/brain/context.js.
 * @param {object} saw
 * @param {{ who?: string }} opts  who = "Researcher (DeepSeek)" for the map caption
 */
export function sawPanel(saw, { who = "This AI" } = {}) {
  if (!saw?.parts?.length) return null;
  const total = Math.max(saw.total, 1);
  const bar = h(
    "div",
    { class: "saw-bar", role: "img", "aria-label": `What ${who} was sent: ${saw.parts.map((p) => `${p.label}, about ${p.tokens} tokens`).join("; ")}` },
    saw.parts.map((p) => h("span", { class: `saw-seg saw-${p.kind}`, style: `flex-grow:${Math.max(p.tokens / total, 0.02)}`, title: `${p.label}: about ${fmt(p.tokens)} tokens${p.detail ? ` (${p.detail})` : ""}` })),
  );
  const legend = h(
    "ul",
    { class: "saw-legend" },
    saw.parts.map((p) => h("li", {}, h("span", { class: `saw-dot saw-${p.kind}`, "aria-hidden": "true" }), `${p.label} `, h("span", { class: "faint" }, `~${fmt(p.tokens)}`))),
  );
  const chips = saw.notes?.length
    ? h(
        "div",
        { class: "brain-chips", role: "list", "aria-label": "Brain notes it used" },
        saw.notes.map((n) =>
          h(
            "button",
            {
              type: "button",
              role: "listitem",
              class: "brain-chip",
              title: `${n.why}${n.cut ? " (shortened to fit)" : ""}. Open on the Brain page.`,
              onclick: () => brainLinks.show?.({ path: n.path, lit: { paths: saw.notes.map((x) => x.path), label: `What ${who} read` } }),
            },
            icon("note"),
            n.path,
          ),
        ),
      )
    : null;
  // Always open on Team cards; in Chat it opens from the one-line sawLine below (owner pick, 2026-11-29).
  const title = h("div", { class: "saw-title" }, "What it saw ", h("span", { class: "faint" }, `about ${fmt(saw.total)} tokens${saw.notes?.length ? ` · ${saw.notes.length} Brain ${saw.notes.length === 1 ? "note" : "notes"}` : ""}`));
  const blocked = saw.blocked?.length
    ? h("p", { class: "saw-blocked" }, `Left out because ${saw.blocked.length === 1 ? "it looks" : "they look"} like ${saw.blocked.length === 1 ? "it holds" : "they hold"} a key or password: ${saw.blocked.join(", ")}. Remove it from the note to use it again.`)
    : null;
  // Brain changes this AI suggested on its own: they wait in the review queue.
  const suggested = saw.suggested?.length
    ? h(
        "div",
        { class: "saw-suggested" },
        saw.suggested.map((s) =>
          s.ok
            ? h("p", {}, "Suggested a change to ", h("button", { type: "button", class: "btn-text", onclick: () => brainLinks.show?.({ path: s.file, view: "note" }) }, s.file), ". Waiting for your OK on the Brain page.")
            : h("p", { class: "saw-blocked" }, `A suggested change to ${s.file} wasn't kept: ${s.error}`),
        ),
      )
    : null;
  return h("div", { class: "saw-wrap saw" }, title, bar, legend, chips, suggested, blocked);
}

/**
 * "What it saw" folded to one line (Chat): a 56px mini bar and the totals. Clicking the line
 * opens the full card from sawPanel. <details>/<summary> is the browser's own open/close
 * control, so the keyboard (Enter/Space) and screen readers work without extra code.
 */
export function sawLine(saw, opts = {}) {
  const card = sawPanel(saw, opts);
  if (!card) return null;
  const total = Math.max(saw.total, 1);
  const notes = saw.notes?.length ? `, ${saw.notes.length} Brain ${saw.notes.length === 1 ? "note" : "notes"}` : "";
  return h(
    "details",
    { class: "saw-line" },
    h(
      "summary",
      {},
      h("span", { class: "saw-mini", "aria-hidden": "true" }, saw.parts.map((p) => h("span", { class: `saw-seg saw-${p.kind}`, style: `flex-grow:${Math.max(p.tokens / total, 0.02)}` }))),
      `What it saw: ~${fmt(saw.total)} tokens${notes}`,
      icon("chevron"),
    ),
    card,
  );
}

/** Just the chips (Team cards show the bar inside the card's detail). */
export { KIND_LABEL };

/**
 * "Save to Brain": pick a note and edit the text, then send it to the review queue.
 * @param {{ text: string, seat: string, seatId?: string, modelId?: string, from?: object, file?: string, why?: string, title?: string }} opts
 */
export function saveToBrainDialog({ text, seat, seatId, modelId, from, file = "learnings.md", why = "", title = "Save to Brain" }) {
  const choices = [
    ["learnings.md", "learnings.md (what worked)"],
    ["corrections.md", "corrections.md (a rule or fix)"],
    ["me/README.md", "me/README.md (about you)"],
    ["other", "Another note..."],
  ];
  const known = choices.some(([v]) => v === file);
  const select = h("select", { class: "input", "aria-label": "Which note" }, choices.map(([v, label]) => h("option", { value: v, selected: v === (known ? file : "other") }, label)));
  const other = h("input", { class: "input", type: "text", value: known ? "projects/my-project.md" : file, "aria-label": "Note name, for example projects/bakery.md", hidden: known });
  select.addEventListener("change", () => {
    other.hidden = select.value !== "other";
    if (!other.hidden) other.focus();
  });
  const box = h("textarea", { class: "input saw-save-text", rows: 8, "aria-label": "What to save" });
  box.value = text.length > 1500 ? `${text.slice(0, 1500).replace(/\s+\S*$/, "")} ...` : text;
  const error = h("p", { class: "saw-save-error", role: "alert", hidden: true });
  const send = h("button", { type: "button", class: "btn btn-primary" }, "Send for review");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({
    title,
    content: h(
      "div",
      { class: "saw-save" },
      h("p", { class: "muted" }, `Nothing changes yet. This goes to the Brain's review queue as a suggestion from ${seat}, and you approve it there.`),
      h("label", { class: "field-label" }, "Note", select),
      other,
      h("label", { class: "field-label" }, "Text", box),
      error,
    ),
    actions: [send, cancel],
  });
  cancel.addEventListener("click", () => close());
  send.addEventListener("click", async () => {
    const target = select.value === "other" ? other.value.trim() : select.value;
    const result = await proposeChange({ file: target, action: "append", text: box.value, why, seat, seatId, modelId, from });
    if (!result.ok) {
      error.hidden = false;
      error.textContent = result.error;
      return;
    }
    close();
    announce("Sent to the Brain for your review");
    showBanner({ ok: true, message: `Sent to the Brain's review queue (${result.proposal.file}). Nothing changes until you approve it.`, actionLabel: "Open Brain", action: "openBrain" });
  });
}
