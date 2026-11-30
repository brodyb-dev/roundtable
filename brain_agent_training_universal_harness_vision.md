# Roundtable — Brain, AI Agent Training & Universal Harness Vision

> **Purpose:** This is the master background brief for Claude. Read this alongside `roundtable-fixes-patch-v2.js` and the earlier handoff docs (`CLAUDE-HIGH-PRIORITY-FIXES.md`, `CLAUDE-CODE-IMPROVEMENTS.md`, `CLAUDE-PIXEL-OFFICE-UPGRADE.md`). It explains **why** every piece of `roundtable-fixes-patch-v2.js` was written, how the **Brain**, **AI Agent Training**, and **Brain Suggestions** tabs fit together, and additional high-impact upgrades to help everyday users accomplish *any* task with top-researcher reliability.

---

## 1. Non-Negotiable Product & Design Rules

1. **Zero emojis anywhere:** Do not use emojis in UI labels, buttons, tooltips, logs, or docs. Use clean inline SVG stroke icons (`1.5px–1.8px` stroke) and Roundtable's 16x16 pixel-art SVG avatars.
2. **Surgical edits only:** Splice the drop-in functions from `roundtable-fixes-patch-v2.js` into existing files. Do not rewrite working modules or alter unrelated code.
3. **Preserve existing Brain camera controls:** Users can already click, drag, and adjust the Brain graph with their mouse (`src/ui/brainView.js`, `src/ui/brainMap3d.js`). Keep all existing pan/zoom/drag handlers intact and honor user-pinned node coordinates.
4. **Minimize token waste & user disruption:** Static context always comes before dynamic chat history (prompt caching), duplicate injections are banned, and routine work runs hands-off behind checkpoints with 1-click Undo.
5. **Universal "accomplish anything" harness:** Roundtable is not just a web-app builder. Projects must smoothly handle **GIS maps, 3D-printable STL/CAD, spreadsheets, documents, pictures, desktop apps, indie games, and deep research** using the best cloud and local models available.

---

## 2. Full Background: Brain & AI Agent Training Architecture

The Brain is evolving from a static folder of notes into a **living, visual memory system** that grows alongside the user across projects—modeled on the clarity of an Obsidian constellation graph without copying any third-party UI verbatim.

### How the Three Surfaces Work Together

1. **Brain Tab (Standalone + Open Inside Project):**
   - **Standalone Brain Tab:** Displays an organic, force-directed constellation of color-coded clusters (`Core`, `Projects`, `Assets`, `Sources`, `Learnings`, `Corrections`, `Preferences`, `Skills`) with hub nodes sized by connection degree, a clickable cluster legend, live search, gravity control, **Ask Your Brain** recall card, and a slide-over Note Inspector with clickable backlinks.
   - **Open Inside Project (Offshoot / Split View):** While a Project runs, users can keep the Brain open beside the Project workspace / Pixel Office. Whenever an agent pulls a note or saves a new discovery, a **Synapse Beam** fires across the divider directly to or from the affected node (`axon blue` = pull, `spark amber` = write, `synapse violet` = queued suggestion).
2. **AI Agent Training Tab (Separate Tab):**
   - Gives users plain-English control over how their team learns over time:
     - **Growth Mode selector:** `Manual` (queue everything), `Guided Growth` (recommended default: auto-save reusable `assets/` and `sources/` with 1-click Undo; queue personal rules/corrections), or `Auto-Grow` (save all verified non-secret learnings with 1-click Undo).
     - **Capture category toggles:** Data Sources & Files, Color Palettes & Gradients, Code & CAD Patterns, Workflow Corrections.
     - **Team Training Roster:** Master-detail view of each seat (Lead, Builder, Researcher/GIS Analyst, Reviewer) showing its model, Lifeline allowance, active learned habits, and a simple "Teach a new rule" input.
     - **Researcher-Backed Training Dropdown:** A collapsible guide ("How to train your agents effectively") distilling 7 proven principles from Anthropic and Andrej Karpathy, each with a 1-click **"Add as rule"** button so non-technical users can adopt elite agent-engineering habits in seconds.
