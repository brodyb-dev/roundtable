// schedules.js – the Schedules card on Home, its editor, and the timer that runs schedules
// while Roundtable is open.
//
//   - Reminder: a title and a note. When it's due, a notice shows at the top. No AI.
//   - AI task: a prompt sent to one AI at set times. The answer is saved as a Brain note
//     (schedules/<name>/<date time>.md) and the cost shows in Usage like any other call.
//
// The timing and the run rules are in src/lib/schedules.js and src/lib/scheduleRunner.js (tested).
// Saved in settings: schedules (the list, with each one's last 20 runs), scheduleCapUsd (the
// monthly limit) and scheduleSpend ({ month, usd }).

import { h, icon, toggle, announce } from "./dom.js";
import { state, emit, saveSettings } from "../state.js";
import { send, modelLabel } from "../lib/providers/index.js";
import { confirmDialog, infoDialog } from "./focus.js";
import { showBanner, showMessage } from "./banner.js";
import { showInBrain } from "./lazyViews.js";
import { friendlyError } from "../lib/errors.js";
import { formatUsd } from "../lib/costs.js";
import { writeNote, notesFor } from "../lib/brain/store.js";
import { systemWithBrain } from "../lib/brain/context.js";
import {
  TIMING_TYPES,
  AI_TEMPLATES,
  BRAIN_CHARS,
  describe,
  nextLine,
  lastLine,
  formatWhen,
  validateSchedule,
  makeSchedule,
  withNextAt,
  estimateRunCost,
  capOf,
  spendThisMonth,
  addSpend,
  looksLikeWebSearch,
  isWebModel,
  suggestModelId,
  jobsPrompt,
  normalizeSchedules,
} from "../lib/schedules.js";
import { createRunner, combineNotices, limitedCall } from "../lib/scheduleRunner.js";

const CHECK_EVERY_MS = 45 * 1000; // how often the timer looks for due schedules
const FIRST_CHECK_MS = 5 * 1000; // the first look (and any catch-up) a few seconds after start-up
const WEB_HINT = "Only web-search AIs like Perplexity Sonar see today's listings and news. Other AIs answer from what they learned in training, so they can't find new postings.";

// ---------- Saving ----------

// Always read through normalizeSchedules, so damaged or hand-edited data gets safe defaults.
const schedules = () => normalizeSchedules(state.settings.schedules);

/** Save the whole list and redraw whatever shows it. */
async function saveList(list) {
  await saveSettings({ schedules: list });
  emit("schedules");
}

/**
 * The runner's save: change one schedule (read fresh, so an edit made while an AI was
 * answering isn't lost; a schedule deleted meanwhile stays deleted) and add the run's cost.
 */
async function updateOne(id, change, spendUsd) {
  const patch = { schedules: schedules().map((s) => (s.id === id ? change(s) : s)) };
  if (spendUsd) patch.scheduleSpend = addSpend(state.settings.scheduleSpend, spendUsd, new Date());
  await saveSettings(patch);
  emit("schedules");
}

// ---------- The runner ----------

/** Connected right now: in the full model list (hidden ones count) and not turned off by Private mode. */
const isConnected = (modelId) => (state.allModels ?? []).some((m) => m.id === modelId && !m.disabled);
/** "" when the AI is ready, otherwise why it isn't (shown after its name). */
function modelNote(modelId) {
  if (isConnected(modelId)) return "";
  return (state.allModels ?? []).some((m) => m.id === modelId) ? " (off in Private mode)" : " (not connected)";
}
const runEstimate = (s) => estimateRunCost(s.modelId, s.prompt, state.settings.priceOverrides ?? {}, s.useBrain ? BRAIN_CHARS : 0);

