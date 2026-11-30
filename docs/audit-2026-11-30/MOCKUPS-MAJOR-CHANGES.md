# Mockups & Design Briefs for Major Changes (Study Before Building)

> Per `CLAUDE.md`, review these mockups and confirm before Claude implements them.
> Each section gives: (1) the verified problem, (2) the visual/structural mockup, and (3) minimal-change implementation scope.

---

## 0. Non-Regression & Feature Preservation Contract (Mandatory for Claude)

The owner wants **cleaner visuals without losing any existing features, data, or Easter eggs**. Before and after every visual edit:

1. **Additive / surgical only -- NEVER remove working features:**
   - **Office (`officeView.js` / `office.js`):** Preserve all 5 `OFFICE_NODS` (towel, dinos, weighted cube, green terminal, Brain shelf), Lead's office (bookshelf, starship poster, cat on filing cabinet, coat rack), front door + shield + approval tray, laser sword, TARDIS/police box, arcade cabinet, kitchen (coffee maker, microwave, pie + hungry ghost, fridge, couch, dining table), droid mail delivery + drag-drop envelope bar, zoom/pan (`+`/`-`/`Fit`/dblclick), `"While you were away"` banner, failing-checks pile, Lifeline `?`/`!` bubbles, paper planes, and night/day theme switching.
   - **Brain Annex (`brainAnnex.js` / `synapseBeams.js`):** Preserve collapsible Hide/Show toggle, per-seat `"who's who"` cards with AI model + current status, Constellation SVG, amber/green/violet beam colors, `"new note"` ghost ring, and 3-color legend.
   - **3D Printing (`templates.js`, `actions.js`, `project_fs.rs`, `servers.js`):** Preserve `print3d` starter template, strict `openscadArgsProblem` safety checks, and OpenSCAD/FreeCAD MCP presets.
2. **Lock preservation in automated tests:**
   - Every visual change must add/keep regression assertions in `tests/regression-2026-11-30.test.js` and `scripts/ui-smoke.mjs` verifying that existing controls, nods, cards, and data readouts remain mounted and non-empty.
   - All existing tests (`npm test`, `cargo test`, `npm run test:ui`) must remain 100% green with zero skipped tests.

---

## Mockup 1: Unified Rule & Predecessor Contract Pipeline

### Background (Problem Solved)
Live Ollama (`qwen3:8b`) tests and code tracing proved 3 structural causes of agents ignoring rules:
1. **Dropped rule paths:** `Reviewer` (`loop.js:465`), `leadRescue` (`L559`), `askTeammate` (`L882`), `finish` (`L1221`), `simpleAnswer` (`L262`), and CLI `agentMode` (`L921`) never call `seatSystem()`, and `intake` (`L311`) omits `{ role: "lead" }`. Live Test 2B proved the Reviewer approved code that explicitly violated a `(Reviewer)` rule.
2. **Soft disclaimer weakens rules:** `brainBlock()` (`context.js:182`) wraps `me/agent-rules.md` inside *"Use them where they help... Never repeat these notes back unless asked"*, causing small models to treat hard rules as optional background notes.
3. **Budget starvation & front-truncation:** Under `SEAT_BRAIN_BUDGET = 4000`, large `map.md` + `corrections.md` can evict `me/agent-rules.md`, and `slice(0, room)` drops the **newest** appended corrections/learnings.

### Architectural Mockup (Prompt Layer Order -- Cache-Friendly)
```text
+-------------------------------------------------------------------+
| 1. SEAT ROLE & TOOLS (static per seat -> prompt-cache prefix)     |
|    ROLE_HOW[seat.role] + ACTIONS_HOW (if builder)                 |
+-------------------------------------------------------------------+
| 2. MANDATORY RULES (never evicted, outside soft Brain preamble)   |
|    # Mandatory rules from the person (must follow)                |
|    - (Every agent) ...                                            |
|    - (<this seat role>) ...                                       |
|    # Recent corrections (tail-kept, newest first/preserved)       |
|    - ...                                                          |
+-------------------------------------------------------------------+
| 3. SCOPED BRAIN CONTEXT (soft reference notes, fits remaining cap)|
|    map.md + project brief (by p.folder) + matched notes + assets  |
+-------------------------------------------------------------------+
| 4. DYNAMIC TASK & PREDECESSOR CONTRACT (user prompt)              |
|    Project + Goal + Files                                         |
|    Predecessor rules & handoffs (from task.uses + last 3 tasks):  |
|      - [Task 1 - Researcher] MUST use computeAreaCm2...           |
|      - [Task 1 - Reviewer caveat] Verify no unit conversion...    |
|    Current task + Done checks + Reviewer feedback (preserved)     |
+-------------------------------------------------------------------+
```

