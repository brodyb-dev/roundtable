// compareView.js – Compare: one question, 2 to 6 models answering side by side.
// After the answers arrive you can pick the best per category (pickBest.js),
// add one more model, or combine every answer into one (combineCard.js).

import { h, icon, render, kindChip, announce } from "./dom.js";
import { state, on, usableModels, saveSettings, setStreaming, personaInstructions, emit, setMode, saveCompare, loadCompareData } from "../state.js";
import { findModel, modelLabel } from "../lib/providers/index.js";
import { compareToMarkdown, fileNameFor, newId } from "../lib/chats.js";
import { buildColumn, runInColumn, runColumns, runNote, statsText, showThinking, errorBox } from "./columns.js";
import { MIN_MODELS, MAX_MODELS, letterFor } from "../lib/lineup.js";
import { categorize } from "../lib/categories.js";
import { savePick, categoryLabel } from "../lib/winners.js";
import { renderMarkdown } from "./markdown.js";
import { openModelPicker } from "./modelPicker.js";
import { currentPersonaId, focusComposer, clearComposerAttachments } from "./composer.js";
import { openDisagreePanel } from "./disagreePanel.js";
import { pickBestRow, syncPickRow } from "./pickBest.js";
import { createCombineCard } from "./combineCard.js";
import { runAction, hooks, saveTextFile } from "../actions.js";
import { pictureRow, enablePictureViewer } from "./pictures.js";
import { fileCardRow } from "./fileCards.js";
import { fileNote } from "../lib/files.js";
import { showMessage } from "./banner.js";
import { withPictureData, storePictures } from "../lib/pictureStore.js";
import { hasAnswer, compareData, newCompareEntry, compareSnippet } from "../lib/items.js";

let viewEl;
let slots = []; // model ids, one per column
let prompt = null; // the question being compared (null = none yet; "" = pictures only)
let images = []; // pictures attached to the question
let files = []; // text files attached to the question: [{ name, text }]
let runs = []; // results per column. A finished run may have `picks`: the categories it won.
let columns = []; // DOM pieces per column
let qid = null; // question id for the Usage page and the saved picks
let combine = null; // the "Combine answers" card while it's open (see combineCard.js)
let compareId = null; // id of the saved comparison on screen (null = not saved yet)
let picturesSaved = false; // have this question's pictures been saved as files yet?

export function initCompareView(container) {
  viewEl = container;
  enablePictureViewer(viewEl); // click the question's pictures to see them bigger
  on("models", () => {
    fillSlots();
    if (state.mode === "compare" && !state.streaming) renderCompare();
  });
  // The comparison on screen was moved to the Trash or deleted: clear it, like a deleted chat.
  on("chats", () => {
    if (!compareId || state.streaming) return;
    const entry = state.compares.find((c) => c.id === compareId);
    if (entry && !entry.trashedAt) return;
    clearComparison();
    if (state.mode === "compare") renderCompare();
  });
}

/** Forget the question and answers on screen (the columns' models stay). */
export function clearComparison() {
  if (state.streaming) return;
  closeCombine();
  prompt = null;
  images = [];
  files = [];
  runs = [];
  qid = null;
  compareId = null;
  picturesSaved = false;
  state.activeCompareId = null;
}

/** Make sure there are at least 2 slots with usable models (repeat the only model if needed). */
function fillSlots() {
  const usable = usableModels().map((m) => m.id);
  if (!usable.length) return;
  if (!slots.length) slots = (state.settings.compareModelIds ?? []).filter((id) => usable.includes(id)).slice(0, MAX_MODELS);
  while (slots.length < MIN_MODELS) slots.push(usable[slots.length % usable.length] ?? usable[0]);
}

