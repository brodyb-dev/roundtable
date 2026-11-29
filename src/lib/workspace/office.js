// workspace/office.js – the agent office on a project's Team board: where everything is,
// how people walk around, and what each seat is doing. Pure (no screen code), so it's tested;
// ui/officeView.js draws it.
//
// The floor plan (world units; one unit is one screen pixel before scaling):
//   x runs along the right-hand back wall (0 to A), y along the left-hand back wall (0 to B).
//   - The Lead's glass office: back left (x < 64, y < 56), its doorway on the right side.
//   - The team floor: 8 desks in two rows of four.
//   - The break room: behind a glass wall at x = 190 (doorway from y 98 to 124). Seats that
//     aren't working wait there and walk to their desk when work arrives.

import { seatKey } from "./seats.js";
import { SKIN_TONES, HAIR_COLORS } from "../pixelPerson.js";

export const A = 260;
export const B = 148;
export const WALL = 34;

export const DESKS = [
  { x: 76, y: 2 }, { x: 104, y: 2 }, { x: 132, y: 2 }, { x: 160, y: 2 },
  { x: 76, y: 58 }, { x: 104, y: 58 }, { x: 132, y: 58 }, { x: 160, y: 58 },
];
/** The order desks fill up in, so a small team spreads out over both rows. */
export const DESK_ORDER = [0, 2, 5, 7, 1, 3, 4, 6];
export const LEAD = { desk: { x: 14, y: 24, w: 32, d: 10 }, seat: { x: 30, y: 15 }, stand: { x: 53, y: 30 } };
export const BREAK_SPOTS = [
  { x: 200, y: 56, pose: "sit" }, { x: 216, y: 21, pose: "mug" }, { x: 200, y: 71, pose: "sit" },
  { x: 232, y: 112, pose: "sit" }, { x: 252, y: 112, pose: "sit" }, { x: 238, y: 46, pose: "mug" }, { x: 226, y: 90, pose: "stand" },
];
export const DOOR = { x: 7, y: 67 }; // the front door (left wall), with the mail slot
export const TRAY = { x: 8, y: 86 }; // the approvals tray by the door
export const TRAY_STAND = { x: 18, y: 88 };

export const seatOfDesk = (d) => ({ x: d.x + 12, y: d.y + 16 });
export const standOfDesk = (d) => ({ x: d.x + 25, y: d.y + 13 });

/** Furniture footprints, for walking around them. */
export const OBSTACLES = [
  ...DESKS.map((d) => ({ x: d.x, y: d.y, w: 24, d: 12 })),
  ...DESKS.map((d) => ({ x: d.x + 9, y: d.y + 13, w: 6, d: 6 })), // the chairs (people walk around whoever sits there)
  { ...LEAD.desk }, { x: 1, y: 4, w: 6, d: 24 }, { x: 48, y: 1, w: 12, d: 8 },
  { x: 196, y: 0, w: 40, d: 10 }, { x: 240, y: 0, w: 16, d: 12 }, { x: 193, y: 46, w: 10, d: 32 }, { x: 212, y: 56, w: 12, d: 14 },
  { x: 236, y: 98, w: 12, d: 12 }, { x: 242, y: 126, w: 14, d: 14 }, { x: 210, y: 128, w: 8, d: 8 },
  { x: 152, y: 128, w: 10, d: 12 }, { x: 168, y: 124, w: 16, d: 12 }, { x: 56, y: 132, w: 8, d: 8 }, { x: 250, y: 30, w: 8, d: 8 },
  { x: 4, y: 82, w: 8, d: 8 },
];

// ---------- walking: a coarse grid and a breadth-first search ----------
export const CELL = 4;
const GC = Math.ceil(A / CELL);
const GR = Math.ceil(B / CELL);
const GRID = (() => {
  const g = new Uint8Array(GC * GR);
  const block = (x0, y0, x1, y1) => {
    for (let r = Math.max(0, Math.floor(y0 / CELL)); r <= Math.min(GR - 1, Math.floor(y1 / CELL)); r++)
      for (let q = Math.max(0, Math.floor(x0 / CELL)); q <= Math.min(GC - 1, Math.floor(x1 / CELL)); q++) g[r * GC + q] = 1;
  };
  for (const o of OBSTACLES) block(o.x - 2, o.y - 2, o.x + o.w + 1, o.y + o.d + 1);
  block(0, 0, A, 2);
  block(0, 0, 2, B);
  block(188, 0, 191, 97); // the break room's glass wall...
  block(188, 125, 191, B); // ...with a doorway from y 98 to 124
  block(62, 0, 65, 35); // the Lead's glass office (doorway on its right side, y 36 to 54)
  block(0, 55, 65, 57);
  return g;
})();
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const cellOf = (p) => [Math.min(GC - 1, Math.max(0, Math.floor(p.x / CELL))), Math.min(GR - 1, Math.max(0, Math.floor(p.y / CELL)))];

