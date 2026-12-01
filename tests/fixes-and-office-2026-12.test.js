// Tests for Track A (printGate physical-safety fixes & reviewer parity/edge-case fixes)
// and Track B (smooth NPC movement, visitor door lifecycle, Lead done state, board & 3D Studio UX).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { printGate, isPrinterAction, toolWords } from "../src/lib/workspace/gates.js";
import { cleanNotePath, cleanFolderPath } from "../src/lib/brain/paths.js";
import { isDeviceName, memoryIO } from "../src/lib/workspace/fs.js";
import { openscadArgsProblem, slicerArgsProblem, applySingleEdit } from "../src/lib/workspace/actions.js";
import { checkJson, checkBrackets, checkHtml } from "../src/lib/workspace/syntaxGate.js";
import { suggestedPrompt, lessonDraft } from "../src/lib/workspace/failureCoach.js";
import { parseEnvLine, parseEnvLines, envKeyProblem } from "../src/lib/mcp/servers.js";
import { DEFAULT_SETTINGS } from "../src/state.js";
import { branchRecord } from "../src/lib/workspace/branch.js";
import {
  DESKS, LEAD, BREAK_SPOTS, DOOR, DOOR_ENTRY, TRAY_STAND, seatOfDesk, standOfDesk,
  route, smoothPath, pathLength, walkable, roomOf, walkFacing, advanceAlong,
  seatActivity, planBoard, GUESTS, nextGuestIndex, createGuestState, stepGuest, doorFadeAlpha,
} from "../src/lib/workspace/office.js";

const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

// ---------- Track A1: printGate / isPrinterAction physical safety ----------

test("printGate: all pg.mjs dangerous cases ask, and prusa.cancel_print stays non-asking", () => {
  const mustAsk = [
    "octoprint.upload_and_print",
    "moonraker.gcode_script",
    "printer.gcode.script",
    "octoprint.set_bed_target",
    "octoprint.set_tool_target",
    "klipper.printer_command",
    "octoprint.select_file",
    "octoprint.load_and_print",
    "moonraker.print_file",
    "octoprint.send_gcode",
    "bambu.set_nozzle",
    "octoprint.connect_printer",
    "octoprint.start_job",
    "octoprint.job",
    "octoprint.set_fan_speed",
    "octoprint.home_axes",
    "bambu.print",
    "get_and_start",
  ];
  for (const name of mustAsk) {
    const card = printGate(name, {}, "AI", "octoprint printer");
    assert.ok(card, `${name} must ask on a printer server`);
    assert.equal(card.always, false);
  }
  assert.equal(printGate("prusa.cancel_print", {}, "AI", "octoprint printer"), null);
  assert.ok(printGate("octoprint.job", { command: "start" }, "AI", "octoprint"));
  assert.ok(printGate("octoprint.select_file", { print: "true" }, "AI", "octoprint"));
  assert.ok(printGate("start_print", {}, "AI", "Home Assistant smart plug server"));
});

test("printGate: dotted tool names preserve all segments after the server prefix", () => {
  assert.deepEqual(toolWords("octoprint.printer.heat.bed"), ["printer", "heat", "bed"]);
  assert.deepEqual(toolWords("printer.gcode.script"), ["gcode", "script"]);
  assert.deepEqual(toolWords("srv.a.b.setNozzle"), ["a", "b", "set", "nozzle"]);
  assert.ok(isPrinterAction("octoprint.printer.heat.bed"));
  assert.ok(isPrinterAction("printer.gcode.script"));
  assert.ok(isPrinterAction("myserver.stepper.disable"));
  assert.ok(isPrinterAction("myserver.bed_level"));
  assert.ok(isPrinterAction("myserver.calibrate_hotend"));
});

