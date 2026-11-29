// officeView.js – the agent office above a project's Team board (owner-approved mockup, round 6).
//
// A small isometric office drawn on one canvas in plain code (no library, no image files):
// the Lead's glass office, a team floor with 8 desks, and a break room. Each seat is a little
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
  A, B, WALL, DESKS, LEAD, DOOR, TRAY, TRAY_STAND, route, along, pathLength, walkable, roomOf,
  seatPlaces, lookFor, seatActivity, runSnapshot, handoffs, deskNotes, awaySummary,
} from "../lib/workspace/office.js";
import { seatKey } from "../lib/workspace/seats.js";

const W = 432, H = 243;
const OX = 11 + B, OY = 36;
const P = (x, y, z = 0) => ({ x: OX + (x - y), y: OY + (x + y) / 2 - z });
const WINDOWS = [{ x1: 80, x2: 124 }, { x1: 140, x2: 184 }];
const WIN_Z = [11, 28];
const PIE = { x: 222, y: 5 };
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
const OUTL = "rgba(52,58,78,0.55)";
function isoBox(c, x, y, z, w, d, h, top, left, right, out = OUTL) {
  const t = [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)];
  fillPoly(c, [P(x, y + d, z), P(x + w, y + d, z), t[2], t[3]], left);
  fillPoly(c, [P(x + w, y, z), P(x + w, y + d, z), t[2], t[1]], right);
  fillPoly(c, t, top);
  if (!out) return;
  line(c, t[0], t[1], out); line(c, t[1], t[2], out); line(c, t[2], t[3], out); line(c, t[3], t[0], out);
  line(c, P(x, y + d, z), P(x + w, y + d, z), out); line(c, P(x + w, y + d, z), P(x + w, y, z), out);
  line(c, P(x, y + d, z), t[3], out); line(c, P(x + w, y + d, z), t[2], out); line(c, P(x + w, y, z), t[1], out);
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
  deskTop: "#f2cf8f", deskTopR: "#e0b974", leg: "#e9ecf1", legS: "#cdd2db", chair: "#7466c9", chairS: "#5d51ad", chairT: "#8f84e3",
};
const SKYLINE = (() => {
  const r = rng(11), list = [];
  for (const w of WINDOWS) for (let x = w.x1; x < w.x2;) { const bw = 3 + Math.floor(r() * 5); list.push({ x, w: Math.min(bw, w.x2 - x), h: 3 + Math.floor(r() * 9), lit: Array.from({ length: 24 }, () => r() < 0.4), tone: Math.floor(r() * 3) }); x += bw; }
  return list;
})();

