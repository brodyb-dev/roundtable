// composer.js – the message box at the bottom (styled like AI Hub v0.2's:
// a "Sending to" line, a rounded box with paperclip and bookmark, a round Send).
// Enter sends, Shift+Enter adds a new line, Ctrl+Enter also sends.
// Typing @ opens a menu of AIs and agents. While an answer is written, Send turns into Stop.
// Pictures (paperclip, drag-and-drop, or Ctrl+V) wait as thumbnails above the box until sent.
// Text files (.txt, .md, .csv, and code or data files like .json or .py) wait there as file cards.
// Picking an agent that has its own model (Settings > Agents) also switches the chat to that model.
// The Solo | Team switch (Chat only) turns the chat into a Team chat (the board) and back, keeping what you typed.
// In the board in Chat every message is a Team task: the Manager plans first.

import { h, icon, render, announce } from "./dom.js";
import { state, on, emit, activeChat, currentChatModelId, saveChats, usableModels, saveSettings, setMode } from "../state.js";
import { mentionTargets, mentionAtCursor, mentionMenu, parseMentions } from "../lib/mentions.js";
import { sortFiles, pictureSrc, filesBlock, looksBinary, fileKind, documentTextCheck, MAX_IMAGES, ACCEPT_ATTRIBUTE } from "../lib/files.js";
import { extractDocumentText } from "../lib/documents.js";
import { agentModelId } from "../lib/personas.js";
import { TEAM_ID } from "../lib/orchestrator.js";
import { managerModelFor } from "./orchestrationView.js";
import { showMessage, showBanner } from "./banner.js";
import { prepareImage } from "./pictures.js";
// Snap screen, crop and Make a picture load on first use.
const canSnapScreen = () => Boolean(navigator.mediaDevices?.getDisplayMedia);
const snapScreen = async () => (await import("./screenSnap.js")).snapScreen();
const cropPicture = async (f) => (await import("./screenSnap.js")).cropPicture(f);
const openMakePicture = async (t) => (await import("./makePicture.js")).openMakePicture(t);
import { pendingFileCard } from "./fileCards.js";
import { openModelPicker } from "./modelPicker.js";
import { openPopover, closePopover } from "./focus.js";
import { findModel } from "../lib/providers/index.js";
import { estimateTokens, priceFor } from "../lib/pricing.js";
import { formatCount, formatCost } from "../lib/format.js";
import { set } from "../lib/storage.js";
import { loadSkills, writeNote, notesFor } from "../lib/brain/store.js";
import { projectFolder } from "../lib/brain/projects.js";
import { toApiMessages } from "../lib/chats.js";
import { expandSkill, matchSkills, skillFileText } from "../lib/brain/skills.js";
import { slug } from "../lib/brain/paths.js";
import { measureContext, compactChatMessages } from "../lib/contextBudget.js";

const SYMBOL_HELP = [
  { symbol: "*", text: "Repeat last question" },
  { symbol: "#", text: "Summarize this chat" },
  { symbol: "^", text: "Flag this message" },
  { symbol: "≡", text: "Pin to the Brain" },
];

let hintLine; // the "Press Enter to send" line
let textarea, sendBtn, modelBtn, personaSelect, helpBtn, promptsBtn, attachBtn, fileInput, toRow, toLabel, routeEl, hint, form, wrap;
let snapBtn, picBtn, sendCostEl, brainLine, contextBadge, compactBtn, compareChip;
let brainTimer = null;
let brainTokens = 0; // about how many tokens the previewed Brain notes add (counted in the "about $" estimate)
let brainAsked = ""; // chat id + text the shown notes were picked for (a newer answer for older text is dropped)
let attachRow; // the thumbnails and file cards waiting to be sent
let planCheck, planCheckLabel; // Team mode: "Show the plan first" (the same setting as in Settings > Agents)
let pending = []; // pictures waiting to be sent: [{ name, mediaType, data }]
let pendingFiles = []; // text files waiting to be sent: [{ name, text }]
let adding = 0; // pictures still being shrunk (Send waits for them)
let readingFiles = 0; // text files still being read (Send waits for them too)
let readingBytes = 0; // their total size, for the 500 KB limit
let mention = null; // { items, index, start, list } while the @ menu is open
let sendHandler = () => {};
let sendGuard = () => null; // returns a reason to refuse Send (plain English), or null
let teamCheck = () => false; // is the open chat a Team chat? (set by chatTeam.js)
let teamEnter = () => {}; // turns the open chat into a Team chat (set by chatTeam.js)
let teamLeave = () => {}; // back to a normal chat (set by chatTeam.js)
let teamSendCost = () => null; // what Send costs in an idle Team chat, e.g. "~$0.001" (set by chatTeam.js)
let soloBtn, compareBtn, teamBtn, modeSwitch; // the Solo | Compare | Team switch (Chat & Compare)

/**
 * chatTeam.js tells the message box how to know, start and leave team mode (no import loop),
 * and what Send would cost (the Manager's plan, plus the Reviewer's check when it's on).
 * @param {() => boolean} isTeam
 * @param {() => Promise<void>} [enter]
 * @param {() => Promise<void>} [leave]
 * @param {(text: string) => string|null} [sendCost]  null while a plan waits or a run goes
 */
export function setTeamCheck(isTeam, enter, leave, sendCost) {
  teamCheck = isTeam;
  if (enter) teamEnter = enter;
  if (leave) teamLeave = leave;
  if (sendCost) teamSendCost = sendCost;
}

