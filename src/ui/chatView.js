// chatView.js – the Chat screen: messages, streaming answers, prompt starters.

import { projectFolder } from "../lib/brain/projects.js";
import { canvasItems } from "../lib/canvasItems.js";
import { IMAGE_MODELS } from "../lib/images.js";
// Loaded the first time they're used, so they cost nothing at startup:
const openCanvas = async (...a) => (await import("./canvas.js")).openCanvas(...a);
const openMakePicture = async (...a) => (await import("./makePicture.js")).openMakePicture(...a);
import { pictureData } from "../lib/pictureStore.js";
import { h, icon, render, kindChip, announce } from "./dom.js";
import {
  state,
  on,
  activeChat,
  currentChatModelId,
  saveChats,
  setStreaming,
  personaInstructions,
  usableModels,
  emit,
  setMode,
} from "../state.js";
import { mentionTargets, findMentions, parseMentions } from "../lib/mentions.js";
import { send, findModel, modelLabel, answerLabel } from "../lib/providers/index.js";
import { createChat, titleFromPrompt, toApiMessages, trimForSending, newId, firstVisibleIndex, splitChatNotes, withQuestionNotes } from "../lib/chats.js";
import { roleOf } from "../lib/personas.js";
import { suggestedPrompt } from "../lib/workspace/failureCoach.js";
import { parseSymbol } from "../lib/symbols.js";
import { formatStats, formatCost } from "../lib/format.js";
import { createStream, createScroller } from "./streamView.js";
import { renderMarkdown } from "./markdown.js";
import { showBanner, showMessage, hideBanner } from "./banner.js";
import { setComposerText, currentPersonaId } from "./composer.js";
import { get, set } from "../lib/storage.js";
import { REVIEWS, setReview } from "../lib/reviews.js";
import {
  currentThread,
  threadText,
  turnPrompt,
  summaryPrompt,
  discussionMarkdown,
  discussionFileName,
  orderForRound,
  moveItem,
  initialSpeakers,
  clampRounds,
  estimateDiscussionCost,
  costLine,
  MAX_ROUNDS,
} from "../lib/discussion.js";
import { estimateTokens, priceFor } from "../lib/pricing.js";
import { infoDialog } from "./focus.js";
import { isTauri } from "../lib/http.js";
import { CATEGORIES, categorize } from "../lib/categories.js";
import { thinkingPanel } from "./thinking.js";
import { brandColor } from "../lib/brand.js";
import { IMAGE_URL } from "./markdown.js";
import { openPopover, closePopover } from "./focus.js";
import { pictureRow, enablePictureViewer, linkedPictureButton } from "./pictures.js";
import { fileCardRow } from "./fileCards.js";
import { notesFor, appendToNote, proposeChange, brainOn, queueSuggestions, openNote, writeNote } from "../lib/brain/store.js";
import { takeSuggestions, withoutSuggestions } from "../lib/brain/suggest.js";
import { systemWithBrain, promptPicture, RULES_NOTE, RULE_WHO, parseRules, rulesNoteFrom } from "../lib/brain/context.js";
import { sawLine, saveToBrainDialog } from "./brainSaw.js";
import { startNewProject } from "./lazyViews.js";
import { hooks } from "../actions.js";
import { storePictures } from "../lib/pictureStore.js";
import { initChatTeam, isTeamChat, renderTeamChat, leaveTeamLayout } from "./chatTeam.js";

import { STARTERS, pickStarters } from "../lib/starters.js";

let viewEl, readingEl, scroller;
let showAllFor = null; // chat id whose earlier messages the user asked to see
let compareThis = () => {}; // set by main.js: (prompt, modelId) => open Compare

export function initChatView(container, pillParent, { onCompareThis }) {
  viewEl = container;
  compareThis = onCompareThis;
  readingEl = h("div", { class: "reading" });
  // The chat scrolls on its own; on the right sits "Models & agents" (a slim handle in normal chats).
  const scrollEl = h("div", { class: "chat-scroll" }, readingEl);
  const dockEl = h("aside", { class: "team-dock", id: "team-dock", "aria-label": "Models and agents" });
  const layoutEl = h("div", { class: "chat-layout" }, scrollEl, dockEl);
  render(viewEl, layoutEl);
  enablePictureViewer(readingEl); // click a picture to see it bigger
  scroller = createScroller(scrollEl, pillParent);
  // Team chats show the board here (chatTeam.js).
  initChatTeam({ readingEl, scrollEl, layoutEl, dockEl, scroller, renderChat });
  on("activeChat", renderChat);
  // Settings changed (e.g. token meter turned on): redraw now if Chat is showing, else once when it opens
  // again, so saving settings on another page doesn't rebuild a hidden chat every time.
  let settingsChanged = false;
  on("settings", () => (state.mode === "chat" ? renderChat() : (settingsChanged = true)));
  on("mode", () => {
    if (state.mode !== "chat" || !settingsChanged) return;
    settingsChanged = false;
    queueMicrotask(renderChat); // after the page switch has shown the chat
  });
  renderChat();
}

/** Draw the whole chat (on chat switch). Streaming answers update themselves. */
export function renderChat() {
  if (state.streaming && state.mode === "chat") return; // don't wipe an answer mid-stream
  const chat = activeChat();
  if (isTeamChat(chat)) {
    // A Team chat: the board, in Chat (v0.99.8).
    renderTeamChat(chat);
    scroller.toBottom();
    return;
  }
  leaveTeamLayout(); // a normal chat looks exactly as before
  if (!chat?.messages?.length) {
    render(readingEl, emptyState());
    return;
  }
  const lastAnswerIndex = chat.messages.findLastIndex((m) => m.role === "assistant");
  // Long chats draw only the newest messages; older ones appear on request.
  // Fewer elements on the page = less memory and faster scrolling.
  const start = firstVisibleIndex(chat.messages.length, showAllFor === chat.id);
  const earlierBtn = start
    ? h(
        "div",
        { class: "page-center", style: "display:grid" },
        h(
          "button",
          {
            type: "button",
            class: "btn",
            onclick: () => {
              showAllFor = chat.id;
              renderChat();
              readingEl.querySelector(".msg-user, .answer")?.scrollIntoView();
            },
          },
          `Show earlier messages (${start})`,
        ),
      )
    : null;
  render(
    readingEl,
    earlierBtn,
    chat.messages.slice(start).map((m, j) => {
      const i = start + j;
      return m.role === "user" ? userBubble(m.content ?? "", chat, m) : answerBlock(chat, m, i === lastAnswerIndex);
    }),
  );
  scroller.toBottom();
}

/** A user message as Chat draws it (for the Team board's chat). */
export function userBubbleFor(chat, msg) {
  return userBubble(msg.content ?? "", chat, msg);
}

/** An answer as Chat draws it (for the Team board's chat). */
export function answerBlockFor(chat, msg, isLast) {
  return answerBlock(chat, msg, isLast);
}

function emptyState() {
  return h(
    "div",
    { class: "empty" },
    icon("chat"),
    h("h2", {}, "What do you want to ask?"),
    h("p", {}, "Pick a starter or type your own question below."),
    h(
      "div",
      { class: "starters" },
      pickStarters(STARTERS, 4).map((s) => h("button", { type: "button", class: "btn", onclick: () => setComposerText(s.text) }, s.label)),
    ),
    h("button", { type: "button", class: "btn-text", onclick: () => render(readingEl, emptyState()) }, "Show other ideas"),
  );
}

function userBubble(text, chat, msg) {
  return h(
    "div",
    { class: "msg-user" },
    // No visible "You" (the right side already says it); screen readers still hear who wrote it.
    h("span", { class: "visually-hidden" }, "You said:"),
    text.trim() ? h("div", { class: "bubble" }, withMentions(text)) : null, // a message can be only pictures or files
    fileCardRow(msg?.files), // text files you attached: click to read
    pictureRow(msg?.images), // pictures you attached (always shown: they're already on this PC)
    userPictures(text),
    msg?.category ? categoryChip(chat, msg) : null,
  );
}