### Minimal-Change Scope
- Reuse existing `seatSystem()` (`seatBrain.js`) and `pickNotes()` (`context.js`); split out `rules` from `brainBlock()` rather than rewriting Brain storage.
- Wire `seatSystem(..., { learn: false, lookups: false })` into Reviewer, Lead intake/rescue/fixRound/finish, and `askTeammate`.
- Keep total code diff under ~120 lines across `loop.js`, `context.js`, `seatBrain.js`, `workspaceView.js`.

---

## Mockup 2: Brain Annex -- Permanent Hub Links, Node Labels & Live Run Context

*(Resolves `docs/next-time/2026-11-30-brain-annex-connections.md` + owner feedback on missing run context)*

### Background (Problem Solved -- Confirmed by Headless Edge Capture)
Visual inspection of the live Brain Annex during an active Builder pull proved 6 specific issues:
1. **Split-brain look:** Builder's dashed amber arcs fire to 3 dots at the top/right (`README.md`, `corrections.md`, `me/agent-rules.md`) and **completely bypass** the central blue Core node (`map.md`).
2. **No persistent seat-to-hub links:** `brainAnnex.js` only draws note-to-note `[[wikilink]]` edges; seats vanish completely when no 6-second beam is firing.
3. **Zero context card in the Annex:** `brainAnnex.js:102` passes `small: true` to `beamLayer()`, and `synapseBeams.js:87` (`if (!small)`) **suppresses the `"Builder is reading 3 notes: ..."` card completely**, leaving mystery lines flying to mystery dots.
4. **Unlabeled dots:** None of the Constellation circles have visible labels (only `<title>` browser tooltips on hover), so you cannot tell which dot is Core, Rules, Corrections, Assets, or the Project Brief at a glance.
5. **Unlinked annex notes float:** `layoutConstellation()` omits spokes to `map.md` for degree-0 notes, and `pickNotes()` drops `map.md` when it still has starter text (`isStarterOnly`).
6. **Missing beams for Lead & Reviewer:** Reviewer, Lead intake, and CLI Builder never emit `brain-beam` events (fixed by P0-1).

### Visual Mockup (Brain Annex with Hub Tethers + Labels + Live Context Strip)
```text
+------------------------------------------------------------------+
| Brain annex  what the agents read and add                 [Hide] |
| [Lead: DeepSeek] [Builder: GPT-6.1] [Reviewer: Qwen3] [Research] |
|   Ready            Task 2: Map...     Ready             Ready    |
+------------------------------------------------------------------+
| LIVE CONTEXT (stays visible during run; updates on each beam):   |
| > Builder is reading 3 notes: README.md, corrections, rules      |
+------------------------------------------------------------------+
|                                                                  |
|  (Lead) ---------.             o project/README                  |
|                   \                  :                           |
|  (Builder) ========+=====> [ * Core (map) ] ---- o corrections   |
|         \\         /                 :                           |
|          \\=======+=======> o agent-rules                        |
|           \       /                  :                           |
|  (Reviewer) -----'          o assets/flood-ramp                  |
|                  /                                               |
|  (Researcher) --'           o sources/usgs-dem                   |
|                                                                  |
|  --- Faint persistent tether: every seat linked to Core (map.md) |
|  === Bright active beam (6s): amber=read, green=save, violet=OK  |
|  Click any dot to open that note in Brain.                       |
+------------------------------------------------------------------+
```