/** Switch between Solo chat, side-by-side Compare, and Team chat, keeping any draft text and attachments. */
async function pickAnswerMode(mode) {
  if (state.streaming) return tell("Wait for the answer to finish, or press Stop, before switching modes.");
  if (mode === "compare") {
    if (state.mode === "compare") return;
    setMode("compare");
    tell("Compare mode: ask 2 or more AIs side by side. Your text is still in the message box.", false);
    refresh();
    textarea.focus();
    return;
  }
  if (state.mode !== "chat") setMode("chat");
  await pickTeamMode(mode === "team");
  textarea.focus();
}

/** The Solo | Team switch: Solo = one AI answers; Team = the Manager plans and hands work to agents. */
export async function pickTeamMode(team) {
  if (team === teamCheck()) return;
  // Switching chats while an answer is written would unload that chat's messages (see sidebar.js).
  if (team && state.streaming) return tell("Wait for the answer to finish, or press Stop, then switch to Team.");
  try {
    if (team) {
      await teamEnter();
      tell("Team mode: the Manager plans your task. Your text is still in the message box.", false);
    } else {
      const { ok, message } = await teamLeave();
      if (message) tell(message, !ok); // a refusal shows a message too; a normal switch is only read aloud
    }
  } catch (err) {
    tell(`Couldn't switch modes: ${err?.message ?? err}. Try again, or restart Roundtable.`);
  }
  refresh();
  textarea.focus();
}

/** Read a note aloud for screen readers, and also show it on screen when `show` is true. */
function tell(text, show = true) {
  if (show) showMessage(text);
  announce(text);
}

/**
 * Let a screen refuse Send before anything happens, e.g. the board in Chat while a
 * plan waits for Run or Cancel. The text stays in the box and focus stays there.
 * @param {() => string|null} fn
 */
export function setSendGuard(fn) {
  sendGuard = fn;
}
let cheat = null; // { close, items, index } while the cheat sheet is open

/** Build the composer inside `container`. `onSend(text, images, files)` is called with the message, its pictures and its text files. */
export function initComposer(container, onSend) {
  sendHandler = onSend;
  wrap = container;
  textarea = h("textarea", {
    id: "composer-input",
    rows: 1,
    placeholder: "Message... (type @ to pick an AI or agent)",
    "aria-label": "Message",
  });
  sendBtn = h("button", { type: "submit", class: "send-btn" });
  modelBtn = h("button", { type: "button", class: "picker-btn", "aria-haspopup": "dialog", onclick: () => openComposerModelPicker() });
  personaSelect = h("select", { class: "persona-select", "aria-label": "Agent" });
  helpBtn = h("button", { type: "button", class: "icon-btn", "aria-label": "Symbol shortcuts", onclick: () => openCheatSheet() }, icon("help"));
  promptsBtn = h("button", { type: "button", class: "icon-btn", "aria-label": "Skills (saved prompts)", title: "Skills (saved prompts)", "aria-haspopup": "dialog", onclick: () => openSavedPrompts() }, icon("bookmark"));
  hint = h("p", { class: "composer-hint", hidden: true });

  // Paperclip: add text files or pictures (same rules as drag-and-drop). `multiple` allows picking several.
  // `accept` is built from the lists in lib/files.js, so the file window and the rules can't drift apart.
  fileInput = h("input", { type: "file", accept: ACCEPT_ATTRIBUTE, multiple: true, hidden: true, tabindex: "-1" });
  fileInput.addEventListener("change", async () => {
    const files = [...fileInput.files]; // copy the list before clearing the input
    fileInput.value = "";
    await addComposerFiles(files);
  });
  attachBtn = h(
    "button",
    {
      type: "button",
      class: "icon-btn box-btn",
      "aria-label": "Attach text, PDF, Word, code or data files, or pictures",
      title: "Attach text files (.txt, .md, .csv), PDF or Word (.docx) files, code or data files (.json, .py, .html and more) or pictures (.png, .jpg, .gif, .webp)",
      onclick: () => fileInput.click(),
    },
    icon("clip"),
  );
  // Snap screen: one picture of a screen or window, attached like a pasted screenshot.
  snapBtn = h(
    "button",
    {
      type: "button",
      class: "icon-btn box-btn",
      "aria-label": "Snap screen: attach a picture of your screen",
      "aria-keyshortcuts": "Control+Shift+S",
      title: "Snap screen (Ctrl+Shift+S): pick a screen or window, crop it, and it's attached. Nothing is sent until you press Send.",
      hidden: !canSnapScreen(),
      onclick: () => snapIntoComposer(),
    },
    icon("pc"),
  );
  // Make a picture: OpenAI or Gemini picture models, price shown first.
  picBtn = h(
    "button",
    { type: "button", class: "icon-btn box-btn", "aria-label": "Make a picture", title: "Make a picture (OpenAI or Gemini, price shown first)", "aria-haspopup": "dialog", onclick: () => openMakePicture(textarea.value.trim()) },
    icon("image"),
  );
  // What this message will cost, next to Send ("about 0.5¢", "Free").
  sendCostEl = h("span", { class: "send-cost faint", "aria-live": "off" });
  promptsBtn.classList.add("box-btn");
  helpBtn.classList.add("box-btn");

  toLabel = h("span", { class: "to-label" }, "Sending to");
  routeEl = h("span", { class: "route-note", hidden: true });
  contextBadge = h("span", { class: "ctx-gauge", hidden: true });
  compactBtn = h("button", { type: "button", class: "btn-text ctx-compact-btn", hidden: true, title: "Condense older turns into a short pinned summary ($0, keeps your last 4 messages and file paths)", onclick: () => shrinkChatContext() }, "Summarize & shrink context");
  compareChip = h("button", { type: "button", class: "btn-text ctx-compare-chip", hidden: true, title: "Ask for a short trade-off table of 2 approaches before changing anything", onclick: () => insertCompareStarter() }, "Weigh 2 approaches");
  // Made once (not on every redraw), so keyboard focus stays on it after a click.
  planCheck = h("input", { type: "checkbox" });
  planCheck.addEventListener("change", () => saveSettings({ showTeamPlan: planCheck.checked }));
  planCheckLabel = h("label", { class: "model-check plan-check", hidden: true, title: "Same as Settings > Agents > Show the Manager's plan before running" }, planCheck, h("span", {}, "Show the plan first"));
  // Solo | Compare | Team: made once too, for the same reason. aria-pressed tells screen readers which is on.
  soloBtn = h("button", { type: "button", title: "One AI answers", onclick: () => pickAnswerMode("solo") }, "Solo");
  compareBtn = h("button", { type: "button", title: "Ask 2 or more AIs side by side", onclick: () => pickAnswerMode("compare") }, "Compare");
  teamBtn = h("button", { type: "button", title: "The Manager plans the task and hands it to agents", onclick: () => pickAnswerMode("team") }, "Team");
  modeSwitch = h("div", { class: "segmented team-switch", role: "group", "aria-label": "Answer mode" }, soloBtn, compareBtn, teamBtn);
  toRow = h("div", { class: "composer-to" }, modeSwitch, toLabel, modelBtn, personaSelect, routeEl, planCheckLabel, h("span", { class: "ctx-tools" }, contextBadge, compactBtn, compareChip));
  attachRow = h("ul", { class: "attach-row", "aria-label": "Files and pictures to send", hidden: true });
  // The text box first, so Tab reaches it before the tools (CSS puts the tools on its left).
  form = h("form", { class: "composer", "aria-label": "Message box" }, textarea, attachBtn, snapBtn, picBtn, promptsBtn, helpBtn, sendCostEl, sendBtn, fileInput);
  hintLine = h(
    "p",
    { class: "composer-hint-line" },
    "Press ", h("b", {}, "Enter"), " to send · ", h("b", {}, "Shift+Enter"), " for a new line · Type ", h("b", {}, "@"), " to ask a specific AI or agent",
  );
  skillRow = h("div", { class: "skill-row", role: "group", "aria-label": "Skills", hidden: true });
  // Before sending: which Brain notes will go with this message (quiet; opens a list).
  brainLine = h("div", { class: "composer-brain", hidden: true });
  render(container, hint, toRow, attachRow, skillRow, brainLine, form, hintLine);
  on("brain", () => (skillsLoaded = false)); // a skill may have been added or changed

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.streaming) state.stopAll?.();
    else submit();
  });
  textarea.addEventListener("keydown", onKeyDown);
  textarea.addEventListener("input", onInput);
  textarea.addEventListener("paste", onPaste);
  personaSelect.addEventListener("change", onPersonaChange);

  for (const event of ["mode", "activeChat", "models", "settings", "personas", "streaming"]) on(event, refresh);
  refresh();
}

