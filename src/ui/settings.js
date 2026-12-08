// settings.js – Settings: Models, API keys, Personas, Pricing, Privacy, Experiments, About.
// Every change is saved right away (no Save button to forget), except the
// persona editor, which has its own Save.

import { h, icon, render, renderKeepingFocus, toggle, kindChip, announce } from "./dom.js";
import { state, on, emit, saveSettings, setExperiment, savePersonas, deleteChats, saveInsights, refreshModels, usableModels } from "../state.js";
import { exportAll, listBody } from "./sidebar.js";
import { openModelsFolderDialog } from "./modelsFolder.js";
import { set } from "../lib/storage.js";
import { CLOUD_MODELS, unloadAll, CLI_MODELS, OTHER_PLANS, openSignIn, planUsage, PROVIDERS, providerById } from "../lib/providers/index.js";
import { agentsPage } from "./agentsPage.js";
import { openServiceSetup } from "./addAi.js";
import { SERVICES } from "../lib/keys.js";
import { connectCard, openConnectPanel } from "./connect.js";
import { PRICES, PRICES_UPDATED, priceFor } from "../lib/pricing.js";
import { formatUsd } from "../lib/costs.js";
import { friendlyError } from "../lib/errors.js";
import { confirmDialog } from "./focus.js";
import { findCity } from "../lib/weather.js";
import { openExternal, startOllamaAndWait, hooks } from "../actions.js";
import { THEMES, TEXT_SIZES } from "../lib/theme.js";
import { recentLog, openLogFolder } from "../lib/applog.js";
import { retiringModels, swapModelInSettings, savedModelIds, swapModelInSeats } from "../lib/retired.js";
import { listProjects, loadProject, saveProject } from "../lib/workspace/projects.js";
import { workspaceFolder } from "./lazyViews.js";
import { wordmark } from "./logo.js";
// Vite can import a JSON file directly. Reading the version from package.json
// keeps the About page in step with the real version (no hand-typed number).
import pkg from "../../package.json";

const SECTIONS = [
  { id: "models", label: "Models" },
  { id: "appearance", label: "Appearance" },
  { id: "keys", label: "API keys" },
  { id: "subscriptions", label: "Subscriptions" },
  { id: "tools", label: "Tools (MCP)" },
  { id: "personas", label: "Agents" },
  { id: "pricing", label: "Pricing" },
  { id: "privacy", label: "Privacy" },
  { id: "experiments", label: "Experiments" },
  { id: "about", label: "About" },
];

let viewEl;

export function initSettings(container) {
  viewEl = container;
  for (const event of ["models", "personas"]) on(event, () => state.mode === "settings" && renderSettings());
}

let toolsModule = null;
let ollamaOpen = null; // keeps the Local models (Ollama) fold steady across Settings redraws

export function renderSettings() {
  const nav = h(
    "nav",
    { class: "settings-nav", "aria-label": "Settings sections" },
    SECTIONS.filter((s) => s.id !== "personas").map((s) => // Agents has its own place on the rail
      h(
        "button",
        {
          type: "button",
          class: "sub-link",
          "aria-current": state.settingsSection === s.id ? "page" : null,
          onclick: () => {
            state.settingsSection = s.id;
            renderSettings();
            emit("settingsSection"); // the sidebar's Agents link shows when it's open
            viewEl.querySelector(".settings-body h1")?.focus();
          },
        },
        s.label,
      ),
    ),
  );
  // The section list lives in the app's list column (next to the rail). Agents has its own list.
  if (state.settingsSection !== "personas") renderKeepingFocus(listBody("settings"), nav);
  const builders = { models, appearance, keys, subscriptions,     tools: () => {
      // Settings > Tools loads its code the first time it opens; after that it draws at once.
      if (toolsModule) return toolsModule.toolsPage(renderSettings);
      const box = h("div", {}, h("p", { class: "muted" }, "Loading..."));
      import("./toolsSettings.js")
        .then((m) => ((toolsModule = m), render(box, m.toolsPage(renderSettings))))
        .catch(() => render(box, h("p", { class: "muted" }, "The Tools page couldn't load. Open another Settings page and come back, or restart Roundtable.")));
      return box;
    }, personas, pricing, privacy, experiments, about };
  const section = SECTIONS.find((s) => s.id === state.settingsSection) ?? SECTIONS[0];
  // Redrawing replaces the elements; renderKeepingFocus puts focus back on
  // the matching control so keyboard users don't lose their place.
  renderKeepingFocus(
    viewEl,
    h(
      "div",
      { class: "settings" },
      h("div", { class: "settings-body" }, h("div", {}, h("h1", { tabindex: "-1" }, section.label), builders[section.id]())),
    ),
  );
}