3. **Brain Suggestions Tab (Separate Tab):**
   - A clean, calm review inbox for proposed Brain additions—keeping the user's active project flow uninterrupted.
   - Supports category filters (`All`, `Reusable Assets`, `Learnings`, `Corrections`), rich tailored previews (visual color-gradient swatches for palettes, key-value metadata for datasets, green diff blocks for `corrections.md`), inline editing, a mini **Brain Impact Preview** showing which `[[wikilinks]]` will connect, **Approve All**, and a collapsible **Recently Approved** drawer with 1-click **Undo**.

### The Cross-Project Compounding Loop (Example: GIS Map Creation)
1. **Project 1:** During a map task, the GIS Analyst discovers a clean elevation dataset (`sources/usgs-3dep-dem.md`) and a dark-mode color ramp (`assets/gis/viridis-topo-ramp.md`). Instead of letting those vanish inside Project 1's folder, the agent emits `<rt-brain-learn>` inline at the end of its turn (zero extra LLM calls).
2. **Capture:** Depending on the user's Growth Mode, Roundtable either auto-saves the asset with provenance frontmatter (`learned_by`, `project`, `date`, `tags`) or queues it in **Brain Suggestions**, firing a Synapse Beam into the Brain graph.
3. **Project 2:** Weeks later, when the user starts a new map project, `findReusableAssets()` matches the goal keywords against `assets/` and `sources/` and automatically injects the saved color ramp and dataset into the GIS Analyst's scoped Brain context—saving tokens and improving output quality immediately.

---

## 3. Section-by-Section Reasoning for `roundtable-fixes-patch-v2.js`

Every block in `roundtable-fixes-patch-v2.js` solves a concrete failure mode or token leak verified in the codebase:

| Patch Section | Target File | Why This Change Exists |
| --- | --- | --- |
| **1. Resilient Handoffs & Reviewer Loop** | `src/lib/workspace/plan.js` | `takeHandoff()` previously only matched closed `<handoff>...</handoff>` XML, silently dropping handoffs on markdown headings or truncated replies. The upgraded parser handles XML, unclosed tags, markdown headings, and a deterministic fallback so the handoff chain never goes blank. `takeAsk()` now accepts both single and double quotes. `reviewPromptPatch()` puts static context first (for prompt caching) and passes the worker's handoff reasoning into the Reviewer while allowing Reviewer caveats. |
| **2. Brain Pull, Mid-Run Learn & CRLF Edits** | `src/lib/workspace/actions.js` | Adds `takeBrainLookups()` (`<rt-brain-search>` / `<rt-brain-read>`, capped at 2 per turn) so agents can pull vault notes on demand instead of bloating baseline prompts. Adds `takeBrainLearnings()` (`<rt-brain-learn>`, capped at 2 per turn, restricted to safe folders) so discoveries are captured inline with zero extra API calls. Adds `applySingleEdit()` with Windows CRLF normalization so `<rt-edit>` stops failing on `\r\n` files. |
| **3. Token Leaks, Lifelines & Growth Modes** | `src/lib/workspace/loop.js` | `isPinnedProjectFile()` stops `notes/team-log.md` from being sent twice and stops old `notes/task-N.md` files outside `task.uses` from crowding out real files. `buildMessageSeatPrompt()` puts static files before chat history to enable provider prompt caching. `lifelinesRemaining()` enforces **1 Lifeline on paid models, unlimited (5-turn loop guard) on free local Ollama**. `processAgentLearnings()` enforces `manual`/`guided`/`auto` Growth Modes and emits live `brain-beam` events. `findReusableAssets()` wires cross-project reuse. `addToTeamLogSafe()` serializes writes so parallel builders cannot clobber `team-log.md`. `isUnknownPriceApproved()` tracks approved models per `modelId` instead of a single run-wide boolean. |
| **4. Mode-Aware Brain Filtering** | `src/lib/brain/context.js` | `shouldIncludeMeNote()` prevents technical Builder/Reviewer tasks (`mode: "code"`) from burning tokens on unrelated personal bio notes in `me/`, while still loading preference, style, tool, and hardware notes (e.g., 3D printer tolerances). |
| **5. Researcher Training Dropdown** | `src/lib/brain/trainingGuide.js` *(new)* | Gives everyday users the exact mental models used by top AI researchers (goldilocks prompt altitude, verified memories, dated human-priority notes, surgical edits, objective done checks, compounding wikis, lean context budgets) in plain English with 1-click "Add as rule" buttons. Zero emojis. |
| **6. Constellation Layout & Synapse Beams** | `src/lib/brain/mapLayout.js` + `src/ui/brainView.js` | `layoutConstellation()` replaces the stiff radial wheel with a deterministic 65-tick force-directed layout (<3ms for 150 nodes, zero external libraries) with degree-scaled hubs and `pinnedPositions` support so mouse-dragged nodes stay put. `createSynapseBeamLayer()` mounts a `pointer-events: none` SVG overlay so firing beams never interfere with existing mouse pan/zoom/drag handlers. |
| **7. Diverse Pixel Office Cast** | `src/lib/pixelPerson.js` | Expands presets from 8 to 14 by adding 6 fair, porcelain, peach, warm olive, and sunlit tan office characters (`NEW_PIXEL_LOOKS`) while keeping all 8 original keys intact so saved agents never break. |
| **8. Brain Shelf, Sci-Fi Props & Low-Power Gate** | `src/lib/workspace/office.js` + `src/ui/officeView.js` | Places `BRAIN_SHELF` cleanly at `x: 174..186` (zero walkway collision), defines 8 sci-fi Easter eggs (`SCIFI_PROPS`), and adds `shouldDrawOfficeFrame()` to pause rendering completely when hidden and cap FPS in Calm / Low-Power mode. |

---

## 4. High-Impact Suggestions: Empowering Everyday Users Like Top AI Researchers

To make Roundtable genuinely feel like having a world-class research and engineering studio at the touch of a hand—without forcing users to learn jargon—consider these 8 high-leverage additions after the core patch is live:

### 1. Pre-Run "Micro-Clarifier" (Max 2 Questions Before Spending Tokens)
- **Researcher habit:** Top AI engineers spend 10 seconds clarifying ambiguity before letting an agent burn 50,000 tokens going down the wrong path.
- **User-friendly UX:** When a user types a broad goal (e.g., *"Design a desk organizer STL"* or *"Make a trail map"*), the Lead optionally surfaces **at most 2 quick clickable questions** (e.g., *Printer bed size? [220mm / 256mm / Use Brain default]* and *Priority? [Fast draft / Print-ready with tolerances]*) with a **"Just start with defaults"** button so it never feels like a roadblock.

### 2. Universal "Task Recipes" (Auto-Configured Blueprints for Any Domain)
- **User-friendly UX:** On the Home tab and New Project modal, offer plain-English **Task Recipes** that automatically configure seats, Brain scope, MCP tools, and objective Done Checks:
  - **3D Print / CAD (STL):** Loads `me/3d-printer.md`, enables OpenSCAD/build123d MCP if installed, requires PNG render preview + watertight/manifold check.
  - **GIS & Maps:** Loads saved datasets/color ramps from `assets/gis/` and `sources/`, requires CRS/projection note + rendered map PNG preview.
  - **Spreadsheets & Data:** Requires formula verification, clean column headers, and `.xlsx`/`.csv` export check.
  - **Documents & Reports:** Pairs Researcher + Reviewer fact-check with `.md`/`.docx`/`.pdf` export.
  - **Apps & Games:** Uses Repo Map context + automated test/run verification loop.
  - **Visuals & Pictures:** Connects Roundtable's image generation + vision critique loop.