let sending = false; // a /skill is being looked up; a second Enter waits for it

function submit() {
  if (sending) return;
  const text = textarea.value.trim();
  if (adding || readingFiles) {
    // A picture is still being prepared: say so instead of silently doing nothing.
    announce("Still adding the picture…");
    return;
  }
  if (!text && !pending.length && !pendingFiles.length) return;
  const refusal = sendGuard();
  if (refusal) {
    showMessage(refusal);
    announce(refusal);
    textarea.focus();
    return;
  }
  const images = pending;
  const files = pendingFiles;
  if (skillRow) skillRow.hidden = true;
  closeCheatSheet();
  closeMention();
  textarea.value = "";
  pending = [];
  pendingFiles = [];
  drawAttachments();
  autoGrow();
  refresh();
  if (text.startsWith("/")) {
    sending = true;
    withSkill(text)
      .then((full) => sendHandler(full, images, files, { fromSkill: full !== text }))
      .catch((err) => console.error("Roundtable: couldn't send.", err))
      .finally(() => (sending = false));
  } else sendHandler(text, images, files);
  textarea.focus(); // focus stays in the composer after sending
}

// ----- Attached files and pictures -----

/**
 * Add files from the paperclip, a drop or a paste. Text files become file
 * cards; pictures are shrunk and shown as thumbnails until sent.
 * Problems (wrong type, too big, too many) are collected into one message.
 * @param {File[]} files
 */
/**
 * A PDF or Word file: pull its text out on this PC, then add it as a file card.
 * Problems (a scanned PDF, too much text, a damaged file) go into `messages`.
 */
async function addDocument(file, messages) {
  let doc;
  try {
    doc = await extractDocumentText(file);
  } catch {
    messages.push(`Couldn't read ${file.name}. It may be damaged or password-protected. Try opening it and saving a fresh copy.`);
    return;
  }
  const waitingBytes = pendingFiles.reduce((sum, f) => sum + new TextEncoder().encode(f.text).length, 0);
  const check = documentTextCheck({ name: file.name, ...doc }, waitingBytes);
  if (!check.ok) return messages.push(check.message);
  pendingFiles.push({ name: file.name, text: doc.text.trim() });
  announce(`File added: ${file.name} (${check.summary})`);
  showBanner({ message: `${file.name}: ${check.summary}. Its text is sent to the AI with your message.`, ok: true });
}

