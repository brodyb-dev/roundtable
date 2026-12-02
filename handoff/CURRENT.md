# Roundtable: start here (updated 2026-12-01)

Read this file, then `CLAUDE.md` (project rules). Open `handoff/REFERENCE.md` only for the section you need (stack, commands, code map, patterns, safety, pitfalls, workflow). Older handoffs are in `handoff/history/`, newest first.

## What this is
A Windows desktop app (Tauri v2 + Rust + vanilla JS) where several AIs (Ollama local, Claude, DeepSeek, Gemini and more) chat, compare answers and work as a project team (Lead plans, Builder makes files, Reviewer checks), with a Markdown "Brain" of notes. The owner's plain-English guide is `READ.md`; the public pitch is `README.md`; the plan is `ROADMAP.md`.

## Status right now
- Version **1.0.3**, branch `master`. Code at `e10d41c`; HEAD is the docs-only handoff commit after it. **Not pushed**: `origin/master` is still `c96cc04`. Ask the owner before pushing (GitHub is the backup).
- **Windows installer updated** from the `e10d41c` build (2026-12-01): `src-tauri/target/release/bundle/nsis/Roundtable_1.0.3_x64-setup.exe` (4.91 MiB), copied to `handoff/installer/Roundtable_1.0.3_x64-setup.exe` (not in git).
- App data backup before install: `C:\Users\brody\Documents\roundtable-backup-2026-12-01-cadtable` (169 files).
- Tests at `e10d41c`: `npm test` 854/854, `cargo test` 62 + 1 ignored (no Rust change since), `npm run test:ui` 133/133.

## Newest work (2026-12-01)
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
1. Owner hand checks: `docs/TESTING-CHECKLIST.md` **4s** (CAD pop-out, custom table, hard boundary, run-loop audit), **4r** (fit check), then **4q**, 4p, 4o and older.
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
