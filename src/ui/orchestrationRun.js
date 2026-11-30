// orchestrationRun.js – runs the Agent desk: the Manager's planning call, each
// agent's step, and the Manager's final answer.
//
// Every AI call goes through send() in lib/providers/index.js, the same
// function Chat and Compare use, so cost, the Usage log, private mode and
// Stop all work the same way. Usage kinds: "manager" (planning and the
// final answer), "reviewer" (the optional plan check) and "agent" (one
// agent's step). One Team run shares one question id (qid), so Usage counts
// it as one question.
//
// Owner rule: never spend tokens automatically. The planning call happens
// only when the person presses Send in a Team chat (or "Preview plan"), and
// the steps run only after Run on the Plan bar (or one confirm, see autoRun).
// The cost of every call, including loop B's possible fix and re-check, is shown first.

import { announce } from "./dom.js";
import { state, usableModels, setStreaming, saveChats, emit, activeChat, setMode } from "../state.js";
import { send, modelLabel } from "../lib/providers/index.js";
import { friendlyError } from "../lib/errors.js";
import { newId, createChat, titleFromPrompt } from "../lib/chats.js";
import { categorize } from "../lib/categories.js";
import { managerAgent, teamAgents, agentModelId, roleOf } from "../lib/personas.js";
import { managerPrompt, parsePlan, stepPrompt, finalPrompt, statusLine, needsConfirm, planGoalTokens, recordCall, legacyCalls } from "../lib/orchestrator.js";
// Used by the spending-limit checks in a run (see runLimitReached in lib/orchestrator.js).
const LIMIT_SKIP_NOTE = "A fix was asked for, but the run reached its spending limit, so no fix round ran.";
import { checkPrompt, parseVerdict, revisionPrompt, checkTargetIndex, MAX_LOOPS, agentTitle, resetForReplan, runLimitReached, nextExtraLimit, DEFAULT_RUN_LIMIT } from "../lib/orchestrator.js";
import { reviewerLast, loopCheckPrompt, loopTargetIndex } from "../lib/orchestrator.js";
import { agentName, managerModelFor, planEstimate, planCostText, toMessageSteps, planProblem } from "./orchestrationView.js";
import { reviewerPrompt, parseReview } from "../lib/planReview.js";
import { priceClass } from "./teamDock.js";
import { createStream } from "./streamView.js";
import { showMessage, hideBanner } from "./banner.js";
import { confirmDialog } from "./focus.js";
import { notesFor, brainOn, queueSuggestions } from "../lib/brain/store.js";
import { takeSuggestions, withoutSuggestions } from "../lib/brain/suggest.js";
import { systemWithBrain, promptPicture } from "../lib/brain/context.js";

/**
 * The Brain for one Team call: the notes matching the goal and the step's task go
 * in the system prompt, and `saw` records what this agent was sent ("What it saw").
 */
async function brainFor(goal, step, agent, task, attachments, { suggest = false } = {}) {
  // Each helper gets half the usual notes: a Team run has several steps, and the same notes
  // sent to every one of them would multiply the cost.
  // role: the agent rules for this agent's job ("(Reviewer) ...") come too, not only "(Every agent)".
  const { notes, blocked } = await notesFor(`${goal ?? ""} ${step.task ?? ""}`, { budget: 3000, role: roleOf(agent) });
  suggest = suggest && brainOn();
  return {
    suggest,
    system: systemWithBrain(agent?.instructions, notes, { suggest }),
    saw: promptPicture({ instructions: agent?.instructions, notes, blocked, suggest, task, files: attachments.files ?? [], pictures: attachments.images?.length ?? 0 }),
  };
}

/**
 * A Team agent's answer: take out its Brain suggestions (if it was allowed to make them)
 * and send them to the review queue. Returns the answer without them.
 */
async function withSuggestions(brain, text, step, chat, msg) {
  if (!brain.suggest) return text;
  const { text: clean, suggestions } = takeSuggestions(text);
  if (suggestions.length) {
    const name = agentName(step.agentId) ?? "An agent";
    brain.saw.suggested = await queueSuggestions(suggestions, { seat: `${name} (${modelLabel(step.modelId)})`, seatId: step.agentId, modelId: step.modelId, from: { chatId: chat.id, msgId: msg.id }, why: `Suggested during the Team run "${String(msg.goal ?? "").slice(0, 80)}".` });
  }
  return clean;
}

let ctx = null; // { readingEl, scroller, renderChat, drawTeamBlock } from chatTeam.js (the board in Chat)
let liveId = null; // the Team message being planned or run right now

/** Is this Team message being planned or run right now? (A full redraw then still shows it as running.) */
export function isLiveTeamMessage(msgId) {
  return msgId === liveId;
}

/** Called once by chatTeam.js with what the Agent desk needs to draw into Chat. */
export function initOrchestration(context) {
  ctx = context;
}

/** The numbers saved for one AI call, from send()'s result. */
function statsOf(result) {
  return {
    ms: result.ms,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    costUsd: result.costUsd,
    estimated: result.estimated || undefined,
    subscription: result.subscription || undefined,
  };
}

