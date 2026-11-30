# Roundtable -- Complete File Audit & Removable Files Report (2026-11-30)

> Per `CLAUDE.md`, ask the owner before deleting or moving any tracked files.
> Audited all ~300 project files (excluding `node_modules/`, `dist/`, `src-tauri/target/`, `.git/`):
> 13 root files, 28 `docs/` files, 163 `src/` JS/CSS files, 10 Rust `.rs` files + 3 Tauri configs, 2 `scripts/`, 59 `tests/`.

---

## 1. Safe to Delete Now (100% Superseded -- Verified Against `src/`)

| File(s) | Size | Why Safe to Remove |
|---|---|---|
| `roundtable-fixes-patch-v2.js` (root) | 38.8 KB | Not imported by app. All 8 sections were adapted and landed in `src/` on 2026-11-30 (`plan.js`, `actions.js`, `seatBrain.js`, `loop.js`, `context.js`, `trainingGuide.js`, `mapLayout.js`, `synapseBeams.js`, `pixelPerson.js`, `office.js`, `officeView.js`). Risk: coding agents mistake root `.js` file for live app code. |
| `docs/handoff-2026-11-30/roundtable-fixes-patch.js` | 17.4 KB | v1 patch superseded by v2 and by live `src/`. |
| `docs/ideas/saved-compares-draft/` (3 files: `README.md`, `items.partial.js.txt`, `compareView.partial.js.txt`) | 22.5 KB | Feature landed in v0.95 (`src/lib/items.js`, `src/ui/compareView.js`). |
| `docs/reference/ai-hub-v0.2.zip` | 460.7 KB | Legacy Python prototype binary blob from before Tauri rewrite. (Note: removing from working tree does not rewrite git history, just keeps the repo clean.) |
| `docs/ux-spec.md` | 16.6 KB | Pre-Rework v1 layout spec (Blind test, Scoreboard, old topbar, pre-neural-palette tokens). Superseded. |
| `docs/ux-spec-chat-v095.md` | 7.9 KB | v0.95 chat cleanup spec (includes Discuss/Combine button removed 2026-11-11). Fully built/superseded. |
| `docs/ideas/idea-picks.md`, `docs/ideas/more-ideas.md`, `docs/ideas/ollama-ideas.md` | 10.1 KB | Raw Nov 7 / Nov 25 brainstorms already triaged into `BACKLOG.md` or built. |

**Total immediately deletable:** 11 files (~574 KB).

---

## 2. Safe to Archive or Trim (Historical Reference Only)

Move to `docs/archive/` (or delete once any remaining ideas are folded into `ROADMAP.md`):

| File(s) | Size | Reason |
|---|---|---|
| `docs/HANDOFF.md` | 62.9 KB | Frozen 2026-11-08..11-11 history; banner at line 3 marks it obsolete. Replaced by `docs/CLAUDE-HANDOFF.md`. |
| `docs/TOMORROW.md` | 11.6 KB | 2026-11-28 plan completed 2026-11-29 (MCP notes at L134-159 are already covered in `docs/research/open-source-review.md`). |
| `docs/REWORK_PLAN.md` | 40.5 KB | Nov 25-26 rework blueprint; Phases 1-7 built (remaining Phase 7E docs/screenshots are tracked in `ROADMAP.md`). |
| `docs/handoff-2026-11-30/` (4 remaining `.md` files) | 34.7 KB | Outside AI suggestion specs; core features landed 2026-11-30. Unapplied ideas are captured in `OPEN-SOURCE-GAPS-AND-IMPROVEMENTS.md` and `CLAUDE-APPLY-HANDOFF.md`. |
| `brain_agent_training_universal_harness_vision.md` (root) | 15.1 KB | Move out of repo root into `docs/reference/` or `docs/ideas/` to keep root clean while keeping its 8 future UX ideas (§4). |
| `START-HERE.md` (root) | 7.4 KB | Trim lines 7-71 (stale Nov 8-11 history) down to the 5-line redirect box pointing to `docs/CLAUDE-HANDOFF.md`, `CLAUDE.md`, and `READ.md`. |

---

## 3. Keep (Active / Owner-Critical)

