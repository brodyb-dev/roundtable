// workspace/seats.js – the seats at a project's table, which AI sits in each,
// and the suggested seating. Pure, tested.
//
// Four starter seats: Lead (plans and sums up), Builder (changes the files),
// Reviewer (checks the work against the done checks), Researcher (facts and
// notes, no file changes). Each seat shows a badge saying what it can do.

import { sizeClass } from "../providers/catalog.js";
import { priceFor } from "../pricing.js";

export const SEAT_ROLES = [
  { role: "lead", name: "Lead", color: "#7aa7ff", job: "Plans the work and sums up" },
  { role: "builder", name: "Builder", color: "#4fd1c5", job: "Writes and changes the project's files" },
  { role: "reviewer", name: "Reviewer", color: "#f5b74f", job: "Checks each task against its done checks" },
  { role: "researcher", name: "Researcher", color: "#a78bfa", job: "Finds facts and writes notes" },
];

/**
 * Subscription apps that can work in a project folder (edit files only, rework D4).
 * Codex isn't one yet: its sandbox still lets it run commands, which D4 rules out,
 * so it stays chat-only until that's checked by hand on Windows.
 */
export const AGENT_TOOLS = ["claude-code"];

export const CHAT_ONLY_BADGE = "Chat only: can't change files";

/**
 * Can this model change project files?
 * - Cloud and "Add an AI" models: yes (they write file blocks, actions.js).
 * - Subscription apps: Claude Code and Codex yes (agent mode, files only); others no.
 * - Local models: yes when they're big enough to follow the file format reliably
 *   (about 7B and up, or a download over 4 GB); small ones are chat only.
 */
export function canEditFiles(model) {
  if (!model) return false;
  if (model.provider === "cli") return AGENT_TOOLS.includes(model.tool);
  if (model.kind !== "local") return true;
  const name = String(model.name ?? model.model ?? model.id ?? "").toLowerCase();
  const b = name.match(/(\d+(?:\.\d+)?)b(?![a-z])/);
  if (b) return Number(b[1]) >= 7;
  return (model.sizeGb ?? 0) >= 4;
}

/** The badge under a seat: what this seat can do with this model. */
export function seatBadge(seat, model) {
  if (!model) return "No AI picked";
  if (seat.role !== "builder") return model.kind === "local" ? "Free on this PC" : model.subscription ? "Uses your plan" : "Chat and review";
  if (!canEditFiles(model)) return CHAT_ONLY_BADGE;
  if (model.provider === "cli") return "Your plan: edits files only";
  return "Can change files";
}

/** A rough strength score, used only to suggest seating (bigger = stronger). */
export function strength(model) {
  const id = String(model.id ?? "").toLowerCase();
  if (model.provider === "cli") return AGENT_TOOLS.includes(model.tool) ? 95 : 60;
  // Checked 2026-11-28. Newest first; older names stay so saved setups still score.
  if (/fable|opus|gpt-6(\.\d)?-astra|grok-4\.7|gemini-.*pro|gpt-5(?!.*(mini|nano))|o3/.test(id)) return 90;
  if (/sonnet|gpt-6(\.\d)?-sol|grok-4|deepseek-v4-pro|gemini-3\.8-flash|large/.test(id)) return 80;
  if (model.kind !== "local") {
    const size = sizeClass(model.model ?? model.id);
    return size === "small" ? 55 : 70;
  }
  const name = String(model.name ?? id);
  const b = name.match(/(\d+(?:\.\d+)?)b(?![a-z])/);
  return Math.min(65, 20 + (b ? Number(b[1]) * 2 : (model.sizeGb ?? 2) * 4));
}

const family = (m) => (m.provider === "compat" ? m.service : m.provider === "cli" ? m.tool : m.provider);

/**
 * Suggested seating for the AIs that can answer now.
 * The Builder gets the strongest AI that can change files; the Lead gets the cheapest capable chat AI;
 * the Reviewer gets the cheapest capable AI from a DIFFERENT company when there is one (a second pair of eyes);
 * the Researcher gets a free local AI when there is one, else the cheapest.
 * @param {object[]} models  usable models (not disabled)
 * @returns {{ seats: {role, name, color, modelId}[], reason: string }}
 */
