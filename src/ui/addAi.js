// addAi.js – the "Add an AI" picker (the sidebar button above History).
// The long list from AI Hub v0.2: subscriptions, free tiers, pay-per-question
// services and AIs on this PC. Each service opens a small setup screen:
// get a key, paste it (checked before saving), then tick the models you want.
// A "Small models" filter helps pick fair matches for your local AIs.

import { h, icon, render, announce } from "./dom.js";
import { state, saveSettings, saveApiKeys, refreshModels } from "../state.js";
import { CLI_MODELS, openSignIn, PROVIDERS, providerById, apiModelId, sizeClass, SIZE_LABELS, listServiceModels } from "../lib/providers/index.js";
import { friendlyError } from "../lib/errors.js";
import { formatCost } from "../lib/format.js";
import { PRICES } from "../lib/pricing.js";
import { openConnectPanel } from "./connect.js";
import { infoDialog } from "./focus.js";
import { openExternal, hooks } from "../actions.js";
import { BIG_SERVICES, WAYS, recommendedFor, isChatModel, typicalAnswerCost } from "../lib/recommended.js";

let listEl = null;
let closeDialog = null;
let returnTo = null;

export function openAddAi(anchor) {
  returnTo = anchor;
  listEl = h("div", { class: "addai-list" });
  drawList();
  closeDialog = infoDialog({
    title: "Add an AI",
    content: [
      h("p", { class: "muted", style: "margin:0" }, "Pick a service, then the models you want. Add as many as you like, so you can compare AIs of a similar size."),
      listEl,
    ],
  });
}

/** One row: name, a short description, a status line, and the button. */
function choice({ name, tag, about, status, button }) {
  return h(
    "div",
    { class: "addai-row" },
    h(
      "div",
      { class: "addai-text" },
      h("div", { class: "setting-title" }, name, " ", tag ? h("span", { class: "chip" }, tag) : null),
      h("p", { class: "muted" }, about),
      status ? h("p", { class: "ok-line" }, icon("check"), status) : null,
    ),
    button,
  );
}

const btn = (label, onclick, primary = false) => h("button", { type: "button", class: primary ? "btn btn-primary" : "btn", onclick }, label);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A row for a catalog service (Gemini, Groq, OpenRouter, ...). */
function serviceRow(p, tag) {
  const count = (state.settings.addedModels ?? []).filter((a) => a.provider === p.id).length;
  const connected = !p.needsKey || Boolean(state.apiKeys[p.id]?.trim());
  return choice({
    name: p.name,
    tag,
    about: p.about,
    status: count && connected ? `${plural(count, "model")} added` : connected && p.needsKey ? "Connected" : null,
    button: btn(count ? "Change models" : connected && p.needsKey ? "Add models" : "Add", () => openServiceSetup(p), !count),
  });
}

/** The "use your plan" pieces for one subscription app: what to say and which button to show. */
function planParts(m) {
  const subs = state.settings.subscriptions ?? {};
  const installed = state.cliFound.includes(m.tool);
  const added = installed && subs[m.tool];
  return {
    about: installed
      ? `Uses your plan through ${m.app}, with no per-question cost. If it asks, sign in inside ${m.app}.`
      : `Needs the free ${m.app} app on this PC. Install it, sign in once, then come back.`,
    status: added ? "Added" : null,
    button: added
      ? btn("Sign in", () => openSignIn(m.tool).catch((e) => announce(String(e))))
      : installed
        ? btn(
            "Add",
            async () => {
              await saveSettings({ subscriptions: { ...state.settings.subscriptions, [m.tool]: true } });
              await refreshModels();
              announce(`${m.label} added`);
              drawList();
            },
            true,
          )
        : btn(`Get ${m.app}`, () => openExternal(m.getUrl)),
  };
}

/** The button and status for connecting with a key (Claude/DeepSeek panel, or a catalog service). */
function keyParts(keyProvider) {
  const p = providerById(keyProvider);
  if (p) {
    const count = (state.settings.addedModels ?? []).filter((a) => a.provider === p.id).length;
    const connected = Boolean(state.apiKeys[p.id]?.trim());
    return {
      status: count && connected ? `${plural(count, "model")} added` : connected ? "Connected" : null,
      button: btn(count ? "Change models" : connected ? "Add models" : "Connect", () => openServiceSetup(p), !count),
    };
  }
  const connected = Boolean(state.apiKeys[keyProvider]?.trim());
  return {
    status: connected ? "Connected" : null,
    button: connected
      ? null
      : btn(
          "Connect",
          () => {
            closeDialog?.();
            openConnectPanel(keyProvider, returnTo); // the panel tests and saves the key itself
          },
          true,
        ),
  };
}

