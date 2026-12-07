# Roundtable Handoff for Claude (2026-12-01 — Antigravity Session)

## Status at Handoff
- **Repo:** `A:\roundtable`, version `1.0.3`, branch `master` (all changes below are **uncommitted locally**; nothing pushed to `origin/master`).
- **Pre-existing uncommitted docs/fixes already present before this session:** `READ.md -> OWNER-GUIDE.md`, `ROADMAP.md`, `docs/archive/README.md`, `src/lib/workspace/actions.js`, `src/lib/workspace/failureCoach.js`, `tests/cad-build-volume-and-loop-audit.test.js`. Keep them intact.
- **Verified checks (all run after final edit):**
  - `npm test`: **876 / 876 passed** (0 failed)
  - `cargo test --manifest-path src-tauri/Cargo.toml`: **62 passed**, 0 failed, 1 ignored
  - `npm run build`: **0 errors** (495 modules)
  - `npm run test:ui` (headless Edge): **133 / 133 passed** (1280px & 800px, zero console errors, zero horizontal overflow)
  - `node scripts/dev/gatecheck.mjs src tests`: **237 files checked, 0 flagged**
  - `npm audit`: **0 vulnerabilities**; `npm ls --depth=0` & `cargo tree --depth 1` clean; zero new dependencies added; zero emoji added.
- **Installer note:** The existing Windows NSIS installer (`Roundtable_1.0.3_x64-setup.exe`) is still from `e10d41c` — rebuild (`npx tauri build --bundles nsis`) once the owner approves committing/installing this batch.

---

## 1. Completed Owner-Approved Features (R1-R7, F1-F6, U1-U5)
- **F1 — Brain Obsidian Frontmatter & 1-Hop Backlinks:**
  - New `src/lib/brain/frontmatter.js` (`parseFrontmatter`, `hasPrivateFrontmatter`, `stripCodeForLinks`, `extractWikiTargets`).
  - Full-frontmatter `private: true` check in `src/lib/brain/store.js`; frontmatter-aware preview & tag/alias weighting in `src/lib/workspace/seatBrain.js`; `[[note|alias]]` / `[[note#heading]]` / code-block-safe parsing + `backlinksIndex` / `localGraph` in `src/lib/brain/mapLayout.js` and `src/lib/brain/health.js`; bidirectional 1-hop context retrieval + `splitSystemWithBrain` in `src/lib/brain/context.js`.
  - Collapsible `Links to (M) · Linked from (N)` chip bar and `Local graph (1-hop)` toggle in `src/ui/brainView.js` & `src/styles/brain.css`.
- **F2, F3 & U1-U3 — Context Budget Gauge, Observation Masking, Compaction & Multi-Block Prompt Caching:**
  - New `src/lib/contextBudget.js` (`contextWindowFor`, `measureContext`, `$0` `maskOldObservations`, `buildCompactSummary`, `compactChatMessages`).
  - Upgraded `src/lib/providers/claude.js` (`splitCacheableUserText`, multi-block `withCacheMarks`) and `src/lib/providers/index.js` (`systemBlocks` forwarding + automatic `$0` observation masking at `>= 55%`).
  - Live `Context X%` gauge, `U1` (`Summarize & shrink context`), and `U3` (`Compare 2 approaches first`) in `src/ui/composer.js` & `src/styles/v095-chat.css`; `U2` (`Save this as a Brain rule` -> `me/agent-rules.md`) in `src/ui/chatView.js`.
- **F4 & R1-R7 — Train Quick-Add Rules & Post-Run Recommender:**
  - `STARTER_RULES` (`R1-R7`) and `$0` `suggestRulesFromRun()` in `src/lib/brain/trainingGuide.js`; rendered in `src/ui/trainView.js` and `src/ui/workspaceView.js`.
