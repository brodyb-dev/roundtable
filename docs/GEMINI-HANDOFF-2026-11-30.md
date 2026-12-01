# Gemini Session Handoff for Claude (2026-11-30 Late Night)

This file summarizes everything implemented, reviewed, tested, and researched after Claude's 2026-11-30 late-night session ended at commit `da1026d`, so Claude can pick up seamlessly tomorrow.

## 1. Workflow Used
Per the owner's instructions:
- **UI Designer** scoped all 8 owner UI/office/planner/3D requests against Roundtable's graphite + neural palette, zero-emoji rule, WCAG 2.2 accessibility, and non-regression contract.
- **Focused Code Reviewer** completed Claude's interrupted review of `c96cc04..da1026d` and locked in style/non-regression guardrails.
- **Researcher** audited Roundtable's token-saving, project-saving, Brain connection, context/safety loop, and open-source GitHub ecosystem -> saved to `docs/research/obsidian-and-token-savings.md` and `docs/research/ai-agent-ecosystem-and-loops.md`.
- **2-Builder Bake-Off:** Builder 1 and Builder 2 independently built all fixes in isolated scratch repos (without touching `A:\roundtable`).
- **Comparison Reviewer** diffed both side by side, selected the strongest parts of each, and caught 5 edge cases both builders missed.
- **Final Integrator Builder** applied the merged best-of-both blueprint cleanly onto `A:\roundtable`, followed by a **Final Verification Reviewer** pass (verdict: **PASS**, 0 blockers, 0 should-fixes, 0 regressions).

## 2. Everything Implemented (20 modified files + 1 new test file)

### Track A: Claude's Unfinished Security & Code-Review Fixes (`c96cc04..HEAD`)
1. **Physical-safety `printGate` / `isPrinterAction` (`src/lib/workspace/gates.js`, `src/ui/chatTools.js`, `scripts/dev/pg.mjs`):**
   - `toolWords()` now strips only the first `server.` prefix via `indexOf(".")` (so dotted names like `octoprint.printer.heat.bed` or `printer.gcode.script` keep all tokens).
   - `PASS_THROUGH` nouns (`gcode`, `command`, `commands`, `script`) trigger on their own without needing a verb (preserving safe non-printer `upload_gcode` without `print: true`).
   - Expanded `ACTION_WORDS` with hardware/actuator/temperature terms (`target`, `nozzle`, `bed`, `hotend`, `fan`, `motor`, `motors`, `stepper`, `filament`, `level`, `calibrate`).
   - Recursive depth-capped (`<= 6`) `startsSomething(args)` catches nested `{ options: { print: true } }`, non-empty `START_ARGS` objects (`{ print: { copies: 1 } }`), raw `gcode`/`script` args, and mutating `command`/`action` values (including raw G/M/T codes like `"M104 S210"` while allowing `"cancel_print"`).
   - `isPrinterAction(toolName, args, about)` flips the default to **ASK** on printer-looking servers (`PRINTER_HINT.test(about)`) unless the name is strictly a safe report or stop.
   - `chatTools.js`: clears the 25 s `Promise.race` timeout in `.finally()`, suppresses `"Always allow"` explanatory copy when `safety` is active, and includes non-secret `server.env` entries in `about`.
   - `scripts/dev/pg.mjs`: switched to relative `import.meta.url` import so it tests the local checkout.
2. **JS/Rust Parity & Reviewer Should-Fixes:**
   - `src/lib/workspace/fs.js`, `src/lib/brain/paths.js`, `src/lib/workspace/actions.js`: centralized `isDeviceName()` with `.trimEnd().toUpperCase()` (catching `"CON .md"`), enforced it in `cleanNotePath` and `cleanFolderPath` (matching `brain.rs`), tightened `insideProject()` for OpenSCAD paths, and guarded empty `find` before `matchAll` in `applySingleEdit()`.
   - `src/state.js`: added `failureCoach: true` to `DEFAULT_SETTINGS`; fixed stray `"What's new"` comment placement.
   - `src/lib/mcp/servers.js`: added `envKeyProblem()` mirroring Rust `mcp.rs`'s `BLOCKED_ENV` (`NODE_OPTIONS`, `NODE_PATH`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, 5 `PYTHON*` vars) + `DYLD_*`.
   - `src/lib/workspace/syntaxGate.js`: replaced raw BOM with `/^\uFEFF/`, caught unclosed regex at EOF, fixed postfix `++`/`--` before `/` (`x++ / 2`), fixed Windows CRLF `\\\r\n` continuations and line numbers, and upgraded `findScriptEnd()` to reject truncated `</script` at EOF, skip JS regex literals (`/"/`), and track `${...}` brace depth inside template literals.
   - `src/lib/workspace/failureCoach.js`: added `yamlScalar()` quoting for `project` in YAML frontmatter; stopped `suggestedPrompt()` at the next `^## ` heading.
   - `src/lib/workspace/branch.js`: switched shallow seat copy to `structuredClone(from.seats ?? [])`.