/** The question a Team message answers (for its pictures, files and category). */
function questionOf(chat, msg) {
  const i = chat.messages.indexOf(msg);
  return chat.messages.slice(0, i).findLast((m) => m.role === "user" && !m.reworkOf) ?? null;
}

/** `{ images, files }` of the question (see attachmentsForStep for which steps get them). */
function attachmentsOf(question) {
  return {
    ...(question?.images?.length ? { images: question.images } : {}),
    ...(question?.files?.length ? { files: question.files } : {}),
  };
}

/**
 * Pure: the attachments one step is sent. The first step always gets them; a later step only
 * when its task asks for them (names a file, or says "attached"). Sending every file and
 * picture again to every Reviewer and Editor step paid for the same tokens over and over.
 * @param {{images?: object[], files?: object[]}} attachments  everything the person attached
 * @param {{task?: string}} step
 * @param {number} index  the step's place in the plan (0 = first)
 */
export function attachmentsForStep(attachments, step, index) {
  if (index === 0) return attachments;
  const task = String(step?.task ?? "").toLowerCase();
  const names = [...(attachments.files ?? []), ...(attachments.images ?? [])].map((f) => String(f.name ?? "").toLowerCase()).filter(Boolean);
  return /attach/.test(task) || names.some((n) => task.includes(n)) ? attachments : {};
}

/** The goal as the Manager sees it: the question, plus the names of any attached files. */
function goalForPlanning(goal, question) {
  const names = [...(question?.files ?? []), ...(question?.images ?? [])].map((f) => f.name);
  return names.length ? `${goal}\n\n(The person attached: ${names.join(", ")}. The first agent gets these; a later agent gets them only if its task names the file or says "attached".)` : goal;
}

/**
 * Draw (or redraw) a Team message in the open chat. Does nothing if another
 * chat is open. Returns where live text goes, or null.
 */
function draw(chat, msg, live) {
  if (!ctx || state.activeChatId !== chat.id) return null;
  const isLast = chat.messages.at(-1) === msg;
  const block = ctx.drawTeamBlock(chat, msg, isLast, live);
  const old = ctx.readingEl.querySelector(`[data-msg-id="${msg.id}"]`); // ids are letters and numbers only
  if (isLast) ctx.readingEl.querySelectorAll("article.answer.last").forEach((a) => a !== old && a.classList.remove("last"));
  if (old) old.replaceWith(block.el);
  else ctx.scroller.update(() => ctx.readingEl.append(block.el));
  return block;
}

/** After a run or plan ends: save, and show the result (or the chat that's open now). */
async function finish(chat, msg) {
  await saveChats();
  emit("costs");
  if (state.activeChatId === chat.id) draw(chat, msg, false);
  else ctx?.renderChat();
}

// ---------------- Planning ----------------

/**
 * One planning call to the Manager. Only ever called from a button press.
 * @param {object} p
 * @param {string[]} [p.pulledAgentIds]  agents the person pulled into the Team: the Manager must use them
 *        (they may be picked even if they aren't Active)
 * @returns {Promise<{ok: boolean, steps?, notes?, error?, stopped?, stats?, managerModelId}>}
 */
async function planCall({ goal, qid, signal, category, pulledAgentIds = [] }) {
  const manager = managerAgent(state.personas);
  const managerModelId = managerModelFor();
  if (!managerModelId) return { ok: false, managerModelId, error: "No AI model is ready for the Manager. Start Ollama or add a cloud key, then try again." };
  const pulled = pulledAgentIds.map((id) => state.personas.find((p) => p.id === id && !p.manager)).filter(Boolean);
  const team = [...teamAgents(state.personas), ...pulled.filter((p) => !p.onTeam)];
  if (!team.length) return { ok: false, managerModelId, error: "No agents are Active on the team. Open Agents in the sidebar and turn on at least one agent." };
  const usable = usableModels();
  try {
    const result = await send({
      modelId: managerModelId,
      messages: [{ role: "user", content: managerPrompt(goal, team, usable, { mustInclude: pulled, reviewer: reviewerAgent() }) }],
      system: manager?.instructions || undefined,
      signal,
      kind: "manager",
      qid,
      category,
    });
    // Loop B: the designated Reviewer's step goes last and checks everyone's work.
    const plan = parsePlan(result.text, team, usable.map((m) => m.id), managerModelId, { reviewerId: state.settings.teamReviewerId });
    return { ...plan, managerModelId, stats: statsOf(result) };
  } catch (err) {
    if (err.code === "ABORTED") return { ok: false, stopped: true, managerModelId };
    return { ok: false, managerModelId, error: friendlyError(err).message };
  }
}

/**
 * "Preview plan" in Settings > Agents: one Manager call, nothing else.
 * @param {{goal: string, qid: string, onStart?: (stop: () => void) => void}} p
 */
export async function previewPlan({ goal, qid, onStart }) {
  if (state.streaming) return { ok: false, error: "Wait for the current answer to finish, then try again." };
  const controller = new AbortController();
  setStreaming(true, () => controller.abort());
  onStart?.(() => controller.abort());
  try {
    return await planCall({ goal, qid, signal: controller.signal, category: categorize(goal) });
  } finally {
    setStreaming(false);
    emit("costs");
  }
}

