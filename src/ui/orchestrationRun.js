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
// only when the person presses Send in Team mode (or "Preview plan"), and
// the steps run only after "Run plan" (or one confirm, see autoRun).

import { announce } from "./dom.js";
import { state, usableModels, setStreaming, saveChats, emit, activeChat, setMode } from "../state.js";
import { send, modelLabel } from "../lib/providers/index.js";
import { friendlyError } from "../lib/errors.js";
import { newId, createChat, titleFromPrompt } from "../lib/chats.js";
import { categorize } from "../lib/categories.js";
import { managerAgent, teamAgents, agentModelId } from "../lib/personas.js";
import { managerPrompt, parsePlan, stepPrompt, finalPrompt, statusLine, needsConfirm, planGoalTokens, recordCall, legacyCalls } from "../lib/orchestrator.js";
import { checkPrompt, parseVerdict, revisionPrompt, checkTargetIndex, MAX_LOOPS, agentTitle } from "../lib/orchestrator.js";
import { agentName, managerModelFor, planEstimate, planCostText, toMessageSteps, planProblem } from "./orchestrationView.js";
import { reviewerPrompt, parseReview } from "../lib/planReview.js";
import { priceClass } from "./teamDock.js";
import { createStream } from "./streamView.js";
import { showMessage, hideBanner } from "./banner.js";
import { confirmDialog } from "./focus.js";

let ctx = null; // { readingEl, scroller, renderChat, drawTeamBlock } from teamView.js (the Team tab)
let liveId = null; // the Team message being planned or run right now

/** Is this Team message being planned or run right now? (A full redraw then still shows it as running.) */
export function isLiveTeamMessage(msgId) {
  return msgId === liveId;
}

/** Called once by teamView.js with what the Agent desk needs to draw into the Team tab. */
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

/** `{ images, files }` of the question, sent along with every step. */
function attachmentsOf(question) {
  return {
    ...(question?.images?.length ? { images: question.images } : {}),
    ...(question?.files?.length ? { files: question.files } : {}),
  };
}

/** The goal as the Manager sees it: the question, plus the names of any attached files. */
function goalForPlanning(goal, question) {
  const names = [...(question?.files ?? []), ...(question?.images ?? [])].map((f) => f.name);
  return names.length ? `${goal}\n\n(The person attached: ${names.join(", ")}. Each agent gets these too.)` : goal;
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
      messages: [{ role: "user", content: managerPrompt(goal, team, usable, { mustInclude: pulled }) }],
      system: manager?.instructions || undefined,
      signal,
      kind: "manager",
      qid,
      category,
    });
    // A step by the designated Reviewer checks the step before it, unless the Manager said otherwise.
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
 * Team tab Send: the question is already in the chat. Ask the Manager for a plan.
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
  Object.assign(msg, { status: "planning", steps: [], notes: undefined, planError: undefined, review: undefined, originalSteps: undefined, managerModelId: managerModelFor() });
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
  // Steps added in the plan card have no id or status yet; finished steps stay as they are.
  msg.steps = msg.steps.map((s) => (s.status === "done" ? s : toMessageSteps([s])[0]));
  Object.assign(msg, { status: "running", finalError: undefined });
  if (msg.finalStatus !== "done") Object.assign(msg, { finalStatus: undefined, content: "" }); // a stopped final answer is written again

  const question = questionOf(chat, msg);
  const attachments = attachmentsOf(question);
  const category = question?.category;
  const manager = managerAgent(state.personas);
  const controller = new AbortController();
  let block = null;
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
      // A checking step reviews an earlier, finished step (and ends with a VERDICT line).
      const j = checkTargetIndex(msg.steps, i);
      const target = j >= 0 && msg.steps[j].status === "done" ? msg.steps[j] : null;
      step.status = "running";
      block = draw(chat, msg, true);
      announce(statusLine({ type: "step-start", step }, modelLabel, agentName));
      const outputEl = block?.outputs[i];
      const stream = outputEl ? createStream({ bodyEl: outputEl }) : null; // folded away unless opened
      let partial = "";
      let thinking = "";
      try {
        const agent = state.personas.find((p) => p.id === step.agentId);
        const result = await send({
          modelId: step.modelId,
          messages: [{ role: "user", content: target ? checkPrompt(msg.goal, step, target, msg.steps.slice(0, i), agentName) : stepPrompt(msg.goal, step, msg.steps.slice(0, i), agentName), ...attachments }],
          system: agent?.instructions || undefined,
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
        stream?.finish(result.text);
        Object.assign(step, { status: "done", output: result.text, thinking: result.thinking || thinking || undefined, stats: statsOf(result) });
        recordCall(msg, "agent", step.stats);
        // Save after every finished step, so closing the app mid-run keeps the work (and what it cost).
        await saveChats();
        emit("costs");
        announce(statusLine({ type: "step-done", step, stats: step.stats }, modelLabel, agentName));
        if (target) {
          // The feedback loop: on REVISE, the checked step runs once more (at most MAX_LOOPS per run).
          const v = parseVerdict(result.text);
          Object.assign(step, { verdict: v.verdict, reviewNotes: v.notes || undefined, verdictNote: v.unreadable ? "No VERDICT line, so this counts as agree." : undefined });
          if (v.verdict === "revise" && (msg.loopsUsed ?? 0) < MAX_LOOPS) {
            msg.loopsUsed = (msg.loopsUsed ?? 0) + 1;
            const carryOn = await reviseStep(j, v.notes, step);
            if (!carryOn) return; // stopped during the re-run (the "finally" part below still runs)
          }
        }
      } catch (err) {
        stream?.fail();
        emit("costs"); // a stopped paid step still records an estimated cost
        step.output = partial || undefined;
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
    await finalAnswer();
  } finally {
    // The footer shows the whole team's time, tokens and cost: every call in msg.callLog.
    recordCall(msg, "none", undefined); // only refreshes msg.stats
    chat.updatedAt = new Date().toISOString();
    liveId = null;
    setStreaming(false);
    await finish(chat, msg);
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
      const result = await send({
        modelId: target.modelId,
        messages: [{ role: "user", content: revisionPrompt(msg.goal, target, notes, msg.steps.slice(0, j), agentName, agentTitle(agentName(checker.agentId))), ...attachments }],
        system: agent?.instructions || undefined,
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
      stream?.finish(result.text);
      const stats = statsOf(result);
      Object.assign(target, { status: "done", output: result.text, revisedAfterReview: true, revisionStats: stats });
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
 * new Team chat (or the open one, if it's a Team chat) and run it in the Team
 * tab. The plan's cost was shown on the card before this button was pressed.
 */
export async function runWorkflow({ goal, steps, notes, managerModelId, qid, planStats, intoCurrent }) {
  if (state.streaming) return showMessage("Wait for the current answer to finish, then run the workflow.");
  const at = new Date().toISOString();
  let chat = intoCurrent && activeChat()?.team ? activeChat() : null;
  if (!chat) {
    chat = createChat({ modelId: managerModelId });
    chat.team = true; // opens in the Team tab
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
  setMode("team");
  emit("activeChat"); // draws the Team tab with the plan
  await runPlan(chat, msg);
}