export function renderCompare() {
  fillSlots();
  if (!usableModels().length) {
    render(
      viewEl,
      h(
        "div",
        { class: "empty" },
        icon("columns"),
        h("h2", {}, "Pick two AIs to compare."),
        h("p", {}, "You'll need at least one model: a free local one through Ollama, or a cloud key."),
        h("button", { type: "button", class: "btn btn-primary", onclick: () => hooks.openWizard("ollama") }, "Choose models"),
      ),
    );
    return;
  }

  columns = slots.map((modelId, i) => buildCompareColumn(modelId, i));

  const done = runs.filter((r) => r?.status === "done").length;
  const busy = state.streaming;
  render(
    viewEl,
    h(
      "div",
      { class: `compare cols-${slots.length}` },
      prompt !== null
        ? h("p", { class: "compare-intro" }, h("strong", {}, "Question: "), prompt || (files.length ? "(files only)" : images.length ? "(pictures only)" : ""))
        : h("p", { class: "compare-intro" }, `Ask a question below. Each AI answers side by side (up to ${MAX_MODELS}).`),
      prompt !== null ? fileCardRow(files, "compare-files") : null,
      prompt !== null ? pictureRow(images, "compare-pics") : null,
      h("div", { class: "columns" }, columns.map((c) => c.el)),
      combine?.el ?? null, // the same card element is put back each time, so it keeps its state
      h(
        "div",
        { class: "compare-actions" },
        h("button", { type: "button", class: "btn btn-primary", disabled: busy || done < 2, onclick: (e) => openDisagree(e.currentTarget) }, "Where do they disagree?"),
        h("button", { type: "button", class: "btn", id: "combine-open", disabled: busy || done < 2 || Boolean(combine), onclick: openCombine }, "Combine answers"),
        h("button", { type: "button", class: "btn", disabled: busy || done < 2, "aria-haspopup": "dialog", onclick: () => hooks.discussFromCompare?.(compareSnapshot()) }, icon("chat"), "Discuss these answers"),
        h("button", { type: "button", class: "btn", disabled: !done || busy, onclick: exportMarkdown }, "Export as Markdown"),
        slots.length < MAX_MODELS ? h("button", { type: "button", class: "btn", id: "compare-add", "aria-haspopup": "dialog", disabled: busy, onclick: (e) => addModel(e.currentTarget) }, icon("plus"), "Add model") : null,
      ),
    ),
  );
}

/** One column: its header (name, Change, Remove) and whatever its run has so far. */
function buildCompareColumn(modelId, i) {
  const model = findModel(modelId);
  const name = model?.label ?? modelId;
  const changeBtn = h(
    "button",
    { type: "button", class: "btn btn-ghost", "aria-haspopup": "dialog", disabled: state.streaming, "aria-label": `Change model ${letterFor(i)}, now ${name}` },
    "Change",
    icon("chevron"),
  );
  changeBtn.addEventListener("click", () => openModelPicker({ anchor: changeBtn, currentId: modelId, onPick: (id) => changeModel(i, id) }));
  const removeBtn =
    slots.length > MIN_MODELS
      ? h("button", { type: "button", class: "icon-btn", "aria-label": `Remove ${name}`, disabled: state.streaming, onclick: () => removeColumn(i) }, icon("close"))
      : null;
  const col = buildColumn([h("span", { class: "col-title" }, h("span", {}, name), model ? kindChip(model.kind) : null), changeBtn, removeBtn], { label: name });

  // Show earlier results again when coming back to this screen.
  const run = runs[i];
  if (run?.status === "done") {
    col.body.innerHTML = renderMarkdown(run.text); // escaped first, so safe
    col.foot.textContent = statsText(run.stats, run.modelId, run.servedBy);
    showThinking(col, run.thinking);
    render(col.extra, pickBestRow({ name: `Answer ${letterFor(i)}, ${name}`, picked: run.picks, onToggle: (category) => togglePick(i, category) }));
  } else if (run?.status === "stopped") {
    col.body.innerHTML = renderMarkdown(run.text);
    col.foot.textContent = "Stopped";
  } else if (run?.status === "error") {
    col.body.append(errorBox(run.error, { onErrorAction: (info) => onColumnError(i, info) }));
    col.foot.textContent = "No answer";
  } else if (prompt === null) {
    col.body.append(h("p", { class: "muted" }, "Waiting for your question."));
  } else if (!state.streaming) {
    // This column joined after the question was asked (its model was changed).
    // Nothing is sent until the person asks for it.
    col.body.append(
      h("p", { class: "muted" }, `${name} hasn't answered this question yet.`),
      h("button", { type: "button", class: "btn", onclick: () => runOneColumn(i) }, "Answer this question"),
    );
  }
  return col;
}