/**
 * Team board Send: the question is already in the chat. Ask the Manager for a plan.
 * @param {{pulledAgentIds?: string[]}} [opts]  agents pulled into the Team before Send
 */
export async function startTeam(chat, userIndex, { pulledAgentIds = [] } = {}) {
  const question = chat.messages[userIndex];
  const managerModelId = managerModelFor();
  const msg = {
    id: newId(),
    role: "assistant",
    kind: "orchestration",
    goal: question?.content ?? "",
    qid: newId(),
    managerModelId,
    modelId: managerModelId, // so Review and the Usage export find the answer like any other
    status: "planning",
    steps: [],
    ...(pulledAgentIds.length ? { pulledAgentIds: [...pulledAgentIds] } : {}),
    content: "",
    at: new Date().toISOString(),
  };
  chat.messages.push(msg);
  chat.updatedAt = msg.at;
  await planInto(chat, msg);
}

/** Get a plan for a Team message (first time, or "Try again"). */
async function planInto(chat, msg) {
  if (state.streaming) return announce("Wait for the current answer to finish first.");
  hideBanner();
  const question = questionOf(chat, msg);
  msg.callLog ??= legacyCalls(msg); // earlier calls stay counted after a Re-plan
  Object.assign(msg, resetForReplan(), { managerModelId: managerModelFor() }); // a new plan also gets its own feedback loop
  msg.modelId = msg.managerModelId;
  await saveChats();
  const controller = new AbortController();
  let result = { ok: false, error: "Planning didn't finish. Try again." };
  // Everything after "streaming" turns on sits inside try/finally, so it always turns off again.
  liveId = msg.id;
  setStreaming(true, () => controller.abort());
  try {
    draw(chat, msg, true);
    announce(statusLine({ type: "plan-start", modelId: msg.managerModelId }, modelLabel, agentName));
    result = await planCall({ goal: goalForPlanning(msg.goal, question), qid: msg.qid, signal: controller.signal, category: question?.category, pulledAgentIds: msg.pulledAgentIds });
  } finally {
    liveId = null;
    setStreaming(false);
  }
  emit("costs"); // the planning call is in the Usage log now; the ticker updates
  recordCall(msg, "plan", result.stats);
  if (result.stats) msg.planStats = result.stats;
  msg.managerModelId = result.managerModelId ?? msg.managerModelId;
  msg.modelId = msg.managerModelId;
  if (result.ok) {
    Object.assign(msg, { status: "planned", steps: toMessageSteps(result.steps), notes: result.notes });
    announce(statusLine({ type: "plan-ready" }));
  } else if (result.stopped) {
    msg.status = "cancelled";
  } else {
    Object.assign(msg, { status: "failed", planError: result.error });
    announce(result.error);
  }
  await finish(chat, msg);
  // The Reviewer's check (switch on): one more call, still part of this Send.
  if (msg.status === "planned" && state.settings.teamReviewCheck) await reviewInto(chat, msg);
  // "Show the plan first" off: run now, unless the Reviewer asked for changes (then the person decides).
  const reviewerHappy = !msg.review || msg.review.status === "agreed";
  if (msg.status === "planned" && reviewerHappy && state.settings.showTeamPlan === false) await autoRun(chat, msg);
}

// ---------------- The Reviewer's check (optional) ----------------

/**
 * The agent that checks plans: the one picked in Settings > Agents (the
 * Reviewer Agent preset by default). Null if that agent was deleted: then the
 * pickers say "Pick a Reviewer" instead of quietly using another agent.
 */
export function reviewerAgent() {
  const id = state.settings.teamReviewerId;
  return state.personas.find((p) => p.id === id && !p.manager) ?? null;
}

/** The Reviewer's model: its own if it can answer, else the Manager's. */
export function reviewerModelFor(managerModelId = managerModelFor()) {
  return agentModelId(reviewerAgent(), usableModels()) ?? managerModelId;
}

/** Is the Reviewer using the Manager's model (it has no usable model of its own)? */
export function reviewerUsesManagerModel() {
  return !agentModelId(reviewerAgent(), usableModels());
}

/**
 * Ask the Reviewer to check a plan (after Send, or "Try again" on the check).
 * The plan stays as it is; the person then picks what to run.
 */