let runnerOnce = null;
function runner() {
  runnerOnce ??= createRunner({
    now: () => new Date(),
    getSchedules: schedules,
    settings: () => ({ privateMode: Boolean(state.settings.privateMode), capUsd: capOf(state.settings), spentUsd: spendThisMonth(state.settings.scheduleSpend) }),
    isConnected,
    modelName: modelLabel,
    estimate: (modelId, text) => estimateRunCost(modelId, text, state.settings.priceOverrides ?? {}),
    // Brain notes matched to the prompt; private and archived notes are never included (store.js).
    buildSystem: async (prompt) => systemWithBrain(undefined, (await notesFor(prompt, { meaning: false })).notes),
    // The same call path as a Solo chat; kind "schedule" makes it show as "Schedules" in Usage.
    // limitedCall stops an answer that grows far past the estimate (send() has no max-output option).
    call: (req) => limitedCall(({ modelId, prompt, system, signal, onToken, onThinking }) => send({ modelId, system, messages: [{ role: "user", content: prompt }], kind: "schedule", signal, onToken, onThinking }), req),
    saveNote: (path, text) => writeNote(path, text, { seat: "Schedules", approver: "you (a schedule you set up)", action: "create" }),
    errorText: (err) => friendlyError(err).message || "Something went wrong. Try Run now, or pick another AI in Edit.",
    update: updateOne,
    notify,
  });
  return runnerOnce;
}

// Notices not dismissed yet. The banner shows one message at a time, so a new notice that arrives
// while it's still showing is combined with the earlier ones instead of replacing them.
let unseen = [];

/** A notice at the top: "Open note" for a single saved answer, otherwise "Open Schedules". */
function notify(n) {
  if (!n?.message) return;
  if (document.getElementById("banner")?.hidden !== false) unseen = []; // dismissed (or never shown): start fresh
  unseen = [...unseen, n].slice(-10);
  const shown = combineNotices(unseen);
  const path = unseen.length === 1 ? n.path : null;
  showBanner({ message: shown.message, actionLabel: path ? "Open note" : "Open Schedules", action: path ? "openNote" : "openSchedules", path, ok: Boolean(shown.ok), warn: Boolean(shown.warn) });
}

let timer = null;

/**
 * Start the timer once, at app start-up (main.js). Anything missed while Roundtable was closed
 * runs once a few seconds later, then every schedule waits for its next time.
 */
export function startSchedules() {
  if (timer) return;
  // Never let a problem here stop the rest of start-up (main.js): log it and carry on without schedules.
  try {
    // Schedules that were never given a next time get one now (null means "won't run again" and stays).
    if (schedules().some((s) => s.on && s.nextAt === undefined)) {
      saveList(schedules().map((s) => (s.on && s.nextAt === undefined ? withNextAt(s) : s))).catch((err) => console.warn("Roundtable: couldn't save the schedules' next times.", err));
    }
    const check = () => {
      try {
        runner().tick().catch((err) => console.warn("Roundtable: the schedule check failed.", err));
      } catch (err) {
        console.warn("Roundtable: the schedule check failed.", err);
      }
    };
    setTimeout(check, FIRST_CHECK_MS);
    timer = setInterval(check, CHECK_EVERY_MS);
  } catch (err) {
    console.warn("Roundtable: schedules couldn't start.", err);
  }
}

// ---------- The Home card ----------

/**
 * The Schedules card for Home.
 * @param {(title: string, ...children) => HTMLElement} block  Home's card maker (todayView.js)
 */
export function schedulesCard(block) {
  const list = schedules();
  const now = new Date();
  const cap = capOf(state.settings);
  const spent = spendThisMonth(state.settings.scheduleSpend, now);
  return block(
    "Schedules",
    h("p", { class: "muted" }, "Reminders and AI tasks that run at set times while Roundtable is open."),
    h(
      "div",
      { class: "td-row" },
      h("button", { type: "button", class: "btn", onclick: () => openEditor("reminder") }, icon("plus"), "New reminder"),
      h("button", { type: "button", class: "btn", onclick: () => openEditor("ai") }, icon("plus"), "New AI task"),
    ),
    state.settings.privateMode && list.some((s) => s.kind === "ai") ? h("p", { class: "faint" }, "Private mode is on: AI tasks are skipped. Reminders still show.") : null,
    list.length ? h("ul", { class: "td-tasks", "aria-label": "Your schedules" }, list.map((s) => scheduleRow(s, now))) : h("p", { class: "faint" }, "Nothing scheduled yet."),
    capRow(cap, spent),
  );
}