export async function addComposerFiles(files) {
  // Text files already waiting count toward the 4-file / 500 KB limit (sizes in bytes, as on disk).
  const waitingBytes = pendingFiles.reduce((sum, f) => sum + new TextEncoder().encode(f.text).length, 0);
  const textAlready = { count: pendingFiles.length + readingFiles, bytes: waitingBytes + readingBytes };
  const { texts, images, messages } = sortFiles(files, pending.length + adding, textAlready);
  // Count everything as "being added" BEFORE any waiting (await), so a second
  // quick drop can't slip past the picture or text-file limits in the meantime.
  adding += images.length;
  readingFiles += texts.length;
  // A PDF or Word file's size on disk isn't its text size, so it isn't counted here (its text is checked after reading).
  const sizeOf = (f) => (fileKind(f) === "document" ? 0 : f.size);
  readingBytes += texts.reduce((sum, f) => sum + sizeOf(f), 0);
  drawAttachments(); // shows "Adding..." while they're prepared
  refresh();
  for (const file of texts) {
    try {
      if (fileKind(file) === "document") {
        await addDocument(file, messages);
        continue; // the "finally" part below still runs
      }
      const text = await file.text();
      if (looksBinary(text)) {
        // The name says "text" but the inside doesn't (e.g. a video named .ts): don't send gibberish to the AI.
        messages.push(`${file.name} doesn't look like a plain-text file, so it wasn't added.`);
        continue; // skip to the next file (the "finally" part below still runs)
      }
      pendingFiles.push({ name: file.name, text });
      announce(`File added: ${file.name}`);
    } catch {
      messages.push(`Couldn't read ${file.name}. Try saving it again as plain text.`);
    } finally {
      readingFiles--;
      readingBytes -= sizeOf(file);
      drawAttachments();
      refresh();
    }
  }
  for (const file of images) {
    try {
      pending.push(await prepareImage(file));
      announce(`Picture added: ${pending.at(-1).name}`);
    } catch (err) {
      messages.push(err.message);
    } finally {
      adding--;
      drawAttachments();
      refresh();
    }
  }
  if (messages.length) showMessage(messages.join(" "));
}

/** Snap screen (button or Ctrl+Shift+S): take a picture of a screen and attach it. */
export async function snapIntoComposer() {
  if (!snapBtn || snapBtn.hidden || snapBtn.disabled) return;
  snapBtn.disabled = true;
  try {
    const file = await snapScreen();
    if (file) {
      await addComposerFiles([file]);
      announce("Screen snap attached");
    }
  } catch (err) {
    showMessage(err.message);
  } finally {
    snapBtn.disabled = false;
    textarea?.focus();
  }
}

/** Ctrl+V with a picture on the clipboard (e.g. a screenshot) attaches it. */
function onPaste(e) {
  const data = e.clipboardData;
  const files = [...(data?.files ?? [])];
  // Copying from Word or a web page puts both text and a picture of it on the
  // clipboard; then the text is what people mean, so let the normal paste happen.
  if (!files.length || data.types.includes("text/plain")) return;
  e.preventDefault(); // stop the browser from pasting it some other way
  // One pasted picture gets the same quick crop step as Snap screen (Attach whole picture is one click).
  if (files.length === 1 && files[0].type.startsWith("image/")) {
    cropPicture(files[0]).then((f) => f && addComposerFiles([f])).catch(() => addComposerFiles(files));
    return;
  }
  addComposerFiles(files);
}

/** Remove everything waiting to be sent (when switching chats or starting a new one). */
export function clearComposerAttachments() {
  if (!pending.length && !pendingFiles.length) return;
  pending = [];
  pendingFiles = [];
  drawAttachments();
  refresh();
}

/** Draw the waiting row: file cards, then pictures, each with a remove (×) button. */
function drawAttachments() {
  attachRow.hidden = !pending.length && !pendingFiles.length && !adding && !readingFiles;
  render(
    attachRow,
    pendingFiles.map((file, i) =>
      pendingFileCard(file, () => {
        pendingFiles.splice(i, 1);
        drawAttachments();
        refresh();
        announce(`Removed ${file.name}`);
        textarea.focus();
      }),
    ),
    pending.map((img, i) =>
      h(
        "li",
        { class: "attach-thumb" },
        h("img", { src: pictureSrc(img), alt: img.name, title: img.name }),
        h(
          "button",
          {
            type: "button",
            class: "attach-remove",
            "aria-label": `Remove picture ${img.name}`,
            title: "Remove",
            onclick: () => {
              pending.splice(i, 1); // splice(i, 1) removes 1 item at position i
              drawAttachments();
              refresh();
              announce(`Removed ${img.name}`);
              textarea.focus();
            },
          },
          icon("close"),
        ),
      ),
    ),
    adding || readingFiles ? h("li", { class: "attach-busy faint" }, adding ? "Adding picture..." : "Reading file...") : null,
    pending.length >= MAX_IMAGES ? h("li", { class: "attach-busy faint" }, `${MAX_IMAGES} pictures is the most per message`) : null,
  );
}

function onKeyDown(e) {
  if (mention) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveMention(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
      e.preventDefault();
      pickMention(mention.index);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeMention();
      return;
    }
  }
  if (cheat) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveCheat(e.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      pickCheat(cheat.index);
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeCheatSheet();
      return;
    }
  }
  if (e.key === "Enter" && (!e.shiftKey || e.ctrlKey)) {
    e.preventDefault();
    if (!state.streaming) submit();
  }
}

function onInput() {
  autoGrow();
  refresh();
  checkMention();
  checkSkills();
  // Typing a lone symbol opens the cheat sheet (only when the experiment is on).
  const symbolsOn = state.settings.experiments.symbols && state.mode === "chat";
  if (symbolsOn && SYMBOL_HELP.some((s) => s.symbol === textarea.value)) openCheatSheet();
  else if (cheat && !SYMBOL_HELP.some((s) => textarea.value.startsWith(s.symbol))) closeCheatSheet();
}