/** One row: title + description on the left, a control on the right. */
function row(title, description, control) {
  return h("div", { class: "setting-row" }, h("div", {}, h("div", { class: "setting-title" }, title), description ? h("p", {}, description) : null), control);
}

// ---------- Subscriptions (Advanced: use my subscription app) ----------
function subscriptions() {
  const on = state.settings.subscriptions ?? {};
  const cards = CLI_MODELS.filter((m) => m.offered !== false || on[m.tool]).map((m) => {
    const installed = state.cliFound.includes(m.tool);
    const usage = planUsage[m.tool];
    const status = installed
      ? h("p", { class: "ok-line" }, icon("check"), `${m.app} is installed.`, usage ? ` Plan use: ${usage.pct}% of your ${usage.window.replace("_", "-")} limit.` : "")
      : h("p", { class: "muted", style: "margin:0" }, `${m.app} isn't installed on this PC yet.`);
    return h(
      "div",
      { class: "sub-card" },
      row(
        h("span", {}, m.service, " ", h("span", { class: "chip" }, m.plan)),
        installed
          ? `Turn on to add "${m.label}" to your AIs. Answers use your plan, with no per-question cost.`
          : `Install ${m.app}, open it once in a terminal and sign in, then click Check again.`,
        toggle({
          label: `Use ${m.app} in Roundtable`,
          checked: Boolean(on[m.tool]) && installed,
          onChange: async (value) => {
            if (!installed) return renderSettings(); // can't turn on something that isn't there
            await saveSettings({ subscriptions: { ...state.settings.subscriptions, [m.tool]: value } });
            await refreshModels();
          },
        }),
      ),
      status,
      h(
        "div",
        { class: "row-actions" },
        installed
          ? h(
              "button",
              {
                type: "button",
                class: "btn",
                onclick: async () => {
                  try {
                    await openSignIn(m.tool);
                    announce(`${m.app} opened in a new window`);
                  } catch (err) {
                    announce(String(err));
                  }
                },
              },
              "Sign in",
            )
          : h("button", { type: "button", class: "btn", onclick: () => openExternal(m.getUrl) }, `Get ${m.app}`),
        installed ? h("span", { class: "faint" }, m.signIn) : null,
      ),
    );
  });
  return [
    h(
      "p",
      { class: "muted" },
      "Advanced: if you pay for Claude Pro/Max, ChatGPT Plus/Pro or use a Google account, Roundtable can use the official app for that plan instead of an API key. ",
      "You install the app and sign in inside it yourself. Roundtable never sees your password or login.",
    ),
    h(
      "p",
      { class: "muted" },
      "Good to know: this is for personal use on your own PC, and each company's terms apply. Check them before relying on it. ",
      "Anthropic doesn't let other apps offer a Claude.ai login, so Roundtable only talks to Claude Code, which you sign in to yourself.",
    ),
    cards,
    h("div", {}, h("button", { type: "button", class: "btn", onclick: async () => (await refreshModels(), renderSettings(), announce("Checked for apps")) }, "Check again")),
    h("h2", {}, "Other accounts and plans"),
    otherPlans(),
  ];
}