### Minimal-Change Scope
- `src/ui/brainAnnex.js`:
  - Add a compact 1-line **Live Context Strip** (`.annex-live`) directly above the SVG that displays `beamWords(ev)` (e.g., `"Builder is reading 3 notes: README.md, corrections.md, agent-rules.md"`) and remembers the last active beam for the run (never vanishes blank after 6s).
  - Render persistent small seat chips on the left edge (`chipSpot(role, H)`) + faint persistent `<line class="annex-tether">` (`opacity: 0.24`) from every active seat to the Core (`map.md`) node.
  - Render faint hub spokes (`opacity: 0.16`) from `map.md` to any degree-0 annex node so no note floats detached.
  - Render crisp short SVG `<text class="annex-label">` labels (`9px`, muted) next to the Core node (`Core`), active beam target nodes, and key group nodes (`rules`, `corrections`, project brief) with simple collision avoidance, plus click-to-open via `showInBrain({ path })` (`lazyViews.js`).
- `src/ui/synapseBeams.js`: keep active beams firing on top of permanent tethers using the exact same `chipSpot` coordinates; keep the full SVG floating card for the big Brain page and let the Annex's clean `.annex-live` strip carry the readable text without overlapping dots.

---

## Mockup 3: Office Visual Overhaul -- Readable Boards, Live Token Sparkline, Pixel Fixes & 4-Dir Walking

