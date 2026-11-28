import { test } from "node:test";
import assert from "node:assert/strict";
import { dragBox } from "../src/ui/screenSnap.js";

test("dragBox works in any direction and stays inside the picture", () => {
  assert.deepEqual(dragBox(10, 10, 50, 40, 100, 100), { x: 10, y: 10, w: 40, h: 30 });
  assert.deepEqual(dragBox(50, 40, 10, 10, 100, 100), { x: 10, y: 10, w: 40, h: 30 });
  assert.deepEqual(dragBox(-20, 90, 130, 140, 100, 100), { x: 0, y: 90, w: 100, h: 10 });
});
