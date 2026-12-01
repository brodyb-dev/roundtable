// workspace/failureCoach.js – "Explain this failure" and lessons from hard tasks. Pure (no screen, no AI),
// so it's tested on its own.
//
// 1. Explain this failure (owner note docs/next-time/2026-11-30-failure-review-prompt-tips.md, Mockup 4):
//    when a task is stuck, waits on the person or hit an error, a button opens a normal Chat linked to the
//    project. Its first message is a SHORT packet (the goal, the task's done checks, the Reviewer's verdict
//    each round, the Builder's last note) plus what Roundtable's seats can and can't do, so a rewritten
//    prompt works when it's tried again. Short on purpose: a small free model on this PC reads it fast.
//    Nothing runs by itself; the person presses the button (cheaper and predictable).
// 2. Lessons: when a task passes only after the Reviewer sent it back (or it gets stuck), the app drafts a
//    one-paragraph lesson from what the Reviewer said. The person may send it to Brain suggestions with one
//    click; it's saved only when they approve it there (the AI never changes the Brain without an OK).

import { shorten } from "../orchestrator.js";

/** About how much failure detail goes to the coach (characters), so an 8B local model handles it quickly. */
export const PACKET_CHARS = 1500;

/** What Roundtable's seats can really do. Without it, a coach suggests "fetch live prices", which fails again. */
export const COACH_CAPABILITIES = `What Roundtable's AI team can and can't do (suggest only prompts that work within this):
- Seats read and write files inside the project folder only. They can't browse the web, log in to sites, send email or see live data, unless the person has connected a tool server (Settings > Tools) for it.
- A Reviewer checks each task against its done checks by reading the project's files, so good checks name a file and something that can be seen in it.
- Deleting files, running programs and installing anything wait for the person's Approve click.`;

/** Pure: does this run show "Explain this failure"? (Stuck, waiting on the person, or an error; not a Stop or the spending limit.) */
export function canExplain(run) {
  if (!run) return false;
  return run.status === "stuck" || (run.status === "paused" && ["needs-you", "error"].includes(run.pausedFor));
}

/** Pure: the task the run stopped on, or null. */
export function failedTask(run) {
  return run?.plan?.tasks?.[run.taskIndex] ?? null;
}

/**
 * Pure: the short failure packet (goal, task, done checks, each round's verdict, the Builder's last note).
 * @returns {string}
 */
export function failurePacket(project, task, { max = PACKET_CHARS } = {}) {
  const run = project?.run ?? {};
  const why = run.status === "stuck" ? `It still failed after ${run.cap ?? 3} rounds.` : run.pausedFor === "needs-you" ? "The team stopped and is waiting on the person." : run.pausedFor === "error" ? "An error stopped the run." : "It stopped.";
  const msgs = project?.messages ?? [];
  const reviews = task ? msgs.filter((m) => m.kind === "review" && m.task === task.n) : [];
  const rounds = reviews.map((m) => {
    const fails = (m.checks ?? []).filter((c) => !c.pass).map((c) => `${shorten(c.check, 80)}${c.why ? ` (${shorten(c.why, 100)})` : ""}`);
    return `- Round ${m.round ?? "?"}: ${fails.length ? `failed: ${fails.join("; ")}` : "passed"}`;
  });
  const lastWork = task ? [...msgs].reverse().find((m) => m.kind === "work" && m.task === task.n) : null;
  const handoff = task ? (run.results ?? []).find((r) => r.n === task.n)?.handoff : "";
  const lastStop = [...msgs].reverse().find((m) => m.from === "app" && ["stuck", "error"].includes(m.kind));
  const parts = [
    `Project: ${project?.name ?? "(no name)"}`,
    `Goal: ${shorten(project?.goal || "(not written)", 300)}`,
    task ? `Task ${task.n}: ${task.title}` : "",
    task?.checks?.length ? `Done checks:\n${task.checks.map((c, i) => `${i + 1}. ${shorten(c, 140)}`).join("\n")}` : "",
    `What happened: ${why}`,
    rounds.length ? `Reviewer verdicts:\n${rounds.slice(-3).join("\n")}` : "",
    handoff || lastWork ? `The worker's last note: ${shorten(handoff || lastWork.text, 300)}` : "",
    lastStop ? `Roundtable said: ${shorten(lastStop.text, 300)}` : "",
  ].filter(Boolean);
  // Keep the start (goal, task, checks) and drop from the end if it's still too long.
  let text = parts.join("\n");
  while (text.length > max && parts.length > 3) parts.splice(parts.length - 1, 1), (text = parts.join("\n"));
  return text.slice(0, max);
}

/** Pure: the first message of the failure chat: what to do, what Roundtable can do, then the packet. */
export function coachMessage(project, task) {
  return `Please explain why this Roundtable task failed and how I should ask next time.

Answer in three short parts, in plain words for someone who isn't technical:
## Why it failed
## Tips for next time
## Suggested prompt
(one rewritten goal I can copy, as a quote: lines starting with "> ")
The suggested prompt must work within the limits below: if the goal needs the web, email, logins or live data, replace that part with something the team can do with files (sample data, a CSV file I add, a report or reminder file), and say so in the tips.

${COACH_CAPABILITIES}

${failurePacket(project, task)}`;
}

