// trainView.js – the Train page (its own place on the rail since 2026-11-30; before that it was a view
// inside the Brain). Owner's "Mockup A":
//   left:  the jobs (Every agent, Lead, Builder, Reviewer, Researcher), each with its rules count, the AI it
//          has in the open project and its Lifelines; under them, what agents may record (by kind)
//   right: the Growth mode, the selected job's rules (add, edit, turn off, delete), and the seven
//          principles for training agents well, each with an "Add as rule" button.
// The rules live in the Brain note me/agent-rules.md (context.js reads and writes it), so the person can
// also edit them as text; only the rule lines change, anything else typed in the note stays.

import { h, icon, renderKeepingFocus, announce, toggle } from "./dom.js";
import { state, saveSettings, emit, usableModels } from "../state.js";
import { openNote, writeNote } from "../lib/brain/store.js";
import { RULES_NOTE, RULE_WHO, parseRules, rulesNoteFrom, rulesText, systemWithBrain } from "../lib/brain/context.js";
import { TRAINING_INSIGHTS, STARTER_RULES, suggestRulesFromRun, rulesTestPrompt } from "../lib/brain/trainingGuide.js";
import { send } from "../lib/providers/index.js";
import { renderMarkdown } from "./markdown.js";
import { friendlyError } from "../lib/errors.js";
import { GROWTH_MODES, DEFAULT_GROWTH_MODE, CAPTURE_KINDS, captureAllowed, PAID_LIFELINES, LOCAL_LIFELINE_GUARD } from "../lib/workspace/seatBrain.js";
import { SEAT_ROLES, seatKey } from "../lib/workspace/seats.js";
import { openExternal } from "../actions.js";
import { showInBrain, workspaceFolder } from "./lazyViews.js";
import { loadProject } from "../lib/workspace/projects.js";
import { modelLabel } from "../lib/providers/index.js";

let viewEl = null;
// loaded: the note exists and was read (saves then pass `expect`). readError: it couldn't be read, so saving is off.
const tr = { who: "Every agent", text: null, loaded: false, readError: null, ruleEdit: null, project: null };
// "Test my rules": { who, model, text, error, stop: AbortController | null } (one test at a time, free, on this PC)
const test = { who: null, model: null, text: "", error: "", stop: null };

const GROWTH_TEXT = {
  manual: ["Manual", "You approve every note before it's saved."],
  guided: ["Guided", "New assets and sources save automatically. Lessons wait for your OK."],
  auto: ["Auto-grow", "New notes save automatically. You can undo any save in Brain suggestions."],
};
const JOB_NOTE = { "Every agent": "Applies to Chats and Projects", ...Object.fromEntries(SEAT_ROLES.map((r) => [r.name, r.job])) };
const displayWho = (who) => (who === "Every agent" ? "All agents" : who);

export function initTrain(container) {
  viewEl = container;
}

/** Open the Train page: read the rules note fresh (it may have been edited in Notepad) and the open project's seats. */
export async function renderTrain() {
  await load();
  draw();
}

async function load() {
  const got = await openNote(RULES_NOTE);
  tr.text = got.ok ? got.text : "";
  tr.loaded = got.ok && got.exists;
  tr.readError = got.ok ? null : got.error || "The rules note couldn't be read.";
  try {
    const folder = workspaceFolder();
    tr.project = folder ? await loadProject(folder) : null;
  } catch {
    tr.project = null;
  }
}

async function redraw(focusKey, { reload = false } = {}) {
  if (reload) await load();
  draw();
  // The row may be gone (a rule moved to another job, or deleted): then focus the new-rule box.
  if (focusKey) (viewEl?.querySelector(`[data-focus="${CSS.escape(focusKey)}"]`) ?? viewEl?.querySelector('[data-focus="rule-new"]'))?.focus();
}