async function reviewInto(chat, msg) {
  if (state.streaming) return announce("Wait for the current answer to finish first.");
  const agent = reviewerAgent();
  if (!agent) {
    msg.review = { status: "failed", error: "No Reviewer is picked. Pick one in the Team card or Settings > Agents, or turn the Reviewer check off." };
    return finish(chat, msg);
  }
  const modelId = reviewerModelFor(msg.managerModelId);
  const question = questionOf(chat, msg);
  msg.callLog ??= legacyCalls(msg); // an earlier check stays counted after "Check again"
  msg.review = { status: "checking", reviewerAgentId: agent.id, modelId, summary: "", issues: [], revisedSteps: null, choice: null };
  // The agents a plan may use: the Active team plus any already in this plan.
  const planAgents = [...new Set([...teamAgents(state.personas), ...msg.steps.map((s) => state.personas.find((p) => p.id === s.agentId)).filter(Boolean)])];
  const usable = usableModels();
  const controller = new AbortController();
  liveId = msg.id;
  setStreaming(true, () => controller.abort());
  try {
    draw(chat, msg, true);
    announce(`${agentName(agent.id)} is checking the plan...`);
    const result = await send({
      modelId,
      messages: [{ role: "user", content: reviewerPrompt(msg.goal, msg.steps, planAgents, usable, priceClass) }],
      system: agent.instructions || undefined,
      signal: controller.signal,
      kind: "reviewer",
      qid: msg.qid,
      category: question?.category,
    });
    // The revised plan keeps the Reviewer's "checks", and the designated Reviewer checks the step before it.
    const review = parseReview(result.text, planAgents, usable.map((m) => m.id), msg.managerModelId, { reviewerId: state.settings.teamReviewerId });
    msg.review.stats = statsOf(result);
    if (review.ok) {
      Object.assign(msg.review, {
        status: review.verdict === "agree" ? "agreed" : "disagreed",
        summary: review.summary,
        issues: review.issues,
        revisedSteps: review.revisedSteps ? toMessageSteps(review.revisedSteps) : null,
        notes: review.notes,
      });
      announce(review.verdict === "agree" ? "The Reviewer agreed with the plan" : "The Reviewer suggested changes");
    } else {
      Object.assign(msg.review, { status: "unreadable", error: review.error });
      announce(review.error);
    }
  } catch (err) {
    Object.assign(msg.review, err.code === "ABORTED" ? { status: "stopped" } : { status: "failed", error: friendlyError(err).message });
  } finally {
    liveId = null;
    setStreaming(false);
  }
  emit("costs"); // the ticker shows the Reviewer's call right away
  recordCall(msg, "reviewer", msg.review.stats);
  await finish(chat, msg);
}

/**
 * The person's answer to a Reviewer who disagreed.
 * - "revised": use the Reviewer's plan (the Manager's is kept in originalSteps)
 * - "original": keep the Manager's plan
 * - "manual": open the plan for editing, starting from the Reviewer's plan if there is one
 * Only edits the plan; nothing runs until "Run team".
 */
async function chooseReview(chat, msg, choice) {
  const review = msg.review;
  if (!review) return;
  if ((choice === "revised" || choice === "manual") && review.revisedSteps?.length) {
    msg.originalSteps = msg.steps;
    msg.steps = review.revisedSteps.map((s) => ({ ...s }));
  }
  review.choice = choice;
  await finish(chat, msg);
  announce({ revised: "Using the Reviewer's plan", original: "Using the Manager's plan", manual: "Edit the plan, then press Run team" }[choice]);
}

/**
 * "Show the Manager's plan before running" is off: a plan that uses only AIs
 * on this PC starts right away. Anything else (paid, unknown price, or your
 * subscription plan's limits) still asks once, with the estimate.
 */
async function autoRun(chat, msg) {
  const goalTokens = planGoalTokens(msg.goal, questionOf(chat, msg)?.files); // same count as the plan card
  const opts = { loopsUsed: msg.loopsUsed ?? 0 }; // the possible re-run counts toward the confirm
  const estimate = planEstimate(msg.steps, goalTokens, msg.managerModelId, [], opts);
  if (needsConfirm(estimate)) {
    const ok = await confirmDialog({ title: "Run the Manager's plan?", message: planCostText(msg.steps, goalTokens, msg.managerModelId, opts), confirmLabel: "Run plan" });
    if (!ok) return; // the plan card stays, so it can still be edited or run
  }
  await runPlan(chat, msg);
}

// ---------------- Running the plan ----------------

/**
 * Run every step that isn't done yet, one at a time, then the Manager's final
 * answer. Also used by "Retry step" and "Retry final answer": finished steps are kept.
 */