/** Grow from 1 to 8 lines, then scroll. */
function autoGrow() {
  textarea.style.height = "auto";
  textarea.style.height = `${textarea.scrollHeight}px`;
}

async function onPersonaChange() {
  // (Team mode is no longer in this list: it has its own Solo | Team switch.)
  const id = personaSelect.value || null;
  state.draftPersonaId = id;
  const chat = state.mode === "chat" ? activeChat() : null;
  if (chat) chat.personaId = id;

  // An agent can have its own model (Settings > Agents). In Chat, picking the
  // agent switches to it. If that model isn't available right now (not
  // installed, key removed, private mode), agentModelId gives null and the
  // current model simply stays. Compare and Blind test choose models per column.
  const agent = state.personas.find((p) => p.id === id);
  const modelId = state.mode === "chat" ? agentModelId(agent, usableModels()) : null;
  if (modelId && modelId !== currentChatModelId()) {
    state.draftModelId = modelId;
    if (chat) chat.modelId = modelId;
    announce(`Switched to ${findModel(modelId)?.label ?? modelId}, the model set for ${agent.name}`);
  }
  if (chat) await saveChats();
  refresh();
}

/** The persona chosen in the composer. */
export function currentPersonaId() {
  const chat = state.mode === "chat" ? activeChat() : null;
  const id = chat ? chat.personaId : state.draftPersonaId;
  return id === TEAM_ID ? null : id; // v0.99 saved "team" here; team mode is now `chat.team` (the board in Chat)
}

/** Redraw the parts that depend on state. */
function refresh() {
  const isChat = state.mode === "chat";
  const team = isChat && teamCheck(); // a Team chat: every message is a Team task
  form.classList.toggle("wide", state.mode !== "chat");
  wrap.hidden = !["chat", "compare"].includes(state.mode);

  // Model button: chat only (Compare/Blind choose models per column; Team shows the Manager's model in its card).
  modelBtn.hidden = !isChat || team;
  personaSelect.hidden = team;
  // Solo | Compare | Team: shown in both Chat and Compare so you can switch freely and keep your draft.
  modeSwitch.hidden = !["chat", "compare"].includes(state.mode);
  soloBtn.setAttribute("aria-pressed", String(isChat && !team));
  compareBtn.setAttribute("aria-pressed", String(state.mode === "compare"));
  teamBtn.setAttribute("aria-pressed", String(isChat && team));
  toLabel.hidden = team; // in Team mode the switch already says where the message goes
  // The keyboard hint is only needed before the first message.
  hintLine.hidden = Boolean((isChat && activeChat()?.messages?.length) || team);
  toLabel.textContent = isChat ? "Sending to" : "Agent";
  form.classList.toggle("wide-box", !isChat);
  textarea.placeholder = team ? "Describe the task for the team..." : "Message... (type @ to pick an AI or agent)";

  // "@claude ... @deepseek ...": say where each part will go before sending.
  const routed = isChat ? parseMentions(textarea.value, targets()) : null;
  routeEl.hidden = !routed && !team;
  planCheckLabel.hidden = !team;
  if (team) {
    // Say which model plans before anything is sent (the planning call is one normal question),
    // and what happens after it, which depends on "Show the plan first".
    const showPlan = state.settings.showTeamPlan !== false;
    planCheck.checked = showPlan;
    const check = state.settings.teamReviewCheck ? "the Reviewer checks it, then " : "";
    const next = showPlan ? `${check}you check the plan before it runs` : `${check}plans that use only AIs on this PC run right away; others ask first`;
    const planner = managerModelFor();
    // The cost of Send, shown first (owner rule), whenever the Team chat is idle.
    const cost = planner ? teamSendCost(textarea.value) : null;
    const pm = planner ? findModel(planner) : null;
    const unknown = pm && pm.kind === "cloud" && !pm.subscription && !priceFor(pm.id, state.settings.priceOverrides);
    const sendNote = cost ? ` (Send: ${cost})` : unknown ? " (paid, price unknown: Send asks first)" : "";
    routeEl.textContent = planner ? `→ The Manager plans on ${pm?.label ?? planner}${sendNote}; ${next}` : "→ No AI model is ready for the Manager yet";
  } else if (routed) {
    const name = (id) => findModel(id ?? currentChatModelId())?.label ?? "this chat's AI";
    const agent = (id) => (id ? ` as ${state.personas.find((p) => p.id === id)?.name}` : "");
    routeEl.textContent = `→ ${routed.jobs.map((j) => name(j.modelId) + agent(j.agentId)).join(", then ")}`;
  }
  routeEl.title = routeEl.textContent; // the line trims with "...": the full sentence on hover
  const modelId = currentChatModelId();
  const model = findModel(modelId);
  render(modelBtn, h("span", {}, model ? model.label : "Choose a model"), icon("chevron"));
  modelBtn.setAttribute("aria-label", `Model: ${model ? model.label : "none chosen"}. Change model`);

  // Persona dropdown (Team mode has its own switch, so it isn't listed here).
  const personaId = currentPersonaId();
  const known = state.personas.some((p) => p.id === personaId);
  render(
    personaSelect,
    h("option", { value: "", selected: !known }, "No agent"),
    state.personas.map((p) => h("option", { value: p.id, selected: p.id === personaId }, p.name)),
  );

  helpBtn.hidden = !(state.settings.experiments.symbols && isChat);

  // Send / Stop
  const empty = (!textarea.value.trim() && !pending.length && !pendingFiles.length) || adding > 0 || readingFiles > 0;
  sendBtn.classList.toggle("stopping", state.streaming);
  if (state.streaming) {
    render(sendBtn, icon("stop"), "Stop");
    sendBtn.setAttribute("aria-label", "Stop the answer");
    sendBtn.removeAttribute("aria-disabled");
  } else {
    render(sendBtn, icon("arrowUp"));
    sendBtn.setAttribute("aria-label", "Send");
    sendBtn.setAttribute("aria-disabled", String(empty));
  }

  // Estimated cost of this message (your text + a typical 500-token answer; earlier messages add a little).
  if (sendCostEl) {
    const price = model && !empty ? priceFor(model.id, state.settings.priceOverrides) : null;
    const inTok = estimateTokens([textarea.value, filesBlock(pendingFiles)].join("\n\n")) + (brainLine && !brainLine.hidden ? brainTokens : 0); // + the Brain notes going with it
    const usd = price ? (inTok * price.input + 500 * price.output) / 1_000_000 : null;
    const mentions = /(^|\s)@\w/.test(textarea.value); // @name sends to other AIs too: one price would mislead
    sendCostEl.textContent = !model || empty || mentions ? "" : model.kind === "local" ? "Free" : model.subscription ? "Your plan" : usd == null ? "Price unknown" : `about ${formatCost(usd)}`;
    sendCostEl.title = sendCostEl.textContent ? "Estimate for this message: your text plus a typical answer" : "";
  }

  // F2 + U1 + U3: live context budget gauge, "Summarize & shrink context" chip, and "Compare 2 approaches first" starter.
  const chat = isChat ? activeChat() : null;
  const msgs = chat?.messages ?? [];
  if (contextBadge) {
    const showGauge = isChat && !team && (msgs.length > 0 || pendingFiles.length > 0);
    if (showGauge) {
      const m = measureContext({ messages: msgs, draft: textarea.value, files: pendingFiles, modelId: model?.id, extraTokens: brainTokens });
      contextBadge.hidden = false;
      contextBadge.className = `ctx-gauge is-${m.level}`;
      contextBadge.textContent = `Context ${m.label}`;
      contextBadge.title = `About ${formatCount(m.tokens)} of ${formatCount(m.window)} tokens (${m.pct}%)${m.shouldMask ? ". Older bulky outputs are masked automatically ($0)." : ""}`;
      if (compactBtn) compactBtn.hidden = state.streaming || (msgs.length < 6 && !m.shouldCompact);
    } else {
      contextBadge.hidden = true;
      if (compactBtn) compactBtn.hidden = true;
    }
  }
  if (compareChip) compareChip.hidden = !isChat || team || state.streaming || msgs.length === 0 || msgs.length > 2 || Boolean(textarea.value.trim());

  scheduleBrainPreview(empty);

  // Token meter: warn about long messages (rough estimate: 4 characters per token).
  // Attached text files are sent too, so they count.
  const tokens = estimateTokens([textarea.value, filesBlock(pendingFiles)].join("\n\n"));
  if (state.settings.experiments.tokenMeter && tokens > 2000) {
    const price = model ? priceFor(model.id, state.settings.priceOverrides) : null;
    const cost = price ? formatCost((tokens * price.input) / 1_000_000) : "cost unknown";
    hint.textContent = `Long message: about ${formatCount(tokens)} tokens (~${cost === "Free" ? "free" : cost})`;
    hint.hidden = false;
  } else {
    hint.hidden = true;
  }
}