function draw() {
  if (!viewEl || state.mode !== "train") return;
  const mode = GROWTH_MODES.includes(state.settings.growthMode) ? state.settings.growthMode : DEFAULT_GROWTH_MODE;
  renderKeepingFocus(
    viewEl,
    h(
      "div",
      { class: "trp" },
      h("header", { class: "trp-head" }, h("div", {}, h("p", { class: "td-kick" }, "TRAIN"), h("h1", {}, "Train your agents"), h("p", { class: "muted" }, "Standing rules your agents follow, and what Project seats may save to your Brain.")), h("span", { class: "chip trp-pill" }, `Growth: ${GROWTH_TEXT[mode][0]}`)),
      h("div", { class: "trp-grid" }, h("aside", { class: "trp-side", "aria-label": "Agents and what they may record" }, roster(), lifelines(), capture()), h("div", { class: "trp-main" }, growth(mode), rulesBlock(), suggestedRulesBlock(), quickAddRules(), rulesTest(), insights(), h("div", { class: "row-actions" }, h("button", { type: "button", class: "btn", onclick: () => showInBrain({ path: RULES_NOTE, view: "note" }) }, `Open ${RULES_NOTE} in the Brain`)))),
    ),
  );
}

// ---------- left: the jobs ----------

function roster() {
  const rules = parseRules(tr.text);
  const seats = tr.project?.seats ?? [];
  const aiOf = (who) => {
    const role = SEAT_ROLES.find((r) => r.name === who)?.role;
    const s = role ? seats.find((x) => seatKey(x) === role) : null;
    return s?.modelId ? modelLabel(s.modelId) : null;
  };
  return h(
    "section",
    { class: "trp-roster" },
    h("h2", { class: "trp-h" }, "Project roles"),
    h(
      "ul",
      { class: "trp-jobs" },
      RULE_WHO.map((who) => {
        const n = rules.filter((r) => r.on && r.who === who).length;
        const ai = aiOf(who);
        return h(
          "li",
          {},
          h(
            "button",
            { type: "button", class: `trp-job${tr.who === who ? " is-on" : ""}`, "aria-pressed": String(tr.who === who), "data-focus": `job-${who}`, onclick: () => ((tr.who = who), (tr.ruleEdit = null), redraw(`job-${who}`)) },
            h("b", {}, who === "Every agent" ? "All agents" : who),
            h("span", { class: "faint" }, JOB_NOTE[who]),
            h("span", { class: "trp-job-meta" }, `${n} ${n === 1 ? "rule" : "rules"} on`, ai ? ` · ${ai} in ${tr.project.name}` : ""),
          ),
        );
      }),
    ),
  );
}

function lifelines() {
  return h(
    "section",
    { class: "trp-box" },
    h("h2", { class: "trp-h" }, "Lifelines"),
    h("p", { class: "faint" }, `Paid AIs can ask a teammate ${PAID_LIFELINES} question per task. Local AIs can ask up to ${LOCAL_LIFELINE_GUARD}. Turn on "Let teammates ask each other" in a project's Guardrails > Run controls.`),
  );
}

function capture() {
  const now = state.settings.captureFolders ?? {};
  return h(
    "fieldset",
    { class: "trp-box trp-capture" },
    h("legend", { class: "trp-h" }, "What agents may record"),
    CAPTURE_KINDS.map((k) => {
      const sw = toggle({
        label: k.label,
        checked: captureAllowed(k.folder, now),
        onChange: async (on) => {
          await saveSettings({ captureFolders: { ...(state.settings.captureFolders ?? {}), [k.folder]: on } });
          announce(on ? `${k.label}: agents may suggest these` : `${k.label}: agents won't record these`);
          redraw(`capture-${k.folder}`);
        },
      });
      sw.setAttribute("data-focus", `capture-${k.folder}`);
      return h("div", { class: "trp-cap" }, sw, h("div", {}, h("div", {}, k.label, h("span", { class: "faint mono" }, ` ${k.folder}/`)), h("p", { class: "faint" }, k.note)));
    }),
    h("p", { class: "faint" }, "Corrections to how an agent works always wait for your OK, in every Growth mode."),
  );
}

// ---------- right: Growth mode, rules, principles ----------

function growth(mode) {
  return h(
    "fieldset",
    { class: "train-modes" },
    h("legend", {}, "Growth mode: what happens when an agent finds something worth keeping"),
    GROWTH_MODES.map((m) =>
      h(
        "label",
        { class: `train-mode${m === mode ? " is-on" : ""}` },
        // Arrow keys pick the next mode (a "change"); the redraw puts focus back on the picked one.
        h("input", { type: "radio", name: "growth-mode", value: m, "data-focus": `growth-${m}`, checked: m === mode ? true : null, onchange: async () => (await saveSettings({ growthMode: m }), announce(`Growth mode: ${GROWTH_TEXT[m][0]}`), redraw(`growth-${m}`)) }),
        h("b", {}, GROWTH_TEXT[m][0], m === DEFAULT_GROWTH_MODE ? h("span", { class: "faint" }, " (default)") : null, m === mode ? h("span", { class: "train-picked" }, " ", icon("check"), "Selected") : null),
        h("span", {}, GROWTH_TEXT[m][1]),
      ),
    ),
    h("p", { class: "faint" }, "Notes only save after a task passes review. Changes to existing notes always wait for your OK."),
  );
}