function saveSlots() {
  saveSettings({ compareModelIds: [...slots] });
}

// ---------- Changing the line-up ----------

/** A different model for column i. Its old answer (and picks) no longer apply. */
function changeModel(i, id) {
  if (id === slots[i]) return;
  slots[i] = id;
  saveSlots();
  if (runs[i]) {
    forgetPicksOf(runs[i]);
    runs[i] = { modelId: id, status: "waiting" };
    closeCombine();
  }
  renderCompare();
}

function removeColumn(i) {
  forgetPicksOf(runs[i]);
  slots.splice(i, 1);
  runs.splice(i, 1);
  closeCombine();
  saveSlots();
  renderCompare();
  viewEl.querySelector("#compare-add")?.focus(); // the Remove button is gone; keep keyboard focus nearby
}

/**
 * "+ Add model": pick one more model. If the comparison already has answers,
 * the new model answers the same question straight away.
 */
function addModel(anchor) {
  if (state.streaming || slots.length >= MAX_MODELS) return;
  openModelPicker({
    anchor,
    currentId: null,
    onPick: (id) => {
      slots.push(id);
      saveSlots();
      const i = slots.length - 1;
      if (prompt !== null && runs.some((r) => r?.status === "done")) {
        closeCombine(); // a combined answer wouldn't include the new one
        runOneColumn(i);
      } else {
        renderCompare();
      }
    },
  });
}

// ---------- Asking ----------

/** What every column sends: the same question, pictures, files and persona. */
function requestFor(i, signal) {
  return {
    modelId: slots[i],
    prompt,
    images,
    files,
    system: personaInstructions(currentPersonaId()),
    signal,
    qid,
    onErrorAction: (info) => onColumnError(i, info),
  };
}

function onColumnError(i, info) {
  return info.action === "retry" ? runOneColumn(i) : runAction(info.action, info);
}

/**
 * Called by the composer in Compare mode.
 * @param {string} text
 * @param {{name, mediaType, data}[]} [pictures]  attached pictures, sent to every column
 * @param {{name, text}[]} [textFiles]  attached text files, sent to every column
 */
export async function runCompare(text, pictures = [], textFiles = []) {
  if (state.streaming) return;
  fillSlots();
  if (!slots.length) return renderCompare();
  closeCombine();
  prompt = text;
  images = pictures;
  files = textFiles;
  compareId = null; // a new question is a new saved comparison
  picturesSaved = false;
  qid = newId(); // one id for this question, shared by every column (Usage page)
  runs = slots.map((modelId) => ({ modelId, status: "waiting" }));
  renderCompare();

  const controllers = slots.map(() => new AbortController());
  setStreaming(true, () => controllers.forEach((c) => c.abort()));
  const myColumns = columns;

  // Start the columns and wait for all of them (each handles its own errors).
  // Cloud models answer together; local models take turns to save memory.
  const note = runNote(slots);
  if (note) myIntro()?.append(h("span", { class: "faint" }, ` · ${note}`));
  const runOne = (i) => runInColumn(myColumns[i], requestFor(i, controllers[i].signal)).then((run) => (runs[i] = run));
  await runColumns(slots, runOne, (i) => (myColumns[i].foot.textContent = "Waiting its turn (saving memory)..."));

  setStreaming(false);
  announce("Answers finished. You can pick the best answer in each category.");
  emit("costs");
  await saveComparison();
  renderCompare();
  focusComposer();
}

/** The question line at the top of Compare (notes are added to it). */
function myIntro() {
  return viewEl.querySelector(".compare-intro");
}

