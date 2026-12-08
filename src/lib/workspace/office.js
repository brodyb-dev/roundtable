// workspace/office.js – the agent office on a project's Team board: where everything is,
// how people walk around, and what each seat is doing. Pure (no screen code), so it's tested;
// ui/officeView.js draws it.
//
// The floor plan (world units; one unit is one screen pixel before scaling):
//   x runs along the right-hand back wall (0 to A), y along the left-hand back wall (0 to B).
//   Laid out like a real office (owner request 2026-11-29):
//   - The Lead's office: back left (x < 64, y < 56), solid walls, its doorway on the right side.
//   - The team floor: a row of 4 desks under the windows (facing the wall), and a pod of 4 desks
//     in the middle (2 face the room, 2 face back, with a divider between them), a meeting table
//     at the front, a water cooler by the kitchen doorway, the copier at the end of that wall.
//   - The kitchen / break room: behind a solid wall at x = 190 (doorway from y 98 to 124):
//     counter with cabinets, fridge, a couch and a dining table. Seats that aren't working wait there.

import { seatKey } from "./seats.js";
import { SKIN_TONES, HAIR_COLORS } from "../pixelPerson.js";

export const A = 260;
export const B = 148;
export const WALL = 34;

/**
 * The 8 desks. face "b": the person faces the back wall (sits on the +y side of the desk);
 * face "f": the person faces the room (sits on the -y side, so you see their face).
 */
export const DESKS = [
  { x: 76, y: 2, face: "b" }, { x: 104, y: 2, face: "b" }, { x: 132, y: 2, face: "b" }, { x: 160, y: 2, face: "b" },
  { x: 104, y: 44, face: "f" }, { x: 128, y: 44, face: "f" }, { x: 104, y: 56, face: "b" }, { x: 128, y: 56, face: "b" },
];
/** The order desks fill up in: the pod's front desks first, so you see faces, then spread out. */
export const DESK_ORDER = [4, 0, 5, 2, 6, 7, 1, 3];
export const LEAD = { desk: { x: 14, y: 24, w: 32, d: 10 }, seat: { x: 30, y: 15 }, stand: { x: 53, y: 30 } };
/** Where people wait in the kitchen. face: which way a sitting person faces ("r" on the couch, "b" at the dining table). */
export const BREAK_SPOTS = [
  { x: 200, y: 49, pose: "sit", face: "r" }, { x: 216, y: 21, pose: "mug" }, { x: 233, y: 116, pose: "sit", face: "b" },
  { x: 245, y: 116, pose: "sit", face: "b" }, { x: 200, y: 63, pose: "sit", face: "r" }, { x: 238, y: 46, pose: "mug" }, { x: 226, y: 86, pose: "stand" },
];
// The couch is drawn in two parts (depth = draw order, x + y for people): its back, cushions and far arm,
// then anyone on it (couch spots are x + y = 249 and 263), then its near arm (y 67..70) in front of them.
export const COUCH_BACK = 240;
export const COUCH_FRONT = 267;
export const DOOR = { x: 7, y: 67 }; // the front door (left wall), with the mail slot
export const DOOR_ENTRY = { x: 2, y: 67 }; // the doorway threshold where visitors enter and leave
export const TRAY = { x: 8, y: 86 }; // the approvals tray by the door
export const TRAY_STAND = { x: 18, y: 88 };

/** Where the person at a desk sits. */
export const seatOfDesk = (d) => (d.face === "f" ? { x: d.x + 12, y: d.y - 4 } : { x: d.x + 12, y: d.y + 16 });
/** Where someone stands to hand over work at a desk (in the aisle next to the chair). */
export const standOfDesk = (d) => (d.face === "f" ? { x: d.x + 12, y: d.y - 14 } : { x: d.x + 12, y: d.y + (d.y < 20 ? 26 : 24) });
/** A desk chair's footprint. */
const chairOf = (d) => (d.face === "f" ? { x: d.x + 9, y: d.y - 7, w: 6, d: 6 } : { x: d.x + 9, y: d.y + 13, w: 6, d: 6 });

/**
 * The Brain shelf (2026-11-30): against the Lead's office front wall, on the main-room side, facing
 * the room (the left wall below the door is the whiteboard's).
 * Its books glow when a seat reads a note (amber), saves one (green) or suggests one (violet).
 */
export const BRAIN_SHELF = { x: 20, y: 57, w: 24, d: 6, h: 20 };

