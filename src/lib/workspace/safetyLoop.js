// workspace/safetyLoop.js – Safety-Loop Circuit Breakers, Run Audit Log (F5), and
// deterministic post-run change summaries (U4). Pure logic only (no DOM, no AI), tested in tests/.

import { shorten } from "../orchestrator.js";
import { normalizeRestrictions } from "./restrictions.js";
import { resolveBed } from "../print3d.js";

/** Hard per-task command/tool-call cap so an agent can never loop running commands endlessly. */
export const MAX_TASK_COMMANDS = 4;
/** Pause and offer Failure Coach after this many consecutive identical failing command calls. */
export const REPEAT_FAIL_LIMIT = 2;
/** Relative path inside a project folder where the deterministic run audit is written. */
export const RUN_AUDIT_FILE = "notes/run-audit.md";

/** Normalize a command + error signature for repeat-failure detection. */
function failSignature(program, args, exitCode, output) {
  const cmd = `${String(program ?? "").toLowerCase()} ${(args ?? []).join(" ").trim().toLowerCase()}`.trim();
  const firstErr = String(output ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0) ?? "";
  return `${cmd}|code=${exitCode}|${firstErr.slice(0, 120).toLowerCase()}`;
}

/**
 * Pure (F5): per-task command circuit breaker.
 * Tracks command count and identical consecutive failing calls.
 */
export function createCircuitBreaker({ maxCommands = MAX_TASK_COMMANDS, repeatFailLimit = REPEAT_FAIL_LIMIT } = {}) {
  let commands = 0;
  let lastSig = "";
  let repeatCount = 0;
  const log = [];

  return {
    /** Check whether running another command would exceed the per-task cap. */
    canRun() {
      if (commands >= maxCommands) {
        return {
          ok: false,
          reason: `Safety circuit breaker: this task already ran ${maxCommands} commands (the per-task limit). Pause and inspect the output or open Failure Coach before continuing.`,
        };
      }
      return { ok: true, reason: null };
    },

    /** Record a finished command and return `{ tripped, reason }`. */
    record({ program, args = [], command = "", exitCode = 0, output = "" }) {
      commands++;
      const ok = exitCode === 0;
      log.push({ command: command || `${program} ${args.join(" ")}`.trim(), exitCode, ok });
      if (ok) {
        lastSig = "";
        repeatCount = 0;
        return { tripped: false, reason: null };
      }
      const sig = failSignature(program, args, exitCode, output);
      if (sig === lastSig) repeatCount++;
      else {
        lastSig = sig;
        repeatCount = 1;
      }
      if (repeatCount >= repeatFailLimit) {
        return {
          tripped: true,
          reason: `Safety circuit breaker: "${command || program}" failed ${repeatCount} times in a row with the same error (exit code ${exitCode}). The run paused so you don't burn tokens retrying the same broken command — open Failure Coach to diagnose it.`,
        };
      }
      return { tripped: false, reason: null };
    },

    summary() {
      return { commands, repeatCount, log: [...log] };
    },
  };
}

/**
 * Pure (F5): build a concise, human-readable Markdown audit trail (`notes/run-audit.md`)
 * deterministically at $0 cost after a project run finishes, pauses, or gets stuck.
 */
