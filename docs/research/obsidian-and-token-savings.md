# Research: Obsidian & Open-Source Token-Saving, Project-Saving & Brain Connection Patterns

Prepared 2026-11-30 for Roundtable (modest Windows hardware, local-first plain Markdown, zero unapproved dependencies, no telemetry). Every gap below was verified directly against the Roundtable codebase.

---

## 1. Already Built in Roundtable (do not duplicate)

- **Prompt caching foundations:** `src/lib/providers/claude.js` (`withCacheMarks` on `system >= 2000` chars and last message when `messages.length >= 3`), `deepseek.js` and `openai.js` parse `cacheReadTokens`, `loop.js` sorts `fileContext` A-Z with static prefix first, `helper.js` sorts notes deterministically, `seatBrain.js` keeps `BRAIN_LEARN_HOW` steady.
- **Scoped budgets & free gates:** `context.js` (`BUDGET_CHARS = 6000`, `meNoteFits`, `isStarterOnly`, tail-keeping `shortenNote`), `seatBrain.js` (`SEAT_BRAIN_BUDGET = 4000`, on-demand `<rt-brain-search>` / `<rt-brain-read>`), `outline.js` (600-char project outline), `syntaxGate.js` ($0 syntax check before paid Reviewer), `<rt-edit>` on fix rounds.
- **Crash-safe persistence:** Atomic `.roundtable/project.json` writes (`project_fs.rs`), per-folder JS save queue (`projects.js`), `resumeState()` + `task.reviewPending` / `task.askReply` / `task.lookedUp`, 40 rolling checkpoints + `branch.js` ("Try another way"), 30 Brain note versions, Recycle Bin deletes, zero-dep ZIP export.
- **Brain graph & health:** Plain Markdown in `Documents\Round Table Brain`, UTF-8 strict, external-edit guard (`expect`), secret scanner, `private/` blocking, 2D Constellation + 3D map, `health.js` lint checks, opt-in local Ollama embeddings (`meaning.js`), `/command` skills.

---

## 2. Quick High-ROI Wins (within current scope, zero new dependencies)

### A. Token-Saving Wins
1. **Multi-block Claude prompt caching in Workspace & Chat (biggest immediate cost win)**
   - **Finding:** `src/ui/workspaceView.js:1562` sends Workspace calls as a single user message (`messages: [{ role: "user", content: prompt }]`), so `claude.js:132` (`if (messages.length < 3)`) never puts a `cache_control` breakpoint on the 24-60 KB project file block (even across immediate follow-ups, teammate asks, Brain lookups, and fix rounds). In Chat, `context.js:brainBlock()` merges static notes (`map.md`, rules, `me/`, pinned brief) and per-question matched notes into one string, busting the cache every turn.
   - **Pattern (Obsidian / Anthropic context engineering):** Split `system` into `[staticBlock (cached), dynamicTurnNotes]` and Workspace `user` content into `[staticProjectFiles (cached when >= 4096 chars), dynamicTaskAndFeedback]`. Saves up to ~90% input tokens on Claude follow-ups and fix rounds.
2. **Obsidian YAML frontmatter parser + metadata-only Brain index (also fixes two real bugs)**
   - **Real bugs verified:**
     - `src/lib/workspace/seatBrain.js:212` (`searchNotes`) takes the first non-empty line as preview, which is literally `"---"` for every note with YAML frontmatter (including notes `seatBrain.js` itself creates).
     - `src/lib/brain/store.js:509` (`isPrivateNote`) only checks the first 5 lines, so `private: true` on line 6+ of Obsidian-style YAML frontmatter is missed.
   - **Pattern:** Add one pure ~45-line `src/lib/brain/frontmatter.js` parsing `date`, `tags`, `aliases`, `summary`/`description`, `private`, `status` + first heading. Use it to fix both bugs, weight `tags:`/`aliases:` in `pickNotes()` and `findReusableAssets()`, and send a compact metadata-only catalog (`path [tags] - summary`, ~15-25 tokens/note) instead of full bodies until a seat requests `<rt-brain-read>`.
3. **Diff-highlighted Reviewer round 2+ (`src/lib/workspace/loop.js`)**
   - Append a short `Changes since last review` diff (reusing `diffLines` from `src/lib/brain/queue.js` against the pre-edit checkpoint) at the end of `reviewPrompt` on fix rounds. Keeps the static file prefix cacheable while reducing "missed the fix" loops.