/** Pictures you linked in a message (picture addresses, or ![...](...)), shown under it. */
function userPictures(text) {
  if (!state.settings.showImages && state.settings.showImages !== undefined) return null;
  const urls = [...String(text).matchAll(/https?:\/\/[^\s<>"'()]+/g)].map((m) => m[0].replace(/[.,;:!?]+$/, "")).filter((u) => IMAGE_URL.test(u));
  if (!urls.length) return null;
  return h("div", { class: "user-pics" }, [...new Set(urls)].slice(0, 6).map(linkedPictureButton));
}

/** The footer chip when the AI didn't get your pictures. */
function textOnlyLabel(imagesDropped) {
  return imagesDropped === "too-large" ? "Text only (pictures too large)" : "Text only (can't see pictures)";
}

/** "Coding ▾" under a question. Click to fix a wrong guess. */
function categoryChip(chat, msg) {
  const btn = h("button", { type: "button", class: "cat-chip", "aria-haspopup": "menu", title: "Question type. Click to change." }, msg.category, icon("chevron"));
  btn.setAttribute("aria-label", `Question type: ${msg.category}. Change`);
  btn.addEventListener("click", () =>
    openPopover({
      anchor: btn,
      label: "Question type",
      content: h(
        "div",
        { role: "menu", style: "min-width:180px" },
        CATEGORIES.map((cat) =>
          h(
            "button",
            {
              type: "button",
              class: "menu-item",
              role: "menuitemradio",
              "aria-checked": String(cat === msg.category),
              onclick: async () => {
                closePopover();
                msg.category = cat;
                await saveChats();
                await retagCategory(chat, msg, cat);
                btn.firstChild.textContent = cat;
                btn.setAttribute("aria-label", `Question type: ${cat}. Change`);
                announce(`Question type set to ${cat}`);
              },
            },
            cat,
          ),
        ),
      ),
    }),
  );
  return btn;
}

/** After the type is changed, update it in the usage log and the reviews for this question's answers. */
async function retagCategory(chat, question, cat) {
  const qi = chat.messages.indexOf(question);
  const answerIds = new Set();
  for (let i = qi + 1; i < chat.messages.length; i++) {
    const m = chat.messages[i];
    if (m.role === "user" && !m.reworkOf) break;
    if (m.role === "assistant") answerIds.add(m.id);
  }
  const qids = new Set(chat.messages.filter((m) => answerIds.has(m.id) && m.qid).map((m) => m.qid));
  const usage = await get("costs", null);
  if (usage?.events) {
    for (const e of usage.events) if (qids.has(e.qid)) e.category = cat;
    await set("costs", usage);
  }
  const reviews = await get("reviews", []);
  await set("reviews", reviews.map((r) => (answerIds.has(r.msgId) ? { ...r, category: cat } : r)));
  emit("reviews");
}

/** The question an answer belongs to (skipping rework notes). */
function questionFor(chat, msg) {
  const i = chat.messages.indexOf(msg);
  return chat.messages.slice(0, i).findLast((m) => m.role === "user" && !m.reworkOf) ?? null;
}

/** Who can be @mentioned right now: usable AIs and every agent. */
function currentTargets() {
  return mentionTargets(usableModels(), state.personas);
}

/** Text with each recognized @mention wrapped in a highlighted span. */
function withMentions(text) {
  const parts = [];
  let at = 0;
  for (const m of findMentions(text, currentTargets())) {
    parts.push(text.slice(at, m.start), h("span", { class: "mention" }, text.slice(m.start, m.end)));
    at = m.end;
  }
  parts.push(text.slice(at));
  return parts;
}

/** The name line above an answer: "Llama 3.2 3B [Local]". */
function answerHead(modelId, agentId, msg = {}) {
  const model = findModel(modelId);
  const agent = agentId ? state.personas.find((p) => p.id === agentId) : null;
  return h(
    "div",
    { class: "answer-head" },
    brandColor(modelId) ? h("span", { class: "brand-dot", style: `background:${brandColor(modelId)}`, "aria-hidden": "true" }) : null,
    // The real model name, e.g. "Claude Opus 5.5 (your plan)" when the app reported it.
    h("span", {}, msg.reportedModel ? answerLabel(msg) : (model?.label ?? modelId)),
    agent ? h("span", { class: "chip agent-chip" }, agent.name) : null,
    msg.kind === "orchestration" ? h("span", { class: "chip" }, icon("people"), "Team") : null,
    msg.summary ? h("span", { class: "chip agent-chip" }, "Combined answer") : msg.round ? h("span", { class: "chip" }, `Round ${msg.round}`) : null,
    msg.version > 1 ? h("span", { class: "chip" }, `v${msg.version} (reworked)`) : null,
    model ? kindChip(model.kind) : null,
  );
}

/** A saved answer with its footer and actions. */
function answerBlock(chat, msg, isLast) {
  const body = h("div", { class: "md" });
  if (msg.kind === "compacted") {
    body.innerHTML = renderMarkdown(msg.content ?? "", { images: false });
    return h(
      "article",
      { class: `answer${isLast ? " last" : ""}`, "data-msg-id": msg.id, "aria-label": "Compacted conversation summary" },
      h(
        "div",
        { class: "answer-head" },
        h("span", {}, "Earlier context summary"),
        msg.compactedCount ? h("span", { class: "chip" }, `${msg.compactedCount} ${msg.compactedCount === 1 ? "message" : "messages"}`) : null,
      ),
      body,
    );
  }
  // renderMarkdown escapes the text first, so this is safe.
  // An answer that used tools may contain text a tool returned; its web pictures could
  // send chat text to another site, so they're shown as links instead.
  body.innerHTML = /^> Used tool \*\*/m.test(msg.content ?? "") ? renderMarkdown(msg.content, { images: false }) : renderMarkdown(msg.content);
  const el = h(
    "article",
    { class: `answer${isLast ? " last" : ""}`, "data-msg-id": msg.id, "aria-label": `Answer from ${modelLabel(msg.servedBy ?? msg.modelId)}` },
    answerHead(msg.servedBy ?? msg.modelId, msg.agentId, msg),
    msg.thinking ? thinkingPanel(msg.thinking) : null,
    body,
    pictureRow(msg.madeImages), // pictures made with "Make a picture"
    canvasButtons(msg),
    sawLine(msg.saw, { who: whoAnswered(msg) }),
  );
  el.append(answerFoot(chat, msg));
  return el;
}

/** "Open in canvas" buttons for pages, long code, documents and pictures in an answer. */
function canvasButtons(msg) {
  const toolPics = (msg.toolImages ?? []).map((i) => ({ src: `data:${i.mimeType};base64,${i.data}`, data: i.data }));
  const items = canvasItems(msg.content, toolPics);
  const made = msg.madeImages ?? [];
  if (!items.length && !made.length) return null;
  const open = (item, prompt) => openCanvas(item, prompt ? { prompt, onMore: (p) => openMakePicture(p) } : {});
  return h(
    "div",
    { class: "canvas-btns" },
    items.map((it) => h("button", { type: "button", class: "btn btn-ghost", onclick: () => open(it) }, icon("columns"), `Open ${it.title.toLowerCase()} in canvas`)),
    made.map((img) =>
      h(
        "button",
        {
          type: "button",
          class: "btn btn-ghost",
          onclick: async () => {
            try {
              const data = await pictureData(img);
              open({ kind: "image", title: "Picture", content: { src: `data:${img.mediaType};base64,${data}`, data } }, msg.prompt);
            } catch (err) {
              showMessage(err.message);
            }
          },
        },
        icon("columns"),
        "Open picture in canvas",
      ),
    ),
  );
}

/** "Retry costs about 0.6¢ (a new answer)": shown on the Retry button before it's pressed. */
function retryCostTitle(msg) {
  const id = msg.modelId;
  const model = findModel(id);
  if (!model) return "Ask again for a new answer";
  if (model.kind === "local") return "Ask again for a new answer (free, on this PC)";
  if (model.subscription) return "Ask again for a new answer (uses your plan)";
  const usd = msg.stats?.costUsd;
  return usd ? `Ask again for a new answer: about ${formatCost(usd)}, like this one` : "Ask again for a new answer (paid; price unknown)";
}

/** "Continuing costs about 0.8¢": one more call that re-reads the conversation (shown before a tool runs). */
function continueCost(modelId, system, convo) {
  const model = findModel(modelId);
  if (model?.kind === "local" || model?.subscription) return "Continuing after the tool is free (on this PC or your plan).";
  const price = priceFor(modelId, state.settings.priceOverrides);
  if (!price) return "Continuing after the tool costs one more AI call (price unknown).";
  const inTok = estimateTokens(system) + convo.reduce((n, m) => n + estimateTokens(typeof m.content === "string" ? m.content : ""), 0) + 1500;
  return `Continuing after the tool is one more AI call: about ${formatCost((inTok * price.input + 500 * price.output) / 1e6)}.`;
}

/** "Make a picture" adds the request and the picture to the open chat (or a new one). */
export async function addPictureToChat({ prompt, picture, modelId, costUsd }) {
  let chat = activeChat();
  if (!chat) {
    chat = createChat({ modelId: currentChatModelId() ?? modelId, personaId: currentPersonaId() });
    for (const c of state.chats) delete c.messages;
    state.chats.push(chat);
    state.activeChatId = chat.id;
    chat.title = titleFromPrompt(`Picture: ${prompt}`);
  }
  const stored = await storePictures([picture]);
  if (stored.error) showMessage(stored.error);
  const at = new Date().toISOString();
  // The request is kept as a note (kind "picture"), so it's never sent to a chat AI as a question.
  chat.messages.push({ id: newId(), role: "user", content: `Make a picture: ${prompt}`, kind: "picture", at });
  chat.messages.push({ id: newId(), role: "assistant", content: "Here's your picture.", kind: "picture", prompt, modelId, madeImages: stored.images, stats: { costUsd: costUsd ?? IMAGE_MODELS.find((m) => m.id === modelId)?.rangeUsd?.[1] ?? 0, estimated: costUsd == null }, at });
  chat.updatedAt = at;
  await saveChats();
  setMode("chat");
  emit("activeChat");
  emit("costs");
}

/** Today's date where the person is ("2026-11-25"), not in UTC. */
function localDay(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "Researcher (DeepSeek V4.1 Flash)" or just the model's name: who wrote this answer, in words. */
function whoAnswered(msg) {
  const model = modelLabel(msg.servedBy ?? msg.modelId);
  const agent = msg.agentId ? agentName(msg.agentId) : null;
  return agent ? `${agent} (${model})` : model;
}

/** "Save to Brain": suggest part of this answer as a note. It waits in the Brain's review queue. */
function saveAnswerToBrain(chat, msg) {
  saveToBrainDialog({
    text: msg.content ?? "",
    seat: msg.kind === "orchestration" ? "The team" : whoAnswered(msg),
    seatId: msg.agentId,
    modelId: msg.servedBy ?? msg.modelId,
    from: { chatId: chat.id, msgId: msg.id },
    why: chat.title ? `From the chat "${chat.title}".` : "",
  });
}

/** U2: draft a 1-line Brain rule from a correction or strong answer and save to me/agent-rules.md on confirm. */
function draftRuleLine(msg) {
  const comment = String(msg?.reviewComment ?? "").trim();
  if (comment) return comment.replace(/\s+/g, " ").slice(0, 160);
  const first = String(msg?.content ?? "")
    .replace(/```[\s\S]*?```/g, "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^#+\s*|^\s*[-*>\d.]+\s*/g, "").trim())
    .find((l) => l.length >= 12) ?? "";
  return first.replace(/\s+/g, " ").slice(0, 160);
}

function saveAsBrainRuleDialog(chat, msg) {
  const input = h("input", { class: "input", type: "text", value: draftRuleLine(msg), placeholder: "e.g. Keep answers short and lead with the recommendation", "aria-label": "Rule text" });
  const whoSel = h(
    "select",
    { class: "input", "aria-label": "Who follows this rule" },
    RULE_WHO.map((w) => h("option", { value: w, selected: w === "Every agent" ? true : null }, w)),
  );
  const errEl = h("p", { class: "saw-save-error", role: "alert", hidden: true });
  const saveBtn = h("button", { type: "button", class: "btn btn-primary" }, "Save rule");
  const cancelBtn = h("button", { type: "button", class: "btn" }, "Cancel");
  const close = infoDialog({
    title: "Save this as a Brain rule",
    content: h(
      "div",
      { class: "saw-save" },
      h("p", { class: "muted" }, `Saves one active rule to ${RULES_NOTE} (shown on the Train page). Nothing is saved until you press Save rule.`),
      h("label", { class: "field-label" }, "Rule", input),
      h("label", { class: "field-label" }, "Applies to", whoSel),
      errEl,
    ),
    actions: [saveBtn, cancelBtn],
  });
  cancelBtn.addEventListener("click", () => close());
  input.addEventListener("keydown", (e) => e.key === "Enter" && saveBtn.click());
  saveBtn.addEventListener("click", async () => {
    const text = input.value.trim();
    if (!text) return input.focus();
    const got = await openNote(RULES_NOTE);
    if (!got.ok) {
      errEl.hidden = false;
      errEl.textContent = got.error || `Couldn't read ${RULES_NOTE}.`;
      return;
    }
    const existing = parseRules(got.text ?? "");
    const who = whoSel.value || "Every agent";
    if (existing.some((r) => r.text.toLowerCase() === text.toLowerCase() && r.who === who)) {
      close();
      return showMessage("That rule is already in your Brain rules.");
    }
    const next = [...existing, { on: true, who, text, known: true }];
    const saved = await writeNote(RULES_NOTE, rulesNoteFrom(got.text ?? "", next), {
      seat: "You",
      approver: "you",
      action: "edit",
      ...(got.exists ? { expect: got.text } : {}),
    });
    if (!saved.ok) {
      errEl.hidden = false;
      errEl.textContent = saved.error || "Couldn't save the rule.";
      return;
    }
    close();
    announce(`Saved rule for ${who}`);
    showMessage(`Saved to ${RULES_NOTE} (${who}). Manage it anytime on the Train page.`);
  });
  setTimeout(() => input.focus(), 0);
}

/**
 * The line under an answer: time, tokens and cost, then Copy / Retry / Review / ⋯.
 * Also used under the Manager's final answer on the board in Chat (Copy and Review only).
 */
export function answerFoot(chat, msg) {
  const team = msg.kind === "orchestration";
  const tokenMeter = state.settings.experiments.tokenMeter;
  const parts = [];
  if (msg.stats?.cached) {
    parts.push(
      h(
        "span",
        { class: "chip", title: "Same question, same model: showing the earlier answer instantly." },
        icon("clock"),
        "Saved answer · $0",
      ),
    );
  } else if (msg.stats) {
    const est = msg.stats.estimated && msg.stats.costUsd > 0 ? " (est.)" : "";
    const noThinking = msg.thinking || team ? "" : " · Thinking not shared";
    const total = team ? "Whole team: " : "";
    parts.push(h("span", {}, total + formatStats(msg.stats, { tokenMeter }) + est + noThinking));
    if (team && msg.status === "stopped") parts.push(h("span", {}, "Stopped"));
  } else if (msg.stopped) {
    const est = msg.estimatedCostUsd ? ` · about ${formatCost(msg.estimatedCostUsd)} (est.)` : "";
    parts.push(h("span", {}, `Stopped${est}`));
  }
  if (msg.servedBy && msg.servedBy !== msg.modelId) {
    // A backup model answered because the chosen one declined.
    parts.push(h("span", {}, `Answered by ${modelLabel(msg.servedBy)} (backup)`));
  }
  if (msg.imagesDropped) {
    const why = msg.imagesDropped === "too-large" ? "Your pictures were too large for this AI" : "This AI can't see pictures";
    parts.push(h("span", { class: "chip", title: `${why}, so it only got your text.` }, textOnlyLabel(msg.imagesDropped)));
  }
  if (msg.flagged) {
    parts.push(h("span", { class: "flag-note" }, icon("flag"), typeof msg.flagged === "string" ? ` Flagged: ${msg.flagged}` : " Flagged"));
  }
  const review = reviewControl(chat, msg);
  // Rare actions live in the ⋯ menu to keep the footer short.
  const more = [
    { label: "Get second opinions", run: () => compareThis(promptBefore(chat, msg), msg.modelId, questionFor(chat, msg)?.images ?? [], questionFor(chat, msg)?.files ?? []) },
    msg.stats?.cached ? { label: "Ask again (fresh answer)", run: () => regenerate(chat, msg, "refresh") } : null,
    msg.content ? { label: "Save to Brain", run: () => saveAnswerToBrain(chat, msg) } : null,
    msg.content ? { label: "Save this as a Brain rule", run: () => saveAsBrainRuleDialog(chat, msg) } : null,
    msg.content ? { label: "Start a project from this", run: () => startNewProject(null, { name: String(chat.title ?? "").slice(0, 60), goal: msg.content.slice(0, 2000) }) } : null,
  ].filter(Boolean);
  const moreBtn = h("button", { type: "button", class: "btn more-btn", "aria-haspopup": "menu", "aria-label": "More actions" }, icon("more"));
  moreBtn.addEventListener("click", () => openMenu(moreBtn, "More actions", more.map((item) => ({ ...item, checked: null }))));
  // A Team answer has no Retry or ⋯ menu: its status rows have their own Retry buttons.
  const actions = h(
    "div",
    { class: "answer-actions" },
    msg.content ? h("button", { type: "button", class: "btn", onclick: () => copyText(msg.content) }, "Copy") : null,
    team ? null : h("button", { type: "button", class: "btn", title: retryCostTitle(msg), onclick: () => regenerate(chat, msg, "off") }, "Retry"),
    review.button,
    msg.content && msg.review ? h("button", { type: "button", class: "btn", title: "Draft a 1-line rule from this answer or review and save it to me/agent-rules.md", onclick: () => saveAsBrainRuleDialog(chat, msg) }, "Save as rule") : null,
    team && msg.content ? h("button", { type: "button", class: "btn", onclick: () => saveAnswerToBrain(chat, msg) }, "Save to Brain") : null,
    ...(chat.coach && msg.content ? coachButtons(chat, msg) : []), // a failure review (Explain this failure)
    team ? null : moreBtn,
  );
  return h("div", { class: "answer-foot" }, parts, actions, review.area);
}

/**
 * A small menu in a popover. Arrow keys move between items, Esc closes it.
 * @param {HTMLElement} anchor  the button that opened it (focus goes back there)
 * @param {{label: string, run: () => void, checked: boolean|null}[]} items
 *        checked: true/false makes it a radio item ("menuitemradio"); null a plain item
 */
function openMenu(anchor, label, items) {
  const buttons = items.map((item) =>
    h(
      "button",
      {
        type: "button",
        class: "menu-item",
        role: item.checked === null ? "menuitem" : "menuitemradio",
        ...(item.checked === null ? {} : { "aria-checked": String(item.checked) }),
        onclick: () => {
          closePopover();
          item.run();
        },
      },
      item.label,
    ),
  );
  const menu = h("div", { role: "menu", "aria-label": label, style: "min-width:200px" }, buttons);
  menu.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const at = buttons.indexOf(document.activeElement);
    const step = e.key === "ArrowDown" ? 1 : -1;
    buttons[(at + step + buttons.length) % buttons.length].focus();
  });
  openPopover({ anchor, label, content: menu });
}

// ---------------- Reviews: Accept / Accept w/ rework / Reject ----------------

/** What the Review button says once a review is picked. */
const REVIEW_DONE = { accept: "Accepted", rework: "Rework asked", reject: "Rejected" };

/**
 * The "Review ▾" menu button for an answer, plus the area under the footer
 * where the review's comment and the rework/reject boxes appear.
 * @returns {{button: HTMLElement|null, area: HTMLElement|null}}
 */
function reviewControl(chat, msg) {
  if (msg.stopped || !msg.content) return { button: null, area: null };
  const row = h("div", { class: "review-area" });
  const button = h("button", { type: "button", class: "btn review-btn", "aria-haspopup": "menu" });
  const draw = () => {
    const done = REVIEW_DONE[msg.review];
    render(button, done ? icon("check") : null, done ?? "Review", icon("chevron"));
    button.setAttribute("aria-label", done ? `Review: ${done}` : "Review this answer");
    render(row, msg.reviewComment ? h("span", { class: "faint review-comment" }, `“${msg.reviewComment}”`) : null);
  };
  button.addEventListener("click", () =>
    openMenu(button, "Review", [
      ...REVIEWS.map((r) => ({
        label: r.id === "rework" ? "Accept with rework" : r.label,
        checked: msg.review === r.id,
        run: () => (r.id === "rework" ? openRework() : r.id === "reject" ? openReject() : saveReview("accept")),
      })),
      ...(msg.review ? [{ label: "Clear review", checked: null, run: () => saveReview(null) }] : []),
    ]),
  );
  const focusButton = () => button.focus();
  /** Save a review (null clears it). */
  async function saveReview(review, comment) {
    closeForm(); // picking any review closes an open comment box
    msg.review = review ?? undefined;
    msg.reviewComment = review ? comment : undefined;
    const reviews = await get("reviews", []);
    await set("reviews", setReview(reviews, { msgId: msg.id, modelId: msg.servedBy ?? msg.modelId, review: msg.review ?? null, comment, category: questionFor(chat, msg)?.category }));
    await saveChats();
    emit("reviews");
    announce(msg.review ? `Marked ${REVIEW_DONE[review]}` : "Review cleared");
    draw();
    focusButton();
  }
  // A comment box under the review row. Only one is open at a time.
  let openForm = null;
  function closeForm() {
    openForm?.remove();
    openForm = null;
  }
  function commentBox({ kind, label, placeholder, buttonText, required, blocked, onSend }) {
    // Clicking the same button again keeps what was typed.
    if (openForm?.dataset.kind === kind) return openForm.querySelector("textarea").focus();
    closeForm();
    const box = h("textarea", { class: "input review-box-input", rows: 5, placeholder, "aria-label": label });
    const sendBtn = h("button", { type: "button", class: "btn btn-primary" }, buttonText);
    const cancelBtn = h("button", { type: "button", class: "btn" }, "Cancel");
    const form = h("div", { class: "rework-box", "data-kind": kind }, box, h("div", { class: "row-actions" }, sendBtn, cancelBtn));
    openForm = form;
    row.append(form);
    box.focus();
    const cancel = () => {
      closeForm();
      focusButton();
    };
    cancelBtn.addEventListener("click", cancel);
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") cancel();
    });
    sendBtn.addEventListener("click", async () => {
      const comment = box.value.trim();
      if (required && !comment) return box.focus();
      if (blocked?.()) return announce("Wait for the current answer to finish, then send.");
      closeForm();
      await onSend(comment || undefined);
    });
  }
  // Rework: say what should change; the same AI writes a new version.
  function openRework() {
    if (state.streaming) return;
    commentBox({
      kind: "rework",
      blocked: () => state.streaming,
      label: "Rework comment",
      placeholder: "What should change? e.g. shorter, add an example, use Python",
      buttonText: "Send for rework",
      required: true,
      onSend: async (comment) => {
        await saveReview("rework", comment);
        const ok = await rework(chat, msg, comment);
        if (ok) offerRule(msg, comment); // a failed or stopped rework keeps its error and Retry
      },
    });
  }
  // Reject: an optional reason, saved with the review.
  function openReject() {
    commentBox({
      kind: "reject",
      label: "Reason for rejecting (optional)",
      placeholder: "Why reject it? e.g. wrong answer, made up a source, ignored the question",
      buttonText: "Reject",
      required: false,
      onSend: (comment) => saveReview("reject", comment),
    });
  }
  draw();
  return { button, area: row };
}

/**
 * After a correction: "Save this as a rule?" A yes adds it to the Brain's review
 * queue for corrections.md, so the table doesn't repeat the mistake.
 */
function offerRule(msg, comment) {
  hooks.saveRule = async () => {
    const result = await proposeChange({
      file: "corrections.md",
      action: "append",
      text: `- ${localDay()}: ${comment}`,
      why: `Your rework note on an answer from ${whoAnswered(msg)}.`,
      seat: "You",
    });
    showBanner(result.ok ? { ok: true, message: "Sent to the Brain's review queue (corrections.md). Approve it there.", actionLabel: "Open Brain", action: "openBrain" } : { message: result.error, actionLabel: null, action: null });
  };
  showBanner({ ok: true, message: "Save this as a rule, so the table doesn't make the same mistake again?", actionLabel: "Save as a rule", action: "saveRule" });
}

/** Send the comment to the same AI and add its new version (v2, v3...) under the old one. */
async function rework(chat, msg, comment) {
  const original = promptBefore(chat, msg);
  chat.messages.push({ id: newId(), role: "user", content: `Rework for ${modelLabel(msg.modelId)}: ${comment}`, reworkOf: msg.id, at: new Date().toISOString() });
  await saveChats();
  emit("activeChat");
  return answer(chat, {
    modelId: msg.modelId,
    agentId: msg.agentId,
    upToIndex: chat.messages.length - 1,
    replace: null,
    messagesOverride: [
      { role: "user", content: original, ...attachmentsOf(questionFor(chat, msg)) },
      { role: "assistant", content: msg.content },
      { role: "user", content: `Please rework your answer. My comment: ${comment}` },
    ],
    extra: { version: (msg.version ?? 1) + 1, reworkOf: msg.id },
  });
}

// ---------------- Discuss / Combine ----------------

const agentName = (id) => state.personas.find((p) => p.id === id)?.name ?? null;

export async function openDiscussionsFolder() {
  if (!isTauri()) return showMessage("The discussions folder is only available in the desktop app.");
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    await invoke("open_discussions_folder");
  } catch (err) {
    showMessage(String(err));
  }
}