export function buildRunAuditMarkdown(project, { now = new Date() } = {}) {
  const run = project?.run ?? {};
  const tasks = run.plan?.tasks ?? [];
  const msgs = project?.messages ?? [];
  const restrictions = normalizeRestrictions(project);
  const bed = project?.printBed ? resolveBed(project.printBed, null) : null;
  const totalTok = Object.values(project?.usage ?? {}).reduce((n, u) => n + (u?.inTok ?? 0) + (u?.outTok ?? 0), 0);
  const totalCost = Number(project?.spentTotal ?? run.spent ?? 0);

  const lines = [
    `# Run audit: ${project?.name ?? "Project"}`,
    "",
    `- Updated: ${now.toISOString().slice(0, 19).replace("T", " ")} UTC`,
    `- Status: ${run.status ?? "idle"}${run.pausedFor ? ` (${run.pausedFor})` : ""}`,
    `- Spend: $${totalCost.toFixed(4)} (${totalTok.toLocaleString("en-US")} tokens across ${Object.keys(project?.usage ?? {}).length} AI${Object.keys(project?.usage ?? {}).length === 1 ? "" : "s"})`,
    `- Goal: ${shorten(project?.goal || "(none)", 240)}`,
  ];
  if (bed) lines.push(`- Print build volume: ${bed.name} (${bed.w} x ${bed.d} x ${bed.h} mm)`);
  if (restrictions.rules.filter((r) => r.on).length || restrictions.lockedFiles.length) {
    lines.push(`- Guardrails: ${restrictions.rules.filter((r) => r.on).length} active rules, ${restrictions.lockedFiles.length} locked read-only files`);
  }

  if (tasks.length) {
    lines.push("", "## Tasks");
    for (const t of tasks) {
      const state = t.state ?? "todo";
      const rounds = t.round ? ` (${t.round} ${t.round === 1 ? "round" : "rounds"})` : "";
      lines.push(`- [${state === "passed" ? "x" : " "}] Task ${t.n} (${t.seat}): ${t.title} — ${state}${rounds}`);
    }
  }

  const made = Object.entries(run.made ?? {});
  if (made.length) {
    lines.push("", "## File & command trail");
    for (const [path, what] of made) lines.push(`- ${what}: ${path}`);
  }

  const gates = msgs.filter((m) => m.kind === "approval" && m.gate);
  if (gates.length) {
    lines.push("", "## Safety approvals");
    for (const m of gates.slice(-12)) lines.push(`- [${m.gate.state ?? "waiting"}] ${m.gate.title}`);
  }

  const breakers = msgs.filter((m) => m.kind === "error" && /circuit breaker/i.test(String(m.text ?? "")));
  if (breakers.length) {
    lines.push("", "## Circuit breaker pauses");
    for (const b of breakers) lines.push(`- ${shorten(b.text, 220)}`);
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Pure (U4): deterministic 5-bullet plain-English summary & hand-check list from changed files and run results ($0).
 * @returns {{ bullets: string[], checks: string[] }}
 */
export function buildChangeSummary(project, files = []) {
  const run = project?.run ?? {};
  const tasks = run.plan?.tasks ?? [];
  const made = Object.entries(run.made ?? {});
  const saved = made.filter(([, w]) => w === "saved").map(([p]) => p);
  const deleted = made.filter(([, w]) => w === "deleted").map(([p]) => p);
  const ran = made.filter(([, w]) => w === "ran").map(([p]) => p);
  const passed = tasks.filter((t) => t.state === "passed");
  const notPassed = tasks.filter((t) => t.state !== "passed");

  const bullets = [];
  bullets.push(
    tasks.length
      ? `Completed ${passed.length} of ${tasks.length} planned ${tasks.length === 1 ? "task" : "tasks"} (${run.status ?? "idle"}).`
      : `Project status: ${run.status ?? "idle"}.`,
  );
  if (saved.length) bullets.push(`Created or updated ${saved.length} ${saved.length === 1 ? "file" : "files"}: ${saved.slice(0, 6).join(", ")}${saved.length > 6 ? ` (+${saved.length - 6} more)` : ""}.`);
  else if (files.length) bullets.push(`Project folder currently contains ${files.length} ${files.length === 1 ? "file" : "files"}.`);
  if (deleted.length) bullets.push(`Deleted ${deleted.join(", ")} (earlier copy kept in Checkpoints).`);
  if (ran.length) bullets.push(`Commands approved and run: ${ran.slice(0, 4).join(", ")}.`);
  const handoffs = (run.results ?? []).map((r) => r.handoff).filter(Boolean);
  if (handoffs.length) bullets.push(`Team note: ${shorten(handoffs.at(-1), 160)}`);
  if (notPassed.length) bullets.push(`Still needs attention: ${notPassed.map((t) => `Task ${t.n} (${t.title})`).join("; ")}.`);

  const checks = [];
  for (const t of tasks) {
    for (const c of t.checks ?? []) {
      if (checks.length < 5) checks.push(`Verify: ${shorten(c, 120)}`);
    }
  }
  const hasHtml = saved.some((p) => /\.html?$/i.test(p)) || files.some(([p]) => /\.html?$/i.test(p));
  const hasStl = saved.some((p) => /\.(stl|scad|gcode)$/i.test(p)) || files.some(([p]) => /\.(stl|scad|gcode)$/i.test(p));
  if (hasHtml && checks.length < 5) checks.push("Open the Preview tab and click through every button and form.");
  if (hasStl && checks.length < 5) checks.push("Inspect the 3D Preview, run Check printability, and confirm build-table fit before slicing.");
  if (!checks.length) checks.push("Open the main file in Files & Preview and confirm it matches your goal.");

  return { bullets: bullets.slice(0, 5), checks: checks.slice(0, 5) };
}
