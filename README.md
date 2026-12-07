# Roundtable

Roundtable is a desktop application for working with several AI models in one place. It sends the same question to multiple models, presents their answers side by side, and highlights where they agree and where they differ. It supports cloud services (such as Claude, ChatGPT and DeepSeek) and free local models through [Ollama](https://ollama.com).

The application is intended for users who are new to AI and for modest hardware. It does not require a GPU, and it can be used with cloud services only.

**Status:** version 1.0.3 for Windows. The macOS build and the final device tests are still to come; it is not yet published as a release.

---

## Purpose

A single AI model can give an answer that is incomplete or wrong, with no indication that anything is missing. Roundtable addresses this by making comparison the default way of working:

- Several models answer the same question, so differences are visible.
- A disagreement check summarizes where the answers conflict, which marks points worth verifying.
- Local models run without an account and without sending data off the computer.
- Cloud services are used with the user's own API keys or existing subscriptions, so the user pays only for what they use.

---

## Features

### Chat and comparison
- **Chat** with saved history, search, renaming, Markdown export, and a trash with restore (items are removed permanently after 30 days).
- **Screen snap:** a picture of a chosen screen or window can be attached to a message, with an optional crop. Screen sharing stops as soon as the picture is taken.
- **Side-by-side comparison** of 2 to 6 answers to one prompt, with response time and a local/cloud label. Users can pick the best answer per category, add another model to a finished comparison, or combine all answers into one.
- **Disagreement check:** a summary of what the models agree on and where they differ.
- **Discussion:** selected models take turns responding to the question and to each other's answers over 1 to 5 rounds. The estimated cost is shown before anything is sent.

### Agents and team mode
- **Agents** are saved roles (for example, Research Agent, Software Engineer, Reviewer), each with its own instructions and model.
- **Team mode** lets a Manager agent plan a task, assign steps to agents and models, and combine the results into a final answer. The plan and its estimated cost are shown for approval before anything runs. By default the Manager chooses the team; users can choose it themselves instead. An optional Reviewer agent checks the work and may send one step back for revision.

### Projects and Brain
- **Projects:** a small AI team builds real files in `Documents\Round Table Projects`. A Lead plans the steps with pass/fail checks, a Builder writes the files, and a Reviewer checks each task, sending it back for a set number of fix rounds at most. The estimated cost is shown up front, and a run pauses and asks before a step could go past its spending limit. Deleting a file, running a command, installing software and pushing or downloading files wait for the user's approval.
- **Team | Output and Files & Preview:** each project has two tabs: Team (the agents and how work moves between them) and Output (the result, every answer and the files made). A Files & Preview pane beside them lists the files, previews them, and can be folded away.
- **Guardrails:** a bar above each project holds its rules, spending limit, run controls and locked files. Locked files can't be changed or deleted by the team. The run pauses if a task tries to run more than 4 commands or the same command fails twice in a row. A short report goes to `notes/run-audit.md` when a run finishes, gets stuck or hits that limit.
- **Autopilot:** one switch for a hands-off run: the Lead writes the project's done checks, nobody gives the user tasks, and the team keeps going until the checks pass, within the spending limit.
- **When a task gets stuck:** "Explain this failure" has a free local AI (or low-cost DeepSeek) explain why, right in Output. "Try another way" starts a new project from an earlier checkpoint, leaving the original as it is.
- **Pixel office:** above the Team board, a small pixel-art office shows each seat working at a desk or waiting in the break room, carrying tasks between desks, and moving approvals to the door tray. Users can drop a note onto any seat mid-run, switch between Both / Office / Boxes views, or turn on Calm office for slower PCs.
- **Project templates:** websites, scripts, spreadsheets, documents, 3D prints (OpenSCAD), or everyday life plans like trips, job searches, moves, habits, and paperwork.
- **3D prints:** pick one of 20 common printers (Bambu Lab, Prusa, Creality, Elegoo, Voron) or enter a custom build volume. The team must stay inside it, and before any paid review a free check ($0, no AI) measures the exported model against the plate, its height, blocked corners and a 5 mm safety margin. The 3D preview has Dims (X, Y, Z sizes), Cutaway (slice by height), slicer presets, and Prep for Bambu Studio (a free check of size, bed fit, edges, overhangs and walls). Settings > Tools has ready-made tool servers for OpenSCAD, FreeCAD, Excel and Word files.
- **Safety and checkpoints:** every file edit saves a checkpoint first, so it can be undone with one click. Projects can be previewed locally, exported as a zip file, or pushed to GitHub after approval. A push is blocked if a project file looks like it holds an API key or private key.
- **Home:** a customizable dashboard showing today's spend, connected services (including live Ollama status), quick project starters, quick capture into an inbox, due dates on a calendar, and the user's own tasks with a 25-minute focus timer.
- **Schedules (on Home):** timed reminders, and AI tasks that send a prompt to a chosen model once, daily, on weekdays, on chosen days, or every few hours while the app is open (for example, new job listings each weekday morning with Perplexity Sonar, a web-searching model). Each answer is saved directly as a new Brain note under `schedules/` (schedules never change existing notes, and these notes are read after all others), appears on the Usage page, and counts toward a monthly spending limit (default $2.00; Perplexity's per-search fees aren't counted). Long answers are stopped at about twice the estimated length. AI tasks are skipped in Private mode; a run missed while the app was closed runs once when it opens.
- **Brain:** plain Markdown notes that the AI models read when relevant, viewable as a folder list, a 2D Constellation map, or a 3D map. Notes can start with frontmatter (tags, status, summary), each note shows which notes link to it, and the map can show just one note and its neighbours (local graph). Notes in `private/` or marked `private: true` are never sent to any AI. The Brain can be searched, tidied up and checked for note health; deleted notes go to the Windows Recycle Bin. AI suggestions for new notes follow the Growth Mode: in Manual (the default) every suggestion waits for the user's OK; Guided saves new sources and assets by itself, and Auto-grow saves every brand-new note by itself (each save can be undone). Schedule results are the exception: they are saved directly as new notes under `schedules/` and never change existing notes.
- **Context gauge:** the message box shows how full the conversation is for the chosen model. "Summarize & shrink context" turns older turns into a short pinned summary for free, keeping the last few messages.
- **Train:** standing rules for all agents or for specific Project seats, a Growth Mode (Manual, Guided or Auto-grow), and a free rule test on a local model before any paid cloud run.

### Tools, pictures and the canvas
- **Tools (MCP):** tool servers that follow the Model Context Protocol (2026-07-28, with older servers supported) can be connected in Settings, either remote (an https address) or local (a program on the computer). Any model can request a tool; each use is shown to the user and runs only after approval. Servers can be limited to specific projects.
- **Picture generation:** pictures can be made with Gemini Nano Banana 2.1 or GPT Image 2.6 using the user's own keys. The price is shown before a picture is made.
- **Canvas:** web pages, drawings, long code, long documents and pictures from an answer open in a panel beside the chat. Pages run in an isolated preview with no internet or file access.

### Files and pictures
- Text, code, data, PDF and Word files can be attached; their text is extracted on the computer and sent with the question.
- Pictures can be attached for models that support images, by file, paste, or screen snap.
- Files can be dropped onto a project (or added with "Add files"). They are copied into the project folder; PDF and Word files also get a text copy that the AI models can read.

### Cost and usage
- A running cost tracker shows spending per service for the current month.
- A usage page summarizes calls, costs and answer reviews, with averages per question and per model, a per-model answers table (speed, length, cost per answer, accepted share), sections that fold open, and CSV export.
- Each project shows the tokens and cost used per model.

### Setup and accessibility
- A setup wizard checks for Ollama and recommends a local model that fits the computer's memory.
- More than 20 services can be connected: subscriptions through their official command-line apps (Claude Code, Codex), API keys, free tiers, and local runtimes (Ollama, LM Studio, Jan). Each company shows a short list of recommended models, with the full list available on request.
- Saved models that a company is retiring are flagged in Settings with the official replacement and a one-step switch.
- Errors are written in plain language with a suggested next step.
- A layout with a navigation rail and a chat list, a "Go to" search (Ctrl+K) across chats, projects, notes and settings, light and dark themes, adjustable text size, and keyboard shortcuts.

---

## Privacy

- API keys are stored only on the user's computer, in Roundtable's application data folder, and are sent only to the provider they belong to. On Windows they are encrypted with the user's Windows account (DPAPI).
- Chat history and attached pictures are stored locally. There is no Roundtable server and no telemetry.
- Private mode restricts the application to local models, so no data leaves the computer.
- Displaying pictures from web links loads them from the linking site, which can see the user's IP address. This can be turned off in Settings.
- Brain notes that match a question are sent with it to the chosen AI, which may be a cloud service. Archived notes and private notes (in `private/` or marked `private: true`) are never sent. In Projects, cloud AIs see the project files they work on.
- Break-room weather is off by default. When a city is entered in Settings > Appearance, the city name is sent to geocoding-api.open-meteo.com once, when Save is pressed, and then only its latitude and longitude go to api.open-meteo.com, at most every 30 minutes. It never runs in Private mode.
- With Claude, repeated parts of a prompt are marked for Anthropic's prompt caching, which lowers the cost of follow-up calls. Anthropic keeps the cached part only for a few minutes.

---

## Future goals

1. **Version 1.0 release:** a downloadable Windows installer published on GitHub, after hands-on testing on a clean Windows installation.
2. **macOS support:** a Mac build, tested on real hardware.
3. **Gemini sign-in:** Google ended Google-account sign-in for Gemini CLI on 18 June 2026. Find a supported replacement; until then, Gemini works with a free Google AI Studio key.
4. **Verification with real services:** confirm cost tracking against providers' bills and test image input with vision models.
5. **Documentation:** screenshots and a short installation guide.

The detailed plan is in [ROADMAP.md](ROADMAP.md).

---

## Installation (Windows)

A downloadable installer will be published with version 1.0. Until then, build the installer from source (see [Development](#development)) and run the generated setup file. Windows may warn that the publisher is unknown, because the application is not yet code-signed.

Ollama is optional and only needed for local models.

**Minimum requirements:** 8 GB of RAM for small local models; any computer for cloud-only use.

**Backing up:** Roundtable keeps its data in three places. Copy these folders to back it up:
- `Documents\Round Table Brain` (Brain notes)
- `Documents\Round Table Projects` (project files)
- `%APPDATA%\com.brucietheg.roundtable\` (chats, settings, usage, checkpoints, pictures)

`api-keys.json` in the last folder is protected by Windows (DPAPI) and only opens for the same Windows account on the same PC. On another account or PC, enter the API keys again in Settings.

**Uninstalling:** remove Roundtable in Windows Settings > Apps. The Brain and Projects folders in Documents are kept. To remove all data, also delete the three folders above.

---

## Development

Requirements: [Node.js](https://nodejs.org) 20 or later, [Rust](https://www.rust-lang.org/tools/install), and on Windows the Microsoft C++ Build Tools (see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)).

```bash
npm install          # install dependencies
npm run dev          # run in a browser at http://localhost:1420 (no Rust needed)
npm run tauri dev    # run as a desktop application
npm test             # run the test suite
npm run tauri build  # build the Windows installers
```

**Built with:** [Tauri v2](https://v2.tauri.app), [Vite](https://vite.dev) and plain JavaScript, and Anthropic's [Claude SDK](https://github.com/anthropics/anthropic-sdk-typescript).

---

## License

[MIT](LICENSE) © 2026 brodyb-dev