/** Furniture footprints, for walking around them. */
export const OBSTACLES = [
  ...DESKS.map((d) => ({ x: d.x, y: d.y, w: 24, d: 12 })),
  ...DESKS.map(chairOf), // the chairs (people walk around whoever sits there)
  { ...LEAD.desk }, { x: 1, y: 4, w: 6, d: 24 }, { x: 48, y: 1, w: 12, d: 8 },
  { x: 104, y: 100, w: 44, d: 22 }, // the meeting table and its chairs
  { x: 180, y: 88, w: 8, d: 8 }, // the water cooler, by the kitchen doorway
  { x: 172, y: 130, w: 14, d: 14 }, // the copier, at the end of the wall
  { x: 4, y: 82, w: 8, d: 8 }, // the approvals tray
  { x: 66, y: 22, w: 7, d: 8 }, // the pile of failed checks, by the Lead's door
  { x: 65, y: 6, w: 4, d: 4 }, // the laser sword stand, by the Lead's office wall (clear of Desk 1 on screen)
  { x: 196, y: 0, w: 40, d: 10 }, { x: 240, y: 0, w: 16, d: 12 }, // kitchen counter, fridge
  { x: 193, y: 40, w: 10, d: 30 }, { x: 212, y: 49, w: 12, d: 14 }, // couch, coffee table (a gap before the arcade)
  { x: 228, y: 98, w: 22, d: 12 }, // dining table
  { x: 192, y: 82, w: 10, d: 12 }, // the arcade cabinet, against the wall
  { x: 192, y: 128, w: 14, d: 14 }, // the blue police box, against the wall
  { x: 250, y: 30, w: 8, d: 8 }, // kitchen plant
  { x: BRAIN_SHELF.x, y: BRAIN_SHELF.y, w: BRAIN_SHELF.w, d: BRAIN_SHELF.d }, // the Brain shelf, against the Lead's office wall (main-room side)
  { x: 152, y: 134, w: 6, d: 6 }, // the grey weighted cube, on the floor by the copier
];

/**
 * Small sci-fi nods with a hover note (Roundtable's own words). Each stands where nobody walks:
 * on the couch arm, on the meeting table, by the copier (in OBSTACLES above), on the dining table.
 * x, y, z: where the hover point is (office units).
 */
export const OFFICE_NODS = [
  { id: "towel", x: 197, y: 68, z: 10, tip: "A towel, folded on the couch, with 42 on it. Never travel without one." },
  { id: "dinos", x: 140, y: 110, z: 10, tip: "Two toy dinosaurs on the meeting table, mid-argument." },
  { id: "cube", x: 155, y: 137, z: 6, tip: "A grey weighted cube with a pink heart. It just sits there, being supportive." },
  { id: "terminal", x: 246, y: 101, z: 13, tip: "An old green-screen terminal. The numbers on it feel scary for no reason." },
  { id: "brain-shelf", x: 32, y: 63, z: 12, tip: "The Brain shelf: it lights up when an agent reads, saves or suggests a note." },
];

/**
 * Pure: the Lifeline marks over people's heads: "?" over a seat that just asked a teammate,
 * "!" over the teammate that just answered (messages of kind "ask" / "reply" from the last `ms`).
 * @returns {{ key: string, mark: "?" | "!" }[]}  seat keys
 */
export function lifelineMarks(messages = [], seats = [], now = Date.now(), ms = 8000) {
  const out = [];
  for (const m of messages.slice(-12)) {
    if (m.kind !== "ask" && m.kind !== "reply") continue;
    if (now - new Date(m.at).getTime() > ms) continue;
    const seat = seats.find((s) => s.name === m.seat);
    if (!seat) continue;
    const key = seatKey(seat);
    const mark = m.kind === "ask" ? "?" : "!";
    const i = out.findIndex((x) => x.key === key);
    if (i >= 0) out.splice(i, 1); // the newest mark wins
    out.push({ key, mark });
  }
  return out;
}

/** Pure: is it time to draw the next office frame? About 15 a second, about 7 in Calm office (low-power PCs). */
export function shouldDrawOfficeFrame(now, last, { calm = false } = {}) {
  return now - last >= (calm ? 140 : 66);
}