/** Save the chat as Documents\Roundtable\Discussions\<title>-<id>.md (desktop app only). */
async function saveDiscussionFile(chat) {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  try {
    chat.discussionFile = await invoke("save_discussion", { fileName: discussionFileName(chat), contents: discussionMarkdown(chat, modelLabel, agentName) });
    return chat.discussionFile;
  } catch (err) {
    showMessage(String(err));
    return null;
  }
}

/** Can the open chat be discussed right now? (It has answers and nothing is being written.) */
function canDiscuss() {
  const chat = activeChat();
  return Boolean(!state.streaming && chat?.messages?.length && currentThread(chat.messages)?.answers.length);
}

/**
 * The "Discuss or combine answers" dialog. Opened only from Compare ("Discuss these answers").
 * Nothing is sent to any AI until the primary button is pressed; the cost line
 * shows the estimate first (owner rule: never spend tokens without asking).
 * @param {{mode?: "discuss"|"combine"}} [opts]
 */
async function openDiscussCombine({ mode: startMode = "discuss" } = {}) {
  const chat = activeChat();
  if (!canDiscuss()) return announce("Get an answer first, then you can discuss or combine.");
  const thread = currentThread(chat.messages);
  const prefs = (await get("discussionPrefs", null)) ?? {};
  const usable = usableModels();
  const usableIds = usable.map((m) => m.id);
  const canCombine = thread.answers.length >= 2;
  let mode = startMode === "combine" && canCombine ? "combine" : "discuss";
  let rounds = clampRounds(prefs.rounds ?? 1);
  let speakers = initialSpeakers(usableIds, prefs.order, thread.answers.map((a) => a.servedBy ?? a.modelId));
  const threadTokens = estimateTokens(threadText(thread, modelLabel, agentName));

  // 1. What to do
  const modeBtns = ["discuss", "combine"].map((id) =>
    h("button", { type: "button", "data-mode": id, "aria-pressed": String(id === mode) }, id === "discuss" ? "Discuss" : "Combine"),
  );
  if (!canCombine) modeBtns[1].setAttribute("aria-disabled", "true");
  const modeHelp = h("p", { class: "muted" });

  // 2. Who takes part, in speaking order
  const list = h("ol", { class: "speaker-list", "aria-label": "Speaking order" });
  const random = h("input", { type: "checkbox", checked: Boolean(prefs.random) });
  const whoSection = h(
    "div",
    { class: "discuss-section" },
    h("h3", { class: "addai-group" }, "Who takes part, in speaking order"),
    list,
    h("label", { class: "model-check" }, random, h("span", {}, "Random order each round")),
  );

  // 3. Rounds
  const roundsOut = h("output", { "aria-live": "polite" });
  const fewer = h("button", { type: "button", class: "icon-btn", "aria-label": "Fewer rounds" }, "−");
  const moreRounds = h("button", { type: "button", class: "icon-btn", "aria-label": "More rounds" }, "+");
  const roundsSection = h(
    "div",
    { class: "discuss-section" },
    h("h3", { class: "addai-group" }, "Rounds"),
    h("div", { class: "stepper" }, fewer, roundsOut, moreRounds),
    h("p", { class: "muted" }, "1 round is usually enough. More rounds take longer."),
  );

  // 4. Final answer
  const firstLocal = usable.find((m) => m.kind === "local")?.id ?? currentChatModelId();
  const finalPick = h("select", { class: "input", "aria-label": "Combine into one final answer with" });
  const finalSection = h("div", { class: "discuss-section" }, h("h3", { class: "addai-group" }, "Combine into one final answer with"), finalPick);

  // 5. Cost line and 6. actions
  const costEl = h("p", { class: "muted discuss-cost", role: "status" });
  const errorEl = h("p", { class: "field-error", role: "alert" });
  const startBtn = h("button", { type: "button", class: "btn btn-primary" });
  const cancelBtn = h("button", { type: "button", class: "btn" }, "Cancel");
  const folderBtn = chat.discussionFile ? h("button", { type: "button", class: "btn-text", onclick: openDiscussionsFolder, title: chat.discussionFile }, "Open discussions folder") : null;

  const ticked = () => speakers.filter((s) => s.checked).map((s) => s.id);

  function drawList(focusId, focusDir) {
    render(
      list,
      speakers.map((s, i) => {
        const model = findModel(s.id);
        const name = model?.label ?? s.id;
        const box = h("input", { type: "checkbox", checked: s.checked, "aria-label": `Include ${name}` });
        box.addEventListener("change", () => {
          s.checked = box.checked;
          update();
        });
        const up = h("button", { type: "button", class: "icon-btn", "aria-label": `Move ${name} up`, "data-dir": "up", "aria-disabled": String(i === 0) }, "↑");
        const down = h("button", { type: "button", class: "icon-btn", "aria-label": `Move ${name} down`, "data-dir": "down", "aria-disabled": String(i === speakers.length - 1) }, "↓");
        up.addEventListener("click", () => move(i, -1, "up"));
        down.addEventListener("click", () => move(i, 1, "down"));
        const row = h(
          "li",
          { class: "speaker-row", "data-id": s.id },
          box,
          h("span", { class: "model-name" }, name),
          model ? kindChip(model.kind) : null,
          h("span", { class: "speaker-moves" }, up, down),
        );
        // Alt+Up / Alt+Down moves the row too.
        row.addEventListener("keydown", (e) => {
          if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
          e.preventDefault();
          const upKey = e.key === "ArrowUp";
          move(i, upKey ? -1 : 1, upKey ? "up" : "down");
        });
        return row;
      }),
    );
    // Redrawing replaces the buttons, so put focus back on the one that was pressed.
    if (focusId) list.querySelector(`[data-id="${CSS.escape(focusId)}"] [data-dir="${focusDir}"]`)?.focus();
  }

  function move(i, step, dir) {
    const to = i + step;
    if (to < 0 || to >= speakers.length) return;
    const id = speakers[i].id;
    speakers = moveItem(speakers, i, step);
    drawList(id, dir);
    announce(`${modelLabel(id)} is now ${to + 1} of ${speakers.length}`);
    update();
  }

  function drawFinalPick() {
    const current = finalPick.value;
    render(
      finalPick,
      mode === "discuss" ? h("option", { value: "" }, "Don't combine") : null,
      usable.map((m) => h("option", { value: m.id }, m.label)),
    );
    finalPick.value = current;
    if (mode === "combine" && !finalPick.value) finalPick.value = firstLocal ?? "";
    if (mode === "discuss" && !current) finalPick.value = "";
  }

  function update() {
    modeBtns.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    modeHelp.textContent =
      mode === "discuss"
        ? "Each AI reads your question and every answer so far, then replies. One at a time."
        : "One AI reads every answer and writes a single final answer.";
    if (!canCombine) modeHelp.textContent += " Combine needs at least two answers.";
    whoSection.hidden = mode !== "discuss";
    roundsSection.hidden = mode !== "discuss";
    roundsOut.textContent = `${rounds} ${rounds === 1 ? "round" : "rounds"}`;
    fewer.setAttribute("aria-disabled", String(rounds <= 1));
    moreRounds.setAttribute("aria-disabled", String(rounds >= MAX_ROUNDS));
    startBtn.textContent = mode === "discuss" ? "Start discussion" : "Combine answers";
    errorEl.textContent = "";
    const estimate = estimateDiscussionCost({
      threadTokens,
      speakerIds: mode === "discuss" ? ticked() : [],
      rounds: mode === "discuss" ? rounds : 0,
      summarizerId: finalPick.value || null,
      priceOf: (id) => priceFor(id, state.settings.priceOverrides),
      isLocal: (id) => findModel(id)?.kind === "local",
    });
    costEl.textContent = costLine(estimate, modelLabel);
  }

  modeBtns.forEach((b) =>
    b.addEventListener("click", () => {
      if (b.getAttribute("aria-disabled") === "true") return announce("Combine needs at least two answers.");
      mode = b.dataset.mode;
      drawFinalPick();
      update();
    }),
  );
  fewer.addEventListener("click", () => {
    rounds = clampRounds(rounds - 1);
    update();
  });
  moreRounds.addEventListener("click", () => {
    rounds = clampRounds(rounds + 1);
    update();
  });
  random.addEventListener("change", update);
  finalPick.addEventListener("change", update);

  drawList();
  drawFinalPick();
  update();

  const close = infoDialog({
    title: "Discuss or combine answers",
    content: [
      h("div", { class: "segmented", role: "group", "aria-label": "What to do" }, modeBtns),
      modeHelp,
      whoSection,
      roundsSection,
      finalSection,
      costEl,
      errorEl,
    ],
    actions: [folderBtn ? h("span", { class: "dialog-actions-left" }, folderBtn) : null, cancelBtn, startBtn],
  });
  modeBtns[0].focus();
  cancelBtn.addEventListener("click", () => close());
  startBtn.addEventListener("click", async () => {
    if (state.streaming) return;
    if (mode === "discuss") {
      const modelIds = ticked();
      if (modelIds.length < 2) return (errorEl.textContent = "Pick at least two AIs, so they have someone to discuss with.");
      await set("discussionPrefs", { order: modelIds, random: random.checked, rounds });
      close();
      runDiscussion(chat, { modelIds, rounds, random: random.checked, summarizerId: finalPick.value || null });
    } else {
      if (!finalPick.value) return (errorEl.textContent = "Pick the AI that writes the final answer.");
      close();
      runDiscussion(chat, { modelIds: [], rounds: 0, summarizerId: finalPick.value });
    }
  });
}

