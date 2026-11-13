// agentIdentity.js – the "Edit identity" dialog: an agent's name, its usual
// model, a sketch icon and an accent color (the look on the Team board).
// Opened from Settings > Agents and from a board card's menu.
//
// The icon and color pickers are radio groups, so a keyboard or screen-reader
// user can use them like any set of radio buttons.

import { h, announce } from "./dom.js";
import { state, savePersonas, usableModels } from "../state.js";
import { modelLabel } from "../lib/providers/index.js";
import { agentModelChoices } from "../lib/personas.js";
import { AGENT_ICONS, ACCENTS, lookOf, accentHex, iconSvg } from "../lib/agentLook.js";
import { infoDialog } from "./focus.js";

/**
 * An agent's icon, drawn in its accent color (both themes; see .agent-accent in team.css).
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

/** An agent's icon in its own color. */
export function agentIconFor(agent, extraClass = "") {
  const look = lookOf(agent);
  return agentIconEl(look.icon, look.color, extraClass);
}

/**
 * A row of radio buttons that works with the arrow keys.
 * NEW CONCEPT – "roving tabindex": only the chosen option is in the Tab order
 * (tabindex 0); the others have tabindex -1. Tab enters the group once, and
 * the arrow keys move the choice, like native radio buttons.
 * @param {{label: string, options: {id: string}[], current: string, draw: (option, checked: boolean) => (Node|string)[], onPick: (id: string) => void, className: string}} p
 */
function radioGroup({ label, options, current, draw, onPick, className }) {
  const group = h("div", { class: className, role: "radiogroup", "aria-label": label });
  let chosen = current;
  const buttons = options.map((o) => {
    const b = h("button", { type: "button", role: "radio", "data-id": o.id });
    b.addEventListener("click", () => pick(o.id, false));
    return b;
  });
  function redraw() {
    buttons.forEach((b, i) => {
      const checked = options[i].id === chosen;
      b.setAttribute("aria-checked", String(checked));
      b.tabIndex = checked ? 0 : -1;
      b.replaceChildren(...draw(options[i], checked));
    });
  }
  function pick(id, focus) {
    chosen = id;
    redraw();
    onPick(id);
    if (focus) buttons.find((b) => b.dataset.id === id)?.focus();
  }
  group.addEventListener("keydown", (e) => {
    if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      return pick(options[e.key === "Home" ? 0 : options.length - 1].id, true);
    }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const at = options.findIndex((o) => o.id === chosen);
    pick(options[(at + step + options.length) % options.length].id, true);
  });
  group.append(...buttons);
  redraw();
  return group;
}

/**
 * Open the dialog for one agent. Nothing is saved until Save.
 * @param {object} agent  an entry of state.personas
 * @param {{onSaved?: () => void}} [opts]
 */
export function openIdentityDialog(agent, { onSaved } = {}) {
  const look = lookOf(agent);
  const draft = { icon: look.icon, color: look.color };

  const name = h("input", { class: "input", value: agent.name ?? "" });
  const choices = agentModelChoices(agent, usableModels(), modelLabel);
  const model = h(
    "select",
    { class: "input" },
    h("option", { value: "" }, agent.manager ? "Whatever's selected in the chat" : "No usual model (the Manager picks one)"),
    choices.map((c) => h("option", { value: c.id, selected: c.id === agent.modelId }, c.label)),
  );

  const preview = h("div", { class: "identity-preview" });
  const drawPreview = () => {
    preview.replaceChildren(agentIconEl(draft.icon, draft.color, "identity-preview-icon"), h("span", {}, name.value.trim() || "Untitled agent"));
    setAccent(preview, draft.color);
  };
  name.addEventListener("input", drawPreview);

  const icons = radioGroup({
    label: "Icon",
    className: "identity-icons",
    options: AGENT_ICONS,
    current: draft.icon,
    draw: (o) => [agentIconEl(o.id, draft.color), h("span", { class: "identity-label" }, o.label)],
    onPick: (id) => {
      draft.icon = id;
      drawPreview();
    },
  });
  const colors = radioGroup({
    label: "Color",
    className: "identity-colors",
    options: ACCENTS,
    current: draft.color,
    // The color's name is in the button (shown under the swatch), so screen readers say it.
    draw: (o) => [setAccent(h("span", { class: "identity-swatch agent-accent", "aria-hidden": "true" }), o.id), h("span", { class: "identity-label" }, o.label)],
    onPick: (id) => {
      draft.color = id;
      // Redraw the icons in the new color.
      icons.querySelectorAll(".agent-icon").forEach((el) => setAccent(el, id));
      drawPreview();
    },
  });
  drawPreview();

  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");
  const save = h("button", { type: "button", class: "btn btn-primary" }, "Save");
  const close = infoDialog({
    title: `Edit identity: ${agent.name}`,
    content: h(
      "div",
      { class: "identity-form" },
      preview,
      h("label", { class: "field" }, h("span", {}, "Name"), name),
      h("label", { class: "field" }, h("span", {}, "Assigned model"), model),
      h("div", { class: "field" }, h("span", { class: "identity-heading" }, "Icon"), icons),
      h("div", { class: "field" }, h("span", { class: "identity-heading" }, "Color"), colors),
    ),
    actions: [cancel, save],
  });
  cancel.addEventListener("click", () => close());
  save.addEventListener("click", async () => {
    agent.name = name.value.trim() || "Untitled agent";
    if (model.value) agent.modelId = model.value;
    else delete agent.modelId;
    agent.icon = draft.icon;
    agent.color = draft.color;
    close();
    await savePersonas();
    announce(`${agent.name} saved`);
    onSaved?.();
  });
  name.focus();
}

/** Find an agent by id and open its dialog (for buttons that only know the id). */
export function openIdentityById(agentId, opts) {
  const agent = state.personas.find((p) => p.id === agentId);
  if (agent) openIdentityDialog(agent, opts);
}
