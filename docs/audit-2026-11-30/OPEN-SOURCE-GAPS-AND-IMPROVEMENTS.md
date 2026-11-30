# Open-Source Multi-Agent / Brain Comparison & Improvement Suggestions (2026-11-30)

> Extends `docs/research/open-source-review.md` (which covered chat clients & MCP servers on 2026-11-28) by comparing Roundtable against modern **multi-agent workforce frameworks**, **persistent AI brain/memory systems**, **handoff protocols**, and **failure-recovery loops**.

---

## 1. Comparison: Roundtable vs. Open-Source Multi-Agent & Brain Ecosystem

| Category / Project | Core Pattern | What Roundtable Already Has | Key Gap in Roundtable |
|---|---|---|---|
| **CrewAI** (MIT) | Role-based teams (role + goal + backstory), structured Flows + free-form Crews | Seats (`Lead`, `Builder`, `Reviewer`, `Researcher`), custom Agents, Templates, Team links | No explicit per-seat **goal** line or hard **handoff schema**; custom extra seats (`Builder 2`) unreachable via `@mention`. |
| **LangGraph** (MIT) | Stateful directed graph, durable checkpointing, `interrupt()` human-in-the-loop, time-travel fork | Durable `project.json` pause/resume, approval gates, git checkpoints + Undo | No **"Try another way" checkpoint fork** (branching from a prior checkpoint to compare two runs); sequential task list only (no parallel DAG execution of independent tasks). |
| **AG2 / AutoGen** (MIT) | Conversational multi-agent group chat + code execution feedback loop | Discussion mode (1-5 rounds), Workspace Builder <-> Reviewer loop, Lifelines (`<rt-ask>`) | Lifelines repeat full prompt without files/Brain/rules; no automatic **run-tests-and-fix** verification loop (commands always wait on manual click even for read-only/safe checks). |
| **MetaGPT** (MIT) | SOP-driven software company with structured artifacts (PRD -> Design -> Code -> QA) | Lead Intake -> Researcher note -> Builder files -> Reviewer checks | Handoffs are loose 700-char prose (`<handoff>`) instead of a structured contract (assumptions, constraints, exported symbols, verification checks). |
| **OpenHands** (MIT) | Sandboxed coding harness + unified control of CLI agents (Claude Code, Codex) | Workspace approvals + `cli.rs` Claude Code/Codex runner | CLI agent mode (`runAgent`) drops ALL Brain notes, `me/agent-rules.md`, `corrections.md`, and Agent persona instructions (`loop.js:921,932`). |
| **Letta / MemGPT** (Apache-2.0) | OS-style tiered memory (always-in-context core blocks vs archival paged search) + sleep-time consolidation | Brain 3-tier memory, `<rt-brain-search>` / `<rt-brain-read>` on-demand paging, idle local Groomer | `SEAT_BRAIN_BUDGET` can evict `me/agent-rules.md`; `ollama.js` omits `num_ctx` (silently truncates prompts at 2k-4k); 20 KB hard file cutoff silently drops grown notes. |
| **Mem0 / Zep (Graphiti) / Cognee** | Semantic + temporal + **procedural memory** (turning corrections into enforceable behavior) | `corrections.md`, `me/agent-rules.md`, `<rt-brain-learn>`, Growth Modes, Constellation graph | **Procedural rule delivery is broken** in 8 places (Reviewer, Lead intake/rescue/summary, Lifelines, Simple mode, CLI mode); `learnings/` excluded from `findReusableAssets()`; append-only notes truncate newest entries first. |
| **Goose** (Apache-2.0, Linux Foundation) | Local-first desktop MCP agent harness with Autonomous / Smart / Manual permission modes | MCP client (2026-07-28 + legacy), per-tool approval, OpenSCAD/FreeCAD/Excel/Word presets | Streamable HTTP MCP hangs on open SSE streams (`servers.js:151`); `looksLegacy()` masks auth/network errors; no **intelligent tool trimming** when multiple MCP servers are connected; no native tool-calling path. |
| **OpenAI Agents SDK / Claude Agent SDK / Google A2A** | Typed `handoff()` contracts, context engineering, prompt caching (`cache_control`), capability cards | Cache-ordered prompts (`workPrompt`, `reviewPrompt`, `messageSeat`) | **Anthropic `cache_control` not wired** in `claude.js` (paying 100% input cost on rounds 2-3 despite cache-ordered prompts); `claude.js:150` mis-bills cache-read tokens at 1x. |
| **Reflexion** (Research pattern) | Actor -> Evaluator -> Self-Reflection post-mortem -> episodic rule update | Reviewer pass/fail + `leadRescue` | `leadRescue` overwrites Reviewer failure details; no user-facing **Failure Post-Mortem + Prompt Coach** (`docs/next-time/2026-11-30-failure-review-prompt-tips.md`). |
| **Cherry Studio / AnythingLLM / LibreChat** | Multi-model desktop workspace, RAG citations, conversation branching, web search | Compare, Brain "What it saw", Projects, Canvas | No **web search MCP** (Tavily + Fetch), no **conversation edit/branch**, no **clickable "Sources used" note chips** on project tasks, no **read-aloud**. |