### 3. Visual Verification for Non-Code Deliverables
- **Researcher habit:** Agents improve dramatically when they have an objective feedback loop ("eyes") rather than guessing in text.
- **User-friendly UX:** Whenever a project produces a non-code artifact—an OpenSCAD `.stl`, a GIS map, a chart, or a UI layout—automatically render a lightweight PNG preview and pass it to the Reviewer seat (if vision-capable) alongside the user's done checks. Users also see the live visual artifact right inside the Project timeline.

### 4. One-Click "Checkpoint & Branch" ("Try Another Way")
- **Researcher habit:** Exploring two hypotheses in parallel without corrupting a working baseline.
- **User-friendly UX:** Roundtable already creates file checkpoints (`project_fs.rs`). Expose two simple buttons on every completed step: **Undo to here** and **Try another way** (which forks from that checkpoint using a different model or instruction so users can compare results side-by-side safely).

### 5. "Asset Shelf" View Inside the Brain Tab
- **User-friendly UX:** The Constellation Graph is ideal for seeing *connections*, while a secondary **"Asset Shelf"** toggle inside the Brain tab lets users browse their saved reusable assets visually—color gradient swatches, GIS data links, OpenSCAD modules, spreadsheet templates—and drag/pin any asset directly into a new project.

### 6. Deliverables Drawer ("Finished Work, Ready to Use")
- **User-friendly UX:** Non-technical users shouldn't have to hunt through a project directory tree to find their `.stl`, `.xlsx`, `.docx`, `.png`, or built app. When a run finishes, pin a clean **Deliverables** strip at the top of the project with one-click **Open File**, **Show in Folder**, and **Save Asset to Brain** actions.

### 7. Plain-English "Why Did It Do That?" Provenance Trail
- **User-friendly UX:** On every task card, include a quiet expandable line: *"Used: `assets/gis/viridis-topo-ramp.md`, 1 Lifeline to Lead, Rule #3 (`corrections.md`)"*. Seeing *why* an agent made a choice builds immediate trust and teaches users how their Brain rules shape results.

### 8. Hybrid "Smart Spend" Model Routing (Frontier Power + Free Local Speed)
- **Researcher habit:** Match model intelligence to task difficulty instead of paying frontier prices for routine glue work.
- **User-friendly UX:** Offer a single **"Smart Spend"** preset in seat setup:
  - **Lead / Builder (Complex reasoning, CAD, code, final polish):** Best available frontier cloud model (Claude, GPT, DeepSeek, Gemini).
  - **Researcher / Lifeline Q&A / Brain summarization:** Fast, cheap model or free local Ollama (with unlimited Lifelines).
  - **Reviewer:** High-precision reasoning model checking concrete pass/fail criteria.

---

## 5. Final Implementation Verification Checklist for Claude

Before marking this milestone complete, verify all of the following:
- [ ] All 8 sections of `roundtable-fixes-patch-v2.js` are cleanly spliced into their target files without breaking existing modules.
- [ ] Zero emojis exist in any modified or newly created UI file.
- [ ] Existing Brain mouse click, drag, pan, and zoom controls continue working seamlessly alongside `layoutConstellation()` and `createSynapseBeamLayer()`.
- [ ] **AI Agent Training** and **Brain Suggestions** are wired as distinct tabs, including the collapsible `buildTrainingInsightsDropdown()` researcher guide.
- [ ] Permanent regression tests pass:
  - `npm test` (including updated `tests/token-audit.test.js`, `tests/handoff-brain.test.js`, `tests/pixelPerson.test.js`, `tests/office.test.js`)
  - `npm run test:ui` (`scripts/ui-smoke.mjs`)
  - `cargo test --manifest-path src-tauri/Cargo.toml`