/** One schedule: name, timing, next and last run, cost, and its buttons. */
function scheduleRow(s, now) {
  const busy = runner().isRunning(s.id);
  const est = s.kind === "ai" ? runEstimate(s) : 0;
  const costText = s.kind !== "ai" ? null : est === null ? "price unknown" : est === 0 ? "free" : `about ${formatUsd(est, { precise: true })} per run`;
  const last = s.history?.at(-1);
  return h(
    "li",
    { class: "td-task" },
    h("div", { class: "td-row" }, h("b", {}, s.name), h("span", { class: "chip" }, icon(s.kind === "ai" ? "chat" : "clock"), s.kind === "ai" ? "AI task" : "Reminder")),
    h("span", { class: "faint" }, [describe(s), nextLine(s, now), lastLine(s, now)].join(" · ")),
    s.kind === "ai" ? h("span", { class: "faint" }, `${modelLabel(s.modelId)}${modelNote(s.modelId)} · ${costText}`) : null,
    last?.status === "skipped" || last?.status === "error" ? h("span", { class: "faint" }, last.detail) : null,
    h(
      "div",
      { class: "td-task-btns" },
      toggle({ label: `${s.name}: on or off`, checked: Boolean(s.on), onChange: (on) => setOn(s.id, on) }),
      // The name stays the same while it runs, so keyboard focus survives the redraw (a second press just says it's running).
      h("button", { type: "button", class: "btn", "aria-label": `Run ${s.name} now`, "aria-busy": busy ? "true" : null, onclick: () => runNow(s) }, busy ? "Running..." : "Run now"),
      last?.notePath ? h("button", { type: "button", class: "btn-text", "aria-label": `Open the latest result of ${s.name}`, onclick: () => showInBrain({ path: last.notePath, view: "note" }) }, "Open result") : null,
      s.history?.length ? h("button", { type: "button", class: "btn-text", "aria-label": `History of ${s.name}`, onclick: () => openHistory(s) }, "History") : null,
      h("button", { type: "button", class: "btn-text", "aria-label": `Edit ${s.name}`, onclick: () => openEditor(s.kind, s) }, "Edit"),
      h("button", { type: "button", class: "btn-text", "aria-label": `Delete ${s.name}`, onclick: () => remove(s) }, "Delete"),
    ),
  );
}

/** The month's spend and the limit (editable). */
function capRow(cap, spent) {
  const input = h("input", { class: "input td-mini", type: "number", min: "0", step: "0.5", value: String(cap), "aria-label": "Monthly limit for AI tasks, in dollars" });
  input.addEventListener("change", async () => {
    const value = Number(input.value);
    if (!Number.isFinite(value) || value < 0) {
      input.value = String(capOf(state.settings));
      return showMessage("The monthly limit must be a number of dollars, 0 or more. 0 means only free AIs run.");
    }
    await saveSettings({ scheduleCapUsd: Math.round(value * 100) / 100 });
    emit("schedules");
    announce(`Monthly limit for AI tasks set to ${formatUsd(value)}`);
  });
  return h(
    "div",
    { class: "td-row" },
    h("span", { class: "muted" }, `AI tasks this month: ${formatUsd(spent, { precise: true })} of`),
    input,
    h("span", { class: "faint" }, "dollars. A run that would go past the limit is skipped."),
  );
}

// ---------- Actions ----------

async function setOn(id, on) {
  const s = schedules().find((x) => x.id === id);
  if (!s) return;
  // Turning on again starts from now: whatever was missed while it was off doesn't run.
  const next = withNextAt({ ...s, on }, new Date());
  if (on && !next.nextAt) {
    showMessage(`"${s.name}" has no time left to run. Press Edit and pick a later time.`);
    return emit("schedules");
  }
  await saveList(schedules().map((x) => (x.id === id ? next : x)));
  announce(`${s.name} ${on ? "on" : "off"}`);
}