### Track B: Owner's 8 Requested Office, Planner, Visitor & 3D/Bambu Upgrades
1. **Persistent & Ambient Office (`src/ui/workspaceView.js`, `src/ui/officeView.js`, `src/styles/workspace.css`):**
   - Projects Welcome screen (no project open) now mounts a memoized live ambient office (`folder: "__ambient__"`, note-drop bar hidden via `ctx.ambient`) directly below `.ws-welcome-hero`.
   - `currentView(p)` keeps `"team"` (office + Team board) active across `idle`, `planning`, `ready`, `running`, `waiting`, `paused`, `stopped`, and `done`, only auto-switching to `"output"` for `"questions"`. Added a green `--ok` dot on `Output` and an `"Open Output"` button when done.
2. **Smooth Human-Like NPC Movement (`src/lib/workspace/office.js`, `src/ui/officeView.js`):**
   - Added pure `smoothPath(pts)` (greedy line-of-sight string-pulling with `+/-1.5` corner padding, preserving `tests/office.test.js`'s `>= 3` waypoint invariant for distance `>= 12`).
   - Upgraded `walkFacing(dx, dy, prev)` with `0.05` deadband and `1.35x` axis hysteresis so 45-degree diagonals never jitter 90 degrees back and forth.
   - Exported `advanceAlong(actor, baseSpeed, dt)` (zero-length short-circuit, 8-unit ease-in/out, 6-unit lookahead heading, `0.25s` `faceHold` with instant 180-degree reversal) and added a distance-driven 4-beat stride in `person()`.
3. **Pixel-Art Fixes (`src/ui/officeView.js`):**
   - **Captain America's shield:** expanded rings to `7.8 / 5.8 / 4.1` and replaced the scattered pixel list with a crisp filled 5-point star polygon in left-wall `(y, z)` space (`rOut = 3.35, rIn = 1.35`) so it shears cleanly inside the blue disc.
   - **Solid fridge:** narrowed kitchen window `WINDOWS[2]` to `{ x1: 214, x2: 226 }`, removed the post-furniture `"evenodd"` night window cutout (replaced with uniform `rgba(10,14,32,0.24)` wash), and gave the fridge theme-aware solid steel faces.
4. **Team Board Note Cards (`src/ui/workspaceView.js`, `src/styles/workspace.css`):**
   - Added `.ws-card-actions` with both a pencil **Edit** button (`icon("pencil")`) and the drag-link handle (`⟷`) on every seat card.
   - Added an inline **`+ Add agent`** card (`.ws-card.ws-card-add`, no `data-key`, ignored by SVG lines) right on `.ws-board-row.r-team` with an inline 3-role picker (`Researcher`, `Builder`, `Reviewer`, `Cancel`), while keeping `addSeatButton(p)` in `tableTools(p)` when `officeShow === "office"`.
5. **Lead Completion & Whiteboard Cue (`src/lib/workspace/office.js`, `src/ui/officeView.js`, `src/ui/workspaceView.js`):**
   - Lead done status changed to `"Results published"` (`RESULTS PUBLISHED` pill + sibling `btn ws-card-cta is-ok` `"Check Output"` button on Lead card).
   - `planBoard(..., { finished: true })` reserves 1 row and appends `[x] Results: check Output` (fits cleanly on the wall without truncation); `fillWbCard()` shows the full `[DONE] Results published - check Output` plus `"Open Output"` button.
   - Office `this.done` bubble (`Results published · Check Output`) is now a real focusable `<button>` mounted on `this.zoomer` (outside `aria-hidden="true"` `this.ov`, with `--s: 2` default and `dblclick` guard on buttons).
6. **Planning-Phase Note-Card Expansion (`src/ui/workspaceView.js`, `src/styles/workspace.css`):**
   - When `run.status === "ready"` on the Team board, note cards expand using `<div class="ws-node is-planning">` (zero nested buttons): Lead card shows plan summary, cost/limit, `howItWorks`, Hands-off / `Don't give me tasks`, inline AI picker, and `Run`/`Plan again`; team seat cards show full-width inline AI picker and all assigned tasks with every control (`Done by`, `Checked by`, `compareControl`, due date, collapsible done checks, `Break it down`, `Remove`) plus checker/idle hints; includes You card and Unassigned fallback card (without `data-key` so links/SVG ignore it) plus a compact bottom `.ws-plan-strip`.
   - Collapses automatically back to regular compact note cards once running/done. Full `ws-plan-card` stays intact in Output and Office-only views.
7. **3D Print Studio & Bambu Studio Workflow (`src/ui/preview3d.js`, `src/styles/preview3d.css`, `src/ui/workspaceView.js`, `src/ui/dom.js`, `src/ui/icons.js`, `src/lib/workspace/fs.js`, `src-tauri/src/project_fs.rs`):**
   - Added `download` icon and `downloadBlob(fileName, blob)`.
   - `preview3d.js`: added **Download .stl/.gcode**, **Save PNG** (crisp `dpr: 2` opaque snapshot with computed `--surface` background, disabled until loaded), **Open in Bambu Studio** primary button + **Open in slicer** default-slicer button, `compact` mode, and unique `nextSliderId++` for `.gcode` layer sliders.
   - `workspaceView.js` (`resultCard`): added `3D Preview`, `Download`, and (in Tauri) `Open in Bambu Studio` buttons on `.stl`/`.gcode` rows, plus an inline `.ws-mainfile-3d` preview (with `if (!holder.isConnected) return;` guard).
   - `src-tauri/src/project_fs.rs`: added optional backwards-compatible `slicer: Option<String>` parameter to `project_open_file` + `bambu_studio_candidates()` / `find_bambu_studio()` checking standard Windows install paths (`Program Files`, `Program Files (x86)`, `%LOCALAPPDATA%\Programs`, `PATH`), falling back cleanly to Windows default file association, with plain-English error + next step.
8. **Visitor NPC Door Lifecycle (`src/lib/workspace/office.js`, `src/ui/officeView.js`):**
   - Pure state machine (`DOOR_ENTRY = { x: 2, y: 67 }`, `createGuestState`, `stepGuest`, `nextGuestIndex`, `doorFadeAlpha`): `away -> entering -> visiting -> leaving -> away`. Visitors walk in/out through the glass front door with smooth door opacity fade, fade inside walls via `fadeWalls()`, clear `chatSay` on exit, and ONLY swap to a different character while invisible outside the door.

## 3. Verification Status
- **`npm test` (`node --test`):** **797 / 797 passing** (779 existing + 18 comprehensive new tests in `tests/fixes-and-office-2026-12.test.js`, including multi-frame diagonal movement zero-oscillation tests, all-pairs office walkability checks, full visitor door-exit lifecycle simulation, all `printGate` security vectors, and all Reviewer catches).
- **`node scripts/dev/pg.mjs`:** 18/18 dangerous cases return `ASKS` / `true`; `prusa.cancel_print` returns `no card`.
- **`cargo test`:** **62 passed, 0 failed** (1 ignored), including new `bambu_studio_candidate_paths_cover_standard_install_dirs`.
- **`npm run build`:** clean production bundle (`dist/`).
- **`npm run test:ui`:** **133 / 133 headless Edge UI smoke checks passed** (1280px & 800px, zero console errors, zero sideways scroll).
- **Visual screenshot verification:** captured and visually inspected `welcome-ambient`, `planning-cards`, `dark-kitchen` (solid fridge confirmed), `dark-leftwall` (shield star, unclipped `[x] Results: check Output` whiteboard, and Town Sheriff walking in through the glass front door confirmed), and `done-view` (`Output` green dot, `Lead · Results published`, clickable `Results published · Check Output` bubble).
- **Zero emoji** across all modified/added code and docs.

## 4. State for Tomorrow (Next Steps for Claude)
1. **Git:** All changes from this session are committed locally on `master` (NOT pushed to GitHub — `origin/master` is still `c96cc04`). Always ask the owner before pushing.
2. **Installer:** `A:\Program Files\Roundtable` is still on Claude's earlier `85199ed` build. When the owner is ready to test the new office, note-card planner, visitor door exit, and Bambu Studio 3D buttons in the desktop app, run `npx tauri build --bundles nsis`, back up `%APPDATA%\com.brucietheg.roundtable`, and do a clean install (`-Verb RunAs`).
3. **Owner hand-checks:** `docs/TESTING-CHECKLIST.md` section **4q** (new) plus earlier unchecked sections (`4p`..`4k`).
4. **Next-up quick wins (owner-approved for next session):** see Section 7 below (`R1-R7`, `F1-F6`, `U1-U5`) and `docs/research/obsidian-and-token-savings.md` section 2.

---

## 6. Follow-up Kink Fixes & Preview Pop-out (2026-12-01)

After testing the initial batch, the owner reported 6 specific kinks plus one Preview usability request. All 7 were fixed surgically (minimal diff, preserving Claude's vanilla ES-module style, zero new dependencies, zero emoji) and passed a dedicated Code Reviewer audit (`PASS`, including explicit Scope & Style Continuity verification):

1. **Geordi La Forge VISOR (`src/ui/officeView.js`):** Replaced the full-head wrapping gold box (`5.6 x 5.6`) with a slim, front-only gold VISOR across the eye band (`#e5be4a` + `#fff5c2` glint + `#3a2a10` lower rim + side temple clip, skipped when facing away) so his forehead, hair, and lower face stay clearly readable.
2. **Google Gemini API Pricing & Cache Rates (`src/lib/pricing.js`, `src/lib/recommended.js`, `src/ui/addAi.js`):** Added official paid-tier pricing (verified 2026-12-01 from `ai.google.dev`) for 13 Gemini 4, 3.x, and 2.5 models (`PRICES_UPDATED = "2026-12-01"`), added `api:gemini/` prompt-cache rates (`{ read: 0.1, write: 1 }`), added prices to all 4 `RECOMMENDED.gemini` entries (keeping length `<= 4`), and added a built-in `PRICES` fallback chip in `addAi.js` so adding a Gemini API key never triggers an "unknown price" warning.
3. **Responsive Full-Screen Office & Expand Lightbox (`src/styles/workspace.css`, `src/ui/officeView.js`, `src/ui/workspaceView.js`):** Raised `.ws-welcome-office` from `min(880px, 100%)` to responsive `min(1480px, 95%)` with `68vh` 16:9 sizing (`1306 x 734` at `1920x1080`), added generous `74vh` sizing in `"Office"`-only mode, and added an **Expand / Restore** button (`data-z="expand"`) mounting `.ws-office-lightbox` on `document.body` (escaping `container-type: inline-size` containment) with `Escape`, backdrop-click, `destroy()`, and internal navigation (`onOpenOutput`, `Send the Lead a note`) cleanup.
4. **Battlestar Galactica Arcade Cabinet (`src/ui/officeView.js`):** Upgraded `arcade(c, t)` with gunmetal/chrome Cylon helmet brow, Colonial red/chrome side stripes, recessed dark visor with sweeping red Cylon eye + trailing glow, and a deep-space CRT screen with stars, banking white/red Colonial Viper silhouette, green laser bolt, and silver Raider. Added a hover tooltip (`ARCADE_NOD`) in `mousemove` without altering the 5-item `OFFICE_NODS` array contract.
5. **Wall Clock (`src/ui/officeView.js`):** Trimmed `WINDOWS[1]` (`x2: 124 -> 116`, shifting the daytime sun to `x = 110`) to open a clean wall gap, enlarged `wallClock(c)` to `r = 5.4` at `cx = 126.5, cz = 25` (clearing desk monitor tops at `z ~ 18.5`), with a 24-segment dark bezel, inner ring, crisp ticks, center hub, and hour hand drawn over minute hand.
6. **3D STL Software Z-Buffer & High-Contrast Materials (`src/lib/print3d.js`, `src/ui/preview3d.js`, `src/styles/preview3d.css`):** Replaced centroid painter's sort with pure, tested per-pixel Z-buffer rasterization (`rasterizeModel`) using isotropic view-space two-light studio shading (key + fill + specular, two-sided normal flip toward `-z`) so inner cutouts never bleed through solid outer walls. Replaced flat light-blue default with **Slate Grey** plus 5 selectable material swatches (`MATERIALS`: `Slate Grey`, `Matte Charcoal`, `Bambu Orange`, `Bambu Green`, `Warm Ivory`, `Teal`).
7. **Preview Tab Pop-out (`src/ui/workspaceView.js`, `src/styles/workspace.css`, `src/styles/preview3d.css`):** Added a **Pop out** button on the Preview tab (for both `.html` website previews and `.stl`/`.gcode` 3D previews) and on the inline 3D Result card, opening a `94vw x 90vh` modal dialog with file switcher, Reload (for HTML), full-height 3D canvas, sandbox parity (`allow-scripts allow-forms`), `Escape` (`!e.defaultPrevented`) + backdrop close, dynamic `aria-labelledby`, and cleanup on project/mode switch.

**Verification:** `npm test` **802 / 802** (including `tests/kinks-2026-12-01.test.js`), `cargo test` **62 passed + 1 ignored**, `npm run build` OK, `npm run test:ui` **133 / 133**, and visual screenshots verified for 1920x1080 Welcome office, Expanded office lightbox, Geordi VISOR close-up, BSG arcade close-up, dark/light wall clock, Z-buffered thin-walled laptop-stand STL (Slate Grey + Bambu Orange), and popped-out HTML & STL modals.

---

## 7. Owner-Approved Next-Session Proposals (`R1-R7`, `F1-F6`, `U1-U5`)

The owner explicitly approved including **all** of these proposals in the handoff for Claude's next session (agree on batching/order before building, keeping zero new deps and zero emoji).

### Quick-Add Rules (`R1-R7`) - for Train Starter Cards & AI Rule Suggestions
- **R1. Keep answers crisp and bounded (All seats):** Lead with the answer, avoid restating the user's prompt, and use short bullet points for non-code replies unless deeper detail is requested.
- **R2. Read before editing; patch, don't rewrite (Builder):** Inspect the target file first and prefer minimal `<rt-edit>` find/replace blocks over full-file rewrites to preserve surrounding code and reduce output tokens.
- **R3. Check Brain first, cite note titles (Lead / Researcher / All):** Check relevant Brain notes before searching or guessing, cite note titles (`[[note]]`), and never silently override owner preferences.
- **R4. Verify with real evidence before saying done (Reviewer / Builder):** Every passed done-check must reference a concrete file line, command output, or test result; never rubber-stamp.
- **R5. Plain-English errors with a next step (Builder / All):** User-facing errors always explain what happened in plain English and give one concrete next step; never expose raw stack traces or keys.
- **R6. Budget-aware tool and context discipline (Lead / All):** Summarize long tool outputs into 5-line facts, avoid re-reading unchanged files, and split work cleanly when context grows past 60%.
- **R7. Ask before risky or irreversible actions (All):** Never delete, overwrite user data, push to remote, or trigger external/hardware/printer actions without explicit confirmation.

### Approved Features (`F1-F6`) - Next-Session Roadmap
- **F1. Brain-Obsidian Bug Fixes & 1-Hop Backlinks:** Fix the 3 real Brain bugs documented in `docs/research/obsidian-and-token-savings.md` (`seatBrain.js` frontmatter `"---"` preview, `store.js` 5-line `isPrivateNote` cap, `mapLayout.js` `[[note|alias]]` / `#heading` link parsing) and add a lightweight 1-hop backlinks index in Brain & Constellation.
- **F2. Context Budget Gauge & Auto-Compaction Loop:** Show a live context-fill gauge in Chat and Projects, and auto-compact older turns into a rolling summary around ~70% window while pinning active files, decisions, and Brain rules verbatim (see `docs/research/ai-agent-ecosystem-and-loops.md`).
- **F3. Multi-Block Claude & Gemini Prompt Caching:** Structure system prompt, Brain rules, and stable project file blocks with explicit cache breakpoints (`cache_control: { type: "ephemeral" }` for Claude; stable prefix ordering for Gemini/OpenAI) to cut repeated input token spend by 70-90%.
- **F4. Train Quick-Add Rules & AI Rule Recommender:** Add one-click starter rule cards (`R1-R7`) on the Train page plus post-run AI-suggested rule chips whenever a Reviewer catches a recurring issue or a task takes 2+ fix rounds (one click saves to `me/agent-rules.md` under the matching seat).
- **F5. Safety-Loop Circuit Breakers & Run Audit Log:** Add a hard per-task tool-call cap, repeat-error loop detector (pauses after 2 identical failing tool calls and offers Failure Coach), and a concise `run-audit.md` trail per project run.
- **F6. 3D Print Studio Polish:** Add a dimension/bounding-box overlay or cutaway slice view, slicer preset picker, and one-click "Check printability" summary (thin walls, overhangs, bed fit, watertight edges) before launching Bambu Studio.

### Approved User UI Prompts (`U1-U5`) - Quick Helper Chips
- **U1. "Summarize & shrink context":** One-click chip in long chats/projects that condenses older turns into a pinned summary while keeping recent turns and active file paths intact.
- **U2. "Save this as a Brain rule":** Action chip on any correction or strong AI answer that drafts a 1-line rule and saves it to `me/agent-rules.md` (Train) on confirmation.
- **U3. "Compare 2 approaches first":** Quick starter in Projects/Chats that asks two seats or models for a compact trade-off table before modifying files.
- **U4. "Explain what changed & what to test":** Post-run chip on the Output/Result card that generates a 5-bullet plain-English summary and hand-check list from the changed files.
- **U5. "Prep for Bambu Studio":** 3D Print Studio helper chip that reviews the `.stl` dimensions, open edges, wall thickness, and print orientation/supports before opening in Bambu Studio.