/** U1: condense older turns in the open chat into a pinned summary card ($0, keeps last 4 turns & file paths). */
async function shrinkChatContext() {
  const chat = activeChat();
  if (!chat || state.streaming) return;
  const res = compactChatMessages(chat.messages, { keepRecent: 4 });
  if (!res) return tell("This chat is short enough already (nothing to compact yet).");
  chat.compactedHistory = [...(chat.compactedHistory ?? []), { at: new Date().toISOString(), count: res.olderCount }];
  chat.messages = res.messages;
  chat.updatedAt = new Date().toISOString();
  await saveChats();
  emit("activeChat");
  tell(`Compacted ${res.olderCount} earlier messages into a pinned summary (saved about ${formatCount(res.savedTokens)} tokens, $0).`);
}

/** U3: insert a crisp two-approach trade-off starter into the message box. */
function insertCompareStarter() {
  textarea.value = "Compare 2 practical approaches for this goal in a short trade-off table (Pros, Cons, Risk, Effort) before making any changes:\n";
  autoGrow();
  refresh();
  textarea.focus();
}

/** Open the model picker from the composer (also Ctrl+M). */
export function openComposerModelPicker({ only = "all" } = {}) {
  if (state.mode !== "chat") return;
  openModelPicker({
    anchor: modelBtn,
    currentId: currentChatModelId(),
    only,
    onPick: async (id) => {
      state.draftModelId = id;
      const chat = activeChat();
      if (chat) {
        chat.modelId = id;
        await saveChats();
      }
      refresh();
      textarea.focus();
    },
  });
}

// ----- Symbol cheat sheet (experiment) -----
// It behaves like an autocomplete list: focus stays in the message box and
// Up/Down/Enter choose an item, so typing is never interrupted.

