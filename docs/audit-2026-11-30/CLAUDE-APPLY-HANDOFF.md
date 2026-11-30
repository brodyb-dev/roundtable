# Claude Execution Handoff -- Full Repo Audit & Test Results (2026-11-30)

> Load this file at the start of a Claude session alongside `CLAUDE.md` and `docs/CLAUDE-HANDOFF.md`.
> Companion docs in this folder:
> - `TOKEN-EFFICIENCY-AND-CACHE-AUDIT.md` -- full API call & KV-cache prefix audit (12 verified token-waste fixes + top-5 engineering benchmarks)
> - `REMOVABLE-FILES-AND-CLEANUP.md` -- full file audit & cleanup candidates (ask owner before deleting)
> - `MOCKUPS-MAJOR-CHANGES.md` -- visual/architectural mockups for the 5 major changes + Non-Regression Contract (get owner OK before building)
> - `OPEN-SOURCE-GAPS-AND-IMPROVEMENTS.md` -- comparison against open-source multi-agent/brain frameworks + ranked improvements

---

## 1. Baseline Verification Results (All Run 2026-11-30)

| Suite / Check | Result | Cost | Notes |
|---|---|---|---|
| `npm test` (59 JS files) | **650 / 650 PASS** | $0.00 | 0 skipped, ~6.6 s. |
| `cargo test --manifest-path src-tauri/Cargo.toml` | **41 / 41 PASS** (1 ignored) | $0.00 | Ignored test is real Windows Recycle Bin test (`brain.rs:498`). |
| `npm run test:ui` (`scripts/ui-smoke.mjs`) | **133 / 133 PASS** | $0.00 | 1280px & 800px across all 8 rail places; 0 console/runtime errors. |
| Live Ollama test 1 (`qwen3:8b`, `think: false`) | **Ran end-to-end** | $0.00 | Real `intake()`, `runPlan()`, `seatSystem()`, `processLearnings()`, `findReusableAssets()`. Proved rule drops (see Section 2). |
| Live Ollama test 2 (`qwen3:8b`, `think: false`) | **Ran end-to-end** | $0.00 | Proved Builder obeys arbitrary predecessor `<handoff>` rules (`rt_summarize` / `{ rt_count, rt_sum }`), AND proved Reviewer passes code that violates `(Reviewer)` rules in `me/agent-rules.md`. Benchmarked local post-mortem prototype (2.88 s, 227 in / 143 out tok). |
| Live Ollama test 3 -- Cross-project learning (`qwen3:8b`) | **Ran end-to-end** | $0.00 | Project 1 emitted 2 valid `<rt-brain-learn>` entries (`assets/` + `learnings/`); Project 2 Builder obeyed newer `2026-11-30` tolerances (`3.4 mm` M3, `1.6 mm` wall, `0.4 mm` chamfer) over conflicting `2026-03-01` note. Exposed 4 learning gaps (`findReusableAssets` skips `learnings/`, alphabetical sort beats `date:` frontmatter, no failure-to-lesson capture, no Train-page rule eval). |
| Live Ollama test 4 -- 6.8k-token `num_ctx` truncation check (`qwen3:8b`) | **PROVED BUG LIVE** | $0.00 | Same 21,977-char (6,822-token) prompt with top canary rule `[CANARY-RULE-991]`: **current `ollama.js` default** (no `options.num_ctx`) silently truncated at **2,050 tokens** (`sawCanary: false`, garbled reply `"MAND; }"` in 8.2s). Adding **`options: { num_ctx: 8192 }`** evaluated all **6,822 tokens** and returned **`[CANARY-RULE-991]`** accurately (`sawCanary: true`, 12.2s). |
| Headless Edge Visual & Pixel Scan (11 captures, Dark & Light) | **Completed** | $0.00 | Measured unreadable board fonts (`wbFont: 5.53px`, `board: 3.98px-7.52px`), confirmed empty right ~55% of blackboard for sparkline graph, reproduced split Brain Annex (`small: true` suppresses context card + unlabeled dots + Builder skips Core), and logged 13 pixel/z-order/overlap defects. |
| Full-Codebase Token & KV-Cache Prefix Profiler (5 call loops) | **PROVED WASTE** | $0.00 | Byte-exact prefix audit of Roundtable's real builders proved severe KV-cache busting: **Workspace Builder 18%**, **Reviewer 4%**, **Simple Mode 6%**, **Chat+Brain 8%** (jumps to **65% / 81%** with immutable system prompt), **Brain Helper 45%**, and **MCP Tool Loop 16,880 tok** (drops **-61.8%** to 6,448 tok with observation masking + compact schemas). See `TOKEN-EFFICIENCY-AND-CACHE-AUDIT.md`. |
| Cost-guard `$0.005` (0.5 cent) stress test | **Simulated** | $0.00 | Real `pricing.js` + `costGuard.js` + `loop.js`. Core `overLimit()` halted `deepseek-chat` at `$0.0029` (2 calls) under `$0.005`, but found 5 bypasses/bugs (see P0-2). |