/** Pure: the nod nearest a point on the drawing (screen units), if one is within `reach`. `toScreen` maps office units to screen. */
export function nodAt(sx, sy, toScreen, reach = 9) {
  let best = null;
  for (const n of OFFICE_NODS) {
    const p = toScreen(n.x, n.y, n.z);
    const d = Math.hypot(p.x - sx, p.y - sy);
    if (d <= reach && (!best || d < best.d)) best = { nod: n, d };
  }
  return best?.nod ?? null;
}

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

/** True when a straight line from p to q stays on walkable floor with corner clearance (+/-1.5 units). */
function clearLine(p, q) {
  const dist = Math.hypot(q.x - p.x, q.y - p.y);
  if (dist < 0.5) return walkable(p) && walkable(q);
  const steps = Math.max(2, Math.ceil(dist / 2));
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const x = p.x + (q.x - p.x) * f;
    const y = p.y + (q.y - p.y) * f;
    if (!walkable({ x, y })) return false;
    if (!walkable({ x: x + 1.5, y }) || !walkable({ x: x - 1.5, y }) || !walkable({ x, y: y + 1.5 }) || !walkable({ x, y: y - 1.5 })) return false;
  }
  return true;
}

/**
 * Pure: smooth a grid route using greedy line-of-sight string-pulling, so people walk in clean
 * straight lines around furniture instead of stair-stepped zig-zags.
 * Keeps every intermediate point walkable, and guarantees at least 3 points for routes >= 12 units.
 */
export function smoothPath(pts) {
  if (!pts || pts.length <= 2) return pts ? pts.map((p) => ({ ...p })) : [];
  const out = [{ ...pts[0] }];
  let i = 0;
  while (i < pts.length - 1) {
    let next = i + 1;
    for (let j = pts.length - 1; j > i + 1; j--) {
      if (clearLine(pts[i], pts[j])) {
        next = j;
        break;
      }
    }
    out.push({ ...pts[next] });
    i = next;
  }
  // Keep at least one walkable interior waypoint on routes >= 12 units (matches existing route invariants).
  if (out.length === 2 && Math.hypot(out[0].x - out[1].x, out[0].y - out[1].y) >= 12) {
    const mid = { x: (out[0].x + out[1].x) / 2, y: (out[0].y + out[1].y) / 2 };
    const fallback = pts.slice(1, -1).find(walkable) ?? mid;
    out.splice(1, 0, walkable(mid) ? mid : { ...fallback });
  }
  return out;
}

/**
 * Pure: the walking route from a to b, around the furniture and through the doorways.
 * Returns smoothed points from a to b; [a, b] when there is no way (it never happens in this plan).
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
  return smoothPath(pts);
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
  if (id.startsWith("ollama:") || id.startsWith("api:lmstudio/") || id.startsWith("api:jan/")) return "local";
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
// The office's people keep the first 7 skin tones and hair colors: the arrays grew on 2026-11-30, and picking
// from the longer lists would have changed how every saved seat looks. The new tones are for the agent pictures.
const MIXED_SKIN = [0, 4, 2, 6, 1, 5, 3];
const OFFICE_HAIRS = 7;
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
    hair: HAIR_COLORS[(h >>> 3) % OFFICE_HAIRS],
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
      a = st === "planning" ? { status: "planning", tone: "run" } : st === "questions" ? { status: "asking you", tone: "warn" } : st === "done" ? { status: "Results published", tone: "ok" } : run?.plan ? { status: "planned", tone: "ok" } : { status: "ready", tone: "wait" };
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

// ---------- solid walls that turn see-through when someone walks behind them ----------

/**
 * The inside walls (solid partitions, owner request 2026-11-29). axis "x": a wall along y at
 * x = at; axis "y": a wall along x at y = at. gaps are the doorways; h is how tall it's drawn.
 */
export const WALLS = [
  { id: "lead-side", axis: "x", at: 64, from: 0, to: 56, gaps: [[36, 54]], h: 22 },
  { id: "lead-front", axis: "y", at: 56, from: 0, to: 64, gaps: [], h: 22 },
  { id: "kitchen", axis: "x", at: 190, from: 0, to: B, gaps: [[98, 124]], h: 22 },
];

/**
 * Pure: is a person standing at p hidden behind this wall, as seen on screen? (The viewer looks
 * from the front, so "behind" means a smaller x for an x-wall and a smaller y for a y-wall.)
 * Uses the same drawing rule as the office: screen x = x - y, screen y = (x + y) / 2 - height.
 * @param {{axis: "x"|"y", at: number, from: number, to: number, gaps?: number[][], h: number}} wall
 * @param {{x: number, y: number}} p
 * @param {number} [tall]  how tall a person is drawn
 */