function openCheatSheet() {
  if (cheat) return;
  const list = h(
    "ul",
    { class: "mp-list", id: "cheat-list", role: "listbox", "aria-label": "Symbol shortcuts" },
    SYMBOL_HELP.map((s, i) =>
      h(
        "li",
        { id: `cheat-${i}`, class: "mp-row", role: "option", "aria-selected": "false", style: "min-height:40px", onclick: () => pickCheat(i) },
        h("span", { class: "mp-name" }, h("kbd", {}, s.symbol), "  ", s.text),
      ),
    ),
  );
  const close = openPopover({
    anchor: form,
    label: "Symbol shortcuts",
    content: h("div", { style: "width:280px" }, h("h2", {}, "Shortcuts"), list),
    focusFirst: false,
    trap: false,
    onClose: () => {
      cheat = null;
      textarea.removeAttribute("aria-activedescendant");
      textarea.removeAttribute("aria-controls");
    },
  });
  cheat = { close, items: list, index: 0 };
  textarea.setAttribute("aria-controls", "cheat-list");
  moveCheat(0);
  textarea.focus();
}

function moveCheat(step) {
  cheat.index = (cheat.index + step + SYMBOL_HELP.length) % SYMBOL_HELP.length;
  cheat.items.querySelectorAll("li").forEach((li, i) => li.setAttribute("aria-selected", String(i === cheat.index)));
  textarea.setAttribute("aria-activedescendant", `cheat-${cheat.index}`);
}