/** Pure: follow-up prompt when the person discusses a failure inline inside the project's Output thread. */
export function coachFollowUpPrompt(project, task, history = [], question = "") {
  const convo = history
    .slice(-6)
    .map((m) => `${m.from === "you" ? "Person" : "Failure Coach"}: ${shorten(m.text ?? "", 900)}`)
    .join("\n\n");
  return `You are helping the person troubleshoot a stuck task inside their Roundtable project (stay concise and plain-English; suggest only fixes Roundtable's team can actually perform).

${COACH_CAPABILITIES}

${failurePacket(project, task)}
${convo ? `\nFailure discussion so far:\n${convo}\n` : ""}
The person asks: ${String(question ?? "").trim()}`;
}

/** Pure: the chat's title ("Failure review: Stock dashboard (task 1)"). */
export function coachTitle(project, task) {
  return shorten(`Failure review: ${project?.name ?? "project"}${task ? ` (task ${task.n})` : ""}`, 60);
}

/**
 * Pure: which AI explains it. The person's choice if it's ready; else the first free model on this PC
 * (Ollama); else DeepSeek (cheap; it still goes through the spending check); else null.
 * @param {{id, kind, provider?}[]} usable  the ready models
 */
export function pickCoachModel(usable = [], preferred = null) {
  if (preferred && usable.some((m) => m.id === preferred)) return preferred;
  const local = usable.find((m) => m.kind === "local");
  if (local) return local.id;
  const deep = usable.find((m) => m.id === "deepseek-chat") ?? usable.find((m) => /^deepseek/i.test(m.id));
  return deep?.id ?? null;
}

/** Pure: the "Suggested prompt" from a coach's answer (its "> " quote lines up to the next ## heading), or "". */
export function suggestedPrompt(answer) {
  const text = String(answer ?? "");
  const at = text.search(/suggested prompt/i);
  let from = at >= 0 ? text.slice(at) : text;
  if (at >= 0) {
    const nl = from.indexOf("\n");
    from = nl >= 0 ? from.slice(nl + 1) : "";
    const nextHeading = from.search(/^##\s/m);
    if (nextHeading >= 0) from = from.slice(0, nextHeading);
  }
  const quoted = from.split(/\r?\n/).filter((l) => /^\s*>/.test(l)).map((l) => l.replace(/^\s*>\s?/, "").trimEnd());
  return quoted.join("\n").trim();
}

/** Pure: format a string safely as a single-line YAML frontmatter value (quoted when it has special chars). */
function yamlScalar(value) {
  const s = String(value ?? "").replace(/\r?\n/g, " ").trim();
  if (!s) return '""';
  if (/[:#"'\\[\]{},&*?|>!%@`]|^[-?]\s/.test(s)) return JSON.stringify(s);
  return s;
}

// ---------- Lessons from a hard task ----------

/**
 * Pure: a lesson draft from what went wrong in a task, or null when there's nothing to learn
 * (it passed first time). outcome: "passed" (after a fix round) or "stuck".
 * @returns {{ learning: {file, text}, correction: {file, text}, summary: string } | null}
 */
export function lessonDraft(task, { project = "", date = "", outcome = "passed", firstFeedback = "" } = {}) {
  const what = String(firstFeedback || task?.feedback || "").trim();
  if (!task || !what) return null;
  const rounds = Number(task.round) || 0;
  const slug = String(task.title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "task";
  const lines = what.split("\n").map((l) => l.replace(/^-\s*/, "").trim()).filter(Boolean).slice(0, 4);
  const summary = outcome === "passed" ? `Task ${task.n} passed only after the Reviewer sent it back (${rounds} ${rounds === 1 ? "round" : "rounds"}).` : `Task ${task.n} got stuck after ${rounds} ${rounds === 1 ? "round" : "rounds"}.`;
  const body = `${outcome === "passed" ? "What the Reviewer caught first" : "What kept failing"} in "${shorten(task.title, 100)}":\n${lines.map((l) => `- ${shorten(l, 200)}`).join("\n")}\nNext time: check these before handing the work to the Reviewer.`;
  const cleanProject = String(project ?? "").replace(/\r?\n/g, " ").trim();
  return {
    summary,
    learning: { file: `learnings/${slug}.md`, text: `---\nlearned_by: Roundtable (from a review)\nproject: ${yamlScalar(project)}\ndate: ${date}\ntags: [lesson]\n---\n\n# Lesson: ${shorten(task.title, 80)}\n\n${body}\n` },
    correction: { file: "corrections.md", text: `\n- ${date} (${cleanProject}): ${lines.map((l) => shorten(l, 160)).join("; ")}. Check this before handing work to the Reviewer.\n` },
  };
}
