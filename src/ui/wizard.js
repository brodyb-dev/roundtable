// wizard.js – first-run setup in a centered 560px card.
// Welcome asks how you want to use AI (pick any, none forced):
//   Free on this PC (Ollama)  -> Check Ollama -> Pick a model
//   A subscription I pay for  -> Subscriptions (Claude Code, Codex, Gemini CLI, Ollama account)
//   A service with an API key -> Services (the full list: ChatGPT, Gemini, Grok, Perplexity, ...)
// then Done. It can be re-run from Settings > About (or jump to one step, e.g. "model").

import { openModelsFolderDialog } from "./modelsFolder.js";
import { h, icon, render, announce } from "./dom.js";
import { wordmark } from "./logo.js";
import { state, saveSettings, refreshModels } from "../state.js";
import { isRunning, pullModel, memoryNeedGb } from "../lib/providers/index.js";
import { listModels } from "../lib/providers/ollama.js";
import { getRamGb, wizardChoices } from "../lib/ram.js";
import { friendlyError } from "../lib/errors.js";
import { isTauri } from "../lib/http.js";
import { openExternal, startOllamaAndWait } from "../actions.js";
import { SERVICES } from "../lib/keys.js";
import { openConnectPanel } from "./connect.js";
import { on } from "../state.js";
import { CLI_MODELS, PROVIDERS, providerById, openSignIn } from "../lib/providers/index.js";
import { openServiceSetup } from "./addAi.js";

const ALL_STEPS = ["welcome", "ollama", "model", "subs", "services", "done"];
// Which paths the person ticked on the Welcome screen. Nothing is pre-picked.
const picked = { local: false, subs: false, services: false };

/** The steps for what was picked (Welcome and Done always). */
function steps() {
  return [
    "welcome",
    ...(picked.local ? ["ollama", "model"] : []),
    ...(picked.subs ? ["subs"] : []),
    ...(picked.services ? ["services"] : []),
    "done",
  ];
}

/** Go to the step after `from` in the chosen path. */
const next = (from) => show(steps()[steps().indexOf(from) + 1] ?? "done");

let dialog = null;
let card = null;
let step = "welcome";
let pullController = null;
let chosenModel = null;

/** Open the wizard at a step ("welcome" by default). */
export function openWizard(startAt = "welcome") {
  if (dialog) return;
  step = ALL_STEPS.includes(startAt) ? startAt : "welcome";
  if (startAt === "model") picked.local = true; // "Add a local model" jumps straight here
  card = h("div", { class: "wizard", role: "document" });
  dialog = h("dialog", { "aria-label": "Set up Roundtable" }, card);
  // Esc (the "cancel" event) closes the wizard; setup can be re-run later.
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    finish();
  });
  document.body.append(dialog);
  dialog.showModal();
  show(step);
}

async function finish() {
  pullController?.abort();
  dialog?.close();
  dialog?.remove();
  dialog = null;
  await saveSettings({ wizardDone: true });
  await refreshModels();
  document.getElementById("composer-input")?.focus();
}

/** "Step 2 of 4" plus dots. Welcome isn't counted. */
function progress() {
  const list = steps();
  const index = list.indexOf(step);
  if (index <= 0) return null;
  return h(
    "div",
    { class: "wizard-progress" },
    h("span", {}, `Step ${index} of ${list.length - 1}`),
    h("span", { class: "dots", "aria-hidden": "true" }, list.slice(1).map((_, i) => h("span", { class: i < index ? "on" : "" }))),
  );
}

/** Back + Continue row. Continue is the only accent button. */
function actions({ back = true, next = "Continue", onNext, extra = [] }) {
  return h(
    "div",
    { class: "wizard-actions" },
    extra,
    back && steps().indexOf(step) > 0 ? h("button", { type: "button", class: "btn", onclick: () => show(steps()[steps().indexOf(step) - 1]) }, "Back") : null,
    next ? h("button", { type: "button", class: "btn btn-primary", onclick: onNext }, next) : null,
  );
}

let drawing = false; // true while a step is being drawn (its own refresh mustn't redraw it)

async function show(name) {
  step = name;
  const builders = { welcome, ollama, model, subs, services, done };
  drawing = true;
  try {
    await builders[name]();
  } finally {
    drawing = false;
  }
  // Move focus to the step's heading so screen readers read the new step.
  card.querySelector("h2")?.focus();
}

