# Roundtable idea backlog

Every idea collected so far. The **build queue with full specs is in `docs/archive/HANDOFF.md` (history)**. This file is the wider list, ranked, with a short note on each.
**Value:** H/M/L. **Effort:** S/M/L.
**Low-RAM safe** means it adds little or no RAM before an Ollama model loads; the target is under 1 GB.
Owner sources: `README.md`/`ROADMAP.md` (the Claude ideas), `docs/archive/ollama-ideas.md`, `docs/archive/more-ideas.md`, owner requests rounds 2–4 (in `HANDOFF.md`) and the old app (`docs/reference/ai-hub-v0.2.zip`).

## A. Owner-requested (already queued in HANDOFF.md, listed here so nothing is lost)
| # | Idea | Value | Effort | Notes |
|---|---|---|---|---|
| A1 | Connect cards for every service (guided key setup) | H | S | Built for Claude and DeepSeek; untested with a real key |
| A2 | More providers: OpenRouter, Gemini, Groq, Mistral, OpenAI, LM Studio, any OpenAI-compatible URL | H | M | Most are OpenAI-compatible, so reuse `deepseek.js`. The old app also had Grok |
| A3 | Subscription use through official CLIs (Claude Code, Codex, Gemini CLI) | H | M | Advanced option, with a policy note; the app never handles the login itself |
| A4 | "Best free options" list (local models plus free API tiers) | H | S | Verify the current free tiers first |
| A5 | "+ Add AI bot" separate from "New chat"; Bots list in the sidebar | H | S | |
| A6 | Color per bot (contrast-checked presets) | M | S | Shown on avatars, columns, the ticker and charts |
| A7 | Money ticker, top right, rotating through bots ($0.00 · API key / Local / Subscription) | M | S | Static when reduced motion is on |
| A8 | Slack-style drag: reorder the sidebar, drop a bot into a chat or compare | M | M | Needs a keyboard alternative |
| A9 | Group chats: @mentions, take turns / answer separately, follow-up round, Combine | H | M | The old app had this; see its `group.js` |
| A10 | "Discuss": bots feed off each other's answers | H | S | Builds on A9 |
| A11 | Accept / Accept with rework / Reject, with a comment, versioned answers | H | S | Feeds the approval score |
| A12 | Notes area above Usage, with @bot replies offering tips | M | S | |
| A13 | Bots know the user's symbols and colors (short system-prompt block) | L | S | |
| A14 | Usage: donut chart (tokens/questions/cost), questions-per-day bars, stat tiles, Highlights | H | M | Inline SVG, no chart library |
| A15 | Free question categories, tagged by the local Ollama model (keyword fallback) | M | S | Store only the category |
| A16 | Usage CSV export dialog (date range, columns) | H | S | |
| A17 | Projects: folders of chats, project notes, default bots; History search | H | M | |
| A18 | Attachments: files, pictures, folders; paste, drag and paperclip | H | M | PDF/Word parser is a new dependency, so ask first |
| A19 | "How pricing works" page plus monthly spending limits | H | S | |
| A20 | Message actions: reactions, threads, pin, edit and resend | M | M | |
| A21 | Saved prompts, Agents (bot plus standing instructions) | M | S | Agents extend personas |
| A22 | Light / Dark / Match my computer, plus text size | H | S | |
| A23 | RAM work: lazy loading, keep_alive control, "Free memory now", sequential local runs | H | S | Mostly built; measure it |