*(Resolves `docs/next-time/2026-11-30-office-walk-facing.md`, `CLAUDE-HANDOFF.md` #9/#13-#15, and owner visual audit requests)*

### Background (Verified by 11 Headless Edge Screenshots at 1x, 2x, and 3x -- Dark & Light)
1. **Whiteboard & Blackboard are unreadable at 1x zoom:**
   - Measured computed font sizes on a 1720x1020 desktop window:
     - **Whiteboard (`.ws-office-wb`):** **`5.53px`** skewed `-26.565deg`, all uppercase, clipped mid-word at 18 chars (`"1 SELECT ELEVATION A"`).
     - **Blackboard / Token board (`.ws-office-board`):** **`3.98px`** title & ticker, **`4.20px`** delta & cost, **`7.52px`** total, skewed `+26.565deg`. Desk 3 & 4 monitors crowd the bottom ticker edge.
   - Neither board has a hover/click expanded reader view.
2. **Empty right half of the Blackboard (missing stock-tracker live graph):**
   - Zoomed captures (`04-tokenboard-dark.png`, `10-tokenboard-light.png`) show all 4 metrics stacked on the **left ~45%** of the black screen (`BOARD x1=136..182`), leaving the **right ~55% completely empty black space** -- the exact spot for a live stock-tracker burn-rate sparkline graph.
3. **13 out-of-place pixels / z-order / overlap defects spotted across Dark & Light themes:**
   - See full pixel audit table below.
4. **Walking facing bug (`officeView.js:192-256, 736, 764, 868`):**
   - Only 3 facings (`"l"`, `"r"`, `"b"` -- no `"-x"` facing `"u"`), guest only toggles `"l"`/`"r"` (moonwalks backwards), legs have no forward/back stride, sheriff badge & visor glint show through the back when facing away, and guest is omitted from `fadeWalls()`.

### Visual Mockup A: Blackboard (Live Token Reader + Stock-Tracker Sparkline Graph)
```text
On the back wall (BOARD x1=136..182, z1=19..34 -- raised 1u clear of monitors):
+-------------------------------------------------------------------+
| TOKENS BURNED        [LIVE]   |           /\     /\  * <-- pulse  |
| 80.2k   ^ +4.1k               |      /\  /  \   /  \/             |
| $0.0711 spent                 |  ___/  \/    \_/   (green line +  |
|                               |  subtle gridlines   soft fill)    |
|-------------------------------------------------------------------|
| ChatGPT 33.3k ^  |  Qwen3 8B 24.3k ^  |  DeepSeek 22.6k ^         |
+-------------------------------------------------------------------+
  * Hover or Click the Blackboard -> opens clean, un-skewed HUD card:
+-------------------------------------------------------------------+
| LIVE TOKEN & SPEND TRACKER                                   [x]  |
| Total: 80.2k tokens   |  Spent: $0.0711 / $1.00   |  +4.1k last   |
|                                                                   |
| Burn rate (tokens per AI call):                                   |
|  12k |            *                                               |
|   8k |      *    / \   *                                          |
|   4k |  *--/ \--/   \-/                                           |
|    0 +--------------------------------------------------          |
|        c1  c2  c3  c4  c5  c6  c7  c8  c9  c10  c11  c12          |
|                                                                   |
| Model breakdown:                                                  |
|  [blue]  ChatGPT gpt-6.1-terra   33.3k tok   $0.0605              |
|  [amber] Qwen3 8B (local)        24.3k tok   free                 |
|  [green] DeepSeek V4.1 Flash     22.6k tok   $0.0106              |
+-------------------------------------------------------------------+
```

### Visual Mockup B: Readable Whiteboard + Click/Hover Plan Popover
```text
On the left wall (larger font, mixed case, darker ink, angled tray markers):
+---------------------------------------+
| PLAN  (1 / 3 done)                    |
| [x] 1. Select elevation layers        |
| [>] 2. Build map canvas  <-- bold     |
| [ ] 3. Export legend & sheet          |
+---------------------------------------+
  * Hover or Click the Whiteboard -> opens clean, un-skewed Plan card:
    - Shows full Goal (untruncated) + full numbered Plan checklist
      with status badges (PASSED / WORKING / TO DO)
    - Keeps the "Shorten the goal for the board" button right inside it
```

### Visual Mockup C: Isometric 4-Direction Walking + Leg Stride
```text
           (-y) Up-Right: facing "b"             (-x) Up-Left: facing "u" (NEW)
           [shoulders along x, back of           [shoulders along y (side=true),
            hair visible, NO eyes/badge]          back-left hair visible, NO eyes/badge]
                      \                                 /
                       \                               /
                        *---------- ACTOR ------------*
                       /                               \
                      /                                 \
           (+y) Down-Left: facing "l"            (+x) Down-Right: facing "r"
           [shoulders along x, eyes on           [shoulders along y (side=true),
            +y face, badge on +y chest]           eyes on +x face, badge on +x chest]

Leg stride while pose === "walk" (phase = frame % 2 ? 1 : -1):
  - side ("r" / "u"): leg A at x + phase*0.7, leg B at x - phase*0.7 (+ small z lift)
  - front/back ("l" / "b"): leg A at y + phase*0.7, leg B at y - phase*0.7 (+ small z lift)
```

### Full Pixel-by-Pixel Office Audit (All 13 Defects Found in Dark & Light Captures)

| # | Defect Spotted in Screenshots | Exact Location | Surgical Fix (Preserves Every Prop) |
|---|---|---|---|
| 1 | **Whiteboard text ~5.5px, skewed, clipped mid-word** | `officeView.js:405-408, 1242`, `workspace.css:1132-1137` | Bump wall text to mixed-case bold (`calc(var(--s) * 3.1px)`), darker `#1a1d26` ink, 4 concise lines + add click/hover un-skewed Whiteboard popover. |
| 2 | **Blackboard text ~4.0px, empty right half, bottom crowded by monitors** | `officeView.js:32, 425-428, 1287-1301`, `workspace.css:1216-1226` | Raise `BOARD` by 1-2u (`z1: 19, z2: 34`), split into 2 columns (left: bold total/cost/delta; right: live SVG sparkline graph), single clean bottom ticker, + add click/hover full Stock-Tracker popover. |
| 3 | **Whiteboard markers stick out horizontally off angled tray** | `officeView.js:184` | Draw red & blue markers as 3px isometric lines along the left wall (`line(c, P(1, 99, 6), P(1, 102, 6), ...)` and `P(1, 105, 6)..P(1, 108, 6)`). |
| 4 | **Wall clock (`r=3`) renders as a jagged 6px white/orange mush** | `officeView.js:876-886` | Increase to clean `r=4.2`, draw crisp dark rim `#2b3040` in both themes, subtle 4 cardinal ticks, and 2 clean 1px hands so it reads clearly at 1x and 3x. |
| 5 | **Shield center star collapses into a lopsided white rectangle** | `officeView.js:170-172` | Replace 10-vertex sub-pixel star polygon with a crisp pixel-aligned 5-point cross/diamond emblem centered on `P(0, 84, 17)`. |
| 6 | **Green laser sword stand clips into Desk 1 corner books** | `officeView.js:948` | Move stand 4u left/forward along the Lead wall (`x=66, y=8` or `x=67, y=4`) so it stands clear of Desk 1 (`x=76, y=2`). |
| 7 | **Coat rack z-order mismatch overlaps filing cabinet & Lead window** | `officeView.js:926, 928` | `add(58, 6, ...)` drew at `P(42, 6)`! Match world & sort coordinates (place cleanly at `(59, 14)` or `(36, 4)` clear of window `x=16..44` and cabinet `48..60`). |
| 8 | **Couch towel (`197, 42, 13`) sits right behind Builder's head** | `office.js:87`, `officeView.js` | Shift folded towel to the unused near/far armrest edge (`x=197, y=67, z=9` or `y=41, z=9.5`) so it never looks stuck to a sitter's head. |
| 9 | **Kitchen coffee steam floats over closed upper cabinet; microwave/faucet clip daytime window sill** | `officeView.js:955-969` | Shift coffee maker forward (`y=5`) or move steam vent to `x=202, y=7, z=19..24` clear of upper cabinet (`y=0..6, z=20..30`), raise kitchen window `WIN_Z` or shift sill clear of microwave, darken daytime faucet `#6f7685` so it's visible against sky. |
| 10 | **Floating name tags & bubbles collide (`Builder`+`?`, `Reviewer` over cabinet, `1 failing` on door frame)** | `officeView.js:443, 1250-1285`, `workspace.css:1138-1143` | Offset `?`/`!` lifeline bubbles cleanly above the name pill (`z + 36` instead of `30`), nudge `1 failing` pill to `P(72, 30, 12)` clear of door frame, and compact pill vertical padding slightly (`line-height: 1.35`, `font-size: max(10.5px, ...)`). |
| 11 | **Arcade cabinet near-invisible black silhouette at night; Police box overlaps copier** | `officeView.js:946, 979, 1007` | Add subtle edge rim highlight (`#3a4256`) + lower red scanner eye on arcade cabinet in dark theme; shift copier 4u left (`x=166, y=132`) so TARDIS doesn't clip it. |
| 12 | **Light-theme white-on-white glare washout** | `officeView.js:90-103, 926, 946` | Tint daytime `cap` (`#d8dde8`), `frame` (`#cfd6e3`), `filing cabinet` (`#e6eaf2`), and `copier` (`#e2e6ef`) 8-12% darker so outlines and edges read crisply in Light mode. |
| 13 | **3-facing moonwalk + missing leg stride + badge-on-back + guest wall fade** | `office.js`, `officeView.js:192-256, 736, 764, 868` | Implement `walkFacing(dx, dy, prev)` + 4th facing `"u"` + stride + `away` mask + add `this.guest` to `fadeWalls()`. |

### Minimal-Change Scope
- `src/lib/workspace/office.js`: add pure `walkFacing(dx, dy, prev)` + pure `tokenSparkline(history)` (rolling token burn history per run step, capped at 24 points, stored in memory or `project.run.burnHistory`).
- `src/ui/officeView.js` & `src/styles/workspace.css`: apply the 13 surgical coordinate/color/overlay fixes, render the inline SVG sparkline in the empty right half of `.ws-office-board`, and add lightweight click/hover popovers (reusing the exact `.ws-office-pile-panel` CSS pattern!) for both Whiteboard and Blackboard.
- Add unit tests for `walkFacing()` and `tokenSparkline()` in `tests/office.test.js`, plus extend `scripts/ui-smoke.mjs` to mount a seeded project and assert the office, whiteboard, token board, sparkline, and Brain Annex render with zero console errors.

---

## Mockup 4: Interactive Failure Post-Mortem & Prompt Coach Chat

*(Resolves `docs/next-time/2026-11-30-failure-review-prompt-tips.md`)*

### Background (Problem Solved)
When a project task gets stuck (`run.status === "stuck"`), needs the user (`run.pausedFor === "needs-you"`), or errors (`run.pausedFor === "error"`), non-technical users see raw check failures without knowing *why* it broke or *how to rewrite their prompt*.
Our live `qwen3:8b` benchmark (Test 2C) ran in **2.88 s ($0.00)** and revealed one critical requirement: the post-mortem system prompt **must state Roundtable's actual capabilities** (no built-in web browsing, no built-in email/logins unless an MCP tool server is connected) so the rewritten prompt actually works on retry.

### UI & Flow Mockup
```text
[Workspace Action Bar -- shown when run is stuck, pausedFor="needs-you", or pausedFor="error"]
+-------------------------------------------------------------------------+
| Task 1 failed after 3 rounds.                                           |
| [Try again]   [Plan again]   [Explain this failure]                     |
+-------------------------------------------------------------------------+
                                        |
                                        v  (1 click -- never auto-spends)
[Opens a real Chat thread (linked to this project) with standard Model Picker]
+-------------------------------------------------------------------------+
| Failure review: Stock Dashboard (Task 1)   Model: [Qwen3 8B (free) v]   |
+-------------------------------------------------------------------------+
| Coach (Qwen3 8B - free):                                                |
|                                                                         |
| Why it failed                                                           |
| The done checks required live Yahoo Finance data and daily emails,      |
| which Roundtable's seats cannot access without a tool server.           |
|                                                                         |
| Tips for next time                                                      |
| 1. Ask for sample or CSV-imported prices unless a web tool is added.    |
| 2. Replace "email me" with a local summary report or reminder file.     |
| 3. Keep done checks measurable against files inside the project.        |
|                                                                         |
| Suggested prompt                                                        |
| > Build a local stock tracker dashboard that loads AAPL history from    |
| > sample-prices.csv and generates a daily-alert.md summary report.      |
|                                                                         |
| [Copy prompt]   [Use as new goal]   [Explain further]                   |
+-------------------------------------------------------------------------+
| [ Ask a follow-up question...                                  ] [Send] |
+-------------------------------------------------------------------------+
```

### Design Decisions & Minimal-Change Scope
1. **Trigger:** Button-triggered (`"Explain this failure"`) on `actionBar` and failed task cards in `workspaceView.js` (predictable, $0 until clicked). Optional Settings toggle (`settings.failureCoach`, default on) + preferred coach model (auto-picks: first local Ollama model -> `deepseek-chat` -> user choice via standard `modelPicker.js`).
2. **Budget safety:** Paid fallback checks `canSpend` / shows estimated cost before sending.
3. **Compact failure packet (`src/lib/workspace/failureCoach.js`, pure, tested):**
   - Collects: original goal, failed task title & done checks, all review round verdicts from `project.messages.filter(m => m.kind === "review" && m.task === task.n)`, Builder's last handoff/note (truncated to ~1,500 chars total so an 8B local model handles it fast), plus a 3-line Roundtable capability block.
4. **Reuses existing Chat view:** Creates a project-linked chat (same pattern as `discussFromCompare` in `chatView.js`) so model switching, `"Explain further"` follow-up button, and normal follow-up questions work out of the box with minimal new UI code.

---

## Mockup 5: 3D Print Studio -- Built-In STL/G-Code Preview, CLI Slicing & Safe Printer Connect

### Background (Current Capability Audit)
What Roundtable **already has**:
- `print3d` project template (`src/lib/brain/projects.js:55-59`, `src/lib/workspace/templates.js:46-49`) with parametric `model.scad`, `printing.md`, and 5 solid done checks.
- Allowlisted OpenSCAD CLI export (`openscad -o model.stl model.scad`) in `actions.js:64-101` and `project_fs.rs:779,923-957`, plus `OpenSCAD` and `FreeCAD` MCP presets (`src/lib/mcp/servers.js:20-22`).

What is **missing**:
1. **No 3D Visual Preview:** `workspaceView.js:1878-1896` only previews `.html` files. Opening a 3D print project shows *"Nothing to preview yet"* even after `model.stl` or `model.gcode` is created.
2. **No G-code Slicing:** `ALLOWED_PROGRAMS` only includes `openscad` (`.scad -> .stl/.3mf`), not a CLI slicer (`prusa-slicer-console` or `orca-slicer`) to slice `.stl -> .gcode`.
3. **No 3D Printer Connection:** No one-click `"Open in Slicer"` handoff and no MCP preset / physical-safety approval gate for network printers (Klipper/Moonraker, OctoPrint).

### Visual Mockup (Project Right Panel -> Preview Tab when `.stl` or `.gcode` Exists)
```text
[Plan]  [Files]  [Preview (active)]
+-------------------------------------------------------------------+
| 06  3D PREVIEW   [model.stl v]   [Wireframe] [Reset] [Open Slicer]|
+-------------------------------------------------------------------+
|                                                                   |
|              /-------------\                                      |
|             /   o       o   \     (Drag to orbit, scroll to zoom) |
|            |=================|                                    |
|            +-----------------+    Bed: 220 x 220 mm (grid)        |
|        _.-'-------------------'-._                                |
|                                                                   |
|  Size: 40.0 x 30.0 x 10.0 mm   |  Triangles: 1,248  |  Fits bed   |
+-------------------------------------------------------------------+
| When viewing model.gcode:                                         |
|  Layer: [========o-----] 42 / 68 (8.4 mm)   Est: 34m | 11.2g PLA  |
|                                                                   |
|  [Slice to G-code...]   [Send to Printer (asks first)...]         |
+-------------------------------------------------------------------+
```

### Architecture & Safety Design (Low-End PC Friendly, Zero Heavy Bloat)
1. **Phase A -- Zero-Dependency 3D Preview (`src/ui/preview3d.js`, ~250 lines):**
   - Pure JS binary + ASCII `.stl` parser & `.gcode` layer-path parser rendered on `<canvas>` (2D isometric/orbit painter's algorithm or lightweight WebGL, zero external npm bundles, runs smoothly on 8 GB non-GPU laptops).
   - Shows bounding box in mm, triangle count, manifold/empty check, bed wireframe overlay (220x220 / 256x256 mm selectable), and for `.gcode`: layer slider + time/filament readout parsed from header comments.
   - Adds a 1-click **`Open in Slicer`** button (`project_open` / OS file open) that hands `.stl`/`.3mf` straight to OrcaSlicer, Bambu Studio, PrusaSlicer, or Cura (works with **every** printer brand on day 1).
2. **Phase B -- Safe CLI Slicing (Optional, behind Approve Gate):**
   - Allowlist `prusa-slicer-console` and `orca-slicer` in `actions.js` & `project_fs.rs` with strict `slicerArgsProblem()` (mirroring `openscadArgsProblem()`: only `--export-gcode`, `--load <profile.ini inside project>`, `-o <out.gcode inside project>`, `<in.stl|3mf inside project>`).
   - Also allow safe OpenSCAD render flags (`--imgsize`, `--camera`, `--autocenter`, `--viewall`) so Builder can render PNG snapshots for a vision-capable Reviewer to visually inspect the part!
3. **Phase C -- Direct Network Printer Connect via MCP (Klipper/Moonraker & OctoPrint):**
   - Add ready-made presets in `src/lib/mcp/servers.js` for local **OctoPrint** and **Moonraker (Klipper)** MCP servers (using existing `mcp_allow_url` + DPAPI-locked API keys).
   - Add a mandatory **`printGate()`** in `src/lib/workspace/gates.js` (just like `pushGate`): agents can upload/inspect status, **never** heat or start a physical print without an explicit human confirmation card (*"Verify print bed is clear and filament is loaded before starting"*).