// ---------- the room (drawn once per theme) ----------
function drawShell(c, day) {
  fillPoly(c, [P(0, B), P(A, B), P(A, B, -5), P(0, B, -5)], C.slabL);
  fillPoly(c, [P(A, 0), P(A, B), P(A, B, -5), P(A, 0, -5)], C.slabR);
  fillPoly(c, floorRect(0, 0, A, B), C.floor);
  for (let x = 20; x < 190; x += 20) line(c, P(x, 0), P(x, B), C.grout);
  for (let y = 20; y < B; y += 20) line(c, P(0, y), P(190, y), C.grout);
  fillPoly(c, floorRect(190, 0, A, B), C.wood);
  for (let y = 8; y < B; y += 8) line(c, P(190, y), P(A, y), C.plank);
  fillPoly(c, floorRect(0, 0, 64, 56), C.carpet);
  fillPoly(c, floorRect(8, 8, 56, 50), C.rug);
  line(c, P(10, 10), P(54, 10), C.gold); line(c, P(54, 10), P(54, 48), C.gold); line(c, P(54, 48), P(10, 48), C.gold); line(c, P(10, 48), P(10, 10), C.gold);
  fillPoly(c, onLeftWall(0, B, 0, WALL), C.wallL);
  fillPoly(c, onBackWall(0, A, 0, WALL), C.wallR);
  fillPoly(c, onLeftWall(0, B, 0, 2), C.base); fillPoly(c, onBackWall(0, A, 0, 2), C.base);
  fillPoly(c, [P(-3, -3, WALL), P(A, -3, WALL), P(A, 0, WALL), P(0, 0, WALL), P(0, B, WALL), P(-3, B, WALL)], C.cap);
  fillPoly(c, [P(-3, B, -5), P(0, B, -5), P(0, B, WALL), P(-3, B, WALL)], C.capEnd);
  fillPoly(c, [P(A, -3, -5), P(A, 0, -5), P(A, 0, WALL), P(A, -3, WALL)], C.capEnd);
  // windows: sky, city, a rolled-up blind
  for (const w of WINDOWS) {
    fillPoly(c, onBackWall(w.x1 - 2, w.x2 + 2, WIN_Z[0] - 2, WIN_Z[1] + 2), "#fbfbf7");
    for (let z = WIN_Z[0]; z < WIN_Z[1]; z++) {
      const f = (z - WIN_Z[0]) / (WIN_Z[1] - WIN_Z[0]);
      fillPoly(c, onBackWall(w.x1, w.x2, z, z + 1), day ? `rgb(${Math.round(196 - 70 * f)},${Math.round(230 - 40 * f)},${Math.round(252 - 4 * f)})` : `rgb(${Math.round(30 - 20 * f)},${Math.round(44 - 30 * f)},${Math.round(84 - 44 * f)})`);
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
  if (day) { const s = P(118, 0, 25); px(c, "#ffe58a", s.x - 2, s.y - 2, 4, 4); } else { const m = P(88, 0, 25); px(c, "#e8e3c8", m.x - 2, m.y - 2, 4, 4); px(c, "rgb(20,30,62)", m.x, m.y - 3, 3, 3); }
  for (const w of WINDOWS) {
    fillPoly(c, onBackWall(w.x1, w.x2, WIN_Z[1] - 6, WIN_Z[1]), "#eef1f5");
    line(c, P(w.x1, 0, WIN_Z[1] - 6), P(w.x2, 0, WIN_Z[1] - 6), "#c9d1dc");
    line(c, P((w.x1 + w.x2) / 2, 0, WIN_Z[0]), P((w.x1 + w.x2) / 2, 0, WIN_Z[1]), "#fbfbf7");
    fillPoly(c, onBackWall(w.x1 - 3, w.x2 + 3, WIN_Z[0] - 3, WIN_Z[0] - 1), "#e3e3d6");
  }
  // wall art: a starship poster, a black classic car poster, a clock
  fillPoly(c, onBackWall(16, 46, 13, 28), "#3a4152"); fillPoly(c, onBackWall(17, 45, 14, 27), "#0d1430");
  for (const [x, z] of [[19, 25], [42, 24], [21, 16], [40, 17], [30, 26]]) { const p = P(x, 0, z); px(c, "#9fb3e6", p.x, p.y); }
  { const s = P(27, 0, 21); px(c, "#d7dce5", s.x - 4, s.y - 1, 9, 3); px(c, "#eef1f6", s.x - 2, s.y - 2, 5, 1); px(c, "#b9c0cc", s.x + 3, s.y + 2, 6, 1); px(c, "#b9c0cc", s.x + 3, s.y + 5, 6, 1); px(c, "#b9c0cc", s.x + 2, s.y + 1, 2, 4); px(c, "#ff6a5a", s.x + 9, s.y + 2); px(c, "#ff6a5a", s.x + 9, s.y + 5); }
  fillPoly(c, onBackWall(200, 228, 14, 27), "#3a2a20"); fillPoly(c, onBackWall(201, 227, 21, 26), "#e2875b"); fillPoly(c, onBackWall(201, 227, 15, 21), "#2b2b35");
  { const s = P(214, 0, 18); px(c, "#0b0b0d", s.x - 8, s.y - 2, 16, 3); px(c, "#0b0b0d", s.x - 4, s.y - 4, 8, 2); px(c, "#c9ced8", s.x - 8, s.y + 1, 16, 1); px(c, "#f2b45a", s.x + 3, s.y - 9, 3, 2); }
  { const s = P(66, 0, 24); px(c, "#e0e0e0", s.x - 3, s.y - 3, 7, 7); px(c, "#ff8a5c", s.x - 3, s.y - 3, 7, 1); px(c, "#ff8a5c", s.x - 3, s.y + 3, 7, 1); px(c, "#ff8a5c", s.x - 3, s.y - 3, 1, 7); px(c, "#ff8a5c", s.x + 3, s.y - 3, 1, 7); px(c, "#333", s.x, s.y - 2, 1, 3); px(c, "#333", s.x, s.y, 2, 1); }
  // left wall: the front door with a mail slot (and a line of salt), a round striped shield, the whiteboard
  fillPoly(c, onLeftWall(58, 76, 0, 25), "#9a6b45"); fillPoly(c, onLeftWall(60, 74, 0, 23), "#b98457");
  { const s = P(0, 72, 11); px(c, C.gold, s.x, s.y, 2, 2); const m = P(0, 70, 16); px(c, "#5a3d22", m.x - 3, m.y, 5, 1); }
  for (let y = 58; y <= 76; y += 2) { const p = P(3, y); px(c, "#ffffff", p.x, p.y); }
  for (let dy = -6; dy <= 6; dy++) for (let dz = -6; dz <= 6; dz++) {
    const r = Math.hypot(dy, dz);
    if (r > 6.3) continue;
    const p = P(0, 84 + dy, 17 + dz);
    px(c, r > 4.8 ? "#c0392b" : r > 3.5 ? "#eceff3" : r > 2.3 ? "#c0392b" : "#2a4f9e", p.x, p.y, 1, 2);
  }
  { const p = P(0, 84, 17); px(c, "#fff", p.x, p.y - 1, 1, 3); px(c, "#fff", p.x - 1, p.y, 3, 1); }
  fillPoly(c, onLeftWall(100, 138, 8, 27), "#b9c2d3"); fillPoly(c, onLeftWall(101, 137, 9, 26), "#fbfbfd");
  fillPoly(c, onLeftWall(104, 134, 7, 8), "#9aa3b5");
}

// ---------- people and the droid: little voxel figures ----------
const tri = (col) => [shade(col, 1.14), col, shade(col, 0.76)];
const vbox = (c, x, y, z, w, d, h, col) => { const [t, l, r] = tri(col); isoBox(c, x, y, z, w, d, h, t, l, r, null); };
function person(c, x, y, z, look, o = {}) {
  const { pose = "stand", facing = "l", frame = 0, carry = false, mug = false, typing = false, reading = false } = o;
  const top = look.jacket ?? look.color, pants = "#3b4254";
  fillPoly(c, floorRect(x - 3, y - 2.5, x + 3, y + 2.5), "rgba(20,24,40,0.12)");
  let bz = z + 5;
  if (pose === "sit") {
    bz = z + 4.5;
    if (facing === "r") { vbox(c, x, y - 1.5, z + 3.5, 4, 3, 1.5, pants); vbox(c, x + 3, y - 1.5, z, 1.5, 3, 3.5, pants); }
    else if (facing === "l") { vbox(c, x - 1.5, y, z + 3.5, 3, 4, 1.5, pants); vbox(c, x - 1.5, y + 3, z, 3, 1.5, 3.5, pants); }
  } else {
    const step = pose === "walk" ? (frame % 2 ? 1 : -1) : 0;
    vbox(c, x - 2, y - 1, z + (step > 0 ? 0.8 : 0), 1.7, 2, 5, pants);
    vbox(c, x + 0.3, y - 1, z + (step < 0 ? 0.8 : 0), 1.7, 2, 5, pants);
  }
  const up = typing ? frame % 2 : 0;
  vbox(c, x - 3.6, y - 1, bz + 0.8 + up, 1.1, 2, 4.6, top);
  vbox(c, x - 2.5, y - 1.5, bz, 5, 3, 6, top);
  if (look.jacket) {
    if (facing === "l") { fillPoly(c, faceY(x - 0.9, x + 0.9, y + 1.5, bz + 3, bz + 6), look.color); line(c, P(x, y + 1.5, bz + 2.4), P(x, y + 1.5, bz + 5.4), "#1c1f6b"); }
    if (facing === "r") { fillPoly(c, faceX(x + 2.5, y - 0.9, y + 0.9, bz + 3, bz + 6), look.color); line(c, P(x + 2.5, y, bz + 2.4), P(x + 2.5, y, bz + 5.4), "#1c1f6b"); }
  }
  vbox(c, x + 2.5, y - 1, bz + 0.8 + (typing ? 1 - up : 0), 1.1, 2, 4.6, top);
  if (mug) vbox(c, x + 2.6, y + 0.4, bz + 1.6, 1.5, 1.5, 1.8, "#f4f4f6");
  if ((carry || reading) && facing !== "b") { if (facing === "l") vbox(c, x - 1.6, y + 1.6, bz + 1.2, 3.2, 0.5, 4, "#fbfbfb"); else vbox(c, x + 2.6, y - 1.6, bz + 1.2, 0.5, 3.2, 4, "#fbfbfb"); }
  const hz = bz + 6, dark = "#20232c";
  vbox(c, x - 2.5, y - 2.5, hz, 5, 5, 5, look.skin);
  vbox(c, x - 2.7, y - 2.7, hz + 4, 5.4, 5.4, 1.7, look.hair);
  if (facing === "b") {
    fillPoly(c, faceY(x - 2.5, x + 2.5, y + 2.5, hz + 0.5, hz + 4), shade(look.hair, 1.05));
    fillPoly(c, faceX(x + 2.5, y - 2.5, y + 2.5, hz + 0.5, hz + 4), shade(look.hair, 0.8));
  } else if (facing === "l") {
    fillPoly(c, faceX(x + 2.5, y - 2.5, y + 1, hz + 1, hz + 4), shade(look.hair, 0.8));
    const e1 = P(x - 1.2, y + 2.5, hz + 2.7), e2 = P(x + 1.3, y + 2.5, hz + 2.7);
    px(c, dark, e1.x, e1.y); px(c, dark, e2.x, e2.y);
    if (look.look === "glasses") { px(c, "#e3e7ee", e1.x - 1, e1.y); px(c, "#e3e7ee", e1.x + 1, e1.y); px(c, "#e3e7ee", e2.x + 1, e2.y); }
  } else {
    fillPoly(c, faceY(x - 2.5, x + 1, y + 2.5, hz + 1, hz + 4), shade(look.hair, 1.05));
    const e1 = P(x + 2.5, y - 1.2, hz + 2.7), e2 = P(x + 2.5, y + 1.3, hz + 2.7);
    px(c, dark, e1.x, e1.y); px(c, dark, e2.x, e2.y);
    if (look.look === "glasses") { px(c, "#e3e7ee", e1.x - 1, e1.y); px(c, "#e3e7ee", e2.x + 1, e2.y); }
  }
  if (look.look === "headphones") { vbox(c, x - 0.5, y - 2.9, hz + 4.6, 1, 5.8, 1.6, "#3b404c"); vbox(c, x - 3.3, y - 1, hz + 1.3, 0.8, 2, 2.6, "#3b404c"); vbox(c, x + 2.5, y - 1, hz + 1.3, 0.8, 2, 2.6, "#3b404c"); }
  if (mug && frame % 12 < 6) { const s = P(x + 3.3, y + 1.1, bz + 4.5); px(c, "rgba(235,235,240,0.8)", s.x, s.y - 1); }
}
function droid(c, x, y, frame, carry) {
  fillPoly(c, floorRect(x - 3, y - 3, x + 3, y + 3), "rgba(20,24,40,0.12)");
  const b = frame % 4 < 2 ? 0 : 0.6;
  vbox(c, x - 3, y - 1, 0, 1, 2, 5, "#e3e8ef"); vbox(c, x + 2, y - 1, 0, 1, 2, 5, "#e3e8ef");
  vbox(c, x - 2, y - 2, 1 + b, 4, 4, 6, "#f1f4f8");
  fillPoly(c, faceY(x - 1.3, x + 0.3, y + 2, 2.5 + b, 5.5 + b), "#3c6db4"); fillPoly(c, faceX(x + 2, y - 1, y + 0.5, 3.5 + b, 5.5 + b), "#3c6db4");
  vbox(c, x - 2, y - 2, 7 + b, 4, 4, 1.4, "#c9ced8"); vbox(c, x - 1.3, y - 1.3, 8.4 + b, 2.6, 2.6, 0.9, "#e3e8ef");
  const e = P(x - 0.4, y + 2, 7.9 + b), l = P(x + 1.1, y + 2, 7.9 + b);
  px(c, "#111", e.x, e.y); px(c, frame % 6 < 3 ? "#ff4a4a" : "#7aa7ff", l.x, l.y);
  if (carry) { const p = P(x, y, 13); envelope(c, p.x - 3, p.y - 3); }
}

// ---------- furniture ----------
function chairSeat(c, p) { line(c, P(p.x, p.y, 0), P(p.x, p.y, 4), "#4a4f60"); line(c, P(p.x - 3, p.y, 0), P(p.x + 3, p.y, 0), "#4a4f60"); line(c, P(p.x, p.y - 3, 0), P(p.x, p.y + 3, 0), "#4a4f60"); isoBox(c, p.x - 3, p.y - 3, 4, 6, 6, 1.5, C.chairT, C.chair, C.chairS); }
function chairBack(c, p) { isoBox(c, p.x - 3, p.y + 2, 5.5, 6, 1.5, 8, C.chair, C.chairS, C.chairS); }
function plant(c, x, y, t, size = 1) {
  isoBox(c, x, y, 0, 8 * size, 8 * size, 8 * size, "#f4f5f8", "#dfe2e8", "#c9ced8");
  const top = P(x + 4 * size, y + 4 * size, 8 * size), sway = Math.sin(t * 1.3 + x);
  const leaf = (dx, dy, col, m) => { for (let i = 0; i < m; i++) { const q = i / m; px(c, col, top.x + dx * i + Math.round(sway * q * q * 1.5), top.y + dy * i, 2, 2); } };
  const n = Math.round(7 * size);
  leaf(0, -2, "#2f8a55", n); leaf(-1.3, -1.6, "#3fa366", n); leaf(1.3, -1.6, "#3fa366", n); leaf(-2, -0.8, "#2f8a55", n - 2); leaf(2, -0.8, "#5cc283", n - 2);
}
function glassWall(c, x1, y1, x2, y2, gaps = []) {
  const len = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const pt = (s, z) => P(x1 + ux * s, y1 + uy * s, z);
  let s0 = 0;
  for (const [g0, g1] of [...gaps, [len, len]]) {
    if (g0 > s0) {
      fillPoly(c, [pt(s0, 0), pt(g0, 0), pt(g0, WALL - 6), pt(s0, WALL - 6)], "rgba(196,226,255,0.28)");
      line(c, pt(s0, WALL - 6), pt(g0, WALL - 6), "#b8c3d6"); line(c, pt(s0, 0), pt(g0, 0), "#9aa5b8");
      const n = Math.max(1, Math.round((g0 - s0) / 24));
      for (let i = 0; i <= n; i++) { const s = s0 + ((g0 - s0) * i) / n; line(c, pt(s, 0), pt(s, WALL - 6), "#b8c3d6"); }
    }
    s0 = g1;
  }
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
    for (const [z, label, text] of [["in", "Zoom in", "+"], ["out", "Zoom out", "−"], ["fit", "Show the whole office", "Fit"]]) {
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.z = z;
      b.setAttribute("aria-label", label);
      b.textContent = text;
      ctl.append(b);
    }
    this.away = document.createElement("div");
    this.away.className = "ws-office-away";
    this.away.hidden = true;
    this.box.append(this.zoomer, ctl, this.away);
    this.root.append(this.box, this.mailbar());
    // overlay pieces (positioned in office pixels, scaled with the office)
    const add = (cls, text = "") => { const e = document.createElement("div"); e.className = cls; e.textContent = text; e.hidden = true; this.ov.append(e); return e; };
    this.wb = add("ws-office-wb");
    this.wb.hidden = false;
    this.place(this.wb, P(0, 136, 25.5));
    this.wb.style.width = `${(34 / W) * 100}%`;
    this.tags = new Map();
    this.bubs = [add("ws-office-bub"), add("ws-office-bub")];
    this.done = add("ws-office-bub is-ok", "Result ready");
    this.place(this.done, P(176, 130, 16));
    this.beep = add("ws-office-bub is-droid", "bweep!");
    this.nom = add("ws-office-bub is-ghost", "nom nom");
    this.noteBub = add("ws-office-bub is-note");
    this.trayBub = add("ws-office-bub is-warn", "Needs your OK");
    this.place(this.trayBub, P(8, 86, 14));
    this.extraTag = add("ws-office-extra");
    this.place(this.extraTag, P(186, 92, 0));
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
    this.dr = { x: 120, y: 110, pts: null, dist: 0, len: 0, pause: 1, beep: 0, carry: false };
    this.spider = { z: 26, tz: 20, pause: 1 };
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
    // zoom and drag
    ctl.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const r = this.box.getBoundingClientRect();
      if (b.dataset.z === "fit") this.zoomTo(1);
      else this.zoomTo(this.view.z * (b.dataset.z === "in" ? 1.5 : 1 / 1.5), r.width / 2, r.height / 2);
    });
    this.box.addEventListener("dblclick", (e) => { const r = this.box.getBoundingClientRect(); this.view.z > 1.05 ? this.zoomTo(1) : this.zoomTo(2.2, e.clientX - r.left, e.clientY - r.top); });
    let drag = null;
    this.box.addEventListener("pointerdown", (e) => { if (this.view.z <= 1 || e.target.closest("button")) return; drag = { x: e.clientX, y: e.clientY, tx: this.view.tx, ty: this.view.ty }; this.box.setPointerCapture(e.pointerId); this.box.classList.add("is-grab"); });
    this.box.addEventListener("pointermove", (e) => { if (!drag) return; this.view.tx = drag.tx + e.clientX - drag.x; this.view.ty = drag.ty + e.clientY - drag.y; this.applyView(); });
    const endDrag = () => { drag = null; this.box.classList.remove("is-grab"); };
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
      if (near) { this.noteTo = seatKey(near.s); this.syncTo(); this.sendNote(); }
    });
    // only draw while it's on screen and the window is visible
    this.io = typeof IntersectionObserver === "function" ? new IntersectionObserver((es) => { this.visible = es.some((x) => x.isIntersecting); this.kick(); }) : null;
    this.io?.observe(this.box);
    this.ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { this.ov.style.setProperty("--s", String(this.box.clientWidth / W)); this.applyView(); }) : null;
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

  destroy() {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.io?.disconnect();
    this.ro?.disconnect();
    this.themeWatch.disconnect();
    document.removeEventListener("visibilitychange", this.onVis);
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
      this.actors[k] = { x: home.x, y: home.y, pts: null, dist: 0, len: 0, speed: 40, tasks: [], carry: null, face: "l" };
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
    return `The team's office. ${parts.join("; ")}.`;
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
    if (!this.root.isConnected && this.shell) return; // not on the page: nothing to draw
    const day = document.documentElement.dataset.theme === "light";
    if (day !== this.day) { this.day = day; this.shell = document.createElement("canvas"); this.shell.width = W; this.shell.height = H; drawShell(this.shell.getContext("2d"), day); this.box.classList.toggle("is-day", day); }
    if (REDUCE()) { this.settle(); this.render(); return; } // a still office: everyone where they belong
    if (!this.raf && this.visible && !document.hidden) this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  /** Reduce motion: no walking; everyone is simply where they belong. */
  settle() {
    for (const k of Object.keys(this.actors)) { const a = this.actors[k], h = this.homeOf(k); Object.assign(a, { x: h.x, y: h.y, pts: null, tasks: [], carry: null }); }
    if (this.mailQueue.length) for (const m of this.mailQueue.splice(0)) this.delivered.add(m.id);
    this.transfers = [];
  }

  loop(now) {
    this.raf = 0;
    if (!this.root.isConnected || document.hidden || !this.visible) return; // stopped until shown again (kick)
    if (now - this.lastTick >= 66) { // about 15 frames a second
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
        a.dist += a.speed * dt;
        const pos = along(a.pts, a.dist / (a.len || 1));
        const mx = pos.x - a.x, my = pos.y - a.y;
        if (Math.abs(mx) + Math.abs(my) > 0.01) a.face = Math.abs(mx) > Math.abs(my) ? (mx > 0 ? "r" : "b") : my > 0 ? "l" : "b";
        a.x = pos.x;
        a.y = pos.y;
        if (a.dist >= a.len) { a.pts = null; a.carry = null; }
        continue;
      }
      if (a.tasks.length) { const job = a.tasks.shift(); this.walk(a, job.to, 46, job.carry); continue; }
      const home = this.homeOf(k);
      if (Math.hypot(a.x - home.x, a.y - home.y) > 1) this.walk(a, home, 42, this.asker() === k ? "Needs your OK" : null);
    }
    this.transfers = this.transfers.filter((x) => this.t < x.start + x.dur);
    if (this.reading && this.t > this.reading.until) this.reading = null;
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
    const sp = this.spider;
    if (sp.pause > 0) sp.pause -= dt;
    else { const dz = sp.tz - sp.z, v = (dz < 0 ? 9 : 5) * dt; if (Math.abs(dz) <= v) { sp.z = sp.tz; sp.pause = 0.8 + Math.random() * 4; sp.tz = 8 + Math.random() * 24; } else sp.z += Math.sign(dz) * v; }
    this.clock += dt;
    for (const [name, e] of Object.entries(this.events)) {
      if (e.t >= 0) { e.t += dt; if (e.t > EVENT_LEN[name]) { e.t = -1; e.next = this.clock + EVENT_GAP[name][0] + Math.random() * EVENT_GAP[name][1]; } }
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
    if (this.mail && (this.mail.phase === "toDoor" || this.mail.phase === "pickup")) { const p = P(4, 67, 0); envelope(c, p.x - 3, p.y - 4); }
    const items = this.furniture(t);
    // people: at a desk they're drawn with their chair; otherwise standing, sitting in the break room, or walking
    for (const s of this.seats) {
      const k = seatKey(s), a = this.actors[k], place = this.places[k];
      if (!a || !place) continue;
      if (!a.pts && Math.hypot(a.x - place.seat.x, a.y - place.seat.y) < 1) continue;
      const spot = place.breakSpot, atBreak = spot && !a.pts && Math.hypot(a.x - spot.x, a.y - spot.y) < 1;
      const look = this.looks[k], reading = this.reading?.key === k;
      items.push({ region: roomOf(a), depth: a.x + a.y + (atBreak && spot.pose === "sit" ? 12 : 0), draw: () => atBreak
        ? person(c, a.x, a.y, spot.pose === "sit" ? 1.5 : 0, look, { pose: spot.pose === "sit" ? "sit" : "stand", facing: spot.pose === "sit" ? "r" : "l", mug: spot.pose === "mug", reading, frame: f })
        : person(c, a.x, a.y, 0, look, { pose: a.pts ? "walk" : "stand", facing: a.face ?? "l", frame: a.pts ? Math.floor(t * 7) : 0, carry: Boolean(a.carry), reading }) });
    }
    const d = this.dr;
    items.push({ region: roomOf(d), depth: d.x + d.y, draw: () => droid(c, d.x, d.y, d.pts ? Math.floor(t * 8) : 0, d.carry) });
    for (const reg of [0, 1, 2]) {
      items.filter((i) => i.region === reg).sort((a, b) => a.depth - b.depth).forEach((i) => i.draw());
      if (reg === 0) { glassWall(c, 64, 0, 64, 56, [[36, 54]]); glassWall(c, 0, 56, 64, 56); }
      if (reg === 1) glassWall(c, 190, 0, 190, B, [[98, 124]]);
    }
    // the spider in the break room corner, paper planes, the hungry ghost
    const top = P(258, 2, WALL), end = P(258, 2, this.spider.z);
    line(c, top, end, "#9aa0ab"); px(c, "#1b1b20", end.x - 1, end.y, 3, 2); px(c, "#c0392b", end.x, end.y); px(c, "#1b1b20", end.x - 2, end.y + (f % 2)); px(c, "#1b1b20", end.x + 2, end.y + 1 - (f % 2));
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
      c.save(); c.beginPath(); c.rect(0, 0, W, H);
      for (const w of WINDOWS) { const q = onBackWall(w.x1, w.x2, WIN_Z[0], WIN_Z[1]); c.moveTo(q[0].x, q[0].y); q.slice(1).forEach((p) => c.lineTo(p.x, p.y)); c.closePath(); }
      c.fillStyle = "rgba(12,16,40,0.42)"; c.fill("evenodd"); c.restore();
      for (const s of this.seats) { const k = seatKey(s), pl = this.places[k]; if (pl?.desk && this.activity[k]?.atWork && this.activity[k].tone === "run") this.screen(c, pl.desk, k); }
    }
    this.overlay(plane, eating);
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
    // the Lead's office
    add(4, 16, 0, () => { isoBox(c, 1, 4, 0, 6, 24, 28, "#efe9dc", "#d9cfbb", "#e5dccb"); for (const z of [6, 13, 20]) { let y = 6; for (const [col, w] of [["#b44a3c", 3], ["#3c6db4", 2], ["#3c9a5f", 3], [C.gold, 2], ["#8e75ff", 3], ["#e07a5f", 2], ["#3c6db4", 3]]) { fillPoly(c, [P(7, y, z), P(7, y + w, z), P(7, y + w, z + 5), P(7, y, z + 5)], col); y += w + 0.5; } } });
    add(54, 5, 0, () => { isoBox(c, 48, 1, 0, 12, 8, 18, "#f6f7fa", "#e3e6ec", "#ced3dc"); for (const z of [5, 11]) line(c, P(52, 9, z + 2), P(56, 9, z + 2), "#8d94a3"); this.cat(c, P(54, 5, 18), t); });
    add(56, 44, 0, () => plant(c, 52, 40, t));
    add(8, 46, 0, () => this.coatRack(c, P(8, 46)));
    add(LEAD.seat.x, LEAD.seat.y, 0, () => this.leadChair(c, t), 44);
    add(30, 29, 0, () => this.leadDesk(c, t), 59);
    // the team floor
    DESKS.forEach((desk) => {
      const k = occupant.get(desk) ?? null, seat = { x: desk.x + 12, y: desk.y + 16 };
      add(desk.x + 12, desk.y + 6, 1, () => this.desk(c, desk, k), desk.x + desk.y + 18);
      add(seat.x, seat.y, 1, () => this.deskChair(c, seat, k), seat.x + seat.y - 0.5);
    });
    add(157, 134, 1, () => { isoBox(c, 152, 128, 0, 10, 12, 24, "#2a2d36", "#22252d", "#1b1d24"); const e = 130 + Math.round((Math.sin(t * 2.4) + 1) * 3.5); fillPoly(c, [P(162, 129, 20), P(162, 139, 20), P(162, 139, 22), P(162, 129, 22)], "#0a0a0c"); fillPoly(c, [P(162, e, 20), P(162, e + 2, 20), P(162, e + 2, 22), P(162, e, 22)], "#ff2a2a"); for (let z = 4, i = 0; z < 18; z += 4, i++) { const p = P(162, 137, z); px(c, (Math.floor(t * 3) + i) % 3 ? "#4ade80" : "#1f3a28", p.x, p.y); } });
    add(176, 130, 1, () => { isoBox(c, 168, 124, 0, 16, 12, 8, "#f4f5f8", "#dfe2e8", "#c9ced8"); isoBox(c, 170, 126, 8, 12, 8, 5, "#e3e6ec", "#c9ced8", "#b5bcc8"); if (this.project?.run?.status === "done" && this.frame % 20 < 14) { const p = P(176, 133, 13); paper(c, p.x - 3, p.y - 2, 7, 3); } const l = P(181, 126, 12); px(c, "#4ade80", l.x, l.y); });
    add(60, 136, 1, () => plant(c, 56, 132, t, 1.2));
    add(TRAY.x, TRAY.y, 1, () => { const waiting = (this.ctx?.approvals ?? 0) > 0; isoBox(c, 4, 82, 0, 8, 8, 9, "#ffffff", "#e3e6ec", "#ced3dc"); isoBox(c, 5, 83, 9, 6, 6, 1.5, waiting ? "#ffd27a" : "#e9edf3", waiting ? "#e0a030" : "#cfd5df", waiting ? "#c58a20" : "#b9c0cc"); if (waiting) { const p = P(8, 86, 11); paper(c, p.x - 3, p.y - 2, 6, 3); if (this.frame % 10 < 6) fillPoly(c, floorRect(2, 80, 14, 92), "rgba(242,180,90,0.18)"); } });
    add(5, 97, 1, () => { const p = P(5, 97); px(c, "#cfd5df", p.x - 2, p.y - 8, 5, 8); px(c, "#9aa0ab", p.x, p.y - 12, 1, 4); px(c, "#2f6b3d", p.x - 1, p.y - 24, 3, 12); px(c, "#8dffa4", p.x, p.y - 24, 1, 12); });
    // the break room
    add(216, 5, 2, () => { isoBox(c, 196, 0, 0, 40, 10, 10, "#f4f5f8", "#d9b98a", "#c9a46a"); isoBox(c, 199, 2, 10, 8, 6, 9, "#3a3f4c", "#2b2f3a", "#22252e"); const m = P(203, 8, 12); px(c, "#e9e9ee", m.x, m.y, 2, 2); const pie = P(PIE.x, PIE.y, 10); px(c, "#d9a05b", pie.x - 3, pie.y - 2, 7, 3); px(c, "#f2c77e", pie.x - 3, pie.y - 2, 7, 1); px(c, "#8e2a3a", pie.x - 2, pie.y - 1, 2, 1); px(c, "#8e2a3a", pie.x + 1, pie.y - 1, 2, 1); for (let i = 0; i < 3; i++) { const q = (t * 0.8 + i / 3) % 1, s = P(203, 4, 20 + q * 8); px(c, "rgba(220,224,232,0.8)", s.x + Math.round(Math.sin(q * 6 + i)), s.y); } });
    add(248, 6, 2, () => { isoBox(c, 240, 0, 0, 16, 12, 32, "#f3f5f8", "#dde1e8", "#c7cdd7"); line(c, P(240, 12, 20), P(256, 12, 20), "#b5bcc8"); line(c, P(243, 12, 24), P(243, 12, 30), "#8d94a3"); line(c, P(243, 12, 8), P(243, 12, 17), "#8d94a3"); const h = P(238, 13); for (let i = 0; i < 15; i++) px(c, i % 4 === 1 ? "#ffd23f" : "#ff5fa2", h.x - 1 + Math.floor(i / 5), h.y - 1 - i, 2, 1); });
    add(198, 62, 2, () => { isoBox(c, 193, 46, 0, 10, 32, 5, "#6cc0bd", "#57a8a5", "#4a9490"); isoBox(c, 193, 46, 5, 3, 32, 8, "#7fd0cd", "#62b4b1", "#4a9490"); isoBox(c, 193, 46, 0, 10, 3, 9, "#7fd0cd", "#62b4b1", "#4a9490"); isoBox(c, 193, 75, 0, 10, 3, 9, "#7fd0cd", "#62b4b1", "#4a9490"); });
    add(218, 63, 2, () => { isoBox(c, 212, 56, 0, 12, 14, 5, "#f2cf8f", "#e0b974", "#c9a05c"); const m = P(217, 62, 5); px(c, "#e9e9ee", m.x, m.y - 2, 2, 2); });
    add(242, 104, 2, () => isoBox(c, 236, 98, 0, 12, 12, 12, "#f4f5f8", "#dfe2e8", "#c9ced8"));
    for (const [x, y] of [[232, 112], [252, 112]]) add(x, y, 2, () => { isoBox(c, x - 0.5, y - 0.5, 0, 1, 1, 7, "#8d94a3", "#6f7685", "#6f7685", null); isoBox(c, x - 3, y - 3, 7, 6, 6, 1.5, C.chair, C.chairS, C.chairS); });
    add(254, 34, 2, () => plant(c, 250, 30, t));
    add(214, 132, 2, () => { isoBox(c, 210, 128, 0, 8, 8, 9, "#ffffff", "#e3e6ec", "#ced3dc"); const p = P(214, 132, 9); px(c, "#7f8591", p.x - 3, p.y - 4, 6, 3); px(c, "#a7adb8", p.x - 3, p.y - 4, 6, 1); px(c, "#6b4a2e", p.x, p.y - 1, 1, 3); });
    add(249, 133, 2, () => this.policeBox(c));
    return items;
  }

  desk(c, d, k) {
    isoBox(c, d.x, d.y, 0, 2, 12, 8, C.leg, C.legS, C.legS); isoBox(c, d.x + 22, d.y, 0, 2, 12, 8, C.leg, C.legS, C.legS);
    isoBox(c, d.x, d.y, 8, 24, 12, 2, C.deskTop, C.deskTopR, "#c9a05c");
    isoBox(c, d.x + 11, d.y + 2, 10, 2, 1, 1, "#3a3f4c", "#2b2f3a", "#2b2f3a", null);
    isoBox(c, d.x + 5, d.y + 1.5, 11, 14, 1.5, 9, "#3a3f4c", "#2b2f3a", "#22252e");
    fillPoly(c, [P(d.x + 7, d.y + 6.5, 10), P(d.x + 17, d.y + 6.5, 10), P(d.x + 17, d.y + 8.5, 10), P(d.x + 7, d.y + 8.5, 10)], "#4a5060");
    this.screen(c, d, k);
    if (!k) return;
    this.noteOnDesk(c, d.x + 20, d.y + 7, 10, k);
    const role = this.seats.find((s) => seatKey(s) === k)?.role, o = P(d.x + 21, d.y + 4, 10);
    if (role === "builder") { px(c, "#5fbf4a", o.x - 2, o.y - 2, 3, 2); px(c, "#5fbf4a", o.x, o.y - 4, 1, 2); px(c, "#5fbf4a", o.x, o.y - 4, 2, 1); px(c, "#d9a05b", o.x + 2, o.y - 1, 2, 2); px(c, "#d9a05b", o.x + 3, o.y - 2); } // two plastic dinosaurs
    if (role === "researcher") { px(c, "#b45a3c", o.x - 3, o.y - 2, 6, 2); px(c, "#3c6db4", o.x - 3, o.y - 4, 5, 2); px(c, "#3c9a5f", o.x - 2, o.y - 6, 5, 2); }
    if (role === "reviewer") { // a glass of water that ripples now and then
      const th = this.events.thump.t, wob = th >= 0 ? (Math.floor(th * 14) % 2 ? -1 : 1) : 0;
      px(c, "#cfe3f0", o.x - 2, o.y - 6, 1, 6); px(c, "#cfe3f0", o.x + 2, o.y - 6, 1, 6); px(c, "#cfe3f0", o.x - 2, o.y - 1, 5, 1);
      px(c, "#5d93c2", o.x - 1, o.y - 4, 3, 3); px(c, "#a9d2ee", o.x - 1 + (wob > 0 ? 1 : 0), o.y - 4 + (wob < 0 ? 1 : 0), wob ? 2 : 3, 1);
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
    isoBox(c, d.x + 20, d.y + 2, 10, 10, 1.5, 8, "#3a3f4c", "#2b2f3a", "#22252e");
    const ph = Math.floor(t * 2.6) % 4, b = P(d.x + 7, d.y + 5, 10); // Newton's cradle
    px(c, C.gold, b.x - 6, b.y - 8, 13, 1); px(c, C.gold, b.x - 6, b.y - 8, 1, 8); px(c, C.gold, b.x + 6, b.y - 8, 1, 8);
    [-4, -2, 0, 2].forEach((o, i) => { let x = b.x + o, y = b.y - 3; if (ph === 0 && i === 0) { x -= 2; y -= 1; } if (ph === 2 && i === 3) { x += 2; y -= 1; } px(c, "#8a8a92", b.x + o, b.y - 7, 1, Math.max(1, y - (b.y - 7))); px(c, "#e6e8ee", x, y, 2, 2); });
    if (this.leadKey) this.noteOnDesk(c, d.x + 16, d.y + 7, 10, this.leadKey);
  }

  cat(c, p, t) { const flick = Math.floor(t * 1.5) % 5 === 0; px(c, "#9aa0ab", p.x - 3, p.y - 4, 5, 4); px(c, "#9aa0ab", p.x - 4, p.y - 7, 4, 3); px(c, "#9aa0ab", p.x - 4, p.y - 8); px(c, "#9aa0ab", p.x - 1, p.y - 8); px(c, "#222", p.x - 3, p.y - 6); px(c, "#e05a5a", p.x - 3, p.y - 4, 3, 1); px(c, "#9aa0ab", p.x + 2, p.y - (flick ? 7 : 5), 1, flick ? 4 : 2); }
  coatRack(c, p) { px(c, "#5a3d2a", p.x, p.y - 26, 1, 26); px(c, "#5a3d2a", p.x - 3, p.y - 1, 7, 1); px(c, "#c0392b", p.x - 4, p.y - 22, 9, 9); px(c, "#9e2c20", p.x - 4, p.y - 22, 1, 9); px(c, "#111", p.x - 1, p.y - 22, 3, 1); px(c, C.gold, p.x + 2, p.y - 19); px(c, "#6b4a2e", p.x - 4, p.y - 27, 9, 1); px(c, "#7a5636", p.x - 2, p.y - 30, 5, 3); px(c, "#2a1d14", p.x - 2, p.y - 28, 5, 1); for (const [dx, dy] of [[3, -12], [4, -11], [4, -10], [3, -9], [2, -10]]) px(c, "#5a3d22", p.x + dx, p.y + dy); }
  policeBox(c) {
    const e = this.events.box;
    let a = 1;
    if (e.t >= 0) { const t = e.t; a = t < 2 ? 1 - t / 2 : t < 5 ? 0 : (t - 5) / 2; a = Math.max(0, Math.min(1, a)) * (0.7 + 0.3 * Math.sin(t * 16)); }
    if (a <= 0.03) return;
    c.globalAlpha = a;
    isoBox(c, 242, 126, 0, 14, 14, 30, "#2a55b8", "#1f449a", "#183a85");
    isoBox(c, 243, 127, 30, 12, 12, 2, "#2a55b8", "#1f449a", "#183a85");
    fillPoly(c, [P(242, 140, 25), P(256, 140, 25), P(256, 140, 28), P(242, 140, 28)], "#0d0d10");
    fillPoly(c, [P(256, 126, 25), P(256, 140, 25), P(256, 140, 28), P(256, 126, 28)], "#0d0d10");
    for (const y of [129, 135]) fillPoly(c, [P(256, y, 18), P(256, y + 3, 18), P(256, y + 3, 22), P(256, y, 22)], "#d9e6ff");
    for (const x of [245, 251]) fillPoly(c, [P(x, 140, 18), P(x + 3, 140, 18), P(x + 3, 140, 22), P(x, 140, 22)], "#d9e6ff");
    const l = P(249, 133, 33);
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
    const wb = tasks.length ? ["PLAN", ...tasks.slice(0, 5).map((t) => `${t.state === "passed" ? "[x]" : ["working", "review"].includes(t.state) ? "[>]" : "[ ]"} ${t.n} ${String(t.title).slice(0, 16)}`), ...(this.project.run.status === "done" ? ["DONE!"] : [])] : ["GOAL", ...String(this.project?.goal || "Tell the table what to make").toUpperCase().slice(0, 30).match(/.{1,12}(\s|$)|.{1,12}/g).slice(0, 2)];
    const key = wb.join("|");
    if (key !== this.wbKey) {
      this.wbKey = key;
      this.wb.replaceChildren(...wb.map((line2, i) => { const s = document.createElement(i ? "span" : "b"); s.textContent = line2.trim(); if (line2.startsWith("[x]") || line2 === "DONE!") s.className = "is-ok"; else if (line2.startsWith("[>]")) s.className = "is-run"; return s; }));
    }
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
    for (const s of this.seats) { const k = seatKey(s), a = this.actors[k]; if (a?.pts && a.carry) { const p = P(a.x, a.y, 30); talk.push({ x: p.x, y: p.y, label: a.carry, col: this.looks[k].color }); } }
    if (plane) talk.push({ x: plane.x, y: plane.y - 2, label: plane.label, col: "#ff8a80" });
    this.bubs.forEach((b, i) => { const m = talk[i]; b.hidden = !m; if (!m) return; b.textContent = m.label; b.style.setProperty("--c", m.col); this.place(b, { x: Math.max(60, Math.min(W - 60, m.x)), y: m.y }); });
    this.done.hidden = this.project?.run?.status !== "done";
    this.trayBub.hidden = !(this.ctx?.approvals > 0);
    const d = this.dr;
    this.beep.hidden = !(d.beep > 0);
    if (d.beep > 0) this.place(this.beep, P(d.x, d.y, d.carry ? 22 : 16));
    this.nom.hidden = !eating;
    if (eating) this.place(this.nom, { x: Math.min(W - 30, eating.x), y: eating.y - 8 });
    const r = this.reading, ra = r ? this.actors[r.key] : null;
    this.noteBub.hidden = !ra;
    if (ra) { this.noteBub.textContent = `"${r.text.length > 70 ? `${r.text.slice(0, 67)}...` : r.text}"`; this.place(this.noteBub, P(Math.max(30, ra.x), ra.y, 34)); }
    this.extraTag.hidden = !this.extra;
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