test("printGate: recursive nested args, non-empty START_ARGS objects, and raw gcode/command values trigger safety prompt", () => {
  assert.ok(isPrinterAction("helper.upload", { options: { print: true } }));
  assert.ok(isPrinterAction("helper.upload", { print: { copies: 1 } }));
  assert.ok(isPrinterAction("helper.upload", { params: { nested: { start: "yes" } } }));
  assert.ok(isPrinterAction("helper.batch", { steps: [{ power_on: 1 }] }));
  assert.ok(isPrinterAction("helper.run", { command: "start" }));
  assert.ok(isPrinterAction("helper.run", { payload: { action: "resume" } }));
  assert.ok(isPrinterAction("helper.run", { payload: { gcode: "M104 S210" } }));
  assert.ok(isPrinterAction("helper.run", { script: "G28" }));
  assert.ok(isPrinterAction("helper.run", { command: "M109 S205" }));
  // Safe stop/report values in command/action args do not trigger.
  assert.equal(isPrinterAction("helper.job", { command: "cancel" }), false);
  assert.equal(isPrinterAction("helper.job", { command: "pause" }), false);
  assert.equal(isPrinterAction("helper.job", { command: "status" }), false);
  assert.equal(isPrinterAction("helper.job", { command: "cancel_print" }), false);
  assert.equal(isPrinterAction("helper.upload", { options: { print: false, start: "off" } }), false);
  // Deeply nested objects beyond depth 6 fail safely without throwing.
  let deep = { print: true };
  for (let i = 0; i < 12; i++) deep = { wrap: deep };
  assert.equal(typeof isPrinterAction("helper.safe", deep), "boolean");
});

test("printGate: printer-looking server flips default to ask except strictly safe reports/stops", () => {
  const about = "OctoPrint 3D printer server";
  assert.ok(printGate("octoprint.mystery_tool", {}, "AI", about));
  assert.ok(printGate("octoprint.get_gcode_script", {}, "AI", about));
  assert.ok(printGate("octoprint.read_command", {}, "AI", about));
  for (const safe of ["prusa.cancel_print", "octoprint.get_temperature", "octoprint.get_printer_status", "octoprint.counterpart_print_progress", "octoprint.pause_print", "octoprint.list_printer_files"]) {
    assert.equal(printGate(safe, {}, "AI", about), null, `${safe} stays non-asking`);
  }
});