async function runNow(s) {
  if (runner().isRunning(s.id)) return showMessage(`"${s.name}" is already running.`);
  // Cost first: a paid run says what it costs before it starts.
  if (s.kind === "ai") {
    const est = runEstimate(s);
    if (est > 0) {
      const ok = await confirmDialog({ title: `Run "${s.name}" now?`, message: `It sends the prompt to ${modelLabel(s.modelId)}. Cost: about ${formatUsd(est, { precise: true })}. The answer is saved in your Brain.`, confirmLabel: "Run it" });
      if (!ok) return;
    }
  }
  const going = runner().runNow(s.id);
  emit("schedules"); // shows "Running..."
  const result = await going;
  if (result?.busy) showMessage(`"${s.name}" is already running.`);
  emit("schedules");
}

async function remove(s) {
  const ok = await confirmDialog({ title: `Delete "${s.name}"?`, message: s.kind === "ai" ? "It won't run again. Answers it already saved stay in your Brain." : "It won't remind you again.", confirmLabel: "Delete", danger: true });
  if (!ok) return;
  await saveList(schedules().filter((x) => x.id !== s.id));
  announce(`${s.name} deleted`);
  setTimeout(() => document.querySelector('[data-widget="Schedules"] .td-row .btn')?.focus(), 0); // its row is gone
}

/** The last 20 runs: when, how it went, the cost, and the saved note. */
function openHistory(s) {
  const now = new Date();
  const words = { ok: "Done", skipped: "Skipped", error: "Didn't work" };
  let close = () => {};
  const rows = [...(s.history ?? [])].reverse().map((e) =>
    h(
      "li",
      { class: "td-task" },
      h("b", {}, `${formatWhen(new Date(e.at), now)}: ${words[e.status] ?? e.status}${e.cost ? `, ${formatUsd(e.cost, { precise: true })}` : ""}`),
      e.detail ? h("span", { class: "faint" }, e.detail) : null,
      e.notePath ? h("div", {}, h("button", { type: "button", class: "btn-text", onclick: () => (close(), showInBrain({ path: e.notePath, view: "note" })) }, `Open ${e.notePath}`)) : null,
    ),
  );
  close = infoDialog({ title: `History: ${s.name}`, content: h("div", {}, h("p", { class: "muted" }, "The last 20 runs, newest first."), h("ul", { class: "td-tasks" }, rows)) });
}

// ---------- The editor ----------

const DAY_BOXES = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Only the timing fields its type uses (the editor keeps all of them while you switch). */
function cleanTiming(t) {
  if (t.type === "hours") return { type: "hours", hours: Number(t.hours), ...(t.start ? { start: t.start } : {}) };
  if (t.type === "once") return { type: "once", date: t.date, time: t.time };
  if (t.type === "weekly") return { type: "weekly", time: t.time, days: t.days };
  return { type: t.type, time: t.time };
}

/** A labelled field (label above the control), the same look as Settings. */
const field = (label, control, help = null) => h("label", { class: "field" }, h("span", {}, label), control, help);

/**
 * New or edit, for a reminder or an AI task.
 * @param {"reminder"|"ai"} kind
 * @param {object} [existing]  the schedule being edited
 */