- **Root:** `CLAUDE.md` (update line 4 wording from "comparison" to Workspace/Brain/comparison), `README.md` (update line 7 from `1.0.0` to `1.0.3`), **`READ.md`** (owner's plain-English guide -- NOT a duplicate of README, keep), `ROADMAP.md`, `package.json`, `package-lock.json`, `index.html`, `vite.config.js`, `.gitignore`, `LICENSE`.
- **`docs/`:** `CLAUDE-HANDOFF.md`, `FIX-LIST.md`, `KNOWN_ISSUES.md`, `TESTING-CHECKLIST.md`, `docs/next-time/*` (active 3 open problems), `docs/research/open-source-review.md`, `docs/ideas/BACKLOG.md`, `docs/audit-2026-11-30/*`.
- **`scripts/`:** `ui-smoke.mjs`, `measure-ram.ps1` (both active and clean).
- **`src-tauri/`:** All 10 `.rs` files + all 55 Tauri commands are actively invoked by `src/` (**0 unused Rust commands**).

---

## 4. Dead Code Inside Live `src/` Files (Cleanup Candidates)

Every `.js` and `.css` file in `src/` (163/163) is currently imported from `index.html` / `src/main.js`, so **0 whole files are orphaned** -- EXCEPT `src/lib/ticker.js`, which is ONLY imported by dead code in `src/ui/topbar.js`.

| Location | Dead Item | Notes |
|---|---|---|
| `src/lib/ticker.js` + `tests/ticker.test.js` | Entire file (3.2 KB) | Only imported by removed topbar ticker code in `src/ui/topbar.js`. Safe to delete once `topbar.js` is cleaned. |
| `src/ui/topbar.js:7-78, 84-91` | 12 unused imports, dead `planRing`/`drawTickerLine`/`nextTickerLine`/`reducedMotion`, unattached `costBtn`/`tickerText` + 5 listeners | Spend ticker was removed from topbar 2026-11-26 (moved to Home). Dead CSS also in `src/styles/app.css:580-595, 2031-2055, 2205` and `src/styles/team.css:6-27`. |
| `src/lib/agentLook.js:44-136` | `AGENT_PORTRAITS` (~10 KB SVG strings) | Superseded by `pixelPerson.js`; test-only, still bundled in production. |
| `src/lib/brain/mapLayout.js:113-152` | `layoutMap()` | Superseded by `layoutConstellation()` and `layoutMap3d()`; only imported by `tests/rework-phase2.test.js`. |
| `src/lib/ram.js:119-124` + `src/main.js:209` + `src/state.js:89` | `planColumnRuns()` + `state.ramGb` | `planColumnRuns` is test-only (replaced by `lineup.js:planRuns`); `state.ramGb` is fetched at startup and never read (`wizard.js` calls `getRamGb()` directly). |
| `src/lib/costs.js:182` | `thisMonthTotal()` | Exported, never called in `src/` or `tests/`. |
| `src/lib/providers/index.js:70-76` | `filterModels()` | Test-only (UI uses `listPickerModels`). |
| `src/ui/officeView.js:331-338` | `kitchenWallArt()` | Never called (poster removed per `L842`). |
| `src/actions.js:120-122, 139-141` | Duplicate `openApiKeys` / `openKeys` | Identical handlers; consolidate to one. |
| `src/lib/workspace/costGuard.js:56` | `(fixRound ? 0 : 0)` | Dead no-op ternary inside `estimateRun()`. |
| `src/lib/today.js:53` | `if (run.status === "questions")` | Unreachable dead branch (bug -- move before line 48 `!run?.plan` return, don't delete). |
| Unused imports across UI | `composer.js:32` (`get`), `settings.js:10` (`modelLabel`), `shortcuts.js:7,29-32` (`isComposerFocused`, `typingSomewhere`), `todayView.js:13,27` (`render`, `pickForNow`), `toolsSettings.js:5` (`render`), `workspaceView.js:29` (`STEP_SIZES`) | Safe 1-line removals. |
| `src-tauri/src/lib.rs:177` vs `322` | Duplicate base64 decoders (`base64_bytes` vs `base64_decode`) | Consolidate into one helper. |
| `src/styles/` | Dead `.cols-3` / `.tab-active` in `v095-compare.css`; undefined tokens `--br-left` (`brain.css:72`), `--shadow` (`workspace.css:1232`), `--space-2` (`v095-chat.css:4`) | Replace with real `tokens.css` variables and remove dead rules. |
