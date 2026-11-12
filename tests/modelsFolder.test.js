// Tests for "Where should models be stored?" (src/lib/modelsFolder.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bytesText, parseInfo, driveOf, suggestedFolders } from "../src/lib/modelsFolder.js";

const GB = 1024 ** 3;
const drives = [
  { mount: "C:\\", free: 30 * GB, total: 256 * GB },
  { mount: "D:\\", free: 500 * GB, total: 1000 * GB },
  { mount: "E:\\", free: 5 * GB, total: 32 * GB },
];

test("sizes in plain words", () => {
  assert.equal(bytesText(0), "0 MB");
  assert.equal(bytesText(850 * 1024 ** 2), "850 MB");
  assert.equal(bytesText(12.34 * GB), "12.3 GB");
  assert.equal(bytesText(500 * GB), "500 GB");
});

test("Rust's answer becomes named fields", () => {
  const info = parseInfo([null, "C:\\Users\\b\\.ollama\\models", "C:\\Users\\b\\.ollama\\models", 5 * GB, [["C:\\", 1, 2]]]);
  assert.equal(info.saved, null);
  assert.equal(info.current, "C:\\Users\\b\\.ollama\\models");
  assert.deepEqual(info.drives, [{ mount: "C:\\", free: 1, total: 2 }]);
});

test("the drive a folder is on", () => {
  assert.equal(driveOf("c:\\users\\b\\.ollama\\models", drives).mount, "C:\\");
  assert.equal(driveOf("Z:\\x", drives), null);
});

test("suggested folders: other drives with room, most free space first", () => {
  const s = suggestedFolders(drives, "C:\\Users\\b\\.ollama\\models");
  assert.deepEqual(s.map((d) => d.folder), ["D:\\Ollama\\models"]); // E: is too small, C: is in use
  assert.equal(suggestedFolders([{ mount: "/Volumes/Big", free: 100 * GB, total: 1 }], "/Users/b/.ollama/models")[0].folder, "/Volumes/Big/Ollama/models");
});