/** One big service (Claude, ChatGPT, Gemini, DeepSeek) with a "Which way should I connect?" choice. */
function bigServiceCard(service) {
  return h(
    "section",
    { class: "big-service", "aria-label": service.name },
    h("h4", { class: "setting-title" }, service.name, h("span", { class: "faint" }, ` · ${service.company}`)),
    service.ways.length > 1 ? h("p", { class: "faint big-service-ask" }, "Which way should I connect?") : null,
    service.ways.map(({ way, tool, keyProvider, ...wording }) => {
      const w = { ...WAYS[way], ...wording }; // a service may word a way its own way (Gemini)
      const cli = tool ? CLI_MODELS.find((m) => m.tool === tool) : null;
      const parts = cli ? planParts(cli) : keyParts(keyProvider);
      return h(
        "div",
        { class: "addai-row way-row" },
        h(
          "div",
          { class: "addai-text" },
          h("div", {}, h("strong", {}, w.title), cli ? h("span", { class: "chip" }, cli.plan) : null),
          h("p", { class: "muted" }, w.line, " ", h("em", {}, w.pickIf)),
          cli && !state.cliFound.includes(cli.tool) ? h("p", { class: "faint" }, parts.about) : null,
          parts.status ? h("p", { class: "ok-line" }, icon("check"), parts.status) : null,
        ),
        parts.button,
      );
    }),
  );
}

function drawList() {
  // The big services are shown first with their own cards, so leave them out of the lists below.
  const bigTools = new Set(BIG_SERVICES.flatMap((s) => s.ways.map((w) => w.tool)).filter(Boolean));
  const bigKeys = new Set(BIG_SERVICES.flatMap((s) => s.ways.map((w) => w.keyProvider)).filter(Boolean));
  const subscriptionRows = CLI_MODELS.filter((m) => !bigTools.has(m.tool) && m.offered !== false).map((m) => choice({ name: m.service, tag: m.plan, ...planParts(m) }));

  const ollamaCount = state.models.filter((m) => m.provider === "ollama").length;
  const ollamaRow = choice({
    name: "Ollama",
    tag: "Free on this PC",
    about: "Private and free. Roundtable suggests models that fit your computer's memory and downloads them for you.",
    status: ollamaCount ? `${plural(ollamaCount, "local model")} ready` : null,
    button: btn(
      ollamaCount ? "Add another" : "Add",
      () => {
        closeDialog?.();
        hooks.openWizard("model");
      },
      !ollamaCount,
    ),
  });

  const group = (id) => PROVIDERS.filter((p) => p.group === id && !bigKeys.has(p.id));
  render(
    listEl,
    h("h3", { class: "addai-group" }, "The big AIs"),
    BIG_SERVICES.map(bigServiceCard),
    subscriptionRows.length ? h("h3", { class: "addai-group" }, "Use another subscription") : null,
    subscriptionRows,
    h("h3", { class: "addai-group" }, "Free or free tier (key needed)"),
    group("free").map((p) => serviceRow(p, "Free tier")),
    h("h3", { class: "addai-group" }, "Pay per question (API key)"),
    group("paid").map((p) => serviceRow(p, "API key")),
    h(
      "details",
      { class: "addai-more" },
      h("summary", {}, `More services (${group("more").length})`),
      h("div", { class: "addai-more-list" }, group("more").map((p) => serviceRow(p, "API key"))),
    ),
    h("h3", { class: "addai-group" }, "On this PC (free and private)"),
    ollamaRow,
    group("local").map((p) => serviceRow(p, "Free on this PC")),
  );
}

// ---------- Setup for one service: key, then models ----------

/** Also used by Settings > API keys. `anchor` gets focus back afterwards. */
export function openServiceSetup(p, anchor) {
  closeDialog?.();
  if (anchor) returnTo = anchor;
  const body = h("div", { class: "addai-list" });
  const close = infoDialog({ title: `Add ${p.name}`, content: [h("p", { class: "muted", style: "margin:0" }, p.about), body] });
  const done = () => {
    close();
    returnTo?.focus?.();
  };
  if (p.needsKey && !state.apiKeys[p.id]?.trim()) keyStep(p, body, done);
  else loadModels(p, body, done);
}

