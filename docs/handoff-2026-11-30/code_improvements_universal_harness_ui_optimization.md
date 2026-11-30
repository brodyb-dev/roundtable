# Code Improvements, Universal Harness & UI Optimization

> **Handoff Goal:** Evolve Roundtable from a web-app builder into a **Universal Multi-Agent AI Harness** that can build *anything* (desktop apps, games, 3D-printable STL/CAD models, research, scripts) using minimal tokens, clean modular code, and a calm, top-tier desktop UI (including the **Home tab**).

---

## 1. Universal "Build Anything" Harness Architecture (With Open-Source Reference Repos)

Roundtable already has the right Tauri + Rust foundation (`src-tauri/src/mcp.rs`, `project_fs.rs`, `cli.rs`, `brain.rs`). To let non-technical users build **anything** without fighting terminal commands, organize Projects around **Capability Packs (Blueprints)** that auto-configure the team, system prompts, verification loop, and MCP tools.

### A. Core Multi-Agent Harness & Token-Efficiency Patterns to Copy
Claude should study and borrow proven patterns from these leading open-source repositories:

- **Goose (Linux Foundation / AAIF, formerly Block)** — [https://github.com/aaif-goose/goose](https://github.com/aaif-goose/goose)
  - *What to borrow:* Rust-backed desktop MCP-first harness designed for **general-purpose tasks beyond code** (research, local automation, data, creative tools). Look at its **auto-compaction threshold** (`GOOSE_AUTO_COMPACT_THRESHOLD`), **prompt-cache TTL handling**, and **70+ MCP extension discovery** pattern.
- **Aider — Repo Map Pattern** — [https://github.com/Aider-AI/aider](https://github.com/Aider-AI/aider) (specifically [repomap.md](https://github.com/Aider-AI/aider/blob/main/aider/website/docs/repomap.md))
  - *What to borrow:* Instead of dumping full source files into every Builder/Reviewer prompt (which wastes huge tokens on real desktop apps and games), generate a **compact symbol map** (file paths + exported functions/classes/modules) and let agents request only the exact files they need to edit.
- **OpenCode** — [https://github.com/anomalyco/opencode](https://github.com/anomalyco/opencode)
  - *What to borrow:* Clean **Plan Agent (read-only)** vs. **Build Agent (full-access)** separation, provider-agnostic model routing, and `AGENTS.md` project instruction conventions.
- **OpenHands (Agent Canvas)** — [https://github.com/OpenHands/openhands](https://github.com/OpenHands/openhands)
  - *What to borrow:* Multi-backend / **Agent-Client Protocol (ACP)** orchestration so Roundtable can drive not just raw LLM APIs, but also local CLI agents (Claude Code, Codex CLI, Gemini CLI, Ollama) inside the same project workspace.

### B. 3D Printing & Parametric STL/CAD (Powered by User Preferences in Brain)
This is a killer differentiator for Roundtable: users describe a part (bracket, organizer, phone stand, enclosure), Roundtable reads their **Brain preferences** (`me/3d-printer.md` — printer bed size, nozzle diameter, tolerance/clearance in mm, preferred units, filament type), generates parametric CAD code, **visually inspects a PNG render**, validates manifold geometry, and exports `.stl` / `.3mf` / `.step`.

- **OpenSCAD-MCP-Server** — [https://github.com/jhacksman/OpenSCAD-MCP-Server](https://github.com/jhacksman/OpenSCAD-MCP-Server)
  - *What to borrow:* Clean stdio/HTTP MCP tools (`create_model_from_scad`, `get_model_preview` returning PNG image content, `export_model` to `.scad`, `.stl`, `.3mf`). Ranked top for 3D-printable CAD quality at low token cost (~$0.50/part).
- **build123d-mcp** — [https://github.com/pzfreo/build123d-mcp](https://github.com/pzfreo/build123d-mcp)
  - *What to borrow:* Incremental Python CAD loop ("build one feature -> render PNG -> measure bounding box/volume/holes -> `validate()` printability -> export STL/STEP"). Dramatically improves CAD validity by giving the AI "eyes" and measurements before exporting.
- **openscad-agent** — [https://github.com/iancanderson/openscad-agent](https://github.com/iancanderson/openscad-agent)
  - *What to borrow:* Versioned iteration workflow (`model_001.scad` -> `model_001.png` visual critique -> `model_002.scad`) with automatic non-manifold geometry checks.
- **mcp-printable-rs** — [https://github.com/chrisbennight/mcp-printable-rs](https://github.com/chrisbennight/mcp-printable-rs)
  - *What to borrow:* A Rust-native MCP architecture unifying OpenSCAD, CadQuery, Blender, and **OrcaSlicer** preparation—great architectural inspiration since Roundtable's backend is already Rust/Tauri.

### C. Games & 3D Asset Creation (Not Just Browser HTML5)
- **Godot MCP** — [https://github.com/Coding-Solo/godot-mcp](https://github.com/Coding-Solo/godot-mcp)
  - *What to borrow:* Closed feedback loop for real 2D/3D indie games—agents create scenes, attach nodes/sprites, launch Godot in debug mode, capture console errors, and fix scripts automatically.
  - *Security note for Claude:* Always use `execFile` / `Command::new` with argument arrays (never shell string interpolation—see CVE-2026-25546 fix in `godot-mcp` >= v0.1.1).
- **MCP for Blender** — [https://github.com/ahujasid/mcp-for-blender](https://github.com/ahujasid/mcp-for-blender)
  - *What to borrow:* Socket-bridge addon letting agents write Blender Python (`bpy`) for 3D models, PBR materials, rigging, and `.glb`/`.blend` exports.
- **Awesome 3D Skills (Curated Security-Graded Directory)** — [https://github.com/zhuyansen/awesome-3d-skills](https://github.com/zhuyansen/awesome-3d-skills)
  - *What to borrow:* Benchmarks and security-graded MCP server recipes for Blender, Unity, Godot, Unreal, FreeCAD, OpenSCAD, and Three.js so Roundtable can offer a one-click **"Install Tool Pack"** list inside Settings -> Tools.

### D. Native Desktop Apps & Local Verification Loops
- Add **Project Blueprints** in `src/lib/workspace/templates.js` so users aren't limited to HTML/JS:
  1. **Web App** (existing preview loop)
  2. **Desktop App** (Python/PySide/Tkinter or Tauri/Electron scaffold + automated run/test check via `cli.rs`)
  3. **Indie Game** (Godot via `godot-mcp`, Pygame, or Canvas/Three.js with asset pipeline)
  4. **3D Print / STL Part** (OpenSCAD or `build123d` + PNG render check + Brain printer preferences)
  5. **Research, Docs & Spreadsheets** (Markdown, CSV, DOCX/PDF export with Researcher + Reviewer fact-check)
- **Visual/Executable Verification Loop:** For *any* non-web project (STL, Game, Desktop App), give the Reviewer a **real artifact to inspect** (the rendered PNG preview of an STL, the Godot/Python exit code + stderr log, or the unit test output) instead of judging code blind.

---

## 2. Break Up Monolith Files & Unify Prompt Budgeting

Three files currently exceed 260 KB combined and should be split incrementally along the seams you touch:

| File | Current Size | Suggested Split |
| --- | --- | --- |
| `src/ui/workspaceView.js` | ~109 KB | `workspaceShell.js`, `workspacePlanTab.js`, `workspaceSeats.js`, `workspaceTimeline.js`, `workspaceControls.js` |
| `src/ui/officeView.js` | ~83 KB | `officeRenderer.js` (canvas/draw loop), `officeScene.js` (rooms, furniture, props), `officeActors.js` (movement, Lifeline & handoff animations) |
| `src/lib/workspace/loop.js` | ~71 KB | `loopPrompts.js`, `loopRunner.js`, `loopHandoff.js`, `loopFiles.js` |

### Unified Prompt & Token Budget Manager (`src/lib/promptBudget.js`)
- Centralize prompt assembly across `loop.js`, `plan.js`, `brain/context.js`, `orchestrator.js`, and `discussion.js`.
- Enforce **cache-friendly ordering** (static prefix first: system -> project brief -> repo map/files -> dynamic tail: handoffs -> task -> recent chat).
- Automatically deduplicate files/notes across sections (permanently preventing `notes/team-log.md` double-sends).
- Emit a unified `tokenBreakdown` powering both the UI's **"Brain & Files attached"** preview and `tests/token-audit.test.js`.

---

## 3. Hardened Parsers & Low-End Windows Performance

- **Quote-agnostic XML (`plan.js:202`):** Match both `to="..."` and `to='...'` in `ASK`.
- **Safe `<rt-file>` boundaries (`actions.js:36`):** Prevent truncation when a generated file itself contains literal `</rt-file>` text.
- **Windows CRLF-tolerant `<rt-edit>`:** Normalize `\r\n` vs `\n` and trailing whitespace before failing a `<find>` match, and return the closest matching line number in `problems` so Builders self-correct on the next turn without burning retries.
- **Cheap `parseReview` repair (`plan.js:154–164`):** Distinguish malformed JSON (`parse_error`) from an actual failed check so the loop does one tiny format-fix retry instead of a full Builder redo.
- **Disk & CPU hygiene:** Debounce `saveNow()` (`loop.js:137`) by 150–250 ms (flushing immediately on pause/done/error), cache `fileSnapshot()` hashes between rounds when nothing changed, and pause the Office canvas loop completely when hidden.

---

## 4. Deep UI Designer & Home Tab Optimization Spec

Benchmarked against **Linear**, **Obsidian**, **Raycast**, **Cherry Studio**, and **Open WebUI** while preserving Roundtable's neutral graphite dark palette (`tokens.css`) and WCAG contrast discipline:

### A. Home Tab Redesign (`src/ui/todayView.js`, `homeStats.js`, `homeCharts.js`)
Right now the Home/Today view leans toward a stats/telemetry dashboard. For a universal AI harness aimed at everyday users, turn Home into a calm **Mission Control Launchpad**:
1. **Hero "What do you want to make today?" Launcher (Top):** A single focused prompt bar right at the top with **1-click Blueprint chips** underneath (*"Build an App"*, *"Design a 3D Print (STL)"*, *"Make a Game"*, *"Research & Plan"*, *"Compare 2 AIs"*). Typing a goal and hitting Enter auto-picks the right mode (Simple vs. Full Team) and launches straight in—zero setup friction.
2. **Continue Where You Left Off (Middle):** Up to 3 active or recent project cards showing a plain-English status (*"Builder finished Step 2 · Paused at Review"*), exact spend (`$0.06` in `tabular-nums`), and two crisp actions: **Resume** and **Undo last step**.
3. **Quiet System & Budget Strip (Compact Row):** One clean, low-noise bar showing: Month spend vs. cap, Local Ollama status (Ready / Sleeping), and connected Tool Packs (OpenSCAD, Godot, Blender, MCP). Clicking any pill jumps straight to its setup.
4. **Move Heavy Telemetry Charts Below the Fold:** Tuck `homeCharts.js` into a collapsible **"Usage & Insights"** section at the bottom (or keep full charts in the Usage tab) so opening Roundtable feels like stepping into a studio ready to work, not staring at a billing dashboard.

### B. App-Wide UI & User-Friendliness Polish
- **Quiet borders (`tokens.css`):** Keep high-contrast `#77777d` (`--control-border`) strictly on interactive form inputs; soften card/panel dividers to subtle `rgba(255,255,255,0.07)` hairlines (Linear style) to remove visual "boxiness."
- **Calm Topbar Spend Pill (`topbar.js`):** Replace the continuously cycling/animated spend ticker with a **static, quiet pill** (`$1.42` + tiny ring) that reveals the per-model breakdown on hover or click—eliminating peripheral motion fatigue.
- **Two-Mode Progressive Disclosure in Projects (`workspaceView.js`):** Separate **(1) Watch & Guide** (Pixel Office + clean live narrative + Desk Handoff strip + Pause/Undo) from **(2) Setup & Files** (Plan, Seats, Checks, File tree) so active runs feel calm and legible.
- **Pre-Send Context Pills (Obsidian / Cherry Studio pattern):** Show a compact, removable **"Brain & Files attached"** pill strip *above* the composer before sending (e.g., `Brain: Project Brief + 3D Printer Prefs`) so users trust what the AI sees before spending tokens.
- **Plain-English Cost Preview & Smart Model Roles:** Before starting a Project run, show *"Est. ~$0.04–$0.09 · 1 Lifeline per paid task (Unlimited on Ollama)"*. In model pickers, lead with friendly roles (*"Fast & Cheap"*, *"Best Builder"*, *"Free on Your PC"*) with raw model IDs as subtle secondary text.
- **Tabular Numbers & Color Discipline:** Apply `font-variant-numeric: tabular-nums` to every cost, token counter, and timer; keep inactive badges neutral `--raised` grey so the 5 neural accent colors signal *only* active/live states.

---

## 5. Automated Test Coverage to Add (`tests/`)

- `tests/handoff-chain.test.js`: Verify XML + markdown fallback `<handoff>`, truncated responses, Reviewer pass-through, Lifeline limits (1 paid vs. unlimited local + loop guard), and zero duplication with `notes/team-log.md`.
- `tests/brain-workspace.test.js`: Verify project-scoped Brain injection, `me/` domain filtering (e.g., `3d-printer.md` loaded for STL projects), and `<rt-brain-search>` / `<rt-brain-read>` loop safety.
- `tests/token-audit.test.js`: Fail if any prompt duplicates `notes/team-log.md` or exceeds per-task token budgets.