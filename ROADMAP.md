# Roadmap

Build in small, working steps. Each version should run end to end before starting the next.
"Needs owner test" = built and checked as far as possible without the owner's real API keys or a vision model; see `docs/TESTING-CHECKLIST.md`.

## Decide first
- [x] **Final name**: Roundtable
- [x] **Tech stack:** Tauri + JavaScript (chosen over Python: smaller, lighter app, nicer look)
- [ ] **First two models:** one local (Ollama) + one cloud (Claude or DeepSeek) (owner decides)
- [ ] **Friends' setup:** bring their own API keys, or local models only? (owner decides)
- [x] **License**: MIT

## v0.1 – It works
- [x] Chat window with a model dropdown
- [ ] One local model via Ollama + one cloud model via API key (Ollama works; the cloud half needs owner test with a real key)
- [x] Chat history saved locally
- [x] Dark, single-color theme

## v0.2 – The main feature
- [x] Side-by-side compare (2–3 models, one prompt)
- [x] Response time and "local / cloud" label under each answer
- [x] Blind taste test with voting + reveal
- [x] Simple scoreboard of which model wins your votes

## v0.3 – Trust and privacy
- [x] "Where do they disagree?" summary
- [x] Private mode toggle (local only) with a visible badge
- [x] Running cost tracker for paid APIs (top-bar total for this month, updated after every answer; Usage page per model and per day; Stop records an estimate. Whether the numbers match each service's bill needs owner test)

## v0.4 – Friendly for beginners
- [x] First-run setup wizard (checks Ollama, suggests a model that fits your RAM)
- [x] Plain-English model descriptions ("fast and free" vs "smartest, costs a few cents")
- [x] Prompt starter buttons
- [ ] Friendly error messages ("Ollama isn't running, click to start it"): every error has plain words and a next-step button (unit-tested), and "too much to send" errors were added in v0.9. **Needs owner test:** clicking **Start Ollama** with Ollama really stopped

## v0.9 – Ready for testing
Everything before 1.0, packaged as an installer for hands-on tests with real AI models (2026-11-08).
- [x] Windows installers built: `Roundtable_0.9.0_x64-setup.exe` (NSIS) and `Roundtable_0.9.0_x64_en-US.msi`
- [x] Version 0.9.0 in package.json, tauri.conf.json and Cargo.toml
- [x] Pictures, reviewer fixes:
  - Saved as separate files in the app data folder (`pictures/<id>.jpg`), not inside the chat data; deleting a chat deletes them; the `*` repeat reuses the same files
  - Pictures over 40 megapixels are refused before decoding; the others are decoded straight to the smaller size
  - A shrunk PNG over 3.5 MB is saved as JPEG; a GIF saved as JPEG gets a .jpg name
  - "Too many or too large pictures" and "This chat is too long" errors in plain English (Claude and OpenAI-compatible services). The matching of each service's error text is unit-tested; needs owner test with a real key
  - "Text only" chip and banner only when the newest question has pictures; a service that refuses pictures is remembered until restart
  - Pictures are buttons (Enter opens the bigger view, Esc closes it and returns focus); lazy, async decoding
  - Composer fixes: the 4-picture limit race, "Still adding the picture…", attachments cleared when switching chats
- [x] Text files as chat cards (above the box, under the message, click to read; up to 4 files, 500 KB together, per message), sent to every AI; works in Compare and Blind test; counted in token estimates; written into exports. Checked with Ollama; sending to the subscription apps is unit-tested; needs owner test with a real subscription
- [x] Content Security Policy turned on in the desktop app (checked: Ollama chat still works, and an unknown address is blocked)
- [x] `docs/TESTING-CHECKLIST.md` for the owner's own tests

## v0.95 – Before going live
Owner requests to add before 1.0. **All built on 2026-11-11** (tests and build pass; checked in a browser where possible). Each still needs the owner's hands-on test: see `docs/TESTING-CHECKLIST.md` sections 4 and 4b.
- [x] **Discuss / Combine button in the chats** (added 2026-11-08; moved 2026-11-11: now only in Compare, the chat button was removed at the owner's request): one click on a set of answers starts a discussion where each AI sees the others' answers, or combines them into one final answer.
  - Round picker: 1 round by default, with the option to go 2 rounds or more
  - Placement: in the chat box's "Sending to" row, on the right side, so it's easy to see
  - Note: a "Roundtable discussion…" bar (1–3 rounds plus an optional summarizer, `src/lib/discussion.js`) already sits under the latest answers. Decide whether to extend it (button on every answer set, a clear "Combine" action, more than 3 rounds) or replace it.
- [x] **Clean up the chat window** (added 2026-11-08): less clutter overall. Moving the discussion bar up into the "Sending to" row is part of this. Get a `ux-designer` spec first.
- [x] **Simplify the Usage page** (added 2026-11-08): combine "By question type" and "Your questions" into one simpler view. Show a short summary by default, with the full tables behind a "More data" button.
- [x] **Export all usage to CSV** (added 2026-11-08): one button on the Usage page saves every usage record (date, model, question type, tokens, cost, review) to a .csv file in Downloads. There's no CSV export today.
- [x] **Pick a model for each agent, and always show the real model name** (added 2026-11-08): users have no idea which Claude or DeepSeek model they're using.
  - Agents editor: add a "Model" picker (default "Whatever's selected in the chat"). Choosing the agent in the chat box also switches to its model.
  - Show the actual model everywhere: the picker, the answer header and Usage (e.g. "Claude Opus 5.5 (your plan)", "DeepSeek V3", not just "Claude"). Today the subscription entries say only "Claude (your plan)" / "ChatGPT (your plan)" (`src/lib/providers/cli.js` lines 21–43).
  - For each model, add a short plain-English note in the picker ("smartest, slower, costs more" / "fast and cheap").
  - Where the service picks the model (a subscription CLI), show what it reports it used after the answer arrives.
- [x] **Compare: pick winners, and allow more models** (added 2026-11-08)
  - **Winner per category:** after the answers arrive, a "Pick the best" row under each answer, with categories such as Best overall, Most accurate, Clearest, Best for code, Cheapest good answer. One click per category. Wins feed the Scoreboard and "By question type", so you learn which model is best at what. No AI is called, so it costs nothing.
  - **More than 3 models:** raise the limit (today it's 3 in `src/ui/compareView.js`) to about 6, with the columns wrapping or scrolling sideways. Add a "+ Add model" button to add one to a comparison that's already finished (it answers the same question).
  - **Hand off to the Roundtable:** a "Discuss these answers" button on the Compare result starts the Roundtable discussion with the same models (ties into the Discuss / Combine button). Rounds use the round picker, and the cost estimate is shown first.
  - **Combine answers button** (owner confirmed 2026-11-08): one AI of the user's choice merges every answer into one final answer that keeps the best parts of each, shown as a new card under the columns with a "Copy" button. It only runs when the user clicks it. The picker defaults to a local model (free), and a cost estimate shows first if a cloud AI is picked. It can use the category winners as hints ("keep the most accurate parts from X").
  - Run local models one at a time so RAM stays manageable; cloud models can run together.
- [x] **ChatGPT up front, with help choosing** (added 2026-11-08). ChatGPT already exists two ways but is buried: "ChatGPT (your plan)" through the Codex CLI (`src/lib/providers/cli.js`), and "ChatGPT" (API key) as one of 18 services in `src/lib/providers/catalog.js`, whose live model list shows raw names with no explanation.
  - Put ChatGPT next to Claude and DeepSeek in Connect / "+ Add AI" (same level as the big three, not deep in the catalog).
  - **"Which way should I connect?" card** for every big service: *Your plan* (you already pay monthly, no extra cost per question, may hit plan limits) vs *API key* (pay per question, works for anyone, needs a card on file) vs *Free tier* (limited). One line each, plus "Pick this if…".
  - **Short list of models by default:** show 3–4 recommended chat models per service with plain labels (Smartest / Balanced / Fast and cheap / Small, for fair tests against local models) and a price hint. Hide models that aren't for chat (embeddings, speech, image, moderation). Keep a "Show all models" toggle for the full live list.
  - Check the current model names and prices against each service's docs when building; never guess.
  - Same treatment for DeepSeek, Gemini and the rest. Pairs with "Pick a model for each agent, and always show the real model name".
  - Done. Also found and fixed: DeepSeek retired `deepseek-chat` on 2026-07-24, so Roundtable now sends `deepseek-flash` (and offers `deepseek-v4-pro`), checked against DeepSeek's pricing page on 2026-11-11.
- [x] **Read more file types** (added 2026-11-08): today only .txt, .md, .csv and pictures work.
  - Easy, no new library: code and data files that are plain text (.json, .py, .js, .html, .xml, .geojson, .log, .yaml, .sql). Just widen `TEXT_EXTENSIONS` in `src/lib/files.js`.
  - Needs a new library (**ask the owner before adding**): .pdf (pdf.js / `pdfjs-dist`, or a Rust crate), .docx (`mammoth`, or unzip plus XML in Rust), and later .xlsx/.pptx.
  - Pull the text out in the app and send it as a file card, the same as .txt today. Show the page/word count and token estimate. Scanned PDFs with no text get a plain message ("This PDF is pictures only").
  - Raise the 500 KB limit for the extracted text if needed, with a clear warning about cost.
  - Unlocks the Document workshop (backlog D3).
  - Done: about 40 plain-text types, plus PDF (`pdfjs-dist` 4.10.38) and Word .docx (`mammoth` 1.13.0), approved by the owner 2026-11-11. Both load only when such a file is attached, and were checked in a browser under the app's CSP. .xlsx/.pptx are not done.
- [x] **Agents Save/Delete buttons are oversized** (added 2026-11-08): too big for their text, and tall and narrow instead of wide. Make them normal button size (the padding wider than it is tall, matching other buttons). Code: the `row-actions` div in the Agents editor, `src/ui/settings.js` around line 443. It sits inside a `.field` flex column, which is likely stretching it.

- [x] **Save comparisons, Trash, and Export all** (added 2026-11-08)
  - **Save comparisons:** today Compare results are lost when the app closes. Save each finished comparison as a sidebar item next to chats, with a small "Compare" tag; clicking it reopens the side-by-side answers (Disagree and Export still work). Search matches compare questions too.
  - **Trash instead of permanent delete:** the ⋯ menu's "Delete" becomes "Move to trash" (with Undo if simple). A "Trash (N)" view lists trashed chats and comparisons with Restore, Delete forever and Empty trash. Items delete themselves after 30 days. Settings "Delete all chats" stays permanent.
  - **Export:** "Export as Markdown" for chats and comparisons (chats have it already), plus "Export all…" that saves one Markdown file with everything, newest first.
  - A half-built draft (pure helpers for the trash/compare logic, plus the Compare saving code) is parked in `docs/ideas/saved-compares-draft/` (removed 2026-11-30; still in git history) to reuse. It was taken out of `src/` because the sidebar part was never written.
- [x] **"Show thinking" everywhere** (added 2026-11-08). Chat answers already have a folded "Show thinking (N words)" button (`thinkingPanel` in `src/ui/chatView.js`) when the model shares its reasoning (Claude, the subscription CLIs, Ollama thinking models, some OpenAI-compatible ones).
  - Add the same button to Compare columns and to each Roundtable discussion turn.
  - Make it easier to spot (a clear button, not just a small fold), and keep it closed by default.
  - When a model doesn't share its thinking, say so in a short note ("This model doesn't show its thinking") instead of showing nothing; check each service's docs for whether thinking can be turned on and what it costs.
  - Blind test: keep thinking hidden until after the vote, since it can give away which model is which.
- [x] **Choose the speaking order in the Roundtable discussion** (added 2026-11-08): e.g. DeepSeek first, then Claude, then the rest. A small ordered list of the AIs in the discussion dialog, with up/down buttons (keyboard-friendly; drag is optional). The order is used every round and remembered for next time. Option for "Random order each round". Code: `src/lib/discussion.js` and the discussion dialog in `src/ui/chatView.js`.
- [x] **Blind test with more than 2 models, with medals** (added 2026-11-08). Today it's two answers, A and B (`src/ui/blindView.js`); `src/lib/votes.js` already allows 3 models in a vote.
  - Allow 3 or more models (match Compare's limit, about 6), labeled A, B, C… in random order.
  - The user ranks them: 1st, 2nd, 3rd (click order or a pick per place). With 2 models it stays a simple "which is better / tie".
  - Scoreboard points: **1st = 5, 2nd = 3, 3rd = 1**, 4th and lower = 0. Show medals and total points per model, plus points per round so models that play more rounds don't win just by volume.
  - Keep old votes working: a past 2-model vote counts as 1st = 5 for the winner and 2nd = 3 for the loser (a tie gives both 4), or show old and new results separately. Decide when building.
- [x] **Choose where Ollama and its models go** (added 2026-11-08). Today Roundtable only links to ollama.com/download; it doesn't install anything itself.
  - Models are what fill a drive (each 2–40 GB); the Ollama program is about 1 GB. So the main feature is a **"Where should models be stored?"** folder picker in the setup wizard and Settings, defaulting to Ollama's normal folder, showing free space on each drive.
  - How: Ollama reads the `OLLAMA_MODELS` setting (Windows and Mac). Save it as a user environment variable so both the Ollama tray app and Roundtable's own `ollama serve` (src-tauri/src/lib.rs) use it; Ollama must restart after a change. Offer to move existing models, or leave them and say how much space they use.
  - Optional, Windows only: "Install Ollama for me" downloads the official installer and runs it with `/DIR="<chosen folder>"`. Mac installs to /Applications, so only the models folder applies there.
  - Check Ollama's current docs for both settings when building; never guess.
  - Done: the models folder (Settings > Models and the wizard; `src-tauri/src/ollama_dir.rs`). Existing models are never moved automatically; the dialog explains how. Not done (optional): "Install Ollama for me" with `/DIR`.
- [x] **Show plan limits and quotas** (added 2026-11-08): e.g. how much of the owner's Claude weekly limit is used, next to the "Claude (your plan)" entry and on the Usage page.
  - **Check feasibility first; it may not be possible for every service.** Only use official sources: what the official CLI reports (Claude Code shows plan usage in its own `/usage`/`/status` screens; check whether `claude` or Codex print limit or reset info in their JSON output), or documented API headers (API keys get rate-limit headers such as Anthropic's `anthropic-ratelimit-*`). Read each service's current docs; never guess.
  - **Owner's honesty rule applies:** no unofficial logins, cookie scraping or web-page scraping to get the numbers. If a service doesn't expose it, show "Not available from <service>" plus a "Check on the website" link (e.g. the account's usage page).
  - Where it works: a small meter ("Weekly limit: 62% used, resets Mon 9 AM"), refreshed after each answer, never by spending tokens just to check (owner rule: no automatic token spending).
  - Fallback that always works: Roundtable's own count of questions and tokens sent to each plan this week (it already logs usage), clearly labeled "sent from Roundtable only".

  - Done: Claude Code's own `rate_limit_event` (when it includes a percentage) shows in the model picker and Usage > Your plans; other apps say "not available" and show Roundtable's own 7-day count. Nothing is sent just to check.
## v0.99 – Agent desk
_Built and reviewed at the time; later versions replaced parts of it (the Team tab became the board in Chat in v0.99.8; v0.99.12 and later reworked the look). Ticked on 2026-11-29 so the open items below are the real ones._
A Manager agent plans which agents and AI models handle a goal; you see the plan and its cost, press Run, and watch the steps (backlog D1). The v0.98 "Optimize and full code review" phase was dropped at the owner's request (2026-11-12); its finished items are under "Done early".
Built 2026-11-12; each item waits on the `reviewer` pass and the owner's test (`docs/TESTING-CHECKLIST.md` section 4c).
- [x] **Team mode:** "Team (Manager plans it)" in the message box's agent list (Chat only). The Manager's model is shown before sending; Send makes exactly one planning call.
- [x] **Plan card:** each step's agent, model, task and the Manager's reason, with ↑ ↓, Remove and Add step (1–5 steps), plus the cost estimate. Nothing runs until **Run plan**. An unreadable plan offers **Try again** or **Write the plan myself**.
- [x] **Setting "Show the Manager's plan before running"** (Settings > Agents, and "Show the plan first" next to the message box in Team mode; on by default). Off: a plan that uses only AIs on this PC starts right away; a plan with a paid AI, an unknown price or a subscription plan (owner decision: it uses up the plan's limits) still asks once with the estimate.
- [x] **Status rows:** one line per agent ("Manager is calling DeepSeek V4.1 Flash to be the Research Agent..."), a spinner while it works, then a check mark, time, tokens and cost. Click a row to read that agent's raw answer. The Manager's final answer appears below, with the whole team's totals in the footer.
- [x] **Stop and errors:** Stop keeps the current agent's partial text and marks the rest "skipped", with **Continue the run**; a failed step shows a plain-English error and **Retry step**. The chat is saved after every finished step, and a run cut off by closing the app reopens as stopped with **Continue the run**. While anything is being written, other chats and New chat can't be opened (in any screen), so a run can't be lost.
- [x] **Agents page** (Settings > Agents, also the new **Agents** link above History): one card per agent with an Active switch, its model and its instructions. New presets: Manager (always active, can't be deleted), Research Agent (the old Researcher, renamed only if untouched), Reviewer Agent and Career Coach. Added once for existing users.
- [x] **Preview a plan** on the Agents page: type a goal, press **Preview plan** (one Manager call; its model and cost are shown first), check the plan, then **Run Workflow** in a new chat or the open one.
- [x] **Usage:** every planning, agent and final call goes through the same `send()` as Chat and Compare and is logged ("Agent desk (Manager)" / "Agent desk (agent step)" in the CSV); one Team run counts as one question.
- [x] **Saved and exported:** a Team answer reopens with its status rows; exports list each agent's work under the final answer; later questions get only the final answer.
- [x] Tests and build pass (249 JS tests on 2026-11-12, including 24 new ones in `tests/orchestrator.test.js`).

## v0.99.5 – Team workspace
_Built and reviewed at the time; later versions replaced parts of it (the Team tab became the board in Chat in v0.99.8; v0.99.12 and later reworked the look). Ticked on 2026-11-29 so the open items below are the real ones._
Owner-approved 2026-11-12 (a Gemini review of the v0.99 screenshots suggested a dedicated workspace). Built 2026-11-12; each item waits on the `reviewer` pass and the owner's test (`docs/TESTING-CHECKLIST.md` section 4d).
- [x] **Spend ticker (top right):** cycles every 3.5 s through this month's spend per paid AI ("DeepSeek V4.1 Flash: $0.002 so far"), subscription plans (with the % ring when the app reports it), AIs on this PC ("Qwen3 8B: $0.00 (Local)") and "Total this month". Pauses on hover and keyboard focus, fades between lines, shows only the total with reduced motion, and opens Usage when clicked. Updates after every Team call.
- [x] **Team tab** (Ctrl+4): Team chats (tagged "Team" in the sidebar) open here, including v0.99 ones. Picking "Team (Manager plans it)" in Chat jumps here and keeps your text. Chat no longer draws Team runs.
- [x] **Task & Manager card:** the goal, the Manager's model with a picker that saves to the Manager agent ("(using this chat's model)" when it has none), the numbered plan with a **Focus** badge and reason per step, and Run team / Edit plan / Re-plan with these agents (its cost on the button) / Cancel. Older runs fold to one line.
- [x] **Agent lanes:** one card per step with the status line, Focus, live output, and "Handed to next agent ↓" showing what the next agent receives (600 characters, then Show all). Then the final answer card with the usual footer.
- [x] **Models & agents dock** (Team tab only; a drawer below 1100 px): click a plan step, then a model, to change its model (or drag the model onto the step); **+ Pull into Team** an agent (or drag it onto the canvas). Before planning the Manager must use pulled agents; after planning they're added as a step. "Gemini: Connect" when Gemini isn't set up. None of this calls an AI.
- [x] **Cost analysis bar:** one row per call (planning, Reviewer, each step, the Manager's final answer) and the total, with badges "Paid AI in this plan", "Uses your plan's limits" or "Free: runs on this PC". The "New task" card shows the cost before Send.
- [x] **Reviewer sign-off** (switch, off by default; Settings > Agents or the Team card, with a Reviewer picker): one more call after planning. Agreed → **Approve & run**. Disagreed → issues, the revised plan as a diff, and **Accept Reviewer's revised plan** / **Proceed with Manager's original plan** / **Edit plan manually**. An unreadable answer keeps the original plan with Run and Check again. Usage logs it as "Agent desk (Reviewer)".
- [x] **New preset:** Code & GIS Architect (added once by id).
- [x] Tests and build pass (269 JS tests on 2026-11-12, including `tests/ticker.test.js` and `tests/planReview.test.js`). Reviewer fixes the same day: every AI call shows its cost first (Send is refused while a plan waits; Try again, Check again, Retry and Continue show their price), mixed v0.99 chats show their regular answers in Chat, focus stays put after redraws, a darker amber for light theme, edits are blocked while the Reviewer checks, and the "Whole team" total keeps every call.

## v0.99.6 – Team board
_Built and reviewed at the time; later versions replaced parts of it (the Team tab became the board in Chat in v0.99.8; v0.99.12 and later reworked the look). Ticked on 2026-11-29 so the open items below are the real ones._
Owner-approved 2026-11-12, from Gemini's mockup (`Desktop\Gemeni Code\`). Built 2026-11-12; each item waits on the `reviewer` pass and the owner's test (`docs/TESTING-CHECKLIST.md` section 4e).
- [x] **Board view** (the default, with a **Board | List** toggle; List is the v0.99.5 lanes): a Manager node at the top with the cost pill, and one card per step in a 2-column snake (1 column below 760 px; List below 520 px). Each card shows the agent's icon, name and model, a status chip (blue Active, amber Awaiting/Revising, green Done/Agreed, red Failed), a one-line live activity, and a ▾ drawer with the full output and what it hands on. The running card glows (no pulsing with reduced motion).
- [x] **Arrows:** a curved arrow from the Manager, solid handoff arrows in the giving agent's color, dashed amber arrows into a review step and back from it (solid once that loop was used). They're decoration for screen readers: each card says its links in words ("Gets work from ... · Hands off to ... · Checks ...").
- [x] **Agent identity:** 8 sketch icons and 6 accent colors from the mockup (each color has a darker light-theme version; every pair is tested for 3:1). "Edit identity" (Settings > Agents, or a board card's ⋯ menu): name, model, icon and color, as keyboard radio groups.
- [x] **Dock:** Models | Agents tabs (arrow keys; the last tab is remembered) and a « button that folds it away.
- [x] **One real feedback loop:** a step can check an earlier step (the Manager says so, or the designated Reviewer checks the step before it). It ends with VERDICT: AGREE or VERDICT: REVISE; on REVISE the checked step runs once more with the notes (at most one extra call per run), keeps its first version, and later steps use the new one. The cost before Run shows that possible call ("re-run, only if ... asks for changes") and the total as "up to"; a paid possible re-run always asks first.
- [x] Quick fixes from the v0.99.5 review: the plan is read-only while the Reviewer checks, focus is found again by a stable key (not a button's price text), and the Reviewer's cost is counted the same way everywhere.
- [x] Tests and build pass (290 JS tests on 2026-11-12, including `tests/agentLook.test.js` and `tests/feedbackLoop.test.js`).

## v0.99.7 – Board polish
_Built and reviewed at the time; later versions replaced parts of it (the Team tab became the board in Chat in v0.99.8; v0.99.12 and later reworked the look). Ticked on 2026-11-29 so the open items below are the real ones._
Owner-approved 2026-11-12: bring the Team board closer to the Gemini mockup (`Desktop\Gemeni Code\`). Built 2026-11-12; each item waits on the `reviewer` pass and the owner's test (`docs/TESTING-CHECKLIST.md` section 4f).
- [x] **Collapsed cards** like the mockup: line 1 is the 20 px sketch, "Name · Model" and ⌄; line 2 is the status pill and a one-line preview (live activity while running). Clicking the card's head (or Enter) opens it: focus, task, reason, links, output, hand-off, the first version after a revision, Retry, and "Edit identity". A plan that hasn't run has a small "Select for model" button instead of click-to-select.
- [x] **Status tones:** each card keeps its agent's own color; the status changes the strength (Active: full color, glow and a 10% tint; Awaiting: dimmed; Done/Agreed: 70%; failed: red; skipped/stopped: faint). A check that agreed gets a green **Agreed** badge.
- [x] **Connectors** (owner decision): thin 1.5 px lines, exactly one arrowhead each (an SVG marker in the line's color), from the center of one card's edge to the next. Blue into the agent that's working right now; light grey everywhere else; dashes only mark review and feedback links. Both colors reach 3:1 in both themes.
- [x] **Dock Agents tab:** **+ New Agent** at the top, and **Edit** (pencil) on each agent (with the 20 px sketch).
- [x] **Identity dialog** to the owner's target: "Edit Agent Identity" / "New Agent" with a close (X) button, Name and Assigned model side by side (labels inside the boxes; models say "(Local)" or "(your plan)"), large portrait tiles (8 new detailed line-art portraits, used only here), plain round color swatches, Cancel / Save Changes. New Agent also asks what the agent does and its instructions (required, plain-English errors); a new agent is Active and can be pulled into the Team.
- [x] Fix: Re-plan / Try again gives the new plan its own feedback loop (loopsUsed starts over).
- [x] Tests and build pass (302 JS tests on 2026-11-12).

## v0.99.8 – Board in Chat
_Built and reviewed at the time; later versions replaced parts of it (the Team tab became the board in Chat in v0.99.8; v0.99.12 and later reworked the look). Ticked on 2026-11-29 so the open items below are the real ones._
Owner-approved 2026-11-12, matched to the owner's two mockups (the board and the identity dialog). Built 2026-11-12; each item waits on the `reviewer` pass and the owner's test (`docs/TESTING-CHECKLIST.md` section 4g).
- [x] **The board IS the Chat screen:** no Team tab (and no Ctrl+4). A chat becomes a Team chat when you pull an agent in from the right or click **Team** on the Solo | Team switch in the message box. Old Team chats open in Chat as boards. Normal chats look and work exactly as before (with a slim « handle on the right for "Models & agents").
- [x] **A clean canvas:** the Manager node at the top ("Manager: <model>", the King portrait, the estimated cost), the agent nodes in a ring, the lines, and the message box. Pulled agents show as **Ready** nodes before Send, the Reviewer last. Older runs fold to one line; the final answer is a normal answer below the board.
- [x] **Manager panel:** click the Manager node (or Tab to it and press Enter): the Manager's model, the plan check (Reviewer switch and picker), "Show the plan before running", the cost of what's left, "Show as list" and "Clear team".
- [x] **Plan bar** above the message box while a plan waits: "Plan ready · 4 agents · up to $0.004" with **View plan**, **Edit** (the plan in a dialog), **Run** and **Cancel**. The Reviewer's plan verdict and its three choices show there too.
- [x] **Loop B:** the designated Reviewer always goes last and checks everyone's work. It ends with VERDICT: PASS or VERDICT: FIX <agent>. On FIX, a dashed line goes straight to that agent, which re-runs once with the notes; the Reviewer checks once more; then a **return line** takes the work back to the Manager for the final answer (whatever the second verdict). Both possible extra calls are in the "up to" cost before Run, in the confirm, and on Continue/Retry. PASS the first time means no extra calls.
- [x] **Lines:** blue into whoever is working (including the return line while the Manager writes the final answer), light grey otherwise; dashes only for the line into the Reviewer and the fix line. Narrow windows: 1 column, with the return line in the left margin.
- [x] **Cards like the mockup:** the status pill(s) on top with ⌄, the name and "• model" on two lines, a 48 px portrait on the right in the agent's color, a divider, then the activity line. About 320 px wide with large gaps.
- [x] **New detailed portraits** (our own original line art) for all 8 characters, used on the cards (48 px), the dock (36 px), the Manager node (28 px) and the identity dialog (72 px).
- [x] **Dock rows:** portrait, name and **+ Pull**; the pencil (Edit) shows on hover or keyboard focus, and the ⋯ menu has Edit and Pull too. **+ New Agent** sits at the bottom of the list.
- [x] Tests and build pass (318 JS tests on 2026-11-12, including `tests/loopLayout.test.js`).

## Rework phases 3 and 4 – Workspace (built 2026-11-26)
Owner asked to build phases 3 and 4 of `docs/archive/REWORK_PLAN.md` together, plus a Brain helper. Built and reviewed by the `reviewer` agent; each item still waits on the owner's hands-on test in the desktop app.
- [ ] **Workspace page** (sidebar): projects as real folders, seats (Lead, Builder, Reviewer, Researcher) with suggested seating and badges, the conversation, approval cards, and Plan | Files | Preview | Run map.
- [ ] **Run loop:** Lead questions or plan with done checks, Run after seeing the cost, Builder then Reviewer per task (1 to 5 rounds, set per project), spending limit per project with Continue, Lead summary with Brain suggestions. @Seat talks to one seat.
- [ ] **Safety:** checkpoint before every change (and before every command), Undo and a checkpoint timeline, approvals for delete / run / install / network, paths checked in Rust, git ignores hooks planted in the project.
- [ ] **Preview** (private `rtpreview` address), **Export as zip**, **Push to GitHub** (after approval; Roundtable's own data is never sent).
- [ ] **Claude Code in agent mode** (edits files only, no commands or network). Codex stays chat-only: its sandbox still runs commands.
- [ ] **Brain helper** ("Ask an AI" on the Brain page) and the **3D Brain map**.
- [x] Tests: 410 JS and 29 Rust tests pass (2026-11-26).

## Owner ideas after v0.99.10 (built in v0.99.11 on 2026-11-26)
These, plus the second-brain features (You seat, life templates, Break it down, Next step, Today page, Focus session, Weekly review, Quick capture, nudges, search by meaning, templates from projects), are now one combined list in `docs/archive/REWORK_PLAN.md` Phase 7 ("The final release (combined)"), built before the docs.
- [ ] **Spending limit default about $1** (now $0.50). `DEFAULT_LIMIT` in `src/lib/workspace/costGuard.js`; existing projects keep their own value.
- [ ] **Explain the round table on the Plan view:** say plainly who does what and in what order (Lead plans, seats work, Reviewer checks, back to the Lead). Files: the Team tab (`viewSwitch` and the Team board) in `src/ui/workspaceView.js`; the old `runMapTab` no longer exists.
- [ ] **The Lead decides who talks to whom and when:** instead of the fixed Builder then Reviewer pairing, the plan says for each task which seat works, who checks it, and who hands off to whom (the Run map draws that). The person can change it before Run. Files: `src/lib/workspace/plan.js` (plan shape), `loop.js` (`doTask`).
- [ ] **Drop the fixed "round table" order in the Workspace:** the Lead (or the person) chooses the handoffs per task, as above.
- [ ] **"Run to the end" mode:** the table keeps going task after task until the project's done checks pass, without stopping between tasks. It still stops for approvals (delete, run, install, network) and at the spending limit, so the owner's "never spend without showing the cost" rule holds. Off by default; turn on per run.

## v0.99.12 – Cleanup and finish (owner request 2026-11-27, built 2026-11-27)
Mockup and fix list approved: https://claude.ai/artifact/VcDwBUevSLzZzRBi5QbPwo
- [x] Slack/Teams-style shell: icon rail with labels, chat panel only on Home/Chat/Second opinions, Brain review dot, Ctrl+K "Go to anything".
- [x] Brain: one header row, notes + map, review queue opens from the "to review" button, switches in an Options menu.
- [x] One side-panel style for pop-outs (infoDialog and Connect); yes/no boxes stay centered.
- [x] Settings > API keys: company tiles; 3-4 picks per company with "Show all N models"; retired-model notes with a one-click switch (src/lib/retired.js, dates checked 2026-11-27).
- [x] Snap screen in the message box (getDisplayMedia, no new dependency), Ctrl+Shift+S, crop dialog.
- [x] Agents page: grid of compact cards, ? hint, Ways to work (Anthropic and OpenAI agent guides), Team settings folded.
- [x] Speed: Usage loads on first open; dead sidebar CSS removed.
- [x] GPT-6.2 Astra/Sol and Claude Fable 5.2 prices, Grok picks, What's new panel after an update.
- [ ] Owner hand checks: TESTING-CHECKLIST section 4i (Snap screen needs the real desktop app).

## v0.99.13 – Master build spec (owner request 2026-11-27, built 2026-11-27)
The owner's "Roundtable 1.0 Master Build Specification", with Claude's five suggestions accepted (local-only idle clean-up, 3D Brain kept, 190 MB core target, pictures through OpenAI/Gemini keys, History via "View all" and Add AI in the Chats header).
- [x] Phase 1: rail Home, Chats, Projects, Brain, Agents | Usage, Settings; list column per section; project tags on chats; waiting dots; drawer Cancel left.
- [x] Phase 2: 3D Brain panning + Home; pinned project brief; one-hop linked notes; ADD/UPDATE/DELETE labels; note front matter; opt-in local idle clean-up.
- [x] Phase 3: Settings > Tools (MCP 2026-07-28 with legacy fallback; stdio via Rust, remote addresses allowed one by one); approval for every tool use; picture-model retirements.
- [x] Phase 4: canvas (live preview in rtpreview _canvas), Make a picture, paste crop, cost next to Send, project-scoped brief/notes/tools.
- [x] Phase 5: per-run spending limit, helper directive; one fix round (not configurable: loop B is built for one round).
- [ ] Not done: Workspace file writes still run without a per-write approval (each is checkpointed and undoable, as before).
- [ ] Owner hand checks: TESTING-CHECKLIST 4j.

## v1.0.3 – Owner fixes (requested and built 2026-11-28)
- [x] Usage page fits narrow windows; big numbers shortened (717k); pie shows up to 7 AIs
- [x] Usage: average cost and tokens per question, and per-AI averages
- [x] Home: Customize (pick the cards), Hide this card, calmer default
- [x] Projects: drop files in or "Add files" (PDF/Word also get a text copy)
- [x] Projects: tokens and cost per AI at the bottom of every project
- [x] Projects: Team | Output windows (agent board) and a Result card with the combined answers and the main file shown
- [x] Brain "neurons firing" map (Alive switch), neural palette across the app
- [x] Usage: every section a dropdown with a one-line summary; Answers by AI (speed, length, cost per answer, accepted %)
- [x] Tested with real AIs: Simple project ~1.2k tokens/$0.005 per answer; Team website 11.5k/$0.011; Team research brief 8k/$0.008; Chat ~550-800 tokens in per turn

## Fix before 1.0 (logged 2026-11-14, not built yet)
- [x] **Gemini "your Google account" no longer works.** (2026-11-27: no longer offered in Add an AI or Settings; existing setups keep working. Antigravity CLI not looked into.) Google stopped Google-account sign-in for Gemini CLI on 2026-06-18 for individual accounts (including Google AI Pro/Ultra). Sign-in now fails with "This client is no longer supported for Gemini Code Assist for individuals… migrate to Antigravity" ([Google's release notes](https://docs.cloud.google.com/gemini/docs/codeassist/release-notes), [gemini-cli issue #28229](https://github.com/google-gemini/gemini-cli/issues/28229)). To do:
  - Remove or relabel the `sub:gemini` option (`src/lib/providers/cli.js`, the Gemini wording in `src/lib/recommended.js`, the `gemini` tool in `src-tauri/src/cli.rs`, README and Settings > Subscriptions). Point people to the free AI Studio key instead.
  - Look into **Antigravity CLI** (`agy`) as a replacement: can it answer one question non-interactively with streamed output, and do Google's terms allow using it from another app? Ask the owner before building.

## v1.0 – Share it
The owner's device tests come **last**, after everything above is built and reviewed.
- [x] Windows installer (.exe), no Python/Node needed (1.0.0 built and clean-installed 2026-11-28)
- [ ] macOS build: Tauri builds Mac apps only on a Mac, so either build on the MacBook (`npm run tauri build`) or add a GitHub Actions macOS build. Check the Windows-only code paths first (`#[cfg(windows)]` in lib.rs, file paths, the Start Ollama button, Ctrl vs Cmd shortcuts).
- [ ] README screenshots/GIF, three-step install (three-step install written in v0.9)
- [ ] **Final step: owner hands-on test on two machines** (owner request 2026-11-08). Don't call 1.0 done until Brody has checked both:
  - **Windows laptop, fresh look:** a clean install from the installer (uninstall first, and test with a fresh app data folder), first-run wizard, Ollama chat, Compare, saved comparisons, trash/restore, export, a cloud key. Work through `docs/TESTING-CHECKLIST.md`.
  - **MacBook:** the same list on the Mac build. An unsigned Mac app needs right-click → Open the first time.
  - Claude prepares the step-by-step test list for each machine and records the results here. Anything that fails gets fixed and retested on that machine.
  - Only after both pass: publish the first GitHub release.

## Done early (built and checked ahead of schedule)
- [x] Personas (reusable system prompts, like the agent team)
- [x] Drag a text file (.txt, .md, .csv) into chat (shown as a file card since v0.9)
- [ ] Attach your own pictures (paperclip, drag-drop, paste), sent to AIs that can see them (built, reviewer fixes done in v0.9, checked with a model that can't see pictures. **Needs owner test** with a real vision model)
- [x] Export a chat or a comparison as Markdown
- [x] Keyboard shortcuts, collapsible sidebar
- [x] Usage page (spend per model and per day)
- [ ] "Connect" buttons for Claude and DeepSeek (built; **needs owner test** with a real key)
- [x] **Clean up the code** (from the dropped v0.98 phase): unused imports and the old discussion bar / review-row code and CSS removed (2026-11-11). `chatView.js` is about 1,000 lines; splitting it is left for later.
- [x] Tests and build pass for v0.98 (225 JS tests, 9 Rust tests on 2026-11-11); new tests for Trash/saved comparisons, PDF/Word rules, recommended models, models folder and plan limits.
- [x] Version 0.98.0 installer built and `docs/TESTING-CHECKLIST.md` updated for every v0.95 feature (`Roundtable_0.98.0_x64-setup.exe` 4.24 MiB and `Roundtable_0.98.0_x64_en-US.msi` 5.86 MiB; checklist sections 4 and 4b).

## Someday
- Drag a PDF into chat
- Export a comparison as an image

## Brain clean-up (owner request 2026-11-29)
- [x] Right-click a note or folder in the Brain list (or the note's Delete button) to delete it after a confirm; Windows Recycle Bin; notes Roundtable needs are protected.
- [x] Tidy up's approved Delete really deletes (Recycle Bin), and can delete whole project folders; no more archive/deleted/.
- [x] Archive folded at the bottom of the list, off the map and never sent to the AIs.
- [ ] Owner's hands-on check in the desktop app (docs/TESTING-CHECKLIST.md 4k).

## Agent office (owner request and mockups 2026-11-29, built 2026-11-29)
- [x] Pixel-art isometric office above the Projects Team board (mockup rounds 1-6 approved by the owner): Lead's glass office, 8 desks, break room for idle seats.
- [x] Voxel people in their AI's color; papers carried for hand-offs, paper plane for send-backs; approval tray; printer for the result; whiteboard shows the plan.
- [x] Drop a note for a seat: answered right away when the table is free, otherwise read at that seat's next step (`pendingNotes`, read once).
- [x] Both / Office / Boxes switch (remembered), zoom and drag, "while you were away", night/day from the theme, reduce motion = still office.
- [ ] Owner's hands-on check with a real run.

## Owner fixes (requested and built 2026-11-29, evening)
The list is `docs/FIX-LIST.md` sections A and E.
- [x] Projects plan review: "Who works on this plan" picks each seat's AI; task pickers name the AI
- [x] Office: real office layout (desk row, a pod, meeting table, kitchen), night windows in dark theme, solid walls that fade when someone is behind them
- [x] Office: desk items by job (Builder, Reviewer, others' posters), seated people lean back, droid stands out, darker outlines
- [x] Office: bigger whiteboard that fits the goal; opt-in "Shorten the goal for the board" (local AI first, cost shown first)
- [x] Pixel people on Team chat cards, agent pictures and the Projects board (no more knights); a mix of light and dark skin tones
- [x] Brain: Select mode to delete several notes or folders at once
- [x] Small fixes: Esc closes the canvas from inside the preview; spending-limit pause says "Paused at limit"; Brain search reads archived notes; retired-model switch carries per-model settings
- [ ] Owner hand checks: TESTING-CHECKLIST 4l

## Teamwork and quality of life (owner request 2026-11-29, built 2026-11-29)
- [x] Team board as job-tinted note cards with lines (hands work to, checks, the Lead's tasks, and the user's own "talks to" lines); draw lines by dragging or with "Works with"
- [x] Fewer tasks for the user: the Lead treats the user as CEO and only assigns what truly needs them; "Don't give me tasks"; Remove any task; "Hands-off" note on the plan card
- [x] Hand-off notes between seats; optional one question to a connected teammate (counted in the estimate)
- [x] Cheaper suggested seating (cheapest capable AI leads and reviews); Reviewer "can't see the work" stop; optional approval for every saved file; what's left to spend next to Continue; long files flagged
- [x] Home: Connections card (keys saved, plan sign-ins, Ollama)
- [x] Checked live: the home-budget goal planned with zero tasks for the user; Researcher and Builder passed notes; both tasks passed in round 1 for $0.0185 (DeepSeek Flash)
- [ ] Owner hand checks: TESTING-CHECKLIST 4m
- [ ] Devil's-advocate suggestions waiting for the owner's choice (see docs/FIX-LIST.md section F)

## Devil's-advocate fixes and office interior (owner request 2026-11-29, built 2026-11-29)
- [x] F1–F10 (docs/FIX-LIST.md section F): Lead steps in before the user, part-of-file edits, prompt order, JSON retry, honest estimates and unknown-price check, Reviewer memory, Autopilot, no paying twice, team log, seating
- [x] Office G1–G8: glass door, real-time clock, rugs, project and weather talk, a visitor; ceiling-light look-alikes removed
- [x] Checked live: Autopilot website project, 3 tasks passed in round 1 plus the whole-project check, $0.0159 (DeepSeek Flash)
- [ ] Owner hand checks: TESTING-CHECKLIST 4n


## Universal harness, living Brain, agent training and office (owner request 2026-11-30, built 2026-11-30)
Merged from the owner's outside suggestion files (docs/archive/handoff-2026-11-30) and adapted to the app as built.
- [x] Phase 1: token savings (no team log or unrelated task notes sent twice, cache-friendly message order, code mode skips unrelated me/ notes), sturdier hand-off and question parsers, CRLF-safe part-of-file edits, per-AI unknown-price approval, Undo in the project header
- [x] Phase 2: the Brain at every seat, look-ups, learnings by Growth Mode (Manual default), Lifelines (1 paid, up to 5 local), the Reviewer's note in the hand-off chain
- [x] Phase 3: 3D print/CAD, spreadsheet, pictures and desktop app kinds; OpenSCAD runs after Approve with a strict argument check; ready-made MCP servers (OpenSCAD, FreeCAD, Excel, Word)
- [x] Phase 4: Constellation map with labelled lines from seats, Train agents (rules, Growth Mode, five sourced principles), Suggestions with Recently approved and Undo, Brain annex beside the office
- [x] Phase 5: still spend pill on Home, one-click starters, Brain notes shown before sending, calmer hairlines, even-width digits
- [x] Phase 6: 14 pixel people for agent pictures, Brain shelf, small sci-fi nods with hover notes, Lifeline marks, Calm office
- [ ] Owner hand checks: TESTING-CHECKLIST 4o
- [ ] Not done on purpose: true multi-turn teammate questions (follow-ups repeat the first prompt word for word instead, which caching providers charge less for); the Lead stays on the cheaper mid-tier AI (owner choice 2026-11-29)

## Audit fixes (owner's audit 2026-11-30)
- [x] Office: token board fits its screen, solid fridge, couch pose and draw order, sheriff hat
- [x] Home: no flicker or jumping cards on reopen; Ollama status updates by itself
- [x] Team board: square lines with arrows that don't run behind cards, a line into Result
- [x] Tables, quotes and --- lines in answers
- [x] Train as its own rail place, with what agents may record and seven sourced principles
- [ ] Owner hand checks: TESTING-CHECKLIST 4p
- [x] Repo tidy-up: READ.md renamed to OWNER-GUIDE.md; patch file and old zip removed