/**
 * Start a discussion from a finished comparison ("Discuss these answers" in Compare):
 * a new chat holds the question and every answer, then the dialog opens.
 * Nothing is sent until the person presses Start in the dialog.
 * @param {{question: string, images: object[], files: object[], answers: {modelId: string, text: string}[]}} snapshot
 */
export async function discussFromCompare(snapshot) {
  if (state.streaming || !snapshot) return;
  const chat = createChat({ modelId: snapshot.answers[0].modelId, personaId: currentPersonaId() });
  const stored = await storePictures(snapshot.images ?? []);
  if (stored.error) showMessage(stored.error);
  chat.title = titleFromPrompt(snapshot.question || snapshot.files?.[0]?.name || "Comparison");
  const at = new Date().toISOString();
  chat.messages.push({
    id: newId(),
    role: "user",
    content: snapshot.question,
    ...(stored.images.length ? { images: stored.images } : {}),
    ...(snapshot.files?.length ? { files: snapshot.files } : {}),
    category: categorize(snapshot.question),
    at,
  });
  for (const a of snapshot.answers) chat.messages.push({ id: newId(), role: "assistant", content: a.text, modelId: a.modelId, at });
  for (const c of state.chats) delete c.messages; // keep only the open chat's messages in memory
  state.chats.push(chat);
  state.activeChatId = chat.id;
  await saveChats();
  setMode("chat");
  emit("activeChat");
  openDiscussCombine();
}

