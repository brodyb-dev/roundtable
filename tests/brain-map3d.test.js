// The 3D Brain map: layout and camera math (the drawing itself is checked by hand).
import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutMap3d, projectPoint, centerOf, clusterOf, labelOf, ZOOM } from "../src/lib/brain/mapLayout3d.js";
import { MAX_NODES } from "../src/lib/brain/mapLayout.js";

const PATHS = [
  "map.md",
  "learnings.md",
  "me/README.md",
  "projects/bakery/README.md",
  "projects/bakery/progress.md",
  "projects/trail-map/README.md",
  "skills/explain-simply.md",
];

test("every note gets a 3D spot, with map.md in the middle", () => {
  const { nodes, hidden } = layoutMap3d(PATHS);
  assert.equal(nodes.length, PATHS.length);
  assert.equal(hidden, 0);
  assert.deepEqual([nodes[0].x, nodes[0].y, nodes[0].z, nodes[0].hub], [0, 0, 0, true]);
  for (const n of nodes) for (const k of ["x", "y", "z"]) assert.ok(Number.isFinite(n[k]), `${n.path}.${k} is a number`);
  assert.equal(new Set(nodes.map((n) => `${n.x},${n.y},${n.z}`)).size, nodes.length, "no two notes sit on the same spot");
});

test("a map.md is drawn even when the folder doesn't have one yet", () => {
  const { nodes } = layoutMap3d(["me/README.md"]);
  assert.equal(nodes[0].path, "map.md");
  assert.equal(nodes.length, 2);
});

test("each project is its own cluster, and its notes hang off its README", () => {
  assert.equal(clusterOf("projects/bakery/progress.md"), "projects/bakery");
  assert.equal(clusterOf("projects/loose.md"), "projects");
  assert.equal(clusterOf("learnings.md"), "(top)");
  const { edges } = layoutMap3d(PATHS);
  const into = (to) => edges.find((e) => e.to === to && e.kind === "tree").from;
  assert.equal(into("projects/bakery/progress.md"), "projects/bakery/README.md");
  assert.equal(into("projects/bakery/README.md"), "map.md");
  assert.equal(into("skills/explain-simply.md"), "map.md", "a cluster with no README joins map.md");
});

test("links between notes are kept only when both notes are on the map", () => {
  const { edges } = layoutMap3d(PATHS, { links: [["map.md", "learnings.md"], ["map.md", "gone.md"], ["map.md", "map.md"]] });
  assert.equal(edges.filter((e) => e.kind === "link").length, 1);
});

test("the same note cap as the flat map keeps big folders quick", () => {
  const many = Array.from({ length: 400 }, (_, i) => `projects/p${i}.md`);
  const { nodes, hidden } = layoutMap3d(many);
  assert.ok(nodes.length <= MAX_NODES + 1);
  assert.equal(hidden, 400 - MAX_NODES);
});

test("labels tell READMEs apart", () => {
  assert.equal(labelOf("projects/bakery/README.md"), "bakery/README.md");
  assert.equal(labelOf("projects/bakery/progress.md"), "progress.md");
  assert.equal(labelOf("map.md"), "map.md");
});

test("the camera puts what it looks at in the middle of the screen, and nearer things bigger", () => {
  const cam = { yaw: 0.6, pitch: -0.25, dist: ZOOM.home, tx: 10, ty: 20, tz: 30 };
  const mid = projectPoint({ x: 10, y: 20, z: 30 }, cam, 800, 600);
  assert.ok(Math.abs(mid.sx - 400) < 1e-9 && Math.abs(mid.sy - 300) < 1e-9);
  const flat = { yaw: 0, pitch: 0, dist: 500, tx: 0, ty: 0, tz: 0 };
  const near = projectPoint({ x: 0, y: 0, z: -200 }, flat, 800, 600);
  const far = projectPoint({ x: 0, y: 0, z: 200 }, flat, 800, 600);
  assert.ok(near.f > far.f && near.depth < far.depth);
  assert.equal(projectPoint({ x: 0, y: 0, z: -480 }, flat, 800, 600), null, "points behind the camera aren't drawn");
});

test("the middle of some notes (for flying to what an AI read)", () => {
  assert.deepEqual(centerOf([{ x: 0, y: 0, z: 0 }, { x: 10, y: -4, z: 2 }]), { x: 5, y: -2, z: 1 });
  assert.deepEqual(centerOf([]), { x: 0, y: 0, z: 0 });
});

test("Reset view finishes the tilt too, and lands exactly on the goal", async () => {
  const { easeCamera } = await import("../src/lib/brain/mapLayout3d.js");
  const cam = { yaw: 1, pitch: 0.2, dist: 620, tx: 0, ty: 0, tz: 0 };
  const goal = { pitch: -0.25, dist: 620, tx: 0, ty: 0, tz: 0 };
  let frames = 0;
  while (!easeCamera(cam, goal, 0.12)) assert.ok(++frames < 200, "it arrives");
  assert.ok(frames > 10, "a tilt-only reset doesn't stop early");
  assert.equal(cam.pitch, -0.25);
  assert.equal(easeCamera(cam, { dist: 300 }, 1), true, "reduced motion jumps straight there");
  assert.equal(cam.dist, 300);
});
