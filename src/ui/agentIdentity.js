// agentIdentity.js – the agent identity dialog ("Edit Agent Identity" / "New Agent"):
// name, assigned model, a character portrait and a board accent color, and
// for a new agent also what it does and its instructions.
// Opened from Settings > Agents, the Team dock's Agents tab (pencil Edit, + New Agent)
// and a board card's details.
//
// The portrait and color pickers are radio groups, so a keyboard or
// screen-reader user can use them like any set of radio buttons.

import { h, icon, announce } from "./dom.js";
import { state, savePersonas, usableModels } from "../state.js";
import { modelLabel, findModel } from "../lib/providers/index.js";
import { agentModelChoices } from "../lib/personas.js";
import { newId } from "../lib/chats.js";
import { AGENT_ICONS, ACCENTS, lookOf, accentHex, iconSvg, portraitSvg } from "../lib/agentLook.js";

/**
 * An agent's small sketch (always exactly 20 x 20), drawn in its accent color
 * (both themes; see .agent-accent in team.css).
 * The SVG text comes from agentLook.js (our own fixed strings), so innerHTML is safe here.
 * @param {string} iconId
 * @param {string} colorId
 * @param {string} [extraClass]
 */
export function agentIconEl(iconId, colorId, extraClass = "") {
  const span = h("span", { class: `agent-icon agent-accent ${extraClass}`.trim(), "aria-hidden": "true" });
  span.innerHTML = iconSvg(iconId);
  // The small sketches are always exactly 20 x 20 (also set on the SVG itself, so no CSS can stretch them).
  span.firstElementChild.setAttribute("width", "20");
  span.firstElementChild.setAttribute("height", "20");
  setAccent(span, colorId);
  return span;
}

/** Put an accent color on an element as CSS variables (team.css picks the one for the theme). */
export function setAccent(el, colorId) {
  el.style.setProperty("--agent-dark", accentHex(colorId, "dark"));
  el.style.setProperty("--agent-light", accentHex(colorId, "light"));
  return el;
}

/** An agent's small sketch in its own color. */
export function agentIconFor(agent, extraClass = "") {
  const look = lookOf(agent);
  return agentIconEl(look.icon, look.color, extraClass);
}

/** A big portrait for the dialog's tiles (our own fixed SVG text), 72 px. */
function portraitEl(iconId) {
  const span = h("span", { class: "identity-portrait", "aria-hidden": "true" });
  span.innerHTML = portraitSvg(iconId, 72);
  return span;
}

/**
 * An agent's detailed portrait in its accent color, exactly `size` px square:
 * 48 on board cards, 36 in the dock, 28 on the Manager node (v0.99.8).
 * Decoration only (the name is always written next to it), so aria-hidden.
 * @param {string} iconId
 * @param {string} colorId
 * @param {number} size
 * @param {string} [extraClass]
 */
export function agentPortraitEl(iconId, colorId, size, extraClass = "") {
  const span = h("span", { class: `agent-portrait agent-accent ${extraClass}`.trim(), "aria-hidden": "true" });
  span.innerHTML = portraitSvg(iconId, size); // our own fixed SVG text, so innerHTML is safe
  setAccent(span, colorId);
  return span;
}

/**
 * The text of a model in the Assigned model list: "(Local)" for models on this
 * PC, "(your plan)" for subscription apps (only if the name doesn't say so
 * already), nothing extra for API models. No plan names are made up.
 */
export function modelOptionText(choice) {
  if (choice.missing) return choice.label;
  const model = findModel(choice.id);
  if (choice.kind === "local" || model?.kind === "local") return `${choice.label} (Local)`;
  if (model?.subscription && !/your plan/i.test(choice.label)) return `${choice.label} (your plan)`;
  return choice.label;
}