/** Ollama sign-in, plans that work through a key, and plans no app can use. */
function otherPlans() {
  const sel = h("select", { class: "input", "aria-label": "Account or plan", style: "max-width:360px" }, OTHER_PLANS.map((p, i) => h("option", { value: String(i) }, `${p.service} · ${p.plan ?? "not possible"}`)));
  const detail = h("div", { class: "sub-card" });
  const draw = () => {
    const p = OTHER_PLANS[Number(sel.value)];
    let action = null;
    if (p.kind === "signin") {
      const installed = state.cliFound.includes(p.tool);
      action = installed
        ? h("button", { type: "button", class: "btn btn-primary", onclick: () => openSignIn(p.tool).then(() => announce("Sign-in window opened")).catch((e) => announce(String(e))) }, "Sign in")
        : h("button", { type: "button", class: "btn", onclick: () => openExternal(p.getUrl) }, "Get Ollama");
    } else if (p.kind === "key") {
      const sp = providerById(p.provider);
      const connected = Boolean(state.apiKeys[p.provider]?.trim());
      const b = h("button", { type: "button", class: connected ? "btn" : "btn btn-primary" }, connected ? "Change models" : `Connect ${sp.name}`);
      b.addEventListener("click", () => openServiceSetup(sp, b));
      action = b;
    }
    render(
      detail,
      h("div", { class: "setting-title" }, p.service, p.plan ? h("span", { class: "chip", style: "margin-left:8px" }, p.plan) : null),
      h("p", { class: "muted", style: "margin:0" }, p.about),
      action ? h("div", { class: "row-actions" }, action) : null,
    );
  };
  sel.addEventListener("change", draw);
  draw();
  return [h("p", { class: "muted" }, "Pick an account or plan to see how it works with Roundtable."), sel, detail];
}

// ---------- Appearance ----------
/** A row of buttons where one is chosen (like radio buttons). */
function choiceGroup(label, options, current, onPick) {
  return h(
    "div",
    { class: "segmented", role: "group", "aria-label": label },
    options.map((o) => h("button", { type: "button", "aria-pressed": String(o.id === current), onclick: () => onPick(o.id) }, o.label)),
  );
}

function appearance() {
  return [
    row(
      "Theme",
      "Light, dark, or follow your Windows setting.",
      choiceGroup("Theme", THEMES, state.settings.theme, async (id) => {
        await saveSettings({ theme: id });
        renderSettings();
      }),
    ),
    row(
      "Text size",
      "Makes everything in Roundtable bigger or smaller.",
      choiceGroup("Text size", TEXT_SIZES, state.settings.textSize, async (id) => {
        await saveSettings({ textSize: id });
        renderSettings();
      }),
    ),
    row(
      "Calm office",
      "The pixel office in Projects draws fewer frames and skips its surprise visits. Helps a slower PC. (It never draws while it's hidden; with Reduce motion in Windows it stands still.)",
      toggle({ label: "Calm office", checked: state.settings.calmOffice === true, onChange: (on) => saveSettings({ calmOffice: on }) }),
    ),
    row(
      "Break-room weather",
      "Type your city (e.g. Austin, TX) and the office people chat about the real weather there. It comes from Open-Meteo (free, no account): the city name is sent when you press Save, to find it, then only its map position, every 30 minutes. Leave empty to turn off. Never in Private mode.",
      weatherBox(),
    ),
    row(
      "Explain this failure",
      "When a project task gets stuck, a button opens a chat where a free AI on this PC (or cheap DeepSeek) explains why and suggests a better prompt. Nothing runs until you click it.",
      toggle({ label: "Show the Explain this failure button", checked: state.settings.failureCoach !== false, onChange: (on) => saveSettings({ failureCoach: on }) }),
    ),
  ];
}