function heading(text) {
  return h("h2", { tabindex: "-1" }, text);
}

// ----- 1. Welcome -----
function welcome() {
  const note = h("p", { class: "faint", role: "status" });
  const option = (key, title, text) => {
    const box = h("input", { type: "checkbox", checked: picked[key] });
    box.addEventListener("change", () => {
      picked[key] = box.checked;
      note.textContent = "";
    });
    return h("label", { class: "path-option" }, box, h("span", {}, h("span", { class: "setting-title" }, title), h("span", { class: "muted path-text" }, text)));
  };
  render(
    card,
    wordmark({ className: "rt-wordmark-lg" }),
    heading("Your AI team on your own PC."),
    h("p", {}, "Chat with your favorite AIs side by side, or let a small AI team plan and build projects with you. Your Brain notes remember what matters across runs."),
    h("p", {}, h("strong", {}, "How would you like to connect?"), " Pick any that fit. You can always add more later."),
    h(
      "div",
      { class: "path-options" },
      option("local", "Free on this PC", "Run local models through Ollama. Private, free, and no account needed (8 GB RAM or more works best)."),
      option("subs", "A subscription I already pay for", "Use Claude Pro/Max, ChatGPT Plus/Pro, or an Ollama account through each official app."),
      option("services", "A service with an API key", "Connect ChatGPT, Gemini, Grok, Perplexity, DeepSeek, Groq, OpenRouter, Mistral, and more. Some have free tiers. Others charge a few cents per question."),
    ),
    note,
    actions({
      back: false,
      next: "Continue",
      onNext: () => {
        if (!picked.local && !picked.subs && !picked.services) {
          note.textContent = "Pick at least one, or choose \"Set up later\".";
          return;
        }
        next("welcome");
      },
      extra: [h("button", { type: "button", class: "btn-text", onclick: () => show("done") }, "Set up later")],
    }),
  );
}

// ----- 2. Check Ollama -----
async function ollama() {
  render(card, progress(), heading("Check for Ollama"), h("p", { role: "status" }, "Looking for Ollama..."));
  const running = await isRunning();
  if (running) {
    render(
      card,
      progress(),
      heading("Check for Ollama"),
      h("p", { class: "ok-line", role: "status" }, icon("check"), "Ollama is running."),
      h("p", {}, "Ollama runs AI models on your own PC, free and private."),
      actions({ onNext: () => next("ollama") }),
    );
    return;
  }
  const startBtn = isTauri()
    ? h(
        "button",
        {
          type: "button",
          class: "btn",
          onclick: async (e) => {
            e.currentTarget.disabled = true;
            e.currentTarget.textContent = "Starting...";
            if (state.settings.cloudOnly) await saveSettings({ cloudOnly: false });
            await startOllamaAndWait();
            show("ollama");
          },
        },
        "Start Ollama",
      )
    : null;
  render(
    card,
    progress(),
    heading("Check for Ollama"),
    h("p", { role: "status" }, "Ollama lets AI run free on your PC. It isn't installed yet, or it isn't running."),
    h(
      "div",
      { class: "row-actions" },
      h("button", { type: "button", class: "btn", onclick: () => openExternal("https://ollama.com/download") }, "Download Ollama"),
      startBtn,
      h("button", { type: "button", class: "btn", onclick: () => show("ollama") }, "Check again"),
    ),
    actions({
      next: null,
      extra: [
        h(
          "button",
          {
            type: "button",
            class: "btn-text",
            onclick: async () => {
              await saveSettings({ cloudOnly: true });
              next("model"); // skip the model step too
            },
          },
          "Skip local AI for now",
        ),
      ],
    }),
  );
}

