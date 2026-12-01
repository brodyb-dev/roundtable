# Claude handoff: read this first next session

## 0b. Measured 3D fit check before review (2026-12-01)

- **Why:** a Reviewer passed "fits the bed" three times for the laptop-stand STL (254 x 210 x 56.8 mm) from the Builder's notes; centred on a Bambu Lab P1S its front edge covers the 18 x 28 mm blocked area at the front-left of the plate.
- **What:** `src/lib/print3d.js` `BEDS` now holds real printers (P1S, P1P, X1C, X1E, A1, A1 mini, P2S, H2S, H2D (350 x 320 plate, 320 high, `reach`: left nozzle 0..325, right 25..350; `place` = best_object_pos 0.3x0.5; A1 mini 0.7x0.5), A2L, Prusa MK4; numbers from the Bambu Studio 02.09.00.89 profiles, sources in a comment; P1S/P1P/X1C/X1E are 250 mm high in the slicer profile, not 256) and `fitOnBed()` (convex hull of the model seen from above via `footprint()`, which skips corners inside the 8 outermost ones and, past 100k, keeps the furthest corner in each of 4096 direction slices; sampled + tight = `unsure`, never a pass; tries centred, turned 180/90/270, then moved in 1 mm steps; 5 mm `FIT_MARGIN` first, then no margin = "tight" pass with a brim/skirt warning). `src/lib/workspace/fitGate.js`: `isPrintProject` (only print projects are checked), `findPrinter` (goal, then the filled-in "Printer:" line or "## Printer" heading of printing.md, then the readme; template text names no printer; only the goal or the printer the files named when the run started (`run.personPrinter`) is `trusted` and can send a task back; a team-written printer is "please confirm"; every new plan works `personPrinter` out again, and a printer equal to `run.teamPrinter` (what the team last wrote) stays the team's), `fitCheck` (every .stl/.obj, 25 MB limit like `project_read_bytes`, older files marked), Builder feedback / Reviewer facts / run note. `loop.js` `measuredFit` runs after the syntax gate: sends back only when the printer is named and a model from this round doesn't fit; unknown printer = facts only ("ask the person which printer"); a Builder that changed nothing and only asked goes to needs-you; a changed .scad with an unchanged STL goes back once to be exported (`task.exportNudged`); a crash still gives the Reviewer "Measured fit check: none". `plan.js` adds `REVIEW_FIT_RULE` (Reviewer) and `PRINT_FIT_RULE` (Lead). The Preview tab readout uses the same `fitOnBed`.
- **Tests:** `tests/fitGate.test.js` (34), fixture `tests/fixtures/laptop-stand.stl` (copy of the real OpenSCAD export). Checklist section **4r**.

## 0a. NEWEST: Gemini continuation + owner office/planner/3D session, 2026-11-30 late night (read this first)

**Full detailed notes:** `docs/GEMINI-HANDOFF-2026-11-30.md`
**Obsidian & token-saving research:** `docs/research/obsidian-and-token-savings.md`
**AI agent ecosystem, open-source GitHub links, context/safety loops & test matrix:** `docs/research/ai-agent-ecosystem-and-loops.md`

**What was done after `da1026d`:**
- Finished every leftover from section 0 below:
  - Fixed the MEDIUM `isPrinterAction` / `printGate` security bypasses (`src/lib/workspace/gates.js`, `src/ui/chatTools.js`, `scripts/dev/pg.mjs` — printer servers now default to ASK unless strictly report/stop; pass-through nouns, hardware/temp words, dotted prefixes, and nested/command/gcode args all ask).
  - Completed the interrupted code review over `c96cc04..da1026d` and fixed all 8 should-fixes (`paths.js` Windows device names, `state.js` `failureCoach: true`, `actions.js` `insideProject` + empty `find`, `servers.js` `BLOCKED_ENV` + `DYLD_*` parity, `syntaxGate.js` EOF regex / `++`/`--` / CRLF / `<script>` string & regex scanning, `failureCoach.js` YAML quoting & heading stop, `branch.js` `structuredClone`, `chatTools.js` timer & wording).
  - Added `docs/TESTING-CHECKLIST.md` section **4q** and updated `READ.md` (owner guide).
- Built all 8 owner requests via a 2-builder bake-off + Comparison Reviewer + Final Integrator + Final Verification Reviewer (**PASS**, 0 regressions, zero emoji, zero new deps, Claude's exact vanilla JS/Rust style preserved):
  1. **Ambient & persistent office:** live ambient office on Projects Welcome screen (`folder: "__ambient__"`); Team view stays up across idle/planning/ready/running/done (auto-switches to Output only on Lead questions).
  2. **Smooth human-like NPC movement:** `smoothPath()` string-pulling, `walkFacing()` `1.35x` diagonal hysteresis, `advanceAlong()` ease-in/out + 6-unit lookahead + `0.25s` `faceHold`, 4-beat stride.
  3. **Pixel-art fixes:** Captain America's shield crisp 5-point star polygon inside `7.8/5.8/4.1` rings; solid steel fridge (narrowed kitchen window `214..226`, replaced post-furniture `evenodd` night window cutout with uniform night wash).
  4. **Team board note cards:** pencil Edit button + `⟷` link handle on every card, inline `+ Add agent` card on `.r-team`.
  5. **Lead completion & whiteboard cue:** Lead done status `"Results published"` (`RESULTS PUBLISHED` pill + `Check Output` CTA), green dot on `Output` button, clickable office `Results published · Check Output` bubble (on `zoomer`, WCAG-valid), whiteboard `[x] Results: check Output`.
  6. **Planning-phase note cards (`run.status === "ready"`):** inline AI pickers and full per-seat task editors embedded inside the note cards (Lead, team seats, You, Unassigned fallback without `data-key`), collapsing back to clean regular note cards once running/done.
  7. **3D Print Studio & Bambu Studio:** **Download .stl/.gcode**, **Save PNG** (2x opaque snapshot), **Open in Bambu Studio** (Rust `project_open_file` optional `slicer` checks standard Windows Bambu Studio install dirs with clean default-slicer fallback), plus inline 3D preview & buttons on `resultCard`.
  8. **Visitor door lifecycle:** pure state machine (`away -> entering -> visiting -> leaving -> away`) through `DOOR_ENTRY = { x: 2, y: 67 }` with smooth fade and wall fading; never swaps character in place.

- **Follow-up kink fixes & Preview Pop-out (2026-12-01, Code Reviewer PASS + Scope & Style Continuity verified):**
  - Geordi La Forge slim front-only gold VISOR (`officeView.js`), Google Gemini API pricing for 13 models + `api:gemini/` cache rates (`pricing.js`, `recommended.js`, `addAi.js`), responsive full-screen office + **Expand / Restore** lightbox (`workspace.css`, `officeView.js`, `workspaceView.js`), Battlestar Galactica chrome Cylon visor + Colonial Viper CRT arcade cabinet (`officeView.js`), enlarged wall clock (`r = 5.4`, trimmed window, clear of monitor tops), true per-pixel software Z-buffer (`rasterizeModel`) + high-contrast **Slate Grey** default & 6 material swatches (`print3d.js`, `preview3d.js`, `preview3d.css`), and **Pop out** modal on Preview tab & inline 3D Result card for full-window HTML and 3D STL viewing (`workspaceView.js`, `workspace.css`, `preview3d.css`).
- **Owner-approved next-session proposals (`R1-R7` Quick-Add Rules, `F1-F6` Features, `U1-U5` User UI Prompts):** fully documented in `docs/GEMINI-HANDOFF-2026-11-30.md` Section 7.

**State right now:**
- **Tests:** `npm test` **802 / 802** (836 / 836 after the 0b fit check), `cargo test` **62 passed + 1 ignored**, `npm run build` OK, `npm run test:ui` **133 / 133**, `node scripts/dev/pg.mjs` 100% pass, visual screenshots verified (1920x1080 office, Expanded office, Geordi VISOR, BSG arcade, dark/light wall clock, Z-buffered laptop-stand STL, HTML & STL Preview pop-outs).
- **Git:** committed LOCALLY on `master`. **NOT pushed** (`origin/master` is still `c96cc04`). Ask the owner before pushing.
- **Installed app / installer ready:** fresh NSIS installer built at `A:\roundtable\src-tauri\target\release\bundle\nsis\Roundtable_1.0.3_x64-setup.exe` (4.89 MiB, built from `e0ee014`). App data backed up at `C:\Users\brody\Documents\roundtable-backup-2026-12-01` (`Roaming: 114 files`, `Local: 342 files`). Because `A:\Program Files\Roundtable` requires Windows UAC elevation (blocked in non-interactive terminal), the owner runs the installer directly (or via an Administrator PowerShell) to replace the `85199ed` binary in `A:\Program Files\Roundtable`.
- **Next session:** (1) Owner hand-checks `docs/TESTING-CHECKLIST.md` **4q** on the freshly installed app; (2) Pick the first batch from the owner-approved proposals in `docs/GEMINI-HANDOFF-2026-11-30.md` Section 7 (`R1-R7`, `F1-F6`, `U1-U5`); (3) Ask before pushing to GitHub.

---

## 0. NEWEST: audit session, 2026-11-30 late night (read this first)

**What the owner asked:** apply Gemini's audit (all of P0-P3, incl. 3D Print Studio) and the owner's 3 next-time notes, clean up the folder, clean install on this PC, write the handoff, and **do NOT push to GitHub until the owner says** (GitHub is the backup).

**State right now:**
- All work committed LOCALLY on master (8625031..HEAD). **NOT pushed**: origin/master is still c96cc04. Ask before pushing.
- **Installed:** clean install (silent uninstall + silent NSIS install, both with `-Verb RunAs`) of 1.0.3 built at 85199ed, to `A:\Program Files\Roundtable`. Launched OK (47 MB RAM at start); settings (73 files) and Brain (25 notes) kept.
- **Backup taken before the install:** `C:\Users\brody\Documents\roundtable-backup-2026-11-30-audit` (Roaming, Local, Brain, Projects; 452 files).
- Tests at 85199ed: npm test 779/779, cargo test 61 + 1 ignored, build OK; test:ui 133/133 (last run at 3c3f7b1).

**What was built (one commit each):**
- 8625031 Rust security: git/openscad path checks, symlink guards, MCP env denylist, cancellable CLI timer, merged base64 decoder.
- 85086e9 Providers/MCP/prompt cache: **Ollama num_ctx by RAM** (it was silently cutting prompts at about 2k tokens; proved live), cache-hit billing, safe stream parsing, MCP SSE/ping/disconnect, steady chat system prompt.
- b142612 Rules reach every seat (mandatory rules block never evicted, newest corrections kept), sub-cent spend limits, unknown-price handling, rt-edit order, @builder-2, queue fixes.
- 06778cf UI leaks + dead code (topbar ticker, AGENT_PORTRAITS, layoutMap etc. removed); the agent-mode CLI Builder gets seat rules.
- e580006 and 04fd1ea Repo tidy: old docs in `docs/archive/` (index in its README); applied patches, zip and drafts removed; Gemini's audit folder, docs/reference and the 3 solved next-time notes deleted after being applied (all in git history: `git show c96cc04..04fd1ea --stat`).
- f91b33b Office (people face the way they walk, readable boards + reader cards + token sparkline, pixel fixes) and Brain annex (tethers to Core, labels, live line, click a dot to open, real project folder).
- f3b78eb Learning (newest dated notes win ties, learnings/ reused, lesson suggestions after hard tasks, free "Test my rules" on Train), "Explain this failure" chat on stuck tasks (Settings toggle), free syntax gate before review, project outline, Brain health check.
- 3c3f7b1 3D Print Studio (.stl/.gcode preview, Open in slicer, prusa-slicer/orca allowlists, OpenSCAD picture flags, OctoPrint/Moonraker presets, printGate), per-seat MCP scoping, "Try another way" from a checkpoint.
- 85199ed Security fixes from the automated review: Prusa `--load` is one path and list separators are refused in slicer paths; printGate always asks when a tool name or args look like start/heat/move, whatever the server description says.

**Next session, in order:**
0. **Security (MEDIUM, found after the install):** `src/lib/workspace/gates.js` `isPrinterAction` still lets some printer tools skip the safety prompt: a pass-through noun (gcode/command/script) only counts with a verb, and target-temperature names (`set_bed_target`, nozzle, fan, motors) aren't action words. Fix: flip the default so EVERY tool on a printer-looking server asks unless its name is clearly a report (REPORT_OR_STOP_WORDS + NEUTRAL_WORDS); treat PASS_THROUGH nouns as actions on their own; add target/nozzle/bed/fan/motor(s)/gcode. Test with `scripts/dev/pg.mjs`. Only matters once a printer MCP server is added (none is set up now).
1. Run the `reviewer` over c96cc04..HEAD (a run was started but stopped before reporting). Fix blockers and should-fixes, commit.
2. Write `docs/TESTING-CHECKLIST.md` section 4q and add the new features to `READ.md` (owner guide).
3. The owner hand-checks the installed app; fix what they find, rebuild, clean install.
4. Ask the owner before pushing.

**New things to hand-check (TESTING-CHECKLIST 4q, to write):** office people face the way they walk; whiteboard/token board reader cards + sparkline; Brain annex tethers, labels, live line, click a dot opens the note; "Explain this failure" button on stuck tasks (opens a chat); lesson suggestion buttons after a fix round; Train "Test my rules" (Ollama only); Brain "Check Brain health"; .stl/.gcode preview + Open in slicer; MCP "Only for these seats"; printer presets ask every time; Checkpoints "Try another way"; sub-cent spend limit ($0.005).

**Behavior changes the owner should know:** unknown-price AI blocks the first @message send (send again to go ahead); old chat attachments past 2 turns and old tool outputs are trimmed (note says to re-attach); Team Reviewer steps get attachments only if their task names the file; office zoom resets after leaving Projects; Workspace seats still get no MCP tools (only chat agents do; owner decision).

**Known leftovers:** "Use as new goal" button (Mockup 4) and "Slice"/"Send to printer" buttons (Mockup 5) not built; failure-coach paid follow-ups aren't counted in project spend; burn sparkline history is memory-only; `failureCoach` not in DEFAULT_SETTINGS (treated as on); `src/lib/brain/paths.js` lacks the device-name check Rust has; wall-board text is still small at 1x zoom (the reader cards are the readable view).

**Audit claims that were wrong:** checkpoints are file copies, not git; Workspace seats never had MCP tools; `fetch -u` is harmless (only clone/ls-remote `-u` are refused); only the 5 code-loading PYTHON* env names are blocked.

**Dev helpers from this session:** `scripts/dev/` (screenshots, free Ollama checks; see its README), before/after screenshots in `docs/screenshots/2026-11-30/`, the shared builder brief in `docs/archive/builder-brief-2026-11-30.md`. Workflow that worked: one shared brief file plus parallel `software-engineer` builders with strict file ownership; the manager commits each batch. Pitfall again: Python heredocs in Git Bash break on backslashes; use the Edit tool for docs.

---

Older status (2026-11-30 night) below. Read this, then `CLAUDE.md` (rules). Owner-facing guide: `READ.md` (NOT a duplicate of README: keep it). Public feature list: `README.md`. Open work: section "Open work" below, then `docs/FIX-LIST.md` and `ROADMAP.md`. `START-HERE.md` and `docs/archive/HANDOFF.md` are history (2026-11-08).

## 1. Status right now (2026-11-30 night)

- Version **1.0.3** (owner decides bumps), branch `master`, pushed to github.com/brodyb-dev/roundtable (**private**) on 2026-11-30 night with the owner's OK. **Ask before pushing next time.**
- Installed: clean install (old version uninstalled, app data kept and backed up first) of the 2026-11-30 night build to `A:\Program Files\Roundtable`. App data backups: `C:\Users\brody\Documents\roundtable-appdata-backup-2026-11-30` (before the afternoon install) and `...-2026-11-30-night` (before this one).
- Tests: **650 JS** (`npm test`), **41 Rust** + 1 ignored (no Rust changes since), **133 UI checks** (`npm run test:ui`; Train added to the places it opens). Always `npm run build` before `test:ui`.
- What was built on 2026-11-30, newest first:
  1. The owner's audit (`roundtable_audit_and_fixes.md` + patch + tests, from Downloads; not copied into the repo): see "Audit fixes" below.
  2. The 7-phase "Universal AI Harness, Living Brain, Agent Training & Pixel Office" spec: see "Built 2026-11-30" below.
- The owner works with: you as Manager (plan, delegate where useful, `reviewer` before "done", short report). Mockup first for anything visual. Reuse existing code, surgical edits. No emoji. Commit after each fix; push only when asked.

## Open work (agree with the owner first)

1. **Owner hand checks:** `docs/TESTING-CHECKLIST.md` 4p (audit fixes), 4o (the 7 phases), then 4n, 4m, 4l, 4k.
2. **Repo tidy-up (audit item 10), waiting for the owner's answer:** `READ.md` is the owner's guide, not a duplicate: keep. `roundtable-fixes-patch-v2.js` and `brain_agent_training_universal_harness_vision.md` were tracked on purpose (owner asked, commit bfd027c): could move to `docs/reference/` so coding agents don't mistake them for app code. `docs/reference/ai-hub-v0.2.zip` (460 KB): deleting it from the folder does not shrink git history.
3. The older list below ("Next session: fixes for tomorrow", written 2026-11-29): items 2, 3, 8 and the token half of 16/17 are done; 15 (token board readability) is partly done (it now fits; bigger rotating text still open). The rest is open.
4. Ideas the audit raised but we did not build: office `fillPoly` floor/ceil rounding (not needed: no seams found in zoomed screenshots), a stability "controller" object for Home (done more simply inside todayView.js).

## Decisions made (don't re-ask)

- Growth Mode default stays **Manual** (the audit's mockup said Guided; the project rule "the AI never changes Brain notes without OK" wins).
- The Lead stays on a cheaper mid-tier AI (owner, 2026-11-29). Global top-bar spend ticker stays removed (2026-11-26); the spend pill is on Home only.
- Training principles: only ones whose source was checked (7 now: OWASP ASI06 and Karpathy's LLM Wiki "lint" step were checked 2026-11-30).
- "Corrections" can't be turned into auto-saves: they always wait for an OK (Train page says so).
- Teammate questions: follow-ups repeat the first prompt word for word (cache-friendly), not true multi-turn.

## Audit fixes 2026-11-30 (after a0f6c2e; from the owner's roundtable_audit_and_fixes.md, adapted)
- Office: token board CSS fits its screen (box-sizing, flex, smaller type); fridge darker; person() turns a quarter for facing "r" (couch, walking right); couch drawn as back part (COUCH_BACK) and near arm (COUCH_FRONT), sitters at their own x + y; sheriff hat without the hair cap. The audit's fillPoly floor/ceil change was NOT made: shared face edges already round the same way; the fridge only blended with the cream wall.
- Home: refreshTokens keeps the chart while re-reading usage; cardRows caches each card's row span; watchOllama checks every 5 s while Home shows (ollamaStep), refreshModels when Ollama comes up.
- Team board: src/lib/workspace/teamRoutes.js (pure, tested) routes square lines with arrow markers, lanes under a row, a rail for wrapped rows, a line into Result.
- Markdown: pipe tables (only once the --- line arrives), > quotes, --- lines.
- Train: its own rail place (src/ui/trainView.js, lazy loaded), moved out of brainView.js; settings.captureFolders (CAPTURE_KINDS/captureAllowed in seatBrain.js); 7 principles (OWASP ASI06 and Karpathy's LLM Wiki lint step added, both checked 2026-11-30).
- Not done: deleting READ.md, roundtable-fixes-patch-v2.js and docs/reference/ai-hub-v0.2.zip (the audit's item 10): ask the owner first.
- Reviewer: ready with minor fixes; all five should-fixes done (green Result line when done, Train focus fallback and no save over an unreadable rules note, Ollama stop also refreshes the AI list, the record how-to lists only the kinds that are on) plus the dead-code nits. Left as nits: smaller-than-GFM tables (1 column, `:--`, escaped pipes), marker ids shared if two boards ever show at once, a failed rule-toggle save leaves the switch flipped.
- Tests: tests/regression-2026-11-30.test.js; 650 JS, UI 133/133.

## Built 2026-11-30 (local commits a678391..13a48a7, NOT pushed; ask before pushing)

From the owner's outside suggestion files (docs/handoff-2026-11-30 plus roundtable-fixes-patch-v2.js and brain_agent_training_universal_harness_vision.md in the repo root, both left untracked: the owner's files), adapted to the app, one commit per phase, each reviewed:
- Phase 1 (a678391): no team log / unrelated task notes in a worker's prompt (fileContext tasks/skipTeamLog, wantedTasks), messageSeat files first, pickNotes mode "code" (meNoteFits), takeHandoff reads cut-off and "## Handoff" endings (+ Builder fallback), takeAsk quote-safe, applySingleEdit (CRLF-safe rt-edit), per-AI unknown price (unknownPriceOk / pausedModel), team-log write queue, header Undo. Fixes items 2 and part of 16/17 of the list below.
- Phase 2 (0514cde): src/lib/workspace/seatBrain.js: every seat's Brain slice (4,000 chars + assets 2,400), <rt-brain-search>/<rt-brain-read> (2, once per task, kept on task.lookedUp), <rt-brain-learn> (assets/sources/learnings only; processed only when the task passes; settings.growthMode manual default / guided / auto; store.saveLearning only creates NEW notes), Lifelines (1 paid; local up to 5 but a paid teammate answers once: task.paidAsks), mayAsk (Lead and used-task seats without a board line), Reviewer gets workerHandoff and may return "handoff" (results[].reviewNote).
- Phase 3 (1af8db4): kinds print3d, sheet, pictures, desktop (+ starters); .scad readable; openscad allowed with a strict allowlist (openscadArgsProblem / openscad_args_problem, the same in JS and Rust; openscad.com used when present); MCP_PRESETS (OpenSCAD, FreeCAD, Excel, Word) only pre-fill the Add form.
- Phase 4 (8025a2f): Constellation (layoutConstellation, pins in settings.brainPins, Shift+arrows), synapseBeams.js (labelled lines, recentBeams replay, "new note" ring), Train agents (me/agent-rules.md: parseRules/rulesNoteFrom/rulesText, unknown names go to nobody; trainingGuide.js, 5 sourced principles), Suggestions Waiting / Recently approved (store.recentApprovals/undoApproval, storage key brainApproved), brainAnnex.js beside/under the office. Groups assets (orange) and sources (pale grey).
- Phase 5 (d7d8cb5): Home spend pill (spendPill) and starters (HOME_STARTERS, startNewProject); composer "Going with this message" (notesFor meaning:false, re-checked only when text/chat change, hidden in Team chats); dark --divider softer; tabular-nums.
- Phase 6 (13a48a7): 6 more pixel people (agent pictures; arrays only grew at the end; office seats use the first 7 tones), BRAIN_SHELF glow, OFFICE_NODS with hover notes, lifelineMarks, settings.calmOffice.
- Tests now: 630 JS, 41 Rust + 1 ignored, UI 116/117 here (the one is the Home Connections card reaching for Ollama, which wasn't running on this PC).
- Owner hand checks: docs/TESTING-CHECKLIST.md 4o (new), then 4n, 4m, 4l, 4k.
- Not done on purpose: true multi-turn teammate questions (follow-ups repeat the first prompt word for word, cache-friendly); Lead stays on the cheaper mid-tier AI (owner choice 2026-11-29); suggested principles whose sources couldn't be found were left out.
- Pitfall found: in this Git Bash, heredocs turn "\\" into "\". Write multi-line code with a script FILE (python with raw strings) or the Edit tool.

## Next session: fixes for tomorrow (written 2026-11-29 night; items 2 and the token half of 16/17 were done on 2026-11-30, see above)

Agree the list with the owner first; keep code changes minimal; reviewer before calling anything done.

Also read docs/handoff-2026-11-30/ (four outside suggestion files from Google's AI, with a README index). Merge them with the list below before building.

1. Owner hand checks first: docs/TESTING-CHECKLIST.md 4n, 4m, 4l, 4k. Fix whatever they find before anything else.
2. `<rt-edit>` on Windows files: a file saved with CRLF line endings won't match a `<find>` written with plain newlines (loop.js, the "edit" branch of applyActions). Normalize line endings before matching.
3. `<rt-edit>` in a comparison: edit paths are moved into `attempts/<seat>/` where the file doesn't exist yet. Copy the file there first, or skip edits in comparisons.
4. Estimates: the "up to" figure still under-counts when the Lead steps in and the task gets new rounds (costGuard.js estimateRun). Spending is still capped by the limit.
5. Autopilot "one budget per project" (devil's-advocate F7): today each Continue adds one more limit; owner to decide if Autopilot should use a single project budget.
6. Anthropic prompt caching (F3 only reordered prompts): look it up with the claude-api skill before changing providers/claude.js.
7. Researcher seat name: it can't browse the web; owner to decide whether to rename it (e.g. "Drafter").
8. Office talk: projectTalk compares seat names with seat keys, so the "read the X's notes" line can misfire for custom seat names (office.js).
9. Office: the visitor doesn't make inside walls see-through like team members do; long visitor/project bubbles may clip near the right edge (check at 1100 px and full screen).
10. Office: the Lead added a separate "check the page" task in the Autopilot test, duplicating the Reviewer; consider telling the Lead not to plan review-only tasks (plan.js intakePrompt).
11. Tests still missing: resume after a stop at review (task.reviewPending), a blocked plan retry staying paused, the token board and pile in the UI smoke test.
12. Test projects "Home budget" and "Autopilot test" can be deleted when the owner says so.
13. Office arcade cabinet (the red scanner-eye nod): move the moving red "eye" lower on the cabinet face, and add a few more small nods to it (owner's words: "give it a little more nods"). officeView.js arcade().
14. Office clock still looks broken on the wall (owner, after the round-clock change). Zoom-screenshot it in both themes, compare against the wall angle, and fix (officeView.js wallClock).
15. Token board and whiteboard are almost impossible to read. Make the text bigger and fill the board: use the space for one big rotating line that flips between AIs ("DeepSeek 50k", "ChatGPT 30k", ...) and a separate part of the screen for the price/cost. Same readability pass for the whiteboard (bigger text, fewer lines). officeView.js overlay(), workspace.css .ws-office-board / .ws-office-wb.
16. Hand-off audit (verify, then fix only real misfires), with a live run on DeepSeek Flash and the prompts captured:
    - Lead -> Builder -> Reviewer -> Researcher (and any extra seat): does each seat receive what the earlier seats made and said (results, hand-off notes, team log, files)?
    - Files: does a file one seat writes reach the next seat's prompt (and the Reviewer's)?
    - Brain: do seats get the matching Brain notes (systemWithBrain / deps.notes) and can they suggest Brain changes?
    - Is every seat on the board actually used/spoken to, or are some idle while they could help?
    - Look for misfires: notes sent twice, notes missing, wrong seat names, teammate questions going nowhere.
17. Token audit for paid models, alongside 16: measure input/output tokens per call (Usage events) and find savings so users don't burn tokens on things they could do themselves, for example: don't resend whole files a seat already saw; send diffs or file lists instead of full text to the Reviewer when possible; shorter system/role text; cap hand-off and team-log text; use part-of-file edits by default; skip the Lead summary on tiny runs; suggest a free local model for drafting. Report the before/after tokens per call before changing defaults.

## 2. Stack and languages

| Layer | What | Notes |
|---|---|---|
| Desktop shell | **Tauri v2** (2.12.x), **Rust** (edition 2021) | `src-tauri/`. Commands in `src/*.rs`, registered in `lib.rs` `invoke_handler`. Plugins: http (with `unsafe-headers`), store. |
| Front end | **Vanilla JavaScript** (ES modules), no framework | `src/`. DOM built with `h()` from `src/ui/dom.js`. |
| Styles | Plain **CSS** with design tokens | `src/styles/tokens.css` (+ app, brain, workspace, team, today, orchestration, v095-*). |
| Build | **Vite 6.4.5** (pinned: Node is **20.12**, Vite 7+ needs 20.19) | `npm run build` -> `dist/`. |
| Tests | `node:test` + `node:assert/strict`; `cargo test`; headless Edge over CDP | `tests/*.test.js`, `tests/fakes/`, `scripts/ui-smoke.mjs`. |
| Data | Markdown files (Brain, projects), JSON via plugin-store, DPAPI for keys | See section 6. |
| JS deps | `@anthropic-ai/sdk`, `@tauri-apps/api`, plugin-http, plugin-store, `mammoth` (Word), `pdfjs-dist` (PDF) | **No new dependency without the owner's OK.** |
| Rust deps | tauri, plugins, `sysinfo`, `windows-sys` (DPAPI, job objects, Recycle Bin `Win32_UI_Shell`) | Adding a *feature* to an approved crate is OK; mention it. |
| Scripts | PowerShell `scripts/measure-ram.ps1`; Node `scripts/ui-smoke.mjs` | RAM target: core about 190 MB, always under 1 GB before a model loads. |

## 3. Commands (Windows, Git Bash)

```
cd A:/roundtable
npm test                                   # all JS tests (~2 s)
npm run build                              # dist/ (ALWAYS before test:ui: it serves dist/)
npm run test:ui                            # 133 checks, headless Edge, port 4179/9339
export PATH="$HOME/.cargo/bin:$PATH"       # cargo isn't on PATH in fresh shells
cd src-tauri && cargo test                 # Rust tests
cargo test --lib recycle -- --ignored      # the real Recycle Bin test (leaves a temp folder in the bin)
npx tauri build --bundles nsis             # installer -> src-tauri/target/release/bundle/nsis/Roundtable_<ver>_x64-setup.exe
npm run dev -- --port 5199                 # browser preview (uses the in-memory Brain, no Tauri)
```

**Install for the owner** (needs a UAC prompt; a plain Start-Process silently does nothing):
1. Back up app data: copy `%APPDATA%\com.brucietheg.roundtable` to the scratchpad (`appdata-backup-N`). Never open `api-keys.json`.
2. Close Roundtable (`Stop-Process -Name roundtable`).
3. PowerShell: `Start-Process "<setup.exe>" -ArgumentList "/S","/D=A:\Program Files\Roundtable" -Verb RunAs -Wait`.
4. Launch `A:\Program Files\Roundtable\roundtable.exe`.
Minor fixes keep the version number; the owner decides bumps (package.json, tauri.conf.json, Cargo.toml together).

## 4. Code map

- `src/main.js` start-up · `src/state.js` shared state + pub/sub (`on("brain", fn)` / `emit("brain")`) and `DEFAULT_SETTINGS` · `src/actions.js`.
- `src/ui/` one file per page or panel: `chatView`, `workspaceView` (Projects), `brainView` (+ `brainMap3d`, `brainHelper`, `groom`), `todayView` (Home), `agentsPage`, `usage`, `settings`, `canvas`, `officeView`, `sidebar` (rail + list column), `lazyViews.js` (pages load on first open, for RAM), `focus.js` (`openPopover`, `confirmDialog`, `infoDialog`, focus trap), `dom.js` (`h`, `render`, `renderKeepingFocus`, `announce`, `toggle`, `icon`).
- `src/lib/` pure logic (tested): `providers/` (claude, openai, deepseek, ollama, cli = Claude Code/Codex, catalog, vision), `brain/` (store = files + queue + changelog; paths = safe names; queue = proposals; helper = Ask an AI and Tidy up prompts; context/meaning = which notes go with a question), `workspace/` (loop = run engine, plan, seats, gates, costGuard, office), `mcp/`, `orchestrator.js` (Team mode in chats), `pricing.js`, `costs.js`, `retired.js` (model retirement map), `today.js`.
- `src-tauri/src/`: `brain.rs` (notes folder, safe_join, versions, move, delete -> Recycle Bin), `project_fs.rs` (project folders, private git dir per project in app data), `cli.rs` (Claude Code/Codex), `mcp.rs` (local tool servers), `secrets.rs` (DPAPI), `jobs.rs`, `applog.rs`, `ollama_dir.rs`.

### Patterns to follow (reuse, don't rewrite)
- **The AI never changes files by itself.** Brain changes are proposals (`proposeChange`) until `approveChange`. Text blocks are parsed from answers: `<brain-change>`, `<brain-tidy>`, and in the Workspace `<rt-file>`, `<rt-delete>`, `<rt-run>` (no native tool calls).
- **Every path is checked twice**: JS (`src/lib/brain/paths.js`) and Rust (`safe_join` / `safe_parts`). Keep the two in step (e.g. `isProtectedPath` <-> `is_protected`).
- **Cost first:** any paid call shows its price before running; unknown prices ask. Never spend tokens automatically (idle clean-up is local-only).
- **No emoji anywhere** in src/, docs/ or the README (tests/rework-phase1.test.js checks it).
- **Tests use fakes:** `memoryIO()` stands in for the Brain folder (`setBrainIO`), `tests/fakes/` for providers. Pure logic lives in `src/lib` so it can be tested without a DOM.
- **Browser preview vs desktop:** `isTauri()` decides. The preview has no file system; write UI text that's true in both (e.g. "Recycle Bin" only when `isTauri()`).
- **Errors:** plain English plus a next step (`friendlyError`, `errorText`). Comments explain new concepts briefly (the owner is learning JS/Rust).
- **Look:** dark graphite with the neural palette. `--accent` blue = selection/working now, `--synapse` violet = memory/Brain, `--spark` amber = activity, `--dendrite` teal = projects, `--ok` green = done, `--danger` for destructive. One meaning per color everywhere. Use tokens (`--s1..`, `--r-sm/md/lg`, `--hover`, `--divider`), never raw hex in components.
- **Accessibility:** WCAG 2.2: every button has a name, keyboard paths for everything (right-click menus also open with the Menu key or Shift+F10 on a focusable row), `announce()` for screen readers, respect reduced motion.

## 5. How to check work (minimise bugs)

1. `npm test` and `cargo test` after every change; add a test next to the closest existing one (`tests/final-phase.test.js` for Brain/Tidy, `tests/workspace.test.js`, `tests/token-audit.test.js` for prompt size).
2. `npm run build` **then** `npm run test:ui` (it serves the old `dist/` otherwise).
3. Visual check (used a lot on 2026-11-30): `shot.mjs` + a page script in the scratchpad: starts `vite` dev (port 4188) and headless Edge (CDP 9348), runs the page script (which can `await import("/src/ui/officeView.js")` and mount `officeFor(project, ctx)`, or create a demo project with `createProject`/`saveProject` from `/src/lib/workspace/projects.js` (in-memory in the browser) and open it with `openWorkspaceProject`), then saves `Page.captureScreenshot` clips (`scale` 4-5 for pixel art). Env `W`/`H` set the window size. Recreate from `scripts/ui-smoke.mjs` if the scratchpad is gone. Older note: a throwaway script in the scratchpad that starts `vite` on 5199 plus headless Edge (`--remote-debugging-port`, a temp `--user-data-dir`), then uses `Runtime.evaluate` + `Page.captureScreenshot`; run with `node --experimental-websocket`. In the dev server you can `await import("/src/lib/brain/store.js")` to seed notes. Example from 2026-11-29: `brain-shots.mjs` (scratchpad, may be gone; easy to recreate from `scripts/ui-smoke.mjs`).
4. The `reviewer` agent before anything is called done; fix its must/should items, then commit.
5. **Subagents must never launch browsers or the app.** Only the main session does.

## 6. Data and safety rules

- App data: `%APPDATA%\com.brucietheg.roundtable\` (`roundtable-data.json`, `api-keys.json` = **never read**, `brain-history`, `checkpoints`, `pictures`, `canvas`, `logs`). Brain: `Documents\Round Table Brain`. Projects: `Documents\Round Table Projects`.
- Ask before deleting, overwriting or moving any owner data (test projects `rt-test-*` and "Token test" included).
- No telemetry. Keys stay local. Hard rule from the owner: never use employer/contract data.
- Tests with real paid AIs only with the owner's OK. A past incident: a new chat fell back to `defaultModelId` (then gpt-5) and made paid calls. Check the default model before any live test; cheap picks are local Qwen3 8B, gpt-6.1-terra, DeepSeek Flash.

## 7. Known pitfalls (things that bit us)

- **Bash heredocs with quotes/backslashes break** (`unexpected EOF`). For multi-line code edits, write a Python script to the scratchpad and run it, or use the Edit tool.
- Files edited by scripts must be re-Read before using the Edit tool on them.
- Git prints LF->CRLF warnings on commit: harmless.
- Ollama returns 403 for origin `http://tauri.localhost`; the app strips Origin (plugin-http `unsafe-headers`). Don't remove it.
- `openPopover` has no arrow-key menu handling: don't add `role="menu"` without it.
- Sync Tauri commands run on the main thread: make slow ones (`brain_delete`, folder work) `async`.
- `SHFileOperationW` with `FOF_ALLOWUNDO` can still erase for good when the bin can't take it; `FOF_WANTNUKEWARNING` makes Windows ask first. UI text says "normally to the Recycle Bin".
- Brain list caps at 500 files and notes over 1 MB aren't read; folder deletes remove everything in the folder (not just notes).
- Model names change fast: check `src/lib/retired.js` and the provider catalogs against official docs (claude-api skill for Anthropic) before changing defaults. Never answer model/pricing questions from memory.
- The owner's usage limits sometimes cut sessions short: commit after each fix so nothing is lost.

## 8. Workflow the owner expects

1. Restate the goal in a line, list the fixes, get an OK (mockup first for anything visual; `ux-designer` for specs).
2. Build directly (no `software-engineer` agent by default in this repo), test, `reviewer`, fix, commit (with the Co-Authored-By line).
3. Update `README.md` "Features", `ROADMAP.md` checkboxes, `docs/TESTING-CHECKLIST.md` (a new numbered section) and this file.
4. Install only when the owner wants to test; push only when asked.
5. Report briefly: what changed, what the reviewer flagged, what's left.