---

## 2. What Roundtable Already Does Better Than Most Alternatives

1. **Non-technical UX + Low-End PC Discipline:** Tauri v2 + vanilla JS (~190 MB RAM, no Docker/Python required, no GPU required, cloud-only path).
2. **Strict Local Privacy & Cost Transparency:** DPAPI-encrypted keys, zero telemetry, pre-run cost estimates, per-model retirement alerts, explicit approval gates for destructive/external actions.
3. **Visual Observability Without Jargon:** Pixel Office + Brain Constellation + Synapse Beams + Train page make multi-agent state legible to beginners (CrewAI/LangGraph/AG2 are developer-only).
4. **Honest Safety Architecture:** Git-backed checkpoints outside the project folder + Recycle Bin Brain deletes + dual JS/Rust path validation.

---

## 3. Ranked Improvement Suggestions (Minimizing Code Churn)

### Tier 1 -- High Impact, Minimal Code Change (Recommended Next After P0/P1 Fixes)

1. **Wire Anthropic Prompt Caching (`src/lib/providers/claude.js`):**
   - Prompts are *already* ordered static-first (`workPrompt`, `reviewPrompt`, `messageSeat`). Adding `cache_control: { type: "ephemeral" }` on system + static file blocks (and fixing `claude.js:150` cache-read cost math) cuts multi-round Claude token bills by 50-80% with ~20 lines of code.
2. **Include `learnings/` in Cross-Project Reuse (`src/lib/workspace/seatBrain.js:179`):**
   - Expanding `findReusableAssets` to include `learnings/` (in addition to `assets/` and `sources/`) closes the compounding-learning loop with a 1-line regex change (`^(assets|sources|learnings)\/`).
3. **Structured Predecessor Rule Contract (`src/lib/workspace/plan.js`, `loop.js`):**
   - Extend `<handoff>` guidance to 3 crisp fields (`Assumptions`, `Rules for next seat`, `Watch out for`) and pass predecessor handoffs from `task.uses` to the **Reviewer** too (so the Reviewer verifies compliance with Task 1's rules, not just Task 2's own summary).
4. **Explicit Ollama `num_ctx` (`src/lib/providers/ollama.js:145`) -- PROVED LIVE:**
   - Live test on `qwen3:8b` with a 21,977-char (6,822-token) prompt proved current `ollama.js` silently truncates at **2,050 tokens**, wiping out the top system rule and returning garbled `"MAND; }"`. Passing `options: { num_ctx: 8192 }` (scaled by `state.ramGb`: 4096 on <=8 GB, 8192 on 12-16 GB, 16384 on 24+ GB) restored all **6,822 tokens** and 100% rule recall.