function openEditor(kind, existing = null) {
  const isAi = kind === "ai";
  const models = state.models ?? [];
  const t0 = { type: isAi ? "weekdays" : "daily", time: "08:00", date: today(), days: [1], hours: 4, ...(existing?.timing ?? {}) };

  const name = h("input", { class: "input", type: "text", maxlength: "80", value: existing?.name ?? "" });
  const note = h("textarea", { class: "input", rows: "3" }, existing?.note ?? "");
  const prompt = h("textarea", { class: "input", rows: "6" }, existing?.prompt ?? "");
  const useBrain = h("input", { type: "checkbox", checked: existing?.useBrain || null });

  // The AI picker: every model in the picker list, plus the saved one if it's hidden or gone.
  const modelSelect = h("select", { class: "input" });
  const fillModels = (picked) => {
    const opts = models.map((m) => h("option", { value: m.id, selected: m.id === picked || null }, `${m.label}${m.disabled ? " (off in Private mode)" : ""}`));
    if (picked && !models.some((m) => m.id === picked)) opts.unshift(h("option", { value: picked, selected: true }, `${modelLabel(picked)}${modelNote(picked) || " (hidden)"}`));
    if (!opts.length) opts.push(h("option", { value: "", disabled: true, selected: true }, "No AI set up yet"));
    modelSelect.replaceChildren(...opts);
  };
  const defaultId = models.some((m) => m.id === state.settings.defaultModelId) ? state.settings.defaultModelId : null;
  fillModels(existing?.modelId ?? suggestModelId("", models, defaultId));
  const hint = h("p", { class: "faint", id: "sched-web-hint" });
  const costLine = h("p", { class: "faint", "aria-live": "polite" });
  modelSelect.setAttribute("aria-describedby", "sched-web-hint");

  // Job listings template: role and place fill in the prompt.
  const role = h("input", { class: "input", type: "text", placeholder: "e.g. junior data analyst" });
  const place = h("input", { class: "input", type: "text", placeholder: "e.g. Denver, CO" });
  const jobsBox = h("div", { class: "field", hidden: true }, field("Job title", role), field("Near", place));
  const fillJobs = () => (prompt.value = jobsPrompt(role.value, place.value));
  role.addEventListener("input", () => (fillJobs(), refresh()));
  place.addEventListener("input", () => (fillJobs(), refresh()));

  // When it runs.
  const type = h("select", { class: "input" }, TIMING_TYPES.map((x) => h("option", { value: x.id, selected: x.id === t0.type || null }, x.label)));
  const time = h("input", { class: "input td-mini", type: "time", value: t0.time ?? "08:00" });
  const date = h("input", { class: "input td-mini", type: "date", value: t0.date ?? today() });
  const hours = h("input", { class: "input td-mini", type: "number", min: "1", max: "168", step: "1", value: String(t0.hours ?? 4) });
  const dayBoxes = DAY_BOXES.map(([n, label]) => {
    const box = h("input", { type: "checkbox", value: String(n), checked: (t0.days ?? []).includes(n) || null });
    return h("label", { class: "td-pick-row" }, box, " ", label);
  });
  const timeField = field("Time", time);
  const dateField = field("Date", date);
  const hoursField = field("Every how many hours", hours);
  const daysField = h("fieldset", { class: "field sched-days" }, h("legend", {}, "Days"), h("div", { class: "td-row" }, dayBoxes));
  const showTiming = () => {
    timeField.hidden = type.value === "hours";
    dateField.hidden = type.value !== "once";
    daysField.hidden = type.value !== "weekly";
    hoursField.hidden = type.value !== "hours";
  };
  type.addEventListener("change", showTiming);
  showTiming();

  /** The hint about web-search AIs and the cost of one run, for what's typed and picked right now. */
  function refresh() {
    if (!isAi) return;
    const id = modelSelect.value;
    const wantsWeb = looksLikeWebSearch(prompt.value);
    const hasWeb = models.some((m) => isWebModel(m.id));
    hint.textContent = wantsWeb && !isWebModel(id) ? `${WEB_HINT} ${hasWeb ? "Perplexity Sonar is connected: pick it above." : "Connect Perplexity in Settings > API keys to use it."}` : WEB_HINT;
    const est = estimateRunCost(id, prompt.value, state.settings.priceOverrides ?? {}, useBrain.checked ? BRAIN_CHARS : 0);
    costLine.textContent = !id ? "" : est === null ? "Price unknown, so runs are skipped (the monthly limit can't be checked). Add this AI's price in Settings > Pricing." : est === 0 ? "Free: this AI runs on your PC or your plan." : `About ${formatUsd(est, { precise: true })} per run (AIs that think before answering can cost more). It counts toward the monthly limit for AI tasks.${isWebModel(id) ? " Perplexity also charges a small fee per web search, which isn't counted here." : ""}`;
  }
  prompt.addEventListener("input", refresh);
  modelSelect.addEventListener("change", refresh);
  useBrain.addEventListener("change", refresh);
  // Once the prompt is written, suggest a web-search AI if it needs one (only for new tasks, only once).
  let suggested = Boolean(existing);
  prompt.addEventListener("change", () => {
    if (suggested) return;
    const pick = suggestModelId(prompt.value, models, modelSelect.value);
    if (pick && pick !== modelSelect.value) {
      fillModels(pick);
      suggested = true;
      announce(`${modelLabel(pick)} picked: it can search the web`);
      refresh();
    }
  });

  // One-click starters (new AI tasks only).
  const useTemplate = (tpl) => {
    name.value = tpl.name;
    prompt.value = tpl.prompt;
    useBrain.checked = Boolean(tpl.useBrain);
    type.value = tpl.timing.type;
    time.value = tpl.timing.time ?? "08:00";
    for (const label of dayBoxes) {
      const box = label.querySelector("input");
      box.checked = (tpl.timing.days ?? []).includes(Number(box.value));
    }
    jobsBox.hidden = tpl.id !== "jobs";
    showTiming();
    if (tpl.webSearch) fillModels(suggestModelId(tpl.prompt, models, modelSelect.value));
    refresh();
    (tpl.id === "jobs" ? role : name).focus();
  };
  const templates = isAi && !existing ? h("div", { class: "field" }, h("span", {}, "Start from"), h("div", { class: "td-row" }, AI_TEMPLATES.map((tpl) => h("button", { type: "button", class: "btn", onclick: () => useTemplate(tpl) }, tpl.label)))) : null;

  const error = h("p", { class: "sched-error", role: "alert" });
  const save = h("button", { type: "button", class: "btn btn-primary" }, existing ? "Save" : isAi ? "Add AI task" : "Add reminder");
  const cancel = h("button", { type: "button", class: "btn" }, "Cancel");

  const content = h(
    "div",
    { class: "field" },
    templates,
    field(isAi ? "Name" : "Title", name),
    isAi ? jobsBox : null,
    isAi ? field("What should the AI do?", prompt) : field("Note (optional)", note),
    isAi ? field("AI", modelSelect) : null,
    isAi ? hint : null,
    isAi ? h("label", { class: "td-pick-row" }, useBrain, " Send matching Brain notes with the prompt (private notes are never sent)") : null,
    isAi ? costLine : null,
    field("When", type),
    timeField,
    dateField,
    daysField,
    hoursField,
    h("p", { class: "faint" }, "Schedules run only while Roundtable is open. Anything missed while it was closed runs once when you open it."),
    error,
  );
  refresh();

  const close = infoDialog({ title: existing ? `Edit ${existing.name}` : isAi ? "New AI task" : "New reminder", content, actions: [cancel, save] });
  cancel.addEventListener("click", () => close());
  save.addEventListener("click", async () => {
    // t0 carries an "every N hours" start time over from the saved schedule, so its grid stays put.
    const timing = cleanTiming({ ...t0, type: type.value, time: time.value, date: date.value, hours: hours.value, days: dayBoxes.map((l) => l.querySelector("input")).filter((b) => b.checked).map((b) => Number(b.value)) });
    // Start from the schedule as saved NOW (it may have run while the panel was open), so its history is kept.
    const latest = existing ? (schedules().find((s) => s.id === existing.id) ?? existing) : null;
    const draft = { ...(latest ?? {}), kind, name: name.value, note: note.value, prompt: prompt.value, modelId: isAi ? modelSelect.value || null : undefined, useBrain: useBrain.checked, timing };
    // A "once" schedule that already ran turned itself off: picking a new time turns it back on.
    if (latest && !latest.on && latest.timing?.type === "once" && latest.history?.length && timing.type === "once") draft.on = true;
    const problem = validateSchedule(draft);
    if (problem) {
      error.textContent = problem;
      return;
    }
    const made = makeSchedule(draft);
    const list = existing ? schedules().map((s) => (s.id === existing.id ? made : s)) : [...schedules(), made];
    await saveList(list);
    close();
    announce(`${made.name} saved. ${nextLine(made)}`);
    // Home was redrawn behind the panel, so the button that opened it is gone: focus the new row's Edit button.
    setTimeout(() => [...document.querySelectorAll('[data-widget="Schedules"] button')].find((b) => b.getAttribute("aria-label") === `Edit ${made.name}`)?.focus(), 0);
  });
  setTimeout(() => (templates ? templates.querySelector("button") : name).focus(), 0);
}
