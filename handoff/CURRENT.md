# Roundtable: start here (updated 2026-12-07)

Read this file, then `CLAUDE.md` (project rules). Open `handoff/REFERENCE.md` only for the section you need (stack, commands, code map, patterns, safety, pitfalls, workflow). Older handoffs are in `handoff/history/`, newest first.

## What this is
A Windows desktop app (Tauri v2 + Rust + vanilla JS) where several AIs (Ollama local, Claude, DeepSeek, Gemini and more) chat, compare answers and work as a project team (Lead plans, Builder makes files, Reviewer checks), with a Markdown "Brain" of notes. The owner's plain-English guide is `OWNER-GUIDE.md`; the public pitch is `README.md`; the plan is `ROADMAP.md`.

## Status right now
- Version **1.0.3**, branch `master`, everything committed and pushed (2026-12-07). Installer rebuilt from the same commit.
- **Latest verified tests (2026-12-07):** `npm test` **935/935**, `cargo test` **62 passed** (+ 1 ignored), `npm run build` **0 errors**, `npm run test:ui` **133/133**, `node scripts/dev/gatecheck.mjs src tests scripts` **252 / 0 flagged**, `npm audit` **0 vulnerabilities**. (The Brain "first open < 800 ms" UI check can fail if cargo is compiling at the same time; rerun alone.)

## Newest work (2026-12-07): Home > Schedules
- Reminders and timed AI tasks (`src/lib/schedules.js` pure logic, `src/lib/scheduleRunner.js` runner, `src/ui/schedules.js` Home card, `tests/schedules.test.js`). Usage kind `"schedule"`; saved answers go to `schedules/<name>-<id>/` in the Brain and are read last (`readOrder`). Monthly cap `scheduleCapUsd` (default $2), 15-minute guard, Private mode skip, one catch-up run for missed slots.
- Reviewer fixes applied: free AIs are never blocked by the cap; a failed paid call with no reported cost counts the estimate; unsaved spend is per month; a 2-minute start-up wait so a missed Ollama run isn't lost; Run now on a due reminder can't show it twice; cost line warns thinking AIs can cost more.
- Known, accepted: Perplexity's per-search fee is shown but not counted toward the cap.
- Owner hand check: `docs/TESTING-CHECKLIST.md` section **4u**.

