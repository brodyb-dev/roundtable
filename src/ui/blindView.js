// blindView.js – Blind test: 2 to 6 answers labeled A, B, C... in random order.
// Vote first, then see which model wrote which. Votes feed the scoreboard.
// - 2 models: "which was better?" (A, B or a tie).
// - 3 or more: rank your 1st, 2nd and 3rd (see rankPicker.js).

import { h, icon, render, kindChip, announce } from "./dom.js";
import { state, on, usableModels, saveSettings, setStreaming, personaInstructions, emit, setMode } from "../state.js";
import { findModel, modelLabel } from "../lib/providers/index.js";
import { shuffle, newId } from "../lib/chats.js";
import { recordVote, recordRanking } from "../lib/votes.js";
import { MIN_MODELS, MAX_MODELS, letterFor } from "../lib/lineup.js";
import { buildColumn, runInColumn, runColumns, runNote, statsText, showThinking, errorBox } from "./columns.js";
import { renderMarkdown } from "./markdown.js";
import { openModelPicker } from "./modelPicker.js";
import { currentPersonaId, focusComposer } from "./composer.js";
import { runAction, hooks } from "../actions.js";
import { fileCardRow } from "./fileCards.js";
import { enablePictureViewer } from "./pictures.js";
import { rankPicker, medal } from "./rankPicker.js";

let viewEl;
let lineup = []; // the model ids being tested (in the user's chosen order)
let order = []; // the same ids, shuffled: order[0] is "Answer A"
let prompt = null; // the question (null = none yet; "" = files only)
let files = []; // text files attached to the question (every AI can read text, so they're fair here)
let runs = []; // results in A, B, C order
let columns = [];
// The vote, once cast. Two models: { pick: "A" | "B" | "T" }. Three or more:
// { places: [2, 0, 3] } = the answer positions that got 1st, 2nd, 3rd (0 = A).
let vote = null;

export function initBlindView(container) {
  viewEl = container;
  enablePictureViewer(viewEl); // pictures inside answers open bigger, like in Chat
  on("models", () => {
    fillLineup();
    if (state.mode === "blind" && !state.streaming) renderBlind();
  });
}

function fillLineup() {
  const usable = usableModels().map((m) => m.id);
  if (!usable.length) return;
  if (!lineup.length) lineup = (state.settings.blindModelIds ?? []).filter((id) => usable.includes(id)).slice(0, MAX_MODELS);
  // Prefer different models; if there's only one, test it against itself.
  while (lineup.length < MIN_MODELS) lineup.push(usable.find((id) => !lineup.includes(id)) ?? usable[0]);
}

/** Can the user vote right now? (Every answer finished, not voted yet.) */
export function canVote() {
  return state.mode === "blind" && !state.streaming && !vote && runs.length >= MIN_MODELS && runs.every((r) => r.status === "done");
}

export function renderBlind() {
  fillLineup();
  if (!usableModels().length) {
    render(
      viewEl,
      h(
        "div",
        { class: "empty" },
        icon("columns"),
        h("h2", {}, "Pick two AIs to test."),
        h("p", {}, "You'll need at least one model: a free local one through Ollama, or a cloud key."),
        h("button", { type: "button", class: "btn btn-primary", onclick: () => hooks.openWizard("ollama") }, "Choose models"),
      ),
    );
    return;
  }

  // Before a question is asked, show one empty column per model in the line-up.
  const count = prompt === null ? lineup.length : order.length;
  columns = Array.from({ length: count }, (_, i) => buildBlindColumn(i));

  render(
    viewEl,
    h(
      "div",
      { class: `compare cols-${count}` },
      intro(),
      prompt !== null ? fileCardRow(files, "compare-files") : null,
      h("div", { class: "columns" }, columns.map((c) => c.el)),
      footer(),
    ),
  );
}

