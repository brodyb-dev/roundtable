import { test } from "node:test";
import assert from "node:assert/strict";
import { panCamera, projectPoint } from "../src/lib/brain/mapLayout3d.js";

test("panning moves the map with the pointer, at any angle", () => {
  for (const cam of [{ yaw: 0, pitch: 0, dist: 600, tx: 0, ty: 0, tz: 0 }, { yaw: 0.6, pitch: -0.25, dist: 900, tx: 10, ty: -5, tz: 3 }]) {
    const before = projectPoint({ x: 0, y: 0, z: 0 }, cam, 800, 600);
    const moved = { ...cam, ...panCamera(cam, 50, -20, 800, 600) };
    const after = projectPoint({ x: 0, y: 0, z: 0 }, moved, 800, 600);
    // A point near the target slides by about the drag distance.
    assert.ok(Math.abs(after.sx - before.sx - 50) < 6, `x moved ${after.sx - before.sx}`);
    assert.ok(Math.abs(after.sy - before.sy + 20) < 6, `y moved ${after.sy - before.sy}`);
  }
});
