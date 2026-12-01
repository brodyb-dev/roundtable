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

### Workspace and Brain
- **Workspace:** a Team view shows each agent as a note card tinted by its job, with lines for who hands work to whom, who checks whom, and who the user connected (drag between cards, or pick "Works with"); an AI for each seat can be picked right on the plan card; an Output view opens with a Result card (the summary, every answer and the main file made). A small team of AI models builds a project in a real folder (Documents\Round Table Projects). A Lead plans tasks with pass/fail done checks, a Builder writes the files, and a Reviewer checks each task, sending it back up to a set number of rounds. The plan and its estimated cost are shown before anything runs, and each run stops to ask before passing a spending limit.
- **Agent office:** above the Team board, a small pixel-art office shows the team at work: each seat is a little person wearing its AI's color, working seats sit at one of 8 desks and idle ones wait in the break room, tasks are carried between desks, and approvals are walked to a tray by the door. Drop a note on anyone and it lands on their desk (read at their next step). A stock-ticker style token board on the wall shows the tokens burned, the cost and each AI's share; a pile of failed checks by the Lead's door lists what's failing (hover or focus it) with a button to send the Lead a note. A visitor drops by the break room, and the team chats about the project. Both / Office / Boxes switch; night or day follows the theme; still when "reduce motion" is on. Agent pictures have fourteen pixel people to pick from; a Brain shelf that glows when a seat reads, saves or suggests a note; a few small sci-fi nods with hover notes; "?" and "!" over seats that ask and answer each other; a Calm office setting for slower PCs.
- **The Brain at every seat:** each seat of a project gets a small slice of the Brain (the project brief, corrections, the notes that match its task, and reusable assets saved in earlier projects). A seat may look up two more notes on this PC for free, and may record something reusable for later projects (a data source, a color ramp, a measurement); that happens only after its task passes review, and the Growth Mode decides whether it waits for the user's OK (Manual, the default), saves new assets and sources by itself (Guided) or saves every new note by itself (Auto-grow). A paid AI may ask a teammate one question per task, a free local AI up to five. The Reviewer sees each worker's hand-off note and can leave a caveat for later tasks.
- **Build anything:** besides websites, scripts, data and maps, projects can be a 3D print or CAD part (an OpenSCAD model; the Builder can export the STL itself after the user approves the command), a spreadsheet, a set of pictures, or a small desktop app. In 3D print projects, users can pick a verified standard printer (Bambu Lab P1S, P1P, X1 Carbon, X1E, A1, A1 mini, P2S, H2S, H2D, H2C, A2L; Prusa MK4, MK3S, MINI; Creality Ender-3/V3, K1, K1 Max; Elegoo Neptune 4; Voron 2.4 300/350) or enter a custom X/Y/Z build table directly in the 3D Preview or Plan tab. Popping out the 3D CAD preview frames the full build table to the selected printer's measured dimensions (showing exact perimeter, 5 mm safety margin, blocked keep-out zones, and build-volume height cage). The selected build volume is given to the Lead, Builder, and Reviewer as a hard boundary they cannot cross; before any paid review, a free check (no AI, $0) measures the exported STL or OBJ against that plate, its height, blocked corners, and 5 mm safety margin. A new model that can't fit goes back to the Builder; one that only fits turned or moved gets exact slicer placement advice. With no printer selected or named, nothing is sent back and the Reviewer is told to ask which printer. Settings > Tools has ready-made tool servers for OpenSCAD, FreeCAD, Excel and Word files (each one is only filled in for the user to check and add).
- **Safety in the Workspace:** every file change is saved as a checkpoint first, so changes can be undone. Deleting a file, running a command, installing software and anything that connects to another computer wait for the user's approval. Projects can be previewed in the app, exported as a zip file, or pushed to GitHub after approval.
- **Home:** a still "Today $x" pill with the per-AI breakdown; four one-click starts when there are no projects yet; above the message box, the Brain notes that will go with a message before it's sent. A customizable dashboard (choose which cards to show), including a Connections card showing which API keys are saved, which plans are signed in and whether Ollama is running (checked every few seconds while Home shows, so starting Ollama turns it green by itself), with a month calendar of due tasks. Quick capture into an inbox, the user's own tasks from every project (soonest due first) with Mark done and a 25-minute focus timer, "What should I do now?" based on available time and energy, the next step per project, gentle reminders worked out from saved dates, an optional weekly review, and a calendar file of due dates.
- **Hands-off by default:** the user is treated as the boss. The Lead gives the AI team the work (about 98% or more) and gives the user a task only when it truly can't be done without them (paying, signing, a decision only they can make). "Don't give me tasks" takes the user off the team entirely, and any task can be removed before Run. Each seat leaves a short hand-off note for the next one and reads the notes left for it (also kept in notes/team-log.md); connected seats may optionally ask each other one question. When a task is stuck, the Lead steps in first (a clearer instruction, another seat, or checks that can be met) before the user is asked. Builders can change part of a file instead of rewriting it. "Autopilot" turns on the hands-off setup in one switch: the Lead writes the project's done checks and the team keeps going until they pass, within the spending limit.
- **The user as a seat (when needed):** the Lead plans who does each task, who checks it and what it builds on, with due dates for the user's steps. Life templates cover trips and events, job searches, moves and big purchases, learning a skill, health and habit goals, and paperwork. Tasks can be broken into smaller steps, and finished projects can be saved as templates.
- **Brain memory:** a chat linked to a project always receives that project's brief; notes linked from a matching note are included one link deep. Suggested changes are labeled ADD, UPDATE or DELETE. An optional setting lets a local model suggest clean-ups when the application is idle.
- **Brain views:** the Constellation (each folder a neighbourhood, linked notes bigger; drag a note or use Shift and the arrow keys and it stays put) shows lines from a project's seats to the notes they read (amber), save (green) or suggest (violet), each with a small card saying who did what with which note; the same appears in a foldable Brain annex beside a project's office, with a who's-who card per seat. Train (its own place on the rail) lists the agents by job with their rules, the AI each has in the open project and their Lifelines; it holds the Growth Mode, what agents may record (data sources, palettes and templates, lessons: each can be turned off), the rules each agent follows (me/agent-rules.md, per job, on or off) and seven sourced principles for training agents well. Suggestions has Waiting and Recently approved, where each approval can be undone.
- **Brain:** plain Markdown notes that the AI models read with each question, shown as a list, a Constellation map or a 3D map in which signals travel from the central map note to the others (can be turned off). AI models may suggest changes, and an "Ask an AI" helper can answer questions about the notes and suggest edits, sort the inbox, or tidy up (delete, merge, or save as a template; archive only for finished work). Right-click any note or folder in the list (for example an old project) to delete it after a confirm; deletes go to the Windows Recycle Bin. Archived notes sit folded at the bottom of the list, off the map, and are never sent to an AI. Notes in a private/ folder, or marked "private: true", are never sent to an AI. No note is changed until the user approves it.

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
