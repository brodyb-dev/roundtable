# Rework plan: Round Table becomes an agent workspace with a second brain

Source brief: `Downloads\ROUND_TABLE_REWORK.md` (owner, 2026-11-25).
Status: **Phase 1 done (2026-11-25, v0.99.9).** The owner answered D1–D4 on 2026-11-25 (section 5). Reviewer passes done; fixes folded in.

---

## Visual direction (owner's reference images, 2026-11-25)

The owner shared four screenshots with the original request (`Downloads\IMG_5181.PNG` to `IMG_5184.PNG`, not copied into the repo because they show other companies' pages). They show the look and feel the brief's text doesn't. Each feature below is built in our own style; nothing is copied.

| Image | What we take from it | Where it lands |
|---|---|---|
| **Agent crew cards with live cursors** (IMG_5182) | Each seat is a card: colored icon, name, ROLE in small caps, its current task in one line, and a thin progress bar in its color. While agents work, small colored name tags ("Builder", "Reviewer / 2") sit on the exact file, line or part of the preview they're touching. Panels have a numbered strip header ("01 PLAN", "02 FILES") with a status on the right ("WORKING", "READY"). | Phase 3: seat cards (left column, or a row above the composer when narrow). Phase 4: name tags in the Files viewer and the Preview tab. Phase 6: numbered panel headers. |
| **Agent loops and graphs diagram** (IMG_5183) | The run is a graph: the Lead routes work, independent tasks fan out in parallel and rejoin at a join step, and the Builder/Reviewer pair is a loop with a visible round count ("round 2 of 3"). A human approval step sits in the flow. | Phase 3: a "Run map" view of the current run, reusing the v0.99.8 board code (nodes, lines, blue line into whoever is working, dashed review loop). |
| **Clean editorial list** (IMG_5184) | Large, calm type, thin rules between rows, a right arrow on each row, no boxes or shadows. | Phase 6: Projects list, History list, Brain file list and Settings rows, in both themes. This is how the light theme should feel. |
| **Dark "mission control" dashboard** (IMG_5181) | The brain as a live map: notes and files drawn as dots linked by lines, colored by folder, with the active file highlighted. Numbered panels with a stats strip on top (counts, "READY"/"CLONING 93%"). A skill file shown with its header. A pipeline checklist with a count ("pipeline 0/6"). A terminal-style log ("recv ui/overview.css 10.2 KB"). The idea "your next project should never start from an empty chat". | Phase 2: Brain page gets a **Map** view (SVG, lazy-loaded, capped node count for slow PCs) next to the tree, and skills show their header. Phase 3: Plan tab as a pipeline checklist with "3/6". Phase 5: the thinking log in this terminal style. Phase 4: templates so no project starts empty. |

**Keeping it simple for first-time users:** the dense dashboard look is for the Brain map, the Run map and the log drawer, which people open when they want detail. The main Workspace stays calm: crew cards, the conversation and the plan checklist. Motion (cursor tags, progress bars) follows "reduce motion", and every panel works with Large text.

**Mockup approved (2026-11-25):** https://claude.ai/artifact/FbFWyvxx8NiL2mpyQz3J8Z (Workspace, Brain, Projects). The owner said "I really like where we are going here". Defaults kept unless the owner says otherwise: crew cards in the left column (a row above the composer on narrow windows), the log drawer closed by default (the brief's rule; the mockup shows it open only for review), and the light theme in the clean list style of the Projects screen.

**Before Phase 3, a clickable mockup** of the Workspace (crew cards, conversation, Plan/Files/Preview, the log drawer) and the Brain map goes to the owner for approval, per the project's "show a mockup first" rule.

---

## 0. What the repo really is (it differs from the brief)

The brief describes the old AI Hub (a Python server with a `hub/` package, browser UI). This repo, `A:\roundtable`, is **Tauri v2 + Vite + plain JavaScript** with a small Rust side. The owner confirmed on 2026-11-25: **rework this repo and keep its stack.** Everything below is written for Tauri + JS.

Things the brief calls "existing" that this repo does **not** have yet. They are new work, not "keep":

| Brief says | Repo today | Plan |
|---|---|---|
| Keys encrypted with DPAPI | `api-keys.json` in app data, **plain text** (README says so) | Add encryption in Phase 1 (D3: `windows-sys`) |
| Light / dim / dark themes | `system`, `light`, `dark` | Add **Dim** in Phase 6 |
| 24-color two-tone palette | 6 agent accents (`src/lib/agentLook.js`), each with a light-theme shade | Grow it to 24 two-tone seat colors in Phase 3 |
| Custom ON/OFF toggle | Plain switches in Settings | Make one shared toggle component in Phase 6 and use it everywhere |
| Settings > Troubleshooting tools | None | Add in Phase 5 (off by default) |
| "Behind-the-scenes log" | None | Build it as the Troubleshooting tab of the log drawer (Phase 5) |
| Fake `claude`/`codex` test scripts | None in `tests/` | Add in Phase 3 (`tests/fakes/`) |
| No emojis | Medal emojis in `src/ui/rankPicker.js`; pencil (U+270E), ellipsis, double-angle and chevron glyphs used as icons in places | Removed in Phase 1 and Phase 6; the emoji scan runs in every phase |
| Diagnostic tools behind Troubleshooting | Scattered: Settings > Experiments (cache, symbols, token meter, insights), the RAM readout, Ollama start/stop details | Phase 1 lists every one; Phase 5 moves them behind Troubleshooting tools |

**Assumed (tell me if wrong):** the app keeps the name **Roundtable** and the app id `com.brucietheg.roundtable`. Changing the id would hide every user's saved data, and changing the product name moves the install folder and shortcuts. "Round Table" in the brief is treated as the same app.

Baseline on 2026-11-25: **325 JS tests pass** (`npm test`), plus 9 Rust tests.

---

## 1. Removals

### 1a. Remove (the brief says so)

| What | Files | Data kept? |
|---|---|---|
| Blind test screen, A/B/C shuffle, reveal, medals | `src/ui/blindView.js`, `src/ui/rankPicker.js`, the Blind tab and Ctrl+3 in `src/ui/topbar.js` / `shortcuts.js` | `votes` store untouched; `settings.blindModelIds` stays in saved settings, just no longer read |
| Settings > "Clear votes" button and its scoreboard wording | `src/ui/settings.js` (around lines 571–593) | Removed so it can't wipe data the user can no longer see |
| Scoreboard, points, win rates | `src/ui/scoreboard.js`, `src/lib/votes.js` (scoring parts), `scoreboard` mode in `main.js` / `state.js` | `votes` untouched |
| "Pick the best" per category and wins by question type | `src/ui/pickBest.js`, `src/lib/winners.js` (UI use), the Usage "who does best" tables | Picks live inside the `votes` store, which stays untouched |
| Approval-rating charts | `approvalScore` in `src/lib/reviews.js`, the review charts in `src/ui/usage.js`, `src/lib/donut.js` if only used there | `reviews` untouched |
| Accept / Rework / Reject | **Kept** as a quiet button row on answers; a click now offers a brain note (Phase 2), not a score | Same store |

Code that only exists for the removed screens is deleted. The stores stay listed in `KEYS` in `src/lib/storage.js` so the data is never dropped, and a test checks that.

### 1b. Looks like "compare and score" (D1, owner chose: keep as second opinions)

| Feature | Files | Decision |
|---|---|---|
| **Compare** (2–6 answers side by side, saved comparisons) | `compareView.js`, `columns.js`, `lineup.js`, `items.js` | Keep, but as a **"Get second opinions"** action on a message, not a top-level tab. Saved comparisons still open from History. |
| **"Where do they disagree?"** | `disagree.js`, `disagreePanel.js` | Keep inside second opinions. It's a check, not a ranking. |
| **Combine answers** | `combine.js`, `combineCard.js` | Keep inside second opinions. |
| **Discussion** (AIs take turns, 1–5 rounds) | `discussion.js` | Keep. It fits "work together". Reachable from a message's menu. |
| **Question types** for "which AI is best at what" | `categories.js` | Keep the type on usage records (CSV uses it); remove the "best at" view. |
| **Insights** experiment (a sidebar list of tips) | `sidebar.js` `renderInsights`, `insights` store | Fold into the brain: existing insights go into `learnings.md` (Phase 2), then remove the panel. |
| **Judge model** setting | `settings.judgeModelId` | Keep for the disagreement check. |
| **Spend ticker** (top right) | `ticker.js`, `topbar.js` | Keep (cost tracking is a standing rule). |

---

## 2. New layout (files and modules)

Existing code is reused wherever it fits. New modules are kept small and pure where possible, so they can be tested in Node like the rest.

```
src/
  lib/
    brain/
      paths.js          # where the brain lives, safe relative paths only
      map.js            # read map.md first, pick which other files a task needs
      queue.js          # proposed changes: add, approve, edit, reject (pure)
      secrets.js        # block anything that looks like a key or password
      changelog.js      # append "what, which seat, when, approved by"
      migrate.js        # Notes, insights, saved prompts -> brain files (once)
      skills.js         # skills/*.md <-> /slash commands
    workspace/
      projects.js       # project list, templates, project.json
      seats.js          # seats, roles, badges, suggested seating
      plan.js           # the plan: tasks, done checks, status (pure)
      loop.js           # intake -> route -> build/review (capped) -> finish
      gates.js          # what needs approval, and the approval queue (pure)
      tools.js          # tool definitions for API AIs + dispatcher
      toolLoop.js       # the tool-calling loop (any provider)
      checkpoints.js    # front end for snapshots / undo / timeline
      costGuard.js      # estimate before a run, running total, pause at limit
      templates/        # Website, Python script, Data analysis, Small game, Document, Blank
    log/
      events.js         # typed log lines: Thinking, Tool, Brain, Handoff, Review, Waiting, Error
      buffer.js         # capped ring buffer per seat (cheap when the drawer is closed)
    providers/          # existing; claude.js and openai.js gain tool calling
    orchestrator.js     # existing; its plan/verdict/cost helpers are reused by loop.js
  ui/
    nav.js              # the 5 places
    workspaceView.js    # left: projects + table; center: conversation; right: project panel
    seatList.js
    projectPanel.js     # Plan | Files | Preview tabs
    fileViewer.js       # read-only view + diff
    approvalCard.js     # Approve / Reject with "what will happen"
    brainView.js        # tree, editor, review queue, changelog, search
    logDrawer.js        # bottom drawer, tabs per seat, filter, search, copy/save
    statusStrip.js      # one line per working seat above the composer
    onboarding.js       # 3-step first run (replaces most of wizard.js)
    toggle.js           # the one ON/OFF switch
src-tauri/src/
  project_fs.rs         # list/read/write/search/delete INSIDE a project folder only
  run_cmd.rs            # run a command in the project folder (no shell), stream output, stop
  snapshots.rs          # checkpoints: built-in file snapshots in app data (D2)
  secrets.rs            # key encryption: DPAPI via windows-sys (D3)
  preview.rs            # custom protocol that serves a project's files to the Preview tab
  cli.rs                # existing; gains an "agent mode" per tool, files only (D4)
```

Screens that go away as top-level places: Chat (becomes the Workspace conversation), Compare, Blind test, Scoreboard, Notes (becomes Brain), Usage (moves into Settings), Agents (folded into the Workspace table and Settings > Roles).

**Navigation (max 5):** Workspace · Projects · Brain · History · Settings.

### Where things live on disk

| What | Where |
|---|---|
| Projects | `Documents\Round Table Projects\<name>\` (real folders the user can open) |
| Project's hidden data | `<project>\.roundtable\project.json` (plan, seats, run state). Snapshots are **not** kept inside the project (D2): they go to `%APPDATA%\com.brucietheg.roundtable\checkpoints\<project id>\`. |
| Brain | `Documents\Round Table Brain\`, a separate folder from the projects so a project named "brain" can't clash. The user can open it in Notepad. Lazy-loaded. |
| Settings, chats, usage | unchanged (`%APPDATA%\com.brucietheg.roundtable\`) |
| Keys | unchanged file, encrypted (D3) |

The folder names use "Round Table" as the brief asks, while the app keeps the name "Roundtable". Moving either folder later would need a migration, so the paths are saved in settings, and the code never builds them by hand.

**Safety rule for every file tool (new; `cli.rs` has no such check today, it uses an empty temp folder instead):** Rust resolves the full path, rejects anything outside the project root (including `..`, links pointing out and other drives), and JS can't pass a program name or shell text.

**Network:** "Read a web page", GitHub push and any Rust-side request skip the HTTP allow-list in `src-tauri/capabilities/default.json`. Each one is therefore a gate in the UI, and the Rust command accepts only `https://` addresses.

---

## 3. Data migrations (nothing is deleted)

Each migration runs once, is marked in settings (like `agentsAdded` today), and is tested with a copy of old data.

Every key in `KEYS` (`src/lib/storage.js:16`) is listed here.

| Old | New | How |
|---|---|---|
| `chats` / `chat:<id>` | Unchanged. Shown in History; a chat can be "moved into a project", which only links it. | No change to the stored data |
| `compares` / `compare:<id>` | Unchanged. Saved second opinions open from History. | None |
| `costs`, `planUsage` | Unchanged. Usage moves into Settings. | None |
| `cache` (answer cache experiment) | Unchanged. Moves behind Troubleshooting tools. | None |
| `discussionPrefs` | Unchanged. | None |
| Picture files (`pictures\`) | Unchanged. | None |
| `personas` (agents) | Roles. Manager → **Lead**, Reviewer Agent → **Reviewer**, Research Agent → **Researcher**, a new **Builder** is added. Other agents stay as custom roles. | `personas` keeps every field; a `role` field is added. The old ids are kept so old Team chats still open. |
| `notes` | `brain/me/notes.md` (one dated section per note). Notes about an AI's strengths go to `learnings.md`. | Copy, keep the old store |
| `insights` | `brain/learnings.md` | Copy, keep the old store |
| `prompts` (saved prompts) | `brain/skills/<name>.md`, each one a `/name` command | Copy; names made safe and unique |
| `votes` (blind votes and picks), `reviews` | Not shown. Stores kept. | None |
| `apiKeys` | Encrypted in place (D3). The plain file is replaced only after the encrypted copy has been read back and checked. | One-time. The plain-text backup is deleted after the next successful start, because keeping a plain copy would defeat the encryption. This is the one deletion in the plan, and it's tested. **Downgrade warning:** older builds can't read encrypted keys; the user would have to paste them again. |
| `settings` | Every old field kept, including ones no longer read (`blindModelIds`, `compareModelIds`, `experiments`). `theme` gains `"dim"`. | Default theme stays `"system"` |
| Team chats (v0.99–0.99.8) | Open read-only as boards in History | Old board code kept for viewing; no new runs from it |

---

## 4. Phases and done checks

Each phase ends with a working app, all tests passing, an emoji scan, a reviewer pass, and a commit. Install and push only when the owner asks.

### Phase 1: Removals and migrations
- Remove section 1a. Move Compare, Disagree, Combine and Discussion off the top bar into a "Get second opinions" action (D1).
- Key encryption (D3, `windows-sys` with the cryptography feature only) with migration and a backup.
- Role migration (personas → roles) and the empty brain folder with `map.md`.
- List every diagnostic tool that will move behind Troubleshooting tools.

Done checks:
1. Blind test, Scoreboard, "Pick the best" and "Clear votes" can't be reached anywhere (UI search plus a test).
2. Opening an old profile (fixture with every `KEYS` store, including votes, reviews, notes, prompts, compares, costs and keys) loses no data: every old store and settings field is still there afterwards.
3. Keys still work after migration, `api-keys.json` no longer contains the key text, and the plain backup is gone after the second start (test).
4. The emoji scan (Unicode emoji and pictograph ranges) finds nothing in `src/`, `docs/` or `README.md`.
5. All existing tests pass (minus tests for removed screens, which are deleted with them).

**Phase 1 result: what moves behind Troubleshooting tools (Phase 5).** These are the diagnostic and testing parts the app has today:
- Settings > Experiments: Answer cache, Symbol shortcuts, Token meter (Key insights moves to the brain in Phase 2).
- Settings > Pricing: editing prices by hand (`priceOverrides`); the prices themselves stay visible.
- Settings > Models: "Let it think first" per model, and Ollama's keep-alive setting.
- The raw "served by" detail and the stats line under each answer (time, tokens).

**Phase 1 notes (2026-11-25):**
- Agent names aren't changed yet (Manager still says Manager). The renames (Manager to Lead, Reviewer Agent to Reviewer, Research Agent to Researcher) come with the Workspace screen in Phase 3, so the old board and the new names never appear side by side. Roles are stored now, and the Builder was added.
- Leftover CSS for the removed screens, and old Blind test branches still inside shared code (`columns.js`, `lineup.js`, `composer.js`, `thinking.js`, `chats.js`, `ram.js`), are cleaned up in Phase 6.
- Reviewer pass (2026-11-25): no must-fix. Should-fixes done: keys are never lost when locking fails (load and save fall back to plain and retry), a failed key save shows a message, newer plain keys from an older build are kept, the Builder isn't Active until Phase 3, an old-profile test, and the emoji scan now covers docs/, README, ROADMAP and CLAUDE.md.

### Phase 2: The brain and its page
- Brain folder, `map.md`, the review queue (Approve / Edit / Reject with a small diff), `changelog.md`, secret scan, skills as `/commands`, "Save this as a rule?" after a correction, brain chips on answers.
- Brain page: tree, simple editor, queue, changelog, search.
- Migrate notes, insights and prompts.

Done checks:
1. An agent's proposed change never reaches a file until Approve is clicked (test).
2. A proposal containing a key-shaped string is blocked with a plain message (test).
3. Every approved change adds one line to `changelog.md` with seat, date and approver (test).
4. Saved prompts work as `/name` in the composer.
5. A brain file saved in Notepad with CRLF line endings and a UTF-8 BOM reads back with the same text, and the app's writes keep CRLF (round-trip test).
6. An answer that used a brain file shows a chip naming it, and clicking the chip opens that file on the Brain page.

**Phase 2 notes (2026-11-25):**
- Owner asks, added to Phase 2: (a) **"What it saw"** under every answer and on Team cards: a bar of what that AI was sent (agent instructions, Brain notes, earlier chat, task, files, pictures, your message) with rough token counts, plus a chip per Brain note; a chip opens the Brain map with those notes lit up. (b) **Show the data, no "More" clicks**: "What it saw" is always open, and the Usage page shows every section at once (the "More data" button is gone). (c) **Every Brain folder easy to check and edit**: the note list is a folder tree; each folder has Open (File Explorer) and + (new note in it); notes open in the editor or Notepad. (d) **Project kinds in the Brain**: Website, Python script, Data analysis, Map or GIS project, Small game, Document or report, Blank. "New project" makes `projects/<name>/README.md` (kind, goal, done checks), `decisions.md` and `progress.md`. The real project files (code, preview, export) are Phase 4, using the same kinds.
- Notes are sent with Chat answers and Team steps (map.md, me/, corrections.md, and up to 3 notes matching the question; about 1,500 tokens at most). The Brain page has a switch to turn this off.
- The old Notes page became the Brain page. The Key insights panel is gone: the pin shortcut now adds to learnings.md. Saved prompts became skills (`/commands`); the bookmark button lists and saves skills. Old notes, insights and prompts were copied in once; their stores are kept.
- "Save to Brain" (answer menu, and a button on Team answers) and "Save this as a rule?" (after Rework) only add proposals to the review queue.
- **3D Brain map (2026-11-26, owner liked the 3D mockup):** the Map view is now 3D | Flat | Note, with 3D first. It is drawn on a plain canvas (`src/ui/brainMap3d.js`, layout and camera math in `src/lib/brain/mapLayout3d.js`), with no new dependency. It redraws only while something moves, "Slow spin" is off by default, and it stops when you leave the page. Flat (SVG) stays for keyboard and screen-reader use. Commits 36e7d7c and 1011694 plus a small fix commit; two reviewer passes. Open, low priority: dots do not grow with text size; with a draft open the 3D map refuses to switch notes while the list asks "Leave without saving?" (make these match later); the mouse wheel always zooms the map. README and ROADMAP still need a line when this ships.

**Phases 3 and 4 notes (2026-11-26):** built together at the owner's request ("Implement phase 3 and 4"), plus a Brain helper. Commits 27074d0, 308e5f5, 15e4ad5, a68b5c0 and the reviewer-fix commit after them. Differences from the plan, on purpose:
- **Text blocks instead of each service's tool-calling API.** AIs change files with `<rt-file path>`, `<rt-delete/>` and `<rt-run>` blocks (`src/lib/workspace/actions.js`), so every model works, local ones included, with no new code per provider. Costs: whole-file rewrites (more tokens), no read tool (the Builder sees about 24,000 characters of the project; files it wasn't shown can't be replaced), and an example block quoted in an answer would be carried out (still checkpointed and gated). Small local models (under about 7B) are "Chat only: can't change files".
- **No parallel tasks:** tasks run one at a time (simpler, and kinder to low-end PCs).
- **Cap and spending limit are per project** (the Plan tab), not in Settings. No "Always allow <command>": every command asks.
- **Codex is chat-only:** `--sandbox workspace-write` still lets it run commands, which D4 rules out. Revisit after a hand check on Windows. Claude Code runs with `acceptEdits`, file tools only, `--setting-sources user`.
- Files: Preview lives in `project_fs.rs` (no `preview.rs`); there is no `toolLoop.js` or `checkpoints.js`. Checkpoints also run before every approved command, and an Undo saves a checkpoint of its own first, so it can be undone.
- **Git uses Roundtable's own repository per project** (`%APPDATA%\com.brucietheg.roundtable\git\<project>`, passed with `--git-dir` and `--work-tree`), never a `.git` folder inside the project, so settings an AI might plant there are never read. That repository's config is checked against an allowlist before every git run, hooks point to an empty folder, and signing, fsmonitor and project credential programs are switched off.
- To check by hand in the desktop app: Preview loads (CSP), a preview page can't see `window.__TAURI_INTERNALS__`, a zip opens in Explorer, Claude Code agent mode edits files in a project, and a push to a private test repo.

### Phase 3: Workspace, seats and the run loop
- The Workspace screen (left / center / right / bottom), seats with badges, 4 starter roles, suggested seating with a one-line reason. The existing Discord-style @mentions (`src/lib/mentions.js`) carry over to talk to one seat.
- The loop: intake (Lead reads `map.md`, asks only needed questions, writes numbered tasks with 3–5 done checks), route (parallel where independent), build/review (cap 3, adjustable), finish (summary, ticked plan, brain proposals).
- Approval gates for deleting files, installers, GitHub, anything leaving the PC, and spend past a set amount.
- Cost guard: estimate before a run, running total, pause at the limit.
- Fake AIs (`tests/fakes/`) that act like each provider, including tool calls.

Done checks:
1. With fake AIs, a goal runs intake → plan → build → review → finish with no real calls.
2. A Reviewer that keeps failing stops at the cap and shows what's still failing, in plain words.
3. Every gated action waits for a click; Reject leaves no change (tests for each gate type).
4. Hitting the spending limit mid-run pauses with "Continue" and nothing is lost.
5. A local model with no tool support is placed in a chat-only seat, and its badge reads "Chat only: can't change files" (test checks the text).
6. "@Builder" in the composer sends only to that seat (test).
7. Given a brain with a learning from an earlier fake run, the next project's Lead plan cites that file (test checks the chip).

### Phase 4: Project tools, checkpoints, preview and export
- Rust file and command tools, scoped to the project folder.
- Tool-calling loop for API AIs (Claude and OpenAI-style APIs; others fall back to chat-only).
- Subscription agents run in the project folder in agent mode, **editing files only** (D4): Claude Code with `--permission-mode acceptEdits` and only its file tools allowed; Codex with `--sandbox workspace-write` and network off. A checkpoint is taken before each run. Commands go through Round Table's gated tools. **Gemini CLI** stays chat-only: Google ended its account sign-in (see ROADMAP "Fix before 1.0").
- Checkpoints before every agent edit (D2: built-in snapshots); "Undo last change" and a timeline.
- Templates, each with a short brief and 3–5 suggested done checks. Run button, Preview tab, Export as zip, GitHub push behind a gate (needs Git; if it's missing, the app says how to install it).

Done checks:
1. A tool can't read or write outside the project folder (Rust tests with `..`, links and other drives).
2. Undo after an agent edit restores the files exactly (test compares file hashes), including after a subscription agent's run.
3. The Website template, run with fake AIs, produces a page that shows in Preview.
4. The exported zip is read back by a parser test (every file present, same bytes) and opens in Windows Explorer (manual check).
5. Nothing is pushed to GitHub without an Approve click.
6. A subscription agent run gets no command or network permission (test on the exact arguments sent).
7. Every template ships a brief and at least 3 done checks (test).

### Phase 5: Thinking log
- Bottom drawer: Ctrl+` and a toolbar button, remembers height and open state, drag to resize.
- Tabs per seat plus All; typed, timestamped lines; filter, search, Copy, Save as text; auto-scroll unless scrolled up.
- "This AI doesn't share its thinking. Showing its actions." where that's true.
- Status strip above the composer; clicking a seat's line opens the drawer on that seat's tab.
- Settings > Troubleshooting tools (off by default), which adds a raw events tab and holds the diagnostic tools listed in Phase 1.

Done checks:
1. Ctrl+` opens and closes it; height and state survive a restart.
2. Clicking "Builder: ..." in the status strip opens the drawer on the Builder tab (test).
3. While closed, log lines go into a capped buffer and nothing is drawn (test).
4. Each line type shows in all three themes with at least 4.5:1 contrast.
5. No key ever shows in the log or in Save as text (test with a fake key).

### Phase 6: UI review and cleanup
- Screenshot every screen in light / dim / dark × normal / Large text × 1366×768 / 1920×1080. The CDP screenshot script from v0.99 was only kept in a temp folder, so it's recreated as `scripts/screenshots.mjs`.
- Write `docs/UI_REVIEW.md`, fix each item, re-screenshot, and mark it done.
- 3-step first run (add an AI, with plain-language help on keys vs. subscriptions vs. free local models → see your table → start from a template), under 2 minutes. History and the brain load only when opened.
- Dim theme, the shared toggle, the 24-color seat palette, line icons in place of the remaining glyphs.

Done checks:
1. Every item in `UI_REVIEW.md` is marked done with an after-screenshot.
2. Each screen works at Large text and 1366×768 with no clipped controls.
3. A first run with a fake AI takes under 2 minutes in a click-through test.
4. Private memory with the drawer closed, measured with `scripts/measure-ram.ps1`, is at most 230 MB (today: 189 MB).

### Phase 7: The final release (combined): a second brain that helps finish things, then docs

The owner's goal (2026-11-26): "use this project to help me complete things in my life that I seem to have trouble with ... almost my second brain." So the last phase adds the owner's Workspace ideas and the features below (A to F), then the docs. Build order is top to bottom; each item gets a mockup first where it's visual. Rules that still hold: nothing spends AI tokens without showing the cost first, everything new is opt-in, no telemetry, no new dependencies without asking.

**A. The owner's Workspace ideas (2026-11-26)**
1. Spending limit default about **$1** per run (was $0.50).
2. **The Plan view explains how the table works** in one plain paragraph, and each task shows who does it, who checks it, and who it goes to next.
3. **The Lead decides who works with whom:** the plan names, per task, the doer, the checker and the handoff (Researcher, then Builder, then Reviewer, or any order that fits). The person can change it before Run, and the Run map draws exactly that plan. Limits: only seats that exist, every task has a checker, a round cap per task, and no re-routing mid-run. This replaces the fixed "round table" order in the Workspace.
4. **"Run to the end"** (a switch, off by default): after the last task, the Lead checks the PROJECT's done checks and, if any fail, plans a short fix round, up to 3 times. It still stops for every approval and at the spending limit.

**B. You are a seat at the table (life projects, not just code)**
5. A **"You" seat**: the Lead can give tasks to the person ("Book the hotel", "Call the bakery about prices"), each with a due date and a "done" checkbox. The run waits for You when a later task depends on it. Most life goals are mostly things only the person can do; the AIs plan, research, draft and remind.
6. **Life templates:** Trip or event, Job search, Move or big purchase, Learn a skill, Health or habit goal, Paperwork (taxes, forms), Blank life goal. Done checks the person ticks, plus the research and drafting the AIs do (packing lists, cover letters, comparison tables).

**C. Getting started and keeping going (what helps people who struggle to finish)**
7. **"Too big? Break it down"** on any task (yours or an AI's): splits it into smaller steps, with a slider for how small. Inspired by Goblin Tools' adjustable "spiciness" breakdown, a free tool built for executive dysfunction.
8. **"Just the next step"**: one button on a project that answers with the single smallest thing to do now (no list).
9. **Today page** (opens first, can be switched off): your open You-tasks across all projects, due ones first, the one next step per project, and what the table did since you last looked. Built from saved data only, so it costs nothing. An AI "morning note" is a separate button that shows its cost first.
10. **Focus session**: "Work on this for 25 minutes" starts a timer with the task on screen (like body doubling with Focusmate, but no other person). At the end: "What got done?" One line goes to the project's progress.md as a suggestion you approve.
11. **Weekly review** (button, cost shown first): the Lead goes through each project's progress, says what moved, what's stuck and why, and suggests next week's three most important steps. Updates go to the review queue.

**D. A Brain that stays alive**
12. **Quick capture / Inbox**: one box (and a keyboard shortcut) to dump a thought, a link or a to-do in seconds, into inbox.md. The Brain helper can sort the inbox into the right notes later, as suggestions you approve. Many "second brain" setups are said to die after a few months because filing feels like work; capture-now, sort-later avoids that.
13. **Gentle nudges (free, local):** "This project hasn't moved in 14 days", "learnings.md hasn't changed in 2 months", "3 suggestions are waiting". Computed from file dates, no AI. Shown on Today, never as pop-ups.
14. **Search by meaning (optional):** if Ollama is running, a small local embedding model (for example nomic-embed-text) lets the Brain pick notes by meaning, not just matching words. Free and private; falls back to today's word matching. Uses Ollama's API, so no new library.
15. **Make a template from a finished project:** its plan, seats and done checks become a starter for next time ("never start from an empty chat").

**F. Cleaning up, staying in control (owner idea + ideas from the sources, 2026-11-26)**
16. **"Tidy up" review (owner's idea):** the person picks any AI they have (ChatGPT, Claude, a local model...) to go through the Brain and the projects folder and suggest, for each note or project: **Keep**, **Archive** (moved to `archive/`, still searchable), **Delete** (to Roundtable's trash, recoverable for 30 days), **Merge** (two notes that say the same thing), or **Save as template** (a finished project or a note worth reusing). Every suggestion goes to the review queue with the reason; nothing moves until the person approves it, and emptying the trash early always asks again. Scope: only the Brain folder and Documents\Round Table Projects, never the rest of the PC. Notes that look like they hold a key are skipped. The cost is shown before it starts; a local AI does it for free.
17. **"What should I do now?"**: the person says how much time and energy they have ("30 minutes, tired"); the app picks ONE task from their open You-tasks that fits (free, from saved data; an AI pick is optional and shows its cost).
18. **Answers cite their notes:** the Brain helper and the Lead show which notes they used as chips you can click (the Lead already does this), so you can check where something came from.
19. **Coach mode (optional):** instead of doing a task for you, the AI asks you to do the first part and checks in after. The sources warn that AI doing all the thinking can weaken the skills a person wants to build.
20. **Private notes:** mark a note or folder "never send to AIs" (for example health or money notes); it stays searchable on the PC but is never put in a prompt.
21. **Due dates to your calendar:** export You-tasks with due dates as a calendar file (.ics) that Outlook, Google Calendar or the phone can import. No account or connection needed.
22. **One goal at a time on first run:** the first-run setup asks for ONE thing the person wants to get done and starts there, instead of showing every feature.

**Built 2026-11-26 (v0.99.11)** and what differs: A1-A4, B5-B6, C7-C11, D12-D13, D15, F16-F22 are built. D14 search by meaning was added the same night (opt-in on the Brain page, nomic-embed-text through Ollama, falls back to words after 8 seconds). Tidy up's Delete moves notes to `archive/deleted/` in the Brain (recoverable, emptied by hand in File Explorer) instead of a 30-day trash (changed 2026-11-29: Delete now goes to the Windows Recycle Bin, and right-click Delete was added to the Brain list). "What should I do now?" is free only (no AI pick). Coach mode is a Lead instruction (the Lead gives the person the parts worth learning).

**E. Docs (as before)**
- Rewrite `README.md` (formal and simple, no emojis, per the owner's rule), `ROADMAP.md`, `CLAUDE.md` (the main feature is no longer comparison) and `docs/TESTING-CHECKLIST.md`.
- Screenshots of staged sample projects.
- A plain-words wrap-up: what changed, what was removed, what the owner needs to do, test results.

Done checks:
1. README, ROADMAP and CLAUDE.md no longer describe comparison as the main feature, Blind test, or the Scoreboard (text search).
2. README states that keys are encrypted, and where projects and the brain live.
3. At least 3 screenshots of staged sample projects are in `docs/screenshots/` and linked from the README.
4. The emoji scan is clean, and the full test suite passes.

---

## 5. Decisions (answered by the owner, 2026-11-25)

| | Decision |
|---|---|
| D1 | Keep Compare, Disagree, Combine and Discussion as "second opinions" inside the Workspace |
| D2 | Checkpoints use built-in snapshots in app data (no Git needed) |
| D3 | Encrypt keys with DPAPI via `windows-sys` (cryptography feature only); owner-only file elsewhere |
| D4 | Subscription agents may only read and edit files inside the project; no commands, no network |

The original options are kept below for the record.

**D1. Compare, disagreement check, Combine and Discussion** (section 1b). Keep them as "second opinions" inside the Workspace (my suggestion), or remove them?

**D2. How checkpoints are stored.** The brief says "git under the hood", but most low-end family PCs don't have Git installed.
- (a) **Built-in snapshots (suggested):** Rust copies each file an agent is about to change into a snapshot folder in app data, with a small index. No new dependency, works on any PC, and the user never sees it. GitHub push still needs Git, and only then.
- (b) Use the system's Git if it's installed, and tell people to install Git otherwise.
- (c) A Rust Git library (`gix`), which is a large new dependency and makes the app bigger.

**D3. Key encryption.** DPAPI on Windows needs one new Rust dependency: Microsoft's `windows-sys` crate (only the cryptography feature). On Mac and Linux the file is made owner-only. Approve the dependency? (The alternative, the `keyring` crate, uses Windows Credential Manager / macOS Keychain, but it's a heavier dependency and harder for users to back up.)

**D4. Subscription agents (Claude Code, Codex) in agent mode.** These apps run on their own and can't stop to wait for Round Table's Approve button. Suggested limits:
- They run **inside the project folder only**, may read and edit files there (a checkpoint is taken before each run), and **may not run commands or use the network** (Claude Code: `--permission-mode acceptEdits` with only file tools allowed; Codex: `--sandbox workspace-write`, network off).
- Running commands, installers and pushes always goes through Round Table's own gated tools.
- Or: allow them to run commands too, which is more capable but skips the approval gates for those runs.

---

## 6. Other assumptions (I'll go ahead unless told otherwise)

- **Preview** uses a Tauri custom protocol (no local web server, no new dependency). The CSP's `frame-src` allows only that protocol.
- **"Read a web page"** goes through Rust, is off by default, and is a gate the first time per site.
- **Running commands** starts the program directly, never through a shell. Each run needs approval unless the user ticks "Always allow `<command>` in this project" for a safe list (for example `python`, `node`, `npm test`). Installers (`pip install`, `npm install`, `winget`) always ask.
- **Parallel tasks:** at most 2 at once, and local models one at a time (RAM).
- **Build/review cap:** 3 rounds by default (Settings, range 1–5).
- **Default spend gate:** asks past $0.50 per run (adjustable). Subscription runs count as "uses your plan's limits", as today.
- **No new JS dependencies.** Zip export uses Rust's standard library plus a hand-written store-only zip (no compression). If that turns out too large, I'll ask about a zip crate.
- **Old Team board code** (`teamBoard.js`, `teamCards.js`, `chatTeam.js`) is kept only to view old Team chats, then removed in a later version once the owner agrees.
- **Builder and reviewer passes:** each phase is built by me, checked by the `reviewer` agent, and where the UI changed, also by a click-through run of the real app (CDP-driven, light and dark), as the brief asks.

---

## 7. Size and order

This is several weeks of work by the old pace (v0.95 → v0.99.8 took about 5 days for smaller steps). Phases 1–2 are mostly self-contained; Phase 3 is the largest. I'll stop at the end of each phase for the owner to try it before starting the next, unless told to keep going.