/** Step 1 and 2: get a key and paste it. It's checked before it's saved. */
function keyStep(p, body, done) {
  const input = h("input", { class: "input", type: "password", autocomplete: "off", spellcheck: "false", placeholder: "Paste your key here", "aria-label": `${p.name} API key` });
  const result = h("p", { class: "muted", role: "status" });
  const check = async () => {
    const key = input.value.trim().replace(/^["']|["']$/g, "");
    if (key.length < 10) return (result.textContent = "Paste the whole key first.");
    result.textContent = "Checking the key...";
    try {
      const models = await listServiceModels(p, key);
      state.apiKeys[p.id] = key;
      await saveApiKeys();
      announce(`${p.name} connected`);
      modelStep(p, models, body, done);
    } catch (err) {
      result.textContent = friendlyError(err).message;
    }
  };
  input.addEventListener("keydown", (e) => e.key === "Enter" && check());
  render(
    body,
    h("h3", { class: "addai-group" }, "1. Get a key"),
    h("p", { class: "muted", style: "margin:0" }, `Sign in at ${p.company}, create an API key and copy it. Keys stay on this PC.`),
    h("div", {}, btn(`Open ${p.name}'s key page`, () => openExternal(p.keyUrl))),
    h("h3", { class: "addai-group" }, "2. Paste it here"),
    h("div", { class: "row-actions" }, input, btn("Check and save", check, true)),
    result,
  );
  setTimeout(() => input.focus(), 0);
}

async function loadModels(p, body, done) {
  render(body, h("p", { class: "muted" }, `Asking ${p.name} which models you can use...`));
  try {
    modelStep(p, await listServiceModels(p, state.apiKeys[p.id]), body, done);
  } catch (err) {
    render(
      body,
      h("p", { class: "muted" }, friendlyError(err).message),
      h(
        "div",
        { class: "row-actions" },
        btn("Try again", () => loadModels(p, body, done), true),
        p.needsKey ? btn("Use a different key", () => keyStep(p, body, done)) : null,
      ),
    );
  }
}

/** Step 3: tick the models to add. Search, "small only" and "free only" filters. */
function modelStep(p, models, body, done) {
  const chosen = new Set((state.settings.addedModels ?? []).filter((a) => a.provider === p.id).map((a) => a.model));
  const prices = new Map(models.filter((m) => m.price).map((m) => [m.id, m.price]));
  let query = "";
  let smallOnly = false;
  let freeOnly = false;
  let showAll = false; // also show models that aren't for chatting (embeddings, speech, pictures...)
  const recommended = recommendedFor(p.id, models.map((m) => m.id));
  const recommendedIds = new Set(recommended.map((r) => r.model));
  for (const r of recommended) if (r.price && !prices.has(r.model)) prices.set(r.model, r.price);
  const isFree = (id) => id.endsWith(":free") || (prices.get(id) && prices.get(id).input === 0 && prices.get(id).output === 0);

  const listBox = h("div", { class: "model-checks", role: "group", "aria-label": `${p.name} models` });
  const countEl = h("span", { class: "faint" });
  const drawModels = () => {
    const q = query.trim().toLowerCase();
    const shown = models
      .map((m) => m.id)
      .filter((id) => !recommendedIds.has(id) && (showAll || isChatModel(id)))
      .filter((id) => (!q || id.toLowerCase().includes(q)) && (!smallOnly || sizeClass(id) === "small") && (!freeOnly || isFree(id)));
    countEl.textContent = `${plural(chosen.size, "model")} picked · showing ${shown.length + recommended.length} of ${models.length}`;
    render(
      listBox,
      recommended.length ? h("p", { class: "faint" }, "Every other model") : null,
      shown.length ? null : h("p", { class: "muted" }, "No models match. Clear the filters, or type a model name below."),
      shown.slice(0, 300).map((id) => {
        const box = h("input", { type: "checkbox", checked: chosen.has(id) });
        box.addEventListener("change", () => {
          if (box.checked) chosen.add(id);
          else chosen.delete(id);
          countEl.textContent = `${plural(chosen.size, "model")} picked · showing ${shown.length} of ${models.length}`;
        });
        const size = sizeClass(id);
        const price = prices.get(id) ?? PRICES[apiModelId(p.id, id)];
        return h(
          "label",
          { class: "model-check" },
          box,
          h("span", { class: "model-name" }, id),
          size ? h("span", { class: `chip${size === "small" ? " chip-free" : ""}` }, SIZE_LABELS[size]) : null,
          isFree(id) ? h("span", { class: "chip chip-free" }, "Free") : price ? h("span", { class: "chip" }, `${formatCost((price.input * 500 + price.output * 500) / 1e6)} / typical answer`) : null,
        );
      }),
    );
  };

  // The short list: 3-4 recommended chat models with plain labels and a price hint.
  const recommendedBox = recommended.length
    ? h(
        "div",
        { class: "model-checks recommended-models", role: "group", "aria-label": `Recommended ${p.name} models` },
        recommended.map((r) => {
          const box = h("input", { type: "checkbox", checked: chosen.has(r.model) });
          box.addEventListener("change", () => {
            if (box.checked) chosen.add(r.model);
            else chosen.delete(r.model);
            drawModels();
          });
          const cost = typicalAnswerCost(r.price);
          return h(
            "label",
            { class: "model-check recommended" },
            box,
            h("span", { class: "chip chip-tag" }, r.tag),
            h("span", { class: "model-name" }, r.model, h("span", { class: "faint" }, ` · ${r.note}${cost ? ` · ${cost}` : ""}`)),
          );
        }),
      )
    : null;
  const search = h("input", { class: "input", type: "search", placeholder: "Search models, e.g. llama, 8b, flash", "aria-label": "Search models" });
  search.addEventListener("input", () => ((query = search.value), drawModels()));
  const filter = (label, set) => {
    const box = h("input", { type: "checkbox" });
    box.addEventListener("change", () => (set(box.checked), drawModels()));
    return h("label", { class: "model-filter" }, box, label);
  };
  const typed = h("input", { class: "input", placeholder: "Or type a model name exactly", "aria-label": "Model name" });
  const addTyped = () => {
    const id = typed.value.trim();
    if (!id) return;
    if (!models.some((m) => m.id === id)) models.unshift({ id });
    chosen.add(id);
    typed.value = "";
    drawModels();
  };
  typed.addEventListener("keydown", (e) => e.key === "Enter" && addTyped());

  const save = async () => {
    const others = (state.settings.addedModels ?? []).filter((a) => a.provider !== p.id);
    const mine = [...chosen].map((model) => ({ provider: p.id, model }));
    // OpenRouter tells us prices, so the cost tracker can use them.
    const priceOverrides = { ...state.settings.priceOverrides };
    for (const { model } of mine) {
      const price = isFree(model) ? { input: 0, output: 0 } : prices.get(model);
      if (price) priceOverrides[apiModelId(p.id, model)] = price;
    }
    await saveSettings({ addedModels: [...others, ...mine], priceOverrides });
    await refreshModels();
    announce(`${plural(mine.length, `${p.name} model`)} saved`);
    done();
  };
  const remove = async () => {
    await saveSettings({ addedModels: (state.settings.addedModels ?? []).filter((a) => a.provider !== p.id) });
    if (p.needsKey) {
      delete state.apiKeys[p.id];
      await saveApiKeys();
    } else await refreshModels();
    announce(`${p.name} removed`);
    done();
  };

  // The full list. When there are picks, it waits behind "Show all N models",
  // so most people only ever see the 3-4 picks.
  const fullList = h(
    "div",
    { class: "addai-full", hidden: recommended.length > 0 && [...chosen].every((id) => recommendedIds.has(id)) },
    search,
    h(
      "div",
      { class: "row-actions" },
      filter("Small models only (fair match for local AIs)", (v) => (smallOnly = v)),
      p.id === "openrouter" ? filter("Free only", (v) => (freeOnly = v)) : null,
      filter("Show all models (including ones that aren't for chatting)", (v) => (showAll = v)),
    ),
    listBox,
    h("div", { class: "row-actions" }, typed, btn("Add", addTyped)),
  );
  const chatCount = models.filter((m) => isChatModel(m.id)).length;
  const showAllBtn = fullList.hidden
    ? btn(`Show all ${chatCount} models`, () => {
        fullList.hidden = false;
        showAllBtn.remove();
        search.focus();
      })
    : null;

  render(
    body,
    h("h3", { class: "addai-group" }, p.needsKey ? "3. Pick your models" : "Pick your models"),
    recommended.length ? h("p", { class: "muted", style: "margin:0" }, "Recommended for chatting:") : null,
    recommendedBox,
    showAllBtn ? h("div", {}, showAllBtn) : null,
    fullList,
    h("div", { class: "row-actions model-save" }, countEl, h("span", { class: "topbar-spacer" }), p.needsKey ? btn(`Remove ${p.name}`, remove) : null, btn("Save my choices", save, true)),
    p.models ? h("p", { class: "faint" }, `${p.name} doesn't list its models, so these are the usual ones. Check ${p.name}'s docs for newer names.`) : null,
  );
  drawModels();
  setTimeout(() => (recommended.length ? body.querySelector("input[type=checkbox]") : search)?.focus(), 0);
}