/**
 * "Explain this failure" (Projects): a new chat linked to the project, with the failure packet as its first
 * question, answered at once by `modelId`. From then on it's a normal chat: the model picker, follow-up
 * questions, Retry and Copy all work as usual. The caller has already checked the spending limit.
 * @param {{ title: string, text: string, modelId: string, projectName: string }} p
 */
export async function startProjectChat({ title, text, modelId, projectName }) {
  if (state.streaming) return showMessage("An answer is being written. Try again when it's done.");
  const chat = createChat({ modelId, personaId: null });
  chat.title = title || titleFromPrompt(text);
  chat.projectName = projectName; // the project's brief and notes come with every question (answer() reads this)
  chat.coach = true; // shows Copy prompt and Explain further under its answers
  chat.messages.push({ id: newId(), role: "user", content: text, category: categorize(text), at: new Date().toISOString() });
  for (const c of state.chats) delete c.messages; // keep only the open chat's messages in memory
  state.chats.push(chat);
  state.activeChatId = chat.id;
  await saveChats();
  setMode("chat");
  emit("activeChat");
  await answer(chat, { modelId, upToIndex: 0, replace: null });
}

/** Under a failure review's answers: copy the suggested prompt, and ask for more detail (a normal follow-up). */
function coachButtons(chat, msg) {
  const prompt = suggestedPrompt(msg.content);
  return [
    prompt ? h("button", { type: "button", class: "btn", title: "Copy the rewritten goal, to paste into the project", onclick: () => copyText(prompt) }, "Copy prompt") : null,
    h("button", { type: "button", class: "btn", onclick: () => sendChat("Explain further: go through each failed check, say what the team most likely got wrong, and how I could word the goal or the checks so it works next time.") }, "Explain further"),
  ];
}

