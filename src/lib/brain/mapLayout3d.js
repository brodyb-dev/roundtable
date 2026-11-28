// mapLayout3d.js – positions for the 3D Brain map, plus the camera math that
// turns a 3D point into a spot on the screen. Pure (no DOM), so it can be tested.
//
// Layout: map.md sits in the middle. Each folder is a cluster spread evenly over
// a sphere around it, and each project (projects/<name>/...) is a little cluster
// of its own. The same note cap as the flat map keeps small PCs quick.

import { baseName, topFolder } from "./paths.js";
import { groupOf, MAX_NODES } from "./mapLayout.js";

/** The cluster a note belongs to: "projects/bakery" for project notes, else its top folder ("(top)" for files at the top). */
export function clusterOf(path) {
  const parts = path.split("/");
  if (parts[0] === "projects" && parts.length > 2) return `projects/${parts[1]}`;
  return topFolder(path) || "(top)";
}

/** A short label: "bakery/README.md" for a README (so you can tell them apart), else the file name. */
export function labelOf(path) {
  const parts = path.split("/");
  return parts.at(-1) === "README.md" && parts.length > 1 ? parts.slice(-2).join("/") : baseName(path);
}

/**
 * @param {string[]} paths  every note
 * @param {{ links?: [string, string][] }} opts  links = note-to-note references (from findLinks)
 * @returns {{ nodes: {path, name, group, cluster, x, y, z, r, hub?}[], edges: {from, to, kind}[], hidden: number }}
 */
export function layoutMap3d(paths, { links = [] } = {}) {
  const shown = [...paths].sort().slice(0, MAX_NODES).filter((p) => p !== "map.md");
  const nodes = [{ path: "map.md", name: "map.md", group: "map", cluster: "", x: 0, y: 0, z: 0, r: 9, hub: true }];
  const clusters = new Map();
  for (const p of shown) {
    const key = clusterOf(p);
    if (!clusters.has(key)) clusters.set(key, []);
    clusters.get(key).push(p);
  }
  const keys = [...clusters.keys()];
  // The "golden angle" spreads any number of points evenly over a sphere, with no bunching at the poles.
  const golden = Math.PI * (3 - Math.sqrt(5));
  keys.forEach((key, i) => {
    const y = keys.length === 1 ? 0 : 1 - (2 * (i + 0.5)) / keys.length;
    const ring = Math.sqrt(1 - y * y);
    const turn = golden * i;
    const R = key.startsWith("projects/") ? 230 : 170;
    const cx = Math.cos(turn) * ring * R;
    const cy = y * R * 0.8;
    const cz = Math.sin(turn) * ring * R;
    const files = clusters.get(key);
    const spread = files.length === 1 ? 0 : Math.min(34 + files.length * 4, 90);
    files.forEach((p, j) => {
      const a = (2 * Math.PI * j) / files.length;
      nodes.push({
        path: p,
        name: labelOf(p),
        group: groupOf(p),
        cluster: key,
        x: round(cx + Math.cos(a) * spread),
        y: round(cy + Math.sin(a * 1.7) * spread * 0.6),
        z: round(cz + Math.sin(a) * spread),
        r: p.endsWith("README.md") ? 7 : 5.5,
      });
    });
  });
  // Tree lines: each note joins its cluster's README (if it has one), and that README (or a lone note) joins map.md.
  const readme = new Map();
  for (const n of nodes) if (n.cluster && n.path.endsWith("README.md") && !readme.has(n.cluster)) readme.set(n.cluster, n.path);
  const edges = nodes.slice(1).map((n) => {
    const hub = readme.get(n.cluster);
    return { from: hub && hub !== n.path ? hub : "map.md", to: n.path, kind: "tree" };
  });
  const have = new Set(nodes.map((n) => n.path));
  for (const [a, b] of links) if (a !== b && have.has(a) && have.has(b)) edges.push({ from: a, to: b, kind: "link" });
  return { nodes, edges, hidden: Math.max(0, paths.length - MAX_NODES) };
}

/**
 * Where a 3D point lands on the screen. The camera looks at (tx, ty, tz) from `dist` away,
 * turned by `yaw` (left/right) and `pitch` (up/down). Returns null for points behind the camera.
 * `f` is the zoom factor at that depth (use it to size dots); `depth` is for drawing far things first.
 */
export function projectPoint(pt, cam, width, height) {
  let x = pt.x - cam.tx;
  let y = pt.y - cam.ty;
  let z = pt.z - cam.tz;
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  [x, z] = [x * cy - z * sy, x * sy + z * cy];
  [y, z] = [y * cp - z * sp, y * sp + z * cp];
  const depth = z + cam.dist;
  if (depth < 40) return null;
  const f = (Math.min(width, height) * 1.1) / depth;
  return { sx: width / 2 + x * f, sy: height / 2 + y * f, f, depth };
}

/** The middle of some nodes (for flying to the notes an AI read). */
export function centerOf(nodes) {
  if (!nodes.length) return { x: 0, y: 0, z: 0 };
  const sum = (k) => nodes.reduce((s, n) => s + n[k], 0) / nodes.length;
  return { x: sum("x"), y: sum("y"), z: sum("z") };
}

/**
 * Move the camera part of the way toward `goal` (k = 0.12 is 12% per frame, so it
 * slows as it arrives; k = 1 jumps). Returns true once it has arrived, and then
 * snaps exactly onto the goal. Angles (yaw, pitch) need a much finer "close enough"
 * than distances, because 0.5 of a radian is about 29 degrees.
 */
export function easeCamera(cam, goal, k) {
  let done = true;
  for (const key of Object.keys(goal)) {
    cam[key] += (goal[key] - cam[key]) * k;
    const closeEnough = key === "yaw" || key === "pitch" ? 0.002 : 0.5;
    if (Math.abs(goal[key] - cam[key]) > closeEnough) done = false;
  }
  if (done) Object.assign(cam, goal);
  return done;
}

export const ZOOM = { min: 180, max: 1400, home: 620 };
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (n) => Math.round(n * 10) / 10;

/**
 * Pure: slide the camera sideways/up-down by a drag of (dx, dy) screen pixels, so the
 * map moves with the pointer (panning). Works at any angle: the move happens in the
 * plane of the screen. Returns the new target { tx, ty, tz }.
 */
export function panCamera(cam, dx, dy, width, height) {
  const f = (Math.min(width, height) * 1.1) / cam.dist; // pixels per world unit at the target
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  // The screen's "right" and "down" directions, turned back into map space.
  const right = [cy, 0, -sy];
  const down = [-sp * sy, cp, -sp * cy];
  const ux = dx / f;
  const uy = dy / f;
  return {
    tx: cam.tx - right[0] * ux - down[0] * uy,
    ty: cam.ty - right[1] * ux - down[1] * uy,
    tz: cam.tz - right[2] * ux - down[2] * uy,
  };
}