export async function runPlan(chat, msg) {
  if (state.streaming) return announce("Wait for the current answer to finish, then run the plan.");
  const usableIds = usableModels().map((m) => m.id);
  const todo = msg.steps.filter((s) => s.status !== "done");
  const problem = todo.length ? planProblem(todo, usableIds) : msg.steps.length ? null : "Add at least one step.";
  if (problem) return showMessage(problem);
  // The Manager's model may have gone offline since planning: use the best one available now.
  if (!usableIds.includes(msg.managerModelId)) msg.managerModelId = managerModelFor();
  if (!msg.managerModelId) return showMessage("No AI model is ready for the Manager. Start Ollama or add a cloud key, then try again.");

  hideBanner();
  msg.callLog ??= legacyCalls(msg); // a stopped step's estimated cost stays counted when the run continues
  // Continue after the spending limit paused this run: allow one more limit's worth (like Projects).
  // Worked out first: rebuilding the steps below clears their limitPaused marks.
  const baseLimit = state.settings.teamRunLimit ?? DEFAULT_RUN_LIMIT;
  msg.extraLimit = nextExtraLimit(msg, baseLimit);
  msg.finalLimitPaused = false;
  // Steps added in the plan card have no id or status yet; finished steps stay as they are.
  msg.steps = msg.steps.map((s) => (s.status === "done" ? s : toMessageSteps([s])[0]));
  // Loop B: the Reviewer's check runs last, even after the plan was edited (safe to repeat).
  msg.steps = reviewerLast(msg.steps, state.settings.teamReviewerId);
  if (msg.steps.some((s) => s.loopReviewer)) msg.loop ??= { status: "none" };
  const runLimit = () => (baseLimit > 0 ? baseLimit + (msg.extraLimit ?? 0) : 0);
  Object.assign(msg, { status: "running", finalError: undefined });
  if (msg.finalStatus !== "done") Object.assign(msg, { finalStatus: undefined, content: "" }); // a stopped final answer is written again

  const question = questionOf(chat, msg);
  const attachments = attachmentsOf(question);
  const category = question?.category;
  const manager = managerAgent(state.personas);
  const controller = new AbortController();
  let block = null;
  const overLimit = () => Boolean(runLimitReached(msg.stats?.costUsd ?? 0, runLimit()));
  // Everything after "streaming" turns on sits inside try/finally, so it always turns off again.
  liveId = msg.id;
  setStreaming(true, () => controller.abort());
  try {
    await saveChats();
    block = draw(chat, msg, true);

    // 1. The steps, in order. Each sees the goal and the earlier results.
    for (let i = 0; i < msg.steps.length; i++) {
      const step = msg.steps[i];
      if (step.status === "done") continue;
      // The spending limit for one run: pause before the next paid call (Continue the run picks up here).
      const limitNote = runLimitReached(msg.stats?.costUsd ?? 0, runLimit());
      if (limitNote) {
        // limitPaused: shown as "Paused at limit" (not "Failed"); Retry continues from this step.
        Object.assign(step, { status: "failed", error: limitNote, limitPaused: true });
        msg.status = "failed";
        announce(limitNote);
        return; // the "finally" part below still runs and saves
      }
      // A checking step reviews an earlier, finished step (and ends with a VERDICT line).
      const j = checkTargetIndex(msg.steps, i);
      const target = j >= 0 && msg.steps[j].status === "done" ? msg.steps[j] : null;
      const loopCheck = Boolean(step.loopReviewer) && !target; // loop B: the Reviewer checks everyone's work
      step.status = "running";
      step.limitPaused = false;
      block = draw(chat, msg, true);
      announce(statusLine({ type: "step-start", step }, modelLabel, agentName));
      const outputEl = block?.outputs[i];
      const stream = outputEl ? createStream({ bodyEl: outputEl }) : null; // folded away unless opened
      let partial = "";
      let thinking = "";
      try {
        const agent = state.personas.find((p) => p.id === step.agentId);
        // The Brain: notes matching the goal and this step's task, and a record of what this agent was sent.
        const task = promptFor(step, i, target);
        // Checking steps answer with a VERDICT line, so only the working steps may suggest Brain changes.
        const sent = attachmentsForStep(attachments, step, i); // only the steps that need the files and pictures get them
        const brain = await brainFor(msg.goal, step, agent, task, sent, { suggest: !target && !step.loopReviewer });
        step.saw = brain.saw;
        const result = await send({
          modelId: step.modelId,
          messages: [{ role: "user", content: task, ...sent }],
          system: brain.system,
          onToken: (t) => {
            partial += t;
            stream?.push(t);
            block?.onStepText?.(i, partial); // the Board's one-line activity
          },
          onThinking: (t) => (thinking += t),
          signal: controller.signal,
          kind: "agent",
          qid: msg.qid,
          category,
        });
        const output = await withSuggestions(brain, result.text, step, chat, msg);
        stream?.finish(output);
        Object.assign(step, { status: "done", output, thinking: result.thinking || thinking || undefined, stats: statsOf(result) });
        recordCall(msg, "agent", step.stats);
        // Save after every finished step, so closing the app mid-run keeps the work (and what it cost).
        await saveChats();
        emit("costs");
        announce(statusLine({ type: "step-done", step, stats: step.stats }, modelLabel, agentName));
        if (loopCheck) {
          const carryOn = await loopB(i, result.text);
          if (!carryOn) return; // stopped during the fix or the re-check (the "finally" part below still runs)
        } else if (target) {
          // The feedback loop: on REVISE, the checked step runs once more (at most MAX_LOOPS per run).
          const v = parseVerdict(result.text);
          Object.assign(step, { verdict: v.verdict, reviewNotes: v.notes || undefined, verdictNote: v.unreadable ? "No VERDICT line, so this counts as agree." : undefined });
          if (v.verdict === "revise" && (msg.loopsUsed ?? 0) < MAX_LOOPS && overLimit()) {
            step.verdictNote = LIMIT_SKIP_NOTE; // asked for a revision, but the run reached its spending limit
          } else if (v.verdict === "revise" && (msg.loopsUsed ?? 0) < MAX_LOOPS) {
            msg.loopsUsed = (msg.loopsUsed ?? 0) + 1;
            const carryOn = await reviseStep(j, v.notes, step);
            if (!carryOn) return; // stopped during the re-run (the "finally" part below still runs)
          }
        }
      } catch (err) {
        stream?.fail();
        emit("costs"); // a stopped paid step still records an estimated cost
        step.output = withoutSuggestions(partial) || undefined; // a cut-off suggestion is dropped, never queued
        step.thinking = thinking || undefined;
        if (err.code === "ABORTED") {
          // Stop: keep what this agent wrote; the steps after it are skipped.
          step.status = "stopped";
          if (err.estimatedCostUsd) step.stats = { ms: 0, inputTokens: 0, outputTokens: 0, costUsd: err.estimatedCostUsd, estimated: true };
          recordCall(msg, "agent", step.stats); // paid APIs charge for what was written before Stop
          for (const later of msg.steps.slice(i + 1)) later.status = "skipped";
          msg.status = "stopped";
          announce(statusLine({ type: "stopped" }));
        } else {
          step.status = "failed";
          step.error = friendlyError(err).message;
          msg.status = "failed";
          announce(statusLine({ type: "step-failed", step, error: step.error }, modelLabel, agentName));
        }
        return; // the "finally" part below still runs
      }
    }

    // 2. The Manager combines everything into the final answer, shown below the rows.
    // The limit also covers the Manager's final answer.
    const finalNote = runLimitReached(msg.stats?.costUsd ?? 0, runLimit());
    if (finalNote) {
      Object.assign(msg, { status: "failed", finalStatus: "failed", finalError: finalNote, finalLimitPaused: true }); // shown as paused, with Continue
      announce(finalNote);
      return;
    }
    await finalAnswer();
  } finally {
    // The footer shows the whole team's time, tokens and cost: every call in msg.callLog.
    recordCall(msg, "none", undefined); // only refreshes msg.stats
    chat.updatedAt = new Date().toISOString();
    liveId = null;
    setStreaming(false);
    await finish(chat, msg);
  }

  /** What a step is asked: its task, a v0.99.6 check of one step, or the loop Reviewer's check of everyone. */
  function promptFor(step, i, target) {
    const earlier = msg.steps.slice(0, i);
    if (target) return checkPrompt(msg.goal, step, target, earlier, agentName);
    if (step.loopReviewer) return loopCheckPrompt(msg.goal, step, earlier, agentName);
    return stepPrompt(msg.goal, step, earlier, agentName);
  }

  /**
   * Loop B (v0.99.8), after the Reviewer's check (step i):
   *   PASS (or no readable verdict) -> on to the Manager.
   *   FIX <agent> -> that agent re-runs ONCE with the notes, the Reviewer checks
   *   ONCE more, then on to the Manager whatever the second verdict says.
   * Both extra calls were in the "up to" cost shown before Run.
   * msg.loop.status: "passed" | "fixing" (only while the fix runs) | "fixed" (the re-check passed) |
   * "fixed-not-passed" (still notes, or the fix/re-check failed) | "stopped" (Stop during the fix or re-check).
   * @returns {Promise<boolean>} false if Stop was pressed (the run ends there)
   */
  async function loopB(i, text) {
    const reviewer = msg.steps[i];
    const v = parseVerdict(text);
    const wantsFix = v.verdict === "fix" || v.verdict === "revise";
    const j = wantsFix ? loopTargetIndex(v.targetName, msg.steps.slice(0, i), agentName) : -1;
    let note;
    if (v.unreadable) note = "No VERDICT line, so this counts as PASS.";
    else if (wantsFix && j < 0) note = v.targetName ? `The Reviewer asked to fix "${v.targetName}", who isn't on this team, so this counts as PASS.` : "The Reviewer asked for a fix without naming an agent, so this counts as PASS.";
    // No fix round once the run has reached its spending limit (the Manager still writes the answer if allowed).
    const blockedByLimit = wantsFix && j >= 0 && (msg.loopsUsed ?? 0) < MAX_LOOPS && overLimit();
    if (blockedByLimit) note = LIMIT_SKIP_NOTE; // never shown as a plain pass
    const fixing = wantsFix && j >= 0 && (msg.loopsUsed ?? 0) < MAX_LOOPS && !blockedByLimit;
    Object.assign(reviewer, { verdict: fixing ? "fix" : "pass", reviewNotes: v.notes || undefined, verdictNote: note });
    if (!fixing) {
      msg.loop = { status: "passed" };
      return true;
    }
    // 1. The fix: the named agent re-runs once (reviseStep keeps its first version).
    const target = msg.steps[j];
    msg.loopsUsed = (msg.loopsUsed ?? 0) + 1;
    msg.loop = { status: "fixing", fixedStepId: target.id };
    announce(`${agentTitle(agentName(reviewer.agentId))} asked ${agentTitle(agentName(target.agentId))} for a fix`);
    if (!(await reviseStep(j, v.notes, reviewer))) {
      msg.loop = { status: "stopped", fixedStepId: target.id }; // Stop during the fix: not "fixing" any more
      return false;
    }
    if (target.reviseError) {
      msg.loop = { status: "fixed-not-passed", fixedStepId: target.id };
      return true; // the first version is kept; the Manager writes the answer from it
    }
    // 2. The Reviewer's one re-check of the fixed work (skipped if the fix used up the spending limit).
    if (overLimit()) {
      Object.assign(reviewer, { verdictNote: "The fix was made, but the run reached its spending limit, so the Reviewer didn't check it again." });
      msg.loop = { status: "fixed-not-passed", fixedStepId: target.id };
      return true;
    }
    reviewer.firstCheck = { output: reviewer.output, notes: reviewer.reviewNotes, targetName: v.targetName, stats: reviewer.stats };
    reviewer.status = "running";
    block = draw(chat, msg, true);
    announce(`${agentTitle(agentName(reviewer.agentId))} checks the fix...`);
    const stream = block?.outputs[i] ? createStream({ bodyEl: block.outputs[i] }) : null;
    let partial = "";
    try {
      const agent = state.personas.find((p) => p.id === reviewer.agentId);
      const task = loopCheckPrompt(msg.goal, reviewer, msg.steps.slice(0, i), agentName);
      const sent = attachmentsForStep(attachments, reviewer, i);
      const brain = await brainFor(msg.goal, reviewer, agent, task, sent);
      reviewer.saw = brain.saw;
      const result = await send({
        modelId: reviewer.modelId,
        messages: [{ role: "user", content: task, ...sent }],
        system: brain.system,
        onToken: (t) => {
          partial += t;
          stream?.push(t);
          block?.onStepText?.(i, partial);
        },
        signal: controller.signal,
        kind: "agent",
        qid: msg.qid,
        category,
      });
      stream?.finish(result.text);
      const stats = statsOf(result);
      recordCall(msg, "agent", stats); // the loop's second extra call
      const second = parseVerdict(result.text);
      const passed = second.verdict !== "fix" && second.verdict !== "revise";
      Object.assign(reviewer, {
        status: "done",
        output: result.text,
        verdict: passed ? "pass" : "fix",
        reviewNotes: second.notes || undefined,
        verdictNote: passed ? undefined : "Still asked for a fix after one round; the Manager writes the answer now.",
      });
      msg.loop = { status: passed ? "fixed" : "fixed-not-passed", fixedStepId: target.id, recheckStats: stats };
      await saveChats();
      emit("costs");
      announce(passed ? "The fix passed the Reviewer's check" : "The Reviewer still had notes; the Manager writes the answer now");
      return true;
    } catch (err) {
      stream?.fail();
      emit("costs");
      // Keep the first check. There's no second check, so firstCheck goes (else the final
      // answer and the card would call the first check "the second check").
      Object.assign(reviewer, { status: "done", output: reviewer.firstCheck.output, firstCheck: undefined });
      msg.loop = { status: err.code === "ABORTED" ? "stopped" : "fixed-not-passed", fixedStepId: target.id };
      if (err.code === "ABORTED") {
        if (err.estimatedCostUsd) recordCall(msg, "agent", { ms: 0, inputTokens: 0, outputTokens: 0, costUsd: err.estimatedCostUsd, estimated: true });
        msg.status = "stopped";
        announce(statusLine({ type: "stopped" }));
        return false;
      }
      reviewer.recheckError = friendlyError(err).message;
      announce(`The re-check didn't work (${reviewer.recheckError}). The Manager writes the answer now.`);
      return true;
    }
  }

  /**
   * Send a checked step back once with the reviewer's notes. Its first version
   * is kept as previousOutput; the steps after the check use the new version.
   * @returns {Promise<boolean>} false if Stop was pressed (the run ends there)
   */
  async function reviseStep(j, notes, checker) {
    const target = msg.steps[j];
    const agent = state.personas.find((p) => p.id === target.agentId);
    target.previousOutput = target.output;
    target.status = "revising";
    block = draw(chat, msg, true);
    announce(statusLine({ type: "step-revising", step: target }, modelLabel, agentName));
    const outputEl = block?.outputs[j];
    const stream = outputEl ? createStream({ bodyEl: outputEl }) : null;
    let partial = "";
    try {
      const task = revisionPrompt(msg.goal, target, notes, msg.steps.slice(0, j), agentName, agentTitle(agentName(checker.agentId)));
      const sent = attachmentsForStep(attachments, target, j);
      const brain = await brainFor(msg.goal, target, agent, task, sent, { suggest: true });
      target.saw = brain.saw; // "What it saw" now shows this new version's input
      const result = await send({
        modelId: target.modelId,
        messages: [{ role: "user", content: task, ...sent }],
        system: brain.system,
        onToken: (t) => {
          partial += t;
          stream?.push(t);
          block?.onStepText?.(j, partial);
        },
        signal: controller.signal,
        kind: "agent",
        qid: msg.qid,
        category,
      });
      const output = await withSuggestions(brain, result.text, target, chat, msg);
      stream?.finish(output);
      const stats = statsOf(result);
      Object.assign(target, { status: "done", output, revisedAfterReview: true, revisionStats: stats });
      recordCall(msg, "agent", stats); // the loop's one extra call, in the Usage log and the footer
      await saveChats();
      emit("costs");
      announce(`${agentTitle(agentName(target.agentId))} revised its work after review`);
      return true;
    } catch (err) {
      stream?.fail();
      emit("costs");
      // Keep the first version either way.
      Object.assign(target, { status: "done", output: target.previousOutput });
      if (err.code === "ABORTED") {
        if (err.estimatedCostUsd) recordCall(msg, "agent", { ms: 0, inputTokens: 0, outputTokens: 0, costUsd: err.estimatedCostUsd, estimated: true });
        const at = msg.steps.indexOf(checker);
        for (const later of msg.steps.slice(at + 1)) later.status = "skipped";
        msg.status = "stopped";
        announce(statusLine({ type: "stopped" }));
        return false;
      }
      target.reviseError = friendlyError(err).message;
      announce(`The re-run didn't work (${target.reviseError}). The first version is kept.`);
      return true;
    }
  }

  /** The Manager combines everything into the final answer. */
  async function finalAnswer() {
    msg.finalStatus = "running";
    block = draw(chat, msg, true);
    announce(statusLine({ type: "final-start" }));
    const stream = block ? createStream({ bodyEl: block.answerEl, scroller: ctx.scroller }) : null;
    let partial = "";
    try {
      const result = await send({
        modelId: msg.managerModelId,
        messages: [{ role: "user", content: finalPrompt(msg.goal, msg.steps, agentName) }],
        system: manager?.instructions || undefined,
        onToken: (t) => {
          partial += t;
          stream?.push(t);
        },
        signal: controller.signal,
        kind: "manager",
        qid: msg.qid,
        category,
      });
      stream?.finish(result.text);
      Object.assign(msg, { content: result.text, finalStats: statsOf(result), finalStatus: "done", status: "done" });
      recordCall(msg, "final", msg.finalStats);
      emit("costs"); // the ticker shows the new spend right away
      announce("Team answer finished");
    } catch (err) {
      stream?.fail();
      if (err.code === "ABORTED") {
        Object.assign(msg, { content: partial, finalStatus: "stopped", status: "stopped" });
        if (err.estimatedCostUsd) msg.finalStats = { ms: 0, inputTokens: 0, outputTokens: 0, costUsd: err.estimatedCostUsd, estimated: true };
        recordCall(msg, "final", err.estimatedCostUsd ? msg.finalStats : undefined);
      } else {
        Object.assign(msg, { finalStatus: "failed", finalError: friendlyError(err).message, status: "failed" });
        announce(statusLine({ type: "final-failed", error: msg.finalError }));
      }
    }
  }
}