// ----- 3. Pick a model -----
async function model() {
  render(card, progress(), heading("Pick a model"), h("p", { role: "status" }, "Checking your PC..."));
  const ram = await getRamGb();
  let installed = [];
  try {
    installed = (await listModels()).map((m) => m.name);
  } catch {
    // Ollama isn't running: go back a step with a clear message.
    return show("ollama");
  }
  const choices = wizardChoices(ram);
  chosenModel ??= choices.find((c) => !c.disabled)?.name;

  const intro = ram
    ? `Your PC has ${Math.round(ram)} GB of memory. We suggest:`
    : "We couldn't check your PC's memory, so we picked models that run almost anywhere:";
  const cards = h(
    "div",
    { class: "field", role: "radiogroup", "aria-label": "Models" },
    choices.map((c) => {
      const have = installed.includes(c.name);
      const radio = h("input", { type: "radio", name: "wizard-model", value: c.name, checked: c.name === chosenModel, disabled: c.disabled });
      radio.addEventListener("change", () => (chosenModel = c.name));
      return h(
        "label",
        { class: `model-card${c.disabled ? " disabled" : ""}` },
        radio,
        h(
          "span",
          {},
          h("strong", {}, c.label),
          c.suggested ? h("span", { class: "chip", style: "margin-left:8px" }, "Suggested") : null,
          h("br"),
          h("span", { class: "muted" }, c.disabled ? c.disabledReason : c.description),
          h("br"),
          h("span", { class: "faint" }, `Uses about ${memoryNeedGb(c.downloadGb)} GB of memory while answering`),
        ),
        h("span", { class: "chip chip-free" }, have ? "Already on your PC" : `${c.downloadGb.toFixed(1)} GB download`),
      );
    }),
  );
  const status = h("div", { role: "status", "aria-live": "polite" });

  render(
    card,
    progress(),
    heading("Pick a model"),
    h("p", {}, intro),
    cards,
    status,
    actions({
      next: "Continue",
      onNext: () => downloadThen(chosenModel, installed, status),
      extra: [
        h("button", { type: "button", class: "btn-text", "aria-haspopup": "dialog", onclick: () => openModelsFolderDialog() }, "Where models are stored…"),
        h("button", { type: "button", class: "btn-text", onclick: () => next("model") }, "Skip"),
      ],
    }),
  );
}