/** Run the rounds one AI at a time, then the final answer. Saves the file as it goes. */
async function runDiscussion(chat, { modelIds, rounds, random = false, summarizerId }) {
  if (state.streaming) return;
  const filePath = await saveDiscussionFile(chat);
  const upToIndex = currentThread(chat.messages).questionIndex;
  outer: for (let round = 1; round <= rounds; round++) {
    for (const modelId of orderForRound(modelIds, random)) {
      const thread = currentThread(chat.messages);
      const me = modelLabel(modelId);
      const others = modelIds.filter((id) => id !== modelId).map((id) => modelLabel(id));
      const prompt = turnPrompt({ thread, me, others, round, rounds, filePath, labelOf: modelLabel, agentName });
      const ok = await answer(chat, { modelId, upToIndex, replace: null, prompt, messagesOverride: [{ role: "user", content: prompt }], extra: { round } });
      await saveDiscussionFile(chat);
      if (!ok) break outer;
    }
  }
  if (summarizerId) {
    const prompt = summaryPrompt({ thread: currentThread(chat.messages), filePath, labelOf: modelLabel, agentName });
    await answer(chat, { modelId: summarizerId, upToIndex, replace: null, prompt, messagesOverride: [{ role: "user", content: prompt }], extra: { summary: true } });
  }
  const saved = await saveDiscussionFile(chat);
  await saveChats();
  if (saved) showBanner({ message: `Discussion saved to ${saved}`, actionLabel: "Open folder", action: "openDiscussions", ok: true });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    announce("Copied");
  } catch {
    showMessage("Couldn't copy. Select the text and press Ctrl+C instead.");
  }
}