## B. My additional ideas (not yet requested; ask the owner before building)
| # | Idea | Value | Effort | Why |
|---|---|---|---|---|
| B1 | **Portable mode**: keep data in a `data/` folder next to the exe instead of AppData | H | S | The owner moves the folder between drives; friends could run it from a USB stick |
| B2 | **Backup and restore**: export or import everything (chats, projects, usage, settings; keys optional) as one .zip | H | S | Safe moves between PCs |
| B3 | **Import from AI Hub v0.2** (its `history/` and `usage.db`) | M | M | Keeps the owner's old data. usage.db is SQLite, so a reader would be a new dependency; ask first, or export CSV from the old app |
| B4 | **Smart pick**: "Suggest the best AI for this question", using approval rates by category plus cost | H | M | Uses data from A11 and A15. Free and local |
| B5 | **Answer diff**: highlight the word-level differences between two answers | M | S | Makes "where do they disagree" visual, at no cost |
| B6 | **Fact-check button**: a second AI checks the claims in an answer and lists any it can't confirm | M | S | Builds trust; the README pitch is about spotting when AI is wrong |
| B7 | **Compact long chat**: summarize older messages to cut tokens and cost, keeping the originals visible | H | S | Saves money on long chats |
| B8 | **Read aloud** with local Windows voices (speechSynthesis) | M | S | Accessibility, no extra RAM |
| B9 | **Voice typing** | L | M | WebView2 speech may go online. Make it opt-in with a privacy note, or skip |
| B10 | **Quick ask**: a global hotkey or tray icon that opens a small ask box | M | M | Needs the tauri global-shortcut plugin (a dependency, so ask) |
| B11 | **Test all my AIs** health page (connection, speed, key status) | M | S | Was in the old app's Troubleshooting tools |
| B12 | **Offline detection**: auto-suggest switching to a local model | M | S | |
| B13 | **Daily and per-project budgets**, beyond the monthly limit | L | S | |
| B14 | **Command palette** (Ctrl+K) for commands, not just chats | M | S | Already in the spec, half built |
| B15 | **Share as image**: render a comparison to PNG for posting | L | M | Canvas only, no dependency |
| B16 | **Project knowledge**: pin files to a project so every question in that project includes them (with a size cap and token estimate) | H | M | "Return to the issue tomorrow" with the context still there |
| B17 | **Local search over a project folder** using a small Ollama embedding model (e.g. nomic-embed-text) | M | L | Higher RAM while running, so opt-in and unload afterwards |
| B18 | **High-contrast theme** and a dyslexia-friendly font option | M | S | Accessibility |
| B19 | **Help page and first-run tour** with an FAQ ("What's a token?", "Why does local take longer?") | H | S | The old app had Help |
| B20 | **Auto-update** from GitHub Releases | M | M | The old app had it. The Tauri updater plugin is a dependency plus signing keys; ask first |
| B21 | **Windows installer and winget package** (v1.0) | H | M | Roadmap v1.0. Code signing would avoid SmartScreen warnings and costs money (owner's call) |
| B22 | **Rate-limit and retry display** ("Claude is busy, retrying in 5 s") | M | S | |
| B23 | **Model report cards**: per-bot strengths and weaknesses from blind-test wins and categories | M | S | Fun, and uses data already collected |
| B24 | **Answer length control** (Short / Normal / Detailed) next to the message box | M | S | Saves tokens; beginners like it |
| B25 | **Personal style memory**: a local profile ("I'm a GIS analyst; keep answers short") added to every prompt, editable | M | S | Explicit and local, never sent anywhere else |
| B26 | **GIS starter agents** (portfolio tie-in): "GIS Analyst", "QGIS/ArcPy helper", "Map critique" agents with good instructions | L | S | Shows domain skill on GitHub |
| B27 | **Screenshots and demo GIF in the README** | H | S | A hiring-manager first impression; Roadmap v1.0 |
| B28 | **GitHub Actions CI**: npm test plus cargo test on Windows | M | S | The old app had CI |

## D. Owner ideas, round 5 (2026-11-08): bigger ideas, not scheduled yet
Small fixes from the same day are in `ROADMAP.md` under v0.95. Overlaps with older items are noted.
| # | Idea | Value | Effort | Notes / how it could work |
|---|---|---|---|---|
| D1 | **→ v0.99** **Agent desk (your own work channel):** you describe a goal, and a lead agent decides which agents and AI models to use for each step | H | L | One way to build it: the lead agent writes a plan ("Researcher on Claude, then Proofreader on Qwen3 8B"), with a cost estimate per step. You approve or edit the plan, the steps run one at a time, and the results post into the channel. You can save plans as reusable recipes. This works like a manager handing work to a team. Builds on A9/A10, B4 and E2 |
| D2 | **GitHub connection** | M | M | Start read-only: attach files from a repo to a question. Later: save a chat or a document as a gist. Uses a GitHub token stored like the API keys (no new dependency via plugin-http), or the `gh` CLI like the subscription sign-in |
| D3 | **Document workshop:** upload a resume or other document, several AIs review and compare it, then Roundtable builds your own improved version using the best ideas from each | H | M | The result is shown two ways: a finished document, plus a ready-to-copy prompt you can paste into any AI. PDF/Word reading is a new dependency (see A18), so ask first. .txt/.md works today |
| D4 | **Scheduled tasks** ("every Monday at 8, summarize…") | M | L | Only runs while the app is open, unless it's added to Windows Task Scheduler or a tray icon is kept running. Watch RAM (under 1 GB). Show the cost of each run, and add a monthly limit |
| D5 | **"?" help button, top right:** opens the help guide for the page you're on | H | S | Extends B19. One short guide per page (Chat, Compare, Usage, Agents, Settings, and later Schedules and the Agent desk) |
| D6 | **Projects:** folders that group all the chats about one topic | H | M | Same as A17. Pairs with B16 (project files) |

## E. My new ideas (2026-11-08; ask the owner before building)
| # | Idea | Value | Effort | Why |
|---|---|---|---|---|
| E1 | **Privacy check before sending:** warn when a message to a cloud AI has emails, phone numbers, addresses or keys, with a one-click "redact" | H | S | Protects users, and fits the private-mode pitch. Local regex only, so it's free |
| E2 | **Draft locally, polish in the cloud:** a free local model writes the first draft, then a cloud model improves it | H | S | Cuts cost. The Usage page shows how much it saved |
| E3 | **My benchmark:** star your best questions; when you add a new model, re-run them all and compare its scores side by side | H | M | Fair comparisons on your own questions, not public leaderboards |
| E4 | **Agreement meter:** after a Compare, show how much the AIs agree (high, mixed, low). Low agreement means "double-check this" | M | S | **Owner rule: never spend the user's tokens automatically.** It's an opt-in tool the user turns on. Levels: (1) Quick check: word overlap computed in the app; free, instant, rough (it misses the same idea in different words). (2) Local check: a small Ollama embedding model compares meaning; free, but uses RAM while running. (3) AI check: only when the user clicks it, with a cost shown first. **Owner picked level 2 as the default** (2026-11-08). It needs Ollama plus a small embedding model (e.g. nomic-embed-text, ~270 MB, offered as a one-click download). If those aren't installed, fall back to level 1 and say so. Unload the model right after (keep_alive 0). Builds on "Where do they disagree?" |
| E5 | **Cost preview before Send:** an estimate per selected AI ("Claude ~$0.02, Qwen free") next to Send | M | S | Uses the existing token meter and prices |
| E6 | **Prompt A/B test:** the same AI, two versions of your prompt, side by side, with a vote | M | S | Teaches users to write better prompts |

## C. Considered and parked (see `docs/archive/idea-picks.md` for the reasons)
Real-time multi-user collaboration, Jira sync, an embedded Monaco code editor, an auto-switching UI layout, a drag-and-drop prompt builder: too heavy or confusing for the audience, or they need servers.

## Suggested order once the HANDOFF queue is done
B1 → B2 → B19 → B7 → B4 → B16 → B27 → B28 → B21, then the rest by owner preference.