/** One answer column. Names, costs and thinking only appear after the vote. */
function buildBlindColumn(i) {
  const letter = letterFor(i);
  const revealed = Boolean(vote);
  const run = runs[i];
  let title;
  if (revealed) {
    // Name the model that really answered (a backup model may have stepped in).
    const modelId = run?.servedBy ?? order[i];
    const model = findModel(modelId);
    title = h("span", { class: "col-title reveal-name" }, h("span", {}, `${letter} = ${model?.label ?? modelId}`), model ? kindChip(model.kind) : null, voteBadge(i));
  } else {
    title = h("span", { class: "col-title" }, h("span", {}, `Answer ${letter}`));
  }
  const col = buildColumn([title], { label: `Answer ${letter}` });
  if (run?.status === "done") {
    col.body.innerHTML = renderMarkdown(run.text); // escaped first, so safe
    col.foot.textContent = revealed ? statsText(run.stats, run.modelId, run.servedBy) : "Finished";
    // Thinking can give away which model is which, so it stays hidden until the vote is in.
    if (revealed) showThinking(col, run.thinking);
  } else if (run?.status === "stopped") {
    col.body.innerHTML = renderMarkdown(run.text);
    col.foot.textContent = "Stopped";
  } else if (run?.status === "error") {
    col.body.append(errorBox(run.error, { blind: true }));
    col.foot.textContent = "No answer";
  } else if (prompt === null) {
    col.body.append(h("p", { class: "muted" }, "Waiting for your question."));
  }
  return col;
}

/** After the vote: "Your pick" (2 models) or the medal this answer got (3 or more). */
function voteBadge(i) {
  if (vote.places) {
    const place = vote.places.indexOf(i) + 1; // 0 when this answer got no medal
    return place ? h("span", { class: "your-pick" }, medal(place)) : null;
  }
  return vote.pick === letterFor(i) ? h("span", { class: "your-pick" }, icon("check"), "Your pick") : null;
}

/** The text above the columns: the question, or (before one is asked) who's being tested. */
function intro() {
  if (prompt !== null) return h("p", { class: "compare-intro" }, h("strong", {}, "Question: "), prompt || "(files only)");
  const how = lineup.length === 2 ? "vote for the better one" : "rank your top three";
  return h(
    "div",
    { class: "compare-intro blind-setup" },
    h("p", {}, `Ask a question below. You'll see ${lineup.length} answers without names, ${how}, then find out who wrote which.`),
    h(
      "ul",
      { class: "blind-lineup", "aria-label": "Models being tested" },
      lineup.map((id, i) => {
        const name = findModel(id)?.label ?? "?";
        const changeBtn = h("button", { type: "button", class: "btn-text", "aria-haspopup": "dialog", "aria-label": `Change ${name}` }, "Change");
        changeBtn.addEventListener("click", () => pickModel(changeBtn, i));
        const removeBtn = lineup.length > MIN_MODELS ? h("button", { type: "button", class: "icon-btn", "aria-label": `Remove ${name}`, onclick: () => removeModel(i) }, icon("close")) : null;
        return h("li", {}, h("strong", {}, name), changeBtn, removeBtn);
      }),
      lineup.length < MAX_MODELS
        ? h("li", {}, h("button", { type: "button", class: "btn", id: "blind-add", "aria-haspopup": "dialog", onclick: (e) => pickModel(e.currentTarget, lineup.length) }, icon("plus"), "Add model"))
        : null,
    ),
  );
}

/** Choose the model for position i (i = one past the end adds a new one). */
function pickModel(anchor, i) {
  openModelPicker({
    anchor,
    currentId: lineup[i] ?? null,
    onPick: (id) => {
      lineup[i] = id;
      saveLineup();
    },
  });
}

function removeModel(i) {
  lineup.splice(i, 1);
  saveLineup();
  viewEl.querySelector("#blind-add")?.focus(); // the Remove button is gone; keep keyboard focus nearby
}

function saveLineup() {
  saveSettings({ blindModelIds: [...lineup] });
  renderBlind();
}