/** Ask one column (again): after an error, for an added model, or after a model change. */
async function runOneColumn(i) {
  if (state.streaming || prompt === null) return;
  forgetPicksOf(runs[i]);
  runs[i] = { modelId: slots[i], status: "waiting" };
  const controller = new AbortController();
  setStreaming(true, () => controller.abort());
  renderCompare();
  const col = columns[i];
  col.body.replaceChildren();
  col.el.scrollIntoView({ block: "nearest", inline: "nearest" }); // a new column may be off to the right
  runs[i] = await runInColumn(col, requestFor(i, controller.signal));
  setStreaming(false);
  announce(runs[i].status === "done" ? `${modelLabel(slots[i])} finished` : `${modelLabel(slots[i])} didn't finish`);
  emit("costs");
  await saveComparison();
  renderCompare();
}

/** "Compare this" from a chat answer: same question (and pictures and files), first column = that model. */
export function compareFromChat(text, modelId, pictures = [], textFiles = []) {
  fillSlots();
  if (modelId) slots[0] = modelId;
  runCompare(text, pictures, textFiles);
}

// ---------- Pick the best ----------

/** The model that really wrote a run's answer (a backup model may have stepped in). */
function answeredBy(run) {
  return run.servedBy ?? run.modelId;
}

/** Give a category to column i's answer, or take it back if it already has it. No AI is called. */
function togglePick(i, category) {
  const run = runs[i];
  if (run?.status !== "done") return;
  const undo = run.picks?.includes(category);
  // Only one answer can hold a category, so take it away from every answer first.
  for (const r of runs) if (r?.picks) r.picks = r.picks.filter((c) => c !== category);
  if (!undo) run.picks = [...(run.picks ?? []), category];
  // Update the buttons in place (a full redraw would lose keyboard focus).
  columns.forEach((col, n) => syncPickRow(col.extra, runs[n]?.picks));

  const candidates = runs.filter((r) => r?.status === "done").map(answeredBy);
  savePick({ qid, category, modelId: undo ? null : answeredBy(run), candidates, questionType: categorize(prompt) }).then(() => emit("votes"));
  saveComparison(); // the picks are saved with the comparison too
  const label = categoryLabel(category);
  announce(undo ? `${label} cleared` : `${label}: ${modelLabel(answeredBy(run))}. Saved to your scoreboard.`);
}

/** A run is going away (removed, re-asked, model changed): its saved picks go too. */
function forgetPicksOf(run) {
  for (const category of run?.picks ?? []) savePick({ qid, category, modelId: null });
  if (run?.picks?.length) emit("votes");
}

// ---------- Combine answers ----------

/** The finished answers with their column letters (A, B, C...), for the judge and the combiner. */
function finishedAnswers() {
  return runs
    .map((r, i) => ({ text: r?.text, status: r?.status, modelId: r ? answeredBy(r) : null, picks: r?.picks ?? [], bodyEl: columns[i]?.body, letter: letterFor(i) }))
    .filter((r) => r.status === "done");
}

/** The question plus "[file: name]" notes, not whole files (keeps helper requests quick and cheap). */
function questionWithFileNotes() {
  return [prompt, fileNote(files)].filter((s) => s?.trim()).join("\n\n");
}

/** Open the "Combine answers" card. This only shows the model and the cost; nothing is sent yet. */
function openCombine() {
  const answers = finishedAnswers();
  if (state.streaming || answers.length < 2 || combine) return;
  combine = createCombineCard({
    question: questionWithFileNotes(),
    answers: answers.map(({ letter, text, modelId }) => ({ letter, text, modelId })),
    // Read the picks at the moment of asking, so later clicks still count.
    getHints: () => finishedAnswers().flatMap((a) => a.picks.map((category) => ({ letter: a.letter, label: categoryLabel(category) }))),
    onClose: () => {
      closeCombine();
      renderCompare();
      viewEl.querySelector("#combine-open")?.focus();
    },
  });
  renderCompare();
  combine.el.scrollIntoView({ block: "nearest" });
  combine.focus();
}

/** Remove the card (stopping its request if one is running). */
function closeCombine() {
  combine?.cancel();
  combine = null;
}

// ---------- Export, disagree, hand-off ----------