**Total paid API spend during audit:** `$0.00` (well under the `$0.005` cap).

---

## 2. Live Predecessor Rule & Learning Audit Findings

Live execution trace with `qwen3:8b` (`me/agent-rules.md` populated with `(Every agent)`, `(Lead)`, `(Researcher)`, `(Builder)`, `(Reviewer)` rules + `corrections.md` + `map.md`):

| Call | `everyRule` | `roleRule` | `corrections.md` | `map.md` | Predecessor `<handoff>` | Observed Behavior |
|---|---|---|---|---|---|---|
| Lead (`intake`, `loop.js:311`) | YES | **NO** | YES | YES | n/a | `(Lead)` rules dropped (`deps.notes` omits `{ role: "lead" }`). Lead also left `uses: []` on Task 2. |
| Researcher (`workOn`, `loop.js:921`) | YES | YES | YES | YES | n/a | Emitted `<handoff>` + `<rt-brain-learn>`. Bug: when entire reply was inside tags, stripped `text` became `""`, so `notes/task-1-*.md` was skipped (`loop.js:1011`). |
| Reviewer (`doTask`, `loop.js:465`) | **NO** | **NO** | **NO** | **NO** | **NO** | **Passed code violating explicit `(Reviewer)` rule (`// AUDIT-SEAL-42`)** and passed missing `export` keyword. |
| Builder (`workOn`, `loop.js:921`) | YES | YES | YES | YES | YES | Obeyed `// BUILT-BY-RULE` from Brain AND arbitrary predecessor `<handoff>` rules (`computeAreaCm2`, `rt_summarize`, `{ rt_count, rt_sum }`). Ignored `[METRIC-OK]` token because `brainBlock()` soft preamble says "Never repeat these notes back unless asked". |
| Lead (`finish`, `loop.js:1221`) | **NO** | **NO** | **NO** | **NO** | n/a | No Brain, no rules. |

