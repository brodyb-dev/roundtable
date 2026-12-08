# Roundtable: owner's guide

Version 1.0.3 · updated 2026-12-07. Feature list: `README.md`.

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

## Testing
1. Follow `docs/TESTING-CHECKLIST.md`, newest sections first (4u, 4t, 4s...).
2. For cheap tests, use local Qwen3 8B (free) or DeepSeek Flash. Usage shows every call.
3. When something breaks, note the page, what you did, what you expected, what happened and the time, then check the log.
4. Delete test projects when you're done: Projects > Files & Preview > More > Delete project. The folder moves to `Documents\Round Table Projects\.deleted`.

## How we work
1. Agree on the fix list first; anything visual gets a mockup. New ideas are built only after you say "build".
2. Claude builds, the `reviewer` checks, then it's committed.
3. Install only when you want to test. Push to GitHub only after you say so.
4. No new dependencies without your OK, no telemetry, keys stay on your PC.