function exportMarkdown() {
  let markdown = compareToMarkdown(prompt ?? "", runs, modelLabel, images, files);
  const combined = combine?.result();
  if (combined) markdown += `\n## Combined answer (by ${modelLabel(combined.modelId)})\n\n${combined.text.trim()}\n`;
  saveTextFile(fileNameFor(`comparison ${prompt || files[0]?.name || ""}`), markdown);
}

/** Open the "Where do they disagree?" panel (also Ctrl+D). */
export function openDisagree(anchor) {
  if (state.mode !== "compare" || state.streaming) return;
  // Keep each answer's column letter (A, B, C) so the judge's "A says..." matches the screen.
  const finished = finishedAnswers();
  if (finished.length < 2) return;
  openDisagreePanel({ anchor: anchor ?? document.activeElement, question: questionWithFileNotes(), answers: finished });
}

/**
 * For "Discuss these answers" (hand off to the Roundtable discussion in a new chat):
 * the current question and its finished answers, or null if there's nothing to discuss yet.
 * @returns {{question: string, images: object[], files: object[], answers: {modelId: string, text: string}[]}|null}
 */
export function compareSnapshot() {
  const answers = finishedAnswers().map(({ modelId, text }) => ({ modelId, text }));
  return prompt === null || answers.length < 2 ? null : { question: prompt, images, files, answers };
}

// ---------- Saved comparisons ----------

/**
 * Save the comparison on screen so it shows in the sidebar and survives a
 * restart. The first save creates it; later saves (an added model, picks) update it.
 * Nothing is saved until at least one AI has answered.
 */
async function saveComparison() {
  if (prompt === null || !hasAnswer(runs)) return;
  try {
    if (!picturesSaved) {
      images = await keepPictures(images);
      picturesSaved = true;
    }
    let entry = compareId ? state.compares.find((c) => c.id === compareId) : null;
    if (entry) {
      entry.updatedAt = new Date().toISOString();
      entry.modelIds = [...slots];
      entry.snippet = compareSnippet({ prompt, images, files });
    } else {
      entry = newCompareEntry({ id: newId(), prompt, images, files, slots });
      compareId = entry.id;
      state.activeCompareId = compareId; // highlight it in the sidebar
    }
    await saveCompare(entry, compareData({ prompt, images, files, slots, runs, qid }));
  } catch (err) {
    showMessage(`This comparison couldn't be saved (${err?.message ?? err}). You can still export it as Markdown.`);
  }
}

/**
 * Save the question's pictures as files, the same way chats do (pictureStore.js).
 * Pictures from "Compare this" may already be a chat's files; they're copied, so
 * deleting this comparison later can never delete the chat's pictures.
 */
async function keepPictures(pictures) {
  if (!pictures.length) return pictures;
  const [withData] = await withPictureData([{ content: "", images: pictures }]);
  const copies = (withData.images ?? []).map(({ name, mediaType, data }) => ({ name, mediaType, data }));
  const stored = await storePictures(copies);
  if (stored.error) showMessage(stored.error);
  return stored.images;
}

/** Show a saved comparison again (clicked in the sidebar). */
export async function openComparison(id) {
  if (state.streaming) return; // finish (or Stop) the current answers first
  const entry = state.compares.find((c) => c.id === id);
  const data = entry ? await loadCompareData(id) : null;
  if (!data) {
    showMessage("This comparison couldn't be found on this PC. It may have been deleted.");
    return;
  }
  if (id !== compareId) clearComposerAttachments(); // pictures and files meant for something else
  closeCombine();
  prompt = data.prompt ?? "";
  images = data.images ?? [];
  files = data.files ?? [];
  // A saved error keeps only its message; give it the shape the error box expects.
  runs = (data.runs ?? []).map((run) => (run.status === "error" ? { ...run, error: { message: run.errorMessage ?? "This AI didn't answer." } } : { ...run }));
  // One column per saved answer, so the A/B/C letters match the export.
  slots = data.slots?.length ? [...data.slots] : runs.map((run) => run.modelId);
  qid = data.qid ?? null;
  compareId = id;
  picturesSaved = true; // they were saved with the comparison
  state.activeCompareId = id;
  setMode("compare"); // draws it
  emit("chats"); // highlight it in the sidebar
}