## Bias checks (2026-12-07, after Schedules)
- Reviewer prompt marks the worker's text as claims, not evidence; JSON asks "why" before "pass"/"winner"; the Lead is asked for usually 2-3 checks, most important first (cap stays 5); Lead rescue "rewrite" must keep meetable checks word for word and never lower the person's requirements.
- Two-Builder comparison: random A/B order (`deps.random`), neutral folders `attempts/1/` (A) and `attempts/2/` (B), no seat names in the prompt; the result message says which seat was A and B.
- `sameAiReviewNotes()`: $0 note once per checker/doer pair when they share an AI (includes the comparison's second Builder). Tests: `tests/bias-checks.test.js`.
- Not done on purpose: lighter retry rounds (only failed checks + changed files). Revisit only if Usage shows retries are a big share of project spend.

## Earlier work (2026-12-01, committed in `4b91adf`, see `handoff/history/2026-12-01-antigravity-handoff.md`)
- **All owner-approved features completed (`R1-R7`, `F1-F6`, `U1-U5`):** Brain YAML frontmatter + 1-hop backlinks/local graph (`frontmatter.js`, `brainView.js`), Context Budget Gauge + `$0` observation masking + compaction (`contextBudget.js`, `composer.js`), multi-block Claude prompt caching (`claude.js`, `providers/index.js`), Train quick-add starter rules & post-run recommender (`trainingGuide.js`, `trainView.js`), per-task command circuit breakers & `$0` `notes/run-audit.md` (`safetyLoop.js`, `loop.js`), 3D Preview `Dims` (amber/violet callouts distinct from build outline), `Cutaway` Z-slice, slicer presets & `Prep for Bambu Studio` (`print3d.js`, `preview3d.js`).
- **Office pixel-art fixes:** Fixed Lead's bookshelf exterior silhouette border (`officeView.js` `bookshelf(c)` cached sprite) and replaced flat "fish" desk keyboards with crisp snapped 10x4 keyboards + mice/pads on every team desk (`officeView.js` `keyboard()`).
- **Tier 1 bug & safety hardening (zero new UI):** Fixed Builder Claude prompt-cache regex (`Your task (1 of 3):`), clamped local Ollama file budgets (`fileBudgetFor`), added `$0` failed-patch gate before Reviewer, fixed `workspaceView.js` stage `kind` & greenfield `estimateRun()` growth, enforced locked files across Claude Code agent mode & `<rt-run>`, added targeted `findKeySecrets` before GitHub Push & saved-key redaction in `fileContext()`, stripped sensitive OS env vars in `project_fs.rs`, upgraded `fileSnapshot()` with content hashes for equal-length edits, and marked sync `project_*` Tauri commands `async`. Also fixed small-model plan JSON recovery (`plan.js`/`orchestrator.js`) and OpenSCAD error feedback (`loop.js`).
- **Tier 2 tiny quality-of-life touches:** Brain note `Read | Edit` toggle (`brainView.js`), text-only `"Start a project from this"` from Chat `⋯` menu & Compare Combined card (`chatView.js`, `combineCard.js`, `workspaceView.js`), and persisted `project.burnHistory` (last 20 calls) for the Office wall-board sparkline (`usage.js`, `officeView.js`).
- **Feature freeze consensus:** Owner & 4-agent review agreed Roundtable is done with key features — future work should focus on bug fixes, polish, and owner hand checks only.

## Earlier work (2026-12-01, committed)
- **Streamlined Projects (Option 2: 2 tabs + Guardrails Ribbon + locked files + inline Failure Coach)** (commit `e10d41c`):
  - Removed the `Simple | Team` switcher from Projects (only `Team | Output` remains; Office view and AI agent model untouched) and replaced the 3-tab right panel (`Plan | Files | Preview`) with a single collapsible **Files & Preview** pane.
  - Added the **Guardrails Ribbon** (`Volume`, `Rules`, `Lock files`, `Limit`, `Run controls`) backed by `src/lib/workspace/restrictions.js` (syncs `RULES.md`, injects Do-Not-Cross rules into Lead/Builder/Reviewer/`leadRescue`/`@seat`, and hard-blocks edits/deletes on locked files inside `applyActions`).
  - Moved **Explain this failure** (`src/ui/failureCoachUi.js`) inline into the project's **Output** thread (no jump to Chats), with `To: Failure Coach` follow-ups, cost counted on the project, and one-click **Apply suggested fix & plan again**.
  - Verified with 3 end-to-end example project runs (`tests/workspace-guardrails-and-flows.test.js`).
- **Unified project composer, inline Lead questions in Office/Team view & UI de-duplication** (commit `170584a`):
  - Combined the separate office note bar (`.ws-office-mail`) and bottom project composer (`.ws-composer`) into **one unified composer** (`workspaceView.js`, `officeView.js`, `workspace.css`) with recipient pills (`Team | Lead | Builder | Reviewer | Researcher`), the draggable envelope icon when the office is visible, mid-run desk-note delivery (`Drop note` while running), `@mention` support, and failed-checks `"Send the Lead a note"` focus wiring.
  - Stopped forcing a tab jump to `Output` when the Lead asks questions (`currentView`); added an inline **THE LEAD HAS QUESTIONS** card (`leadQuestionsCard`) right above the Office/Team view plus a clickable `"Lead has questions · Reply"` office bubble so you can read and answer directly from Office view.
  - Condensed older UI duplicates without removing any features: removed duplicate `Run` / `Plan again` buttons inside `leadPlanNode` (kept one bar in `ws-plan-strip`), scoped `actionBar`'s `"Open Output"` button to Office-only mode (when the board cards & Result node are hidden), and hid idle `"Use suggested seating"` setup tools while actively running or done.
- **CAD pop-out build table, verified & custom volumes, hard agent boundary & run-loop audit** (commit `c7d12c3`):
  - Verified all standard printer profiles directly against Bambu Studio `02.09.00.89` machine JSONs and expanded `BEDS` in `src/lib/print3d.js` with H2C, Prusa MK3S/MINI, Creality Ender-3/V3/K1/K1 Max, Elegoo Neptune 4, and Voron 2.4 300/350, plus validated/clamped custom build tables (`customBed`, `resolveBed`, `50–2000 mm`).
  - Pop-out 3D CAD preview (`cameraFrame`, `popout: true`, **Fit bed** toggle) now frames the measured printer build table instead of scaling solely to the model; fixed the 20 mm grid truncation bug, added exact plate perimeter, dashed 5 mm margin, shaded blocked keep-out zones, build-volume height cage, `FRONT` cue, and volume badge (`src/ui/preview3d.js`, `src/styles/preview3d.css`).
  - Selected printer or custom build table (`project.printBed`, selectable in Preview and the 3D project Plan tab, preserved in `branch.js`) is now injected via `buildBoundaryRule()` into Lead (`intakePrompt`/`fixRound`), Builder (`workPrompt`/`messageSeat`), and Reviewer (`fitFacts`), and hard-enforced by `fitGate` ($0).
  - Fixed 7 project-run token-waste & edge-case issues: drop duplicate review-only tasks assigned to Reviewer in `parseIntake`, filter `notes/team-log.md` and unrelated earlier task notes from Reviewer `fileContext`, exclude a task's own failed Round 1 output from retry rounds in `workPrompt`, content-hash `modelStamps` (FNV-1a) so same-size binary STL re-exports never trigger false export nudges, skip `exportNudged` when user rejected `<rt-run>`, retry unreadable JSON once + pass 3D `fitFacts` in `fixRound`, protect fit boundaries in `leadRescue`, and reset gate flags on Try again.
  - Tests: `tests/cad-build-volume-and-loop-audit.test.js` (12). Hand-check list: `docs/TESTING-CHECKLIST.md` section **4s**.
- **Measured 3D fit check** (commits `eb0fc99`..`218a577`, 4 reviewer rounds, final verdict Ready). Before any paid review, `src/lib/workspace/fitGate.js` measures every .stl/.obj against the named printer's real plate, blocked areas and height (`BEDS` in `src/lib/print3d.js`, numbers from Bambu Studio 02.09.00.89 profiles; the P1S has an 18 x 28 mm blocked front-left corner). A part that can't fit goes back to the Builder for free. A part that only fits turned or moved passes, with exact slicer advice. Only a printer the person named counts (goal, or a printing.md Printer line they wrote); one the team guessed is shown as "please confirm". The Reviewer must use measured numbers (`REVIEW_FIT_RULE` in `plan.js`). Tests: `tests/fitGate.test.js` (34). Hand-check list: `docs/TESTING-CHECKLIST.md` section **4r**.
- Why: the "laptop-stand" project (254 x 210 x 56.8 mm) was passed three times by the Reviewer from documented numbers, but centred on a P1S it covers the blocked corner. Fix for that print: turn it 180 degrees in Bambu Studio (1 mm spare, no brim/skirt), or move it back 5 mm.
- Earlier the same night (Gemini session, `da1026d`..`5498ba7`): ambient office, smooth walking, note-card planner, results-published cue, Bambu Studio buttons, visitor door, Preview pop-out, Gemini pricing. Details: `handoff/history/2026-11-30-gemini-handoff.md`.

## Next steps (agree with the owner first)
1. Owner hand checks: `docs/TESTING-CHECKLIST.md` **4u** (Schedules), **4s** (CAD pop-out, custom table, hard boundary, run-loop audit), **4r** (fit check), then **4q**, 4p, 4o and older.
2. Pick the first batch of the owner-approved proposals: Quick-Add Rules **R1-R7**, Features **F1-F6**, UI chips **U1-U5** (full text: `handoff/history/2026-11-30-gemini-handoff.md` section 7; research in `docs/research/obsidian-and-token-savings.md`).
3. Older open items **4, 5-7, 9-17** (estimate under-count, Autopilot budget, Claude caching, Researcher name, visitor walls/bubble clipping, Lead planning review-only tasks, missing tests, test projects, arcade nods, wall clock, token board readability, hand-off audit, token audit): `handoff/history/2026-12-01-claude-handoff.md`, section "Next session: fixes for tomorrow". Items 2, 3, 8 are done; check whether Gemini's `dbbd25c` already covers 13 and 14.
   Known leftovers (same file, "Known leftovers"): "Use as new goal" button and "Slice"/"Send to printer" buttons not built; paid failure-coach follow-ups aren't counted in project spend; burn sparkline history is memory-only; wall-board text small at 1x zoom. The same file also lists "Behavior changes the owner should know" and "Audit claims that were wrong".
4. Optional nit from the fit-check review: when the team guessed the printer correctly, the run note should tell the person to name it in the goal (re-saving the same Printer line doesn't count).
5. Parking lot for problems spotted but not fixed: `docs/next-time/` (one file per problem). Bigger lists: `docs/FIX-LIST.md`, `docs/KNOWN_ISSUES.md`, `docs/ideas/BACKLOG.md`.

## Decisions made (don't re-ask)
- Growth Mode default stays **Manual**; "corrections" always wait for an OK.
- The Lead stays on a cheaper mid-tier AI. The spend pill is on Home only (no top-bar ticker).
- Training principles: only ones whose source was checked (7 now).
- Teammate questions repeat the first prompt word for word (cache-friendly), not true multi-turn.
- Workspace (Projects) seats get no MCP tools; only chat agents do.
- The 5 mm print margin is a "tight" warning, not a fail; P1S/P1P/X1 max height is 250 mm (inherited in the Bambu profiles).
- Minor fixes keep version 1.0.3; the owner decides version bumps.

## Quick commands (full list: REFERENCE.md section 3)
```
cd A:/roundtable && npm test && npm run build && npm run test:ui
export PATH="$HOME/.cargo/bin:$PATH" && cargo test --manifest-path src-tauri/Cargo.toml
npx tauri build --bundles nsis        # then install with -Verb RunAs (REFERENCE.md section 3)
```

## Rules that bite most often
- Never read `api-keys.json`. Ask before deleting, moving or overwriting owner data. No new dependencies, no emoji, no telemetry.
- Subagents never launch browsers or the app; the main session runs `test:ui`.
- Always `npm run build` before `npm run test:ui`.
- Installer hashes never match `target\release\roundtable.exe` (Tauri patches a bundle-type marker into it): compare file times, not hashes.
- Never put a bare `cat >` with no stdin in a Git Bash command (it hangs).