export function suggestSeating(models) {
  const usable = (models ?? []).filter((m) => !m.disabled);
  if (!usable.length) return { seats: SEAT_ROLES.map((r) => ({ ...pick(r), modelId: null })), reason: "Add an AI first (the + Add an AI button), then the table can be seated." };
  const byStrength = [...usable].sort((a, b) => strength(b) - strength(a));
  const editors = byStrength.filter(canEditFiles);
  const builder = editors[0] ?? null;
  // Lead and Reviewer: the CHEAPEST capable chat AI (owner request 2026-11-29: a plan on the priciest
  // model cost 40x more than on a cheap one, for the same plan). They answer in JSON, which chat APIs do best.
  const price = (m) => { const p = priceFor(m.id); return p ? p.input + p.output * 2 : 999; };
  const capable = byStrength.filter((m) => m.provider !== "cli" && strength(m) >= 70);
  const cheapest = (list) => [...list].sort((a, b) => price(a) - price(b) || strength(b) - strength(a))[0];
  // The Lead plans and steps in when a task is stuck, so it gets a mid-tier AI (strength 80+) when there is one.
  const lead = cheapest(capable.filter((m) => strength(m) >= 80)) ?? cheapest(capable) ?? byStrength.find((m) => m.provider !== "cli") ?? byStrength[0];
  const reviewer = cheapest(capable.filter((m) => builder && family(m) !== family(builder))) ?? cheapest(capable.filter((m) => m !== builder)) ?? byStrength.find((m) => m !== builder) ?? byStrength[0];
  // A local Researcher only if it's big enough to be useful (7B or more); tiny ones guess too much.
  const local = usable.filter((m) => m.kind === "local" && canEditFiles(m)).sort((a, b) => strength(b) - strength(a))[0];
  const researcher = local ?? [...usable].filter((m) => m.kind !== "local" || canEditFiles(m)).sort((a, b) => strength(a) - strength(b))[0] ?? [...usable].sort((a, b) => strength(a) - strength(b))[0];
  const ids = { lead: lead.id, builder: builder?.id ?? null, reviewer: reviewer.id, researcher: researcher.id };
  const label = (m) => m?.label ?? "nobody";
  const parts = [`${label(lead)} leads`, builder ? `${label(builder)} builds` : "no AI here can change files yet, so nobody builds"];
  parts.push(reviewer !== builder ? `${label(reviewer)} reviews (a different AI checks the work)` : `${label(reviewer)} reviews`);
  parts.push(local ? `${label(local)} researches for free on this PC` : `${label(researcher)} researches`);
  return { seats: SEAT_ROLES.map((r) => ({ ...pick(r), modelId: ids[r.role] })), reason: `Suggested seating: ${parts.join(", ")}.` };
}

const pick = (r) => ({ role: r.role, name: r.name, color: r.color });

/**
 * A seat's key: what a task's "seat"/"checker" points at. The first seat of each job
 * keeps its job name as key ("builder"), so older projects work unchanged; seats added
 * later get "researcher-2" and so on.
 */
export const seatKey = (seat) => seat?.key ?? seat?.role;

/** Pure: the seat a task points at (by key, or by job for older plans). */
export function seatByKey(seats, key) {
  return (seats ?? []).find((s) => seatKey(s) === key) ?? (seats ?? []).find((s) => s.role === key) ?? null;
}

/** Pure: a new seat for a job, with a key and name that aren't taken ("Researcher 2"). */
export function newSeat(seats, role) {
  const base = SEAT_ROLES.find((r) => r.role === role) ?? SEAT_ROLES[3];
  let n = 1;
  const taken = (k) => (seats ?? []).some((s) => seatKey(s) === k);
  let key = role;
  while (taken(key)) key = `${role}-${++n}`;
  return { role, key, name: n === 1 ? base.name : `${base.name} ${n}`, color: base.color, modelId: null, agentId: null };
}

/** The seat an "@name" at the start of a message talks to, and the rest of the message. */
export function mentionedSeat(text, seats) {
  const m = String(text ?? "").match(/^\s*@([a-z][\w-]*)\b\s*([\s\S]*)$/i);
  if (!m) return null;
  const want = m[1].toLowerCase();
  // By key first ("@builder-2" is the second Builder), then by name, then by job (the first seat with it).
  const seat = seats.find((s) => seatKey(s) === want) ?? seats.find((s) => s.name.toLowerCase() === want) ?? seats.find((s) => s.role === want);
  return seat ? { seat, text: m[2].trim() } : null;
}
