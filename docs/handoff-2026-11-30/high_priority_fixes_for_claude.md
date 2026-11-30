# High Priority Fixes for Claude

> **Core Product Vision:** Roundtable is a **Universal Multi-Agent, Multi-Model AI Harness**. Multiple specialized AI agents (mixing paid cloud models and free local models like Ollama) collaborate like a real studio to accomplish *any* goal for a user—web apps, native desktop apps, games, 3D-printable STL/CAD models, research, or documents—while **minimizing wasted user tokens** and **minimizing interruptions to the user's flow**.
>
> Follow `CLAUDE.md`: agree on the plan before editing, keep changes readable, and keep RAM/CPU light on low-end Windows laptops.

---

## Recommended Build Order

1. **Phase 1 — Token Leaks & Stability (`loop.js`, `plan.js`, `actions.js`):** Plug the `notes/team-log.md` double-send, harden `<rt-file>`/`<rt-edit>`/`<rt-ask>` parsers, and fix `unknownOk` tracking first so you stop burning tokens while building Phases 2–4.
2. **Phase 2 — "Lifeline" Handoffs + Project-Scoped Brain (`loop.js`, `brain/context.js`):** Wire structured handoffs, Reviewer pass-through, the Lifeline Q&A rule (1 on paid, unlimited on local/Ollama), project-scoped Brain slices, and on-demand Brain pull tags. Run `npm test` and extend `tests/token-audit.test.js` right after.
3. **Phase 3 — Universal Harness, Home Tab & UI Polish (`CLAUDE-CODE-IMPROVEMENTS.md`):** Add Capability Packs / MCP bridges (STL/CAD, Games, Desktop Apps), split monoliths along seams you already touch, and apply the UI Designer + Home Tab upgrades.
4. **Phase 4 — Pixel Office Expansion (`CLAUDE-PIXEL-OFFICE-UPGRADE.md`):** Add the 6 diverse pixel people, realistic/maker props, 8 sci-fi Easter eggs, Lifeline/handoff/Brain animations, and the Low-Power Settings toggle (show a visual preview first per `CLAUDE.md`).

---

## 1. Fix Agent-to-Agent Handoffs & Add the "Lifeline" System (`src/lib/workspace/loop.js`, `src/lib/workspace/plan.js`)

Agents in a project run currently behave like isolated contractors who forget what the previous teammate decided. Static inspection of `loop.js` and `plan.js` shows **five root causes**:

- **Brittle `<handoff>` XML-only parsing (`plan.js:201–210`):** `takeHandoff()` only extracts text wrapped in literal `<handoff>...</handoff>` tags. If a model writes `**Handoff:**`, puts the tag inside a markdown code fence, or truncates near its output limit, `handoff` silently becomes `""` and nothing is passed on or logged to `notes/team-log.md`.
  - **Fix:** Add fallback parsing for markdown headings/labels (`## Handoff`, `**Note for teammates:**`) and unclosed `<handoff>` tags at the end of a truncated response. If a worker still omits a handoff, auto-generate a 1-line deterministic summary (files changed + first sentence of conclusion) so the chain never goes blank.
- **Upgrade to a structured "mental model" handoff:** Currently `handoff` is a single 700-character flat string (`plan.js:209`), and `project.run.results` truncates each prior task's `text` to 1,500 chars and only passes `task.uses` + `results.slice(-3)` (`loop.js:756, 899`).
  - **Fix:** Keep `<handoff>` lightweight and plain-markdown (so small/local models follow it reliably) with 4 crisp fields:
    - **Decided:** key architectural or design choices made
    - **Files touched:** exact paths created or edited
    - **Watch out / Open questions:** edge cases or assumptions for the next seat
    - **Next seat needs:** concrete handoff input for the downstream agent
- **Bring Reviewers into the handoff loop (`loop.js:1021–1060`, `plan.js:129–147`):** Reviewers currently do not receive the worker's `<handoff>` reasoning (only `workerText`), and Reviewers never leave a handoff note when a task passes with caveats.
  - **Fix:** Pass the worker's `<handoff>` into `reviewPrompt()` so the Reviewer understands *why* trade-offs were made, and allow the Reviewer to append an optional `"handoff"` string in its JSON verdict for downstream seats.