/** Save the rules (only the rule lines of the note change). `expect`: not over an edit made in Notepad meanwhile. */
async function saveRules(next, said, focusKey) {
  if (tr.readError) {
    state.notice = `The rules note (${RULES_NOTE}) couldn't be read, so nothing was saved over it. Open it in the Brain to check it, then try again.`;
    emit("notice");
    return;
  }
  const oldText = tr.text ?? "";
  const r = await writeNote(RULES_NOTE, rulesNoteFrom(oldText, next), { seat: "You", approver: "you", action: "edit", ...(tr.loaded ? { expect: oldText } : {}) });
  if (!r.ok) {
    state.notice = r.error;
    emit("notice");
    return;
  }
  tr.ruleEdit = null;
  announce(said);
  redraw(focusKey, { reload: true });
}

function rulesBlock() {
  const rules = parseRules(tr.text);
  const whoSelect = (value, label) => h("select", { class: "input train-who", "aria-label": label }, RULE_WHO.map((w) => h("option", { value: w, selected: w === value ? true : null }, w)));
  // The picked job's rules (and, for one job, a note that the "Every agent" rules apply too). Unknown names show under All agents.
  const mine = rules.map((r, i) => ({ r, i })).filter(({ r }) => (tr.who === "Every agent" ? r.who === "Every agent" || !r.known : r.who === tr.who));
  const rows = mine.map(({ r, i }) => {
    if (tr.ruleEdit === i) {
      const text = h("input", { class: "input grow", value: r.text, "aria-label": "Rule text", "data-focus": `rule-text-${i}` });
      const who = whoSelect(r.known ? r.who : tr.who, "Who follows it");
      return h("li", { class: "train-rule" }, text, who, h("button", { type: "button", class: "btn btn-primary", onclick: () => text.value.trim() && saveRules(rules.map((x, j) => (j === i ? { ...x, text: text.value.trim(), who: who.value, known: true } : x)), "Rule saved.", `rule-edit-${i}`) }, "Save"), h("button", { type: "button", class: "btn", onclick: () => ((tr.ruleEdit = null), redraw(`rule-edit-${i}`)) }, "Cancel"));
    }
    const sw = toggle({ label: `Rule on: ${r.text}`, checked: r.on, onChange: (on) => saveRules(rules.map((x, j) => (j === i ? { ...x, on } : x)), on ? "Rule on." : "Rule off.", `rule-on-${i}`) });
    sw.setAttribute("data-focus", `rule-on-${i}`);
    return h(
      "li",
      { class: `train-rule${r.on ? "" : " is-off"}` },
      sw,
      h("span", { class: "grow" }, r.text, " ", h("span", { class: "chip train-chip" }, displayWho(r.who)), r.known ? null : h("span", { class: "train-warn" }, ` "${r.who}" isn't one of the agents, so this rule is off. Edit it to pick who follows it.`)),
      h("button", { type: "button", class: "btn-text", "data-focus": `rule-edit-${i}`, "aria-label": `Edit rule: ${r.text}`, onclick: () => ((tr.ruleEdit = i), redraw(`rule-text-${i}`)) }, "Edit"),
      h("button", { type: "button", class: "btn-text", "aria-label": `Delete rule: ${r.text}`, onclick: () => saveRules(rules.filter((_, j) => j !== i), "Rule deleted. Its old text is in the note's Earlier versions.", "rule-new") }, "Delete"),
    );
  });
  const who = tr.who;
  const label = who === "Every agent" ? "all agents" : `the ${who}`;
  const newText = h("input", { class: "input grow", placeholder: "e.g. Keep answers short and use plain English", "aria-label": `New rule for ${label}`, "data-focus": "rule-new" });
  const add = () => newText.value.trim() && saveRules([...rules, { on: true, who, text: newText.value.trim(), known: true }], "Rule added.", "rule-new");
  newText.addEventListener("keydown", (e) => e.key === "Enter" && add());
  const others = who === "Every agent" ? 0 : rules.filter((r) => r.on && r.who === "Every agent").length;
  return h(
    "section",
    { class: "train-rules", "aria-label": `Rules for ${label}` },
    h("h3", {}, who === "Every agent" ? "Rules all agents follow" : `Rules for the ${who}`),
    tr.readError ? h("p", { class: "train-warn", role: "alert" }, `${RULES_NOTE} couldn't be read (${tr.readError}). Rules can't be changed until it can.`) : null,
    rows.length ? h("ul", {}, rows) : h("p", { class: "faint" }, "No rules yet. Type one below, or add a starter rule."),
    others ? h("p", { class: "faint" }, `The ${who} also follows the ${others} ${others === 1 ? "rule" : "rules"} for all agents.`) : null,
    h("div", { class: "train-add" }, newText, h("button", { type: "button", class: "btn btn-primary", onclick: add }, `Teach ${who === "Every agent" ? "all agents" : `the ${who}`}`)),
    h("p", { class: "faint" }, "All-agent rules apply to Chats and Projects. Role rules apply to that seat in Projects."),
  );
}

