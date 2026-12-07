# Roundtable: owner's guide

Version 1.0.3 · updated 2026-12-07. Public feature list: `README.md`. Session status: `handoff/CURRENT.md`.

## What it is
A Windows desktop app where local (Ollama) and cloud AIs (Claude, OpenAI, DeepSeek, Gemini, xAI and more) work in one place with your own keys: chat, compare answers, run project teams, and keep a Markdown "Brain" of notes.

## Pages
| Page | Purpose |
|---|---|
| Home | Today's spend, project starters, connections, calendar, quick capture, tasks, focus timer, cost charts. |
| Home > Schedules | Timed reminders and AI tasks (once, daily, weekdays, chosen days, every N hours) while the app is open. Answers saved to `Brain\schedules\<name>-<id>\` (an answer that looks like it holds a key is not saved; History says why), shown in Usage as "Schedules". Monthly limit (default $2.00; Perplexity per-search fees not counted), skipped in Private mode, missed runs run once on open. Saved in `roundtable-data.json` (settings). |
| Chats | One AI or several: compare, combine, discuss, Team mode. Files, pictures, canvas. |
| Projects | A Lead plans, a Builder makes files, a Reviewer checks, in a real folder. Tabs **Team \| Output**, a **Files & Preview** pane, the **Guardrails Ribbon** and the office view. Free syntax and 3D fit checks run before any paid review. Cost is shown before every run. |
| Brain | Markdown notes: list, map, 3D map, editor, health check, suggestions, Tidy up. Frontmatter (tags, status), backlinks and a local graph. |
| Train | Agent rules, Growth Mode (Manual by default), what agents may capture, starter rules R1-R7, suggested rules after a run, local rule test. |
| Agents | Saved roles, portraits, models, spending limit. |
| Usage | Calls, tokens and cost per AI, question and project. CSV export. |
| Settings | Keys, models, MCP tools, theme, private mode, Calm office, Explain this failure (Failure coach), Break-room weather, log folder. |

Keys: **Ctrl+K** go to · **Ctrl+Shift+N** capture · **Ctrl+B** list · **Ctrl+S** save · **Esc** close.

## Where your data lives
| What | Where |
|---|---|
| Brain | `Documents\Round Table Brain` |
| Projects | `Documents\Round Table Projects` |
| Chats, settings, usage | `%APPDATA%\com.brucietheg.roundtable\roundtable-data.json` |
| API keys (encrypted) | same folder, `api-keys.json` |
| Note history, checkpoints, pictures, canvas | same folder (`brain-history`, `checkpoints`, `pictures`, `canvas`) |
| Log | Settings > About > Open the log folder (`logs\roundtable.log`, keys blanked out) |
| Installed app | `A:\Program Files\Roundtable` |

## Run audit (2026-12-01)
141 AI calls, **$2.41** in total, across 6 projects (from each project's `.roundtable/project.json` and the cost events in `roundtable-data.json`).

| Project | Outcome | Cost | Main issue |
|---|---|---|---|
| autopilot-test | Done, first try | $0.02 | A review-only task was given to the Builder, so the checking was paid for twice |
| savings plan | Done | $0.13 | One 10.7k-token answer (a third of the cost); a 4.8 KB README |
| example-project | Done after 1 fix round | $0.12 | No printer was named |
| home-budget | **Unfinished** (stopped at the $1 limit) | $1.64 | 5 plans, 7 failed reviews; reviews alone cost $1.11 |
| laptop-stand | Stuck at "running" (app closed) | $0.38 | The Builder answered empty 3 times; each empty answer still got a paid review |
| token-test | Ready, not run | $0 | Made-up sources passed review; blank README passed |

**Root causes and fixes** (as of 2026-12-01; tests then 857/857, UI 133/133):
1. Old task notes filled the prompt budget and pushed out the real files, which caused false "not shown" fails. Now only the current plan's notes are sent.
2. Empty Builder answers went to a paid review. Now the Lead gets one rescue (retry or reassign), then the run asks you.
3. The Builder copied Brain paths (`projects/...`) into projects and ran look-around commands. A rule now forbids both.
4. Each "Next request" made the Lead re-plan the whole goal. Now it plans only the newest request.
5. Output was too long. READMEs are now under ~150 words, notes ~300, the Lead's summary at most 5 sentences, one-AI answers ~300.
6. Retries duplicated team-log lines. A retry now replaces the old line.

**Biggest remaining lever (your call):** cheaper Reviewer and Lead models. One review costs about $0.05-0.085 on gpt-6.2-astra and about $0.0015 on deepseek-chat.

## Testing
1. Follow `docs/TESTING-CHECKLIST.md`, newest sections first (4t, 4s, 4r...).
2. For cheap tests, use local Qwen3 8B (free) or DeepSeek Flash. Usage shows every call.
3. When something breaks, note the page, what you did, what you expected, what happened and the time, then check the log.
4. Delete test projects when you're done: Projects > Files & Preview > More > Delete project. The folder moves to `Documents\Round Table Projects\.deleted`.

## How we work
1. Agree on the fix list first; anything visual gets a mockup. New ideas go into `ROADMAP.md` first and are built only after you say "build".
2. Claude builds, the `reviewer` checks, then it's committed.
3. Install only when you want to test. Push to GitHub only after you say so.
4. No new dependencies without your OK, no telemetry, keys stay on your PC.
