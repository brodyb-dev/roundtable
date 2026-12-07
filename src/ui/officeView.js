// officeView.js – the agent office above a project's Team board (owner-approved mockup, round 6).
//
// A small isometric office drawn on one canvas in plain code (no library, no image files):
// the Lead's office, a team floor with 8 desks (a row under the windows and a pod), and a kitchen.
// Inside walls are solid and turn see-through while someone walks behind them (like a video
// game). The office follows the theme: dark theme is night time, light theme is daytime. Each seat is a little
// voxel person wearing its AI's color. Seats that are working sit at their desk; the others wait
// in the break room and walk over when work arrives. Tasks are carried between desks as papers,
// a review that sends work back is a paper plane, and an approval is walked to the tray by the
// front door. The person can drop a note for any seat; the droid leaves it on that seat's desk.
//
// The pure parts (floor plan, routes, who is doing what, hand-offs, notes) are in
// lib/workspace/office.js and tested. This file only draws and animates. It draws about 15 times
// a second, only while the office is on screen and the window is visible; "reduce motion" shows a
// still office that changes only when something happens.
//
// NEW CONCEPT – isometric drawing: a point in the room (x, y, height z) is shown at
// screen x = OX + (x - y), screen y = OY + (x + y) / 2 - z. Boxes are drawn as three filled faces.

import {
  A, B, WALL, DESKS, LEAD, DOOR, TRAY, TRAY_STAND, BREAK_SPOTS, WALLS, route, along, pathLength, walkable, roomOf,
  seatPlaces, seatOfDesk, lookFor, seatActivity, runSnapshot, handoffs, deskNotes, awaySummary, hiddenBehind, whiteboardLines, officePhrase, guestPhrase, projectTalk, GUESTS, tokenBoard, failedChecks, BRAIN_SHELF, nodAt, shouldDrawOfficeFrame, lifelineMarks, COUCH_BACK, COUCH_FRONT,
  advanceAlong, facesAway, tokenSparkline, planBoard, TASK_STATE_WORDS, BURN_POINTS, AI_COLORS, aiFamily, createGuestState, stepGuest, doorFadeAlpha } from "../lib/workspace/office.js";
import { seatKey } from "../lib/workspace/seats.js";
import { state, on } from "../state.js";
import { weatherNow, weatherLine } from "../lib/weather.js";