- **Implement the "Lifeline" Teammate Q&A Rule (`loop.js:791–818, 831`):** Currently `askTeammate` is blocked unless `project.allowAsk` is toggled on, `!agentMode`, `!task.asked`, AND a manual/plan link exists in `canTalk()`.
  - **Locked-In Rule (User Decision):**
    - Enable teammate Q&A by default for team projects, and allow any seat to ask the Lead or any upstream seat (`task.uses`) without requiring a manually drawn board line.
    - **Paid cloud models:** Each task gets **1 Lifeline (`<rt-ask>`)** to ask a teammate a focused question without wasting tokens. Label it **"Lifeline"** in the UI and Pixel Office.
    - **Free / local models (e.g., Ollama):** **Unlimited Lifelines** per task, protected by a quiet anti-loop guard (max 4–5 exchanges per task) so two local models can never loop forever.
- **Real-office visibility:** Persist the handoff chain in a clean `notes/handoffs.md` (or `project.run.handoffs[]`) and surface it as a collapsible "Desk Handoff" strip in Projects plus a live walking animation in the Pixel Office.

---

## 2. Project-Scoped Brain Connection (Obsidian + Claude Style)

In `src/lib/workspace/loop.js`, `systemWithBrain()` is **only called once—during `intake` for the Lead (`loop.js:291`)**. Every other call (`workOn`, `askTeammate`, `fixRound`, `finish`, and `messageSeat`) receives **zero Brain notes**.

- **Locked-In Rule — Project-Scoped Brain Context (`loop.js:835, 1033, 1114`):**
  - Every seat in a project automatically receives a **tight, project-scoped Brain slice** (e.g., 2,500–3,500 chars for workers, 1,500 chars for reviewers) built from:
    1. The project's pinned Brain brief (`${project}/README.md`)
    2. `corrections.md` (so agents never repeat mistakes the user already corrected)
    3. User preference notes relevant to the project domain (e.g., `me/3d-printer.md` for STL/CAD projects, `me/coding-style.md` for code projects, `me/writing-voice.md` for writing)
    4. Top keyword/linked notes matching the current task title + checks
- **Add on-demand Brain pull tags (Obsidian-style active vault access without prompt bloat):**
  - Let *any* seat emit two lightweight, read-only tags (no MCP required):
    - `<rt-brain-search query="..."/>` — returns top 5 matching Brain note titles + 1-line headings (minimal tokens).
    - `<rt-brain-read path="folder/note.md"/>` — fetches that specific Brain note (capped at `PER_NOTE_CHARS`).
  - Resolve `[[wikilinks]]` 1-hop deep (reusing `findLinks()` in `src/lib/brain/context.js:94`), and encourage agents to write `[[note-name]]` references in their handoffs so Brain's graph view links project decisions back to vault notes.
- **Mid-run Brain capture (not just at `finish`):**
  - Allow the Researcher and Lead to emit `<brain-suggest>` during a run (still queued for user approval—never auto-written and never interrupting the run) when they discover reusable preferences, hardware specs, or decisions.

---

## 3. Token Waste Audit & Low-Disruption Guardrails

Static audit of `loop.js`, `plan.js`, and `src/lib/brain/context.js` uncovered **five active token leaks** to fix immediately:

1. **Double-sending every handoff note (`loop.js:758–777` + `loop.js:904` + `loop.js:89`):**
   - `addToTeamLog()` writes every handoff into `notes/team-log.md`. `fileContext()` treats all `notes/*` as `own(path) === true`, injecting `notes/team-log.md` into `${files}` on every prompt—while `workPrompt()` *also* injects the exact same handoff strings under `Notes from your teammates:`.
   - **Fix:** Exclude `notes/team-log.md` from `fileContext()` whenever `workPrompt()` injects filtered `handoffs` (50% immediate savings on handoff tokens).
