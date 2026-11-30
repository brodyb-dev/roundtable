// Rules that are checked twice: once in JavaScript (so the person sees why at once)
// and again in Rust (the real guard). These tests keep the JS side in step with the
// Rust tests in src-tauri/src/lib.rs and src-tauri/src/project_fs.rs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isSafeExternalUrl } from "../src/lib/urls.js";
import { openscadArgsProblem, isDeviceName } from "../src/lib/workspace/actions.js";

test("links: & is fine after the ?, not before it (same as is_safe_external_url)", () => {
  for (const ok of ["https://a.com/?a=1&b=2", "https://www.google.com/search?q=pla+tolerance&hl=en"]) {
    assert.equal(isSafeExternalUrl(ok), true, ok);
  }
  for (const bad of ["https://a.com/a&b", "https://a&b.com/?x=1", "https://a.com/?a=1&b=2|calc", "https://a.com/#x&y"]) {
    assert.equal(isSafeExternalUrl(bad), false, bad);
  }
});

test("Windows device names are spotted in any letter case, with or without an ending", () => {
  for (const name of ["CON", "nul.txt", "aux", "com1.log", "LPT9", "Prn.md", "CONIN$"]) assert.equal(isDeviceName(name), true, name);
  for (const name of ["console.md", "com10", "lpt", "nullable.txt", "model.scad", ""]) assert.equal(isDeviceName(name), false, name);
});

test("openscad files must be plain, visible project files (same as inside_project)", () => {
  for (const bad of [
    ["-o", ".roundtable/project.json", "model.scad"],
    ["-o", "out/.git/x.stl", "model.scad"],
    ["-o", "m.stl", ".hidden/model.scad"],
    ["-o", "NUL", "model.scad"],
    ["-o", "con.stl", "model.scad"],
    ["-o", "m.stl", "parts/aux.scad"],
    ["-o", "out//m.stl", "model.scad"],
    ["-o", "./m.stl", "model.scad"],
  ]) {
    assert.match(openscadArgsProblem(bad), /Not allowed/, bad.join(" "));
  }
  assert.equal(openscadArgsProblem(["-o", "out/m.stl", "--export-format", "binstl", "-D", "w=4", "parts/m.scad"]), "");
});
