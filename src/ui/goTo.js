// goTo.js – "Go to anything" (Ctrl+K): one box to jump to a place, a chat,
// a project, a Brain note or a Settings page. Up/Down to move, Enter to open, Esc to close.
// Projects and notes are read only when the box opens, so nothing is loaded at startup.

import { h, icon, render } from "./dom.js";
import { state, setMode } from "../state.js";
import { rankItems } from "../lib/goTo.js";
import { liveItems } from "../lib/items.js";

const PLACES = [
  ["Home", "today", "home"],
  ["Chats", "chat", "chat"],
  ["Workspace", "workspace", "table"],
  ["Brain", "brain", "brain"],
  ["History", "history", "clock"],
  ["Usage", "usage", "chart"],
  ["Settings", "settings", "gear"],
];
const SETTINGS = [
  ["Models", "models"],
  ["Appearance", "appearance"],
  ["API keys", "keys"],
  ["Subscriptions", "subscriptions"],
  ["Agents", "personas"],
  ["Pricing", "pricing"],
  ["Privacy", "privacy"],
  ["Experiments", "experiments"],
  ["About", "about"],
];

let dialog = null;

async function gather() {
  const items = [
    ...PLACES.map(([label, mode, ic]) => ({ kind: "Place", label, icon: ic, run: () => setMode(mode) })),
    ...SETTINGS.map(([label, id]) => ({ kind: "Settings", label, icon: "gear", run: () => setMode("settings", { settingsSection: id }) })),
    ...liveItems(state.chats).map((c) => ({
      kind: "Chat",
      label: c.title || "Untitled chat",
      icon: "chat",
      run: async () => (await import("./sidebar.js")).openChat(c.id),
    })),
  ];
  // Projects and notes: best effort (the browser preview has neither).
  try {
    const { listProjects } = await import("../lib/workspace/projects.js");
    for (const p of await listProjects()) {
      items.push({ kind: "Project", label: p.name, icon: "table", run: async () => (await import("./workspaceView.js")).openWorkspaceProject(p.folder) });
    }
  } catch {
    /* no projects folder */
  }
  try {
    const { listNotes } = await import("../lib/brain/store.js");
    for (const n of await listNotes()) {
      items.push({ kind: "Note", label: n.path.split("/").pop(), detail: n.path, icon: "note", run: async () => (await import("./brainView.js")).showInBrain({ path: n.path, view: "note" }) });
    }
  } catch {
    /* no Brain yet */
  }
  return items;
}

export async function openGoTo() {
  if (dialog) return dialog.querySelector("input")?.focus();
  const returnTo = document.activeElement;
  let items = [];
  let shown = [];
  let active = 0;
  const input = h("input", {
    class: "input goto-input",
    type: "search",
    placeholder: "Go to a chat, project, note, or setting",
    "aria-label": "Go to anything",
    role: "combobox",
    "aria-expanded": "true",
    "aria-controls": "goto-list",
    autocomplete: "off",
  });
  const list = h("ul", { class: "goto-list", id: "goto-list", role: "listbox", "aria-label": "Results" });
  const draw = () => {
    shown = rankItems(items, input.value);
    active = Math.min(active, Math.max(0, shown.length - 1));
    input.setAttribute("aria-activedescendant", shown.length ? `goto-${active}` : "");
    render(
      list,
      shown.length
        ? shown.map((it, i) =>
            h(
              "li",
              { id: `goto-${i}`, role: "option", class: "goto-row", "aria-selected": String(i === active), onclick: () => pick(it), onmousemove: () => i !== active && ((active = i), draw()) },
              icon(it.icon),
              h("span", { class: "goto-label" }, it.label),
              h("span", { class: "faint goto-kind" }, it.detail && it.kind === "Note" ? it.detail : it.kind),
            ),
          )
        : h("li", { class: "goto-empty muted" }, items.length ? "Nothing matches. Try fewer letters." : "Loading..."),
    );
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  const close = () => dialog?.open && dialog.close();
  const pick = (it) => {
    close();
    it.run();
  };
  input.addEventListener("input", () => ((active = 0), draw()));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") (e.preventDefault(), (active = Math.min(active + 1, shown.length - 1)), draw());
    else if (e.key === "ArrowUp") (e.preventDefault(), (active = Math.max(active - 1, 0)), draw());
    else if (e.key === "Enter" && shown[active]) (e.preventDefault(), pick(shown[active]));
  });
  dialog = h("dialog", { class: "goto", "aria-label": "Go to anything" }, h("div", { class: "goto-body" }, h("div", { class: "goto-search" }, icon("search"), input), list, h("p", { class: "faint goto-hint" }, "Up and Down to move · Enter to open · Esc to close")));
  dialog.addEventListener("click", (e) => e.target === dialog && close()); // click outside
  dialog.addEventListener("close", () => {
    dialog.remove();
    dialog = null;
    if (returnTo?.isConnected && document.activeElement === document.body) returnTo.focus?.();
  });
  document.body.append(dialog);
  dialog.showModal();
  draw();
  items = await gather();
  draw();
}