/** F4: post-run AI rule suggestions from the currently open project (tasks that took 2+ rounds or failed checks). */
function suggestedRulesBlock() {
  if (!tr.project) return null;
  const rules = parseRules(tr.text);
  const recs = suggestRulesFromRun(tr.project, rules);
  if (!recs.length) return null;
  return h(
    "section",
    { class: "trp-box", "aria-label": "Suggested rules from your last run" },
    h("h3", {}, `Suggested rules from ${tr.project.name}`),
    h("p", { class: "faint" }, "Picked from tasks that needed extra review rounds. One click adds the rule to me/agent-rules.md."),
    h(
      "div",
      { class: "train-quick-grid" },
      recs.map((rec) =>
        h(
          "div",
          { class: "train-quick-card" },
          h("div", { class: "train-quick-head" }, h("b", {}, rec.who), h("span", { class: "chip train-chip" }, "Suggested")),
          h("p", {}, rec.text),
          h("p", { class: "faint" }, rec.reason),
          h(
            "button",
            {
              type: "button",
              class: "btn btn-primary",
              "data-focus": `rec-${rec.id}`,
              onclick: () => saveRules([...rules, { on: true, who: rec.who, text: rec.text, known: true }], `Rule added for ${rec.who}.`, `rec-${rec.id}`),
            },
            `Add for ${rec.who}`,
          ),
        ),
      ),
    ),
  );
}

/** Starter rule cards (plain human labels in the UI). */
function quickAddRules() {
  const rules = parseRules(tr.text);
  const has = (text) => rules.some((r) => r.text.trim().toLowerCase() === text.trim().toLowerCase());
  return h(
    "details",
    { class: "train-insights", open: rules.length === 0 ? true : null },
    h("summary", {}, h("b", {}, "Starter rules"), h("span", { class: "faint" }, " Useful defaults you can add in one click")),
    h(
      "div",
      { class: "train-quick-grid", style: "padding: var(--s3)" },
      STARTER_RULES.map((sr) => {
        const added = has(sr.text);
        return h(
          "div",
          { class: "train-quick-card" },
          h("div", { class: "train-quick-head" }, h("b", {}, sr.title), h("span", { class: "chip train-chip" }, displayWho(sr.who))),
          h("p", {}, sr.summary),
          h(
            "button",
            {
              type: "button",
              class: "btn",
              disabled: added ? true : null,
              "data-focus": `starter-${sr.id}`,
              onclick: () => saveRules([...rules, { on: true, who: sr.who, text: sr.text, known: true }], `Rule added for ${displayWho(sr.who)}.`, `starter-${sr.id}`),
            },
            added ? "Added" : "Add rule",
          ),
        );
      }),
    ),
  );
}

// ---------- Test my rules (free: a model on this PC only) ----------

/** The rules the picked job follows (on, for it or for every agent), as rule objects. */
function rulesFor(who) {
  const role = who === "Every agent" ? null : who.toLowerCase();
  return parseRules(tr.text).filter((r) => r.on && r.known !== false && (r.who === "Every agent" || (role && r.who.toLowerCase() === role)));
}