export function hiddenBehind(wall, p, tall = 18) {
  if (!p) return false;
  const behind = wall.axis === "x" ? p.x < wall.at : p.y < wall.at;
  if (!behind) return false;
  const sx = p.x - p.y;
  const personBottom = (p.x + p.y) / 2, personTop = personBottom - tall;
  for (const dx of [-3, 0, 3]) {
    const along = wall.axis === "x" ? wall.at - (sx + dx) : sx + dx + wall.at; // the wall point at this screen x
    if (along < wall.from || along > wall.to) continue;
    if ((wall.gaps ?? []).some(([g0, g1]) => along > g0 && along < g1)) continue; // a doorway: nothing in the way
    const wallBottom = (wall.at + along) / 2, wallTop = wallBottom - wall.h;
    if (personTop < wallBottom && personBottom > wallTop) return true;
  }
  return false;
}

// ---------- the whiteboard: as much of the goal as fits ----------

const FILLER = /\b(a|an|the|that|which|with|for|of|to|and|very|really|please|just|some)\b\s*/gi;

/** Wrap words into lines of at most `width` characters (a very long word is cut). */
function wrap(text, width) {
  const lines = [];
  let cur = "";
  for (let word of text.split(/\s+/).filter(Boolean)) {
    while (word.length > width) { if (cur) { lines.push(cur); cur = ""; } lines.push(word.slice(0, width)); word = word.slice(width); }
    if (!cur) cur = word;
    else if (cur.length + 1 + word.length <= width) cur += ` ${word}`;
    else { lines.push(cur); cur = word; }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Pure: the goal as whiteboard lines. If it doesn't fit, small words are dropped first
 * (free, no AI); if it still doesn't fit, the last line ends with "...". `fits` says whether the
 * whole goal (or its short version) is on the board, so the page can offer to shorten it.
 * @returns {{ lines: string[], fits: boolean }}
 */
export function whiteboardLines(text, { width = 24, lines = 6, upper = true } = {}) {
  const words = String(text ?? "").replace(/\s+/g, " ").trim();
  const clean = upper ? words.toUpperCase() : words; // the office's board uses mixed case (easier to read when small)
  if (!clean) return { lines: [], fits: true };
  const full = wrap(clean, width);
  if (full.length <= lines) return { lines: full, fits: true };
  const short = wrap(clean.replace(FILLER, "").replace(/\s+([,.;:])/g, "$1"), width);
  if (short.length <= lines) return { lines: short, fits: true };
  const cut = short.slice(0, lines);
  cut[lines - 1] = `${cut[lines - 1].slice(0, width - 3).trimEnd()}...`;
  return { lines: cut, fits: false };
}

/** The status words of a task, as on the plan tab (for the whiteboard's reader card). */
export const TASK_STATE_WORDS = { todo: "TO DO", working: "WORKING", review: "REVIEW", passed: "PASSED", failed: "FAILED", yours: "YOUR TURN", "needs-you": "NEEDS YOU" };

/**
 * Pure: the plan as it is written on the office whiteboard: a title ("PLAN (1 / 3 done)") and up to
 * `rows` task lines, "[x]" done, "[>]" being worked on or checked, "[ ]" still to do. With more tasks
 * than rows, the lines shown are the ones around the task being worked on (the board can't scroll).
 * `current`: the index of the task being worked on (else the first one not passed); `finished`: the run is done.
 * @returns {{ title: string, lines: {text: string, mark: "x"|">"|" "}[] }}
 */
export function planBoard(tasks = [], { rows = 4, current = null, finished = false } = {}) {
  const done = tasks.filter((t) => t.state === "passed").length;
  const markOf = (t) => (t.state === "passed" ? "x" : ["working", "review"].includes(t.state) ? ">" : " ");
  const now = current ?? tasks.findIndex((t) => t.state !== "passed");
  const taskRows = finished ? Math.max(1, rows - 1) : rows;
  const start = Math.max(0, Math.min(tasks.length - taskRows, (now < 0 ? tasks.length : now) - 1));
  const lines = tasks.slice(start, start + taskRows).map((t) => ({ text: `[${markOf(t)}] ${t.n}. ${String(t.title ?? "").slice(0, 60)}`, mark: markOf(t) }));
  if (finished) lines.push({ text: "[x] Results: check Output", mark: "x" });
  return { title: finished || (tasks.length && done === tasks.length) ? "PLAN: all done!" : `PLAN (${done} / ${tasks.length} done)`, lines };
}

// ---------- walking: which way a person faces ----------

/**
 * Pure: the facing for a step of (dx, dy) office units, so people always walk forward (owner note 2026-11-30).
 * The four facings, as seen on screen:
 *   "l" +y (down-left, toward you: face and badge show)   "r" +x (down-right: face shows)
 *   "b" -y (up-right, away from you: back of the head)    "u" -x (up-left, away: back of the head, turned a quarter)
 * Uses a micro-step deadband (0.05) and 1.35x axis hysteresis around 45-degree diagonals so
 * floating-point ties never flicker 90 degrees back and forth.
 */
export function walkFacing(dx, dy, prev = "l") {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax + ay <= 0.05) return prev;
  const HYST = 1.35;
  const prevX = prev === "r" || prev === "u";
  const prevY = prev === "l" || prev === "b";
  if (prevX && ax * HYST >= ay) return dx >= 0 ? "r" : "u";
  if (prevY && ay * HYST >= ax) return dy >= 0 ? "l" : "b";
  if (ax > ay) return dx > 0 ? "r" : "u";
  return dy > 0 ? "l" : "b";
}

/** Pure: true when two facings are exact 180-degree opposites (allowed to reverse without cooldown). */
export const oppositeFacing = (a, b) => (a === "l" && b === "b") || (a === "b" && b === "l") || (a === "r" && b === "u") || (a === "u" && b === "r");

/**
 * Pure: advance a walking actor along `actor.pts` for `dt` seconds with smooth ease-in/out near
 * the start and end (first/last 8 units), a 6-unit lookahead heading, and a 0.25s facing-hold
 * cooldown to prevent rapid 90-degree twitching while still allowing immediate 180-degree reversals.
 * Returns true when the actor has reached the end of the route.
 */
export function advanceAlong(actor, baseSpeed, dt) {
  if (!actor?.pts) return true;
  if (!actor.len) return true;
  const len = actor.len;
  const rem = Math.max(0, len - actor.dist);
  const ramp = Math.min(1, Math.min(actor.dist, rem) / 8);
  const ease = 0.45 + 0.55 * ramp;
  actor.dist = Math.min(len, actor.dist + baseSpeed * ease * dt);
  const pos = along(actor.pts, actor.dist / len);
  const ahead = along(actor.pts, Math.min(1, (actor.dist + 6) / len));
  // Near the very end of the route (less than 0.2 units left to look ahead), fall back to the actual step delta.
  const dx = Math.abs(ahead.x - pos.x) + Math.abs(ahead.y - pos.y) > 0.1 ? ahead.x - pos.x : pos.x - actor.x;
  const dy = Math.abs(ahead.x - pos.x) + Math.abs(ahead.y - pos.y) > 0.1 ? ahead.y - pos.y : pos.y - actor.y;
  actor.faceHold = Math.max(0, (actor.faceHold ?? 0) - dt);
  const nextFace = walkFacing(dx, dy, actor.face ?? "l");
  if (nextFace !== actor.face && (actor.faceHold <= 0 || oppositeFacing(actor.face, nextFace))) {
    actor.face = nextFace;
    actor.faceHold = 0.25;
  }
  actor.x = pos.x;
  actor.y = pos.y;
  return actor.dist >= len;
}

/** Pure: true for the two facings that turn away from the viewer (no eyes, badge or visor glint drawn). */
export const facesAway = (facing) => facing === "b" || facing === "u";

// ---------- the token board's burn-rate graph ----------

export const BURN_POINTS = 24;

/**
 * Pure: a sparkline (a tiny line graph) of tokens used per step, like a stock tracker.
 * `history` is a list of token counts (one per AI call or update), oldest first; only the last
 * BURN_POINTS are drawn. Returns SVG-ready numbers for a `width` x `height` box (y grows down).
 * @returns {{ points: string, area: string, last: {x: number, y: number}|null, max: number, count: number, rising: boolean }}
 */
export function tokenSparkline(history = [], { width = 100, height = 30, pad = 2 } = {}) {
  const vals = (history ?? []).map((v) => Math.max(0, Number(v) || 0)).slice(-BURN_POINTS);
  if (!vals.length) return { points: "", area: "", last: null, max: 0, count: 0, rising: false };
  const max = Math.max(...vals) || 1;
  const stepX = vals.length > 1 ? (width - 2 * pad) / (vals.length - 1) : 0;
  const r1 = (n) => Math.round(n * 10) / 10;
  const pts = vals.map((v, i) => ({ x: r1(pad + i * stepX), y: r1(height - pad - (v / max) * (height - 2 * pad)) }));
  if (pts.length === 1) pts.unshift({ x: pad, y: pts[0].y }); // one value: a flat line, not a lone dot
  const points = pts.map((p) => `${p.x},${p.y}`).join(" ");
  const area = `M ${pts[0].x} ${height - pad} L ${pts.map((p) => `${p.x} ${p.y}`).join(" L ")} L ${pts.at(-1).x} ${height - pad} Z`;
  return { points, area, last: pts.at(-1), max: Math.max(...vals), count: vals.length, rising: vals.length > 1 && vals.at(-1) >= vals.at(-2) };
}

// ---------- small talk: short random phrases the office people say now and then ----------
// A fixed list written here, not an AI call, so it costs nothing. Picked by what the seat is doing.
export const OFFICE_PHRASES = {
  run: ["Almost there...", "One more line.", "This is coming together.", "Hmm, let me check that.", "Focus mode.", "Who wrote this? Oh. Me.", "Saving my work.", "Just a sec..."],
  ok: ["Done and dusted.", "That went well.", "Coffee time.", "High five!", "Checked twice.", "Nice work, team."],
  warn: ["I need a quick answer.", "Could you take a look?", "Waiting on you.", "Your call on this one."],
  back: ["Let me try that again.", "Back to the drawing board.", "Hmm, that didn't work."],
  wait: ["Looks like rain later.", "Perfect weather for coffee.", "Is it cold out, or just me?", "Sun's finally out.", "Anyone want coffee?", "Who took my stapler?", "Nice weather today.", "Did someone bring snacks?", "Ready when you are.", "Is it Friday yet?", "I love this couch.", "The plant looks happy."],
};

/**
 * Visitors who drop by the break room (not part of the team), each a small nod with no names:
 * an engineer with a gold visor, a small-town sheriff, a flight-suited pilot.
 */
export const GUESTS = [
  { name: "Visiting engineer", look: { color: "#b03a2e", skin: SKIN_TONES[5], hair: "#141414", look: "visor", jacket: null },
    lines: ["This visor picks up every heat leak in here.", "I can reroute power from the coffee maker. Give me five minutes.", "Said two hours. I'll have it done in one.", "Run a level-three diagnostic before you ship that.", "Core's humming nicely today. Oh, you mean the server.", "Let me recalibrate the sensors on that build."] },
  { name: "Town sheriff", look: { color: "#c8a165", skin: SKIN_TONES[1], hair: "#5a3a28", look: "sheriff", jacket: null },
    lines: ["Let me guess. Somebody's experiment got loose again.", "Every time something glows, I end up chasing it.", "Just a regular guy in a town full of geniuses.", "Before anything explodes: who touched it last?", "I don't need to understand it. I need it to stop.", "My kid's smarter than me. So's my house."] },
  { name: "Visiting pilot", look: { color: "#d9822b", skin: SKIN_TONES[3], hair: "#2b1d14", look: "pilot", jacket: null } },
];
OFFICE_PHRASES.guest = ["This visor sees a lot.", "Quiet town. Too quiet.", "Just landed. Coffee?", "Nice office. Very calm.", "Weather's turning, I feel it.", "Just visiting, don't mind me."];

/** Pure: pick the next visitor index, always different from `prevIndex` when there are 2+ guests. */
export function nextGuestIndex(prevIndex, count = GUESTS.length, rand = Math.random) {
  if (count <= 1) return 0;
  const pick = Math.floor(Math.min(0.999999, Math.max(0, rand())) * (count - 1));
  return prevIndex >= 0 && pick >= prevIndex ? pick + 1 : pick;
}

/** Pure: pick a walkable spot inside the break room (room 2) for a visitor to stroll to. */
export function pickBreakSpot(rand = Math.random) {
  for (let i = 0; i < 30; i++) {
    const p = { x: 200 + rand() * 54, y: 18 + rand() * 116 };
    if (walkable(p) && roomOf(p) === 2) return p;
  }
  return { x: 226, y: 86 };
}

/**
 * Pure: smooth opacity (0..1) as someone walks through the front door near DOOR_ENTRY.
 * Returns 0 when absent or "away", 0 at DOOR_ENTRY (x <= 2), and 1 once inside (x >= 10 or clear of the doorway).
 */
export function doorFadeAlpha(p) {
  if (!p || p.state === "away") return 0;
  if (p.x >= 10 || Math.abs(p.y - DOOR_ENTRY.y) >= 12) return 1;
  return Math.max(0, Math.min(1, (p.x - DOOR_ENTRY.x) / (10 - DOOR_ENTRY.x)));
}

/**
 * Pure: initial visitor state for the door-entry lifecycle ("away" | "entering" | "visiting" | "leaving").
 * Starts outside ("away") with a short cooldown so the visitor walks in through the front door,
 * or calmly inside the break room when `startInside` is true (reduced motion).
 */
export function createGuestState({ index = null, rand = Math.random, startInside = false } = {}) {
  const picked = index ?? Math.floor(Math.min(0.999999, Math.max(0, rand())) * GUESTS.length);
  const g = GUESTS[picked] ?? GUESTS[0];
  if (startInside) {
    return { state: "visiting", index: picked, name: g.name, look: g.look, x: 226, y: 86, pts: null, dist: 0, len: 0, face: "l", faceHold: 0, pause: 3, stay: 45, awayTimer: 0 };
  }
  return { state: "away", index: picked, name: g.name, look: g.look, x: DOOR_ENTRY.x, y: DOOR_ENTRY.y, pts: null, dist: 0, len: 0, face: "r", faceHold: 0, pause: 0, stay: 0, awayTimer: 1.5 + rand() * 2.5 };
}

/**
 * Pure: advance the visitor lifecycle by `dt` seconds.
 *   away -> (pick different guest, spawn at DOOR_ENTRY) -> entering (walk to break room)
 *        -> visiting (stroll and pause in break room until stay expires while idle and not talking)
 *        -> leaving (walk back to DOOR_ENTRY) -> away (cooldown outside door)
 * Guests never swap appearance while inside the office.
 */
export function stepGuest(gu, dt, { speed = 22, strollSpeed = 18, talking = false, rand = Math.random } = {}) {
  if (gu.state === "away") {
    gu.awayTimer -= dt;
    if (gu.awayTimer <= 0) {
      gu.index = nextGuestIndex(gu.index, GUESTS.length, rand);
      const g = GUESTS[gu.index] ?? GUESTS[0];
      gu.name = g.name;
      gu.look = g.look;
      gu.state = "entering";
      gu.x = DOOR_ENTRY.x;
      gu.y = DOOR_ENTRY.y;
      gu.face = "r";
      gu.faceHold = 0;
      const dest = pickBreakSpot(rand);
      gu.pts = route(DOOR_ENTRY, dest);
      gu.len = pathLength(gu.pts);
      gu.dist = 0;
      gu.stay = 30 + rand() * 30;
    }
    return gu;
  }
  if (gu.state === "entering") {
    if (!gu.pts) {
      const dest = pickBreakSpot(rand);
      gu.pts = route({ x: gu.x, y: gu.y }, dest);
      gu.len = pathLength(gu.pts);
      gu.dist = 0;
    }
    if (advanceAlong(gu, speed, dt)) {
      gu.pts = null;
      gu.state = "visiting";
      gu.pause = 3 + rand() * 5;
    }
    return gu;
  }
  if (gu.state === "visiting") {
    gu.stay -= dt;
    if (gu.pts) {
      if (advanceAlong(gu, strollSpeed, dt)) {
        gu.pts = null;
        gu.pause = 3 + rand() * 6;
      }
    } else if (gu.stay <= 0 && !talking) {
      gu.state = "leaving";
      gu.pts = route({ x: gu.x, y: gu.y }, DOOR_ENTRY);
      gu.len = pathLength(gu.pts);
      gu.dist = 0;
    } else if ((gu.pause -= dt) <= 0) {
      const dest = pickBreakSpot(rand);
      gu.pts = route({ x: gu.x, y: gu.y }, dest);
      gu.len = pathLength(gu.pts);
      gu.dist = 0;
      gu.pause = 2;
    }
    return gu;
  }
  if (gu.state === "leaving") {
    if (!gu.pts) {
      gu.pts = route({ x: gu.x, y: gu.y }, DOOR_ENTRY);
      gu.len = pathLength(gu.pts);
      gu.dist = 0;
    }
    if (advanceAlong(gu, speed, dt)) {
      gu.pts = null;
      gu.state = "away";
      gu.x = DOOR_ENTRY.x;
      gu.y = DOOR_ENTRY.y;
      gu.awayTimer = 6 + rand() * 8;
    }
    return gu;
  }
  return gu;
}

/**
 * Pure: a line about the project itself, from its plan (no AI call): the task being worked on, how many
 * are done, this seat's next one, or a nod to a teammate's notes. null when there's nothing to say.
 */
export function projectTalk(project, key, rand = Math.random) {
  const run = project?.run;
  const tasks = run?.plan?.tasks ?? [];
  if (!tasks.length) return null;
  const short = (t) => (String(t).length > 30 ? `${String(t).slice(0, 28).trimEnd()}...` : String(t));
  const opts = [];
  const cur = tasks[run.taskIndex];
  if (run.status === "running" && cur) opts.push(`Task ${cur.n}: ${short(cur.title)}`);
  const passed = tasks.filter((t) => t.state === "passed").length;
  if (passed && run.status !== "done") opts.push(`${passed} of ${tasks.length} tasks done.`);
  const mine = tasks.find((t) => t.seat === key && t.state !== "passed");
  if (mine) opts.push(`Next for me: ${short(mine.title)}`);
  const last = (run.results ?? []).at(-1);
  // results[].seat is the seat's NAME ("Researcher 2", or a custom name); `key` is its key: compare names.
  const myName = (project.seats ?? []).find((s) => seatKey(s) === key)?.name;
  if (last?.handoff && last.seat !== myName) opts.push(`Read the ${last.seat}'s notes. Helpful!`);
  if (run.status === "done") opts.push("We finished it. Nice work, team!");
  return opts.length ? opts[Math.min(opts.length - 1, Math.floor(rand() * opts.length))] : null;
}

/** Pure: one short phrase for a seat doing `tone` ("run", "ok", "warn", "back", or "wait"). `rand` gives 0 to 1. */
/** Pure: what a visitor says: their own lines if they have them, else the shared visitor lines. */
export function guestPhrase(index, rand = Math.random) {
  const list = GUESTS[index]?.lines ?? OFFICE_PHRASES.guest;
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
}

export function officePhrase(tone, rand = Math.random) {
  const list = OFFICE_PHRASES[tone] ?? OFFICE_PHRASES.wait;
  return list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
}

// ---------- the token board and the pile of failed checks ----------

/**
 * Pure: the numbers for the office's stock-market-style token board, from a project's per-AI usage
 * ({ modelId: { inTok, outTok, cost } }). Rows are sorted by tokens, biggest first.
 * @returns {{ total: number, cost: number, rows: {id: string, label: string, tokens: number, cost: number}[] }}
 */
export function tokenBoard(usage = {}, labelOf = (id) => id) {
  const rows = Object.entries(usage ?? {}).map(([id, u]) => ({ id, label: labelOf(id) ?? id, tokens: (u?.inTok ?? 0) + (u?.outTok ?? 0), cost: u?.cost ?? 0 })).filter((r) => r.tokens > 0).sort((a, b) => b.tokens - a.tokens);
  return { total: rows.reduce((n, r) => n + r.tokens, 0), cost: rows.reduce((n, r) => n + r.cost, 0), rows };
}

/**
 * Pure: the checks that are failing right now, for the pile by the Lead's door: each task that isn't
 * passed and whose last review failed something, or that is stuck or waiting on the person.
 * @returns {{ n: number, title: string, check: string, why: string }[]}
 */
export function failedChecks(project) {
  const out = [];
  for (const t of project?.run?.plan?.tasks ?? []) {
    if (t.state === "passed") continue;
    const failing = (t.lastReview ?? []).filter((c) => !c.pass);
    if (failing.length) for (const c of failing) out.push({ n: t.n, title: t.title, check: c.check, why: c.why ?? "" });
    else if (t.state === "failed" || t.state === "needs-you") out.push({ n: t.n, title: t.title, check: t.state === "failed" ? "Still failing after the last round" : "Waiting on you", why: "" });
  }
  return out;
}
