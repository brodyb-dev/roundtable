// workspace/restrictions.js – structured project restrictions ("Do Not Cross" rules and read-only
// locked files). Pure logic (no screen), so every check is tested on its own.
//
// Inspired by AGENTS.md / .clinerules: instead of burying boundaries in a long paragraph goal,
// the person defines explicit rules and read-only file locks. Active rules go into every seat's
// prompt (Lead, Builder, Reviewer, @seat), locked files are hard-blocked in loop.js applyActions
// so no AI can overwrite or delete them, and changes sync cleanly to RULES.md in the project folder.

import { resolveBed } from "../print3d.js";

/** Plain-English project rules file kept in sync when the person adds rules or locks files. */
export const RULES_FILE = "RULES.md";

/** Normalize a relative project path for reliable matching across slashes and casing. */
export function cleanPath(path) {
  return String(path ?? "").replace(/\\/g, "/").replace(/^\.?\/+/, "").trim();
}

/**
 * Normalize `project.restrictions` (older projects have none).
 * @returns {{ rules: { text: string, on: boolean }[], lockedFiles: string[] }}
 */
export function normalizeRestrictions(project) {
  const raw = project?.restrictions ?? {};
  const rules = (Array.isArray(raw.rules) ? raw.rules : [])
    .map((r) => (typeof r === "string" ? { text: r.trim(), on: true } : { text: String(r?.text ?? "").trim(), on: r?.on !== false }))
    .filter((r) => r.text);
  const seen = new Set();
  const lockedFiles = [];
  for (const f of Array.isArray(raw.lockedFiles) ? raw.lockedFiles : []) {
    const p = cleanPath(f);
    const key = p.toLowerCase();
    if (!p || p.startsWith(".roundtable/") || seen.has(key)) continue;
    seen.add(key);
    lockedFiles.push(p);
  }
  return { rules, lockedFiles };
}

/** Pure: true when `path` is locked read-only by the person (case-insensitive on Windows). */
export function isLockedFile(path, lockedFiles = []) {
  const target = cleanPath(path).toLowerCase();
  if (!target) return false;
  return lockedFiles.some((f) => cleanPath(f).toLowerCase() === target);
}

/** Pure: count of active (enabled) rules and locked files for the Guardrails Ribbon chips. */
export function restrictionCounts(project) {
  const { rules, lockedFiles } = normalizeRestrictions(project);
  return {
    activeRules: rules.filter((r) => r.on).length,
    totalRules: rules.length,
    lockedFiles: lockedFiles.length,
  };
}

/**
 * Pure: prompt block for Lead, Builder, Reviewer, and @seat calls.
 * Returns "" when no active rules or locked files exist (zero wasted tokens).
 */
export function restrictionsPrompt(project) {
  const { rules, lockedFiles } = normalizeRestrictions(project);
  const active = rules.filter((r) => r.on).map((r) => r.text);
  if (!active.length && !lockedFiles.length) return "";
  const lines = ["PROJECT RESTRICTIONS (DO NOT CROSS):"];
  for (const r of active) lines.push(`- ${r}`);
  if (lockedFiles.length) {
    lines.push(`- Read-only locked files (DO NOT edit, overwrite, or delete): ${lockedFiles.join(", ")}.`);
  }
  lines.push("Follow every restriction above strictly. Roundtable hard-blocks any edit or delete on locked files.");
  return lines.join("\n");
}

/**
 * Pure: plain-English RULES.md written into the project folder so both the person and every agent
 * can inspect the active guardrails in one place.
 */
export function rulesMarkdown(project) {
  const { rules, lockedFiles } = normalizeRestrictions(project);
  const bed = project?.printBed ? resolveBed(project.printBed, null) : null;
  const parts = [`# Project rules: ${project?.name ?? "Project"}`, "", "Hard boundaries set by the person. Agents must follow these on every step."];
  if (bed) {
    parts.push("", "## Build volume", `- ${bed.name}: ${bed.w} x ${bed.d} x ${bed.h} mm`);
  }
  parts.push("", "## Do-not-cross rules");
  if (rules.length) {
    for (const r of rules) parts.push(`- [${r.on ? "x" : " "}] ${r.text}`);
  } else {
    parts.push("- (None added yet)");
  }
  parts.push("", "## Read-only locked files");
  if (lockedFiles.length) {
    for (const f of lockedFiles) parts.push(`- ${f}`);
  } else {
    parts.push("- (None locked)");
  }
  return `${parts.join("\n")}\n`;
}