2. **`askTeammate` (Lifeline) doubles the worker's entire input prompt (`loop.js:851–865`):**
   - When a seat emits `<rt-ask>`, Roundtable sends the full `prompt` on call #1, asks the teammate, and then concatenates the entire `prompt` again into a brand-new single user message on call #2.
   - **Fix:** Send call #2 as a multi-turn `messages` array (`[user: prompt, assistant: askText, user: teammateAnswer]`) so provider prompt caching (Anthropic, OpenAI, DeepSeek) hits cache-read discounts on call #2.
3. **`fileContext()` injects ALL `notes/*` on every call (`loop.js:89`):**
   - As projects reach 5–10 tasks, `notes/task-1.md` through `notes/task-8.md` all match `path.startsWith("notes/")` and crowd out actual source/project files.
   - **Fix:** Only auto-pin `notes/task-N.md` when `N` is in `task.uses` or the immediately preceding task. List older task notes by filename only unless requested.
4. **`messageSeat()` breaks prompt-cache ordering (`loop.js:1110–1113`):**
   - Quick `@Builder` follow-ups load up to 8 messages (4,800 chars) + full `BUILDER_BUDGET` of files, with `files` placed at the *end* (breaking static prefix caching).
   - **Fix:** Place the static prefix (`Project`, `Goal`, `files`) *before* dynamic conversation (`recent`, `text`), and skip unrelated files on tiny follow-ups.
5. **`brain/context.js` `pickNotes()` loads all of `me/` unconditionally (`context.js:61–70`):**
   - Every Brain-enabled call pays for every file in `me/` (up to `BUDGET_CHARS = 6000`), even when personal notes are irrelevant to a technical task.
   - **Fix:** Add a `scope` / `mode` hint (`"chat" | "code" | "cad" | "game" | "research"`) to `pickNotes()` so it pulls only project-relevant preference files from `me/`, plus the project brief and `corrections.md`.

### File Write Safety Without Disrupting Flow (Locked-In Decision for `FIX-LIST.md` A3)
- **Default:** Keep fast, hands-off file writes backed by automatic checkpoints (`project_fs.rs`) so non-technical users don't suffer approval-popup fatigue.
- **Safety UX:** Surface a prominent one-click **"Undo last step"** button right in the Project header so users can roll back any bad write instantly.
- **Power-User Option:** Add an opt-in **"Review file writes before saving"** toggle in Project settings (wired to `project.askWrites` in `loop.js:959`) with a clean diff preview drawer for sensitive folders.

---

## 4. Major Risks & Local Test Checklist

Run these locally before and after each phase:
1. `npm test` — runs all 54 unit test suites (`tests/token-audit.test.js`, `tests/workspace.test.js`, `tests/office.test.js`, `tests/pixelPerson.test.js`, etc.).
2. `npm run test:ui` — runs `scripts/ui-smoke.mjs`.
3. `cargo test --manifest-path src-tauri/Cargo.toml` — verifies `project_fs.rs`, `brain.rs`, `mcp.rs`, `secrets.rs`.

### High-Risk Bugs Found in Static Review
- **Partial-file truncation + `<rt-edit>` mismatch (`loop.js:107–113, 943–951`):** `applyActions()` allows `<rt-edit>` on unshown/truncated files (`loop.js:947`). If a model guesses a `<find>` block from truncated context and hits the wrong occurrence, it can corrupt the file silently. Require either exact unique match + full-line boundary check or a quick file read first.
- **Concurrent write race on `notes/team-log.md` (`loop.js:910–918`):** `addToTeamLog()` does a read-modify-write with an empty `catch {}`. During parallel `compareBuilders`, simultaneous writes can clobber each other—serialize writes through a tiny in-memory queue.
- **Regex & attribute edge cases (`actions.js:36, 116`, `plan.js:202`):**
  - `ASK` in `plan.js:202` only matches double quotes (`to="..."`), silently failing on single quotes (`to='Researcher'`).
  - `ANY_BLOCK` in `actions.js:36` uses lazy `[\s\S]*?<\/rt-file>`, which truncates and corrupts writes whenever a file's own content mentions `</rt-file>` (e.g., docs or tests for Roundtable itself).
- **Unknown model pricing bypass (`loop.js:148–154`):** `run.unknownOk` is a single boolean; once approved for one unknown-price model, it suppresses warnings for *different* unknown-price models later in the run. Track approved models in a `Set` of `modelId`s instead.