function footer() {
  if (prompt === null) return null;
  if (vote) {
    return h(
      "div",
      { class: "vote-row", role: "status" },
      h("span", {}, "Saved to your scoreboard."),
      h("button", { type: "button", class: "btn", onclick: reset }, "Try another question"),
      h("button", { type: "button", class: "btn-text", onclick: () => setMode("scoreboard") }, "See scoreboard"),
    );
  }
  if (!state.streaming && runs.some((r) => r.status === "error" || r.status === "stopped")) {
    return h(
      "div",
      { class: "vote-row", role: "status" },
      h("span", {}, "One answer didn't finish, so this round can't be voted on."),
      h("button", { type: "button", class: "btn", onclick: reset }, "Try another question"),
    );
  }
  const disabled = !canVote();
  if (order.length > 2) {
    return rankPicker({ letters: order.map((_, i) => letterFor(i)), disabled, onSave: castRanking });
  }
  return h(
    "div",
    { class: "vote-row", role: "group", "aria-label": "Which was better?" },
    h("span", {}, "Which was better?"),
    h("button", { type: "button", class: "btn", disabled, "aria-keyshortcuts": "A", onclick: () => castVote("A") }, "A"),
    h("button", { type: "button", class: "btn", disabled, "aria-keyshortcuts": "T", onclick: () => castVote("T") }, "It's a tie"),
    h("button", { type: "button", class: "btn", disabled, "aria-keyshortcuts": "B", onclick: () => castVote("B") }, "B"),
  );
}

/** The models that really answered, in A, B, C order (a backup model may have stepped in). */
function answeredIds() {
  return runs.map((r) => r.servedBy ?? r.modelId);
}

/** "A was Llama, B was Claude, ..." for screen readers after the vote. */
function revealText() {
  return answeredIds()
    .map((id, i) => `${letterFor(i)} was ${modelLabel(id)}`)
    .join(", ");
}

/** Two models: vote "A", "B" or "T" (tie). Also used by the A/T/B keyboard shortcuts. */
export async function castVote(letter) {
  if (!canVote() || runs.length !== 2) return; // with 3 or more answers you rank instead
  const answered = answeredIds();
  const winnerId = letter === "A" ? answered[0] : letter === "B" ? answered[1] : null;
  vote = { pick: letter };
  await recordVote(answered, winnerId);
  emit("votes");
  renderBlind();
  announce(`Vote saved. ${revealText()}.`);
}

/**
 * Three or more models: save the 1st, 2nd and 3rd place.
 * @param {number[]} places  answer positions (0 = A) for 1st, 2nd, 3rd
 */
async function castRanking(places) {
  if (!canVote() || runs.length < 3) return;
  const answered = answeredIds();
  vote = { places };
  await recordRanking(answered, places.map((i) => answered[i]));
  emit("votes");
  renderBlind();
  announce(`Ranking saved. ${revealText()}.`);
}

function reset() {
  prompt = null;
  files = [];
  runs = [];
  vote = null;
  renderBlind();
  focusComposer();
}

/**
 * Called by the composer in Blind test mode.
 * @param {string} text
 * @param {{name, text}[]} [textFiles]  attached text files (pictures are never allowed here)
 */
export async function runBlind(text, textFiles = []) {
  if (state.streaming) return;
  fillLineup();
  if (lineup.length < MIN_MODELS) return renderBlind();
  prompt = text;
  files = textFiles;
  vote = null;
  order = shuffle(lineup);
  const qid = newId(); // question id for the Usage page
  runs = order.map((modelId) => ({ modelId, status: "waiting" }));
  renderBlind();

  const controllers = order.map(() => new AbortController());
  setStreaming(true, () => controllers.forEach((c) => c.abort()));
  const system = personaInstructions(currentPersonaId());
  const myColumns = columns;
  // Cloud models answer together; local models take turns to save memory.
  const note = runNote(order);
  if (note) viewEl.querySelector(".compare-intro")?.append(h("span", { class: "faint" }, ` · ${note}`));
  const runOne = (i) =>
    runInColumn(myColumns[i], {
      modelId: order[i],
      prompt,
      files,
      system,
      signal: controllers[i].signal,
      blind: true, // no names, times, costs or thinking until after the vote
      qid,
      onErrorAction: (info) => runAction(info.action, info),
    }).then((run) => (runs[i] = run));
  await runColumns(order, runOne, (i) => (myColumns[i].foot.textContent = "Waiting its turn (saving memory)..."));
  setStreaming(false);
  emit("costs");
  const howToVote = runs.length === 2 ? "Both answers finished. Vote with A, T for a tie, or B." : "All answers finished. Rank your top three below the answers.";
  announce(canVote() ? howToVote : "Answers finished");
  renderBlind();
}