5. **Prevent Duplicate Review Tasks (`src/lib/workspace/plan.js:48`):**
   - Add one sentence to `intakePrompt`: *"Do not create separate 'check' or 'review' tasks; the Reviewer automatically checks every task."* (Solves `CLAUDE-HANDOFF.md` #10.)
6. **Per-Seat MCP Tool Scoping + One-Click Tavily/Fetch Web Search (`src/lib/mcp/servers.js`):**
   - Fixes the Researcher's #1 limitation (no live web lookup) AND prevents multi-server tool schemas (3k-6k tokens/turn) from choking 8B local models by letting servers bind to specific seat roles (Researcher -> web search, Builder -> OpenSCAD/Excel/Slicer, Reviewer -> read-only).
7. **Free Zero-Token Pre-Review Lint/Syntax Gate + Compact Project Outline Map (`src/lib/workspace/loop.js`):**
   - Run a 0-token local syntax check on `.js`/`.json`/`.html` before paying for a Reviewer LLM call (bouncing syntax errors straight back to Builder for `$0.00`), and prepend a ~150-token Aider-style file/symbol outline so seats see the whole project without truncating full file dumps.
8. **Brain Health Lint ("Contradiction & 20 KB Size Check", `src/ui/groom.js`, `src/lib/brain/store.js`):**
   - Extend free local Groomer + add a 1-click **"Check Brain health"** button on the Brain page to flag notes nearing `store.js:517`'s `20 KB` silent cutoff, stale dated notes superseded by newer ones, and broken `[[wikilinks]]`.
9. **Checkpoint Forking ("Try Another Way", `src-tauri/src/project_fs.rs`, `src/ui/workspaceView.js`) + Live Cloud/Desktop Smoke Checks:**
   - Leverage existing git-backed checkpoints to branch a project at any prior step (LangGraph / Msty pattern) without risking the current working result. After P0 fixes land, run one `$0.002-$0.004` DeepSeek live check (under `$0.005`) and one packaged Tauri desktop verification (DPAPI, `rtpreview://`, Origin stripping).

### Tier 2 -- Medium Effort, High User Value (From Vision Doc & Open-Source Review)

8. **Failure Post-Mortem & Prompt Coach Chat** (`MOCKUPS-MAJOR-CHANGES.md` Mockup 4).
9. **"Why Did It Do That?" Provenance Line on Task Cards:**
   - `seatSystem` already knows the exact `notes`, `rules`, `assets`, and `handoffs` injected. Store `{ notesUsed, rulesCount, handoffsUsed }` on each task result and display one quiet expandable line per task card (zero extra tokens).
10. **Pre-Run Micro-Clarifier + Universal Task Recipes:**
    - Cap Lead intake questions at 2 clickable choices + `"Just start with defaults"`; bundle domain presets (3D Print/OpenSCAD, GIS Map, Spreadsheet, Report, App) that auto-select seats, Brain scope, and measurable done checks.
11. **Deliverables Strip at Top of Finished Projects:**
    - Pin the final output files (`.stl`, `.html`, `.xlsx`, `.pdf`, `.png`) at the top of Output view with `Open`, `Show in Folder`, and `Save Asset to Brain`.
12. **Visual Verification ("Eyes") for Non-Code Outputs:**
    - Auto-attach rendered PNG previews (OpenSCAD `--imgsize`, HTML screenshot, chart PNG) when Reviewer's model has `canSee: true`.
13. **Conversation Edit & Branch ("2 of 3" Tree Switcher) + Offline Read-Aloud:**
    - Top user-expected features from Msty/LibreChat/Open WebUI; zero background token spend.

### Tier 3 -- Structural Maintainability (Only When Touching Those Files)

14. **Incremental Monolith Splits:** When adding major features to `workspaceView.js` (114 KB / 1,903 lines), `officeView.js` (92 KB / 1,344 lines), or `loop.js` (82 KB / 1,299 lines), extract pure sub-modules (like `teamRoutes.js` and `seatBrain.js` already did cleanly) rather than doing risky big-bang rewrites.
15. **Expand `scripts/ui-smoke.mjs` Coverage:** Seed 1 in-memory demo project so `test:ui` also exercises `officeView.js`, `brainAnnex.js`, `synapseBeams.js`, token board, failed-checks pile, and light theme automatically.

---

## 4. Agent Learning Benchmark vs. Top AI Engineering Practices (Live Tested 2026-11-30)

Roundtable's `Train` page (`src/lib/brain/trainingGuide.js`) already cites top engineering frameworks (Anthropic Context Engineering, Andrej Karpathy's LLM Wiki & coding agent skills, OWASP ASI06). We ran a live cross-project transfer test with local `qwen3:8b` (`$0.00`) to measure how closely Roundtable's runtime matches those engineering standards:

| Top-Engineer Pattern | Source | Roundtable Status (Live Verified) | Minimal Upgrade |
|---|---|---|---|
| **Compounding asset & lesson library** | Karpathy LLM Wiki / Letta | **Partial:** `qwen3:8b` emitted valid `<rt-brain-learn>` tags for both `assets/` and `learnings/`, and Project 2 applied them (`3.4 mm` M3, `1.6 mm` wall, `0.4 mm` chamfer). **Gap:** `findReusableAssets()` (`seatBrain.js:179`) ignores `learnings/`, so lessons only load when exact filename/body words match `pickNotes()`. | Expand regex at `seatBrain.js:179` to `/^(assets\|sources\|learnings)\//i` and match frontmatter `tags:`. |
| **Temporal recency ("newer wins")** | Karpathy LLM Wiki / Zep | **Partial:** When both notes fit in context, `qwen3:8b` obeyed the newer `2026-11-30` note over `2026-03-01`. **Gap:** `context.js:149` and `seatBrain.js:188` sort ties alphabetically, so an older note can evict a newer one in a larger Brain. | Parse `date: YYYY-MM-DD` frontmatter and sort newer dates first before alphabetical tie-breaking. |
| **Procedural rule enforcement (all roles)** | Anthropic Context Engineering / Mem0 | **Broken for 50% of calls:** Builder/Researcher receive rules, but Reviewer, Lead intake/rescue/finish, Lifelines, Simple mode, and CLI Builder drop them (P0-1). | Wire unified `seatSystem()` + dedicated mandatory-rules block outside soft Brain disclaimer (Mockup 1). |
| **Reflexion (learning from failures & retries)** | Reflexion / OpenHands | **Missing:** `<rt-brain-learn>` only runs when a task passes; Reviewer fix rounds and failed runs never distill reusable lessons. | Offer a 1-click "Save lesson to Brain" suggestion after multi-round fixes or failed-task post-mortems (Mockup 4). |
| **Automated rule evals ("clear checks")** | Anthropic / Karpathy | **Missing:** Users have no way to verify whether a new rule in `me/agent-rules.md` actually changes agent behavior. | Add a free local Ollama **"Test my rules"** button on the Train page running a tiny 1-turn rule check. |

---

## 5. 3D Printing Capability Audit (STL, G-Code, Visual Preview & Printer Connect)

| Capability | Current Status in Roundtable | Recommended Minimal Path (See `MOCKUPS-MAJOR-CHANGES.md` Mockup 5) |
|---|---|---|
| **Parametric CAD -> `.stl` / `.3mf`** | **Already works:** `print3d` template (`model.scad`), allowlisted `openscad -o model.stl model.scad` (`actions.js`, `project_fs.rs`), OpenSCAD + FreeCAD MCP presets (`servers.js`). | Keep intact; allow safe OpenSCAD render flags (`--imgsize`, `--camera`, `--autocenter`, `--viewall`) so vision Reviewers can visually inspect parts. |
| **3D Visual Preview (`.stl` / `.gcode`)** | **Missing:** Preview tab (`workspaceView.js:1878`) only renders `.html` files. | Add lightweight zero-dependency canvas STL/G-code viewer (`src/ui/preview3d.js`) showing shaded mesh, mm bounding box, bed wireframe, and G-code layer slider. |
| **STL -> G-code Slicing** | **Missing:** No slicer in `ALLOWED_PROGRAMS`. | Add 1-click **"Open in Slicer"** button (works immediately with Bambu Studio, OrcaSlicer, PrusaSlicer, Cura) + optional allowlisted CLI slicing (`prusa-slicer-console` / `orca-slicer`) behind strict arg validation & Approve gate. |
| **3D Printer Connection** | **Missing:** No printer presets or physical-action safety gate. | Add ready-made **OctoPrint** and **Moonraker (Klipper)** MCP presets in `servers.js` + mandatory physical-safety `printGate()` in `gates.js` (never heat/start a print without human confirmation). |