/** The user question an answer replied to. */
function promptBefore(chat, msg) {
  const i = chat.messages.indexOf(msg);
  return msg.prompt ?? chat.messages.slice(0, i).findLast((m) => m.role === "user")?.content ?? "";
}

// ---------------- Sending ----------------

/** `{ images, files }` for what the message has attached (for spreading into a message). */
function attachmentsOf(msg) {
  return {
    ...(msg?.images?.length ? { images: msg.images } : {}),
    ...(msg?.files?.length ? { files: msg.files } : {}),
  };
}

/**
 * Called by the composer in Chat mode.
 * @param {string} text
 * @param {{name, mediaType, data}[]} [images]  pictures attached in the composer
 * @param {{name, text}[]} [files]  text files attached in the composer
 */
export async function sendChat(text, images = [], files = [], { fromSkill = false } = {}) {
  if (state.streaming) return;
  // A /skill's text can start with "*" or "#" (a list or a heading); that's not a symbol command.
  if (state.settings.experiments.symbols && !fromSkill && !images.length && !files.length) {
    const handled = await handleSymbol(text);
    if (handled) return;
  }
  await ask(text, images, files);
}

/** Add the question to the chat (creating the chat if needed), then get an answer. */
async function ask(text, images = [], files = []) {
  const modelId = currentChatModelId();
  if (!modelId) {
    showBanner({ message: "No AI model is ready yet. Start Ollama or add a cloud key.", actionLabel: "Set up models", action: "openSetup" });
    return;
  }
  let chat = activeChat();
  if (!chat) {
    chat = createChat({ modelId, personaId: currentPersonaId() });
    for (const c of state.chats) delete c.messages; // keep only the open chat's messages in memory
    state.chats.push(chat);
    state.activeChatId = chat.id;
  }
  const routed = parseMentions(text, currentTargets());
  if (chat.messages.length === 0) {
    const attached = files.length ? `File: ${files[0].name}` : `Picture: ${images[0]?.name ?? ""}`;
    chat.title = titleFromPrompt(routed?.jobs[0]?.prompt || text || attached);
  }
  chat.modelId = modelId;
  // Desktop app: each picture becomes its own file, and the message only keeps
  // its name (pictures that already have a file, like a * repeat, are reused).
  const stored = await storePictures(images);
  if (stored.error) showMessage(stored.error);
  chat.messages.push({
    id: newId(),
    role: "user",
    content: text,
    ...(stored.images.length ? { images: stored.images } : {}),
    ...(files.length ? { files } : {}),
    category: categorize(routed?.jobs.map((j) => j.prompt).join(" ") || text),
    at: new Date().toISOString(),
  });
  chat.updatedAt = new Date().toISOString();
  await saveChats();
  emit("activeChat"); // redraw with the new question
  const userIndex = chat.messages.length - 1;
  if (!routed) {
    await answer(chat, { modelId, upToIndex: userIndex, replace: null });
    return;
  }
  // "@claude @software-engineer ... @deepseek @researcher ...": one answer per AI, in turn.
  for (const job of routed.jobs) {
    const ok = await answer(chat, { modelId: job.modelId ?? modelId, upToIndex: userIndex, replace: null, agentId: job.agentId, prompt: job.prompt || text });
    if (!ok) break; // stopped or failed: don't start the next one
  }
}

/** Retry or Re-ask: answer the same question again, replacing this answer in place. */
async function regenerate(chat, msg, cacheMode) {
  if (state.streaming) return;
  const i = chat.messages.indexOf(msg);
  // Earlier answers to the same question sit between it and this one.
  let q = i - 1;
  while (q > 0 && (chat.messages[q].role === "assistant" || chat.messages[q].reworkOf)) q--;
  await answer(chat, { modelId: msg.modelId, upToIndex: q, replace: msg, cacheMode, agentId: msg.agentId, prompt: msg.prompt });
}

/**
 * Stream an answer into the page and save it.
 * @param {object} chat
 * @param {{modelId: string, upToIndex: number, replace: object|null, cacheMode?: string, agentId?: string, prompt?: string}} opts
 *   agentId: use this agent instead of the chat's; prompt: the part of an @mention message meant for this AI.
 * @returns {Promise<boolean>} true if an answer finished
 */
