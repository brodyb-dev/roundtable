# Roundtable: the owner's guide

Updated 2026-12-01 (version 1.0.3). The plain-English version: what the app does, where your stuff lives, and how to test it. The full public feature list is in `README.md`.

---

## What Roundtable is

A Windows desktop app where several AIs work for you in one place: local free models (Ollama) and cloud AIs (Claude, OpenAI, DeepSeek, Gemini, xAI and more) using your own keys or subscriptions. It's meant to be your **second brain**: it remembers your notes, plans projects, and helps you actually finish things.

## The pages (left rail)

| Page | What it does |
|---|---|
| **Home** | Your day: a still **Today $x** spend pill, four one-click project starters, a **Connections** card (saved API keys, signed-in plans, live Ollama status), a month calendar of due tasks, quick capture (Ctrl+Shift+N) into an inbox, your tasks from every project, "What should I do now?", a 25-minute focus timer, the morning note, the weekly review, token and cost charts. Customize hides/shows cards; cards can be resized. |
| **Chats** | Chat with one AI or several. Shows which Brain notes go with a message before sending. Compare answers side by side, "Where do they disagree?", Combine, Discussion, and Team mode (a Manager plans and hands steps to agents). Attach files and pictures, paste screenshots, Snap screen. Long code, tables and web pages open in the **canvas** beside the chat. |
| **Projects** | A team of AIs works on a real folder (Documents\Round Table Projects). Even before opening a project, a live **ambient office** shows the team ready to work. Simple mode = one AI for life tasks; Team mode = Lead plans, Builder makes files (with free local syntax and 3D fit checks before paid review), Reviewer checks. **Note-card planner:** during planning (before Run), the note cards expand inline with each seat's AI picker, tasks, done checks, pencil Edit buttons, and a `+ Add agent` card, then collapse back to clean note cards once running. **Agent office & Brain annex:** smooth walking, solid steel fridge, readable whiteboard/token-board reader cards with burn-rate sparkline, visitor walking in/out through the front door, and a `[x] Results: check Output` whiteboard check-off + Lead `RESULTS PUBLISHED` cue when done. Includes **Explain this failure** chat on stuck tasks, one-click lesson suggestions, **Try another way** checkpoint branching, and **3D Print Studio** (`.stl`/`.gcode` 3D preview with pop-out build-table framing, verified standard printers + custom X/Y/Z build table, hard build-volume boundary sent to Lead/Builder/Reviewer, **Save PNG** snapshot, **Download**, and **Open in Bambu Studio** / default slicer). Cost is shown before anything runs; sub-cent spending limits work. |
| **Brain** | Your notes (Documents\Round Table Brain), plain Markdown files you can also open in Notepad. List, Constellation map (drag & pin notes, live synapse beams), 3D map, or Note editor. Includes **Check Brain health** (flags oversized/stale notes and broken links), Suggestions with Waiting + Recently approved Undo, right-click Delete to Recycle Bin, and Tidy up. |
| **Train** | Its own page on the rail: manage per-job agent rules (`me/agent-rules.md`), pick Growth Mode (Manual default, Guided, Auto-grow), toggle what agents may capture (sources, assets, learnings), run a free local **Test my rules** check with Ollama, and browse seven sourced training principles. |
| **Agents** | Saved roles (Research Agent, Software Engineer, Reviewer, etc.), each with 14 pixel-person portraits, instructions and model. Team settings and spending limit. |
| **Usage** | Calls, tokens and cost per AI, per question and per project; answers table; cache-hit savings; CSV export. |
| **Settings** | Connect AIs (keys, subscriptions, local runtimes), models (recommended + Show all, retired-model warnings with a one-click switch), tools (MCP servers with per-seat scoping and mandatory printer physical-safety prompts), pictures, Failure coach toggle, Calm office toggle, theme and text size, private mode (local only), About and the log folder. |

Handy keys: **Ctrl+K** Go to anything · **Ctrl+Shift+N** quick capture · **Ctrl+B** hide/show the list · **Ctrl+S** save a note · **Esc** closes panels.

## Where your stuff lives

| What | Where |
|---|---|
| Brain notes | `Documents\Round Table Brain` |
| Project folders | `Documents\Round Table Projects` |
| Chats, settings, usage | `%APPDATA%\com.brucietheg.roundtable\roundtable-data.json` |
| API keys (encrypted with your Windows account) | `%APPDATA%\com.brucietheg.roundtable\api-keys.json` |
| Earlier versions of notes, checkpoints, pictures, canvas | same app-data folder (`brain-history`, `checkpoints`, `pictures`, `canvas`) |
| Error log | Settings > About > Open the log folder (`logs\roundtable.log`; keys are blanked out) |
| Installed app | `A:\Program Files\Roundtable` |

## Testing today: how to get the most out of it

1. **Follow the list:** `docs/TESTING-CHECKLIST.md`. Newest sections first: **4s (CAD pop-out build table, custom build volume, hard agent boundary & run-loop audit)**, **4r (measured 3D fit check)**, **4q (late-night audit, office polish, note-card planner & 3D Bambu Studio)**, 4p, 4o, 4n, 4m, 4l, then 4k Brain clean-up.
2. **Watch cost:** paid AIs show a price first. For cheap tests use local Qwen3 8B (free) or gpt-6.1-terra / DeepSeek Flash. Usage shows every call.
3. **When something breaks, note:** the page, what you clicked, what you expected, what happened, and the time. A screenshot helps. Then open the log folder (Settings > About); the newest lines usually say why.
4. **Test projects in Projects** (safe to delete with Files > Delete project when you're done): "Home budget" and "Autopilot test" (both made by Claude's live DeepSeek checks).
5. **Ideas while testing:** write them down; next session we'll add them to `ROADMAP.md` first and build after you say "build".

## How we work on it (your rules)

- We agree on the fix list first; anything visual gets a mockup first.
- Claude builds, the `reviewer` checks, then it's committed. Installing only when you want to test. **Pushing to GitHub only after you say so.**
- No new dependencies without your OK. No telemetry. Keys stay on your PC.