**Additional broken rule/learning links verified in code:**
- `loop.js:559` (`leadRescue`): bare `ROLE_HOW.lead`, overwrites Reviewer's per-check failure list (`L570`), wipes `task.lastReview` (`L574`, losing `passing(task)`).
- `loop.js:644, 1174` (`compareBuilders` Reviewer, `fixRound` Lead review): bare `ROLE_HOW.reviewer`, no Brain/rules.
- `loop.js:882` (`askTeammate` Lifeline): bare system string, no Brain/rules/files.
- `loop.js:262` (`simpleAnswer`): bare `SIMPLE_HOW`, no Brain/rules.
- `loop.js:921, 932, 1258` (`agentMode` / Claude Code CLI): skips `seatSystem()`, `me/agent-rules.md`, `corrections.md`, and `withAgent()` persona instructions.
- `src/ui/chatView.js:1096` & `src/ui/orchestrationRun.js:45`: `notesFor()` omits `role` (drops role-specific rules; `personas.js:247` `roleOf()` exists unused).
- `src/lib/brain/context.js:14, 168, 171`: `SEAT_BRAIN_BUDGET = 4000` with `PER_NOTE_CHARS = 2000` can starve `me/agent-rules.md` after `map.md` + `corrections.md`; `c.text.slice(0, room)` chops off the **newest** appended corrections/learnings; keyword search (`L143`) only reads the first 600 chars.
- `src/lib/brain/store.js:517`: notes over `20_000` bytes silently vanish from all prompts with no warning.
- `src/lib/workspace/seatBrain.js:179`: `findReusableAssets` scans only `assets/` and `sources/`, never `learnings/` (confirmed live in Test 3: `findReusableAssets` returned `false` for `learnings/pla-bottom-chamfer.md`).
- `src/lib/brain/context.js:149` & `src/lib/workspace/seatBrain.js:188`: tie-breaking sorts alphabetically by path (`a.f.path.localeCompare(b.f.path)`), NOT by `date:` frontmatter -- so an older note (`assets/3d-print-fit-old.md`) can outrank or waste budget alongside a newer note (`assets/pla-tolerances-2026.md`), undermining `trainingGuide.js`'s "Date notes so newer decisions win" rule.
- `src/lib/workspace/loop.js`: `<rt-brain-learn>` is only processed on `verdict.pass`; there is no Reflexion / failure-lesson capture when a task fails or needs 2-3 review rounds to fix a mistake, and no `"Test my rules"` local eval check on the Train page.
- `src/ui/workspaceView.js:1572` vs `src/lib/workspace/projects.js:60`: pins `projectFolder(ws.project.name)` instead of `p.folder` (breaks deduplicated/renamed projects).
- `src/lib/workspace/loop.js:907` vs `1032`: `workOn` passes `skipTeamLog: true`, so predecessor handoffs older than 3 tasks (and not in `task.uses`) are dropped completely even though `team-log.md` exists for them.

---

## 3. Prioritized Fix Plan for Claude (Minimal, Surgical Edits)

**Workflow rules (from `CLAUDE.md` + owner non-regression mandate):**
1. Present this fix list (and `MOCKUPS-MAJOR-CHANGES.md` Mockups 1-5 for visual/major items) to the owner and confirm scope before editing code.
2. **Non-regression rule:** Never remove existing features, Easter eggs/nods, controls, or data displays while cleaning up visuals (see `MOCKUPS-MAJOR-CHANGES.md` Section 0). Lock preserved elements with tests.
3. Make minimal, surgical edits. Reuse existing helpers. Zero new dependencies without OK. **Zero emojis anywhere** (`rework-phase1.test.js` enforces this).
4. After each logical group: run `npm test`, `cargo test --manifest-path src-tauri/Cargo.toml`, `npm run build`, and `npm run test:ui`. Review with `reviewer`, then commit one logical batch at a time. Never push without owner OK.

---

### P0 -- Critical Correctness, Rule Adherence & Spend Safety

#### P0-1. Fix Rule & Predecessor Handoff Delivery Across All Seats
- **Files:** `src/lib/workspace/loop.js`, `src/lib/brain/context.js`, `src/ui/workspaceView.js`, `src/ui/orchestrationRun.js`, `src/ui/chatView.js`
- **Surgical edits:**
  1. `loop.js:311`: pass `{ role: "lead", mode: "code" }` to `deps.notes(...)` in `intake()`.
  2. `loop.js:465, 468, 644, 1174`: build Reviewer system prompt via `await seatSystem(ROLE_HOW.reviewer, { deps, seat: reviewer, question: `${project.name} ${task.title}`, systemWithBrain, learn: false, lookups: false })` (and pass `lead` with `role: "reviewer"` or `"lead"` in `fixRound`).
  3. `loop.js:559, 882, 1221, 262`: pass `seatSystem(..., { learn: false, lookups: false })` in `leadRescue`, `askTeammate`, `finish` (keep `SUGGEST_HOW`), and `simpleAnswer`.
  4. `loop.js:570, 574`: in `leadRescue`, **append** Lead's note to existing `task.feedback` instead of overwriting it, and keep `task.lastReview` intact so `passing(task)` survives.
  5. `loop.js:1011`: for non-builder seats, if `text` is empty after stripping `<handoff>` / `<rt-brain-learn>` but `handoff` is non-empty, save `handoff` to `notesPath(task)` so the file is never silently skipped.
  6. `loop.js:658`: preserve winner's `handoff` in `compareBuilders()` results.
  7. `brain/context.js:120-125, 168`: protect `me/agent-rules.md` and `corrections.md` from budget eviction (same protection as `map.md`, capped reasonably e.g. 1200 chars each), and render `me/agent-rules.md` in its own imperative block **outside** `brainBlock()`'s "Never repeat these notes back" disclaimer (see `MOCKUPS-MAJOR-CHANGES.md` Mockup 1).
  8. `brain/context.js:143, 171`: for append-only notes (`corrections.md`, `learnings.md`, `progress.md`), keep the **tail** (newest entries) when truncating and include tail chars in keyword scoring.
  9. `workspaceView.js:1572`: pass `project: \`projects/\${p.folder}\`` (matching `projects.js:60`) instead of `projectFolder(ws.project.name)`.
  10. `orchestrationRun.js:45`: pass `role: roleOf(agent)` to `notesFor()`.