/** Pure: can someone stand at this spot (not in furniture or a wall)? */
export function walkable(p) {
  const [q, r] = cellOf(p);
  return !GRID[r * GC + q];
}

function nearestFree([q, r]) {
  if (!GRID[r * GC + q]) return [q, r];
  for (let rad = 1; rad < 10; rad++)
    for (let dr = -rad; dr <= rad; dr++)
      for (let dq = -rad; dq <= rad; dq++) {
        const a = q + dq, b = r + dr;
        if (a >= 0 && b >= 0 && a < GC && b < GR && !GRID[b * GC + a]) return [a, b];
      }
  return [q, r];
}

/**
 * Pure: the walking route from a to b, around the furniture and through the doorways.
 * Returns points from a to b; [a, b] when there is no way (it never happens in this plan).
 */
export function route(a, b) {
  const [sq, sr] = nearestFree(cellOf(a));
  const [tq, tr] = nearestFree(cellOf(b));
  const start = sr * GC + sq, goal = tr * GC + tq;
  const prev = new Int32Array(GC * GR).fill(-1);
  prev[start] = start;
  const queue = [start];
  for (let i = 0; i < queue.length && prev[goal] === -1; i++) {
    const cur = queue[i], q = cur % GC, r = (cur / GC) | 0;
    for (const [dq, dr] of DIRS) {
      const nq = q + dq, nr = r + dr;
      if (nq < 0 || nr < 0 || nq >= GC || nr >= GR) continue;
      const n = nr * GC + nq;
      if (prev[n] !== -1 || GRID[n] || (dq && dr && (GRID[r * GC + nq] || GRID[nr * GC + q]))) continue; // no cutting corners
      prev[n] = cur;
      queue.push(n);
    }
  }
  if (prev[goal] === -1) return [a, b];
  const cells = [];
  for (let c = goal; c !== start; c = prev[c]) cells.push(c);
  cells.reverse();
  const pts = [a];
  let dir = null;
  cells.forEach((c, i) => {
    const next = cells[i + 1];
    const d = next === undefined ? null : `${(next % GC) - (c % GC)},${((next / GC) | 0) - ((c / GC) | 0)}`;
    if (d !== dir) pts.push({ x: (c % GC) * CELL + CELL / 2, y: ((c / GC) | 0) * CELL + CELL / 2 }); // keep only the turns
    dir = d;
  });
  pts.push(b);
  return pts;
}

export const pathLength = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p.x - pts[i].x, p.y - pts[i].y), 0);

/** Pure: the point a fraction q (0 to 1) of the way along a route. */
export function along(pts, q) {
  let d = Math.max(0, Math.min(1, q)) * pathLength(pts);
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (d <= l || i === pts.length - 1) {
      const f = l ? Math.min(1, d / l) : 1;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * f, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * f };
    }
    d -= l;
  }
  return { ...pts[0] };
}

/** Which room a spot is in: 0 the Lead's office, 1 the team floor, 2 the break room. */
export const roomOf = (p) => (p.x < 64 && p.y < 56 ? 0 : p.x >= 190 ? 2 : 1);

// ---------- who sits where ----------

/**
 * Pure: a place for every seat. The first Lead gets the glass office; the others get desks in
 * DESK_ORDER and a spot in the break room. Seats past 8 desks aren't drawn (`extra` counts them).
 * @returns {{ places: Object<string, {lead?: true, desk?: object, seat: object, stand: object, breakSpot?: object}>, extra: number }}
 */
export function seatPlaces(seats) {
  const places = {};
  const leadIndex = (seats ?? []).findIndex((s) => s.role === "lead");
  let d = 0, b = 0, extra = 0;
  (seats ?? []).forEach((s, i) => {
    const key = seatKey(s);
    if (i === leadIndex) places[key] = { lead: true, seat: LEAD.seat, stand: LEAD.stand };
    else if (d < DESKS.length) {
      const desk = DESKS[DESK_ORDER[d++]];
      places[key] = { desk, seat: seatOfDesk(desk), stand: standOfDesk(desk), breakSpot: BREAK_SPOTS[b++ % BREAK_SPOTS.length] };
    } else extra++;
  });
  return { places, extra };
}