/**
 * A set of radio buttons that works with the arrow keys, Home and End.
 * NEW CONCEPT – "roving tabindex": only the chosen option is in the Tab order
 * (tabindex 0); the others have tabindex -1. Tab enters the group once, and
 * the arrow keys move the choice, like native radio buttons.
 * @param {{label: string, options: {id: string, label: string}[], current: string, draw: (option) => (Node|string)[], onPick: (id: string) => void, className: string, named?: boolean}} p
 *   named: the option's name goes in aria-label (for options that show no text, like color swatches)
 */
function radioGroup({ label, options, current, draw, onPick, className, named = false }) {
  const group = h("div", { class: className, role: "radiogroup", "aria-label": label });
  let chosen = current;
  const buttons = options.map((o) => {
    const b = h("button", { type: "button", role: "radio", "data-id": o.id, ...(named ? { "aria-label": o.label, title: o.label } : {}) }, draw(o));
    b.addEventListener("click", () => pick(o.id, false));
    return b;
  });
  function redraw() {
    buttons.forEach((b, i) => {
      const checked = options[i].id === chosen;
      b.setAttribute("aria-checked", String(checked));
      b.tabIndex = checked ? 0 : -1;
    });
  }
  function pick(id, focus) {
    chosen = id;
    redraw();
    onPick(id);
    if (focus) buttons.find((b) => b.dataset.id === id)?.focus();
  }
  group.addEventListener("keydown", (e) => {
    let next = null;
    if (e.key === "Home") next = options[0];
    else if (e.key === "End") next = options.at(-1);
    else {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (step) next = options[(options.findIndex((o) => o.id === chosen) + step + options.length) % options.length];
    }
    if (!next) return;
    e.preventDefault();
    pick(next.id, true);
  });
  group.append(...buttons);
  redraw();
  return group;
}

/**
 * A field whose label shows inside the box as a muted prefix ("Agent Name: …").
 * It's a real <label>, so clicking the prefix focuses the input and screen readers read it.
 */
function prefixField(prefix, control) {
  return h("label", { class: "identity-boxfield" }, h("span", { class: "identity-prefix" }, prefix), control);
}

/**
 * Open the dialog.
 * @param {object|null} agent  an entry of state.personas, or null for a new agent
 * @param {{onSaved?: (agent: object) => void}} [opts]
 */