async function answer(chat, { modelId, upToIndex, replace, cacheMode, agentId, prompt, messagesOverride, extra }) {
  hideBanner();
  const model = findModel(modelId);
  const body = h("div", { class: "md" });
  const foot = h("div", { class: "answer-foot" }, "Writing...");
  const el = h("article", { class: "answer last", "aria-busy": "true" }, answerHead(modelId, agentId, extra), body, foot);

  // Put the streaming answer where it belongs: in place of the old one, or at the end.
  // Message ids are letters and numbers only, so they're safe inside a CSS selector.
  const oldEl = replace ? readingEl.querySelector(`[data-msg-id="${replace.id}"]`) : null;
  readingEl.querySelectorAll("article.answer.last").forEach((a) => a.classList.remove("last"));
  if (oldEl) oldEl.replaceWith(el);
  else {
    scroller.update(() => readingEl.append(el));
  }

  const stream = createStream({ bodyEl: body, scroller, wakeName: model?.kind === "local" ? model.label : null });
  const controller = new AbortController();
  setStreaming(true, () => controller.abort());

  const experimentCache = state.settings.experiments.cache;
  const mode = cacheMode ?? (experimentCache ? "on" : "off");
  let thinkingText = ""; // the AI's reasoning, if it shares it
  const onThinking = (t) => {
    thinkingText += t;
    if (!stream.text()) foot.textContent = `Thinking... (${thinkingText.trim().split(/\s+/).length} words so far)`;
  };
  // Long chats send only the newest part (and recent pictures), so each question doesn't cost more and more.
  const messages = messagesOverride ?? trimForSending(toApiMessages(chat.messages, upToIndex)).messages;
  const qid = newId();
  const category = chat.messages.slice(0, upToIndex + 1).findLast((m) => m.role === "user" && !m.reworkOf)?.category;
  // Keep the question's pictures when only its text is swapped for this AI's part.
  if (prompt && !messagesOverride && messages.length) messages[messages.length - 1] = { ...messages[messages.length - 1], role: "user", content: prompt };
  // The Brain: map.md plus the notes that match this question go in the system prompt,
  // and "What it saw" records everything this AI was sent.
  const question = messages.at(-1) ?? {};
  const questionText = typeof question.content === "string" ? question.content : "";
  const instructions = personaInstructions(agentId ?? chat.personaId);
  // Discussion turns build their own prompt and get no notes; a rework does (corrections.md matters most there).
  const useBrain = !messagesOverride || extra?.reworkOf;
  const matchText = messages.slice(-3).map((m) => (typeof m.content === "string" ? m.content : "")).join(" ");
  // A chat linked to a project gets that project's brief and notes first (Brain folder projects/<name>).
  const project = chat.projectName ? projectFolder(chat.projectName) : null;
  // role: the agent rules for this agent's job ("(Reviewer) ...") come too, not only "(Every agent)".
  const persona = state.personas.find((p) => p.id === (agentId ?? chat.personaId));
  const { notes, blocked } = useBrain ? await notesFor(matchText, { project, role: persona ? roleOf(persona) : null }) : { notes: [], blocked: [] };
  // The steady notes go in the system prompt (the same all chat long, so it can come from the
  // prompt cache); the notes matched to this question go in front of the newest question.
  const { steady, forQuestion } = splitChatNotes(notes);
  const toSend = withQuestionNotes(messages, forQuestion);
  const suggest = Boolean(useBrain) && brainOn(); // the AI may suggest Brain changes (they go to the review queue)
  const saw = promptPicture({ instructions, notes, blocked, suggest, history: messages.slice(0, -1), question: questionText, files: question.files ?? [], pictures: question.images?.length ?? 0 });
  let ok = false;
  try {
    // Tools from Settings > Tools (MCP). Discussion turns don't get tools.
    // Tools (MCP) code is only loaded when a tool server is switched on.
    const toolMod = !messagesOverride && (state.settings.mcpServers ?? []).some((s) => s.on) ? await import("./chatTools.js") : null;
    // role: servers kept to other seats (Settings > Tools) aren't offered to this agent.
    const tooling = toolMod ? await toolMod.chatTools(chat, { role: persona ? roleOf(persona) : null }) : { tools: [], servers: [] };
    const staticSys = systemWithBrain(instructions, steady, { suggest }) ?? "";
    const dynamicSys = tooling.prompt ?? "";
    const system = [staticSys, dynamicSys].filter(Boolean).join("\n\n");
    const systemBlocks = staticSys ? { staticPart: staticSys, dynamicPart: dynamicSys } : null;
    const sendOnce = (msgs) =>
      send({
        modelId,
        messages: msgs,
        system,
        systemBlocks,
        onToken: (t) => stream.push(t),
        onThinking,
        signal: controller.signal,
        cacheMode: experimentCache && !tooling.tools.length ? mode : "off", // never reuse a saved answer that used tools
        kind: "chat",
        qid,
        category,
      });
    const result = tooling.tools.length
      ? await toolMod.runWithTools({ chat, messages: toSend, tools: tooling.tools, servers: tooling.servers, sendOnce, modelName: modelLabel(modelId), onNote: (t) => announce(t), signal: controller.signal, priceOf: (convo) => continueCost(modelId, system, convo) })
      : await sendOnce(toSend);
    // Brain suggestions at the end of the answer are taken out and sent to the review queue.
    // A saved (cached) answer already queued its suggestions the first time.
    const taken = suggest ? takeSuggestions(result.text) : { text: result.text, suggestions: [] };
    const answerText = taken.text;
    const suggestions = result.cached ? [] : taken.suggestions;
    stream.finish(answerText);
    const msg = {
      id: newId(),
      role: "assistant",
      content: answerText,
      modelId,
      agentId: agentId || undefined,
      prompt: prompt || undefined,
      ...extra,
      qid,
      thinking: result.thinking || thinkingText || undefined,
      servedBy: result.servedBy,
      reportedModel: result.reportedModel, // the model a subscription app said it used
      imagesDropped: result.imagesDropped || undefined, // it couldn't see the pictures
      toolImages: result.toolImages?.length ? result.toolImages : undefined, // pictures a tool made (shown in the canvas)
      // A refusal note isn't a real answer, so it's never sent back to the model.
      refused: result.refused || undefined,
      stats: { ms: result.ms, inputTokens: result.inputTokens, outputTokens: result.outputTokens, costUsd: result.costUsd, cached: result.cached, estimated: result.estimated, subscription: result.subscription || undefined },
      saw,
      at: new Date().toISOString(),
    };
    if (suggestions.length) {
      saw.suggested = await queueSuggestions(suggestions, { seat: whoAnswered(msg), seatId: msg.agentId, modelId: msg.servedBy ?? modelId, from: { chatId: chat.id, msgId: msg.id }, why: chat.title ? `Suggested while answering in "${chat.title}".` : "" });
    }
    saveAnswer(chat, msg, replace, upToIndex);
    el.replaceWith(answerBlock(chat, msg, true));
    announce(saw.suggested?.some((s) => s.ok) ? "Answer finished. It suggested a Brain change, waiting for your OK." : "Answer finished");
    emit("costs");
    if (result.imagesDropped === "too-large") {
      showMessage(`Your pictures were too large for ${modelLabel(result.servedBy ?? modelId)}, so it only got your text. Try fewer or smaller pictures.`);
    } else if (result.imagesDropped) {
      showMessage(`${modelLabel(result.servedBy ?? modelId)} can't see pictures, so it only got your text.`);
    }
    ok = true;
  } catch (err) {
    stream.fail();
    const partial = stream.text();
    if (err.code === "ABORTED" && partial) {
      // Keep what was written before Stop.
      const msg = { id: newId(), role: "assistant", content: suggest ? withoutSuggestions(partial) : partial, modelId, agentId: agentId || undefined, prompt: prompt || undefined, ...extra, thinking: thinkingText || undefined, stopped: true, estimatedCostUsd: err.estimatedCostUsd, saw, at: new Date().toISOString() };
      saveAnswer(chat, msg, replace, upToIndex);
      el.replaceWith(answerBlock(chat, msg, true));
    } else {
      el.remove();
      state.lastRetry = () => answer(chat, { modelId, upToIndex, replace, cacheMode, agentId, prompt, messagesOverride, extra });
      showBanner(err);
    }
  } finally {
    setStreaming(false);
    await saveChats();
    // If the user switched chats while this was streaming, show the chat they're on now.
    if (state.activeChatId !== chat.id) renderChat();
  }
  return ok;
}

function saveAnswer(chat, msg, replace, upToIndex) {
  if (replace) chat.messages[chat.messages.indexOf(replace)] = msg;
  else {
    // After any answers already given to this question (several AIs via @mentions).
    let at = upToIndex + 1;
    while (chat.messages[at]?.role === "assistant" || chat.messages[at]?.reworkOf) at++;
    chat.messages.splice(at, 0, msg);
  }
  chat.updatedAt = new Date().toISOString();
}

// ---------------- Symbol shortcuts (experiment) ----------------

/** Returns true if the text was a symbol command (so it's not sent as a question). */
async function handleSymbol(text) {
  const { type, rest } = parseSymbol(text);
  if (type === "none") return false;
  const chat = activeChat();
  const lastAnswer = chat?.messages.findLast((m) => m.role === "assistant");

  if (type === "repeat") {
    const lastQuestion = chat?.messages.findLast((m) => m.role === "user");
    if (!lastQuestion) return showMessage("There's no earlier question in this chat to repeat."), true;
    // Same pictures (the same saved files, not copies) and the same text files.
    await ask(lastQuestion.content ?? "", lastQuestion.images ?? [], lastQuestion.files ?? []);
  } else if (type === "summarize") {
    if (!chat?.messages.length) return showMessage("Start a chat first, then use # to summarize it."), true;
    await ask(`Summarize this chat so far in a few short bullet points.${rest ? ` ${rest}` : ""}`);
  } else if (type === "flag") {
    if (!lastAnswer) return showMessage("There's no answer to flag yet."), true;
    lastAnswer.flagged = rest || true;
    await saveChats();
    emit("activeChat");
    announce("Answer flagged");
  } else if (type === "pin") {
    const pinText = rest || lastAnswer?.content;
    if (!pinText) return showMessage("Type what to pin after ≡, or get an answer first."), true;
    const line = `- ${localDay()}${chat?.title ? ` (${chat.title})` : ""}: ${pinText.trim().replace(/\r?\n/g, "\n  ")}`;
    if (rest) {
      // Words you typed yourself go straight into learnings.md (and the changelog).
      const saved = await appendToNote("learnings.md", line, { seat: "You", approver: "you" });
      if (!saved.ok) return showMessage(saved.error), true;
      if (saved.warning) showMessage(saved.warning);
      announce("Pinned to the Brain (learnings.md)");
    } else {
      // An AI's answer goes through the review queue like any AI change.
      const result = await proposeChange({ file: "learnings.md", text: line, seat: whoAnswered(lastAnswer), modelId: lastAnswer.modelId, from: { chatId: chat?.id, msgId: lastAnswer.id }, why: "You pinned this answer." });
      if (!result.ok) return showMessage(result.error), true;
      showBanner({ ok: true, message: "Pinned answer sent to the Brain's review queue (learnings.md). Approve it there.", actionLabel: "Open Brain", action: "openBrain" });
    }
  }
  return true;
}
