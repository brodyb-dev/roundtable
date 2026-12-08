# Roundtable

A Windows desktop app for working with several AI models at once. Ask one question, get answers from a few models side by side, and see where they agree and where they don't. It works with cloud services (Claude, ChatGPT, DeepSeek, Gemini and others) using your own keys or subscriptions (Claude Code, Codex), and with free local models through [Ollama](https://ollama.com).

No GPU needed. Cloud-only works fine on any PC.

**Status:** version 1.0.3, Windows. No public release yet. Gemini CLI no longer accepts Google-account sign-in; use a free Google AI Studio key instead.

## Why

One model can be confidently wrong and you'd never know. Comparing answers makes the gaps obvious. Roundtable makes comparing the default.

## What it does

- **Chat and Compare.** Chat with one model, or send the same prompt to 2 to 6 and view the answers side by side. A disagreement check sums up where they differ. Models can also discuss over a few rounds, or be combined into one answer.
- **Agents and Team mode.** Saved roles, each with its own instructions and model. A Manager can plan a task, hand steps to agents and merge the results. You see the plan and the estimated cost before anything runs.
- **Projects.** A small AI team builds real files: a Lead plans, a Builder writes, a Reviewer checks. Spending limits, locked files and approval prompts for deletes, commands and pushes. Every edit is checkpointed and can be undone.
- **3D prints.** OpenSCAD projects are checked against a real printer's build plate (20 printers or a custom size) for free before any paid review. The preview shows dimensions and a cutaway, and has a Prep for Bambu Studio check.
- **Brain.** Plain Markdown notes the models can read when relevant, with tags, backlinks and a 2D/3D map. Private notes are never sent to an AI.
- **Home and Schedules.** Today's spend, tasks, a calendar, quick capture, a focus timer, and timed AI tasks with a monthly cap.
- **Tools (MCP), pictures and canvas.** Connect MCP tool servers (each use needs your OK), make pictures with your own keys, and open pages, code or drawings in a side panel.
- **Usage.** Cost and calls per model, question and project, with CSV export.

## Privacy

- Keys stay on your PC, encrypted with your Windows account (DPAPI), and go only to their own provider.
- Chats and files are stored locally. No Roundtable server, no telemetry.
- Private mode uses local models only, so nothing leaves the computer.
- Brain notes that match a question are sent with it to the model you picked. Notes in `private/` or marked `private: true` never are.
- In Projects, cloud models see the project files they work on.
- Pictures from web links load from the linking site, which can see your IP. You can turn this off in Settings.
- With Claude, repeated prompt parts are cached by Anthropic for a few minutes to cut cost.
- Break-room weather is off by default. If you turn it on, only the city name (once) and its coordinates go to Open-Meteo. It never runs in Private mode.

## Install

Build the installer from source (below) and run it. Windows will warn about an unknown publisher because the app isn't code-signed. Ollama is optional.

Data lives in three folders. Back these up:

- `Documents\Round Table Brain`
- `Documents\Round Table Projects`
- `%APPDATA%\com.brucietheg.roundtable\`

`api-keys.json` only opens for the same Windows account on the same PC. On a new PC, re-enter your keys in Settings.

Uninstalling keeps the Documents folders. Delete all three for a clean slate.

## Development

Needs [Node.js](https://nodejs.org) 20+, [Rust](https://www.rust-lang.org/tools/install), and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for Windows.

```bash
npm install
npm run dev          # browser preview at http://localhost:1420
npm run tauri dev    # desktop app
npm test
npm run tauri build  # Windows installer
```

Built with [Tauri v2](https://v2.tauri.app), [Vite](https://vite.dev) and plain JavaScript.

## License

[MIT](LICENSE) © 2026 brodyb-dev