/** The free local model for the test: Ollama only (never a paid one), or null. */
const localTestModel = () => usableModels().find((m) => m.provider === "ollama")?.id ?? null;

function rulesTest() {
  const who = tr.who;
  const mine = rulesFor(who);
  const label = who === "Every agent" ? "all agents" : `the ${who}`;
  const running = Boolean(test.stop);
  const shown = test.who === who;
  const result = h("div", { class: "md train-test-result" });
  if (shown && test.text) result.innerHTML = renderMarkdown(test.text);
  return h(
    "section",
    { class: "trp-box train-test", "aria-label": "Test my rules" },
    h("h3", {}, "Test my rules"),
    h("p", { class: "faint" }, `Try your rules on a quick sample task using a free local AI. Nothing is charged or saved.`),
    h(
      "div",
      { class: "row-actions" },
      running
        ? h("button", { type: "button", class: "btn", onclick: () => test.stop?.abort() }, "Stop")
        : h("button", { type: "button", class: "btn", "data-focus": "rules-test", disabled: mine.length ? null : true, onclick: runRulesTest }, `Test the rules for ${label}`),
      mine.length ? null : h("span", { class: "faint" }, "Add a rule first."),
    ),
    shown && test.error ? h("p", { class: "train-warn", role: "alert" }, test.error) : null,
    shown && (test.text || running) ? h("div", { "aria-live": "polite" }, h("p", { class: "faint" }, `${running ? "Testing with" : "Tested with"} ${modelLabel(test.model)} (free, on this PC)`), result) : null,
  );
}

async function runRulesTest() {
  const who = tr.who;
  const model = localTestModel();
  Object.assign(test, { who, model, text: "", error: "", stop: null });
  if (!model) {
    test.error = "Test my rules only uses a free AI on this PC, and none is ready. Install Ollama (free, from ollama.com), start it, then download a small model such as qwen3:8b under Settings > Models. Then press Test again. Roundtable never pays for this test.";
    return redraw("rules-test");
  }
  const rules = rulesFor(who);
  const role = who === "Every agent" ? null : who.toLowerCase();
  // The same "Mandatory" block a real seat gets (context.js), so the test shows how the rules really land.
  const system = systemWithBrain(`You are ${who === "Every agent" ? "an AI agent" : `the ${who}`} of a small AI team in the Roundtable app.`, [{ path: RULES_NOTE, text: rulesText(rules, role) }]);
  test.stop = new AbortController();
  redraw();
  try {
    const res = await send({ modelId: model, system, messages: [{ role: "user", content: rulesTestPrompt(who, rules) }], kind: "chat", category: "train-test", signal: test.stop.signal });
    test.text = String(res.text ?? "").trim() || "(The model gave no answer. Try again, or download another model under Settings > Models.)";
    announce("Rules test finished.");
  } catch (err) {
    if (err?.code !== "ABORTED") test.error = `The test couldn't run: ${friendlyError(err).message || err?.message || err}`;
  } finally {
    test.stop = null;
    redraw("rules-test");
  }
}

function insights() {
  const rules = parseRules(tr.text);
  const has = (text) => rules.some((r) => r.text === text);
  return h(
    "details",
    { class: "train-insights" },
    h("summary", {}, h("b", {}, `Why good rules work (${TRAINING_INSIGHTS.length} guides)`), h("span", { class: "faint" }, " Sourced tips you can add as rules")),
    TRAINING_INSIGHTS.map((t) =>
      h(
        "div",
        { class: "train-insight" },
        h("b", {}, t.title),
        h("p", { class: "muted" }, t.summary),
        h("p", { class: "train-rule-preview" }, t.rule, h("span", { class: "faint" }, ` (${displayWho(t.who)})`)),
        h(
          "div",
          { class: "row-actions" },
          has(t.rule) ? h("span", { class: "faint", tabindex: "-1", "data-focus": `insight-${t.id}` }, "Added") : h("button", { type: "button", class: "btn", "aria-label": `Add as rule: ${t.title}`, onclick: () => saveRules([...rules, { on: true, who: t.who, text: t.rule, known: true }], "Rule added.", `insight-${t.id}`) }, "Add as rule"),
          h("button", { type: "button", class: "btn-text", onclick: () => openExternal(t.url) }, `Source: ${t.source}`),
        ),
      ),
    ),
  );
}