// ---------- shirts: the color of each seat's AI ----------
export const AI_COLORS = { claude: "#d97757", openai: "#10a37f", deepseek: "#4d6bfe", gemini: "#8e75ff", local: "#9aa0ab", other: "#7aa7ff" };

/** Pure: which family of AI a model id belongs to (for the shirt color). */
export function aiFamily(modelId = "") {
  const id = String(modelId).toLowerCase();
  if (!id) return "other";
  if (id.startsWith("ollama:") || id.startsWith("api:lmstudio/")) return "local";
  if (id.includes("claude") || id.startsWith("sub:claude")) return "claude";
  if (id.includes("openai") || id.includes("gpt") || id.startsWith("sub:codex") || /\bo[134]\b/.test(id)) return "openai";
  if (id.includes("deepseek")) return "deepseek";
  if (id.includes("gemini")) return "gemini";
  return "other";
}

// Skin tones and hair come from lib/pixelPerson.js, so the office people and the pictures on
// the boards match. The usual seats get a fixed mix of light and dark skin (owner request
// 2026-11-29: not everyone brown); extra seats pick from an alternating light/dark list.
const ROLE_SKIN = { lead: 1, builder: 5, reviewer: 0, researcher: 3 };
const MIXED_SKIN = [0, 4, 2, 6, 1, 5, 3];
const LOOKS = ["", "glasses", "headphones", "", "glasses", "headphones"];

/** Pure: how a seat's person looks. The same seat always looks the same; the Lead wears a suit. */
export function lookFor(seat) {
  const key = `${seatKey(seat)}|${seat?.name ?? ""}`;
  let h = 7;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const color = AI_COLORS[aiFamily(seat?.modelId)];
  const first = seatKey(seat) === seat?.role; // the first seat of its kind (builder, not builder-2)
  const skin = first && seat?.role in ROLE_SKIN ? ROLE_SKIN[seat.role] : MIXED_SKIN[h % MIXED_SKIN.length];
  return {
    color,
    skin: SKIN_TONES[skin],
    hair: HAIR_COLORS[(h >>> 3) % HAIR_COLORS.length],
    look: seat?.role === "lead" ? "suit" : LOOKS[(h >>> 6) % LOOKS.length],
    jacket: seat?.role === "lead" ? "#2b2f3d" : null,
  };
}

// ---------- what each seat is doing ----------

/**
 * Pure: each seat's activity from the project's run.
 * @param {{busy?: boolean, liveSeat?: string|null}} [o]  liveSeat = the seat name an AI is answering as now
 * @returns {Object<string, {status: string, tone: "wait"|"run"|"ok"|"warn"|"back", atWork: boolean}>}
 */
export function seatActivity(project, { busy = false, liveSeat = null } = {}) {
  const run = project?.run;
  const tasks = run?.plan?.tasks ?? [];
  const working = run?.status === "running" ? tasks[run.taskIndex] : null;
  const out = {};
  for (const seat of project?.seats ?? []) {
    const key = seatKey(seat);
    const mine = tasks.filter((t) => t.seat === key || (t.seat !== "you" && (t.checker ?? "reviewer") === key));
    let a;
    if (!seat.modelId) a = { status: "no AI", tone: "warn", atWork: false };
    else if (busy && liveSeat === seat.name) a = { status: "answering", tone: "run", atWork: true };
    else if (seat.role === "lead") {
      const st = run?.status;
      a = st === "planning" ? { status: "planning", tone: "run" } : st === "questions" ? { status: "asking you", tone: "warn" } : st === "done" ? { status: "summed up", tone: "ok" } : run?.plan ? { status: "planned", tone: "ok" } : { status: "ready", tone: "wait" };
      a.atWork = true; // the Lead stays in its office
    } else if (working && (working.seat === key || working.compareWith === key) && working.state === "working") a = { status: "working", tone: "run", atWork: true }; // compareWith: the second Builder in a comparison
    else if (working && (working.checker ?? "reviewer") === key && working.state === "review") a = { status: "checking", tone: "run", atWork: true };
    else if (mine.some((t) => t.state === "needs-you")) a = { status: "needs you", tone: "warn", atWork: true };
    else if (mine.length && mine.every((t) => t.state === "passed")) a = { status: "done", tone: "ok", atWork: false };
    else if (mine.some((t) => t.state === "failed")) a = { status: "stuck", tone: "back", atWork: false };
    else if (mine.length) a = { status: "waiting", tone: "wait", atWork: false };
    else a = { status: "ready", tone: "wait", atWork: false };
    out[key] = a;
  }
  return out;
}