// ---------- Models ----------
function models() {
  const all = state.allModels;
  const hidden = new Set(state.settings.hiddenModels);
  const hasLocal = all.some((m) => m.kind === "local");
  const cloudFirst = Boolean(state.settings.cloudOnly && !state.ollamaRunning && !hasLocal);
  const ollamaLine = state.ollamaRunning
    ? h("p", { class: "ok-line" }, icon("check"), "Ollama is running.")
    : h(
        "div",
        { class: "row-actions" },
        h(
          "p",
          { class: "muted", style: "margin:0" },
          cloudFirst
            ? "You chose cloud models only. Start Ollama anytime if you want free models on this PC."
            : friendlyError(state.ollamaError).message,
        ),
        h("button", { type: "button", class: "btn", onclick: async () => { if (state.settings.cloudOnly) await saveSettings({ cloudOnly: false }); await startOllamaAndWait(); } }, "Start Ollama"),
      );
  const folderRow = row(
    "Where models are stored",
    "Local models are big (2–40 GB each). Put them on a drive with plenty of free space.",
    h("button", { type: "button", class: "btn", "aria-haspopup": "dialog", onclick: () => openModelsFolderDialog() }, "Choose folder…"),
  );

  const rows = all.map((m) => {
    const items = [
      row(
        h("span", {}, m.label, " ", kindChip(m.kind)),
        m.disabled ? m.disabledReason : m.description,
        toggle({
          label: `Show ${m.label} in picker`,
          checked: !hidden.has(m.id),
          onChange: async (show) => {
            const next = new Set(state.settings.hiddenModels);
            if (show) next.delete(m.id);
            else next.add(m.id);
            await saveSettings({ hiddenModels: [...next] });
            await refreshModels();
          },
        }),
      ),
    ];
    if (m.kind === "local" && m.canThink) {
      items.push(
        row(
          h("span", { class: "muted" }, "Let it think first (slower, sometimes smarter)"),
          `${m.label} can reason step by step before answering. Off is faster, which helps on slower PCs.`,
          toggle({
            label: `Let ${m.label} think first`,
            checked: Boolean(state.settings.thinkModels[m.id]),
            onChange: (on) => saveSettings({ thinkModels: { ...state.settings.thinkModels, [m.id]: on } }),
          }),
        ),
      );
    }
    return items;
  });

  const defaultSelect = h(
    "select",
    { class: "input", id: "default-model", style: "max-width:320px" },
    h("option", { value: "" }, "First available model"),
    usableModels().map((m) => h("option", { value: m.id, selected: m.id === state.settings.defaultModelId }, m.label)),
  );
  defaultSelect.addEventListener("change", () => saveSettings({ defaultModelId: defaultSelect.value || null }));

  const emptyModels = h(
    "div",
    { class: "row-actions" },
    h("p", { class: "muted", style: "margin:0" }, "No models yet. Add an API key, sign in to a subscription, or add a local model."),
    h(
      "button",
      {
        type: "button",
        class: "btn btn-primary",
        onclick: () => {
          state.settingsSection = "keys";
          renderSettings();
          emit("settingsSection");
        },
      },
      "Open API keys",
    ),
  );

  const localFold = h(
    "details",
    { class: "sub-card", open: (ollamaOpen ?? !cloudFirst) ? true : null },
    h(
      "summary",
      { class: "setting-title", style: "display:flex;align-items:center;gap:8px;cursor:pointer" },
      icon("chevron"),
      "Local models (Ollama)",
      h("span", { class: "faint", style: "margin-left:auto;font-weight:400" }, state.ollamaRunning ? "Running" : cloudFirst ? "Off (cloud-only)" : "Not running"),
    ),
    h("div", { style: "margin-top:12px" }, ollamaLine, folderRow, memorySettings()),
  );
  localFold.addEventListener("toggle", () => (ollamaOpen = localFold.open));

  return [
    retiringNotes(),
    h("h2", {}, "Connected models"),
    all.length ? rows : emptyModels,
    h("label", { class: "field" }, h("span", {}, "Default model for new chats"), defaultSelect),
    h("div", {}, h("button", { type: "button", class: "btn", onclick: () => hooks.openWizard("model") }, icon("plus"), "Add model")),
    localFold,
  ];
}

/**
 * "Free the model's memory": how long Ollama keeps a local model in memory
 * after it answers. Shorter frees RAM sooner; longer makes the next answer start faster.
 */
const KEEP_ALIVE_CHOICES = [
  { value: 0, label: "After each answer", note: "Frees memory right away. The next answer starts slower." },
  { value: "1m", label: "After 1 minute", note: "A good balance (default)." },
  { value: "5m", label: "After 5 minutes", note: "Ollama's own default. Fastest follow-up answers." },
];

function memorySettings() {
  const current = state.settings.keepAlive ?? "1m";
  const status = h("p", { class: "muted", role: "status", style: "margin:0" });
  const freeBtn = h("button", { type: "button", class: "btn", disabled: !state.ollamaRunning }, "Free memory now");
  freeBtn.addEventListener("click", async () => {
    freeBtn.disabled = true;
    const n = await unloadAll();
    status.textContent = n ? `Freed ${n} ${n === 1 ? "model" : "models"} from memory.` : "No model was using memory.";
    freeBtn.disabled = false;
  });
  return h(
    "fieldset",
    { class: "radio-group" },
    h("legend", {}, "Free the model's memory"),
    KEEP_ALIVE_CHOICES.map((c) =>
      h(
        "label",
        { class: "radio-row" },
        h("input", {
          type: "radio",
          name: "keep-alive",
          checked: c.value === current,
          onchange: () => saveSettings({ keepAlive: c.value }),
        }),
        h("span", {}, h("span", {}, c.label), h("span", { class: "faint" }, ` · ${c.note}`)),
      ),
    ),
    h("div", { class: "row-actions", style: "align-items:center" }, freeBtn, status),
  );
}