4. **Richer `outline.js` + on-demand `<rt-read>`**
   - Expand `outline.js` (`OUTLINE_CHARS` 600 -> ~1500, skip YAML frontmatter, add `.csv` headers/row count, `.json` top-level keys, `.sql` tables, `.rs` `pub fn`/`struct`) and let seats fetch unmentioned files on demand via `<rt-read path="..."/>` (same pattern as `<rt-brain-read>`), allowing `OTHERS_BUDGET` to drop from 8,000 to ~3,000 chars.
5. **Selective MCP tool schema trimming (`src/ui/chatTools.js`)**
   - Filter MCP tool definitions by project kind or query keywords when multiple servers are active so idle tool schemas don't burn 2k-5k input tokens per turn.

### B. Obsidian-Style Brain Connection Wins
6. **Fix Obsidian `[[note|alias]]` and `[[note#heading]]` in `src/lib/brain/mapLayout.js:120`**
   - **Real bug verified:** `health.js:36-37` strips code blocks, `#heading`, and `|alias` from `[[wikilinks]]`, but `mapLayout.js:120` uses raw `/\[\[([^\]]+)\]\]/`. Sharing one link-parsing helper fixes both the Brain graph and 1-hop context retrieval.
7. **Bidirectional 1-hop retrieval (`src/lib/brain/context.js:187-191`)**
   - Currently `pickNotes` only follows outgoing links (`matched.has(from)`). Because `seatBrain.js` writes `Related: [[projects/foo/README]]` inside new `learnings/` and `assets/` notes, querying `foo` never pulls those learnings in via 1-hop. Including backlinks (excluding `map.md`/`changelog.md`, keeping `MAX_LINKED = 3`) makes saved learnings surface automatically.
8. **Backlinks & Outgoing Links strip in Brain Note view (`src/ui/brainView.js`)**
   - `brainView.js` already calls `findLinks()`. Add a quiet collapsible bar (`Links to (M) · Linked from (N)`) with clickable note chips for instant Obsidian-style navigation.
9. **1-hop "Local graph" toggle on Constellation / 3D map**
   - Filter the map to the open note + its immediate neighbors (faster on low-end PCs, clearer at 100+ notes).

### C. Project-Saving Wins
10. **Atomic writes for Brain notes & project files (`src-tauri/src/brain.rs:173`, `project_fs.rs:257`)**
    - Share one atomic `.tmp` + `rename` helper (with brief Windows sharing-violation retry) so Brain notes and project files can't truncate on crash or OneDrive/antivirus locks.
11. **Zero-token Project -> Brain `progress.md` / `.roundtable/HANDOFF.md` snapshot**
    - Deterministically write a compact Markdown run snapshot (done checks `[x]`/`[ ]`, files made, `<handoff>` bullets, `[[links]]`) on run finish/pause without spending AI tokens.

---

## 3. Bigger Ideas for `ROADMAP.md` (need owner OK first)

1. **"Use an existing Obsidian vault" / Custom Brain folder (non-invasive mode):** optional pointer to an Obsidian vault or subfolder, disk-cached metadata index (`brain-index.json` keyed by `mtime+size`) so 2,000+ notes stay instant, preserve LF vs CRLF line endings for git-synced vaults, and an "Open in Obsidian" (`obsidian://`) action alongside Notepad.
2. **Raw vs. Compiled Wiki layer (`raw/`):** never auto-inject `raw/` files into prompts; offer an opt-in local-first "Distill into Brain note" button that writes a compact wikilinked summary with `source: [[raw/...]]`.
3. **DAG-aware resumable runs:** use `task.uses` in `loop.js` to allow "Re-run from Task N" (skipping unrelated passed tasks) and optional parallel cloud tasks while keeping local Ollama serial.
4. **Portable Project Bundle:** optional "Include Brain notes & handoff" checkbox on `Export as zip` for Windows <-> MacBook transfer.
5. **Conversation branching & rolling Simple-mode summary:** parent-ID chat branches plus an opt-in local summary for long Simple-mode project chats instead of hard-dropping turns past 12k chars.