- **F5, F6 & U3-U5 — Safety Circuit Breakers, Run Audit Log & 3D Print Studio Polish:**
  - New `src/lib/workspace/safetyLoop.js` (`MAX_TASK_COMMANDS = 4`, `REPEAT_FAIL_LIMIT = 2`, `RUN_AUDIT_FILE = "notes/run-audit.md"`, `createCircuitBreaker`, `buildRunAuditMarkdown`, `buildChangeSummary`), wired into `src/lib/workspace/loop.js` (audit file excluded from AI `fileContext`).
  - `SLICER_PRESETS`, `sliceCutaway`, and `$0` `checkPrintability` in `src/lib/print3d.js`; `Dims`, `Cutaway` slider, slicer presets, and `Prep for Bambu Studio` panel in `src/ui/preview3d.js` & `src/styles/preview3d.css`.
  - Guardrails Ribbon `Context X%` + `Shrink context` (`U1`), composer `Compare 2 approaches first` (`U3`), Result card `Explain what changed & what to test` (`U4`), and post-run `Suggested Brain rules` (`F4`) in `src/ui/workspaceView.js` & `src/styles/workspace.css`.

---

## 2. Visual & Pixel-Art Fixes
- **Lead's Office Bookshelf (`src/ui/officeView.js` `bookshelf(c)`):** Rebuilt as a cached offscreen sprite using snapped `isoBox(..., null, true)`, `snapY(faceX(...))`, recessed interior inset, and a 1px exterior silhouette border (`#181c28`) via `getImageData` so zero brown/cream shelf pixels bleed outside the dark border. Visually verified in dark & light themes.
- **Desk Keyboards & Mice (`src/ui/officeView.js` `keyboard(c, ...)`):** Replaced flat 10x2 polygons (which pinched into fish shapes) with a snapped 10x4x0.9 isometric keyboard (two keycap rows, RGB glow for Builder) + dark mouse pad + 2x3x0.9 mouse with scroll wheel on every team desk, and adjusted Reviewer water-glass placement (`d.x + 22, d.y + 9`) to avoid overlap. Visually verified in headless Edge.
- **3D Preview Measuring Line Colors (`src/ui/preview3d.js` `paintDimensions`):** Separated dimension lines from the teal (`--dendrite`) / red (`--danger`) build-volume outline — STL measuring lines now use amber (`--spark`), G-code measuring lines use violet (`--synapse`), with perpendicular caliper end-ticks and theme-aware `--surface` label pills.

---

## 3. Live Audit Bugs Fixed & Tier 1 / Tier 2 Hardening Pass
Live local `qwen3:8b` runs (Website, Node CLI, 3D CAD with OpenSCAD `2026.11-RC1`) plus a 4-agent architecture & Devil's Advocate review surfaced and fixed:

### Live CAD Bugs Fixed
- **Small-model Plan JSON failure (`src/lib/workspace/plan.js`, `src/lib/orchestrator.js`):** Moved `"notes_used"` before `"tasks"` in `intakePrompt` and added safe malformed-JSON recovery in `readJson`.
- **Swallowed OpenSCAD compiler error (`src/lib/workspace/loop.js`):** Captured `failedRuns` from `applyActions` and passed exact OpenSCAD error output back into `task.feedback` instead of overwriting it with a generic export nudge.