function pickCheat(i) {
  const { symbol } = SYMBOL_HELP[i];
  const rest = textarea.value.replace(/^\s*[*#^≡]\s*/, "");
  textarea.value = `${symbol} ${rest}`;
  closeCheatSheet();
  textarea.focus();
  refresh();
}

function closeCheatSheet() {
  if (cheat) closePopover();
  cheat = null;
}

// ----- @ menu: pick an AI or an agent -----
// Like the symbol cheat sheet, focus stays in the message box and
// Up/Down/Enter (or Tab) choose, so typing is never interrupted.

function targets() {
  return mentionTargets(usableModels(), state.personas);
}

function checkMention() {
  if (state.mode !== "chat") return closeMention();
  const at = mentionAtCursor(textarea.value.slice(0, textarea.selectionStart));
  const items = at ? mentionMenu(at.query, targets()) : [];
  if (!items.length) return closeMention();
  const list = mention?.list ?? h("ul", { class: "mp-list", id: "mention-list", role: "listbox", "aria-label": "AIs and agents" });
  render(
    list,
    items.map((item, i) =>
      h(
        "li",
        { id: `mention-${i}`, class: "mp-row", role: "option", "aria-selected": "false", onmousedown: (e) => (e.preventDefault(), pickMention(i)) },
        h("span", { class: "mp-name" }, item.label),
        h("span", { class: "chip" }, item.kind === "bot" ? "AI" : "Agent"),
        h("span", { class: "faint" }, `@${item.handle}`),
      ),
    ),
  );
  // Fill the list before opening, so the popover measures its real height and opens above the box.
  if (!mention) {
    openPopover({
      anchor: form,
      label: "AIs and agents",
      content: h("div", { class: "mention-pop" }, list),
      focusFirst: false,
      trap: false,
      onClose: () => {
        mention = null;
        textarea.removeAttribute("aria-activedescendant");
        textarea.removeAttribute("aria-controls");
      },
    });
    mention = { list, index: 0 };
    textarea.setAttribute("aria-controls", "mention-list");
  }
  mention.items = items;
  mention.start = at.start;
  mention.index = Math.min(mention.index, items.length - 1);
  moveMention(0);
}

function moveMention(step) {
  const n = mention.items.length;
  mention.index = (mention.index + step + n) % n;
  mention.list.querySelectorAll("li").forEach((li, i) => li.setAttribute("aria-selected", String(i === mention.index)));
  textarea.setAttribute("aria-activedescendant", `mention-${mention.index}`);
}

function pickMention(i) {
  const item = mention.items[i];
  const cursor = textarea.selectionStart;
  const before = textarea.value.slice(0, mention.start);
  const after = textarea.value.slice(cursor);
  const insert = `@${item.handle} `;
  textarea.value = before + insert + after;
  const pos = before.length + insert.length;
  textarea.setSelectionRange(pos, pos);
  closeMention();
  textarea.focus();
  autoGrow();
  refresh();
}

function closeMention() {
  if (mention) closePopover();
  mention = null;
}

// ----- Skills: saved prompts that live in the Brain (skills/*.md) -----
// Each one is a /command: type "/" to see them, or pick one from the bookmark button.

let skills = []; // loaded from the Brain when needed
let skillsLoaded = false;
let skillRow; // suggestions under the box while typing "/..."

async function refreshSkills() {
  skills = await loadSkills();
  skillsLoaded = true;
}

/** While the box holds just "/name", list the matching skills. */
async function checkSkills() {
  const text = textarea.value;
  if (!text.startsWith("/") || /\s/.test(text)) {
    if (skillRow && !skillRow.hidden) skillRow.hidden = true;
    return;
  }
  if (!skillsLoaded) await refreshSkills();
  const found = matchSkills(textarea.value, skills);
  skillRow.hidden = !found.length;
  render(
    skillRow,
    found.map((s) =>
      h(
        "button",
        { type: "button", class: "skill-chip", title: s.body.slice(0, 200), onclick: () => (setComposerText(`/${s.name} `), (skillRow.hidden = true)) },
        h("b", {}, `/${s.name}`),
        h("span", { class: "faint" }, ` ${s.title}`),
      ),
    ),
  );
}

/** "/name rest" -> the skill's instructions plus the rest. Unknown /words are sent as typed. */
async function withSkill(text) {
  if (!text.startsWith("/")) return text;
  if (!skillsLoaded) await refreshSkills();
  const expanded = expandSkill(text, skills);
  if (!expanded) return text;
  announce(`Using the skill /${expanded.skill.name}`);
  return expanded.text;
}

async function openSavedPrompts() {
  await refreshSkills();
  const listEl = h("div", { class: "prompt-list" });
  const saveBtn = h("button", { type: "button", class: "btn", disabled: !textarea.value.trim() }, icon("plus"), "Save what's in the message box as a skill");

  const draw = () => {
    if (!skills.length) {
      render(listEl, h("p", { class: "muted", style: "margin:0" }, "No skills yet. Type instructions you use often, then save them here. Each one becomes a /command."));
      return;
    }
    render(
      listEl,
      skills.map((s) =>
        h(
          "div",
          { class: "prompt-row" },
          h(
            "button",
            {
              type: "button",
              class: "menu-item prompt-use",
              title: s.body,
              onclick: () => {
                closePopover();
                setComposerText(`/${s.name} `);
              },
            },
            h("b", {}, `/${s.name}`),
            ` ${s.title}`,
          ),
        ),
      ),
    );
  };
  saveBtn.addEventListener("click", async () => {
    const text = textarea.value.trim();
    const words = text.split(/\s+/).slice(0, 6).join(" ");
    // "create" never replaces a note, so try the next free name if one is taken.
    let path;
    let result;
    for (let n = 1; n <= 20; n++) {
      path = `skills/${slug(words, "skill")}${n > 1 ? `-${n}` : ""}.md`;
      result = await writeNote(path, skillFileText(words, text), { seat: "You", approver: "you", action: "create" });
      if (result.ok || !result.error.includes("already exists")) break;
    }
    if (!result.ok) return showMessage(result.error);
    await refreshSkills();
    draw();
    announce(`Saved as /${path.slice(7, -3)}`);
  });
  draw();
  openPopover({
    anchor: promptsBtn,
    label: "Skills",
    content: h("div", { class: "prompts-pop" }, h("h2", {}, "Skills (/commands)"), listEl, saveBtn, h("p", { class: "faint", style: "margin:0" }, "Kept in the Brain's skills folder. Edit or delete them on the Brain page.")),
  });
}

// ----- Helpers other modules use -----

export function focusComposer() {
  textarea?.focus();
}

/** Put text in the box (prompt starters, "Compare this"). */
export function setComposerText(text) {
  textarea.value = text;
  autoGrow();
  refresh();
  textarea.focus();
  textarea.setSelectionRange(text.length, text.length);
}

export function isComposerFocused() {
  return document.activeElement === textarea;
}

// ---------- "Going with this message": the Brain notes, before you press Send ----------
// The same choice the chat makes when it sends (notesFor with the last messages and this text),
// worked out half a second after typing stops. Free: it only reads the notes on this PC.

/** What the preview is for: the open chat and the text (nothing else changes which notes go). */
const previewKey = () => `${activeChat()?.id ?? ""}\n${textarea.value.trim()}`;

function scheduleBrainPreview(empty) {
  if (!brainLine) return;
  // A Team chat sends notes per step (orchestrationRun.js), not these, so no preview there.
  if (empty || state.mode !== "chat" || teamCheck()) {
    clearTimeout(brainTimer);
    brainAsked = "";
    return void (brainLine.hidden = true);
  }
  // refresh() also runs on other events (settings, models...): only check again when the text or chat changed.
  if (previewKey() === brainAsked) return;
  clearTimeout(brainTimer);
  brainTimer = setTimeout(updateBrainPreview, 600);
}

async function updateBrainPreview() {
  const chat = activeChat();
  const key = previewKey();
  const text = textarea.value.trim();
  // The same recent messages the chat sends with (errors and refusals left out), so the notes match.
  const recent = toApiMessages(chat?.messages ?? []).slice(-2).map((m) => (typeof m.content === "string" ? m.content : "")).join(" ");
  brainAsked = key;
  // meaning: false, so typing never wakes Ollama (Send still adds up to 2 notes by meaning, if that's on).
  const { notes } = await notesFor(`${recent} ${text}`, { project: chat?.projectName ? projectFolder(chat.projectName) : null, meaning: false });
  if (brainAsked !== key || previewKey() !== key) return; // typed more, or another chat: a newer check is coming
  if (!notes.length) return void (brainLine.hidden = true);
  const tokens = Math.round(notes.reduce((n, x) => n + String(x.text ?? "").length, 0) / 4);
  brainTokens = tokens;
  const btn = h("button", { type: "button", class: "composer-brain-btn", "aria-haspopup": "dialog" }, icon("brain"), `Brain: ${notes.length} ${notes.length === 1 ? "note" : "notes"}, about ${formatCount(tokens)} tokens`);
  btn.addEventListener("click", () =>
    openPopover({
      anchor: btn,
      label: "Brain notes going with this message",
      content: h(
        "div",
        { class: "composer-brain-pop" },
        h("p", { class: "faint" }, "These notes go with your message, so the AI knows your context.", state.settings.brainMeaning ? " When you send, up to 2 more may be added by meaning." : "", " Turn the Brain off on the Brain page (Options) if you don't want this."),
        h("ul", {}, notes.map((n) => h("li", {}, h("span", { class: "mono" }, n.path), h("span", { class: "faint" }, ` ${n.why ?? ""}${n.cut ? " (shortened)" : ""}`)))),
      ),
    }),
  );
  render(brainLine, h("span", { class: "faint" }, "Going with this message: "), btn);
  brainLine.hidden = false;
  refresh(); // the "about $" next to Send now includes the notes (refresh won't re-check: same text and chat)
}