// ---------- hand-offs: papers carried between desks ----------

/** Pure: the parts of a run that hand-offs are worked out from. */
export function runSnapshot(run) {
  return {
    status: run?.status ?? "idle",
    tasks: (run?.plan?.tasks ?? []).map((t) => ({ n: t.n, title: t.title, seat: t.seat, checker: t.checker ?? "reviewer", state: t.state ?? "todo" })),
  };
}

/**
 * Pure: what was handed over between two snapshots of the run.
 * - a task starts: the Lead (or the seat of the last passed task) carries it to its seat;
 * - a task goes to review: its seat carries it to the checker;
 * - a review sends it back: the checker throws a paper plane back;
 * - the run is done: the last checker carries "All tasks done" to the Lead.
 * @returns {{from: string, to: string, kind: "paper"|"plane", label: string}[]}  seat keys
 */
export function handoffs(prev, next, leadKey) {
  if (!prev || !next) return [];
  const before = new Map(prev.tasks.map((t) => [t.n, t]));
  const out = [];
  for (const t of next.tasks) {
    if (t.seat === "you") continue;
    const was = before.get(t.n)?.state ?? "todo";
    if (t.state === "working" && was !== "working") {
      if (was === "review") out.push({ from: t.checker, to: t.seat, kind: "plane", label: `Task ${t.n}: needs a fix` });
      else {
        const lastDone = next.tasks.filter((x) => x.n < t.n && x.state === "passed" && x.seat !== "you").at(-1);
        out.push({ from: lastDone ? lastDone.seat : leadKey, to: t.seat, kind: "paper", label: `Task ${t.n}: ${t.title}` });
      }
    }
    if (t.state === "review" && was !== "review") out.push({ from: t.seat, to: t.checker, kind: "paper", label: `Task ${t.n}: please check` });
  }
  if (next.status === "done" && prev.status !== "done") {
    const last = next.tasks.filter((x) => x.seat !== "you").at(-1);
    if (last) out.push({ from: last.checker && last.checker !== "none" ? last.checker : last.seat, to: leadKey, kind: "paper", label: "All tasks done" });
  }
  return out.filter((e) => e.from && e.to && e.from !== e.to);
}

// ---------- notes from the person ----------

/** Pure: the notes the person dropped for seats (newest per seat name), from the project's messages. */
export function deskNotes(messages) {
  const notes = {};
  for (const m of messages ?? []) {
    // A note dropped while the table was free goes as an @seat chat; it counts as read once that seat answers.
    if (m.from !== "you") {
      const n = m.seat ? notes[m.seat] : null;
      if (n?.chat && !n.readAt) n.readAt = m.at ?? "answered";
      continue;
    }
    if (!m.to) continue;
    if (m.kind === "note") notes[m.to] = { id: m.id, text: String(m.text ?? ""), readAt: m.readAt ?? null, at: m.at };
    else if (m.kind === "chat" && m.viaOffice) {
      const t = String(m.text ?? "");
      notes[m.to] = { id: m.id, text: t.startsWith(`@${m.to} `) ? t.slice(m.to.length + 2) : t, readAt: null, at: m.at, chat: true };
    }
  }
  return notes;
}

/** Pure: a short "while you were away" line from two moments of a project, or "" if nothing changed. */
export function awaySummary(before, after) {
  if (!before || !after) return "";
  const bits = [];
  const done = (after.passed ?? 0) - (before.passed ?? 0);
  const notes = (after.notesRead ?? 0) - (before.notesRead ?? 0);
  const asks = (after.approvals ?? 0) - (before.approvals ?? 0);
  const usd = (after.spent ?? 0) - (before.spent ?? 0);
  if (done > 0) bits.push(`${done} task${done > 1 ? "s" : ""} passed`);
  if (notes > 0) bits.push(`${notes} note${notes > 1 ? "s" : ""} read`);
  if (asks > 0) bits.push(`${asks} approval${asks > 1 ? "s" : ""} waiting`);
  if (after.status === "done" && before.status !== "done") bits.push("the result is ready");
  if (usd >= 0.0005) bits.push(`$${usd.toFixed(3)} spent`);
  return bits.join(" · ");
}