### Tier 1 — Verified Bugs & Safety Holes (Zero New UI)
1. **Builder Claude prompt caching (`src/lib/providers/claude.js`):** Fixed `DYNAMIC_SPLIT_RE` to match `Your task (1 of 3):` (previously only matched `Your task:`).
2. **Local Ollama file budget clamp (`src/lib/workspace/loop.js`, `src/ui/workspaceView.js`):** Added `fileBudgetFor()` clamping `fileContext()` to ~55% of `contextSizeFor(state.hardware?.ramGb)` for local models so 4K/8K `num_ctx` PCs stop silently truncating system instructions.
3. **`$0` failed-patch gate before Reviewer (`src/lib/workspace/loop.js`):** When `<rt-edit>` misses completely or `<rt-file>` is cut off and no file changed, bounces directly back to Builder at `$0` instead of paying Reviewer.
4. **Honest cost reporting & greenfield estimates (`src/ui/workspaceView.js`, `src/lib/providers/index.js`, `src/lib/workspace/usage.js`, `src/lib/workspace/costGuard.js`):** Mapped Workspace step `kind` to `"manager"` / `"reviewer"` / `"agent"` (stopped overwriting everything as `"agent"`), returned `cacheReadTokens`/`cacheWriteTokens`/`promptCacheSavedUsd` from `send()`, recorded cache metrics in `countCall()`, and added `growthChars: 5000` in `intake` -> `estimateRun()`.
5. **Locked-file enforcement across agent mode & `<rt-run>` (`src/lib/workspace/loop.js`):** Added `snapshotLockedFiles()` + `restoreLockedFiles()` around `runAgent` (`workOn` & `messageSeat`) and `<rt-run>` (`applyActions`).
6. **Targeted secret scanning (`src/lib/brain/secrets.js`, `src/lib/workspace/loop.js`, `src/ui/workspaceView.js`):** Added `findKeySecrets()` (real key/token/private-key patterns + saved keys, without generic `"password"` false positives) and `redactKnownKeys()`. Wired to block GitHub Push on secret hits and redact saved API keys in cloud-bound `fileContext()`.
7. **Strip sensitive OS env vars from `<rt-run>` (`src-tauri/src/project_fs.rs`):** Removes `*_API_KEY`, `*_SECRET*`, `*_ACCESS_KEY`, `*_AUTH_TOKEN`, `HF_TOKEN`, `GITHUB_TOKEN`, `GH_TOKEN`, `AWS_SESSION_TOKEN` from non-git child processes.
8. **Equal-length edit detection (`src/lib/workspace/loop.js`):** Upgraded `fileSnapshot()` to `${p}:${bytes}#${hash}` using `quickHash()` (preserving full `changedPaths`/`filesChanged` backwards compatibility with `"path:bytes"`).
9. **Async Rust file I/O (`src-tauri/src/project_fs.rs`):** Marked `project_list`, `project_create`, `project_read`, `project_write`, `project_delete`, `project_remove`, `project_meta_read`, and `project_meta_write` as `#[tauri::command(async)]` to prevent OneDrive UI hitches.

### Tier 2 — Small Quality-of-Life Touches
1. **Brain note Read / Edit toggle (`src/ui/brainView.js`, `src/styles/brain.css`):** Plain switch between raw text (`edit`, default) and rendered Markdown (`read`, frontmatter stripped via `parseFrontmatter().body`).
2. **Text-only "Start a project from this" (`src/ui/lazyViews.js`, `src/ui/workspaceView.js`, `src/ui/chatView.js`, `src/ui/combineCard.js`):** Pre-fills New Project `name` and `goal` from a single Chat answer (`⋯` menu) or Compare Combined answer (`Start project` button). No attachment copying.
3. **Persisted Office burn sparkline (`src/lib/workspace/usage.js`, `src/ui/officeView.js`):** Persists last 20 per-call token totals in `project.burnHistory` and seeds `BURN` on load (zero new UI).

### New Tests Added
- `tests/features-f1-f6-u1-u5.test.js` (12 tests)
- `tests/tier1-tier2-hardening.test.js` (7 tests)

---

## 4. Recommended Next Steps for Claude (Confirm With Owner First)
1. **Feature freeze:** Per the owner's guidance and 4-agent review, Roundtable is **done with key features**. Keep future work strictly to bug fixes, polish, and owner-requested tweaks (avoid turning Roundtable into OpenSCAD, Bambu Studio, Obsidian, or VS Code).
2. **Commit & optional Windows NSIS installer build:**
   - Review `git diff` / `git status` with the owner, commit the changes cleanly (ask before pushing to `origin/master`).
   - Build a fresh Windows installer (`npx tauri build --bundles nsis`) and back up user data before installing if the owner wants the desktop app updated with all today's work.
3. **Tiny optional cosmetic nits (low priority):**
   - In `src/lib/workspace/loop.js` (~line 700), when OpenSCAD fails on a brand-new project with no `.stl` yet, parse the `-o <file>` target from `failedScad.command` instead of falling back to `"model.stl"`.
   - Owner hand checks in `docs/TESTING-CHECKLIST.md` (F1-F6, U1-U5, 3D preview amber dimension lines, desk keyboards/mice, bookshelf border, Brain Read/Edit toggle, Chat/Compare Start project).
