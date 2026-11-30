# Roundtable: the owner's guide

Updated 2026-11-29, night (version 1.0.3). The plain-English version: what the app does, where your stuff lives, and how to test it. The full public feature list is in `README.md`.

---

## What Roundtable is

A Windows desktop app where several AIs work for you in one place: local free models (Ollama) and cloud AIs (Claude, OpenAI, DeepSeek, Gemini, xAI and more) using your own keys or subscriptions. It's meant to be your **second brain**: it remembers your notes, plans projects, and helps you actually finish things.

## The pages (left rail)

| Page | What it does |
|---|---|
| **Home** | Your day: a **Connections** card (which API keys are saved, which plans are signed in, whether Ollama is running), a month calendar of due tasks, quick capture (Ctrl+Shift+N) into an inbox, your tasks from every project, "What should I do now?", a 25-minute focus timer, the morning note, the weekly review, token and cost charts. Customize hides/shows cards; cards can be resized. |
| **Chats** | Chat with one AI or several. Compare answers side by side, blind vote, "Where do they disagree?", Combine, Discussion, and Team mode (a Manager plans and hands steps to agents). Attach files and pictures, paste screenshots, Snap screen. Long code and web pages open in the **canvas** beside the chat. |
| **Projects** | A team of AIs works on a real folder (Documents\Round Table Projects). Simple mode = one AI for life tasks; Team mode = Lead plans, Builder makes files, Reviewer checks. **You're the boss:** the team does the work and only gives you a task when it truly needs you (or never, with "Don't give me tasks"). **Autopilot** (Plan tab) runs the whole project hands-off. Seats pass notes to each other, the Lead steps in when a task is stuck, and you can draw who works with whom on the Team board (note cards with lines). The **agent office** shows the team at work, with a **token board** (tokens burned, like a stock ticker) and a **pile of failed checks** you can hover to see what's failing and send the Lead a note. Cost is shown before anything runs; spending limits pause runs. Checkpoints let you undo file changes. Preview, zip export, push to GitHub (after approval). |
| **Brain** | Your notes (Documents\Round Table Brain), plain Markdown files you can also open in Notepad. List, 3D map or flat map. The AIs read matching notes with each question. AI suggestions wait under "to review" until you approve. **Right-click any note or project folder to Delete** (goes to the Recycle Bin). **Tidy up** asks an AI what to delete, merge or save as a template. The Archive is folded at the bottom of the list. |
| **Agents** | Saved roles (Research Agent, Software Engineer, Reviewer, etc.), each with its own instructions and model. Team settings and spending limit. |
| **Usage** | Calls, tokens and cost per AI, per question and per project; answers table; CSV export. |
| **Settings** | Connect AIs (keys, subscriptions, local runtimes), models (recommended + Show all, retired-model warnings with a one-click switch), tools (MCP servers), pictures, theme and text size, private mode (local only), About and the log folder. |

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

1. **Follow the list:** `docs/TESTING-CHECKLIST.md`. Newest sections first: **4n Autopilot and the office**, 4m teamwork, 4l, then 4k Brain clean-up.
2. **Watch cost:** paid AIs show a price first. For cheap tests use local Qwen3 8B (free) or gpt-6.1-terra / DeepSeek Flash. Usage shows every call.
3. **When something breaks, note:** the page, what you clicked, what you expected, what happened, and the time. A screenshot helps. Then open the log folder (Settings > About); the newest lines usually say why.
4. **Test projects in Projects** (safe to delete with Files > Delete project when you're done): "Home budget" and "Autopilot test" (both made by Claude's live DeepSeek checks).
5. **Ideas while testing:** write them down; next session we'll add them to `ROADMAP.md` first and build after you say "build".

## How we work on it (your rules)

- We agree on the fix list first; anything visual gets a mockup first.
- Claude builds, the `reviewer` checks, then it's committed. Installing only when you want to test. **Pushing to GitHub only after you say so.**
- No new dependencies without your OK. No telemetry. Keys stay on your PC.