- **Tests to add (`tests/handoff-brain.test.js`):** assert Lead intake receives `(Lead)` rules, Reviewer receives `(Reviewer)` + `(Every agent)` rules + `corrections.md`, `leadRescue` preserves Reviewer check failures + `passing(task)`, budget starvation cannot evict `me/agent-rules.md`, and tail-truncation keeps newest `corrections.md` entries.

#### P0-2. Fix Spend-Limit Bypasses & Sub-Cent (`$0.005`) Rounding Bug
- **Files:** `src/ui/workspaceView.js`, `src/lib/workspace/loop.js`, `src/lib/workspace/costGuard.js`, `src/lib/pricing.js`, `src/lib/costs.js`
- **Surgical edits:**
  1. `workspaceView.js:1616-1619`: allow sub-cent limits (`min="0.005" step="0.005"` or 4-decimal rounding `Math.round(v * 10000) / 10000`) and NEVER round a positive typed limit down to `0` (which disables `overLimit`). Format small limits `< 0.01` with 3-4 decimals in `loop.js:186, 1263` and `costGuard.js:68`.
  2. `loop.js:172, 349, 1260` & `workspaceView.js`: pass `deps.priceOverrides?.()` into `callCost()` and `estimateRun()` so custom-priced models enforce spend limits pre-call.
  3. `loop.js:263` (`simpleAnswer`): call `canSpend` / `overLimit` before `askSeat`.
  4. `loop.js:1260-1265` (`messageSeat`): respect lowered `project.limit` (don't `Math.max` with stale `run.limit`) and pause/ask on `callCost === null` instead of coercing to `0`.
  5. `loop.js:306`: preserve `prev.unknownOkModels` when continuing an intake paused on `limit` after an earlier `price` approval.
  6. `costGuard.js:55-57`: fix `estimateRun()` double-inflation and remove no-op `(fixRound ? 0 : 0)`.
  7. `pricing.js:41-43`, `costs.js:121`, `workspaceView.js:1587`: treat `api:lmstudio/` consistently as local in `isLocalModel()` (and guard `String(modelId ?? "")`).
- **Tests to add (`tests/workspace.test.js`):** `$0.005` limit enforcement, `0.004` never rounding to `0`/unlimited, `priceOverrides` forwarded to `canSpend`, `simpleAnswer` over-limit block, `rangeText` coverage.

---

### P1 -- High-Priority Functional, Security & Stability Bugs

#### P1-1. Rust Backend Security & Concurrency Fixes (`src-tauri/src/`)
- **`project_fs.rs:969-989`:** Block `git rebase -x`, `git fetch -u` / `ls-remote -u`, `git bisect run`, `git difftool`/`mergetool`, `git format-patch -o`, `git bundle create`, `git clone` out-of-tree targets, and non-`https://` URLs on direct `fetch`/`push`.
- **`project_fs.rs:918-957`:** In `openscad_args_problem`'s `inside_project`, reject `.roundtable/` paths, hidden dot segments, symlinks, and Windows device names (`CON`, `NUL`, etc.). Mirror device-name check in JS `src/lib/workspace/actions.js:66-69`.
- **`project_fs.rs:53-58`:** Reject symlinked project root folders in `project_dir`.
- **`project_fs.rs:1041-1046, 1096-1142`:** Drop the `runs()` mutex *before* calling synchronous `kill_tree`; kill any overwritten duplicate `run_id`; use per-run or persistent read-only empty `no-git-hooks` dir (don't delete/recreate concurrently); pass `.env("PATH", crate::cli::full_path_var())` in `project_run`; use unique temp filename in `project_meta_write` (`L363`).
- **`brain.rs:74-130, 224-283, 336-376`:** Use `symlink_metadata()` / visited-canonical-path check in `list_files` to prevent symlink loops; verify `canonicalize(&path).starts_with(canonicalize(root))` in `delete_target`; block Windows device names in `safe_parts`; fix case-insensitive `.md` trim in `move_note` (`L185`); enforce `MAX_BYTES` in `brain_version_save`/`read`.
- **`mcp.rs:53-70, 126-145`:** Enforce an env-var denylist in Rust (`PATH`, `NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_*`, `PYTHON*`) matching JS `mcpEnv.test.js`; move blocking `mcp_send` stdin write and `mcp_stop` `kill_tree` off Tokio/main threads (`spawn_blocking` / `async` command).
- **`cli.rs:302-324`:** Replace 10-minute unconditional sleeping thread with a cancellable channel/condvar or per-process handle check; `break` after `kill_run` on closed channel (`L323`); cap `stderr` buffer size.
- **`ollama_dir.rs:50-66, 109-115`:** Make `ollama_models_info` `async` with symlink-safe `folder_size`; broadcast `WM_SETTINGCHANGE` and check `reg delete` exit status when clearing `OLLAMA_MODELS`.
- **`lib.rs:93, 205, 349, 536`:** Allow `&` in `is_safe_external_url` query strings (check `urls.js` too to keep in sync); check base64 encoded length *before* decoding; clean up `cli` and `project_run` children on `RunEvent::Exit`.
- **Tests to add:** Rust `#[cfg(test)]` cases for new git flags, `openscad` `.roundtable/` rejection, `brain.rs` symlink-loop & case-insensitive `move_note`, `mcp.rs` env denylist.

#### P1-2. Provider & MCP Runtime Reliability (`src/lib/providers/`, `src/lib/mcp/`)
- **`providers/ollama.js:129, 145, 268` (CRITICAL -- PROVED LIVE IN TEST 4):** Wrap `JSON.parse` in `try/catch`; pass explicit `options: { num_ctx: ... }` in `postChat()` (default `8192`, scaled safely by `state.ramGb` -- e.g. `4096` on <=8 GB RAM, `8192` on 12-16 GB, `16384` on 24+ GB, or user-configurable). Live Test 4 proved that without `num_ctx`, Ollama silently truncates real multi-file project prompts at **2,050 tokens**, wiping out `me/agent-rules.md` and producing garbled output (`"MAND; }"`).
- **`providers/deepseek.js:64-71, 130`:** Wrap `parseSseLine` in `try/catch`; read 400 error body so `context_length_exceeded` maps to `TOO_LARGE`.
- **`providers/claude.js:110, 116, 150`:** Wire `cache_control: { type: "ephemeral" }` on system/static prefix blocks; fix cache-read token billing (0.1x, not 1x full input price); set `maxRetries: 0` on streaming client; cap `max_tokens` per model instead of hardcoded `64000`.
- **`providers/deepseek.js:58` & `providers/openai.js:163` & `pricing.js:65`:** Parse `usage.prompt_cache_hit_tokens` (DeepSeek) and `usage.prompt_tokens_details.cached_tokens` (OpenAI), apply cache-read discounts in `costFor()`, and track cache savings in `costs.js` / Usage.
- **Prefix KV-Cache & Bloat Fixes (Full Specs in `TOKEN-EFFICIENCY-AND-CACHE-AUDIT.md`):**
  1. `loop.js:260` (`simpleAnswer`): move `${files}` **before** `${history}` (6% -> ~72% cache hit, 1-line fix).
  2. `loop.js:104, 921` (`fileContext` & `workOn`): sort files alphabetically (not by volatile `bytes`), put unchanged files first, and key `seatSystem` on stable task scope without `task.feedback` (18% Builder / 4% Reviewer -> ~65–75% cache hit).
  3. `chatView.js:1093-1105` & `chats.js:66-85`: keep Chat `system` prompt immutable (put dynamic Brain delta on the newest user turn -> 8% to 65%/81% cache hit), evict history in chunks (to `0.65 * maxChars`), and strip old attached text files past 2 turns (`keepFilesIn = 2`).
  4. `helper.js:55-83`: keep Brain Helper `system` notes in deterministic alphabetical order.
  5. `actions.js:27-33` & `plan.js:147`: instruct Round 2+ Builder fixes to prefer `<rt-edit>` diffs (60–85% fewer output tokens) and clip `workerText` to `1,200` chars on Builder reviews.
  6. `chatTools.js:129, 138` & `mcp/protocol.js:125`: compact tool signatures (`-67%` schema tokens) and mask tool outputs older than 1 round (`-61.8%` total loop tokens).
  7. `orchestrationRun.js:456`: don't blindly re-send raw `attachments` to every downstream step.
- **`providers/openai.js:87, 99, 129, 172`:** Guard negative/NaN OpenRouter prices (`"-1"` -> `null`); fall back if a compat provider rejects `stream_options`; don't permanently blacklist vision on unrelated 400 errors; include `thinking.length` in fallback output token estimate.
- **`providers/index.js:322-328`:** Estimate/record input cost when stopped even if `partial` is empty, and save `thinking` in `putCached`.
- **`mcp/servers.js:104-124, 151, 187-193, 250`:** Restrict `looksLegacy()` to protocol/version errors (not 401/403/network/timeout); stream-parse SSE responses line-by-line instead of `await res.text()` (fixes Streamable HTTP hang); reject pending promises on `disconnect()`; don't insert `undefined` into `conn.pending` for notifications; reply to server `ping` requests.
- **`mcp/protocol.js:125`:** Don't slice `JSON.stringify(inputSchema)` mid-JSON (summarize properties cleanly).

#### P1-3. Workspace Action, Parsing & Concurrency Fixes (`src/lib/`)
- **`workspace/actions.js:39, 175-202`:** Parse `<rt-edit>` in document order inside `ANY_BLOCK` (so `<rt-file>` followed by `<rt-edit>` on the same file doesn't run backwards), and detect truncated `<rt-edit>`/`<rt-delete>`/`<rt-run>` tags.
- **`workspace/seats.js:125-134`:** Match `seatKey(s)` in `mentionedSeat` (so `@builder-2` / `@researcher-2` work).
- **`workspace/plan.js:76-99`:** Filter empty-title tasks *before* assigning `n: i + 1` and validating `uses`.
- **`workspace/loop.js:1036` + `projects.js:87` + `costs.js:61`:** Key `teamLogQueues` by `project.folder` string (not ephemeral `deps.files` object); serialize `saveProject()` per folder; route `resetUsage()` through `usageQueue`.
- **`lib/applog.js:97`:** Wrap `JSON.stringify(a)` in `try/catch` inside `console.error` hook.
- **`lib/chats.js:125`:** Null-guard `(m.content ?? "").toLowerCase()` in `searchChats`.
- **`lib/storage.js:42-49, 72`:** Cache open promise in `tauriStoreFor`; wrap browser `localStorage` `JSON.parse` in `try/catch`.
- **`lib/pictureStore.js:123-135`:** Reference-count or check other chats/comparisons before deleting shared picture files on disk.
- **`lib/today.js:13-18, 48-53`:** Move `if (run.status === "questions")` *before* the `!run?.plan` early return (`L48` makes `L53` unreachable); guard `isNaN` in `daysUntil()`.
- **`lib/brain/store.js:452-465`:** Wrap `undoApproval` in `oneAtATime`.

---

### P2 -- UI Memory Leaks, Performance & Dead Code Cleanup

- **`src/ui/teamBoard.js:31-42`:** Call `sweepBoards()` before attaching new boards and on `on("mode")` / `on("activeChat")` so detached `ResizeObserver`s don't leak.
- **`src/ui/canvas.js:49-51`:** Call `closeCanvas()` (running `unhook?.()` and `untrap?.()`) before creating a replacement canvas panel.
- **`src/ui/workspaceView.js` + `src/ui/brainAnnex.js:71-105, 149`:** Subscribe to `on("mode")` to call `stopOffice()`, `stopAnnex()`, and `boardObserver?.disconnect()` when leaving Projects; add a stale-request guard in `brainAnnex.js:drawMap()`.
- **`src/ui/focus.js:75-88`:** Store and `clearTimeout()` the `setTimeout(..., 0)` timer inside `close()` so synchronous closes never leak `document` mousedown listeners.
- **`src/ui/todayView.js:413-422`:** Add `pointercancel` listener in `startResize()`.
- **`src/ui/brainHelper.js:42, 72, 97-101`:** Throttle `drawLive()` markdown rendering with `requestAnimationFrame` (same pattern as `streamView.js`) and remove `"x".repeat(16000)` per keystroke.
- **`src/ui/chatView.js:86-87`:** Guard `on("settings", ...)` so hidden Chat doesn't rebuild the full DOM on unrelated settings saves.
- **`src/ui/topbar.js` + `src/lib/ticker.js`:** Remove dead topbar ticker DOM creation, 5 unattached listeners, 12 unused imports, and delete `src/lib/ticker.js` (plus dead ticker CSS in `app.css` / `team.css`) once owner approves cleanup.
- **`tests/brain-constellation.test.js:179`:** Fix silent-pass conditional assertion (`if ((await readNote("learnings.md")) === null) assert.match(...)`).

---

### P3 -- Visual Polish, `docs/next-time/` Issues, Agent Learning & 3D Print Studio (Get Mockup Sign-Off First)

See `MOCKUPS-MAJOR-CHANGES.md` (Section 0 + Mockups 1-5) before coding any of these:
1. **Brain Annex (`docs/next-time/2026-11-30-brain-annex-connections.md`, Mockup 2):** Add persistent faint seat-to-Core (`map.md`) tethers, hub spokes for unlinked annex notes, compact readable SVG node labels, click-to-open note in Brain, and a persistent 1-line `.annex-live` context strip (replacing the hidden `small: true` beam card so you always see what Builder/others are reading during a run). Keep `map.md` anchored even when starter-only.
2. **Office Visual Overhaul (`docs/next-time/2026-11-30-office-walk-facing.md` + Pixel Scan + Board Readability + Token Sparkline, Mockup 3):**
   - **Whiteboard & Blackboard readability:** Fix ~4-5.5px skewed text on both wall boards, raise `BOARD` clear of desk monitors, and add clean un-skewed click/hover reader popovers for both boards.
   - **Live Stock-Tracker Sparkline Graph:** Render a live green/amber token burn-rate sparkline in the empty right ~55% of the black token board (`BOARD x1=136..182`) plus a fuller burn chart inside the Blackboard popover (`tokenSparkline()` in `office.js`).
   - **13 pixel/z-order/overlap fixes (Dark & Light):** Angled whiteboard markers (`officeView.js:184`), readable wall clock (`r=4.2`, `L876`), clean shield center emblem (`L172`), laser sword stand clear of Desk 1 (`L948`), coat rack z-order/position fix (`L928`), couch towel off sitter's head (`office.js:87`), kitchen coffee steam/microwave/faucet alignment (`officeView.js:955-969`), non-overlapping name pills & `?`/`!` bubbles + `1 failing` pill placement, arcade cabinet night contrast + scanner eye (`L979, 1007`), copier shifted clear of TARDIS (`L946`), light-theme glare darkening (`L90-103`), and 4-direction walking (`"u"` facing + leg stride + `away` mask + guest in `fadeWalls`).
3. **Cross-Project Agent Learning Upgrades (Top Engineering Alignment):**
   - Include `learnings/` in `findReusableAssets()` (`seatBrain.js:179`).
   - Sort matched notes/assets by `date:` frontmatter descending before alphabetical (`context.js:149`, `seatBrain.js:188`) so newer verified facts automatically win over stale notes.
   - Add failure-to-lesson Reflexion capture: when a task passes after a Reviewer fix round (or fails), offer a 1-click suggestion to save the lesson to `learnings/` or `corrections.md`.
   - Add a free local Ollama `"Test my rules"` check button on the Train page (`trainView.js`) so users can verify their `me/agent-rules.md` rules actually work before spending money on a run.
4. **Failure Post-Mortem & Prompt Coach (`docs/next-time/2026-11-30-failure-review-prompt-tips.md`, Mockup 4):** Add `"Explain this failure"` button on stuck/failed/`needs-you` tasks (`workspaceView.js`) opening a project-linked Chat with standard model picker (Ollama -> DeepSeek fallback, through `canSpend`) + Roundtable capability constraints so rewritten prompts succeed on retry. Also add `plan.js:intakePrompt` rule against duplicate review-only tasks (`CLAUDE-HANDOFF.md` #10).
5. **3D Print Studio -- STL/G-Code Preview, CLI Slicing & Safe Printer Connect (Mockup 5):**
   - Phase A: Lightweight zero-dependency `.stl` + `.gcode` visual preview in the Preview tab (`src/ui/preview3d.js`) + 1-click `"Open in Slicer"` button.
   - Phase B: Allowlist `prusa-slicer-console` / `orca-slicer` behind strict `slicerArgsProblem()` + safe OpenSCAD PNG render flags (`--imgsize`, `--camera`, `--autocenter`, `--viewall`).
   - Phase C: Ready-made MCP presets for OctoPrint & Moonraker (Klipper) + mandatory physical-safety `printGate()` in `gates.js`.
6. **High-ROI Open-Source Harness Upgrades (Owner-Approved Additions, 2026-11-30):**
   - **Free zero-token pre-review syntax gate (`src/lib/workspace/loop.js`):** Before spending a Reviewer LLM call on `.js`/`.json`/`.html`/`.scad` writes, run a local 0-token parse/syntax check (`JSON.parse`, `new Function` / brace balance, basic HTML check). On syntax error, return exact line error straight to Builder for `$0.00`.
   - **Compact Project Outline Map (`src/lib/workspace/loop.js`):** Prepend a ~150-token file index (paths, byte sizes, top headings / exported function names) so seats know the full project layout without dumping truncated full files on every turn.
   - **Per-seat MCP tool scoping + one-click Web Search (`src/lib/mcp/servers.js`, `src/ui/toolsSettings.js`):** Allow scoping MCP servers by seat role (e.g., Researcher -> Tavily/Fetch web search, Builder -> OpenSCAD/Excel/Slicer, Reviewer -> read-only) so connecting multiple MCP servers doesn't burn 3k-6k schema tokens on every seat turn.
   - **Brain Health Lint ("Contradiction & Size Check", `src/ui/groom.js`, `src/lib/brain/store.js`):** Extend the free local Groomer + add a 1-click **"Check Brain health"** button on the Brain page to flag: (a) notes approaching the `20 KB` cutoff (`store.js:517`) before they silently vanish from prompts, (b) older dated notes superseded by newer ones, and (c) broken `[[wikilinks]]`.
   - **Checkpoint Forking ("Try Another Way", `src-tauri/src/project_fs.rs`, `src/ui/workspaceView.js`):** Add **"Branch from checkpoint"** using existing git-backed checkpoints so users can test a different model or prompt from a prior working point without losing their current project state.
   - **Post-P0 Live Cloud & Packaged Desktop Smoke Checks:** After P0-1/P0-2 land, run (1) one tiny **DeepSeek** live check strictly capped under `$0.005` (~`$0.002-$0.004`) to confirm live cloud SSE streaming, prefix-cache billing, and `pricing.js` accuracy; and (2) one packaged **Tauri desktop** check verifying DPAPI key unlock, real `rtpreview://` iframe, real `project_fs.rs` checkpoints, and `http://tauri.localhost` Origin-header stripping with Ollama.
7. **Repo cleanup (`REMOVABLE-FILES-AND-CLEANUP.md`):** Delete/archive superseded patch files, drafts, and old specs after owner confirms.

---

## 4. Verification Commands (Run After Applying Fixes)

```bash
cd A:/roundtable
npm test                                               # Must pass 100% (currently 650/650, includes zero-emoji check)
cargo test --manifest-path src-tauri/Cargo.toml        # Must pass 100% (currently 41/41 + 1 ignored)
npm run build                                          # Rebuilds dist/ (required before test:ui)
npm run test:ui                                        # Must pass 133/133 (or more after adding office/annex checks)
```