test("chatTools.js: clears 25s timeout, suppresses Always allow wording on safety, includes non-secret env", () => {
  const tools = src("src/ui/chatTools.js");
  assert.match(tools, /\.finally\(\(\) => clearTimeout\(timer\)\)/);
  assert.match(tools, /safety \? "" : " With \\"Always allow\\"/);
  assert.match(tools, /Object\.entries\(server\.env \?\? \{\}\)/);
});

// ---------- Track A2: Reviewer parity & edge-case fixes ----------

test("paths.js & fs.js: Windows device names rejected in Brain notes, Brain folders, and project paths", () => {
  for (const bad of ["CON", "CON ", "CON .md", "con.txt", "NUL", "NUL ", "PRN", "AUX", "COM0", "COM9", "LPT0", "LPT9", "CONIN$", "CONOUT$"]) {
    assert.equal(isDeviceName(bad), true, bad);
  }
  for (const badNote of ["CON.md", "CON .md", "NUL/a.md", "projects/PRN/goal.md", "aux.md", "COM1.md", "lpt9/x.md", "CONIN$.md"]) {
    assert.equal(cleanNotePath(badNote), null, badNote);
  }
  for (const badFolder of ["CON", "CON ", "NUL", "projects/AUX", "COM3", "projects/LPT1/sub"]) {
    assert.equal(cleanFolderPath(badFolder), null, badFolder);
  }
  assert.equal(cleanNotePath("projects/bakery/goal.md"), "projects/bakery/goal.md");
  assert.equal(cleanNotePath("console.md"), "console.md");
  assert.equal(cleanFolderPath("projects/console"), "projects/console");
});

test("actions.js: insideProject rejects trailing dots/spaces and bad Windows chars; applySingleEdit handles empty find", () => {
  assert.match(openscadArgsProblem(["-o", "out./m.stl", "model.scad"]), /Not allowed/);
  assert.match(openscadArgsProblem(["-o", "out /m.stl", "model.scad"]), /Not allowed/);
  assert.match(openscadArgsProblem(["-o", "m?.stl", "model.scad"]), /Not allowed/);
  assert.match(openscadArgsProblem(["-o", "m<1>.stl", "model.scad"]), /Not allowed/);
  assert.match(slicerArgsProblem("prusa-slicer-console", ["--export-gcode", "-o", "out./m.gcode", "m.stl"]), /Not allowed/);
  assert.deepEqual(applySingleEdit("hello world", "", "x"), { ok: false, reason: "not found" });
  assert.deepEqual(applySingleEdit("hello world", null, "x"), { ok: false, reason: "not found" });
  assert.deepEqual(applySingleEdit("hello world", "world", "there"), { ok: true, text: "hello there" });
});

test("state.js: DEFAULT_SETTINGS includes failureCoach === true and clean comments", () => {
  assert.equal(DEFAULT_SETTINGS.failureCoach, true);
  const stateSrc = src("src/state.js");
  assert.match(stateSrc, /lastSeenVersion: null, \/\/ for "What's new" after an update/);
  assert.doesNotMatch(stateSrc, /brainGroomDay:.*What's new/);
});

test("syntaxGate.js: EOF regex, postfix ++/-- before division, CRLF continuations, </script> in string/regex/template, truncated script, BOM", () => {
  // Unclosed regex at EOF
  const eofRe = checkBrackets("const r = /abc");
  assert.ok(eofRe, "unclosed regex at EOF must be caught");
  assert.match(eofRe.message, /regular expression/i);

  // Postfix ++ / -- before division (not regex!)
  assert.equal(checkBrackets("const z = x++ / 2;\nconst w = a-- / b;"), null);
  assert.equal(checkBrackets("const ok = (n)++ / 2 + arr[0]-- / 3;"), null);
  // Real regex after + still works
  assert.equal(checkBrackets("const s = 'a' + /foo\\//i.test('foo/');"), null);

  // Windows CRLF line continuations inside strings and templates keep line numbers accurate
  assert.equal(checkBrackets("const a = 'one\\\r\ntwo';\nconst b = `three\\\r\nfour`;"), null);
  const errLine = checkBrackets("const a = 'one\\\r\ntwo';\nconst bad = (1;");
  assert.ok(errLine);
  assert.equal(errLine.line, 3, "line count stays accurate after CRLF continuation");

  // </script> inside a JS string inside an inline <script> tag
  assert.equal(checkHtml('<html><body><script>const s = "</script>"; const x = 1;</script></body></html>'), null);
  const badAfter = checkHtml('<html><body><script>const s = "</script>"; const x = (1;</script></body></html>');
  assert.ok(badAfter, "broken bracket after '</script>' string is still caught");
  assert.match(badAfter.message, /never closed/);

  // Regex literal containing a quote inside <script> must not start a false string
  assert.equal(checkHtml('<script>const r = /"/; const x = 1;</script>'), null);
  // Nested template literal inside ${...} containing </script> must not close the script early
  assert.equal(checkHtml('<script>const s = `${`</script>`}`;</script>'), null);
  // Truncated </script at EOF fails cleanly
  const truncated = checkHtml('<script>const x = 1;</script');
  assert.ok(truncated, "truncated </script at EOF must be caught");

  // BOM stripped via \uFEFF escape
  assert.equal(checkJson('\uFEFF{"ok": true}'), null);
  assert.match(src("src/lib/workspace/syntaxGate.js"), /\\uFEFF/);
});

test("failureCoach.js: YAML frontmatter quotes special project names and suggestedPrompt stops at next ## heading", () => {
  const draft = lessonDraft({ n: 1, title: "Fix chart", round: 2 }, { project: 'Home: v2 #1 "beta"\nline2', date: "2026-12-01", firstFeedback: "- missing label" });
  assert.ok(draft);
  assert.match(draft.learning.text, /project: "Home: v2 #1 \\"beta\\" line2"/);
  assert.doesNotMatch(draft.correction.text, /beta"\nline2/);

  const answer = "## Why it failed\nToo vague.\n\n## Suggested prompt\n> Build a static HTML budget tracker.\n> Load data from sample.csv.\n\n## Extra notes\n> This quote is in another section and must not be included.\n";
  assert.equal(suggestedPrompt(answer), "Build a static HTML budget tracker.\nLoad data from sample.csv.");
});

test("servers.js: BLOCKED_ENV parity with Rust mcp.rs rejects code-loading env vars", () => {
  const secret = "super-secret-value-999";
  for (const name of ["NODE_OPTIONS", "NODE_PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "PYTHONPATH", "PYTHONHOME", "PYTHONSTARTUP", "PYTHONUSERBASE", "PYTHONEXECUTABLE", "DYLD_INSERT_LIBRARIES", "dyld_library_path"]) {
    assert.ok(envKeyProblem(name).length > 0, name);
    const res = parseEnvLine(`${name}=${secret}`);
    assert.deepEqual(res.env, {}, name);
    assert.ok(res.error.length > 0, name);
    assert.ok(!res.error.includes(secret), "never echoes the secret value");
    const lines = parseEnvLines(`PRINTER_HOST=octopi.local\n${name}=bad`);
    assert.ok(lines.error.length > 0, `parseEnvLines rejects ${name}`);
  }
});

test("branch.js: branchRecord deep-clones seats so nested mutations never affect the original", () => {
  const orig = { folder: "shop", name: "Shop", kind: "website", goal: "g", checks: ["c"], seats: [{ role: "builder", key: "builder", name: "Builder", modelId: "m1", meta: { tags: ["a"] } }] };
  const copy = branchRecord(orig, "shop-try", { label: "Task 1" });
  copy.seats[0].meta.tags.push("b");
  assert.deepEqual(orig.seats[0].meta.tags, ["a"]);
});

// ---------- Track B2: Smooth human-like NPC movement ----------

test("smoothPath & route: every smoothed interior point stays walkable and long routes keep >= 3 waypoints", () => {
  const spots = [...DESKS.map(seatOfDesk), ...DESKS.map(standOfDesk), LEAD.seat, ...BREAK_SPOTS, DOOR, DOOR_ENTRY, TRAY_STAND];
  for (const a of spots) {
    for (const b of spots) {
      const pts = route(a, b);
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      assert.ok(pts.length >= 3 || d < 12, `route length >= 3 for dist ${d.toFixed(1)}`);
      // Every interior waypoint and dense sample between interior waypoints stays walkable.
      for (const p of pts.slice(1, -1)) assert.ok(walkable(p), `waypoint ${JSON.stringify(p)} walkable`);
      const interior = pts.slice(1, -1);
      for (let i = 1; i < interior.length; i++) {
        const segLen = Math.hypot(interior[i].x - interior[i - 1].x, interior[i].y - interior[i - 1].y);
        const steps = Math.max(1, Math.ceil(segLen));
        for (let s = 0; s <= steps; s++) {
          const f = s / steps;
          const pt = { x: interior[i - 1].x + (interior[i].x - interior[i - 1].x) * f, y: interior[i - 1].y + (interior[i].y - interior[i - 1].y) * f };
          assert.ok(walkable(pt), `smoothed point (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) stays walkable`);
        }
      }
    }
  }
  assert.deepEqual(smoothPath([]), []);
  assert.deepEqual(smoothPath([{ x: 1, y: 1 }]), [{ x: 1, y: 1 }]);
});

test("walkFacing & advanceAlong: zero 90-degree rapid oscillation on noisy diagonals, L-turns, multi-room routes, and zero-length routes", () => {
  // 0. Zero-length route finishes immediately without phantom movement.
  const stationary = { x: 40, y: 50, pts: [{ x: 40, y: 50 }], len: 0, dist: 0, face: "r", faceHold: 0 };
  assert.equal(advanceAlong(stationary, 40, 0.066), true);
  assert.deepEqual({ x: stationary.x, y: stationary.y, dist: stationary.dist, face: stationary.face }, { x: 40, y: 50, dist: 0, face: "r" });

  // 1. Noisy 45-degree diagonal steps around equality must never flip back and forth.
  let face = "r";
  const diagChanges = [];
  for (let i = 0; i < 60; i++) {
    const noise = i % 2 === 0 ? 0.03 : -0.03;
    const next = walkFacing(1 + noise, 1 - noise, face);
    if (next !== face) diagChanges.push([i, face, next]);
    face = next;
  }
  assert.equal(diagChanges.length, 0, `expected zero diagonal flicker, got ${JSON.stringify(diagChanges)}`);

  // 2. Micro-step deadband keeps previous facing.
  assert.equal(walkFacing(0.02, 0.02, "u"), "u");
  assert.equal(walkFacing(-0.02, -0.02, "b"), "b");

  // 3. Simulate walking across diagonal, L-shaped, and multi-room routes at 15Hz (dt = 0.066s).
  const routes = [
    route(DOOR_ENTRY, BREAK_SPOTS[0]), // multi-room: door -> team floor -> kitchen doorway -> break room
    route(LEAD.seat, BREAK_SPOTS[2]), // multi-room: Lead office -> team floor -> break room
    route(seatOfDesk(DESKS[0]), TRAY_STAND), // L-shaped + diagonal
    route(BREAK_SPOTS[1], seatOfDesk(DESKS[5])), // break room -> pod desk
  ];
  for (const pts of routes) {
    const actor = { x: pts[0].x, y: pts[0].y, pts, len: pathLength(pts), dist: 0, face: "l", faceHold: 0 };
    const history = [];
    let t = 0;
    for (let step = 0; step < 600; step++) {
      const done = advanceAlong(actor, 40, 0.066);
      t += 0.066;
      if (!history.length || history.at(-1).face !== actor.face) history.push({ t, face: actor.face });
      if (done) break;
    }
    assert.ok(actor.dist >= actor.len - 1e-6, "reached destination");
    // Assert zero A -> B -> A oscillation within 0.5s across the entire route.
    for (let i = 2; i < history.length; i++) {
      const isFlipBack = history[i].face === history[i - 2].face && history[i].t - history[i - 2].t < 0.5;
      assert.equal(isFlipBack, false, `rapid oscillation detected: ${JSON.stringify(history.slice(i - 2, i + 1))}`);
    }
  }
});

// ---------- Track B8: Visitor NPC door lifecycle ----------

test("visitor lifecycle: away -> entering -> visiting -> leaving -> away -> entering at DOOR_ENTRY, swaps only when away", () => {
  // Away state always returns 0 alpha regardless of coordinates.
  assert.equal(doorFadeAlpha({ state: "away", x: 100, y: 80 }), 0);

  // Deterministic PRNG for repeatable simulation.
  let seed = 42;
  const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

  const gu = createGuestState({ index: 0, rand });
  assert.equal(gu.state, "away");
  assert.equal(doorFadeAlpha(gu), 0, "invisible at DOOR_ENTRY");

  const statesSeen = ["away"];
  let firstVisitIndex = null;
  let secondVisitIndex = null;
  let insideSwapCount = 0;
  let prevState = gu.state;
  let prevIndex = gu.index;

  // Test mid-chat guard: force stay to 0 while talking = true in visiting.
  let testedTalkGuard = false;

  for (let i = 0; i < 4000; i++) {
    let talking = false;
    if (gu.state === "visiting" && !gu.pts && !testedTalkGuard) {
      gu.stay = -1;
      talking = true;
      stepGuest(gu, 0.1, { talking, rand });
      assert.equal(gu.state, "visiting", "does not leave mid-chat");
      testedTalkGuard = true;
      continue;
    }
    stepGuest(gu, 0.1, { talking: false, rand });
    if (gu.state !== prevState) {
      statesSeen.push(gu.state);
      if (gu.state === "entering") {
        assert.deepEqual({ x: gu.x, y: gu.y }, DOOR_ENTRY, "spawns at DOOR_ENTRY");
        assert.equal(roomOf(gu.pts.at(-1)), 2, "entering destination is in break room");
        if (firstVisitIndex === null) firstVisitIndex = gu.index;
        else if (secondVisitIndex === null) secondVisitIndex = gu.index;
      }
      if (gu.state === "visiting") {
        assert.equal(roomOf(gu), 2, "arrived inside break room");
        assert.equal(doorFadeAlpha(gu), 1, "fully opaque inside break room");
      }
      if (gu.state === "leaving") {
        assert.deepEqual(gu.pts.at(-1), DOOR_ENTRY, "leaving walks back to DOOR_ENTRY");
      }
      if (gu.state === "away" && prevState === "leaving") {
        assert.deepEqual({ x: gu.x, y: gu.y }, DOOR_ENTRY, "exited at DOOR_ENTRY");
      }
      prevState = gu.state;
    }
    if (gu.index !== prevIndex) {
      if (prevState !== "away" && gu.state !== "entering") insideSwapCount++;
      prevIndex = gu.index;
    }
    if (secondVisitIndex !== null) break;
  }

  assert.ok(testedTalkGuard, "mid-chat guard exercised");
  assert.equal(insideSwapCount, 0, "visitor never swaps appearance while inside the office");
  assert.notEqual(firstVisitIndex, null);
  assert.notEqual(secondVisitIndex, null);
  assert.notEqual(secondVisitIndex, firstVisitIndex, "switches to a different guest after exiting through the door");
  assert.deepEqual(statesSeen.slice(0, 6), ["away", "entering", "visiting", "leaving", "away", "entering"]);
  // nextGuestIndex never repeats prevIndex when count > 1.
  for (let prev = 0; prev < GUESTS.length; prev++) {
    for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
      assert.notEqual(nextGuestIndex(prev, GUESTS.length, () => r), prev);
    }
  }
});

// ---------- Track B5: Lead done state & whiteboard check-off ----------

test("Lead done state and whiteboard check-off: seatActivity & planBoard", () => {
  const seats = [
    { role: "lead", name: "Lead", modelId: "claude-opus-5-5" },
    { role: "builder", name: "Builder", modelId: "claude-sonnet-5-5" },
  ];
  const tasks = [
    { n: 1, title: "Build page", seat: "builder", state: "passed" },
    { n: 2, title: "Polish styles", seat: "builder", state: "passed" },
    { n: 3, title: "Write notes", seat: "builder", state: "passed" },
    { n: 4, title: "Final check", seat: "builder", state: "passed" },
  ];
  const act = seatActivity({ seats, run: { status: "done", plan: { tasks } } });
  assert.deepEqual(act.lead, { status: "Results published", tone: "ok", atWork: true });

  const wb = planBoard(tasks, { rows: 4, finished: true });
  assert.equal(wb.title, "PLAN: all done!");
  assert.equal(wb.lines.length, 4, "reserves 1 row for the published check-off within 4 rows");
  assert.deepEqual(wb.lines.at(-1), { text: "[x] Results: check Output", mark: "x" });
});

// ---------- Track B1, B3, B4, B5, B6, B7, B8: UI wiring & non-regression ----------

test("UI wiring: ambient office, persistent Team view, card pencil + add card, planning cards, pixel fixes, 3D Studio", () => {
  const ws = src("src/ui/workspaceView.js");
  // B1
  assert.match(ws, /ws-welcome-hero/);
  assert.match(ws, /ws-welcome-office/);
  assert.match(ws, /__ambient__/);
  assert.match(ws, /ws-dot-ok/);
  assert.match(ws, /"Open Output"/);
  // B4
  assert.match(ws, /ws-card-actions/);
  assert.match(ws, /ws-card-btn ws-card-edit/);
  assert.match(ws, /ws-card ws-card-add/);
  assert.match(ws, /\.r-team \.ws-card\[data-key\]/);
  // B5
  assert.match(ws, /Results published — Check Output/);
  assert.match(ws, /RESULTS PUBLISHED/);
  assert.match(ws, /btn ws-card-cta is-ok/);
  // B6
  assert.match(ws, /ws-node is-planning/);
  assert.match(ws, /ws-plan-strip/);
  assert.match(ws, /ws-plan-card/);
  assert.match(ws, /Unassigned tasks/);
  // B7 & async mount guard
  assert.match(ws, /ws-mainfile ws-mainfile-3d/);
  assert.match(ws, /"Open in Bambu Studio"/);
  assert.match(ws, /"3D Preview"/);
  assert.match(ws, /if \(!holder\.isConnected\) return;/);

  const p3d = src("src/ui/preview3d.js");
  assert.match(p3d, /"Save PNG"/);
  assert.match(p3d, /Download \$\{ext\}/);
  assert.match(p3d, /"Open in Bambu Studio"/);
  assert.match(p3d, /openInSlicer/);
  assert.match(p3d, /nextSliderId\+\+/);

  const off = src("src/ui/officeView.js");
  // B3
  assert.match(off, /ring\(7\.8, "#b03024"\); ring\(5\.8, "#eceff3"\); ring\(4\.1, "#2a4f9e"\);/);
  assert.match(off, /\{ x1: 214, x2: 226 \}/);
  assert.doesNotMatch(off, /c\.fill\("evenodd"\)/, "no post-furniture evenodd window cutout");
  assert.match(off, /#b8c1cf/);
  // B8 & dblclick button guard
  assert.match(off, /this\.guest\.state !== "away" \? \[this\.guest\] : \[\]/);
  assert.match(off, /doorFadeAlpha\(gu\)/);
  assert.match(off, /Results published - check Output/);
  assert.match(off, /closest\("button, \.ws-office-card"\)/);

  const css = src("src/styles/workspace.css");
  assert.match(css, /\.ws-office-zoomer\s*\{[\s\S]*--s:\s*2;/);
});

test("memoryIO.openInSlicer validates 3D extensions and records slicer choice", async () => {
  const io = memoryIO({ p: { "part.stl": "solid\nendsolid\n", "readme.md": "# hi" } });
  await io.openInSlicer("p", "part.stl", "bambu");
  assert.deepEqual(io.openedSlicers, [{ folder: "p", path: "part.stl", slicer: "bambu" }]);
  assert.deepEqual(io.opened, ["p/part.stl"]);
  await assert.rejects(() => io.openInSlicer("p", "readme.md", "bambu"), /3D model/);
});