// ---------------- Buttons ----------------

/** What the plan card's and status rows' buttons do, for messages in this chat. */
export function teamActions(chat) {
  return {
    run: (msg) => runPlan(chat, msg),
    cancel: async (msg) => {
      msg.status = "cancelled";
      await finish(chat, msg);
      announce("Plan cancelled");
    },
    replan: (msg) => planInto(chat, msg), // "Try again", and "Re-plan with these agents" (msg.pulledAgentIds set first)
    recheck: (msg) => reviewInto(chat, msg), // the Reviewer's check again
    choose: (msg, choice) => chooseReview(chat, msg, choice), // after the Reviewer disagreed
    writeOwn: async (msg) => {
      const agent = teamAgents(state.personas)[0];
      if (!agent) return showMessage("No agents are Active on the team. Open Agents in the sidebar and turn on at least one agent.");
      const modelId = agentModelId(agent, usableModels()) ?? managerModelFor();
      Object.assign(msg, { status: "planned", planError: undefined, steps: toMessageSteps([{ agentId: agent.id, modelId, task: "" }]) });
      await finish(chat, msg);
      ctx?.readingEl.querySelector(`[data-msg-id="${msg.id}"] .orch-task`)?.focus();
    },
  };
}

/**
 * "Run Workflow" in Settings > Agents: put the goal and the checked plan in a
 * new Team chat (or the open one, if it's a Team chat) and run it as a board
 * in Chat. The plan's cost was shown on the card before this button was pressed.
 */