const W = 432, H = 243;
const OX = 11 + B, OY = 36;
const P = (x, y, z = 0) => ({ x: OX + (x - y), y: OY + (x + y) / 2 - z });
// One window in the Lead's office, one over the desk row (trimmed to leave room for the wall clock), one over the kitchen sink (clear of the fridge).
// (The team floor's second window is the token board now.)
const WINDOWS = [{ x1: 16, x2: 44 }, { x1: 80, x2: 116 }, { x1: 214, x2: 226 }];
const ARCADE_NOD = { x: 200, y: 88, z: 16, tip: "So say we all. A chrome-trimmed space-fighter cabinet with a sweeping red Cylon eye." };
const BOARD = { x1: 136, x2: 182, z1: 20, z2: 33 }; // clear above the desk monitors (their tops reach about z 18.5 on the wall)
const WIN_Z = [12, 29];
const PIE = { x: 232, y: 5 };
const EVENT_LEN = { box: 7, ghost: 9, thump: 0.9 };
const EVENT_GAP = { box: [18, 22], ghost: [16, 20], thump: [4, 6] };
const REDUCE = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- drawing helpers ----------
const px = (c, col, x, y, w = 1, h = 1) => { c.fillStyle = col; c.fillRect(Math.round(x), Math.round(y), w, h); };
function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `rgb(${ch(n >> 16)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}
const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Crisp polygon fill, row by row (canvas paths would blur the pixel edges). */
function fillPoly(c, pts, col) {
  c.fillStyle = col;
  const ys = pts.map((p) => p.y), y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
  for (let y = y0; y < y1; y++) {
    const yc = y + 0.5, xs = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if ((a.y <= yc && b.y > yc) || (b.y <= yc && a.y > yc)) xs.push(a.x + ((yc - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((m, n) => m - n);
    for (let i = 0; i + 1 < xs.length; i += 2) { const xa = Math.round(xs[i]), xb = Math.round(xs[i + 1]); if (xb > xa) c.fillRect(xa, y, xb - xa, 1); }
  }
}
function line(c, a, b, col) {
  c.fillStyle = col;
  let x0 = Math.round(a.x), y0 = Math.round(a.y);
  const x1 = Math.round(b.x), y1 = Math.round(b.y), dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (let n = 0; n < 1500; n++) { c.fillRect(x0, y0, 1, 1); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
}
const OUTL = "rgba(24,28,40,0.78)"; // dark outlines give the furniture its 3D, drawn look
// A corner whose x + y is odd sits on a half pixel: the outline rounds it, the fill doesn't, so the fill pokes
// a pixel past the dark border (and leaves gaps under it). snap rounds the fill's corners the same way.
const snapY = (pts) => pts.map((p) => ({ x: p.x, y: Math.round(p.y) }));
function isoBox(c, x, y, z, w, d, h, top, left, right, out = OUTL, snap = false) {
  const Q = snap ? (...a) => snapY([P(...a)])[0] : P;
  const t = [Q(x, y, z + h), Q(x + w, y, z + h), Q(x + w, y + d, z + h), Q(x, y + d, z + h)];
  fillPoly(c, [Q(x, y + d, z), Q(x + w, y + d, z), t[2], t[3]], left);
  fillPoly(c, [Q(x + w, y, z), Q(x + w, y + d, z), t[2], t[1]], right);
  fillPoly(c, t, top);
  if (!out) return;
  line(c, t[0], t[1], out); line(c, t[1], t[2], out); line(c, t[2], t[3], out); line(c, t[3], t[0], out);
  line(c, Q(x, y + d, z), Q(x + w, y + d, z), out); line(c, Q(x + w, y + d, z), Q(x + w, y, z), out);
  line(c, Q(x, y + d, z), t[3], out); line(c, Q(x + w, y + d, z), t[2], out); line(c, Q(x + w, y, z), t[1], out);
}
const onBackWall = (x1, x2, z1, z2) => [P(x1, 0, z1), P(x2, 0, z1), P(x2, 0, z2), P(x1, 0, z2)];
const onLeftWall = (y1, y2, z1, z2) => [P(0, y1, z1), P(0, y2, z1), P(0, y2, z2), P(0, y1, z2)];
const floorRect = (x1, y1, x2, y2) => [P(x1, y1), P(x2, y1), P(x2, y2), P(x1, y2)];
const faceY = (x1, x2, y, z1, z2) => [P(x1, y, z1), P(x2, y, z1), P(x2, y, z2), P(x1, y, z2)];
const faceX = (x, y1, y2, z1, z2) => [P(x, y1, z1), P(x, y2, z1), P(x, y2, z2), P(x, y1, z2)];
function paper(c, x, y, w, h, col = "#f4f4f6") { px(c, col, x + 1, y, w - 2, h); px(c, col, x, y + 1, 1, h - 2); px(c, col, x + w - 1, y + 1, 1, h - 2); } // corners cut off
function envelope(c, x, y) { px(c, "#8a6a3a", x - 1, y - 1, 8, 7); px(c, "#fff6dc", x, y, 6, 5); px(c, "#d9c9a0", x + 1, y + 1, 1, 1); px(c, "#d9c9a0", x + 4, y + 1, 1, 1); px(c, "#d9c9a0", x + 2, y + 2, 2, 1); px(c, "#c0392b", x + 2, y + 3, 2, 1); }

const C = {
  floor: "#eef0f4", grout: "#dde1e8", wood: "#ecd3a8", plank: "#dfc192", carpet: "#d3d9e6", rug: "#3d4a6b", gold: "#d4af37",
  wallL: "#e4e4d6", wallR: "#f2f2e6", cap: "#ffffff", capEnd: "#a3acbf", base: "#d6d6c8", slabL: "#a9b2c4", slabR: "#8d97ab",
  deskTop: "#f2cf8f", deskTopR: "#e0b974", leg: "#e9ecf1", legS: "#cdd2db", chair: "#4a4f5e", chairS: "#3a3e4b", chairT: "#5d6375",
};
/** Night (dark theme): the room's own colors are dark, so nothing glows white. */
const CN = {
  ...C,
  floor: "#3b404c", grout: "#343945", wood: "#6a553f", plank: "#5c4935", carpet: "#383e4f", rug: "#2b3452", gold: "#b8962e",
  wallL: "#4b4f5b", wallR: "#555a67", cap: "#6c7180", capEnd: "#3b404c", base: "#41444f", slabL: "#2d323d", slabR: "#262b35",
};
const FRAME = {
  day: { frame: "#dde2eb", blind: "#eef1f5", blindLine: "#c9d1dc", sill: "#e3e3d6" },
  night: { frame: "#2c3039", blind: "#383d48", blindLine: "#4a5060", sill: "#353943" },
};
const SKYLINE = (() => {
  const r = rng(11), list = [];
  for (const w of WINDOWS) for (let x = w.x1; x < w.x2;) { const bw = 3 + Math.floor(r() * 5); list.push({ x, w: Math.min(bw, w.x2 - x), h: 3 + Math.floor(r() * 9), lit: Array.from({ length: 24 }, () => r() < 0.4), tone: Math.floor(r() * 3) }); x += bw; }
  return list;
})();

// ---------- the room (drawn once per theme) ----------
function drawShell(c, day) {
  const K = day ? C : CN, F = day ? FRAME.day : FRAME.night;
  fillPoly(c, [P(0, B), P(A, B), P(A, B, -5), P(0, B, -5)], K.slabL);
  fillPoly(c, [P(A, 0), P(A, B), P(A, B, -5), P(A, 0, -5)], K.slabR);
  fillPoly(c, floorRect(0, 0, A, B), K.floor);
  for (let x = 20; x < 190; x += 20) line(c, P(x, 0), P(x, B), K.grout);
  for (let y = 20; y < B; y += 20) line(c, P(0, y), P(190, y), K.grout);
  fillPoly(c, floorRect(190, 0, A, B), K.wood);
  for (let y = 8; y < B; y += 8) line(c, P(190, y), P(A, y), K.plank);
  fillPoly(c, floorRect(0, 0, 64, 56), K.carpet);
  fillPoly(c, floorRect(8, 8, 56, 50), K.rug);
  line(c, P(10, 10), P(54, 10), K.gold); line(c, P(54, 10), P(54, 48), K.gold); line(c, P(54, 48), P(10, 48), K.gold); line(c, P(10, 48), P(10, 10), K.gold);
  fillPoly(c, onLeftWall(0, B, 0, WALL), K.wallL);
  fillPoly(c, onBackWall(0, A, 0, WALL), K.wallR);
  fillPoly(c, onLeftWall(0, B, 0, 2), K.base); fillPoly(c, onBackWall(0, A, 0, 2), K.base);
  fillPoly(c, [P(-3, -3, WALL), P(A, -3, WALL), P(A, 0, WALL), P(0, 0, WALL), P(0, B, WALL), P(-3, B, WALL)], K.cap);
  fillPoly(c, [P(-3, B, -5), P(0, B, -5), P(0, B, WALL), P(-3, B, WALL)], K.capEnd);
  fillPoly(c, [P(A, -3, -5), P(A, 0, -5), P(A, 0, WALL), P(A, -3, WALL)], K.capEnd);
  // windows: sky, city, a rolled-up blind (dark frames at night, so they don't glare)
  for (const w of WINDOWS) {
    fillPoly(c, onBackWall(w.x1 - 2, w.x2 + 2, WIN_Z[0] - 2, WIN_Z[1] + 2), F.frame);
    for (let z = WIN_Z[0]; z < WIN_Z[1]; z++) {
      const f = (z - WIN_Z[0]) / (WIN_Z[1] - WIN_Z[0]);
      fillPoly(c, onBackWall(w.x1, w.x2, z, z + 1), day ? `rgb(${Math.round(196 - 70 * f)},${Math.round(230 - 40 * f)},${Math.round(252 - 4 * f)})` : `rgb(${Math.round(22 - 14 * f)},${Math.round(30 - 20 * f)},${Math.round(58 - 32 * f)})`);
    }
  }
  const body = day ? ["#9fb0c8", "#b3c1d6", "#8ea0bb"] : ["#141d3d", "#18234a", "#111a36"];
  for (const b of SKYLINE) {
    fillPoly(c, onBackWall(b.x, b.x + b.w, WIN_Z[0], WIN_Z[0] + b.h), body[b.tone]);
    let i = 0;
    for (let z = WIN_Z[0] + 1; z < WIN_Z[0] + b.h - 1; z += 2) for (let x = b.x + 1; x < b.x + b.w - 1; x += 2) {
      const on = b.lit[i++ % 24], p = P(x, 0, z);
      if (day) px(c, on ? "#eef4fb" : "#7f90ab", p.x, p.y); else if (on) px(c, "#f2c76b", p.x, p.y);
    }
  }
  if (day) { const s = P(110, 0, 25); px(c, "#ffe58a", s.x - 2, s.y - 2, 4, 4); } else { const m = P(88, 0, 25); px(c, "#e8e3c8", m.x - 2, m.y - 2, 4, 4); px(c, "rgb(12,18,40)", m.x, m.y - 3, 3, 3); }
  for (const w of WINDOWS) {
    fillPoly(c, onBackWall(w.x1, w.x2, WIN_Z[1] - 5, WIN_Z[1]), F.blind);
    line(c, P(w.x1, 0, WIN_Z[1] - 5), P(w.x2, 0, WIN_Z[1] - 5), F.blindLine);
    line(c, P((w.x1 + w.x2) / 2, 0, WIN_Z[0]), P((w.x1 + w.x2) / 2, 0, WIN_Z[1]), F.frame);
    fillPoly(c, onBackWall(w.x1 - 3, w.x2 + 3, WIN_Z[0] - 3, WIN_Z[0] - 1), F.sill);
  }
  // the Lead's office: a starship poster on the side wall, next to the bookshelf
  fillPoly(c, onLeftWall(28, 46, 13, 28), "#3a4152"); fillPoly(c, onLeftWall(29, 45, 14, 27), "#0d1430");
  for (const [y, z] of [[30, 26], [44, 25], [31, 15], [43, 16], [41, 26.5]]) { const p = P(0, y, z); px(c, "#9fb3e6", p.x, p.y); }
  // the ship, drawn on the wall itself (so it tilts with the poster) and centered on it: saucer, neck, hull, two engines
  fillPoly(c, onLeftWall(37.5, 44, 21, 23), "#d7dce5"); fillPoly(c, onLeftWall(38.5, 43, 22.6, 23.4), "#eef1f6");
  fillPoly(c, onLeftWall(37, 38.5, 19.5, 21), "#b9c0cc");
  fillPoly(c, onLeftWall(33, 39, 18.2, 19.6), "#c7cdd7");
  fillPoly(c, onLeftWall(30, 35.5, 23.6, 24.6), "#b9c0cc"); fillPoly(c, onLeftWall(30, 35.5, 15.4, 16.4), "#b9c0cc");
  fillPoly(c, onLeftWall(34, 35, 16.4, 23.6), "#9aa3b5");
  fillPoly(c, onLeftWall(30, 31, 23.6, 24.6), "#ff6a5a"); fillPoly(c, onLeftWall(30, 31, 15.4, 16.4), "#ff6a5a");
  // left wall: a modern front door (metal frame, frosted glass, a bar handle), a round striped shield, the whiteboard
  fillPoly(c, onLeftWall(57, 77, 0, 26), day ? "#8d97ab" : "#5f687c");
  fillPoly(c, onLeftWall(58.5, 75.5, 0, 24.5), day ? "rgba(200,222,240,0.9)" : "rgba(70,96,126,0.9)");
  fillPoly(c, onLeftWall(58.5, 75.5, 16, 17), day ? "rgba(255,255,255,0.55)" : "rgba(160,190,220,0.35)"); // a frosted band
  line(c, P(0, 67, 0), P(0, 67, 24.5), day ? "#8d97ab" : "#5f687c"); // the two door leaves
  { const hd = P(0, 69, 9); px(c, day ? "#4a4f60" : "#c9ced8", hd.x, hd.y - 6, 1, 6); const hd2 = P(0, 65, 9); px(c, day ? "#4a4f60" : "#c9ced8", hd2.x, hd2.y - 6, 1, 6); }
  // the round striped shield: clean rings on the wall, and a crisp five-point star in the blue center
  const ring = (r, col) => fillPoly(c, Array.from({ length: 28 }, (_, i) => P(0, 84 + Math.cos((i / 28) * 2 * Math.PI) * r, 17 + Math.sin((i / 28) * 2 * Math.PI) * r)), col);
  ring(7.8, "#b03024"); ring(5.8, "#eceff3"); ring(4.1, "#2a4f9e"); // three wide bands with room for the star
  // Five-point star drawn in wall (y, z) space so it shears cleanly with the rings and stays inside the blue disc.
  { const star = Array.from({ length: 10 }, (_, i) => { const a = Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 1.35 : 3.35; return P(0, 84 + Math.cos(a) * r, 17 + Math.sin(a) * r); }); fillPoly(c, star, "#ffffff"); }
  // floor: a mat inside the door, rugs under the meeting table and the dining table
  fillPoly(c, floorRect(2, 59, 12, 75), day ? "#c3cad6" : "#2b303b");
  fillPoly(c, floorRect(100, 95, 152, 127), day ? "#c9d3e6" : "#323a4c"); line(c, P(102, 97), P(150, 97), day ? "#b3bfd6" : "#3d4659"); line(c, P(102, 125), P(150, 125), day ? "#b3bfd6" : "#3d4659");
  fillPoly(c, floorRect(223, 93, 255, 123), day ? "#b9c4d6" : "#3a4256");
  // the token board: a dark stock-market-style screen on the back wall (its numbers are page text on top)
  fillPoly(c, onBackWall(BOARD.x1 - 1.5, BOARD.x2 + 1.5, BOARD.z1 - 1.5, BOARD.z2 + 1.5), "#2b2f3a");
  fillPoly(c, onBackWall(BOARD.x1, BOARD.x2, BOARD.z1, BOARD.z2), "#070b10");
  line(c, P(BOARD.x1, 0, BOARD.z1 - 1.5), P(BOARD.x2, 0, BOARD.z1 - 1.5), "#4a5060");
  // a big whiteboard (the goal or the plan is written on it by the page)
  fillPoly(c, onLeftWall(92, 142, 6, 32), "#8d97ab"); fillPoly(c, onLeftWall(93, 141, 7, 31), "#fbfbfd");
  fillPoly(c, onLeftWall(96, 138, 5, 6), "#6f788b");
  // two markers lying along the tray (drawn on the wall's slant, not as flat sideways dashes)
  line(c, P(1, 99, 6.6), P(1, 102, 6.6), "#c0392b"); line(c, P(1, 105, 6.6), P(1, 108, 6.6), "#2a4f9e");
}

// ---------- people and the droid: little voxel figures ----------
const tri = (col) => [shade(col, 1.14), col, shade(col, 0.76)];
const vbox = (c, x, y, z, w, d, h, col, out = null) => { const [t, l, r] = tri(col); isoBox(c, x, y, z, w, d, h, t, l, r, out); };
/** Sitting: how far the chest and head lean back, by which way the person faces (no stiff 90 degrees). */
const LEAN = { b: [0, 0.6], l: [0, -0.6], r: [0, 0], u: [0, 0] }; // on the couch ("r") the cushions lean, not the body: a shifted head looked detached
function person(c, x, y, z, look, o = {}) {
  const { pose = "stand", facing = "l", frame = 0, carry = false, mug = false, typing = false, reading = false } = o;
  const top = look.jacket ?? look.color, pants = "#3b4254";
  fillPoly(c, floorRect(x - 3, y - 2.5, x + 3, y + 2.5), "rgba(20,24,40,0.12)");
  // Facing "r" (+x: on the couch, walking right) or "u" (-x: walking up-left, away from you) the body is
  // turned a quarter: shoulders run along y. (Before 2026-11-30 the chest stayed sideways-on, so the arms
  // went through the chest and the backrest.) "b" and "u" face away: no eyes, badge or glint are drawn.
  const side = facing === "r" || facing === "u";
  const away = facesAway(facing);
  let bz = z + 5, lx = 0, ly = 0;
  if (pose === "sit") {
    bz = z + 4.5;
    [lx, ly] = LEAN[facing] ?? [0, 0];
    // Couch: thighs on the cushion, shins down to the floor (z is the cushion's height there).
    if (side) { vbox(c, x - 0.5, y - 2, z + 3.5, 4.5, 4, 1.5, pants); vbox(c, x + 3, y - 2, 0, 1.5, 4, z + 3.5, pants); }
    else if (facing === "l") { vbox(c, x - 1.5, y, z + 3.5, 3, 4, 1.5, pants); vbox(c, x - 1.5, y + 3, z, 3, 1.5, 3.5, pants); }
  } else {
    // Walking, the legs follow a smooth 4-beat stride (0, +0.7, 0, -0.7) driven by distance traveled.
    const stride = [0, 1, 0, -1][((frame % 4) + 4) % 4];
    const step = pose === "walk" ? stride : 0, s = step * 0.7;
    if (side) { vbox(c, x - 1 + s, y - 2, z + (step > 0 ? 0.8 : 0), 2, 1.7, 5, pants); vbox(c, x - 1 - s, y + 0.3, z + (step < 0 ? 0.8 : 0), 2, 1.7, 5, pants); }
    else { vbox(c, x - 2, y - 1 + s, z + (step > 0 ? 0.8 : 0), 1.7, 2, 5, pants); vbox(c, x + 0.3, y - 1 - s, z + (step < 0 ? 0.8 : 0), 1.7, 2, 5, pants); }
  }
  const up = typing ? frame % 2 : 0;
  const X = x + lx, Y = y + ly; // the chest, arms and head (leaning back when seated)
  if (side) {
    vbox(c, X - 1, Y - 3.6, bz + 0.8 + up, 2, 1.1, 4.6, top); // the far arm
    vbox(c, x - 1.5, y - 2.5, bz, 3, 5, 3, top); // the waist stays on the seat
    vbox(c, x - 1.5 + lx / 2, y - 2.5 + ly / 2, bz + 3, 3, 5, 3, top);
    if (look.jacket && !away) { fillPoly(c, faceX(X + 1.5, Y - 0.9, Y + 0.9, bz + 3, bz + 6), look.color); line(c, P(X + 1.5, Y, bz + 2.4), P(X + 1.5, Y, bz + 5.4), "#1c1f6b"); }
    vbox(c, X - 1, Y + 2.5, bz + 0.8 + (typing ? 1 - up : 0), 2, 1.1, 4.6, top); // the near arm
  } else {
    vbox(c, X - 3.6, Y - 1, bz + 0.8 + up, 1.1, 2, 4.6, top);
    vbox(c, x - 2.5, y - 1.5, bz, 5, 3, 3, top); // the waist stays on the seat
    vbox(c, x - 2.5 + lx / 2, y - 1.5 + ly / 2, bz + 3, 5, 3, 3, top);
    if (look.jacket && facing === "l") { fillPoly(c, faceY(X - 0.9, X + 0.9, Y + 1.5, bz + 3, bz + 6), look.color); line(c, P(X, Y + 1.5, bz + 2.4), P(X, Y + 1.5, bz + 5.4), "#1c1f6b"); }
    vbox(c, X + 2.5, Y - 1, bz + 0.8 + (typing ? 1 - up : 0), 1.1, 2, 4.6, top);
  }
  if (mug) side ? vbox(c, X + 0.2, Y + 2.6, bz + 1.6, 1.5, 1.5, 1.8, "#f4f4f6") : vbox(c, X + 2.6, Y + 0.4, bz + 1.6, 1.5, 1.5, 1.8, "#f4f4f6");
  if ((carry || reading) && !away) { if (facing === "l") vbox(c, X - 1.6, Y + 1.6, bz + 1.2, 3.2, 0.5, 4, "#fbfbfb"); else vbox(c, X + 1.6, Y - 1.6, bz + 1.2, 0.5, 3.2, 4, "#fbfbfb"); }
  const hz = bz + 6, dark = "#20232c";
  const sheriff = look.look === "sheriff";
  vbox(c, X - 2.5, Y - 2.5, hz, 5, 5, 5, look.skin);
  if (!sheriff) vbox(c, X - 2.7, Y - 2.7, hz + 4, 5.4, 5.4, 1.7, look.hair); // the sheriff's hat sits on the head itself, no hair band under it
  if (away) { // the back of the head: hair on both faces you can see
    fillPoly(c, faceY(X - 2.5, X + 2.5, Y + 2.5, hz + 0.5, hz + 4), shade(look.hair, 1.05));
    fillPoly(c, faceX(X + 2.5, Y - 2.5, Y + 2.5, hz + 0.5, hz + 4), shade(look.hair, 0.8));
  } else if (facing === "l") {
    fillPoly(c, faceX(X + 2.5, Y - 2.5, Y + 1, hz + 1, hz + 4), shade(look.hair, 0.8));
    if (look.look !== "visor") {
      const e1 = P(X - 1.2, Y + 2.5, hz + 2.7), e2 = P(X + 1.3, Y + 2.5, hz + 2.7);
      px(c, dark, e1.x, e1.y); px(c, dark, e2.x, e2.y);
      if (look.look === "glasses") { px(c, "#e3e7ee", e1.x - 1, e1.y); px(c, "#e3e7ee", e1.x + 1, e1.y); px(c, "#e3e7ee", e2.x + 1, e2.y); }
    }
  } else {
    fillPoly(c, faceY(X - 2.5, X + 1, Y + 2.5, hz + 1, hz + 4), shade(look.hair, 1.05));
    if (look.look !== "visor") {
      const e1 = P(X + 2.5, Y - 1.2, hz + 2.7), e2 = P(X + 2.5, Y + 1.3, hz + 2.7);
      px(c, dark, e1.x, e1.y); px(c, dark, e2.x, e2.y);
      if (look.look === "glasses") { px(c, "#e3e7ee", e1.x - 1, e1.y); px(c, "#e3e7ee", e2.x + 1, e2.y); }
    }
  }
  // A slim front-only gold VISOR across the eyes with a dark lower rim and temple clip, so the face stays clear.
  if (look.look === "visor" && !away) {
    if (facing === "l") {
      fillPoly(c, faceY(X - 2.3, X + 2.6, Y + 2.6, hz + 2.0, hz + 2.3), "#3a2a10");
      fillPoly(c, faceY(X - 2.3, X + 2.6, Y + 2.6, hz + 2.2, hz + 3.1), "#e5be4a");
      fillPoly(c, faceX(X + 2.6, Y + 0.7, Y + 2.6, hz + 2.2, hz + 3.0), "#b8932c");
      const v = P(X, Y + 2.6, hz + 2.7);
      px(c, "#fff5c2", v.x - 1, v.y, 2, 1);
    } else {
      fillPoly(c, faceX(X + 2.6, Y - 2.3, Y + 2.6, hz + 2.0, hz + 2.3), "#3a2a10");
      fillPoly(c, faceX(X + 2.6, Y - 2.3, Y + 2.6, hz + 2.2, hz + 3.1), "#e5be4a");
      fillPoly(c, faceY(X + 0.7, X + 2.6, Y + 2.6, hz + 2.2, hz + 3.0), "#b8932c");
      const v = P(X + 2.6, Y, hz + 2.7);
      px(c, "#fff5c2", v.x - 1, v.y, 2, 1);
    }
  }
  // The brim rests on the top of the head (hz + 5), the crown on the brim; the badge sits on the chest's front.
  if (sheriff) { vbox(c, X - 3.6, Y - 3.6, hz + 4.4, 7.2, 7.2, 0.8, "#b08a55"); vbox(c, X - 2.2, Y - 2.2, hz + 5.2, 4.4, 4.4, 2.2, "#c8a165"); if (!away) { const st = side ? P(X + 1.5, Y - 0.8, bz + 4) : P(X - 0.8, Y + 1.6, bz + 4); px(c, "#ffd23f", st.x, st.y, 2, 2); } }
  for (const [kind, col, bandH] of [["pilot", "#2b2f3a", 1.4], ["headphones", "#3b404c", 1.6]]) {
    if (look.look !== kind) continue;
    // A band over the head and a cup on each ear (the ears are on the y sides when facing right).
    if (side) { vbox(c, X - 2.9, Y - 0.5, hz + 4.6, 5.8, 1, bandH, col); vbox(c, X - 1, Y - 3.3, hz + 1.3, 2, 0.8, 2.6, col); vbox(c, X - 1, Y + 2.5, hz + 1.3, 2, 0.8, 2.6, col); }
    else { vbox(c, X - 0.5, Y - 2.9, hz + 4.6, 1, 5.8, bandH, col); vbox(c, X - 3.3, Y - 1, hz + 1.3, 0.8, 2, 2.6, col); vbox(c, X + 2.5, Y - 1, hz + 1.3, 0.8, 2, 2.6, col); }
  }
  if (mug && frame % 12 < 6) { const s = side ? P(X + 0.9, Y + 3.3, bz + 4.5) : P(X + 3.3, Y + 1.1, bz + 4.5); px(c, "rgba(235,235,240,0.8)", s.x, s.y - 1); }
}
/** The droid: white and blue with a dark outline and a silver dome, so it stands out from the floor. */
function droid(c, x, y, frame, carry) {
  const OUT = "rgba(14,18,28,0.9)";
  fillPoly(c, floorRect(x - 3.5, y - 3.5, x + 3.5, y + 3.5), "rgba(10,12,22,0.32)");
  const b = frame % 4 < 2 ? 0 : 0.6;
  isoBox(c, x - 3.2, y - 1, 0, 1.2, 2, 5, "#aab3c4", "#8892a5", "#788296", OUT); isoBox(c, x + 2, y - 1, 0, 1.2, 2, 5, "#aab3c4", "#8892a5", "#788296", OUT);
  isoBox(c, x - 2, y - 2, 1 + b, 4, 4, 6, "#f4f7fb", "#cfd8e6", "#b9c4d6", OUT);
  fillPoly(c, faceY(x - 1.4, x + 0.6, y + 2, 2.2 + b, 6 + b), "#1f4fb0"); fillPoly(c, faceX(x + 2, y - 1.2, y + 0.8, 3 + b, 6 + b), "#1f4fb0");
  px(c, "#d9e3f5", P(x - 0.4, y + 2, 4 + b).x, P(x - 0.4, y + 2, 4 + b).y);
  isoBox(c, x - 2, y - 2, 7 + b, 4, 4, 1.6, "#c9d0dc", "#a7b0bf", "#929cad", OUT);
  isoBox(c, x - 1.3, y - 1.3, 8.6 + b, 2.6, 2.6, 0.9, "#1f4fb0", "#183f8d", "#143579", OUT);
  const e = P(x - 0.4, y + 2, 8 + b), l = P(x + 1.1, y + 2, 8 + b);
  px(c, "#111", e.x, e.y, 1, 1); px(c, frame % 6 < 3 ? "#ff4a4a" : "#7aa7ff", l.x, l.y);
  if (carry) { const p = P(x, y, 13); envelope(c, p.x - 3, p.y - 3); }
}

// ---------- furniture ----------
function chairSeat(c, p) { line(c, P(p.x, p.y, 0), P(p.x, p.y, 4), "#4a4f60"); line(c, P(p.x - 3, p.y, 0), P(p.x + 3, p.y, 0), "#4a4f60"); line(c, P(p.x, p.y - 3, 0), P(p.x, p.y + 3, 0), "#4a4f60"); isoBox(c, p.x - 3, p.y - 3, 4, 6, 6, 1.5, C.chairT, C.chair, C.chairS); }
// Chair backs tilt back a little (two parts, the top one further back), like a real office chair.
function chairBack(c, p) { isoBox(c, p.x - 3, p.y + 2, 5.5, 6, 1.5, 4.5, C.chair, C.chairS, C.chairS); isoBox(c, p.x - 3, p.y + 2.8, 10, 6, 1.5, 4, C.chair, C.chairS, C.chairS); }
/** The back of a chair whose person faces the room (it's behind them, on the -y side). */
function chairBackF(c, p) { isoBox(c, p.x - 3, p.y - 3.5, 5.5, 6, 1.5, 4.5, C.chair, C.chairS, C.chairS); isoBox(c, p.x - 3, p.y - 4.3, 10, 6, 1.5, 4, C.chair, C.chairS, C.chairS); }
function plant(c, x, y, t, size = 1) {
  isoBox(c, x, y, 0, 8 * size, 8 * size, 8 * size, "#f4f5f8", "#dfe2e8", "#c9ced8");
  const top = P(x + 4 * size, y + 4 * size, 8 * size), sway = Math.sin(t * 1.3 + x);
  const leaf = (dx, dy, col, m) => { for (let i = 0; i < m; i++) { const q = i / m; px(c, col, top.x + dx * i + Math.round(sway * q * q * 1.5), top.y + dy * i, 2, 2); } };
  const n = Math.round(7 * size);
  leaf(0, -2, "#2f8a55", n); leaf(-1.3, -1.6, "#3fa366", n); leaf(1.3, -1.6, "#3fa366", n); leaf(-2, -0.8, "#2f8a55", n - 2); leaf(2, -0.8, "#5cc283", n - 2);
}
const WALL_COL = { day: ["#ffffff", "#e6e6da", "#efefe3"], night: ["#6c7182", "#4a4f5d", "#545969"] };
/** A solid inside wall (with its doorways), drawn at `alpha`: see-through while someone is behind it. */
function solidWall(c, w, alpha, day) {
  if (alpha <= 0.02) return;
  const [top, left, right] = day ? WALL_COL.day : WALL_COL.night;
  const edge = day ? "rgba(70,76,92,0.6)" : "rgba(10,12,20,0.65)";
  const T = 3; // wall thickness
  // A wall section: its faces, then one clean line along the top front edge and at its open end.
  // (Outlining every edge of a thin wall drew two lines a pixel apart, which looked dashed and broken.)
  const section = (s0, s1, z0, h) => {
    if (w.axis === "x") {
      isoBox(c, w.at - T / 2, s0, z0, T, s1 - s0, h, top, left, right, null);
      line(c, P(w.at + T / 2, s0, z0 + h), P(w.at + T / 2, s1, z0 + h), edge);
      line(c, P(w.at - T / 2, s1, z0 + h), P(w.at + T / 2, s1, z0 + h), edge);
    } else {
      isoBox(c, s0, w.at - T / 2, z0, s1 - s0, T, h, top, left, right, null);
      line(c, P(s0, w.at + T / 2, z0 + h), P(s1, w.at + T / 2, z0 + h), edge);
      line(c, P(s1, w.at - T / 2, z0 + h), P(s1, w.at + T / 2, z0 + h), edge);
    }
  };
  c.globalAlpha = alpha;
  let s0 = w.from;
  for (const [g0, g1] of [...(w.gaps ?? []), [w.to, w.to]]) {
    if (g0 > s0) {
      section(s0, g0, 0, w.h);
      if (w.axis === "x") line(c, P(w.at + T / 2, g0, 0), P(w.at + T / 2, g0, w.h), edge); else line(c, P(g0, w.at + T / 2, 0), P(g0, w.at + T / 2, w.h), edge);
    }
    s0 = g1;
  }
  // Doorways: a header so the wall line runs on, and a modern glass door slid half open.
  for (const [g0, g1] of w.gaps ?? []) {
    section(g0, g1, w.h - 3, 3);
    const mid = (g0 + g1) / 2, glass = day ? "rgba(150,200,255,0.28)" : "rgba(120,170,230,0.22)", metal = day ? "#8d97ab" : "#7d869a";
    if (w.axis === "x") {
      fillPoly(c, faceX(w.at, g0 + 0.5, mid, 0, w.h - 3), glass);
      line(c, P(w.at, mid, 0), P(w.at, mid, w.h - 3), metal); line(c, P(w.at, g0 + 0.5, 0), P(w.at, mid, 0), metal);
      const hd = P(w.at, mid - 2, 10); px(c, metal, hd.x, hd.y - 3, 1, 4);
    } else {
      fillPoly(c, faceY(g0 + 0.5, mid, w.at, 0, w.h - 3), glass);
      line(c, P(mid, w.at, 0), P(mid, w.at, w.h - 3), metal);
    }
  }
  c.globalAlpha = 1;
}
/** The black classic car poster, on the kitchen side of its wall (above the couch). */
function kitchenWallArt(c, alpha) {
  if (alpha < 0.6) return; // the wall is see-through right now: what hangs on it isn't drawn (no smeared poster)
  c.globalAlpha = alpha;
  fillPoly(c, faceX(191, 44, 66, 14, 21.5), "#3a2a20"); fillPoly(c, faceX(191, 45, 65, 18, 21), "#e2875b"); fillPoly(c, faceX(191, 45, 65, 14.5, 18), "#2b2b35");
  const s = P(191, 55, 17);
  px(c, "#0b0b0d", s.x - 8, s.y - 2, 16, 3); px(c, "#0b0b0d", s.x - 4, s.y - 4, 8, 2); px(c, "#c9ced8", s.x - 8, s.y + 1, 16, 1); px(c, "#f2b45a", s.x - 6, s.y - 9, 3, 2);
  c.globalAlpha = 1;
}

// ---------- the token board's numbers and graphs ----------
/** 80200 -> "80.2k", 1500000 -> "1.50M", small numbers as they are. */
const fmtTokens = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e4 ? `${(n / 1e3).toFixed(1)}k` : n.toLocaleString());
// Tokens used per update, per project folder, kept while the app is open (so switching projects keeps
// each one's graph). The last BURN_POINTS are kept; nothing is saved to disk.
const BURN = new Map();
const SVG_NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs) => { const e = document.createElementNS(SVG_NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };

/** The small graph on the wall board: a green line with a soft fill, stretched to fit (no labels). */
function boardSpark(burn) {
  const s = tokenSparkline(burn, { width: 100, height: 30 });
  const svg = svgEl("svg", { class: "ws-board-spark", viewBox: "0 0 100 30", preserveAspectRatio: "none", "aria-hidden": "true" });
  for (const y of [8, 15, 22]) svg.append(svgEl("line", { x1: 0, x2: 100, y1: y, y2: y, class: "ws-spark-grid" }));
  if (s.count) svg.append(svgEl("path", { d: s.area, class: "ws-spark-area" }), svgEl("polyline", { points: s.points, class: "ws-spark-line" }));
  else svg.append(svgEl("line", { x1: 2, x2: 98, y1: 28, y2: 28, class: "ws-spark-line is-flat" })); // no calls yet: a flat line
  return svg;
}

/** The bigger graph in the token board's card: gridlines, a 0 / half / top scale, and a dot on the newest value. */
function burnChart(burn) {
  const w = 280, h = 90, left = 34;
  const s = tokenSparkline(burn, { width: w - left, height: h, pad: 6 });
  const svg = svgEl("svg", { class: "ws-burn-chart", viewBox: `0 0 ${w} ${h}`, role: "img", "aria-label": `Tokens per update, the last ${s.count}: highest ${fmtTokens(s.max)}, newest ${fmtTokens(burn.at(-1))}` });
  const g = svgEl("g", { transform: `translate(${left},0)` });
  for (const [f, label] of [[0, s.max], [0.5, s.max / 2], [1, 0]]) {
    const y = 6 + f * (h - 12);
    g.append(svgEl("line", { x1: 0, x2: w - left, y1: y, y2: y, class: "ws-spark-grid" }));
    const t = svgEl("text", { x: -4, y: y + 3, "text-anchor": "end", class: "ws-burn-axis" });
    t.textContent = fmtTokens(Math.round(label)); // inside the moved group, so x -4 is just left of the graph
    g.append(t);
  }
  g.append(svgEl("path", { d: s.area, class: "ws-spark-area" }), svgEl("polyline", { points: s.points, class: "ws-spark-line" }), svgEl("circle", { cx: s.last.x, cy: s.last.y, r: 3, class: "ws-spark-dot" }));
  svg.append(g);
  return svg;
}

// ---------- the office ----------
let current = null; // one office at a time (the open project's)

/**
 * The office element for a project, kept between redraws so the people keep walking.
 * @param {object} p  the project
 * @param {{busy?: boolean, liveSeat?: string|null, approvals?: number, onNote: (seat, text) => void}} ctx
 */
export function officeFor(p, ctx) {
  if (!current || current.folder !== p.folder) { current?.destroy(); current = new Office(p.folder); }
  current.update(p, ctx);
  return current.root;
}

// A seat read, saved or suggested a Brain note: the shelf in the office glows (seatBrain.js sends it).
on("brain-beam", (ev) => ev && current?.glowShelf(ev.direction));

/** Stop drawing (the Projects page closed or another project opened). */
export function stopOffice() {
  current?.destroy();
  current = null;
}

class Office {
  constructor(folder) {
    this.folder = folder;
    this.root = document.createElement("div");
    this.root.className = "ws-office";
    this.box = document.createElement("div");
    this.box.className = "ws-office-scene";
    this.box.setAttribute("role", "img");
    this.zoomer = document.createElement("div");
    this.zoomer.className = "ws-office-zoomer";
    this.cv = document.createElement("canvas");
    this.cv.width = W;
    this.cv.height = H;
    this.c = this.cv.getContext("2d");
    this.ov = document.createElement("div");
    this.ov.className = "ws-office-ov";
    this.ov.setAttribute("aria-hidden", "true");
    this.zoomer.append(this.cv, this.ov);
    const ctl = document.createElement("div");
    ctl.className = "ws-office-zoom";
    for (const [z, label, text] of [["in", "Zoom in", "+"], ["out", "Zoom out", "−"], ["fit", "Show the whole office", "Fit"], ["expand", "Expand office to full window", "Expand"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.z = z;
      b.setAttribute("aria-label", label);
      if (z === "expand") {
        b.setAttribute("aria-pressed", "false");
        this.expandBtn = b;
      }
      b.textContent = text;
      ctl.append(b);
    }
    this.expanded = false;
    this.away = document.createElement("div");
    this.away.className = "ws-office-away";
    this.away.hidden = true;
    // When the goal is too long for the whiteboard: an AI can write a short version (cost shown first, by the page).
    this.shortBtn = document.createElement("button");
    this.shortBtn.type = "button";
    this.shortBtn.className = "ws-office-shorten";
    this.shortBtn.textContent = "Shorten the goal for the board";
    this.shortBtn.hidden = true;
    this.shortBtn.addEventListener("click", () => this.ctx?.onShortenGoal?.());
    this.box.append(this.zoomer, ctl, this.away, this.shortBtn);
    this.mailWrap = this.mailbar();
    this.root.append(this.box, this.mailWrap);
    // overlay pieces (positioned in office pixels, scaled with the office)
    const add = (cls, text = "") => { const e = document.createElement("div"); e.className = cls; e.textContent = text; e.hidden = true; this.ov.append(e); return e; };
    this.wb = add("ws-office-wb");
    this.wb.hidden = false;
    this.place(this.wb, P(0, 141, 31.5));
    this.wb.style.width = `${(48 / W) * 100}%`;
    this.tags = new Map();
    this.bubs = [add("ws-office-bub"), add("ws-office-bub")];
    // Clickable done bubble (on zoomer, outside aria-hidden overlay, so pointer and keyboard users can open Output).
    this.done = document.createElement("button");
    this.done.type = "button";
    this.done.className = "ws-office-bub is-ok is-click";
    this.done.textContent = "Results published · Check Output";
    this.done.title = "Result ready";
    this.done.hidden = true;
    this.done.addEventListener("click", () => { if (this.expanded) this.setExpanded(false); this.ctx?.onOpenOutput?.(); });
    this.zoomer.append(this.done);
    this.place(this.done, P(176, 130, 16));
    this.askBub = document.createElement("button");
    this.askBub.type = "button";
    this.askBub.className = "ws-office-bub is-warn is-click";
    this.askBub.textContent = "Lead has questions · Reply";
    this.askBub.title = "Answer the Lead's questions";
    this.askBub.hidden = true;
    this.askBub.addEventListener("click", () => {
      if (this.expanded) this.setExpanded(false);
      this.ctx?.onFocusNote?.("team", "");
    });
    this.zoomer.append(this.askBub);
    this.place(this.askBub, P(176, 130, 16));
    this.beep = add("ws-office-bub is-droid", "bweep!");
    this.nom = add("ws-office-bub is-ghost", "nom nom");
    this.noteBub = add("ws-office-bub is-note");
    this.chat = add("ws-office-bub is-chat");
    this.chatSay = null; // { key, text, until }
    this.chatNext = 6 + Math.random() * 6;
    this.guest = createGuestState();
    this.trayBub = add("ws-office-bub is-warn", "Needs your OK");
    this.place(this.trayBub, P(8, 86, 14));
    this.extraTag = add("ws-office-extra");
    // The token board's text (on the wall screen), like a stock ticker.
    this.board = add("ws-office-board");
    this.board.hidden = false;
    this.place(this.board, P(BOARD.x1, 0, BOARD.z2));
    this.board.style.width = `${((BOARD.x2 - BOARD.x1) / W) * 100}%`;
    // The pile of failed checks by the Lead's door: hover or focus it to see them, and send the Lead a note.
    this.pile = document.createElement("div");
    this.pile.className = "ws-office-pile";
    this.pile.hidden = true;
    this.pileBtn = document.createElement("button");
    this.pileBtn.type = "button";
    this.pileBtn.className = "ws-office-pile-btn";
    this.pilePanel = document.createElement("div");
    this.pilePanel.className = "ws-office-pile-panel";
    this.pilePanel.id = `ws-pile-${Math.random().toString(36).slice(2, 8)}`;
    this.pileBtn.setAttribute("aria-describedby", this.pilePanel.id);
    this.pileBtn.addEventListener("click", () => this.pile.classList.toggle("is-open"));
    this.pile.append(this.pileBtn, this.pilePanel);
    this.zoomer.append(this.pile);
    this.place(this.pile, P(69, 26, 9));
    this.place(this.extraTag, P(186, 92, 0));
    // The two wall boards are small and slanted: point at one, focus it or click it, and a flat card shows
    // everything on it in normal-size text (owner-approved mockup 3, 2026-11-30).
    this.wbPop = this.boardPopover("ws-office-hit-wb", "Read the whiteboard: the goal and the plan", "left", () => this.fillWbCard());
    this.place(this.wbPop.hit, P(0, 141, 31.5));
    this.wbPop.hit.style.width = this.wb.style.width;
    this.wbPop.hit.style.height = `${(24 / H) * 100}%`; // the board is 24 office pixels tall (sizes in %: the hit areas sit outside the overlay that has --s)
    this.tbPop = this.boardPopover("ws-office-hit-board", "Read the token board: tokens and spending", "right", () => this.fillBoardCard());
    this.place(this.tbPop.hit, P(BOARD.x1, 0, BOARD.z2));
    this.tbPop.hit.style.width = this.board.style.width;
    this.tbPop.hit.style.height = `${((BOARD.z2 - BOARD.z1) / H) * 100}%`;
    // state
    this.seats = [];
    this.places = {};
    this.looks = {};
    this.activity = {};
    this.actors = {};
    this.transfers = [];
    this.snapshot = null;
    this.notes = {};
    this.knownNotes = null;
    this.readSeen = new Set();
    this.reading = null; // { seat, text, until }
    this.mailQueue = [];
    this.mail = null; // the note the droid is carrying
    this.dr = { x: 90, y: 86, pts: null, dist: 0, len: 0, pause: 1, beep: 0, carry: false };
    this.wallA = WALLS.map(() => 0.94); // how solid each inside wall is drawn (see-through while someone is behind it)
    this.wallT = null;
    this.taken = new Set(); // kitchen spots someone is sitting at now
    this.clock = 0;
    this.events = { box: { next: 6 + Math.random() * 8, t: -1 }, ghost: { next: 12 + Math.random() * 10, t: -1 }, thump: { next: 3 + Math.random() * 3, t: -1 } };
    this.frame = 0;
    this.t = performance.now() / 1000;
    this.view = { z: 1, tx: 0, ty: 0 };
    this.day = null;
    this.visible = true;
    this.lastTick = 0;
    this.raf = 0;
    this.awaySnap = null;
    // zoom, expand and drag
    ctl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b?.dataset.z) return;
      if (b.dataset.z === "expand") { this.setExpanded(!this.expanded); return; }
      const r = this.box.getBoundingClientRect();
      if (b.dataset.z === "fit") this.zoomTo(1);
      else this.zoomTo(this.view.z * (b.dataset.z === "in" ? 1.5 : 1 / 1.5), r.width / 2, r.height / 2);
    });
    this.onKey = (e) => {
      if (e.key === "Escape" && this.expanded && !e.defaultPrevented) {
        e.preventDefault();
        this.setExpanded(false);
        this.expandBtn?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", this.onKey);
    this.box.addEventListener("dblclick", (e) => { if (e.target.closest("button, .ws-office-card")) return; const r = this.box.getBoundingClientRect(); this.view.z > 1.05 ? this.zoomTo(1) : this.zoomTo(2.2, e.clientX - r.left, e.clientY - r.top); });
    let drag = null;
    this.box.addEventListener("pointerdown", (e) => { if (this.view.z <= 1 || e.target.closest("button, .ws-office-card")) return; drag = { x: e.clientX, y: e.clientY, tx: this.view.tx, ty: this.view.ty }; this.box.setPointerCapture(e.pointerId); this.box.classList.add("is-grab"); });
    this.box.addEventListener("pointermove", (e) => { if (!drag) return; this.view.tx = drag.tx + e.clientX - drag.x; this.view.ty = drag.ty + e.clientY - drag.y; this.applyView(); });
    const endDrag = () => { drag = null; this.box.classList.remove("is-grab"); };
    // Point at a nod (the towel, the cube, the arcade cabinet...) and its note shows as the picture's tooltip.
    this.box.addEventListener("mousemove", (e) => {
      if (drag) return;
      const r = this.zoomer.getBoundingClientRect();
      const sx = ((e.clientX - r.left) / r.width) * W;
      const sy = ((e.clientY - r.top) / r.height) * H;
      const nod = nodAt(sx, sy, P);
      const ap = P(ARCADE_NOD.x, ARCADE_NOD.y, ARCADE_NOD.z);
      const tip = nod?.tip ?? (Math.hypot(ap.x - sx, ap.y - sy) <= 13 ? ARCADE_NOD.tip : "");
      if (this.box.title !== tip) this.box.title = tip;
    });
    this.box.addEventListener("pointerup", endDrag);
    this.box.addEventListener("pointercancel", endDrag);
    // drop a note on someone
    this.box.addEventListener("dragover", (e) => { if ([...(e.dataTransfer?.types ?? [])].includes("application/x-roundtable-note")) { e.preventDefault(); this.box.classList.add("is-drop"); } });
    this.box.addEventListener("dragleave", () => this.box.classList.remove("is-drop"));
    this.box.addEventListener("drop", (e) => {
      if (![...(e.dataTransfer?.types ?? [])].includes("application/x-roundtable-note")) return;
      e.preventDefault();
      e.stopPropagation(); // not a file drop into the project
      this.box.classList.remove("is-drop");
      const r = this.zoomer.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * W, y = ((e.clientY - r.top) / r.height) * H;
      const near = this.seats.filter((s) => this.actors[seatKey(s)]).map((s) => { const a = this.actors[seatKey(s)], q = P(a.x, a.y, 10); return { s, d: Math.hypot(q.x - x, q.y - y) }; }).sort((a, b) => a.d - b.d)[0];
      if (!near) return;
      if (this.ctx?.unifiedComposer && !this.expanded && this.ctx?.onDropOnSeat) {
        this.ctx.onDropOnSeat(near.s);
        return;
      }
      this.noteTo = seatKey(near.s);
      this.syncTo();
      this.sendNote();
    });
    // only draw while it's on screen and the window is visible
    this.io = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => { this.visible = es.some((x) => x.isIntersecting); this.kick(); }) : null;
    this.io?.observe(this.box);
    this.ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { const s = String(this.box.clientWidth / W); this.ov.style.setProperty("--s", s); this.zoomer.style.setProperty("--s", s); this.applyView(); }) : null;
    this.ro?.observe(this.box);
    this.onVis = () => {
      if (!this.root.isConnected) return;
      if (document.hidden) { this.awaySnap = this.stats(); return; }
      const line2 = this.awaySnap && performance.now() - this.awaySnap.at > 4000 ? awaySummary(this.awaySnap, this.stats()) : "";
      if (line2) { this.away.replaceChildren(Object.assign(document.createElement("b"), { textContent: "While you were away: " }), line2, this.closeBtn()); this.away.hidden = false; }
      this.kick();
    };
    document.addEventListener("visibilitychange", this.onVis);
    this.themeWatch = new MutationObserver(() => this.kick());
    this.themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  closeBtn() {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "icon-btn";
    b.setAttribute("aria-label", "Dismiss");
    b.textContent = "×";
    b.addEventListener("click", () => (this.away.hidden = true));
    return b;
  }

  /**
   * A wall board's reader card: an invisible button over the board (it zooms and pans with the office)
   * and a flat card in the office's corner. Pointing at the board or focusing it shows the card; a click
   * keeps it open until a second click, Close or Escape. `fill` writes the card's content when it opens.
   */
  boardPopover(cls, label, side, fill) {
    const hit = document.createElement("button");
    hit.type = "button";
    hit.className = `ws-office-hit ${cls}`;
    hit.setAttribute("aria-label", label);
    hit.setAttribute("aria-expanded", "false");
    const card = document.createElement("div");
    card.className = `ws-office-card is-${side}`;
    card.id = `ws-card-${Math.random().toString(36).slice(2, 8)}`;
    card.setAttribute("role", "region");
    card.setAttribute("aria-label", label);
    card.hidden = true;
    hit.setAttribute("aria-controls", card.id);
    const pop = { hit, card, pinned: false, timer: 0, key: null, fill };
    pop.show = (on) => {
      clearTimeout(pop.timer);
      if (on && card.hidden) { pop.key = null; fill(); } // fresh content each time it opens
      card.hidden = !on;
      hit.setAttribute("aria-expanded", String(on));
      if (!on) pop.pinned = false;
    };
    // Close a moment after the pointer or focus leaves, unless it moved onto the card (or the card is pinned).
    const later = () => {
      clearTimeout(pop.timer);
      pop.timer = setTimeout(() => { if (!pop.pinned && !card.matches(":hover") && !hit.matches(":hover") && !card.contains(document.activeElement) && document.activeElement !== hit) pop.show(false); }, 250);
    };
    hit.addEventListener("mouseenter", () => pop.show(true));
    hit.addEventListener("focus", () => pop.show(true));
    hit.addEventListener("click", () => { const pin = card.hidden || !pop.pinned; pop.show(pin); pop.pinned = pin; });
    for (const el of [hit, card]) {
      el.addEventListener("mouseleave", later);
      el.addEventListener("focusout", later);
      el.addEventListener("keydown", (e) => { if (e.key === "Escape" && !card.hidden) { e.stopPropagation(); pop.show(false); if (card.contains(document.activeElement)) hit.focus({ preventScroll: true }); } });
    }
    card.addEventListener("mouseenter", () => clearTimeout(pop.timer));
    this.zoomer.append(hit);
    this.box.append(card);
    return pop;
  }

  /** The top of a reader card: its title and a Close button. */
  cardHead(pop, title) {
    const close = document.createElement("button");
    close.type = "button";
    close.className = "icon-btn";
    close.setAttribute("aria-label", "Close");
    close.textContent = "×";
    close.addEventListener("click", () => { pop.show(false); pop.hit.focus({ preventScroll: true }); });
    const head = document.createElement("div");
    head.className = "ws-office-card-head";
    head.append(Object.assign(document.createElement("b"), { textContent: title }), close);
    return head;
  }

  /** The whiteboard's card: the whole goal and the whole plan, with each task's state. */
  fillWbCard() {
    const p = this.project, tasks = p?.run?.plan?.tasks ?? [], pop = this.wbPop;
    const short = !this.shortBtn.hidden;
    const done = p?.run?.status === "done";
    const key = JSON.stringify([p?.goal, p?.run?.status, tasks.map((t) => [t.n, t.title, t.state]), short]);
    if (key === pop.key) return;
    pop.key = key;
    const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
    const parts = [this.cardHead(pop, "Whiteboard"), el("span", "ws-office-card-label", "Goal"), el("p", "ws-office-card-goal", p?.goal || "No goal yet. Tell the table what to make.")];
    if (tasks.length || done) {
      const passed = tasks.filter((t) => t.state === "passed").length;
      parts.push(el("span", "ws-office-card-label", done && !tasks.length ? "Plan (all done!)" : `Plan (${passed} / ${tasks.length} done)`));
      const list = document.createElement("ol");
      list.className = "ws-office-card-plan";
      for (const t of tasks) {
        const li = document.createElement("li");
        li.append(el("span", `ws-office-card-state s-${t.state ?? "todo"}`, TASK_STATE_WORDS[t.state] ?? String(t.state ?? "TO DO").toUpperCase()), el("span", "", `${t.n}. ${t.title}`));
        list.append(li);
      }
      if (done) {
        const li = document.createElement("li");
        li.append(el("span", "ws-office-card-state s-passed", "DONE"), el("span", "", "Results published - check Output"));
        list.append(li);
      }
      parts.push(list);
    }
    if (done && this.ctx?.onOpenOutput) {
      const openOut = el("button", "btn btn-primary", "Open Output");
      openOut.type = "button";
      openOut.addEventListener("click", () => { pop.show(false); if (this.expanded) this.setExpanded(false); this.ctx?.onOpenOutput?.(); });
      parts.push(openOut);
    }
    if (short) {
      const b = el("button", "btn", "Shorten the goal for the board");
      b.type = "button";
      b.addEventListener("click", () => this.ctx?.onShortenGoal?.());
      parts.push(b);
    }
    pop.card.replaceChildren(...parts);
  }

  /** The token board's card: totals, a bigger burn-rate graph, and each AI's tokens and cost. */
  fillBoardCard() {
    const tb = tokenBoard(this.project?.usage, this.ctx?.labelOf), pop = this.tbPop, burn = BURN.get(this.folder) ?? [];
    const key = JSON.stringify([tb.total, tb.cost, burn.length, burn.at(-1)]);
    if (key === pop.key) return;
    pop.key = key;
    const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
    const sums = el("p", "ws-office-card-sums", "");
    sums.append(el("b", "", `${fmtTokens(tb.total)} tokens`), ` · $${tb.cost.toFixed(4)} spent`, burn.length ? ` · +${fmtTokens(burn.at(-1))} in the last update` : "");
    const parts = [this.cardHead(pop, "Live token and spend tracker"), sums, el("span", "ws-office-card-label", "Burn rate (tokens per update, newest on the right)")];
    if (burn.length >= 2) parts.push(burnChart(burn));
    else parts.push(el("p", "faint", "The graph fills in as the team makes AI calls while this project is open. It starts fresh each time the app opens."));
    parts.push(el("span", "ws-office-card-label", "Each AI"));
    const list = document.createElement("ul");
    list.className = "ws-office-card-models";
    for (const r of tb.rows) {
      const li = document.createElement("li");
      const dot = el("i", "", "");
      dot.style.background = AI_COLORS[aiFamily(r.id)];
      li.append(dot, el("span", "", r.label), el("span", "ws-office-card-num", `${fmtTokens(r.tokens)} tok`), el("span", "ws-office-card-num", r.cost ? `$${r.cost.toFixed(4)}` : "free"));
      list.append(li);
    }
    if (!tb.rows.length) list.append(el("li", "faint", "No tokens used yet."));
    parts.push(list);
    pop.card.replaceChildren(...parts);
  }

  /** Pop the office out to fill the window, or put it back in place. */
  setExpanded(on) {
    const next = Boolean(on);
    if (next === this.expanded) return;
    this.expanded = next;
    if (next) {
      this.boxAnchor = document.createComment("office-scene");
      this.box.parentNode?.insertBefore(this.boxAnchor, this.box);
      this.lightbox = document.createElement("div");
      this.lightbox.className = "ws-office-lightbox";
      this.lightbox.addEventListener("click", (e) => { if (e.target === this.lightbox) this.setExpanded(false); });
      this.lightbox.append(this.box);
      document.body.append(this.lightbox);
    } else {
      if (this.boxAnchor?.parentNode) {
        this.boxAnchor.parentNode.insertBefore(this.box, this.boxAnchor);
        this.boxAnchor.remove();
      }
      this.lightbox?.remove();
      this.boxAnchor = null;
      this.lightbox = null;
    }
    this.box.classList.toggle("is-expanded", this.expanded);
    if (this.expandBtn) {
      this.expandBtn.textContent = this.expanded ? "Restore" : "Expand";
      this.expandBtn.setAttribute("aria-pressed", String(this.expanded));
      this.expandBtn.setAttribute("aria-label", this.expanded ? "Restore office size" : "Expand office to full window");
    }
    const s = String((this.box.clientWidth || W) / W);
    this.ov.style.setProperty("--s", s);
    this.zoomer.style.setProperty("--s", s);
    this.applyView();
  }

  destroy() {
    if (this.expanded) this.setExpanded(false);
    clearTimeout(this.wbPop?.timer);
    clearTimeout(this.tbPop?.timer);
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.io?.disconnect();
    this.ro?.disconnect();
    this.themeWatch.disconnect();
    document.removeEventListener("visibilitychange", this.onVis);
    document.removeEventListener("keydown", this.onKey);
  }

  /** The note bar under the office: an envelope to drag, the note, who it's for, and Drop note. */
  mailbar() {
    const bar = document.createElement("div");
    bar.className = "ws-office-mail";
    const env = document.createElement("div");
    env.className = "ws-office-env";
    env.draggable = true;
    env.title = "Drag onto someone in the office";
    env.innerHTML = '<svg viewBox="0 0 24 18" width="24" height="18" aria-hidden="true"><rect x="1" y="1" width="22" height="16" rx="2" fill="#fff6dc" stroke="#8a6a3a" stroke-width="1.5"/><path d="M2 2l10 8 10-8" fill="none" stroke="#8a6a3a" stroke-width="1.5"/><circle cx="12" cy="12" r="2" fill="#c0392b"/></svg>';
    env.addEventListener("dragstart", (e) => { e.dataTransfer.setData("application/x-roundtable-note", "1"); e.dataTransfer.effectAllowed = "copy"; });
    this.noteInput = document.createElement("input");
    this.noteInput.className = "input ws-office-note";
    this.noteInput.maxLength = 300;
    this.noteInput.placeholder = "Write a note for one of the team";
    this.noteInput.setAttribute("aria-label", "Your note");
    this.noteInput.addEventListener("keydown", (e) => { if (e.key === "Enter") this.sendNote(); });
    this.toGroup = document.createElement("div");
    this.toGroup.className = "ws-office-to";
    this.toGroup.setAttribute("role", "radiogroup");
    this.toGroup.setAttribute("aria-label", "Send the note to");
    const send = document.createElement("button");
    send.type = "button";
    send.className = "btn btn-primary";
    send.textContent = "Drop note";
    send.addEventListener("click", () => this.sendNote());
    this.hint = document.createElement("p");
    this.hint.className = "faint ws-office-hint";
    this.hint.textContent = "Drag the envelope onto anyone in the office, or pick a name and press Drop note. The droid leaves it on their desk.";
    bar.append(env, this.noteInput, this.toGroup, send);
    const wrap = document.createElement("div");
    wrap.append(bar, this.hint);
    return wrap;
  }

  syncTo() {
    const keys = this.seats.filter((s) => s.modelId).map(seatKey);
    if (!keys.includes(this.noteTo)) this.noteTo = keys.find((k) => k !== "lead") ?? keys[0];
    const want = this.seats.filter((s) => s.modelId).map((s) => `${seatKey(s)}:${s.name}`).join("|");
    if (want !== this.toKey) {
      this.toKey = want;
      this.toGroup.replaceChildren(...this.seats.filter((s) => s.modelId).map((s) => {
        const b = document.createElement("button");
        b.type = "button";
        b.setAttribute("role", "radio");
        b.dataset.key = seatKey(s);
        b.textContent = s.name;
        b.addEventListener("click", () => { this.noteTo = seatKey(s); this.syncTo(); });
        b.addEventListener("keydown", (e) => {
          const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
          if (!step) return;
          e.preventDefault();
          const all = [...this.toGroup.children], next = all[(all.indexOf(b) + step + all.length) % all.length];
          this.noteTo = next.dataset.key;
          this.syncTo();
          next.focus();
        });
        return b;
      }));
    }
    for (const b of this.toGroup.children) { const on = b.dataset.key === this.noteTo; b.setAttribute("aria-checked", String(on)); b.tabIndex = on ? 0 : -1; }
  }

  sendNote() {
    const text = this.noteInput.value.trim();
    const seat = this.seats.find((s) => seatKey(s) === this.noteTo);
    if (!seat) return;
    if (!text) { this.noteInput.focus(); this.hint.textContent = "Write the note first, then drop it."; return; }
    // The page says whether it took the note; only then is the box cleared (a busy table keeps your text).
    if (this.ctx?.onNote?.(seat, text) === false) return;
    this.noteInput.value = "";
    this.hint.textContent = `Note dropped for the ${seat.name}. The droid is taking it to their desk.`;
  }

  stats() {
    const p = this.project;
    return {
      at: performance.now(),
      passed: (p?.run?.plan?.tasks ?? []).filter((t) => t.state === "passed").length,
      notesRead: (p?.messages ?? []).filter((m) => m.kind === "note" && m.readAt).length,
      approvals: this.ctx?.approvals ?? 0,
      spent: p?.spentTotal ?? p?.run?.spent ?? 0,
      status: p?.run?.status,
    };
  }

  /** New data from the project (called on every redraw of the Projects page). */
  update(p, ctx) {
    this.project = p;
    this.ctx = ctx;
    // When the page provides one unified composer below the office, hide the duplicate mail bar here.
    if (this.mailWrap) this.mailWrap.hidden = Boolean(ctx?.ambient || !ctx?.onNote || (ctx?.unifiedComposer && !this.expanded));
    this.seats = p.seats ?? [];
    const { places, extra } = seatPlaces(this.seats);
    this.places = places;
    this.extra = extra;
    this.looks = Object.fromEntries(this.seats.map((s) => [seatKey(s), lookFor(s)]));
    this.activity = seatActivity(p, { busy: ctx.busy, liveSeat: ctx.liveSeat });
    this.leadKey = this.seats.find((s) => s.role === "lead") ? seatKey(this.seats.find((s) => s.role === "lead")) : null;
    for (const s of this.seats) {
      const k = seatKey(s);
      if (!places[k] || this.actors[k]) continue;
      const home = this.homeOf(k);
      this.actors[k] = { x: home.x, y: home.y, pts: null, dist: 0, len: 0, speed: 40, tasks: [], carry: null, face: "l", faceHold: 0 };
    }
    for (const k of Object.keys(this.actors)) if (!places[k]) delete this.actors[k];
    // hand-offs since the last update
    const snap = runSnapshot(p.run);
    for (const hnd of handoffs(this.snapshot, snap, this.leadKey)) {
      if (!this.actors[hnd.from] || !this.places[hnd.to]) continue;
      if (hnd.kind === "plane") this.transfers.push({ ...hnd, start: this.t, dur: 1.4 });
      else this.actors[hnd.from].tasks.push({ to: this.places[hnd.to].stand, carry: hnd.label });
    }
    this.snapshot = snap;
    // notes: new ones are delivered by the droid; a note being read shows in a bubble
    this.notes = deskNotes(p.messages);
    const ids = Object.values(this.notes).map((n) => n.id);
    if (!this.knownNotes) { this.knownNotes = new Set(ids); this.delivered = new Set(ids); }
    for (const [name, n] of Object.entries(this.notes)) {
      if (!this.knownNotes.has(n.id)) { this.knownNotes.add(n.id); const seat = this.seats.find((s) => s.name === name); if (seat && this.places[seatKey(seat)]) this.mailQueue.push({ id: n.id, key: seatKey(seat), text: n.text }); }
      if (n.readAt && !this.readSeen.has(n.id)) { this.readSeen.add(n.id); if (!REDUCE() && Date.now() - Date.parse(n.readAt) < 15000) { const seat = this.seats.find((s) => s.name === name); if (seat) this.reading = { key: seatKey(seat), text: n.text, until: this.t + 3.5 }; } }
    }
    if (ctx.liveSeat && ctx.busy && !REDUCE()) {
      const seat = this.seats.find((s) => s.name === ctx.liveSeat), n = this.notes[ctx.liveSeat];
      if (seat && n && this.delivered.has(n.id) && !n.readAt && (!this.reading || this.reading.key !== seatKey(seat))) this.reading = { key: seatKey(seat), text: n.text, until: this.t + 3 };
    }
    this.syncTo();
    this.box.setAttribute("aria-label", this.describe());
    this.kick();
  }

  describe() {
    const parts = this.seats.filter((s) => this.places[seatKey(s)]).map((s) => {
      const a = this.activity[seatKey(s)];
      return `${s.name} ${a?.atWork ? (this.places[seatKey(s)].lead ? "in the Lead's office" : "at their desk") : "in the break room"}, ${a?.status ?? "ready"}`;
    });
    return `The team's office. ${parts.join("; ")}. By the Lead's office, the Brain shelf lights up when an agent reads, saves or suggests a note.`;
  }

  homeOf(k) {
    const place = this.places[k];
    if (!place) return { x: 120, y: 110 };
    if (this.asker() === k) return TRAY_STAND;
    if (place.lead) return place.seat;
    return this.activity[k]?.atWork ? place.seat : place.breakSpot;
  }

  /** The seat that asked for an approval now: the seat doing the current task. */
  asker() {
    if (!this.ctx?.approvals) return null;
    const run = this.project?.run;
    const t = run?.plan?.tasks?.[run.taskIndex];
    const k = t && t.seat !== "you" ? t.seat : null;
    return k && this.places[k] ? k : null;
  }

  kick() {
    if (!this.root.isConnected && this.expanded) this.setExpanded(false);
    if (!this.root.isConnected && this.shell) return; // not on the page: nothing to draw
    const day = document.documentElement.dataset.theme === "light";
    if (day !== this.day) { this.day = day; this.shell = document.createElement("canvas"); this.shell.width = W; this.shell.height = H; drawShell(this.shell.getContext("2d"), day); this.box.classList.toggle("is-day", day); }
    if (REDUCE()) { this.settle(); this.render(); return; } // a still office: everyone where they belong
    if (!this.raf && this.visible && !document.hidden) this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  /** Reduce motion: no walking; everyone is simply where they belong. */
  settle() {
    for (const k of Object.keys(this.actors)) { const a = this.actors[k], h = this.homeOf(k); Object.assign(a, { x: h.x, y: h.y, pts: null, tasks: [], carry: null, faceHold: 0 }); }
    this.guest = createGuestState({ index: this.guest?.index, startInside: true });
    if (this.mailQueue.length) for (const m of this.mailQueue.splice(0)) this.delivered.add(m.id);
    this.transfers = [];
  }

  loop(now) {
    this.raf = 0;
    if (!this.root.isConnected) { if (this.expanded) this.setExpanded(false); return; }
    if (document.hidden || !this.visible) return; // stopped until shown again (kick)
    if (shouldDrawOfficeFrame(now, this.lastTick, { calm: state.settings.calmOffice === true })) { // about 15 frames a second (7 in Calm office)
      const t = now / 1000, dt = Math.min(0.25, t - this.t);
      this.t = t;
      this.lastTick = now;
      this.frame++;
      this.step(dt);
      this.render();
    }
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  walk(a, to, speed, carry = null) { a.pts = route({ x: a.x, y: a.y }, to); a.len = pathLength(a.pts); a.dist = 0; a.speed = speed; a.carry = carry; }

  step(dt) {
    for (const k of Object.keys(this.actors)) {
      const a = this.actors[k];
      if (a.pts) {
        if (advanceAlong(a, a.speed, dt)) { a.pts = null; a.carry = null; }
        continue;
      }
      if (a.tasks.length) { const job = a.tasks.shift(); this.walk(a, job.to, 46, job.carry); continue; }
      const home = this.homeOf(k);
      if (Math.hypot(a.x - home.x, a.y - home.y) > 1) this.walk(a, home, 42, this.asker() === k ? "Needs your OK" : null);
    }
    this.transfers = this.transfers.filter((x) => this.t < x.start + x.dur);
    if (this.reading && this.t > this.reading.until) this.reading = null;
    // Small talk: every 10-20 seconds someone who isn't walking says something short.
    if (this.chatSay && this.clock > this.chatSay.until) this.chatSay = null;
    if (!this.chatSay && this.clock > this.chatNext) {
      const here = this.seats.map((s) => seatKey(s)).filter((k) => this.actors[k] && !this.actors[k].pts && this.reading?.key !== k);
      if (this.guest.state === "visiting" && !this.guest.pts) here.push("guest");
      const k = here[Math.floor(Math.random() * here.length)];
      // Half the time they talk about the project itself (from its plan; no AI call), otherwise small talk.
      const wx = weatherNow(state.settings); // real outside weather (Settings > Appearance), else null
      const idle = (this.activity[k]?.tone ?? "wait") === "wait";
      const talk = k === "guest" ? guestPhrase(this.guest.index, Math.random) : (wx && idle && Math.random() < 0.3 && weatherLine(wx)) || (Math.random() < 0.5 && projectTalk(this.project, k, Math.random)) || officePhrase(this.activity[k]?.tone, Math.random);
      if (k) this.chatSay = { key: k, text: talk, until: this.clock + 3.5 };
      this.chatNext = this.clock + 10 + Math.random() * 10;
    }
    // Visitor lifecycle: enters through the front door, strolls the break room, leaves out the door, then swaps while away.
    stepGuest(this.guest, dt, { talking: this.chatSay?.key === "guest" });
    if (this.chatSay?.key === "guest" && this.guest.state === "away") this.chatSay = null;
    // the droid: delivers notes, otherwise wanders
    const d = this.dr;
    if (d.pts) {
      d.dist += 26 * dt;
      const pos = along(d.pts, d.dist / (d.len || 1));
      d.x = pos.x;
      d.y = pos.y;
      if (d.dist >= d.len) { d.pts = null; this.droidArrived(); }
    } else if (d.pause > 0) d.pause -= dt;
    else this.droidNext();
    if (!d.pts && !this.mail && this.mailQueue.length && d.pause > 0.3) d.pause = 0.3;
    d.beep = Math.max(0, d.beep - dt);
    this.clock += dt;
    for (const [name, e] of Object.entries(this.events)) {
      if (e.t >= 0) { e.t += dt; if (e.t > EVENT_LEN[name]) { e.t = -1; e.next = this.clock + EVENT_GAP[name][0] + Math.random() * EVENT_GAP[name][1]; } }
      else if (state.settings.calmOffice === true) e.next = Math.max(e.next, this.clock + EVENT_GAP[name][0]); // Calm office: no surprise visits (and none piled up for later)
      else if (this.clock >= e.next) e.t = 0;
    }
  }

  droidGo(p) { const d = this.dr; d.pts = route({ x: d.x, y: d.y }, p); d.len = pathLength(d.pts); d.dist = 0; }
  droidNext() {
    const d = this.dr;
    if (!this.mail && this.mailQueue.length) { this.mail = { ...this.mailQueue.shift(), phase: "toDoor" }; return this.droidGo(DOOR); }
    if (this.mail?.phase === "pickup") { this.mail.phase = "toDesk"; d.carry = true; const s = this.places[this.mail.key]?.stand ?? DOOR; return this.droidGo({ x: s.x, y: s.y + 3 }); }
    d.beep = Math.random() < 0.35 ? 1.3 : 0;
    for (let i = 0; i < 30; i++) { const p = { x: 4 + Math.random() * 250, y: 30 + Math.random() * 114 }; if (walkable(p) && roomOf(p) !== 0) return this.droidGo(p); }
    d.pause = 1;
  }
  droidArrived() {
    const d = this.dr;
    if (this.mail?.phase === "toDoor") { this.mail.phase = "pickup"; d.pause = 0.6; return; }
    if (this.mail?.phase === "toDesk") { this.delivered.add(this.mail.id); this.mail = null; d.carry = false; d.beep = 1.2; d.pause = 1.2; return; }
    d.pause = 0.4 + Math.random() * 2.8;
  }

  // ----- drawing -----
  render() {
    const c = this.c, f = this.frame, t = this.t;
    c.clearRect(0, 0, W, H);
    if (this.shell) c.drawImage(this.shell, 0, 0);
    this.windowLife(c, f, t);
    this.wallClock(c); // on the wall, under everything that stands in front of it
    if (this.mail && (this.mail.phase === "toDoor" || this.mail.phase === "pickup")) { const p = P(4, 67, 0); envelope(c, p.x - 3, p.y - 4); }
    this.taken = new Set();
    for (const s of this.seats) { const k = seatKey(s), a = this.actors[k], spot = this.places[k]?.breakSpot; if (a && spot && !a.pts && Math.hypot(a.x - spot.x, a.y - spot.y) < 1) this.taken.add(spot); }
    this.fadeWalls();
    const items = this.furniture(t);
    // people: at a desk they're drawn with their chair; otherwise standing, sitting in the break room, or walking
    for (const s of this.seats) {
      const k = seatKey(s), a = this.actors[k], place = this.places[k];
      if (!a || !place) continue;
      if (!a.pts && Math.hypot(a.x - place.seat.x, a.y - place.seat.y) < 1) continue;
      const spot = place.breakSpot, atBreak = spot && !a.pts && Math.hypot(a.x - spot.x, a.y - spot.y) < 1;
      const look = this.looks[k], reading = this.reading?.key === k;
      const atTable = atBreak && spot.pose === "sit" && spot.face === "b"; // at the dining table: drawn with its chair
      // On the couch: drawn after its back and cushions (depth COUCH_BACK) and before its front arm (COUCH_FRONT).
      items.push({ region: roomOf(a), depth: a.x + a.y, draw: () => atTable
        ? (chairSeat(c, a), person(c, a.x, a.y, 0, look, { pose: "sit", facing: "b", reading, frame: f }), chairBack(c, a))
        : atBreak
        ? person(c, a.x, a.y, spot.pose === "sit" ? 1.5 : 0, look, { pose: spot.pose === "sit" ? "sit" : "stand", facing: spot.pose === "sit" ? "r" : "l", mug: spot.pose === "mug", reading, frame: f })
        : person(c, a.x, a.y, 0, look, { pose: a.pts ? "walk" : "stand", facing: a.face ?? "l", frame: a.pts ? Math.floor(a.dist / 3.5) : 0, carry: Boolean(a.carry), reading }) });
    }
    const gu = this.guest;
    if (gu.state !== "away") {
      const ga = doorFadeAlpha(gu);
      if (ga > 0.02) {
        items.push({ region: roomOf(gu), depth: gu.x + gu.y, draw: () => {
          c.save();
          c.globalAlpha = ga;
          person(c, gu.x, gu.y, 0, gu.look, { pose: gu.pts ? "walk" : "stand", facing: gu.face ?? "l", frame: gu.pts ? Math.floor(gu.dist / 3.5) : 0 });
          c.restore();
        } });
      }
    }
    const d = this.dr;
    items.push({ region: roomOf(d), depth: d.x + d.y, draw: () => droid(c, d.x, d.y, d.pts ? Math.floor(t * 8) : 0, d.carry) });
    for (const reg of [0, 1, 2]) {
      items.filter((i) => i.region === reg).sort((a, b) => a.depth - b.depth).forEach((i) => i.draw());
      if (reg === 0) { solidWall(c, WALLS[0], this.wallA[0], this.day); solidWall(c, WALLS[1], this.wallA[1], this.day); }
      if (reg === 1) solidWall(c, WALLS[2], this.wallA[2], this.day); // (the car poster that hung here read as a ceiling light: removed)
    }
    // paper planes, the hungry ghost
    let plane = null;
    for (const x of this.transfers) {
      const q = (t - x.start) / x.dur, a = this.actors[x.from], b = this.places[x.to]?.seat;
      if (!a || !b || q < 0 || q >= 1) continue;
      const A1 = P(a.x, a.y, 16), B1 = P(b.x, b.y, 16), mx = (A1.x + B1.x) / 2, my = Math.min(A1.y, B1.y) - 30;
      const qx = (1 - q) * (1 - q) * A1.x + 2 * (1 - q) * q * mx + q * q * B1.x, qy = (1 - q) * (1 - q) * A1.y + 2 * (1 - q) * q * my + q * q * B1.y, dir = B1.x < A1.x ? -1 : 1;
      px(c, "#ffffff", qx - 3 * dir, qy, 6, 1); px(c, "#ffffff", qx - dir, qy - 1, 3, 1); px(c, "#c9c9cf", qx - 2 * dir, qy + 1, 3, 1);
      plane = { x: qx, y: qy, label: x.label };
    }
    const eating = this.ghost(c);
    if (!this.day) {
      // Uniform night wash over the whole room: no post-furniture window cutout that bleeds through the fridge or monitors.
      c.fillStyle = "rgba(10,14,32,0.24)";
      c.fillRect(0, 0, W, H);
      for (const s of this.seats) { const k = seatKey(s), pl = this.places[k]; if (pl?.desk && pl.desk.face !== "f" && this.activity[k]?.atWork && this.activity[k].tone === "run") this.screen(c, pl.desk, k); }
    }
    this.overlay(plane, eating);
  }

  /** Walls go see-through (smoothly) while a person, visitor or the droid is behind them on screen. */
  fadeWalls() {
    const dt = this.wallT === null ? 0 : Math.min(0.25, Math.max(0, this.t - this.wallT));
    this.wallT = this.t;
    const who = [...Object.values(this.actors), this.dr, ...(this.guest.state !== "away" ? [this.guest] : [])];
    this.wallA = WALLS.map((w, i) => {
      const target = who.some((a) => hiddenBehind(w, a)) ? 0.28 : 0.94;
      return REDUCE() || !dt ? target : this.wallA[i] + (target - this.wallA[i]) * Math.min(1, dt * 6);
    });
  }

  /** The clock between the team window and the token board, drawn flat on the wall, showing the real time. */
  wallClock(c) {
    // r 5.4 with a 0.9 bezel: sits cleanly in the wall gap between the trimmed window (x 118) and the token board (x 134.5), clear of monitor tops.
    const cx = 126.5, cz = 25, r = 5.4;
    const disc = (rad, col) => fillPoly(c, Array.from({ length: 24 }, (_, i) => P(cx + Math.cos((i / 24) * 2 * Math.PI) * rad, 0, cz + Math.sin((i / 24) * 2 * Math.PI) * rad)), col);
    disc(r + 0.9, "#242936"); // outer dark bezel, crisp on both light and dark walls
    disc(r + 0.3, "#6d768a"); // thin metallic inner ring
    disc(r, "#f8f9fc");
    for (const [dx, dz, big] of [[0, r - 1.0, true], [r - 1.0, 0, false], [0, -(r - 1.0), false], [-(r - 1.0), 0, false]]) {
      const q = P(cx + dx, 0, cz + dz);
      px(c, "#3b4252", q.x, q.y, big ? 2 : 1, 1);
    }
    const now = new Date(), min = now.getMinutes() + now.getSeconds() / 60, hr = (now.getHours() % 12) + min / 60;
    const hand = (turns, len, col) => line(c, P(cx, 0, cz), P(cx + Math.sin(turns * 2 * Math.PI) * len, 0, cz + Math.cos(turns * 2 * Math.PI) * len), col);
    hand(min / 60, r * 0.78, "#d94832");
    hand(hr / 12, r * 0.50, "#1d2230");
    const hub = P(cx, 0, cz);
    px(c, "#1d2230", hub.x, hub.y);
  }

  windowLife(c, f, t) {
    c.save();
    c.beginPath();
    for (const w of WINDOWS) { const q = onBackWall(w.x1, w.x2, WIN_Z[0] + 3, WIN_Z[1] - 7); c.moveTo(q[0].x, q[0].y); q.slice(1).forEach((p) => c.lineTo(p.x, p.y)); c.closePath(); }
    c.clip();
    if (!this.day) for (let i = 0; i < 12; i++) { const p = P(82 + ((i * 37) % 100), 0, 16 + ((i * 7) % 6)); if ((Math.floor(t * 2) + i) % 7) px(c, i % 3 ? "#8fa3d6" : "#e6ecff", p.x, p.y); }
    else for (const [z, sp] of [[19, 3], [17, 2]]) { const p = P(80 + ((t * sp + z * 9) % 120), 0, z); px(c, "#ffffff", p.x, p.y, 8, 2); px(c, "#ffffff", p.x + 2, p.y - 1, 4, 1); }
    const pass = Math.floor((t * 12) / 160), s = P(76 + ((t * 12) % 160), 0, 19);
    if ((pass * 7919) % 5 < 2) { px(c, "#b9c0cc", s.x - 4, s.y, 8, 2); px(c, "#8fd3ff", s.x - 1, s.y - 1, 3, 1); for (let i = 0; i < 3; i++) px(c, (f + i) % 3 ? "#4ade80" : "#ffe066", s.x - 3 + i * 2, s.y + 2); }
    else { px(c, this.day ? "#6b7690" : "#9aa3b8", s.x - 3, s.y, 6, 2); px(c, this.day ? "#ffffff" : "#7aa7ff", s.x - 4, s.y, 1, 2); }
    c.restore();
    if (!this.day && f % 16 < 8) { const tall = SKYLINE.reduce((m, b) => (b.h > m.h ? b : m)); const p = P(tall.x + 1, 0, WIN_Z[0] + tall.h + 1); px(c, "#ff4a4a", p.x, p.y); }
  }

  screen(c, d, k) {
    const a = k ? this.activity[k] : null, working = a?.atWork && a.tone === "run", color = k ? this.looks[k].color : "#7aa7ff";
    const q = [P(d.x + 6, d.y + 3.1, 12), P(d.x + 18, d.y + 3.1, 12), P(d.x + 18, d.y + 3.1, 19), P(d.x + 6, d.y + 3.1, 19)];
    fillPoly(c, q, !a ? "#1d2533" : a.tone === "ok" ? "#123a24" : a.tone === "back" ? "#3a1818" : working ? shade(color, 0.32) : "#1d2533");
    if (working) {
      fillPoly(c, [P(d.x + 4, d.y + 3.5, 10), P(d.x + 20, d.y + 3.5, 10), P(d.x + 20, d.y + 10, 10), P(d.x + 4, d.y + 10, 10)], hexA(color, 0.16));
      for (let i = 0; i < 3; i++) { const w = 3 + ((this.frame + i * 3 + d.x) % 7); line(c, P(d.x + 7, d.y + 3.1, 17.5 - i * 2), P(d.x + 7 + w, d.y + 3.1, 17.5 - i * 2), shade(color, 1.15)); }
    } else if (a?.tone === "ok") { const p = P(d.x + 12, d.y + 3.1, 15.5); for (const [dx, dy] of [[-2, 0], [-1, 1], [0, 0], [1, -1], [2, -2]]) px(c, "#4ade80", p.x + dx, p.y + dy); }
  }

  noteOnDesk(c, x, y, z, k) {
    const seat = this.seats.find((s) => seatKey(s) === k), n = seat ? this.notes[seat.name] : null;
    if (!n || !this.delivered.has(n.id)) return;
    const p = P(x, y, z);
    px(c, "#ffe066", p.x - 2, p.y - 2, 5, 4); px(c, "#e6c23d", p.x - 2, p.y + 1, 5, 1); px(c, "#8a7a2a", p.x - 1, p.y - 1, 3, 1);
  }

  /** Everything that stands on the floor, with a depth so people walk behind and in front of it. */
  furniture(t) {
    const c = this.c, items = [];
    const add = (x, y, region, draw, depth = x + y) => items.push({ region, depth, draw });
    const occupant = new Map(Object.entries(this.places).filter(([, pl]) => pl.desk).map(([k, pl]) => [pl.desk, k]));
    // the Lead's office: bookshelf, a filing cabinet with the cat, a plant, the coat rack, the desk
    add(4, 16, 0, () => this.bookshelf(c));
    add(54, 5, 0, () => { isoBox(c, 48, 1, 0, 12, 8, 18, "#e6eaf2", "#d0d5df", "#bcc3cf"); /* a step darker than white, so its edges read in daylight */ for (const z of [5, 11]) line(c, P(52, 9, z + 2), P(56, 9, z + 2), "#8d94a3"); this.cat(c, P(54, 5, 18), t); });
    add(56, 44, 0, () => plant(c, 52, 40, t));
    add(42, 6, 0, () => this.coatRack(c, P(42, 6))); // in the back corner, clear of the poster (sorted where it stands, so the cabinet is drawn over it)
    add(LEAD.seat.x, LEAD.seat.y, 0, () => this.leadChair(c, t), 44);
    add(30, 29, 0, () => this.leadDesk(c, t), 59);
    // the team floor: the desk row under the windows and the pod
    DESKS.forEach((desk) => {
      const k = occupant.get(desk) ?? null, seat = seatOfDesk(desk);
      if (desk.face === "f") {
        add(seat.x, seat.y, 1, () => this.deskChairF(c, seat, k), seat.x + seat.y);
        add(desk.x + 12, desk.y + 6, 1, () => this.deskF(c, desk, k), desk.x + desk.y + 18);
      } else {
        add(desk.x + 12, desk.y + 6, 1, () => this.desk(c, desk, k), desk.x + desk.y + 18);
        add(seat.x, seat.y, 1, () => this.deskChair(c, seat, k), seat.x + seat.y - 0.5);
      }
    });
    add(126, 111, 1, () => this.meetingTable(c));
    add(69, 26, 1, () => this.failPile(c));
    // the water cooler by the kitchen doorway, the copier at the end of the kitchen wall
    add(184, 92, 1, () => { isoBox(c, 181, 89, 0, 6, 6, 11, "#e9ecf1", "#cfd5df", "#b9c0cc"); isoBox(c, 182, 90, 11, 4, 4, 6, "#8fcbff", "#64aef0", "#4f97da"); const p = P(187, 91, 7); px(c, "#c0392b", p.x, p.y); px(c, "#2a4f9e", p.x, p.y + 2); });
    add(179, 137, 1, () => { isoBox(c, 172, 130, 0, 14, 14, 8, "#e2e6ef", "#cdd2dc", "#b9bfcb"); isoBox(c, 174, 132, 8, 10, 10, 5, "#d6dbe4", "#bfc5d0", "#aab1bd"); if (this.project?.run?.status === "done" && this.frame % 20 < 14) { const p = P(179, 137, 13); paper(c, p.x - 3, p.y - 2, 7, 3); } const l = P(184, 132, 12); px(c, "#4ade80", l.x, l.y); });
    add(TRAY.x, TRAY.y, 1, () => { const waiting = (this.ctx?.approvals ?? 0) > 0; isoBox(c, 4, 82, 0, 8, 8, 5, "#e9ecf1", "#cfd5df", "#b9c0cc"); isoBox(c, 5, 83, 5, 6, 6, 1.2, waiting ? "#ffd27a" : "#e9ecf1", waiting ? "#e0a030" : "#cfd5df", waiting ? "#c58a20" : "#b9c0cc"); { const q = P(8, 86, 6.4); paper(c, q.x - 3, q.y - 2, 6, 3); paper(c, q.x - 2, q.y - 3, 6, 3); } if (waiting) { const p = P(8, 86, 8); paper(c, p.x - 3, p.y - 2, 6, 3); if (this.frame % 10 < 6) fillPoly(c, floorRect(2, 80, 14, 92), "rgba(242,180,90,0.18)"); } });
    add(67, 8, 1, () => { const p = P(67, 8); px(c, "#cfd5df", p.x - 2, p.y - 8, 5, 8); px(c, "#9aa0ab", p.x, p.y - 12, 1, 4); px(c, "#2f6b3d", p.x - 1, p.y - 24, 3, 12); px(c, "#8dffa4", p.x, p.y - 24, 1, 12); }); // the green laser sword on its stand, by the Lead's office wall (clear of Desk 1)
    add(70, 140, 1, () => plant(c, 66, 136, t, 1.1));
    add(32, 60, 1, () => this.brainShelf(c, t)); // the Brain shelf, against the Lead's office wall
    add(32, 66, 1, () => this.shelfFloorGlow(c, t), 0); // its pool of light: on the floor, under anyone walking by
    add(155, 137, 1, () => this.weightedCube(c));
    add(141, 111, 1, () => this.dinos(c), 1 + 141 + 111); // on the meeting table, drawn after it
    // the kitchen: cabinets and counter (sink, coffee maker, microwave, the pie), upper cabinets, the fridge
    add(216, 5, 2, () => {
      isoBox(c, 196, 0, 0, 40, 10, 9, "#e9e3d6", "#c9b48f", "#b89f76");
      for (const x of [204, 212, 220, 228]) line(c, P(x, 10, 1), P(x, 10, 8), "#8c7550");
      for (const x of [202, 210, 218, 226, 234]) { const h2 = P(x, 10, 6); px(c, "#5a4a33", h2.x, h2.y); }
      isoBox(c, 195.5, -0.5, 9, 41, 11, 1.5, "#f4f5f8", "#d9dde4", "#c9ced8");
      fillPoly(c, [P(218, 2, 10.6), P(228, 2, 10.6), P(228, 8, 10.6), P(218, 8, 10.6)], "#9aa3b5");
      { const f2 = P(223, 1.5, 11), tap = this.day ? "#6f7685" : "#c9ced8"; px(c, tap, f2.x, f2.y - 4, 1, 4); px(c, tap, f2.x, f2.y - 4, 3, 1); } // darker by day, so it shows against the sky
      isoBox(c, 198, 2, 10.5, 7, 6, 9, "#3a4052", "#2b3040", "#232838");
      const m = P(201, 8, 12); px(c, "#e9e9ee", m.x, m.y, 2, 2);
      isoBox(c, 206, 1, 10.5, 9, 7, 5, "#d9dde4", "#bfc5cf", "#aab1bd"); fillPoly(c, faceY(207, 213, 8, 11.5, 14.5), "#2b2f3a");
      const pie = P(PIE.x, PIE.y, 10.5); px(c, "#d9a05b", pie.x - 3, pie.y - 2, 7, 3); px(c, "#f2c77e", pie.x - 3, pie.y - 2, 7, 1); px(c, "#8e2a3a", pie.x - 2, pie.y - 1, 2, 1); px(c, "#8e2a3a", pie.x + 1, pie.y - 1, 2, 1);
      isoBox(c, 196, 0, 20, 16, 6, 10, "#efe9dc", "#d6caa9", "#c4b690"); line(c, P(204, 6, 21), P(204, 6, 29), "#9c845e");
      { const h1 = P(203, 6, 23), h2 = P(205, 6, 23); px(c, "#5a4a33", h1.x, h1.y); px(c, "#5a4a33", h2.x, h2.y); }
      // the coffee's steam rises in front of the upper cabinet (drawn after it; before, it rose inside the cabinet and hid)
      for (let i = 0; i < 3; i++) { const q = (t * 0.8 + i / 3) % 1, st = P(202, 8, 19 + q * 6); px(c, this.day ? "rgba(150,158,172,0.75)" : "rgba(220,224,232,0.8)", st.x + Math.round(Math.sin(q * 6 + i)), st.y); }
    });
    add(248, 6, 2, () => { const [ft, fl, fr] = this.day ? ["#e2e7ee", "#c9d1dc", "#aab4c3"] : ["#b8c1cf", "#9aa4b4", "#7e8899"]; isoBox(c, 240, 0, 0, 16, 12, 32, ft, fl, fr); /* theme-aware solid steel faces */ line(c, P(240, 12, 20), P(256, 12, 20), "#8d94a3"); line(c, P(243, 12, 24), P(243, 12, 30), "#6f7685"); line(c, P(243, 12, 8), P(243, 12, 17), "#6f7685"); const mg = P(250, 12, 26); px(c, "#ffd23f", mg.x, mg.y, 2, 2); px(c, "#ff5fa2", mg.x + 3, mg.y + 4, 2, 2); });
    // the couch: back, seat cushions and the far arm first; the near arm is its own item, drawn after
    // anyone sitting on the couch (one item for the whole couch put it all behind or all in front of them)
    add(198, 55, 2, () => { isoBox(c, 193, 40, 0, 3, 30, 13, "#7fd0cd", "#62b4b1", "#4a9490", OUTL, true); isoBox(c, 196, 43, 0, 7, 24, 5, "#6cc0bd", "#57a8a5", "#4a9490", OUTL, true); line(c, P(196, 55, 5), P(203, 55, 5), "#3f8784"); isoBox(c, 193, 40, 0, 10, 3, 9, "#7fd0cd", "#62b4b1", "#4a9490", OUTL, true); }, COUCH_BACK);
    add(198, 68, 2, () => isoBox(c, 193, 67, 0, 10, 3, 9, "#7fd0cd", "#62b4b1", "#4a9490", OUTL, true), COUCH_FRONT);
    add(218, 56, 2, () => { isoBox(c, 212, 49, 0, 12, 14, 5, "#f2cf8f", "#e0b974", "#c9a05c", OUTL, true); const m = P(217, 55, 5); px(c, "#e9e9ee", m.x, m.y - 2, 2, 2); });
    // the dining table, and its chairs while nobody sits on them
    add(239, 104, 2, () => { for (const [x, y] of [[229, 99], [248, 99], [229, 108], [248, 108]]) isoBox(c, x, y, 0, 1.5, 1.5, 7, "#8d94a3", "#6f7685", "#6f7685", null); isoBox(c, 228, 98, 7, 22, 12, 2, "#f2cf8f", "#e0b974", "#c9a05c"); const b2 = P(239, 104, 9); px(c, "#e9e9ee", b2.x - 3, b2.y - 1, 6, 2); px(c, "#e2574c", b2.x - 2, b2.y - 2, 2, 1); px(c, "#f2c94c", b2.x, b2.y - 2, 2, 1); });
    for (const spot of BREAK_SPOTS.filter((x) => x.face === "b")) if (!this.taken.has(spot)) add(spot.x, spot.y, 2, () => { chairSeat(c, spot); chairBack(c, spot); });
    add(197, 88, 2, () => this.arcade(c, t)); // against the wall, its screen facing the kitchen
    add(254, 34, 2, () => plant(c, 250, 30, t));
    add(199, 135, 2, () => this.policeBox(c, 192, 128));
    add(198, 68, 2, () => this.towel(c), COUCH_FRONT + 1); // on the couch's near arm, after it (on the far arm it sat right behind a sitter's head)
    add(246, 101, 2, () => this.oldTerminal(c), 1 + 239 + 104); // on the dining table, after it
    return items;
  }

  /** The pile of failed checks: a paper tray, with one crumpled page per failing check (up to 6). */
  failPile(c) {
    const n = Math.min(6, failedChecks(this.project).length);
    isoBox(c, 66, 22, 0, 7, 8, 3, "#cfd5df", "#b5bcc8", "#a3abb9");
    for (let i = 0; i < n; i++) {
      const p = P(68 + (i % 3) * 1.6, 24 + (i % 2) * 2, 3 + Math.floor(i / 2) * 1.6);
      px(c, "#f4f4f6", p.x - 1, p.y - 2, 3, 2); px(c, "#c0392b", p.x, p.y - 2, 1, 1); px(c, "#c9ced8", p.x - 1, p.y, 3, 1);
    }
  }

  /** The meeting table at the front of the team floor, with three chairs on each side. */
  meetingTable(c) {
    for (const x of [113, 126, 139]) { chairBackF(c, { x, y: 101 }); chairSeat(c, { x, y: 101 }); }
    for (const [x, y] of [[107, 105], [144, 105], [107, 116], [144, 116]]) isoBox(c, x, y, 0, 1.5, 1.5, 8, "#8d94a3", "#6f7685", "#6f7685", null);
    isoBox(c, 106, 104, 8, 40, 14, 2, "#ece6d8", "#d4ccbb", "#c2b9a6");
    { const p = P(118, 109, 10); paper(c, p.x - 3, p.y - 2, 7, 3); const q = P(134, 110, 10); px(c, "#3a3f4c", q.x - 3, q.y - 2, 6, 3); px(c, "#7aa7ff", q.x - 2, q.y - 1, 4, 1); }
    for (const x of [113, 126, 139]) { chairSeat(c, { x, y: 121 }); chairBack(c, { x, y: 121 }); }
  }

  /** The Battlestar-inspired arcade cabinet: chrome Cylon visor with sweeping red eye and a Colonial Viper CRT. */
  arcade(c, t) {
    const rim = this.day ? OUTL : "#58637a";
    // Gunmetal cabinet body + Colonial crimson/chrome side stripe on the visible y = 94 panel.
    isoBox(c, 192, 82, 0, 10, 12, 21.5, "#6f788a", "#3a404f", "#272c38", rim);
    fillPoly(c, faceY(194, 200.5, 94, 4, 20), "#1f2430");
    fillPoly(c, faceY(195.5, 197.2, 94, 5, 19), "#c0392b"); // Colonial red hull stripe
    fillPoly(c, faceY(197.5, 198.7, 94, 5, 19), "#cfd6e2"); // chrome trim stripe
    // Metallic Cylon chrome brow hood at the top with a recessed visor slit and sweeping red scanner eye.
    isoBox(c, 192, 82, 21.5, 11, 12, 3.0, "#dce2ec", "#b4bece", "#8e99ad", rim);
    fillPoly(c, faceX(203, 83, 93, 22.1, 23.8), "#090a0f");
    const pos = 84 + (Math.sin(t * 2.6) + 1) * 3.5;
    fillPoly(c, faceX(203, Math.max(83.2, pos - 1.1), Math.min(92.8, pos + 2.9), 22.2, 23.7), "#7f1414"); // trailing glow
    fillPoly(c, faceX(203, pos, pos + 1.8, 22.2, 23.7), "#ff1f1f"); // Cylon eye
    const core = P(203, pos + 0.9, 23.0);
    px(c, "#ff9e8a", core.x, core.y);
    // Recessed space-shooter CRT screen (z 12..20) with stars, a Colonial Viper fighter, and a laser bolt.
    fillPoly(c, faceX(202, 83, 93, 12, 20.4), "#141822");
    fillPoly(c, faceX(202, 83.6, 92.4, 12.6, 19.8), "#091024");
    for (const [sy, sz] of [[84.5, 18.8], [89.8, 19.1], [91.4, 15.2], [85.2, 13.6]]) { const st = P(202, sy, sz); px(c, "#c8dcff", st.x, st.y); }
    // Colonial Viper silhouette: white delta wings + red nose stripes + blue thruster glow.
    const bank = Math.sin(t * 2.0) * 1.1;
    const vy = 87.6 + bank;
    fillPoly(c, faceX(202, vy - 0.6, vy + 0.6, 14.0, 17.6), "#eef2f8"); // fuselage
    fillPoly(c, faceX(202, vy - 2.0, vy + 2.0, 14.0, 15.3), "#cfd6e4"); // delta wings
    const n1 = P(202, vy, 16.4), thr = P(202, vy, 13.4);
    px(c, "#e04832", n1.x, n1.y); // Colonial red stripe
    px(c, "#5fd4ff", thr.x, thr.y); // engine glow
    // Pulsing laser shot upward toward a small chrome Raider silhouette at the top of the CRT.
    const rdr = P(202, 88 - bank * 0.7, 18.8);
    px(c, "#c9d2e0", rdr.x - 1, rdr.y, 3, 1);
    px(c, "#ff3b3b", rdr.x, rdr.y);
    const shot = P(202, vy, 17.6 + ((t * 4) % 1.4));
    px(c, "#7dff9a", shot.x, shot.y);
    // Metallic control ledge with joystick and fire buttons.
    isoBox(c, 202, 83, 10, 3, 10, 1.2, "#8e99ad", "#5d6678", "#485060", rim);
    { const b1 = P(204, 86, 11.4), b2 = P(204, 89, 11.4); px(c, "#ff4a4a", b1.x, b1.y, 2, 1); px(c, "#ffd23f", b2.x, b2.y, 2, 1); }
  }

  /** Crisp isometric keyboard (snapped 2:1 edges, two keycap rows) + mouse on a desk pad. */
  keyboard(c, x, y, z = 10, { rgb = false, pad = true } = {}) {
    const Q = (...a) => snapY([P(...a)])[0];
    // 10 x 4 chassis with even parity so all four corners land on exact pixels (never pinched or fish-shaped).
    isoBox(c, x, y, z, 10, 4, 0.9, "#464e60", "#272c38", "#1c202a", null, true);
    line(c, Q(x, y + 4, z), Q(x + 10, y + 4, z), "#151822");
    line(c, Q(x + 10, y, z), Q(x + 10, y + 4, z), "#151822");
    // Two tidy keycap rows across the top face (rainbow glow for the Builder).
    const glow = ["#ff5f5f", "#ffb84d", "#ffe066", "#5fe08a", "#5fb4ff", "#b58cff"];
    for (let i = 0; i < 8; i += 2) {
      const k1 = P(x + 1.4 + i, y + 1.1, z + 1);
      px(c, rgb ? glow[((i >> 1) + (this.frame >> 2)) % glow.length] : "#8d96ab", k1.x, k1.y);
      const k2 = P(x + 1.4 + i, y + 2.6, z + 1);
      px(c, rgb ? glow[((i >> 1) + 2 + (this.frame >> 2)) % glow.length] : (i === 2 || i === 4 ? "#9ea7bc" : "#7b8499"), k2.x, k2.y);
    }
    // Mouse pad + mouse beside the keyboard, with a clean wood gap between them.
    const mx = x + 11, my = y;
    if (pad) fillPoly(c, snapY([P(mx, my, z), P(mx + 4, my, z), P(mx + 4, my + 4, z), P(mx, my + 4, z)]), "#242934");
    isoBox(c, mx + 1, my + 0.5, z, 2, 3, 0.9, "#697387", "#3f4657", "#2b303e", null, true);
    const wheel = P(mx + 2, my + 1.3, z + 1);
    px(c, "#d2d9e6", wheel.x, wheel.y);
  }

  /** A desk whose person faces the back wall (the row under the windows, and the pod's back row). */
  desk(c, d, k) {
    const role = k ? this.seats.find((s) => seatKey(s) === k)?.role : null;
    isoBox(c, d.x, d.y, 0, 2, 12, 8, C.leg, C.legS, C.legS); isoBox(c, d.x + 22, d.y, 0, 2, 12, 8, C.leg, C.legS, C.legS);
    isoBox(c, d.x, d.y, 8, 24, 12, 2, C.deskTop, C.deskTopR, "#c9a05c");
    isoBox(c, d.x + 11, d.y + 2, 10, 2, 1, 1, "#3a3f4c", "#2b2f3a", "#2b2f3a", null);
    isoBox(c, d.x + 5, d.y + 1.5, 11, 14, 1.5, 9, "#3a4052", "#2b3040", "#232838");
    this.keyboard(c, d.x + 4, d.y + 6, 10, { rgb: role === "builder" });
    this.screen(c, d, k);
    if (!k) return;
    this.noteOnDesk(c, d.x + 20, d.y + 7, 10, k);
    this.ornaments(c, d, k, { right: P(d.x + 21, d.y + 4, 10), glass: P(d.x + 22, d.y + 9, 10), left: P(d.x + 3, d.y + 6, 10), keysY: d.y + 6.5 });
  }

  /** A pod desk whose person faces the room: the monitor's back is to you, a divider behind it. */
  deskF(c, d, k) {
    const role = k ? this.seats.find((s) => seatKey(s) === k)?.role : null;
    isoBox(c, d.x, d.y, 0, 2, 12, 8, C.leg, C.legS, C.legS); isoBox(c, d.x + 22, d.y, 0, 2, 12, 8, C.leg, C.legS, C.legS);
    isoBox(c, d.x, d.y, 8, 24, 12, 2, C.deskTop, C.deskTopR, "#c9a05c");
    this.keyboard(c, d.x + 4, d.y + 2, 10, { rgb: role === "builder" });
    isoBox(c, d.x + 11, d.y + 8, 10, 2, 1, 1, "#3a3f4c", "#2b2f3a", "#2b2f3a", null);
    isoBox(c, d.x + 5, d.y + 8.5, 11, 14, 1.5, 9, "#3a4052", "#2b3040", "#232838");
    const a = k ? this.activity[k] : null, led = P(d.x + 12, d.y + 10, 13);
    px(c, !a ? "#4a5060" : a.tone === "ok" ? "#4ade80" : a.tone === "back" ? "#ff6b6b" : a.atWork && a.tone === "run" ? this.looks[k].color : "#6b7385", led.x, led.y, 2, 1);
    isoBox(c, d.x, d.y + 11.5, 10, 24, 1, 7, "#8a93a6", "#6f788b", "#636b7d"); // the pod's divider
    if (!k) return;
    this.noteOnDesk(c, d.x + 20, d.y + 3, 10, k);
    this.ornaments(c, d, k, { right: P(d.x + 21, d.y + 3, 10), glass: P(d.x + 22, d.y + 8, 10), left: P(d.x + 3, d.y + 3, 10), keysY: d.y + 2.5 });
  }

  /**
   * Things on a desk, by the seat's job (owner request 2026-11-29):
   * - Builder (writes code): headphones, a glowing keyboard, two plastic dinosaurs;
   * - Reviewer (reads and checks, no coding): a stack of books, a picture frame, a glass of water;
   * - everyone else: a poster on their own desk panel, and a coffee mug.
   */
  ornaments(c, d, k, o) {
    const role = this.seats.find((s) => seatKey(s) === k)?.role;
    const { right: r, left: l } = o;
    if (role === "builder") {
      px(c, "#2b2f3a", l.x - 2, l.y - 5, 5, 1); px(c, "#2b2f3a", l.x - 3, l.y - 4, 1, 3); px(c, "#2b2f3a", l.x + 3, l.y - 4, 1, 3);
      px(c, "#3b404c", l.x - 4, l.y - 2, 2, 3); px(c, "#3b404c", l.x + 3, l.y - 2, 2, 3); px(c, "#38bdf8", l.x - 4, l.y - 1); px(c, "#38bdf8", l.x + 4, l.y - 1);
      px(c, "#5fbf4a", r.x - 2, r.y - 2, 3, 2); px(c, "#5fbf4a", r.x, r.y - 4, 1, 2); px(c, "#5fbf4a", r.x, r.y - 4, 2, 1); px(c, "#d9a05b", r.x + 2, r.y - 1, 2, 2); px(c, "#d9a05b", r.x + 3, r.y - 2);
    } else if (role === "reviewer") {
      px(c, "#b45a3c", l.x - 3, l.y - 2, 6, 2); px(c, "#3c6db4", l.x - 3, l.y - 4, 5, 2); px(c, "#3c9a5f", l.x - 2, l.y - 6, 5, 2); px(c, "#e9e3d6", l.x - 3, l.y - 2, 1, 2);
      px(c, "#6b4a2e", r.x - 1, r.y - 7, 5, 6); px(c, "#9fd3ff", r.x, r.y - 6, 3, 2); px(c, "#5fbf4a", r.x, r.y - 4, 3, 2); px(c, "#f4d35e", r.x + 2, r.y - 6);
      const th = this.events.thump.t, wob = th >= 0 ? (Math.floor(th * 14) % 2 ? -1 : 1) : 0, g = o.glass ?? { x: r.x - 5, y: r.y + 1 }; // the glass of water that ripples now and then
      px(c, "#cfe3f0", g.x - 2, g.y - 6, 1, 6); px(c, "#cfe3f0", g.x + 2, g.y - 6, 1, 6); px(c, "#cfe3f0", g.x - 2, g.y - 1, 5, 1);
      px(c, "#5d93c2", g.x - 1, g.y - 4, 3, 3); px(c, "#a9d2ee", g.x - 1 + (wob > 0 ? 1 : 0), g.y - 4 + (wob < 0 ? 1 : 0), wob ? 2 : 3, 1);
    } else {
      // their own panel at the desk's end, with a poster (colors picked from the seat, so each one differs)
      const y0 = d.face === "f" ? d.y + 6 : d.y;
      isoBox(c, d.x + 23.5, y0, 10, 1, 6, 10, "#7d869a", "#6b7488", "#5f687c");
      let h2 = 0; for (const ch of String(k)) h2 = (h2 * 31 + ch.charCodeAt(0)) >>> 0;
      const art = [["#1d3557", "#e63946", "#f1faee"], ["#2a9d8f", "#e9c46a", "#264653"], ["#3d405b", "#f2cc8f", "#e07a5f"], ["#5a189a", "#ff9e00", "#ffffff"]][h2 % 4];
      fillPoly(c, faceX(d.x + 24.5, y0 + 1, y0 + 5, 11.5, 19), art[0]);
      fillPoly(c, faceX(d.x + 24.5, y0 + 1.5, y0 + 4.5, 14, 17.5), art[1]);
      fillPoly(c, faceX(d.x + 24.5, y0 + 2.5, y0 + 3.5, 12.5, 13.5), art[2]);
      px(c, "#f4f4f6", r.x - 1, r.y - 3, 3, 3); px(c, "#f4f4f6", r.x + 2, r.y - 2); px(c, "#6b4a2e", r.x, r.y - 3, 1, 1);
    }
  }

  /** The chair at a pod desk whose person faces the room: its back is behind them. */
  deskChairF(c, seat, k) {
    const a = k ? this.actors[k] : null;
    chairBackF(c, seat);
    chairSeat(c, seat);
    if (a && !a.pts && Math.hypot(a.x - seat.x, a.y - seat.y) < 1) {
      const act = this.activity[k], reading = this.reading?.key === k;
      person(c, seat.x, seat.y, 0, this.looks[k], { pose: "sit", facing: "l", frame: this.frame, reading, typing: act?.tone === "run" && !reading });
    }
  }

  deskChair(c, seat, k) {
    const a = k ? this.actors[k] : null;
    chairSeat(c, seat);
    if (a && !a.pts && Math.hypot(a.x - seat.x, a.y - seat.y) < 1) {
      const act = this.activity[k], reading = this.reading?.key === k;
      person(c, seat.x, seat.y, 0, this.looks[k], { pose: "sit", facing: "b", frame: this.frame, typing: act?.tone === "run" && !reading });
    }
    chairBack(c, seat);
  }

  leadChair(c) {
    const L = LEAD.seat, k = this.leadKey, a = k ? this.actors[k] : null;
    isoBox(c, L.x - 4, L.y - 5, 4, 8, 2.5, 15, "#8e343c", "#7a2a31", "#5a1f24");
    fillPoly(c, [P(L.x - 4, L.y - 2.5, 19), P(L.x + 4, L.y - 2.5, 19), P(L.x + 4, L.y - 2.5, 18.2), P(L.x - 4, L.y - 2.5, 18.2)], C.gold);
    isoBox(c, L.x - 4, L.y - 3, 3, 8, 7, 1.5, "#8e343c", "#7a2a31", "#5a1f24");
    if (!a || a.pts || Math.hypot(a.x - L.x, a.y - L.y) > 1) return;
    const reading = this.reading?.key === k;
    person(c, L.x, L.y, 0, this.looks[k], { pose: "sit", facing: "l", frame: this.frame, reading, typing: this.activity[k]?.tone === "run" && !reading });
  }

  leadDesk(c, t) {
    const d = LEAD.desk;
    isoBox(c, d.x, d.y, 0, d.w, d.d, 10, "#7a5236", "#5e3e28", "#4e3322");
    fillPoly(c, [P(d.x + 10, d.y + d.d, 4), P(d.x + 22, d.y + d.d, 4), P(d.x + 22, d.y + d.d, 7), P(d.x + 10, d.y + d.d, 7)], C.gold);
    isoBox(c, d.x + 20, d.y + 2, 10, 10, 1.5, 8, "#3a4052", "#2b3040", "#232838");
    const ph = Math.floor(t * 2.6) % 4, b = P(d.x + 7, d.y + 5, 10); // Newton's cradle
    px(c, C.gold, b.x - 6, b.y - 8, 13, 1); px(c, C.gold, b.x - 6, b.y - 8, 1, 8); px(c, C.gold, b.x + 6, b.y - 8, 1, 8);
    [-4, -2, 0, 2].forEach((o, i) => { let x = b.x + o, y = b.y - 3; if (ph === 0 && i === 0) { x -= 2; y -= 1; } if (ph === 2 && i === 3) { x += 2; y -= 1; } px(c, "#8a8a92", b.x + o, b.y - 7, 1, Math.max(1, y - (b.y - 7))); px(c, "#e6e8ee", x, y, 2, 2); });
    if (this.leadKey) this.noteOnDesk(c, d.x + 16, d.y + 7, 10, this.leadKey);
  }

  /** The Lead's bookshelf against the side wall: snapped pixel-art frame, three shelves of books, crisp outer border. */
  bookshelf(c) {
    if (!this.bookshelfSprite) {
      const [x0, y0, w, d, h] = [1, 4, 6, 24, 28];
      const pad = 2;
      const ox = Math.floor(P(x0, y0 + d, h).x) - pad;
      const oy = Math.floor(P(x0, y0, h).y) - pad;
      const sw = Math.ceil(P(x0 + w, y0, 0).x) - ox + pad + 2;
      const sh = Math.ceil(P(x0 + w, y0 + d, 0).y) - oy + pad + 2;
      const sp = document.createElement("canvas");
      sp.width = sw;
      sp.height = sh;
      const g = sp.getContext("2d");
      g.translate(-ox, -oy);
      const Q = (...a) => snapY([P(...a)])[0];
      const fX = (...a) => snapY(faceX(...a));
      // Outer cabinet frame snapped to integer pixels so faces never drift half a pixel past borders.
      isoBox(g, x0, y0, 0, w, d, h, "#efe9dc", "#d9cfbb", "#e5dccb", null, true);
      // Recessed brown interior kept strictly inside the cream frame (no brown pixels touching outer edges).
      fillPoly(g, fX(x0 + w, y0 + 1.5, y0 + d - 1.5, 1.5, h - 1.5), "#6b5a45");
      const books = [["#4a6fa5", 3], ["#b5523b", 2], ["#5a8f6a", 3], [null, 2], ["#c9a24a", 2], ["#4a6fa5", 3], [null, 1.5], ["#b5523b", 2]];
      for (const z of [3, 11, 19]) {
        fillPoly(g, fX(x0 + w, y0 + 1.5, y0 + d - 1.5, z - 1, z), "#e5dccb"); // shelf plank
        let y = y0 + 2;
        for (const [col, bw] of books) { if (y + bw > y0 + d - 1.5) break; if (col) fillPoly(g, fX(x0 + w, y, y + bw, z, z + 6 - (bw === 2 ? 1 : 0)), col); y += bw + 0.5; }
      }
      // Interior crease lines between top, side, and front faces (strictly inside the silhouette).
      const o = OUTL;
      line(g, Q(x0 + w, y0, h), Q(x0 + w, y0 + d, h), o);
      line(g, Q(x0, y0 + d, h), Q(x0 + w, y0 + d, h), o);
      line(g, Q(x0 + w, y0 + d, 0), Q(x0 + w, y0 + d, h), o);
      // 1-pixel exterior silhouette outline so zero brown or cream pixels ever stick out past the dark border.
      g.setTransform(1, 0, 0, 1, 0, 0);
      const img = g.getImageData(0, 0, sw, sh);
      const data = img.data;
      const solid = (px2, py2) => px2 >= 0 && py2 >= 0 && px2 < sw && py2 < sh && data[(py2 * sw + px2) * 4 + 3] > 0;
      const border = [];
      for (let py2 = 0; py2 < sh; py2++) {
        for (let px2 = 0; px2 < sw; px2++) {
          if (solid(px2, py2)) continue;
          if (solid(px2 - 1, py2) || solid(px2 + 1, py2) || solid(px2, py2 - 1) || solid(px2, py2 + 1)) border.push([px2, py2]);
        }
      }
      g.fillStyle = "#181c28";
      for (const [bx, by] of border) g.fillRect(bx, by, 1, 1);
      this.bookshelfSprite = { sp, ox, oy };
    }
    c.drawImage(this.bookshelfSprite.sp, this.bookshelfSprite.ox, this.bookshelfSprite.oy);
  }

  /**
   * The Brain shelf: like the Lead's bookshelf, with notebooks in the Brain's colors. When a seat reads,
   * saves or suggests a note (a "brain-beam" event), the books glow in that color for a few seconds.
   */
  brainShelf(c, t) {
    const { x: x0, y: y0, w, d, h } = BRAIN_SHELF;
    const fy = y0 + d; // the front, facing the room
    isoBox(c, x0, y0, 0, w, d, h, "#3a3150", "#2e2742", "#262036", null, true);
    const fY = (...a) => snapY(faceY(...a)); // half-pixel corners, rounded like the outline
    fillPoly(c, fY(x0 + 1, x0 + w - 1, fy, 1, h - 1), "#1b1626"); // the dark inside, seen between the books
    const glow = this.shelfGlow && performance.now() < this.shelfGlow.until ? this.shelfGlow : null;
    const pulse = glow ? 0.55 + 0.45 * Math.sin(t * 6) : 0;
    const books = [["#b48cff", 2], ["#9a72e6", 3], [null, 1], ["#c7a8ff", 2], ["#8a62d6", 2], ["#b48cff", 3], [null, 1.5], ["#9a72e6", 2], ["#c7a8ff", 2], ["#8a62d6", 3]]; // Brain violet shades only
    for (const z of [2, 11]) {
      fillPoly(c, fY(x0 + 1, x0 + w - 1, fy, z - 1, z), "#4a4066"); // the shelf board
      let x = x0 + 2;
      for (const [col, bw] of books) { if (x + bw > x0 + w - 1) break; if (col) fillPoly(c, fY(x, x + bw, fy, z, z + 7 - (bw === 2 ? 1 : 0)), col); x += bw + 0.5; }
    }
    // In use: the books glow, and a soft pool of the same light spreads on the floor in front.
    if (glow) { c.globalAlpha = 0.45 * pulse; fillPoly(c, fY(x0 + 1, x0 + w - 1, fy, 1, h - 1), glow.color); c.globalAlpha = 1; }
    const o = OUTL;
    line(c, P(x0, fy, 0), P(x0 + w, fy, 0), o); line(c, P(x0, fy, h), P(x0 + w, fy, h), o);
    line(c, P(x0, fy, 0), P(x0, fy, h), o); line(c, P(x0 + w, fy, 0), P(x0 + w, fy, h), o);
    line(c, P(x0 + w, y0, h), P(x0 + w, fy, h), o); line(c, P(x0 + w, y0, 0), P(x0 + w, y0, h), o); line(c, P(x0, y0, h), P(x0 + w, y0, h), o);
  }
  shelfFloorGlow(c, t) {
    const g = this.shelfGlow && performance.now() < this.shelfGlow.until ? this.shelfGlow : null;
    if (!g) return;
    const { x: x0, y: y0, w, d } = BRAIN_SHELF;
    c.globalAlpha = 0.25 * (0.55 + 0.45 * Math.sin(t * 6));
    fillPoly(c, floorRect(x0 - 2, y0 + d, x0 + w + 2, y0 + d + 8), g.color);
    c.globalAlpha = 1;
  }
  /** A seat used the Brain: the shelf glows (amber = read, green = saved, violet = suggested). */
  glowShelf(direction) {
    if (!this.root.isConnected || document.hidden) return; // not showing: nothing to light up later
    this.shelfGlow = { color: { write: "#4ade80", suggest: "#b48cff" }[direction] ?? "#f2b45a", until: performance.now() + 4000 };
    this.kick();
    clearTimeout(this.glowTimer);
    this.glowTimer = setTimeout(() => this.kick(), 4100); // with reduced motion no frames run: draw once more so it goes out
  }
  weightedCube(c) {
    isoBox(c, 152, 134, 0, 6, 6, 6, "#c9ced8", "#aab1bd", "#959dab");
    const f = P(158, 137, 3); // the heart, on the front face
    px(c, "#ff8ab3", f.x - 1, f.y - 1, 1, 1); px(c, "#ff8ab3", f.x + 1, f.y - 1, 1, 1); px(c, "#ff8ab3", f.x - 1, f.y, 3, 1); px(c, "#ff8ab3", f.x, f.y + 1, 1, 1);
    line(c, P(152, 140, 6), P(158, 140, 6), OUTL); line(c, P(158, 134, 6), P(158, 140, 6), OUTL);
  }
  dinos(c) {
    const a = P(139, 109, 10), b = P(143, 112, 10);
    px(c, "#5a8f3a", a.x - 2, a.y - 4, 4, 3); px(c, "#5a8f3a", a.x + 1, a.y - 6, 2, 2); px(c, "#3f6b28", a.x - 2, a.y - 1, 1, 1); px(c, "#3f6b28", a.x + 1, a.y - 1, 1, 1); // a long-neck
    px(c, "#c0703a", b.x - 2, b.y - 4, 4, 3); px(c, "#c0703a", b.x - 3, b.y - 6, 2, 2); px(c, "#8a4a22", b.x - 2, b.y - 1, 1, 1); px(c, "#8a4a22", b.x + 1, b.y - 1, 1, 1); // a toothy one
  }
  towel(c) {
    const p = P(197, 68.5, 9.2);
    px(c, "#f2c94c", p.x - 3, p.y - 2, 7, 3); px(c, "#d9a93a", p.x - 3, p.y + 1, 7, 1); px(c, "#5a3d22", p.x - 1, p.y - 1, 1, 1); px(c, "#5a3d22", p.x + 1, p.y - 1, 1, 1); // "42", as two dots at this size
  }
  oldTerminal(c) {
    isoBox(c, 243, 98, 9, 7, 6, 6, "#d8d2bf", "#bfb8a2", "#a9a28c");
    fillPoly(c, faceY(244, 249, 104, 10.5, 14), "#0e3b2a");
    const g = P(246, 104, 13); px(c, "#4ade80", g.x - 1, g.y, 1, 1); px(c, "#4ade80", g.x + 1, g.y, 1, 1);
  }

  cat(c, p, t) { const flick = Math.floor(t * 1.5) % 5 === 0; px(c, "#9aa0ab", p.x - 3, p.y - 4, 5, 4); px(c, "#9aa0ab", p.x - 4, p.y - 7, 4, 3); px(c, "#9aa0ab", p.x - 4, p.y - 8); px(c, "#9aa0ab", p.x - 1, p.y - 8); px(c, "#222", p.x - 3, p.y - 6); px(c, "#e05a5a", p.x - 3, p.y - 4, 3, 1); px(c, "#9aa0ab", p.x + 2, p.y - (flick ? 7 : 5), 1, flick ? 4 : 2); }
  coatRack(c, p) { px(c, "#5a3d2a", p.x, p.y - 26, 1, 26); px(c, "#5a3d2a", p.x - 3, p.y - 1, 7, 1); px(c, "#c0392b", p.x - 4, p.y - 22, 9, 9); px(c, "#9e2c20", p.x - 4, p.y - 22, 1, 9); px(c, "#111", p.x - 1, p.y - 22, 3, 1); px(c, C.gold, p.x + 2, p.y - 19); px(c, "#6b4a2e", p.x - 4, p.y - 27, 9, 1); px(c, "#7a5636", p.x - 2, p.y - 30, 5, 3); px(c, "#2a1d14", p.x - 2, p.y - 28, 5, 1); for (const [dx, dy] of [[3, -12], [4, -11], [4, -10], [3, -9], [2, -10]]) px(c, "#5a3d22", p.x + dx, p.y + dy); }
  policeBox(c, bx, by) {
    const e = this.events.box;
    let a = 1;
    if (e.t >= 0) { const t = e.t; a = t < 2 ? 1 - t / 2 : t < 5 ? 0 : (t - 5) / 2; a = Math.max(0.3, Math.min(1, a)) * (0.7 + 0.3 * Math.sin(t * 16)); }
    if (a <= 0.03) return;
    c.globalAlpha = a;
    isoBox(c, bx, by, 0, 14, 14, 30, "#2a55b8", "#1f449a", "#183a85");
    isoBox(c, bx + 1, by + 1, 30, 12, 12, 2, "#2a55b8", "#1f449a", "#183a85");
    fillPoly(c, [P(bx, by + 14, 25), P(bx + 14, by + 14, 25), P(bx + 14, by + 14, 28), P(bx, by + 14, 28)], "#0d0d10");
    fillPoly(c, [P(bx + 14, by, 25), P(bx + 14, by + 14, 25), P(bx + 14, by + 14, 28), P(bx + 14, by, 28)], "#0d0d10");
    for (const y of [by + 3, by + 9]) fillPoly(c, [P(bx + 14, y, 18), P(bx + 14, y + 3, 18), P(bx + 14, y + 3, 22), P(bx + 14, y, 22)], "#d9e6ff");
    for (const x of [bx + 3, bx + 9]) fillPoly(c, [P(x, by + 14, 18), P(x + 3, by + 14, 18), P(x + 3, by + 14, 22), P(x, by + 14, 22)], "#d9e6ff");
    const l = P(bx + 7, by + 7, 33);
    px(c, e.t >= 0 && this.frame % 4 < 2 ? "#ffffff" : "#e8f0ff", l.x - 1, l.y - 3, 3, 3);
    c.globalAlpha = 1;
  }
  ghost(c) {
    const e = this.events.ghost;
    if (e.t < 0) return null;
    const t = e.t, pie = P(PIE.x, PIE.y, 18);
    let x, y;
    if (t < 3) { x = W + 10 - (t / 3) * (W + 10 - pie.x); y = pie.y + 10 - t * 3; }
    else if (t < 6) { x = pie.x; y = pie.y; }
    else { x = pie.x + (t - 6) * 22; y = pie.y - (t - 6) * 12; }
    y += Math.round(Math.sin(t * 4) * 2);
    c.globalAlpha = 0.88;
    px(c, "#9be36b", x - 3, y - 6, 7, 1); px(c, "#9be36b", x - 4, y - 5, 9, 5); px(c, "#9be36b", x - 4, y, 2, 2); px(c, "#9be36b", x - 1, y, 2, 1); px(c, "#9be36b", x + 2, y, 2, 2);
    px(c, "#c6f59e", x - 2, y - 5, 3, 1); px(c, "#111", x - 2, y - 4, 1, 2); px(c, "#111", x + 1, y - 4, 1, 2); px(c, "#3a6b1e", x - 1, y - 1, 3, 1);
    c.globalAlpha = 1;
    return t >= 3 && t < 6 ? { x, y } : null;
  }

  place(el, p) { el.style.left = `${(p.x / W) * 100}%`; el.style.top = `${(p.y / H) * 100}%`; }

  overlay(plane, eating) {
    // the whiteboard: the plan, ticked off as it goes
    const tasks = this.project?.run?.plan?.tasks ?? [];
    const p = this.project, done = p?.run?.status === "done";
    const goal = (p?.boardGoal && p.boardGoalFor === p.goal ? p.boardGoal : p?.goal) || "Tell the table what to make";
    // 4 short lines in mixed case, bigger and darker than before (5 px capitals were unreadable); the card has it all.
    const fit = whiteboardLines(goal, { width: 24, lines: 4, upper: false });
    const plan = tasks.length ? planBoard(tasks, { current: p.run?.status === "running" ? p.run.taskIndex : null, finished: done }) : null;
    const wb = plan ? [{ text: plan.title, cls: done ? "is-ok" : "" }, ...plan.lines.map((l) => ({ text: l.text, cls: l.mark === "x" ? "is-ok" : l.mark === ">" ? "is-run" : "" }))] : [{ text: "Goal", cls: "" }, ...fit.lines.map((text) => ({ text, cls: "" }))];
    this.shortBtn.hidden = Boolean(tasks.length) || fit.fits || !p?.goal || !this.ctx?.onShortenGoal;
    const key = JSON.stringify(wb);
    if (key !== this.wbKey) {
      this.wbKey = key;
      this.wb.replaceChildren(...wb.map((l, i) => Object.assign(document.createElement(i ? "span" : "b"), { textContent: l.text, className: l.cls })));
    }
    if (!this.wbPop.card.hidden) this.fillWbCard();
    // name tags
    const seen = new Set();
    for (const s of this.seats) {
      const k = seatKey(s), a = this.actors[k];
      if (!a) continue;
      seen.add(k);
      let tag = this.tags.get(k);
      if (!tag) { tag = document.createElement("div"); tag.className = "ws-office-tag"; this.ov.append(tag); this.tags.set(k, tag); }
      const act = this.activity[k] ?? { status: "ready", tone: "wait" }, place = this.places[k];
      const atDesk = !a.pts && Math.hypot(a.x - place.seat.x, a.y - place.seat.y) < 1;
      const asking = this.asker() === k, reading = this.reading?.key === k;
      this.place(tag, P(a.x, a.y, atDesk ? (place.lead ? 27 : 24) : 25));
      tag.textContent = `${s.name} · ${reading ? "reading your note" : asking ? (a.pts ? "bringing it to you" : "needs your OK") : a.pts ? (a.carry ? "handing off" : "walking") : act.status}`;
      tag.className = `ws-office-tag t-${reading || asking ? "warn" : act.tone}`;
      tag.style.setProperty("--seat", this.looks[k].color);
    }
    for (const [k, tag] of this.tags) if (!seen.has(k)) { tag.remove(); this.tags.delete(k); }
    const talk = [];
    // Lifelines first: "?" over a seat that asked a teammate, "!" over the one that answered.
    for (const { key, mark } of lifelineMarks(this.project?.messages, this.seats)) { const a = this.actors[key]; if (a) { const p = P(a.x, a.y, 35); talk.push({ x: p.x, y: p.y, label: mark, col: mark === "?" ? "#7aa7ff" : "#f2b45a" }); } }
    for (const s of this.seats) { const k = seatKey(s), a = this.actors[k]; if (a?.pts && a.carry) { const p = P(a.x, a.y, 35); talk.push({ x: p.x, y: p.y, label: a.carry, col: this.looks[k].color }); } }
    if (plane) talk.push({ x: plane.x, y: plane.y - 2, label: plane.label, col: "#ff8a80" });
    this.bubs.forEach((b, i) => { const m = talk[i]; b.hidden = !m; if (!m) return; b.textContent = m.label; b.style.setProperty("--c", m.col); this.place(b, { x: Math.max(60, Math.min(W - 60, m.x)), y: m.y }); });
    this.done.hidden = this.project?.run?.status !== "done";
    if (this.askBub) this.askBub.hidden = this.project?.run?.status !== "questions";
    this.trayBub.hidden = !(this.ctx?.approvals > 0);
    const d = this.dr;
    this.beep.hidden = !(d.beep > 0);
    if (d.beep > 0) this.place(this.beep, P(d.x, d.y, d.carry ? 22 : 16));
    const say = this.chatSay, sa = say ? (say.key === "guest" ? (this.guest.state === "away" ? null : this.guest) : this.actors[say.key]) : null;
    this.chat.hidden = !sa || Boolean(this.reading);
    if (sa) { this.chat.textContent = say.key === "guest" ? `${this.guest.name}: ${say.text}` : say.text; this.chat.style.setProperty("--c", say.key === "guest" ? this.guest.look.color : this.looks[say.key]?.color ?? "#7aa7ff"); this.place(this.chat, P(sa.x, sa.y, sa.y < 40 && sa.x > 110 && sa.x < 190 ? 48 : 33)); } // near the token board: higher, so it doesn't cover it
    this.nom.hidden = !eating;
    if (eating) this.place(this.nom, { x: Math.min(W - 30, eating.x), y: eating.y - 8 });
    const r = this.reading, ra = r ? this.actors[r.key] : null;
    this.noteBub.hidden = !ra;
    if (ra) { this.noteBub.textContent = `"${r.text.length > 70 ? `${r.text.slice(0, 67)}...` : r.text}"`; this.place(this.noteBub, P(Math.max(30, ra.x), ra.y, 34)); }
    this.extraTag.hidden = !this.extra;
    // the token board: the numbers on the left, a burn-rate graph on the right (like a stock tracker), a ticker below
    const tb = tokenBoard(this.project?.usage, this.ctx?.labelOf);
    const boardKey = `${tb.total}|${tb.cost}|${tb.rows.map((r) => r.label + r.tokens).join(",")}`;
    if (boardKey !== this.boardKey) {
      const up = this.lastTotal !== undefined && tb.total > this.lastTotal ? tb.total - this.lastTotal : 0;
      this.lastTotal = tb.total;
      this.boardKey = boardKey;
      if (!BURN.has(this.folder) && Array.isArray(this.project?.burnHistory) && this.project.burnHistory.length) {
        BURN.set(this.folder, this.project.burnHistory.slice(-BURN_POINTS));
      }
      if (up) BURN.set(this.folder, [...(BURN.get(this.folder) ?? []), up].slice(-BURN_POINTS));
      const span = (cls, text) => Object.assign(document.createElement("span"), { className: cls, textContent: text });
      const track = span("ws-board-track", "");
      const items = tb.rows.length ? tb.rows.map((r) => `${r.label} ${fmtTokens(r.tokens)} ▲`) : ["No tokens yet"];
      track.textContent = `${items.join("   ·   ")}   ·   ${items.join("   ·   ")}`;
      const left = span("ws-board-left", "");
      left.append(span("ws-board-title", "TOKENS BURNED"), span("ws-board-big", fmtTokens(tb.total)), span("ws-board-cost", `$${tb.cost.toFixed(4)} spent`));
      const graph = span("ws-board-graph", "");
      graph.append(span(`ws-board-delta${up ? " is-up" : ""}`, up ? `▲ +${fmtTokens(up)}` : "▬ steady"), boardSpark(BURN.get(this.folder) ?? []));
      const ticker = span("ws-board-ticker", "");
      ticker.append(track);
      this.board.replaceChildren(left, graph, ticker);
    }
    if (!this.tbPop.card.hidden) this.fillBoardCard();
    // the pile of failed checks
    const fails = failedChecks(this.project);
    const pileKey = fails.map((f) => `${f.n}:${f.check}`).join("|");
    if (pileKey !== this.pileKey) {
      this.pileKey = pileKey;
      this.pile.hidden = !fails.length;
      this.pileBtn.textContent = `${fails.length} failing`;
      this.pileBtn.setAttribute("aria-label", `${fails.length} failing ${fails.length === 1 ? "check" : "checks"}: show them`);
      const send = document.createElement("button");
      send.type = "button";
      send.className = "btn btn-primary";
      send.textContent = "Send the Lead a note";
      send.addEventListener("click", () => {
        this.pile.classList.remove("is-open");
        if (this.expanded) this.setExpanded(false);
        if (this.ctx?.unifiedComposer && this.ctx?.onFocusNote) {
          this.ctx.onFocusNote(this.leadKey, "About the failing checks: ");
          return;
        }
        this.noteTo = this.leadKey;
        this.syncTo();
        this.noteInput.value = this.noteInput.value || "About the failing checks: ";
        this.noteInput.focus();
      });
      const list = document.createElement("ul");
      for (const f of fails.slice(0, 8)) list.append(Object.assign(document.createElement("li"), { textContent: `Task ${f.n}: ${f.check}${f.why ? ` (${f.why})` : ""}` }));
      this.pilePanel.replaceChildren(Object.assign(document.createElement("b"), { textContent: "Failing checks" }), list, Object.assign(document.createElement("p"), { textContent: "The team keeps working on these. If you know something that would help, tell the Lead." }), this.leadKey ? send : document.createTextNode(""));
    }
    if (this.extra) this.extraTag.textContent = `+${this.extra} more at the team table`;
  }

  zoomTo(z, cx = 0, cy = 0) {
    const v = this.view, nz = Math.max(1, Math.min(3, z));
    v.tx = cx - ((cx - v.tx) / v.z) * nz;
    v.ty = cy - ((cy - v.ty) / v.z) * nz;
    v.z = nz;
    this.applyView();
  }

  applyView() {
    const v = this.view, w = this.box.clientWidth, h = this.box.clientHeight;
    v.tx = Math.min(0, Math.max(w - w * v.z, v.tx));
    v.ty = Math.min(0, Math.max(h - h * v.z, v.ty));
    this.zoomer.style.transform = v.z > 1 ? `translate(${v.tx}px, ${v.ty}px) scale(${v.z})` : "";
    this.box.classList.toggle("is-zoomed", v.z > 1);
  }
}