function openDialog(agent, { onSaved } = {}) {
  const creating = !agent;
  const look = lookOf(agent ?? { id: "new" });
  const draft = { icon: creating ? "scribe" : look.icon, color: creating ? "slate" : look.color };
  const returnTo = document.activeElement;

  // Name and Assigned model, side by side.
  const name = h("input", { class: "identity-input", value: agent?.name ?? "", placeholder: "e.g. Software Engineer", "aria-required": "true" });
  const choices = agentModelChoices(agent ?? {}, usableModels(), modelLabel);
  const model = h(
    "select",
    { class: "identity-input" },
    h("option", { value: "" }, agent?.manager ? "The chat's model" : "None (the Manager picks)"),
    choices.map((c) => h("option", { value: c.id, selected: c.id === agent?.modelId }, modelOptionText(c))),
  );

  // New agents only: what it does (the Manager reads it) and its instructions. Both are required.
  const description = h("input", { class: "input", placeholder: "e.g. Writes and reviews Python scripts for GIS work", "aria-required": "true" });
  const instructions = h("textarea", { class: "input", rows: "4", placeholder: "e.g. You are a senior Python developer. Write clear, tested code and explain it briefly.", "aria-required": "true" });
  const errorEl = h("p", { class: "field-error", role: "alert" });

  const portraits = radioGroup({
    label: "Customize Persona Portrait",
    className: "identity-tiles",
    options: AGENT_ICONS,
    current: draft.icon,
    draw: (o) => [portraitEl(o.id), h("span", { class: "identity-tile-label" }, o.label)],
    onPick: (id) => (draft.icon = id),
  });
  const colors = radioGroup({
    label: "Choose Board Accent Color",
    className: "identity-swatches",
    options: ACCENTS,
    current: draft.color,
    named: true, // the swatches show no words, so each one's name is its aria-label
    draw: (o) => [setAccent(h("span", { class: "identity-swatch agent-accent", "aria-hidden": "true" }), o.id)],
    onPick: (id) => {
      draft.color = id;
      setAccent(dialog, id); // the selected tile's border and glow use the chosen color
    },
  });

  const title = creating ? "New Agent" : "Edit Agent Identity";
  const closeBtn = h("button", { type: "button", class: "icon-btn identity-close", "aria-label": "Close" }, icon("close"));
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const save = h("button", { type: "button", class: "btn btn-primary" }, "Save Changes");

  const dialog = h(
    "dialog",
    { class: "identity-dialog agent-accent", "aria-labelledby": "identity-title", "aria-describedby": "identity-sub" },
    h(
      "div",
      { class: "identity-head" },
      h("div", {}, h("h2", { id: "identity-title" }, title), h("p", { id: "identity-sub", class: "muted" }, "Configure the visual style of the agent on the workspace board.")),
      closeBtn,
    ),
    // The body scrolls on its own when the window is short; the head and the buttons stay put.
    h(
      "div",
      { class: "identity-body" },
      h("div", { class: "identity-row" }, prefixField("Agent Name:", name), prefixField("Assigned Model:", model)),
      creating
        ? h(
            "div",
            { class: "identity-create" },
            h("label", { class: "field" }, h("span", {}, "What does this agent do?"), description),
            h("label", { class: "field" }, h("span", {}, "Instructions"), instructions),
          )
        : null,
      h("section", { class: "identity-section" }, h("h3", {}, "Customize Persona Portrait"), h("p", { class: "muted" }, "Select character outline"), portraits),
      h("section", { class: "identity-section" }, h("h3", {}, "Choose Board Accent Color"), h("p", { class: "muted" }, "Border highlight hue"), colors),
      errorEl,
    ),
    h("div", { class: "identity-foot" }, cancel, save),
  );
  setAccent(dialog, draft.color);

  const close = () => dialog.open && dialog.close();
  dialog.addEventListener("close", () => {
    dialog.remove();
    if (returnTo?.isConnected) returnTo.focus();
  });
  closeBtn.addEventListener("click", close);
  cancel.addEventListener("click", close);
  save.addEventListener("click", async () => {
    // Plain-English problems, with focus on the field to fix.
    const problem = !name.value.trim()
      ? ["Give the agent a name.", name]
      : creating && !description.value.trim()
        ? ["Say in a few words what this agent does. The Manager reads this to pick agents.", description]
        : creating && !instructions.value.trim()
          ? ["Write the agent's instructions: the role and ground rules the AI follows.", instructions]
          : null;
    if (problem) {
      errorEl.textContent = problem[0];
      problem[1].focus();
      return;
    }
    const target = agent ?? { id: newId(), onTeam: true }; // a new agent joins the team (Active), like the presets
    target.name = name.value.trim();
    if (model.value) target.modelId = model.value;
    else delete target.modelId;
    target.icon = draft.icon;
    target.color = draft.color;
    if (creating) {
      target.description = description.value.trim();
      target.instructions = instructions.value.trim();
      state.personas.push(target);
    }
    close();
    await savePersonas();
    announce(creating ? `${target.name} created` : `${target.name} saved`);
    onSaved?.(target);
  });

  document.body.append(dialog);
  dialog.showModal(); // a modal <dialog> keeps focus inside it, and Esc closes it
  name.focus();
}

/** Edit an agent's identity. Nothing is saved until Save Changes. */
export function openIdentityDialog(agent, opts) {
  openDialog(agent, opts);
}

/** Create a new agent (it can then be pulled into the Team). */
export function openNewAgentDialog(opts) {
  openDialog(null, opts);
}

/** Find an agent by id and open its dialog (for buttons that only know the id). */
export function openIdentityById(agentId, opts) {
  const agent = state.personas.find((p) => p.id === agentId);
  if (agent) openDialog(agent, opts);
}