// ---------- Models being retired ----------
// A yellow note for each saved model a company is shutting down, with a one-click switch.
function retiringNotes() {
  const list = retiringModels(savedModelIds(state.settings, state.personas));
  if (!list.length) return null;
  return h(
    "div",
    { class: "retire-notes", role: "region", "aria-label": "Models being retired" },
    list.map((r) => {
      const to = r.replacement.replace(/^api:[a-z0-9]+\//, "");
      const b = h("button", { type: "button", class: "btn" }, `Switch to ${to}`);
      b.addEventListener("click", async () => {
        await saveSettings(swapModelInSettings(state.settings, r.id, r.replacement));
        if (state.personas.some((p) => p.modelId === r.id)) {
          state.personas = state.personas.map((p) => (p.modelId === r.id ? { ...p, modelId: r.replacement } : p));
          await savePersonas();
        }
        // Workspace projects keep their own seats; swap those too (not the one open right now,
        // which would save its old seats over the change).
        let skipped = null;
        try {
          for (const proj of await listProjects()) {
            if (proj.folder === workspaceFolder()) {
              skipped = proj.name;
              continue;
            }
            const full = await loadProject(proj.folder).catch(() => null);
            const seats = full && swapModelInSeats(full.seats, r.id, r.replacement);
            if (seats) await saveProject({ ...full, seats });
          }
        } catch {
          /* no projects folder (browser preview) */
        }
        await refreshModels();
        announce(`Switched to ${to}${skipped ? `. The open project "${skipped}" wasn't changed; pick its seats again there.` : ""}`);
        renderSettings();
        // The button is gone after the redraw; keep keyboard focus on the page.
        setTimeout(() => (document.querySelector("#view-settings .retire-note button") ?? document.querySelector("#view-settings h1"))?.focus(), 0);
      });
      return h("div", { class: "retire-note" }, icon("alert"), h("span", {}, r.text), b);
    }),
  );
}

// ---------- API keys ----------
// One "Connect" card per cloud service (see connect.js).
function keys() {
  // Company tiles first; a company's models only show after you open it.
  const tile = (name, note, open) => {
    const b = h("button", { type: "button", class: "company-tile" }, h("b", {}, name), h("span", { class: "faint" }, note));
    b.addEventListener("click", () => open(b));
    return b;
  };
  const added = state.settings.addedModels ?? [];
  const countFor = (id) => added.filter((a) => a.provider === id).length;
  const noteFor = (id, needsKey = true) => {
    const n = countFor(id);
    const on = needsKey ? Boolean(state.apiKeys[id]?.trim()) : n > 0;
    return on ? (n ? `${n} ${n === 1 ? "model" : "models"} added` : "Connected") : needsKey ? "Not connected" : "Not set up";
  };
  const keyTile = (key) => tile(SERVICES[key].name, state.apiKeys[key]?.trim() ? "Connected" : "Not connected", (b) => openConnectPanel(key, b, renderSettings));
  const serviceTile = (id) => {
    const p = providerById(id);
    return tile(p.name, noteFor(p.id, p.needsKey), (b) => openServiceSetup(p, b));
  };
  const BIG = ["openai", "gemini", "grok"];
  const groups = [
    ["free", "Free or free tier"],
    ["paid", "Pay per question"],
    ["more", "More services"],
    ["local", "On this PC"],
  ];
  const more = h(
    "details",
    { class: "addai-more" },
    h("summary", {}, `More services (${PROVIDERS.filter((p) => !BIG.includes(p.id)).length})`),
    groups.map(([id, label]) => {
      const list = PROVIDERS.filter((p) => p.group === id && !BIG.includes(p.id));
      return list.length ? [h("h3", { class: "addai-group" }, label), h("div", { class: "company-tiles" }, list.map((p) => serviceTile(p.id)))] : null;
    }),
  );

  // Services already connected (or local apps with models added), as cards.
  const connected = PROVIDERS.filter((p) => (p.needsKey ? state.apiKeys[p.id]?.trim() : added.some((a) => a.provider === p.id)));
  const cards = connected.map((p) => {
    const count = added.filter((a) => a.provider === p.id).length;
    const manage = h("button", { type: "button", class: "btn" }, count ? "Change models" : "Add models");
    manage.addEventListener("click", () => openServiceSetup(p, manage));
    return h(
      "div",
      { class: "connect-card" },
      h(
        "div",
        {},
        h("div", { class: "setting-title" }, p.name),
        h("p", { class: "ok-line" }, icon("check"), p.needsKey ? "Connected" : "Ready", ` · ${count} ${count === 1 ? "model" : "models"}`),
      ),
      manage,
    );
  });

  const keyCards = Object.keys(SERVICES)
    .filter((provider) => state.apiKeys[provider]?.trim())
    .map((provider) => connectCard(provider, renderSettings));
  const total = PROVIDERS.length + Object.keys(SERVICES).length;
  return [
    h("p", { class: "muted" }, "Connect the services you want to use. Keys are saved only on this PC and are only sent to that company."),
    retiringNotes(),
    h("h2", {}, "Pick a company"),
    h("p", { class: "muted" }, `Open one to connect it and choose its models. ${total} to choose from.`),
    h("div", { class: "company-tiles" }, keyTile("claude"), serviceTile("openai"), serviceTile("gemini"), serviceTile("grok"), keyTile("deepseek")),
    more,
    keyCards.length || cards.length ? h("h2", {}, "Connected") : h("p", { class: "faint" }, "Nothing connected yet."),
    keyCards,
    cards,
  ];
}

// ---------- Agents (the code calls them personas) ----------
// The page itself is in agentsPage.js.
function personas() {
  return agentsPage(renderSettings);
}

// ---------- Pricing ----------
function pricing() {
  const overrides = state.settings.priceOverrides;
  const priceInput = (modelId, field) => {
    const input = h("input", {
      class: "input",
      type: "number",
      min: "0",
      step: "0.01",
      value: priceFor(modelId, overrides) ? String(priceFor(modelId, overrides)[field] ?? "") : "",
      placeholder: "unknown",
      "aria-label": `${field === "input" ? "Input" : "Output"} price for ${modelId}, dollars per million tokens`,
    });
    input.addEventListener("change", async () => {
      const value = Number(input.value);
      if (!Number.isFinite(value) || value < 0) return renderSettings();
      const current = overrides[modelId] ?? (priceFor(modelId, overrides) ? {} : { input: 0, output: 0 });
      await saveSettings({
        priceOverrides: { ...overrides, [modelId]: { ...current, [field]: value } },
        pricesUpdated: new Date().toISOString().slice(0, 10),
      });
      renderSettings();
    });
    return input;
  };

  // Paid models people can set a price for: the built-in ones plus any added from Add an AI.
  const paid = [
    ...CLOUD_MODELS.filter((m) => PRICES[m.id]),
    ...state.allModels.filter((m) => m.provider === "compat" && m.kind === "cloud"),
  ];
  /** About 100 typical questions: each about 500 tokens in and 500 tokens out. */
  const per100 = (id) => {
    const p = priceFor(id, overrides);
    return p ? formatUsd(((p.input * 500 + p.output * 500) * 100) / 1e6, { precise: true }) : "Unknown";
  };
  const explain = (title, text) => h("div", { class: "explain" }, h("div", { class: "setting-title" }, title), h("p", { class: "muted" }, text));
  return [
    h(
      "div",
      { class: "explain-grid" },
      explain("Free on this PC", "Local AIs like Ollama run on your computer. They never cost anything."),
      explain("Your plan", "Subscription apps (like Claude Code) use the plan you already pay for. No extra cost per question; it counts toward your plan's limits."),
      explain("Pay per question", "API keys are billed by the company for each question, usually a fraction of a cent. Roundtable adds it up on the Usage page."),
    ),
    h("h2", {}, "How pay-per-question prices work"),
    h(
      "p",
      { class: "muted body-text" },
      "AIs count text in tokens. A token is about ¾ of a word, so 100 words is about 130 tokens. A typical question and answer is about 1,000 tokens. ",
      "Companies charge one price for reading your message and a different (usually higher) price for writing the answer. Both are listed in dollars per 1 million tokens.",
    ),
    h("p", { class: "muted body-text" }, "You only need to change a price if the company changes theirs, or if an AI shows \"Cost unknown\". Copy the numbers from the company's pricing page."),
    h(
      "div",
      { class: "us-scroll" },
      h(
        "table",
        { class: "price-table" },
        h(
          "thead",
          {},
          h(
            "tr",
            {},
            h("th", { scope: "col" }, "AI"),
            h("th", { scope: "col" }, "Reading your message ($ per 1M tokens)"),
            h("th", { scope: "col" }, "Writing the answer ($ per 1M tokens)"),
            h("th", { scope: "col" }, "About 100 typical questions"),
            h("th", { scope: "col" }, ""),
          ),
        ),
        h(
          "tbody",
          {},
          paid.map((m) =>
            h(
              "tr",
              {},
              h("td", {}, m.label),
              h("td", {}, priceInput(m.id, "input")),
              h("td", {}, priceInput(m.id, "output")),
              h("td", {}, per100(m.id)),
              h("td", {}, priceFor(m.id, overrides)?.estimate ? h("span", { class: "chip" }, "Estimate") : !priceFor(m.id, overrides) ? h("span", { class: "chip" }, "Not set") : null),
            ),
          ),
        ),
      ),
    ),
    h("p", { class: "faint" }, `Built-in prices last checked: ${state.settings.pricesUpdated ?? PRICES_UPDATED}${state.settings.pricesUpdated ? " (you've edited some)" : ""}. "Estimate" means we couldn't confirm that price.`),
    h(
      "div",
      {},
      h(
        "button",
        {
          type: "button",
          class: "btn",
          disabled: !Object.keys(overrides).length,
          onclick: async () => {
            await saveSettings({ priceOverrides: {}, pricesUpdated: null });
            renderSettings();
          },
        },
        "Reset to built-in prices",
      ),
    ),
  ];
}

// ---------- Privacy ----------
function privacy() {
  /** A "clear" button with a confirm box that says exactly what goes and what stays. */
  const clearButton = (label, { title, cleared, kept, disabled, run }) =>
    h(
      "button",
      {
        type: "button",
        class: "btn btn-danger",
        disabled,
        onclick: async () => {
          const ok = await confirmDialog({
            title,
            message: `This deletes ${cleared} from this PC. It can't be undone. Not affected: ${kept}.`,
            confirmLabel: label,
            danger: true,
          });
          if (!ok) return;
          await run();
          renderSettings();
          announce(`${label}: done`);
        },
      },
      label,
    );

  return [
    row(
      "Show pictures from links",
      "Pictures linked in chats (by you or an AI) are shown in the chat. Loading one contacts the website it's on. Turn off to show plain links instead.",
      toggle({
        label: "Show pictures from links",
        checked: state.settings.showImages !== false,
        onChange: (on) => saveSettings({ showImages: on }),
      }),
    ),
    row(
      "Private mode",
      "Only models on this PC can answer. Cloud models are turned off.",
      toggle({
        label: "Private mode",
        checked: state.settings.privateMode,
        onChange: async (on) => {
          await saveSettings({ privateMode: on });
          await refreshModels();
          announce(on ? "Private mode on" : "Private mode off");
        },
      }),
    ),
    row(
      "Chat history",
      `${state.chats.length} ${state.chats.length === 1 ? "chat" : "chats"} and ${state.compares.length} saved ${state.compares.length === 1 ? "comparison" : "comparisons"} are on this PC (including the trash), plus any saved answers from the answer cache.`,
      h(
        "div",
        { class: "row-actions" },
        h("button", { type: "button", class: "btn", onclick: () => exportAll() }, "Export all…"),
        clearButton("Clear history", {
          title: "Clear chat history?",
          cleared: "all chats, saved comparisons (including the trash) and all saved answers (answer cache)",
          kept: "pinned insights, notes, saved prompts, usage totals, and your keys",
          disabled: !state.chats.length && !state.compares.length,
          run: async () => {
            await deleteChats([...state.chats, ...state.compares].map((c) => c.id));
            await set("cache", []);
            emit("activeChat");
          },
        }),
      ),
    ),
    row(
      "Old pinned insights",
      `${state.insights.length} from older versions. They were copied to the Brain's learnings.md when you updated (except any that looked like a key). Check there before clearing.`,
      clearButton("Clear insights", {
        title: "Clear all pinned insights?",
        cleared: "every pinned insight",
        kept: "chats, saved answers, usage totals, and your keys",
        disabled: !state.insights.length,
        run: async () => {
          state.insights = [];
          await saveInsights();
        },
      }),
    ),
    h("p", { class: "faint" }, "API keys are locked to your Windows account in Roundtable's data folder on this PC. Disconnect a service under API keys to remove its key."),
  ];
}

// ---------- Experiments ----------
const EXPERIMENTS = [
  { id: "cache", name: "Answer cache", text: "Ask the same question to the same model and get the earlier answer instantly, for $0. A Re-ask button gets a fresh one." },
  { id: "symbols", name: "Symbol shortcuts", text: "Start a message with * to repeat, # to summarize, ^ to flag, or ≡ to pin to the Brain. Shows a cheat sheet as you type." },
  { id: "tokenMeter", name: "Token meter", text: "Shows tokens and estimated cost under each answer, and warns when a message is very long." },
];

function experiments() {
  return [
    h("p", { class: "muted" }, "Ideas we're trying out. All are off by default."),
    EXPERIMENTS.map((x) =>
      row(x.name, x.text, toggle({ label: x.name, checked: state.settings.experiments[x.id], onChange: (on) => setExperiment(x.id, on) })),
    ),
  ];
}

// ---------- About ----------
function about() {
  return [
    wordmark({ className: "rt-wordmark-lg" }),
    h("div", { class: "about-lead" }, h("p", {}, `Roundtable ${pkg.version} · Your AI team and second brain.`), h("p", { class: "muted" }, "No tracking. Chats, keys and settings are saved only on this computer.")),
    h("div", {}, h("button", { type: "button", class: "btn", onclick: () => hooks.openWizard("welcome") }, "Run setup again")),
    h("h2", {}, "Error log"),
    h("p", { class: "muted" }, "Errors are written to a log on this PC, for fixing problems. Keys and tokens are blanked out; nothing is sent anywhere."),
    h(
      "div",
      { class: "row-actions" },
      h("button", { type: "button", class: "btn", onclick: () => openLogFolder().catch((e) => announce(`Couldn't open the folder (${e?.message ?? e}).`)) }, icon("folder"), "Open the log folder"),
      h("button", { type: "button", class: "btn", onclick: async () => {
        const text = await recentLog(200);
        try {
          await navigator.clipboard.writeText(text || "(The log is empty.)");
          announce("The last 200 log lines are copied");
        } catch {
          announce("Couldn't copy. Open the log folder instead.");
        }
      } }, "Copy recent errors"),
    ),
  ];
}

/** Settings > Appearance: the city for the break room's weather talk. */
function weatherBox() {
  const input = h("input", { class: "input", type: "text", "aria-label": "City for break-room weather", placeholder: "City, State", value: state.settings.weatherPlace?.name ?? "", style: "max-width:260px" });
  const note = h("span", { class: "faint", role: "status" }, state.settings.weatherPlace ? `Using ${state.settings.weatherPlace.name}.` : "Off.");
  const save = async () => {
    const text = input.value.trim();
    if (!text) { await saveSettings({ weatherPlace: null }); note.textContent = "Off."; return; }
    if (state.settings.privateMode) { note.textContent = "Private mode is on, so the weather service isn't contacted."; return; }
    note.textContent = "Looking it up...";
    try {
      const place = await findCity(text);
      if (!place) { note.textContent = "Couldn't find that city. Try City, State."; return; }
      await saveSettings({ weatherPlace: place });
      input.value = place.name;
      note.textContent = `Using ${place.name}.`;
    } catch (e) {
      note.textContent = `Couldn't reach the weather service: ${e.message ?? e}`;
    }
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && save());
  return h("div", { class: "row-inline", style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap" }, input, h("button", { type: "button", class: "btn", onclick: save }, "Save"), note);
}