/** Download the chosen model (if needed) with a progress bar, then go on. */
async function downloadThen(name, installed, status) {
  if (!name) return;
  if (installed.includes(name)) {
    await saveSettings({ defaultModelId: `ollama:${name}`, cloudOnly: false });
    return next("model");
  }
  card.querySelectorAll(".wizard-actions button, input").forEach((el) => (el.disabled = true));
  const bar = h("span", { style: "width:0%" });
  const text = h("p", { class: "muted" }, "Starting download...");
  pullController = new AbortController();
  const cancel = h("button", { type: "button", class: "btn", onclick: () => pullController.abort() }, "Cancel download");
  // aria-valuenow tells screen readers how far along the download is (0-100).
  const progressEl = h("div", { class: "progress", role: "progressbar", "aria-label": `Downloading ${name}`, "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, bar);
  render(status, progressEl, text, cancel);
  try {
    await pullModel(
      name,
      (p) => {
        if (p.total) {
          const pct = Math.round((p.completed / p.total) * 100);
          bar.style.width = `${pct}%`;
          progressEl.setAttribute("aria-valuenow", String(pct));
          progressEl.setAttribute("aria-valuetext", p.text);
        }
        text.textContent = p.text;
      },
      pullController.signal,
    );
    await saveSettings({ defaultModelId: `ollama:${name}`, cloudOnly: false });
    await refreshModels();
    announce(`${name} is ready`);
    next("model");
  } catch (err) {
    const info = friendlyError(err);
    model().then(() => {
      const s = card.querySelector('[role="status"][aria-live]');
      if (s) s.textContent = info.code === "ABORTED" ? "Download cancelled." : info.message;
    });
  } finally {
    pullController = null;
  }
}

// Redraw the subscription or services step when a model is added from a pop-up window.
on("models", () => dialog && !drawing && (step === "subs" || step === "services") && show(step));

// ----- Subscriptions you already pay for -----
async function subs() {
  await refreshModels(); // checks which official apps are installed
  const on = state.settings.subscriptions ?? {};
  const row = (title, tag, text, button, status) =>
    h(
      "div",
      { class: "addai-row" },
      h("div", { class: "addai-text" }, h("div", { class: "setting-title" }, title, " ", h("span", { class: "chip" }, tag)), h("p", { class: "muted" }, text), status ? h("p", { class: "ok-line" }, icon("check"), status) : null),
      button,
    );
  const rows = CLI_MODELS.filter((m) => m.offered !== false).map((m) => {
    const installed = state.cliFound.includes(m.tool);
    const added = installed && on[m.tool];
    const button = added
      ? h("button", { type: "button", class: "btn", onclick: () => openSignIn(m.tool).catch((e) => announce(String(e))) }, "Sign in")
      : installed
        ? h(
            "button",
            {
              type: "button",
              class: "btn btn-primary",
              onclick: async () => {
                await saveSettings({ subscriptions: { ...state.settings.subscriptions, [m.tool]: true } });
                await refreshModels();
                announce(`${m.label} added`);
              },
            },
            "Add",
          )
        : h("button", { type: "button", class: "btn", onclick: () => openExternal(m.getUrl) }, `Get ${m.app}`);
    return row(m.service, m.plan, installed ? `Uses your plan through ${m.app}. No per-question cost.` : `Install the free ${m.app} app, sign in once, then click Check again.`, button, added ? "Added" : null);
  });
  const ollamaInstalled = state.cliFound.includes("ollama");
  rows.push(
    row(
      "Ollama Cloud",
      "Ollama account",
      "Sign in to ollama.com to unlock Ollama's cloud models (names ending in -cloud).",
      ollamaInstalled
        ? h("button", { type: "button", class: "btn", onclick: () => openSignIn("ollama").catch((e) => announce(String(e))) }, "Sign in")
        : h("button", { type: "button", class: "btn", onclick: () => openExternal("https://ollama.com/download") }, "Get Ollama"),
    ),
  );
  render(
    card,
    progress(),
    heading("Use a subscription you have"),
    h("p", {}, "Roundtable uses each company's official app, which you sign in to yourself. Roundtable never sees your password. Website logins (like chatgpt.com) can't be used by other apps."),
    h("div", { class: "addai-list" }, rows),
    h("div", {}, h("button", { type: "button", class: "btn-text", onclick: () => show("subs") }, "Check again")),
    actions({ onNext: () => next("subs"), extra: [h("button", { type: "button", class: "btn-text", onclick: () => next("subs") }, "Skip for now")] }),
  );
}

// ----- Services with an API key: the full list in one dropdown -----
function services() {
  const groups = [
    ["free", "Free or free tier"],
    ["paid", "Pay per question"],
    ["more", "More services"],
    ["local", "On this PC"],
  ];
  const picker = h(
    "select",
    { class: "input", "aria-label": "Service to connect" },
    h("option", { value: "" }, "Choose a service..."),
    groups.map(([id, label]) =>
      h(
        "optgroup",
        { label },
        id === "paid" ? Object.entries(SERVICES).map(([key, s]) => h("option", { value: `key:${key}` }, s.name)) : null,
        PROVIDERS.filter((p) => p.group === id).map((p) => h("option", { value: p.id }, p.name)),
      ),
    ),
  );
  const connectBtn = h("button", { type: "button", class: "btn btn-primary" }, "Connect");
  connectBtn.addEventListener("click", () => {
    if (picker.value.startsWith("key:")) return openConnectPanel(picker.value.slice(4), connectBtn, () => show("services"));
    const p = providerById(picker.value);
    if (p) openServiceSetup(p, connectBtn);
    else picker.focus();
  });
  const connected = [
    ...Object.entries(SERVICES).filter(([key]) => state.apiKeys[key]?.trim()).map(([, s]) => s.name),
    ...PROVIDERS.filter((p) => (state.settings.addedModels ?? []).some((a) => a.provider === p.id)).map((p) => p.name),
  ];
  render(
    card,
    progress(),
    heading("Connect a service"),
    h("p", {}, "Pick any service you'd like. Free tiers (Gemini, Groq, OpenRouter, Mistral) are a good start. You get a key from the company's website; Roundtable shows you how. Keys stay on this PC."),
    h("div", { class: "row-actions" }, picker, connectBtn),
    connected.length ? h("p", { class: "ok-line" }, icon("check"), `Connected: ${connected.join(", ")}`) : h("p", { class: "faint" }, "Nothing connected yet. You can connect more than one."),
    actions({ onNext: () => next("services"), extra: [h("button", { type: "button", class: "btn-text", onclick: () => next("services") }, "Skip for now")] }),
  );
}

// ----- 5. Done -----
function done() {
  render(
    card,
    progress(),
    heading("You're set."),
    h("p", {}, "Ask a question in Chat, or try Compare to see several answers side by side."),
    actions({ back: false, next: "Start chatting", onNext: finish }),
  );
}