export async function runWorkflow({ goal, steps, notes, managerModelId, qid, planStats, intoCurrent }) {
  if (state.streaming) return showMessage("Wait for the current answer to finish, then run the workflow.");
  const at = new Date().toISOString();
  let chat = intoCurrent && activeChat()?.team ? activeChat() : null;
  if (!chat) {
    chat = createChat({ modelId: managerModelId });
    chat.team = true; // opens on the board in Chat
    chat.title = titleFromPrompt(goal);
    for (const c of state.chats) delete c.messages; // keep only the open chat's messages in memory
    state.chats.push(chat);
    state.activeChatId = chat.id;
  }
  chat.messages.push({ id: newId(), role: "user", content: goal, category: categorize(goal), at });
  const msg = {
    id: newId(),
    role: "assistant",
    kind: "orchestration",
    goal,
    qid: qid ?? newId(), // the same question id as the preview's planning call
    managerModelId,
    modelId: managerModelId,
    status: "planned",
    steps: toMessageSteps(steps),
    notes,
    planStats: planStats ?? undefined,
    content: "",
    at,
  };
  chat.messages.push(msg);
  chat.updatedAt = at;
  await saveChats();
  setMode("chat");
  emit("activeChat"); // draws the chat's board with the plan
  await runPlan(chat, msg);
}
