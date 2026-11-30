# Roundtable – session handoff

> **Out of date (frozen 2026-11-08).** The current handoff is `docs/CLAUDE-HANDOFF.md`; the open work is in `docs/FIX-LIST.md`. This file is kept as history.

Written at the end of the build session (2026-11-08) so a fresh session can continue without the earlier conversation. Nothing has been committed. The whole repo is still untracked in git.

## Quick facts

- **Repo:** `A:\roundtable` (renamed from `A:\ai-hub`). Tauri v2 + Vite 6.4.5 + plain JavaScript (ES modules). Node 20.12, which is why Vite is pinned to 6.x: Vite 7 and 8 need Node 20.19+.
- **Commands:**
  - `npm install`
  - `npm run dev` (browser at http://localhost:1420)
  - `npm run tauri dev`
  - `npm test` (177 tests, all passing on 2026-11-08, v0.9.0)
  - `npm run build`
  - `npm run tauri build` (release exe plus both installers; Tauri downloads WiX and NSIS itself the first time)
  - `npm run tauri build -- --debug --no-bundle`
- **Rust:** cargo is at `%USERPROFILE%\.cargo\bin`. It isn't on PATH in old shells; in bash, `export PATH="$HOME/.cargo/bin:$PATH"`. Rust unit tests: `cd src-tauri && cargo test` (7 tests, passing).
- **Release build (v0.9.0):** `src-tauri\target\release\roundtable.exe`, with installers at `src-tauri\target\release\bundle\nsis\Roundtable_0.9.0_x64-setup.exe` (3.68 MiB) and `bundle\msi\Roundtable_0.9.0_x64_en-US.msi` (5.30 MiB). The debug exe in `target\debug` is older.
- **App data (Windows):** `%APPDATA%\com.brucietheg.roundtable\` holds `roundtable-data.json`, `api-keys.json` (keys are plain text) and, since v0.9, a `pictures\` folder (one file per attached picture).
  - **Never read `api-keys.json`.**
  - **Owner's data:** setup is finished; there were no chats or usage at the end of the session. Test runs cleaned up after themselves.
  - **Old folder:** `%APPDATA%\com.brucietheg.aihub\` holds old test data from before the rename. The owner may delete it.
- **Stale build output:** `src-tauri\target\debug\ai-hub.exe` and `ai_hub*` files are left over from before the rename. They're git-ignored and safe to delete (that's the "cargo clean stale ai-hub dirs" nice-to-have).
- **How UI testing was done:** a Node script drove headless Edge (or the app's WebView2 through `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333`) over the Chrome DevTools Protocol, using `node --experimental-websocket`. That script lived in a temp folder and is **not** in the repo. Recreate it if needed: launch, connect to `http://127.0.0.1:<port>/json`, then `Runtime.evaluate` and `Page.captureScreenshot`.

## Session 2026-11-08 (late): put on hold
- **Built:** the review boxes in `reviewRow` (`src/ui/chatView.js`). The rework box is now 5 rows and can be resized; Reject opens an optional reason box (saved as the review's `comment`); clicking Reject again clears it. A shared `commentBox()` keeps one box open at a time, keeps typed text if the same button is clicked again, closes with Escape, returns focus to the review button, and closes when another review is picked. Rework checks `state.streaming` again on Send. The reviewer's nice-to-haves were skipped: a visible label, renaming `.rework-box`, catching errors in `onSend`.
- **Started, then stopped and removed** (the owner wanted it on the roadmap only): Save comparisons / Trash / Export all. The draft is in `docs/ideas/saved-compares-draft/` (see its README). `src/` is back to how it was before; 177 tests pass.
- **Roadmap:** v0.95 now has 15 owner items, then a new v0.98 phase (optimize + full review), then v1.0 with the owner's device tests last. See `START-HERE.md` for the status.

## Where things are

| Area | Files |
|---|---|
| Entry and state | `src/main.js`, `src/state.js` (pub/sub: `on`/`emit`), `src/actions.js` |
| Pure logic (unit-tested) | `src/lib/*.js`: providers, pricing, costs (usage log), cache, votes, disagree, symbols, ram, errors, chats, files, format, keys, urls, personas, storage, stream, http |
| Providers | `src/lib/providers/{ollama,claude,deepseek,index}.js` |
| UI | `src/ui/*.js` (one file per screen or part); `src/ui/dom.js` has the safe `h()` element builder |
| Styles | `src/styles/tokens.css` (from `docs/ux-spec.md`), `src/styles/app.css` |
| Rust | `src-tauri/src/lib.rs` commands: `system_ram_gb`, `start_ollama`, `open_external`, `save_to_downloads`, `save_discussion`, `open_discussions_folder`, `save_picture`, `read_picture`, `delete_picture`; `cli.rs` for subscription apps |
| Attachments | `src/lib/files.js` (rules, pure), `src/lib/pictureStore.js` (picture files), `src/ui/pictures.js`, `src/ui/fileCards.js`, `src/lib/providers/vision.js` |
| RAM script | `scripts/measure-ram.ps1` (walks the roundtable.exe process tree; prints private bytes and working set) |
| Tests | `tests/*.test.js` (Node's built-in runner) |

## Session 2026-11-08: v0.9.0 – ready for testing
The owner wants v0.9.0 (everything before 1.0) with an installer for hands-on tests with real AI models. The owner's checklist is `docs/TESTING-CHECKLIST.md`.

- **Pictures, reviewer fixes:**
  - **Stored as files.** In the desktop app, each picture is saved by Rust as `%APPDATA%\com.brucietheg.roundtable\pictures\<id>.jpg|png` (`save_picture` / `read_picture` / `delete_picture` in lib.rs, plain std::fs plus a hand-written base64 converter, no new crates). Names are checked on both sides: `[a-z0-9-]{1,64}` plus `.jpg` or `.png`, so there's no path traversal (Rust tests).
    - Messages keep `{ name, mediaType, file }`. The data is loaded when a picture is shown (`pictureRow`) or sent (`send()` calls `withPictureData`). A small in-memory cache holds the last 12.
    - Pictures are written when the question is added to a chat (`chatView.ask` > `storePictures`), not when attached, so Compare and removed thumbnails leave no files behind.
    - Deleting a chat (and Clear history) deletes its picture files (`state.deleteChats` > `deletePicturesIn`). The `*` repeat reuses the same file names.
    - Browser preview and older chats keep `{ data }` inline, which still works everywhere. In the browser, a full localStorage shows a friendly banner (`storage.js` `onStorageFull`).
  - **Big pictures:** the size is read from the file header before decoding (`imageDimensions` in files.js: PNG, JPEG, GIF, WebP). Over 40 MP is refused. Decoding uses `createImageBitmap(file, { resizeWidth, resizeQuality: "high" })`, then `imageSmoothingQuality = "high"`, and the canvas is freed. A PNG over 3.5 MB is saved as JPEG on white, with quality lowered step by step if still too big. `nameForType` renames, e.g. a GIF becomes .jpg.
  - **Errors:** a new code `TOO_LARGE` ("Start a new chat" button, `newChat` action). Claude maps 413, or a 400 mentioning image/size/too large, to it. openai.js does the same, reads the refused response body before retrying, retries 413 as well, and remembers models that refused pictures (`refusesPictures` Set, this session only). A 413 retry says "Text only (pictures too large)" and isn't remembered.
  - **"Text only"** (chip, banner, `imagesDropped`) is set only when the NEWEST question has pictures (`latestHasImages`). Older pictures are still stripped for text-only AIs, quietly.
  - **Keyboard:** chat pictures (attached, linked, and in answers via markdown.js) are `<button class="pic-btn">` with "View picture <name> larger"; Enter opens, Esc closes and returns focus. `decoding="async"`, `loading="lazy"`. A missing attached picture says "couldn't be found on this PC", not "link may be broken".
  - **Composer:** the 4-picture race is fixed (counts go up before any await). Enter while adding announces "Still adding the picture…". Pending attachments are cleared on New chat or switching chats (`clearComposerAttachments`, called from sidebar.js).
  - **CSP is on** (`tauri.conf.json`, object form): `default-src 'self'`, `style-src 'self' 'unsafe-inline'` plus `style-src-attr 'unsafe-inline'` (style attributes), `img-src 'self' data: https: blob:`, and `connect-src` with `ipc: http://ipc.localhost` plus every host in `capabilities/default.json` (a test keeps the two lists in sync). No `devCsp` was set.
- **Text files as chat cards** (`src/ui/fileCards.js`): pending cards above the box (icon, name, size, × "Remove file <name>") and cards under the sent message ("Open file <name> (size)"), which open a scrollable `<pre>` viewer. Stored as `files: [{ name, text }]` (200 KB limit, inline).
  - `send()` runs `expandFiles` first, so every provider, including CLI, Ollama, DeepSeek and compat, gets `fileBlock` text before the question. The cache key and token estimates include it.
  - Exports and the discussion file write the full file block; Usage > Your questions writes `[file: name]`; the sidebar search snippet has file names. The composer token meter counts pending files.
  - Compare shows the cards, exports them, and gives the judge `[file: name]`. Blind test accepts text files (pictures are still refused).
- **Version 0.9.0** in package.json/package-lock, tauri.conf.json and Cargo.toml (Cargo.lock updated by the build).
- **README:** a new "Install (Windows)" three-step section, "Available now" updated, screenshot TODO kept for 1.0. Also fixed a broken key path: a literal BEL character (0x07) had replaced `\a` in `%APPDATA%\com.brucietheg.roundtable\api-keys.json`.
- **ROADMAP:** a v0.9 section; the cost tracker is ticked; friendly errors, the vision test, Connect, the cloud half of v0.1 and both decisions stay unticked, marked "needs owner test" or "owner decides".
- **Tests:** 173 JS (27 new in `tests/attachments.test.js`), 7 Rust (2 new).
- **Verified in the release exe over CDP (CSP on):**
  - Ollama (qwen3:8b) answered "PELICAN" from a dropped .md file: the file reached the model and the CSP doesn't block Ollama. A fetch to an unknown host was blocked.
  - A 2400×1600 PNG was saved as `pictures/<id>.jpg` (1568×1046 JPEG), with only the file name in roundtable-data.json. It showed the "Text only (can't see pictures)" chip and banner, loaded from its file after a reload, and its file was gone after deleting the chat in the UI.
  - A fake 20000×20000 PNG header got the 40 MP message.
  - The file viewer and picture viewer open (click and Enter), close with Esc, and return focus. No CSP violations.
  - RAM after the run: 223 MB private / 499 MB working set (DevTools attached).
  - Also checked: the browser preview (headless Edge) with inline pictures.
- **Not verified:**
  - **Start Ollama** button: stopping the owner's Ollama was blocked by the permission system.
  - Any real API key; pictures to a real vision model (only qwen3:8b is installed); a fresh install on another PC; the installers themselves weren't run.
- **Left in the owner's data by the smoke test:** one $0 local usage event (qwen3:8b) and an empty `pictures` folder. The test chat was deleted.
- **Reviewer pass on v0.9 (no blockers), then fixed:**
  - At most 4 text files per message, 500 KB together (`sortFiles`, with a friendly message; the composer counts files still being read).
  - "Chat too long" errors: `isContextTooLong` / `isImageTooLarge` / `contextTooLongError` / `picturesTooLargeError` in errors.js. Claude's "prompt is too long" and OpenAI-style "maximum context length" / `context_length_exceeded` become "This chat is too long for <AI>. Start a new chat, or attach less." (code TOO_LARGE).
    - Pictures are blamed only when the text is about a picture.
    - openai.js no longer retries or remembers a context-length 400 as "can't see pictures".
  - `storePictures` deletes the files it already wrote if a later save fails. `deleteChats` warns in the console and shows a banner (via a new `notice` event) if picture files couldn't be deleted.
  - Picture names now need 8–64 characters (JS and Rust), so Windows device names (con, nul, com1...) can't happen.
    - `read_picture` checks the size with metadata before reading.
    - Empty and damaged data get separate messages.
    - `base64_decode` rejects impossible lengths and too much padding.
  - `send()` skips loading picture files for models that can't see them. The cache key falls back to the file name.
  - README: install step 1 points to `bundle\nsis\` until v1.0, plus a privacy line about pictures from links. README and ROADMAP mark the error-text matching and "sent to subscription apps" as unit-tested only.
  - TESTING-CHECKLIST: labels checked against the UI, plus the * repeat, older inline pictures, the 5th file, Excel ANSI CSVs and "blank window = suspect the CSP".
  - Tests after the fixes: 177 JS, 7 Rust. Installers rebuilt. The rebuilt exe was not smoke-tested again; the changes are covered by the unit tests.

## Session 2026-11-08 (late): pricing wording, Usage pie, plan ring, question types
- **Pricing page** explains Free on this PC / Your plan / Pay per question and what a token is. Columns say "Reading your message" and "Writing the answer" ($ per 1M tokens), plus "About 100 typical questions". Added catalog models are listed too, with "Not set" until a price is typed.
- **API keys:** no more Claude/DeepSeek cards up front. One grouped "Connect a service" dropdown (Claude and DeepSeek included, opening their guided panel), and only connected services show as cards.
- **Usage pie:** "Share by AI" donut (`src/lib/donut.js`, tested) with Tokens / Answers / Cost tabs, top 5 plus Other, colors from the dataviz reference palette (`--series-1..5` in tokens.css; checked with the dataviz validator in both themes, with legend labels as relief for light-mode contrast), a legend with values and %, hover highlight, and a hidden table.
- **Top-right plan ring:** when Claude Code reports plan use, the ticker shows a small ring plus "40%" (the tooltip has the full sentence). Plan usage is saved (`planUsage` key) and dropped after its window resets.
- **Question types:** `src/lib/categories.js` (keyword check, free and instant). Each question gets a type chip you can click to change, which updates the usage log and reviews. Usage events and reviews store the type only. Usage has a "By question type" table (questions, used most, approved most), and Highlights adds "For X questions, Y gets approved most". A local-model classifier (the original round 4 idea) is not built; keywords only.
- **Verified in the app:** ring 40%, chip "Coding" plus changing it, the donut and legend, the pricing and keys pages. The test chat was deleted.
- **Usage > Your questions** (`src/lib/questions.js`, tested): a table of every question in the period (when, question, type, which AIs answered with your review), a type filter dropdown, "Show more" in steps of 25, and clicking a question opens its chat. It's read from the saved chats, so the usage log still has no question text. Questions from before types existed get a guessed type (tooltip says so).
- **Setup wizard reworked** (`src/ui/wizard.js`): Welcome asks "How would you like to use AI?" with three unticked options (Free on this PC, A subscription I already pay for, A service with an API key), plus "Set up later". Only the chosen paths' steps run (ollama/model, subs, services). Subscriptions lists Claude Code, Codex, Gemini CLI and Ollama Cloud. Services is the full grouped dropdown (Claude and DeepSeek included, none pushed). A `drawing` guard stops the models-event redraw loop. Walked through in the app.
- **Brand colors** (`src/lib/brand.js`): Claude orange #d97757, ChatGPT green, Gemini blue, Perplexity teal, DeepSeek blue, Mistral/Groq orange, Ollama/Grok gray. Shown as a dot before each answer's AI name, and as the plan ring color. The top right now reads "Claude ◔ 40%". The Usage donut keeps the validated chart palette (brand colors aren't colorblind-checked as a set).
- **Random starter prompts** (`src/lib/starters.js`): a pool of 40 across all question types. Each empty chat shows a random 4, plus a "Show other ideas" button.
- **Pictures in chat:** markdown.js renders `![alt](https://...)`, a line that's only a picture address (png/jpg/gif/webp), and `data:image/(png|jpeg|gif|webp);base64` from AIs (never SVG). Pictures you link show under your message. Click a picture for a larger view with Open in browser; broken links show "Picture couldn't load". Settings > Privacy > "Show pictures from links" (on by default) shows plain links instead when off. XSS tests were extended. **Not built:** actually generating pictures (needs an image model API, e.g. OpenAI images or a Gemini image model).
- **Attaching your own pictures** (built 2026-11-08, waiting on a reviewer check):
  - **Adding:** paperclip (several files at once), drag-drop on the main area, or Ctrl+V of a screenshot. Text files still go into the box as text. The rules are in `src/lib/files.js` (`fileKind`, `checkDroppedFile`, `sortFiles`): .png/.jpg/.jpeg/.gif/.webp, at most 10 MB each before shrinking, at most 4 per message, never SVG. A paste that also has plain text (e.g. from Word) is pasted as text.
  - **Shrinking:** `src/ui/pictures.js` `prepareImage` draws each picture on a canvas with its longest side at most 1568 px. It's saved as JPEG 0.85, or as PNG if it has see-through pixels. A GIF becomes its first frame. Stored on your message as `images: [{ name, mediaType, data }]` (base64, no `data:` prefix). `content` stays a plain string, so old chats and every text reader keep working.
  - **Showing:** thumbnails with a remove (×) button above the box, then under your message (`pictureRow`), also after reopening from History. Click a picture for the same bigger view as before. In Compare they appear under the question. Blind test refuses pictures, because which AIs can see them would give away who's who.
  - **Sending** (`src/lib/providers/vision.js`): Claude gets image blocks; Add an AI services get `image_url` data URLs, and if a service answers 400 or 422 it's asked once more with text only; Ollama gets `message.images` only for vision models (Ollama's `vision` capability, or known names if Ollama is too old to say). DeepSeek and subscription apps (CLI) get text only, plus a note to the AI. When pictures were left out, the answer shows a "Text only (can't see pictures)" chip, and Chat also shows a banner.
  - **Text-only places:** Markdown/text export, the discussion file and Usage > Your questions write `[picture: name]`. Token estimates never count base64. The answer cache key includes the pictures (keys for text-only questions are unchanged).
  - **Not done:** discussion rounds, Summarize and "Where do they disagree?" only send text. Pictures live inside the chat JSON (the HANDOFF plan's "copy files into the app data folder" is not done). They haven't been tested against a real vision API yet.
- **Show thinking:** reasoning is captured from Ollama (`message.thinking`, when "Let it think first" is on), DeepSeek/OpenAI-compatible (`reasoning_content`/`reasoning`), Claude Code (`thinking_delta`), Codex (`reasoning` items) and the Claude SDK (`thinking` event, if Claude sends it; the request wasn't changed). It's saved as `msg.thinking` and shown as a folded "Show thinking (N words)" panel above the answer. While streaming, the footer says "Thinking... (N words so far)". Chat only (not the Compare/Blind columns yet). Verified live with Qwen3 8B.
- Tests: 146 JS passing (30 new in `tests/pictures.test.js`).

## Session 2026-11-08 (night): the full AI list, reviews, roundtable discussions
The owner wants the long AI Hub provider list (so small models can be compared fairly with Ollama), reviews on answers, a roundtable discussion mode with several rounds, a summarizer, and discussion files saved in a folder.

- **Providers:** `src/lib/providers/catalog.js` lists Gemini, Groq, OpenRouter, Mistral, ChatGPT/OpenAI, Grok, Perplexity and LM Studio, all OpenAI-compatible. `openai.js` is the shared client (it reuses DeepSeek's SSE parser). Model lists are fetched live from `/models` (Perplexity has a fixed list: sonar and sonar-pro; check their docs).
  - Model ids look like `api:<service>/<model>`. Chosen models are saved in `settings.addedModels`, and keys in the api-keys store under the service id.
  - `sizeClass()` gives a weight class from the model name, and the model picker has "Small models only (fair match for local AIs)" and, for OpenRouter, "Free only".
  - OpenRouter prices are saved into `priceOverrides`. Other services show "Cost unknown" until the owner types a price.
  - The http allow-list in `capabilities/default.json` was extended.
  - **Verified:** the list renders, the Groq key step renders, and LM Studio not running shows a friendly error. **Not verified:** any real key (none are set up).
- **Reviews:** `src/lib/reviews.js` (key `reviews`, one per answer, no answer text). Each answer has a Review row. Rework asks for a comment, sends original + answer + comment to the same AI, and shows `v2 (reworked)`. Usage has an Approval tile, Average tokens per question, Highlights, and a Reviews by AI table. **Verified** in the app (Accept recorded, shown in Usage, then cleared).
- **Roundtable:** `src/lib/discussion.js` plus a bar under the latest answers ("Roundtable discussion…" / "Summarize all…" / "Open discussions folder"). The dialog has AI checkboxes (by default, the AIs that already answered), 1–3 rounds, and an optional summarizer. Turns run one at a time; each prompt includes the question, every answer so far, and the saved file's path.
  - Rust `save_discussion` writes `Documents\Roundtable\Discussions\<title>-<chatid>.md` (it updates the same file), and `open_discussions_folder` opens it.
  - **Verified end to end:** Claude (your plan) + Qwen3 8B answered, 1 round, then a Claude summary, with the file saved. The test chat and file were deleted.
- A banner can now show good news in a calm style (`ok: true`).
- **More services and Settings:** added Together AI, Fireworks, DeepInfra, Cerebras, Hugging Face, NVIDIA, Cohere, Kimi (Moonshot), Qwen (Alibaba intl) and Jan (local). They appear under "More services" in Add an AI, which folds open. Settings > API keys now shows connected services as cards, plus a "Connect another service" dropdown (grouped) that opens the same setup window. Settings > Subscriptions adds "Other accounts and plans": a dropdown covering Ollama Cloud (`ollama signin` through the Rust sign-in tool, which is sign-in only), plans that work with a key (Perplexity Pro, xAI, Google AI Pro, OpenRouter, HF PRO), and logins that can't be used (ChatGPT, Claude.ai, Le Chat, Copilot...). Base URLs for the new services are from memory and haven't been tested with real keys; check them when a key is available.
- Tests: 104 JS passing.

## Session 2026-11-08 (evening): subscriptions, @mentions, AI Hub chat box
The owner wants subscription sign-in (the round 4 item 7 approach), @mentions that pick an AI and an agent per message, and the chat box restyled like AI Hub v0.2. The owner is testing it during the week; no reviewer pass.

- **Subscriptions:** `src-tauri/src/cli.rs` has `cli_detect`, `cli_open_login`, `cli_run` (streams stdout lines through a Tauri `Channel`, stdin carries the prompt, no shell, fixed args per tool, a temp folder for each run, a 10-minute limit, API-key env vars removed) and `cli_stop`. `src/lib/providers/cli.js` has `CLI_MODELS` (`sub:claude-code`, `sub:codex`, `sub:gemini`), `parseCliLine`, `flatten` and `chatStream`. Settings > Subscriptions has a toggle, Sign in (opens the app in its own console) and Get the app for each tool. It's off by default and shows a policy caveat.
  - Price $0 (`sub:` in `priceFor`), with stats shown as "Your plan (no extra cost)".
  - The top-right ticker replaces "Free so far". It rotates every 6 s (static with reduced motion) through connections: "Claude · Pro/Max via Claude Code · 18% of limit used" (from Claude Code's `rate_limit_event`), API key spend, and "Local AI · always free".
  - **Verified in the app:** Claude Code was detected, the toggle turned on, and `@claude @summ ...` returned "pong" through the owner's plan with the footer "Your plan (no extra cost)". The test chat was deleted. One usage event ($0) remains in the log.
  - **Not verified:** Codex and Gemini (not installed here), the Sign in button, and the not-signed-in error path.
- **@mentions:** `src/lib/mentions.js` (pure, tested). An AI mention starts a job; an agent mention attaches to the nearest AI. Text before the first AI is shared. An agent with no AI uses the chat's AI. Answers run one at a time and are inserted in order; each answer stores `agentId` and `prompt` for Retry. The composer has an @ menu (Up/Down/Enter/Tab/Esc) and a "→ Claude as Researcher" preview, and sent messages highlight mentions.
- **Agents:** Personas are renamed to Agents in the UI. AI Hub templates were added (Software engineer, Researcher, Code reviewer, Proofreader, Devil's advocate, Email writer, Summarizer), and a one-time migration adds them for existing users (`settings.agentsAdded`).
- **Chat box:** it now matches AI Hub: a "Sending to" row with chip-style model and agent pickers, a rounded 24px box with a paperclip (text files) and a bookmark (saved prompts), a round Send button with an up arrow, and the hint line below.
- **Perplexity:** not added. It has no official CLI for subscription sign-in. It could be added as an API-key provider later (OpenAI-compatible); check its docs first.
- Tests: 94 JS passing, 5 Rust passing.
- **Add an AI** (sidebar button above the History line, `src/ui/addAi.js`): one picker grouped into Use your subscription (Add / Sign in / Get app), Pay per question (opens the Connect panel), and Free on this PC (opens the wizard's model step). Screenshot-checked in the app; the Add and Connect buttons themselves weren't clicked.

## Session 2026-11-08 (later): merged in AI Hub v0.2 features, kept simple
The owner asked to combine the old Python AI Hub v0.2 with Roundtable, keeping it fairly simple, and said they would test and review it themselves during the week (no agents or reviewer pass this session).

- **Ported:** History page (full-text search across all chats, Open, Save .md / Save .txt), Notes page, Saved prompts (bookmark button in the composer), Settings > Appearance (Light / Dark / Match my computer, text size Small to Extra large via CSS zoom).
- **Files:** `src/lib/theme.js`, `src/lib/notes.js`, `src/ui/historyView.js`, `src/ui/notesView.js`; `chatToText` and `matchExcerpt` in `src/lib/chats.js`; light tokens in `tokens.css`; storage keys `notes` and `prompts`. (Later removed: the Notes page and `src/lib/notes.js`, in the 2026-11-29 clean-up; saved prompts now live in the Brain as skills.)
- **Tests:** `tests/merge.test.js` (7 tests, including a WCAG AA contrast check of the light tokens). `npm test`: 83 passing. Build and debug exe rebuilt.
- **Smoke-checked in the debug app (read-only):** History, Notes and Appearance render, light tokens apply, the Saved prompts button exists, no JS errors.
- **Not done from round 4 (still queued):** more providers, CLI subscription sign-in, group chats, reviews, projects, attachments beyond text, spending limits, CSV export, extra Usage charts.
- **Not checked:** light theme visually on every page, RAM after these changes.

## Done this session

### Phase 1 and phase 2 (verified earlier by browser and in-app click-through)
- Scaffold, `.gitignore`, all `src/lib` modules, the provider registry, and the full UI from `docs/ux-spec.md`:
  - Chat
  - Compare
  - Blind test and scoreboard
  - Disagree panel
  - Wizard
  - Settings
  - Experiments
  - Shortcuts
  - File drop
  - Safe markdown with XSS tests
- **Ollama `think: false` by default,** with a "Let it think first" toggle for each model.
- **Ollama 403 fix:** the packaged app's origin `http://tauri.localhost` is rejected by Ollama. Fixed with plugin-http's `unsafe-headers` feature plus sending `Origin: ""`. Verified in the app.
- **Renamed to Roundtable everywhere** (identifier `com.brucietheg.roundtable`). `docs/ideas/*` was left unchanged.

### Last round, as finally requested
1. **Settings layout fix: done and verified.**
   - **Cause:** the settings sub-menu reused the sidebar's `.sb-link` class, and the collapsed-rail rule `.sb-collapsed .sb-link { width: 40px; padding: 0; justify-content: center }` squeezed and centered those rows too.
   - **Fix:** a new `.sub-link` class (left-aligned, 36px, nowrap, raised background plus a 3px accent bar when active), the rail rule scoped to `.sidebar`, and `min-width: 0` / `overflow: hidden` on the settings grid.
   - **Checked:** at 800, 1100 and 1446 px, with the sidebar open and collapsed, across all 7 sections (42 cases measured, screenshots looked fine).
   - **Centering: done, not visually checked after the change.** Page content sits in a centered column (max 900px for Settings; `.page` class for Usage and Scoreboard). Titles, intro lines and empty states are `text-align: center`. Long text, answers, tables and form labels stay left-aligned, on purpose, for readability. Offer the owner literal centering if they want it.
2. **B1 blind-test leak: done, unit-level only.** In blind mode, `runInColumn({ blind: true })`:
   - says "Waking up a local model..."
   - replaces a refusal with "This AI chose not to answer this one..."
   - shows a generic error with no action button (most errors name the service)
   - hides stats until the reveal
3. **S1 `.gitignore`: done.** Added `api-keys.json` and `roundtable-data.json`.
4. **S3 `open_external` hardening: done and tested.**
   - **Check:** `is_safe_external_url` in Rust and `isSafeExternalUrl` in `src/lib/urls.js` use matching rules: http/https in any letter case, a non-empty host, no `@`, no whitespace, quotes, commas, `^ & | < >` or backticks, and no control characters.
   - **Tests:** 3 Rust unit tests plus a JS test.
   - **Not checked:** clicking a link in the app.
5. **MIT license: done.** `LICENSE` ("Copyright (c) 2026 BrucieTheG"), `"license": "MIT"` in `package.json` and `Cargo.toml`, the README License section, and the ROADMAP tick.

### Extra work done before the "stop" message
These are built, with unit tests where the logic is pure, **but not click-tested** unless noted. The next session should test them rather than rebuild them.
- **Connect buttons** (`src/lib/keys.js`, `src/ui/connect.js`, used in Settings > API keys and the wizard).
  - **Smoke-tested in the browser:** the cards render, and a fake key in the Connect panel showed the friendly "didn't work" error.
  - **Not tested:** the real sign-in link opening, "Paste from clipboard", Disconnect, and the in-app behavior.
- **Usage page:** `src/ui/usage.js`, plus a rewritten `src/lib/costs.js` usage event log with migration and a 5000-event cap, and the top-bar cost opening Usage.
  - **Smoke-tested:** tiles and a per-model row with 2 local answers. Aggregation unit tests pass.
  - **Not checked:** the daily chart visuals, sorting, reset, and estimated ("est.") marks with real data.
- **S5 servedBy:**
  - `send()` returns `servedBy` (from `resolveServedBy`, unit-tested).
  - Cost, chat label, footer ("Answered by X (backup)") and blind scoring use the model that actually answered.
  - **Not testable without a real Claude fallback.**
- **S6:** Stop on a paid model records an estimated cost (`estimateStoppedCost`, unit-tested) and shows "about $x (est.)". **Needs a real key to see.**
- **S4 judge rule:**
  - `pickJudgeModel` uses the user's own earlier pick, else a local model, else waits for the user to pick. It never defaults to a paid model (unit-tested).
  - The panel shows "(costs a few cents)" next to cloud judges.
  - `aria-modal="true"`.
- **S7:** Privacy has "Clear history" (chats plus saved answers), "Clear votes" and "Clear insights". Each confirm lists exactly what is cleared and what is kept. **Not click-tested.**
- **S8 README:** done (installer coming in v1.0 / build from source, minimum computer, plain-text key line, BrucieTheG, MIT).
- **S9 ROADMAP:** "Done early" list added. "Friendly error messages" is **not** ticked, because the Start Ollama button was never tested. Connect is unticked (it needs a real key).
- **S10:** exports in the desktop app go through the Rust `save_to_downloads` (writes to `%USERPROFILE%\Downloads`, never overwrites, file name sanitized; Rust-tested). The browser still uses a blob download. **Not tested in the app.**
- **Nice-to-haves done:**
  - The cache key includes the think setting (tested).
  - Refusal turns aren't sent back to the model (tested).
  - `formatUsd` never uses scientific notation (tested).
  - The Sonnet chip says "About 1¢ per answer".
  - The missing-model error has a **Download it** button (`downloadModel` action).
  - The wizard progress bar has `aria-valuenow`.
  - The narrow sidebar overlay has a focus trap and closes with Esc.
  - `npm test` is now plain `node --test`. A `tests/*.test.js` glob does not work with Node 20 on Windows cmd; this was checked.
- **RAM work, partly done:**
  - The Claude SDK is lazy-loaded (`loadSdk()` in `claude.js`).
  - Only chat titles plus snippets stay in memory. Messages are stored per chat under `chat:<id>`, with migration from the old all-in-one format. Smoke-tested: switching chats, the index has no messages, search works.
  - Only the last 50 messages render, with a "Show earlier messages" button.
  - `keep_alive` is sent on every Ollama chat. Settings > Models has "Free the model's memory" (After each answer = 0, After 1 minute = "1m" default, After 5 minutes = "5m") and a **Free memory now** button (`unloadAll` via `/api/ps` and `/api/generate keep_alive 0`).
  - "Uses about X GB of memory while answering" shows in the picker descriptions and wizard cards.
  - Compare and Blind run different local models one at a time on PCs under 16 GB (`planColumnRuns`, unit-tested), with the note "Running one at a time to save memory".
  - `state.ramGb` is set at startup.
- **CSP (S2): reverted to `"csp": null`,** because it couldn't be tested and a wrong CSP can blank the app. The proposed policy is in the queue below. **[Superseded: a CSP was turned on and tested in v0.9, see the v0.9.0 section above.]**

## Measured RAM baseline
Measured before the RAM changes: roundtable.exe plus its WebView2 children, 7 processes. The app was driven over the DevTools port, which may add a little.

| Build | Idle, 20 s after start | After a 30-message chat (15 Q + 15 A, local qwen3:8b) |
|---|---|---|
| Release | 167.3 MB private / 384.1 MB working set | 187.9 MB private / 417.5 MB working set |
| Debug | 168.5 MB private / 388.5 MB working set | 230.3 MB private / 459.6 MB working set |

The app is already well under the 1 GB target. Ollama's memory is separate and is the big one (qwen3:8b is about 6 GB while loaded). **No "after" measurement has been taken yet.**

## Remaining queue, copied in full from the coordinator's messages
Status notes in **[brackets]** are mine. Everything else is the coordinator's wording.

### A. Connect buttons for cloud services **[built; needs click-testing in browser and app, see above]**
> "Connect" buttons for cloud services, replacing the bare key fields in BOTH the wizard's keys step and Settings > API keys.
> - One card per service (Claude, DeepSeek): name, status ("Not connected" / "Connected: key ending 9f2a" with check icon, or a plain-English error), and a [Connect] button (becomes [Disconnect] with a confirm when connected).
> - [Connect] opens a small 3-step guided panel:
>   1) "Open the sign-in page" button → open_external to https://platform.claude.com/settings/keys (Claude) or https://platform.deepseek.com/api_keys (DeepSeek);
>   2) short plain-English instructions ("Sign in or create an account, click Create key, copy it"), plus a note that cloud use is pay-as-you-go and needs credit on the account (Claude.ai Pro/Max subscriptions don't cover it);
>   3) a paste field that, on paste, automatically runs the existing Test key and saves only if it works; if not, a friendly error and the option to try again.
> - Bonus if simple: when the panel is open and the window regains focus, check the clipboard ONLY if the user clicks a "Paste from clipboard" button (no automatic clipboard reading; that's a privacy rule).
> - Keep keys in the api-keys store exactly as now. Add tests for any new pure logic. Verify in the browser and in the debug app (with a fake key: error path; open_external: just confirm the call is made, it's fine if your browser opens the page once). Update README/wizard copy. Rebuild the debug exe.

**[Done:** cards, the 3-step panel, auto-test on paste or Enter, a key-shape pre-check (`sk-ant-` / `sk-`), the "Paste from clipboard" button, and a hint (no clipboard read) when the window regains focus. Unit tests are in `tests/connect.test.js`. **Left:** in-app verification and the open_external call.]

### B. Reviewer findings
> **B1 (blocker)** Blind test leaks model names: the "Waking up <model>..." message (columns.js → streamView.js) must say "Waking up a local model..." in blind mode, and Claude's refusal text must not name the model during a blind test (generic "This AI chose not to answer" until the reveal). **[done]**
>
> **S1** .gitignore: add api-keys.json and roundtable-data.json. **[done]**
>
> **S2** Set a strict CSP in tauri.conf.json (e.g. default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' only if needed; connect-src ipc: http://ipc.localhost). Verify the debug app still fully works (Ollama chat through plugin-http, store, wizard) and that npm run dev still works.
**[Not done; reverted to null. Proposed values to try, then verify in the app:**
`"csp": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src ipc: http://ipc.localhost; object-src 'none'; base-uri 'self'; form-action 'none'"`
plus a `devCsp` that also allows `ws://localhost:1420 http://localhost:1420` for hot reload. `'unsafe-inline'` for styles is needed because some elements set a `style` attribute (bar widths, small layout tweaks); remove those first if you want it gone.]
>
> **S3** open_external (lib.rs): parse the URL properly, allow only http/https (case-insensitive, matching the JS), and reject whitespace, quotes, commas, ^, &, | and control characters. Make the JS checks match. No new dependency. **[done]**
>
> **S4** Disagree judge: if every answer is from a local model, default the judge to a local model. Never make a paid cloud call from that panel without the user picking a cloud judge themselves, and show "(costs a few cents)" next to cloud judges. **[built, unit-tested; not click-tested]**
>
> **S5** Surface servedBy through send(), and label, price and score using the model that actually answered. Show "Answered by <fallback> (backup)" in the footer. **[built; needs a real Claude fallback to see]**
>
> **S6** On Stop with a paid model, record an estimated cost (estimate output tokens at ~4 chars/token, input from the prompt the same way) marked as estimated. **[built; needs a real key to see]**
>
> **S7** Clear history also clears the answer cache. Make the confirm dialog list exactly what is cleared (chats, saved answers) and what isn't (votes, insights, keys), with separate buttons in Privacy for votes and insights. **[built; not click-tested]**
>
> **S8** README: remove the Releases/installer claim (say "Installer coming in v1.0; for now, build from source", then the Develop steps); fill the stale placeholders (Getting started, Minimum computer: "8 GB RAM for small local models; any PC for cloud-only"); the License stays TODO (owner decides); "Made by [BrucieTheG](https://github.com/BrucieTheG)"; one Privacy line saying keys are stored as plain text in the app's data folder on this PC. **[done; License is now MIT per the owner's later decision]**
>
> **S9** ROADMAP: tick the Someday items that are actually built and verified (personas, file drop, export, shortcuts, collapsible sidebar; move them into a "Done early" list), tick "Friendly error messages" if verified, and make the README and ROADMAP agree. **[done; "Friendly error messages" not ticked because Start Ollama is unverified; re-check that README and ROADMAP agree after testing]**
>
> **S10** Verify markdown export in the debug app. If the blob-download doesn't save in WebView2, implement saving through a small Rust command that writes to the user's Downloads folder (std only, no new dependency) and shows "Saved to Downloads\<name>.md". **[Rust command built and used in the app; verify in the app]**
>
> **Nice-to-haves:** cache key includes the think setting **[done]**; don't store refusal text as an assistant turn sent back to the model **[done]**; formatUsd never uses scientific notation (show "<$0.01") **[done; amounts from $0.001 to $0.01 show 3 decimals, below that "<$0.01"]**; fix the Sonnet chip copy (~1¢ per answer) **[done]**; missing-model error offers a [Download it] button instead of terminal instructions **[done, untested]**; aria-valuenow on the progress bar **[done]**; the narrow-sidebar overlay gets Esc and a focus trap **[done, untested]**; disagree panel aria-modal set correctly **[done]**; npm test uses "tests/*.test.js" **[not possible on Node 20 plus Windows cmd; used `node --test`, which finds the same files]**; run cargo clean only on the stale ai-hub-* build dirs if easy (else skip) **[skipped]**.
>
> Then: npm test, npm run build, debug exe rebuilt. Report each item as fixed / verified how / skipped why.

### C. Owner request: centered layout **[CSS done; needs a visual check]**
> "Text centered on everything." Interpretation: every page's content column is centered horizontally in the main area. Right now Settings content hugs the left with empty space on the right; same for Scoreboard and others. So:
> - Settings: the sub-menu plus content block forms one centered unit, max ~900px, with the sub-menu items left-aligned inside it (per the earlier fix).
> - Scoreboard, Usage, wizard, empty states, chat column: all centered.
> - Page titles, intro lines and empty-state text: text-align:center.
> - Long body text, answers, and form labels stay left-aligned inside their centered column, for readability. Mention this choice in your report so I can offer the owner literal centering if they want it.

### D. Usage page **[built; smoke-tested; check visuals, sort, reset, est. marks]**
> A new **Usage** page. Add a sidebar entry directly ABOVE Scoreboard (icon plus label "Usage"; in the collapsed rail too, with a tooltip). Clicking the top-bar "This month: $x" cost also opens it, replacing the popover. Contents:
> - Period switch: This month / Last 30 days / All time.
> - Summary tiles (big number plus a muted label): Total spent; Questions asked; Tokens (in/out); "Saved by answer cache" ($ and count; only when the cache experiment has been used); Free local answers (count).
> - Per-model table: model, Local/Cloud chip, questions, tokens in, tokens out, cost, share of spend as a bar (accent fill, number printed as text too). Sortable by cost.
> - Daily spend chart for the period: simple accessible CSS/SVG bars, one accent color, the value on hover/focus, plus a visually hidden table for screen readers. No chart library.
> - Estimated amounts (DeepSeek prices, costs recorded on Stop) are marked "est."
> - Empty state: "No usage yet. Ask something and it will show up here."
> - A [Reset usage...] button with a confirm.
>
> Data: extend costs.js to record per event {date, modelId, servedBy, inTok, outTok, costUsd, estimated, cached, kind: chat|compare|blind|judge}, cap ~5000 events, and migrate existing totals. Add unit tests for the aggregation (per model, per day, periods, cache savings). Keep it readable. Same verification and rebuild as before.

**[Note:** the per-model column is labeled "Answers", because a Compare question gives one answer per model. Questions are counted once per question id (`qid`) in the tiles.]

### E. RAM target **[partly done; no "after" measurement yet]**
> RAM target: the app should use as little RAM as possible, under 1 GB, before any Ollama model is loaded. Measure it, don't guess. The total is roundtable.exe plus all of its child msedgewebview2.exe processes (private bytes and working set). Use a PowerShell script that walks the process tree from roundtable's PID; save it as scripts/measure-ram.ps1 so the owner can rerun it. Measure both the debug build and a release build (`npm run tauri build -- --no-bundle` is fine), idle and after a 30-message chat, and report the numbers before and after your changes. Reductions to make:
> - Lazy-load the Claude SDK with dynamic import() only when a Claude call happens **[done]**; lazy-load the wizard and settings modules too **[not done]**.
> - Long chats render only the last ~50 messages, with a "Show earlier messages" button. **[done]**
> - Cap in-memory state; don't keep every chat's full text loaded, just the open one plus titles. **[done; note the Tauri store plugin still holds the whole data file in Rust memory]**
> - WebView2 memory flags via tauri.conf windows[].additionalBrowserArgs, only if measured to help. Keep the defaults Tauri needs, e.g. "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection". Don't break anything. **[not done]**
> - Release profile in Cargo.toml: opt-level="s", lto=true, codegen-units=1, strip=true, panic="abort". **[not done]**
> - Ollama memory (this is where the real RAM goes):
>   - Settings > Models gets "Free the model's memory": After each answer (keep_alive 0) / After 1 minute / After 5 minutes (Ollama default). Default to "After 1 minute" and pass keep_alive on every Ollama request. **[done for chat requests; pull and list don't load a model]**
>   - Add a [Free memory now] button that unloads loaded models (POST /api/generate with {model, keep_alive: 0}). **[done, untested]**
>   - The model picker and wizard show "Uses about X GB of memory while answering" (≈ file size × 1.2). **[done]**
>   - In Compare/Blind with 2+ local models on a PC with <16 GB RAM, run the local columns one after another instead of in parallel, with the note "Running one at a time to save memory". **[done, unit-tested; only one model installed, so never seen live]**
> - Never preload a model at startup (make sure the wizard check and listModels don't load one). **[the code only calls /api/version, /api/tags and /api/ps at startup, which don't load models; check with `curl localhost:11434/api/ps` after starting the app]**
>
> Report the measured RAM table. Don't commit.

## Unverified items (test these first)
1. **Desktop app:** the new build hasn't been opened. Check, in order:
   - Wizard, chat and Compare work.
   - Export saves to Downloads ("Saved to Downloads\<name>.md").
   - The Connect panel's "Open the sign-in page" opens the browser.
   - "Paste from clipboard" works in WebView2, or falls back to the friendly message.
   - Free memory now.
2. **Real Claude and DeepSeek keys:** Connect success, a streaming answer, cost tracking, the "(est.)" marks, Stop estimates, and the servedBy backup label.
3. **Ollama-not-running path:** the Start Ollama button.
4. **Visual check of centering** on Settings, Usage, Scoreboard and the wizard.
5. **Privacy clear buttons, Usage reset and sorting, and the daily chart's keyboard reading** (Left/Right arrows).
6. **"After" RAM measurements** (debug and release, idle and after 30 messages), using `scripts/measure-ram.ps1`.
7. **The blind-mode messages (B1)** in a real blind test: the wake note and a refusal.

---

# Owner requests, round 3 (2026-11-08): build next session, in this order
Hard constraint: the app must use under 1 GB of RAM before any Ollama model loads. Rerun `scripts/measure-ram.ps1` after each feature.
Note: the owner's request for a color per model replaces the "one accent color" rule in CLAUDE.md for model colors only. Update CLAUDE.md to say so.

1. **Sidebar: separate "New chat" and "+ Add AI bot".** "+" opens a dropdown or picker of providers and models. Picking one adds a bot to the user's Bots list in the sidebar (Slack-style). "New chat" is its own button.
2. **More providers, each through a Connect card:**
   - **OpenRouter:** one key, hundreds of models, including the free `:free` ones. It's OpenAI-compatible, so reuse the deepseek.js pattern.
   - **Google Gemini:** an AI Studio key, with a free tier.
   - **Groq:** a free tier.
   - **Mistral:** a free tier.
   - **OpenAI.**
   - Inside the picker, show a curated "Best free options" list.
     - Local Ollama models: qwen3 (0.6b/1.7b/4b/8b), llama3.2 (1b/3b), gemma3 (1b/4b), phi4-mini, deepseek-r1 distills.
     - Free API tiers: Gemini, Groq, Mistral, OpenRouter `:free`.
   - Check each provider's current free tier, pricing and model ids on its official docs before building. Don't trust memory.
3. **Subscription sign-in:** only where the provider officially allows third-party apps.
   - Claude.ai Pro/Max: NOT allowed. Anthropic permits API keys only. Explain this in the UI.
   - Research Ollama account sign-in (cloud models), Google sign-in for Gemini, and OpenAI. Never use cookie or session scraping or unofficial login methods.
   - Where only a key is possible, the Connect card says so plainly.
4. **Top right:**
   - Remove "Free so far". Replace it with a money ticker that starts at "$0.00" and slowly rotates, about every 6 s, through each connected bot: "<color dot> Claude · API key · $0.42 this month".
   - Show the connection type the app actually knows ("API key", "Local", or an official sign-in plan name if one exists). Never claim "Pro Subscription" unless it's verified.
   - Stays static when reduced motion is on. Clicking it opens Usage.
5. **Color per bot:** a color picker (about 12 preset colors, each contrast-checked) on each bot. Used on avatars, column headers, ticker dots and chart series. Always shown next to the name, never color alone.
6. **Slack-style drag:**
   - Bots and sidebar sections can be dragged to reorder (saved).
   - A bot can be dragged onto Compare/Blind columns or into a chat to add it.
   - A keyboard alternative is required (Move up/down in a menu).
7. **"Discuss" button (bots feed off each other):** in Compare, one click runs a round in which each bot sees the others' answers and replies with improvements or rebuttals.
   - Rounds: 1–3, with a cost estimate shown first for cloud bots.
   - Shown as a threaded conversation.
   - Local bots run one at a time on PCs with under 16 GB.
8. **Accept / Reject / Rework with comment** on every answer.
   - Rework opens a comment box, sends the comment back to that bot, and shows the revised answer as a new version (v1 → v2), with the comments kept in the thread.
   - Accept and Reject are recorded and shown on the scoreboard.
9. **Notes area** (sidebar, directly above Usage):
   - The user writes notes. Typing `@` brings up a menu of the user's bots (e.g. `@llama3.2:3b`).
   - The mentioned bot replies inline under the note with tips on using AI better.
   - Notes are saved locally.
10. **Bots know the user's symbols and colors:** each bot's system prompt includes the user's symbol legend (≡ → * # @ ^) and the bot's display name and color, so answers can use the symbols. Keep it short to save tokens.
11. **More charts on Usage:**
    - spend by bot (bars in each bot's color)
    - questions per day (line)
    - local vs cloud split
    - accept/reject rate per bot
    - Use the `dataviz` skill guidance, inline SVG, no chart library (RAM).

Then: unit tests, `npm test`, `npm run build`, the debug build, the RAM measurement, and the `reviewer` pass covering rounds 2 and 3.

---

# Owner requests, round 4 (2026-11-08)
**Reference:** the owner's earlier "AI Hub v0.2" (Python stdlib + vanilla JS) is in `docs/reference/ai-hub-v0.2.zip` (copied from the owner's Downloads).
- Unzip it into its own scratch folder; it's reference only, not part of this repo.
- Read its `README.md`, `static/js/*.js`, `hub/usage.py`, `hub/providers.py`, `hub/files.py` and `docs/screenshots/*.png`.
- Match its feature level where it's better. Reuse its ideas, rewritten in Roundtable's code style.

1. **Usage charts.**
   - A donut chart "Share by AI" with Tokens / Questions / Cost tabs; legend with name, value and %; total in the middle.
   - A stacked "Questions per day" bar chart.
   - Stat tiles: questions, tokens (in/out), average tokens per question, average wait, estimated cost, approval score (accept/rework/reject).
   - A Highlights list: "You use X most", "Highest approval: X", "For Coding questions, X gets approved most".
   - **Question categories:** after each question, a local Ollama model tags it with one category (Coding, Writing, Research, Math, Advice, Other).
     - Free, runs in the background at low priority, short prompt, keep_alive 0.
     - Tell the user in the UI: "Categories are sorted for free by your local model (<name>)."
     - If Ollama is unavailable, use a simple keyword fallback.
     - Store only the category, never the question text, in the usage log.
2. **Saved chats and projects.**
   - Every conversation is saved automatically.
   - **Projects** (folders) group chats so the user can return the next day: create, rename, color, drag chats in, pin a project.
   - A History view with full-text search across all chats, reopening, and saving a chat as .md or .txt.
   - Projects can hold project notes and default bots.
3. **Attachments.**
   - Paperclip, drag-drop and paste, for files, pictures and whole folders (a folder becomes a list of its text files, with a size cap and a confirm showing the total size).
   - Text, Markdown, CSV and code files are read locally.
   - PDF and Word: check how the old version did it (`hub/files.py`). Only add a parser dependency after asking the owner.
   - Images go only to models that can see them (Claude, Gemini, OpenAI; Ollama vision models like `gemma3`, `llava`). Other models get a clear "This AI can't see pictures" chip.
   - Files are copied into the app data folder.
4. **Pricing explained.**
   - A "How pricing works" page or panel in plain English:
     - Subscription vs API key vs free local.
     - What a token is ("about ¾ of a word").
     - Example costs ("a typical question and answer is about 1,000 tokens, which is about $0.002 on Haiku 5.5").
     - A per-model table with a "cost per 100 typical questions" column.
     - Spending limits.
   - Add **monthly spending limits per paid AI**: warn at 80%, stop at 100% with a friendly message.
5. **More freedom, Slack/Discord/Teams style.**
   - **Group chats** with 2+ bots: @mention to ask specific bots, "Take turns" vs "Answer separately" modes, a **Follow-up round** (react, debate, find weak spots), and **Combine** (one AI merges everything into a final answer).
   - **Messages:** emoji reactions on messages, reply-in-thread, pin message, edit and resend your message, copy.
   - **Saved prompts** (bookmark button next to the message box).
   - **Agents:** a bot plus standing instructions, e.g. Proofreader or Code reviewer. This replaces or extends personas.
   - **Sidebar sections:** Your AIs / Group chats / Projects, then Chat, History, Agents, Notes, Usage, Help, Settings.
   - **Usage CSV export:** a dialog to pick a date range and columns. Key columns: date, time, AI, model, connection type, project, category, tokens in, tokens out, cost, estimated?, wait (s), review (accept/rework/reject), comment. Never the chat text unless the user ticks "include questions".
6. **Light and dark mode.** Light / Dark / Match my computer, plus a text-size setting.
   - Define light tokens in tokens.css under `[data-theme="light"]` and `@media (prefers-color-scheme)`.
   - Contrast-check every token pair to WCAG AA, including the bot colors in both themes.
7. **Subscription sign-in, done the way the old version did it.**
   - Use the official command-line apps the user installed and signed into themselves: Claude Code (Claude Pro/Max), Codex CLI (ChatGPT Plus/Pro), Gemini CLI (Google account).
   - Roundtable detects them, runs them as local processes and reads their output. Per-question cost shows as "Subscription" ($0, uses plan limits), and the ticker shows e.g. "Claude · Pro/Max via Claude Code".
   - **Policy caveat for the owner** (state it in the UI and README): this uses each person's own installed CLI on their own PC, for personal use.
     - Check each vendor's current terms before shipping.
     - Anthropic does not allow third-party products to offer Claude.ai login, so Roundtable must never handle the login itself or ship credentials. The user signs in inside the official CLI.
   - Keep it behind an "Advanced: use my subscription app" option.
   - New Rust command: spawn the CLI with arguments only (no shell), stream its stdout, enforce a timeout.

After rounds 3 and 4: rerun the RAM measurement (must stay under 1 GB before a model loads), then a full `reviewer` pass and the `ux-designer` light-theme check.

## 2026-11-10 – v0.95 build started, STOPPED MID-WAY (usage limit)

Pre-session snapshot of the source (temp folder, may be cleaned up):
`C:\Users\brody\AppData\Local\Temp\claude\595db2f7092e31c8\adf82c58-50f4-451c-909d-751006935f0e\scratchpad\roundtable-snapshot-2026-11-10`

**Finished (tests passed, not yet seen in the running app, not yet reviewed):**
- Usage page: summary + "More data", "Save all usage as CSV" (`src/ui/usage.js`, `src/lib/csv.js`, `usageSummary.js`, `usageExport.js`). `src-tauri/src/lib.rs` now keeps .csv/.txt endings when saving to Downloads.
- Agents Save/Delete button size; 40 plain-text file types; a model per agent; reported model from the subscription apps (`src/ui/settings.js`, `composer.js`, `src/lib/files.js`, `personas.js`, `providers/cli.js`, `providers/index.js`).
- Shared `src/ui/thinking.js`; per-area style files `src/styles/v095-*.css` linked in `index.html`.
- Chat screen spec written: `docs/ux-spec-chat-v095.md`.

**Stopped half-way. Treat these files as UNFINISHED and check them before trusting them:**
- Compare / Blind / Scoreboard builder (winners per category, up to 6 models, + Add model, Combine answers, Blind with medals, Show thinking): `src/ui/compareView.js`, `blindView.js`, `columns.js`, `scoreboard.js`, `disagreePanel.js`, `src/lib/votes.js`, any new `src/lib/winners.js` / `combine.js`, `src/styles/v095-compare.css`.
- Chat window builder (the spec above, plus `answerLabel(msg)` in the answer header and `startsWith` in `src/lib/brand.js`): `src/ui/chatView.js`, `composer.js`, `thinking.js`, `focus.js`, `src/lib/discussion.js`, `src/styles/v095-chat.css`.

**Next:** run `npm test` and `npx vite build`, read the half-done files, finish both builders' items, then `reviewer` on everything, then tick ROADMAP.md and fix the ".txt, .md, .csv only" wording in README.md and docs/ux-spec.md.
**Not started:** Save comparisons / Trash / Export all; PDF and Word (needs owner OK for a library); ChatGPT up front; Ollama models folder; plan limits.

## 2026-11-11 – v0.95 finished, v0.98 started (no agents, at the owner's request)

**Built and tested (225 JS tests + 9 Rust tests pass; `vite build` and `tauri build` work):**
- Chat cleanup per `docs/ux-spec-chat-v095.md`: the "Discuss / Combine…" button in the Sending-to row opens one dialog (Discuss | Combine, speaking order with ↑/↓ and Alt+arrows, random order, 1–5 rounds, final-answer picker, live cost line, prefs saved in `discussionPrefs`). The old `.rt-bar` and the two dialogs are gone. The answer footer is now Copy, Retry, **Review ▾** (menu) and **⋯** (Compare this, Ask again). "Thinking not shared" goes in the stats line; Show thinking is a real button. The hint line shows only in an empty chat. Answer headers use `answerLabel` (the reported model name).
- Compare: "Discuss these answers" makes a new chat with the question and answers, then opens the dialog (`discussFromCompare` in chatView.js; nothing is sent until Start).
- Saved comparisons + Trash + Export all: `src/lib/items.js` (from the parked draft, now tested), a separate `compares` index plus `compare:<id>` data (storage.js allows that key), `trashedAt` on chats/comparisons, purge after 30 days at startup (`state.js`), sidebar "Compare" tag, Move to trash with Undo (`undoTrash` action), Trash dialog, Settings > Privacy > Export all…
- PDF and Word: `src/lib/documents.js` (dynamic imports of `pdfjs-dist` 4.10.38 and `mammoth` 1.13.0; the owner approved both). Rules in `files.js` (`DOCUMENT_TYPES`, `documentTextCheck`). Checked in headless Edge under the app's CSP: no violations.
- **DeepSeek fix:** `deepseek-chat` was retired by DeepSeek on 2026-07-24. Our id stays `deepseek-chat` (old data keeps working) but the request sends `apiModel: "deepseek-flash"`; `deepseek-v4-pro` was added. Prices from DeepSeek's pricing page (peak, marked est.).
- Add an AI: Claude / ChatGPT / Gemini / DeepSeek cards with "Which way should I connect?" (`src/lib/recommended.js`), recommended model short-lists (OpenAI, Gemini; only shown if the live list has them), non-chat models hidden unless "Show all models". OpenAI prices added to `PRICES`.
- Models folder: `src-tauri/src/ollama_dir.rs` (reg/setx on Windows, launchctl on Mac), `src/ui/modelsFolder.js`, `src/lib/modelsFolder.js`. `start_ollama` passes the saved folder. Models are never moved automatically.
- Plan limits: `src/lib/planLimits.js`; meter in the model picker and Usage > Your plans; otherwise "not available" plus Roundtable's own 7-day count.
- Version 0.98.0 in package.json, tauri.conf.json and Cargo.toml.

**Not done / for the owner:**
- The full agent-team review (v0.98) was skipped because the owner asked for no agents. Run it before 1.0 if wanted.
- None of the new features have been tried with real keys or subscriptions. See `docs/TESTING-CHECKLIST.md` sections 4 and 4b.
- Optional pieces not built: "Install Ollama for me" (`/DIR`), .xlsx/.pptx.
- Nothing is committed yet; the owner approves the first commit and push.

## 2026-11-11 – Discuss / Combine only in Compare

The owner wanted Discuss / Combine only in the Compare area. The "Discuss / Combine…" button in the chat's Sending-to row is gone (`composer.js`, its CSS, the `openDiscuss`/`canDiscuss` hooks and the `discussable` event). Compare's "Discuss these answers" and "Combine answers" are unchanged; the dialog in `chatView.js` now opens only from Compare. 225 tests pass, `vite build` works.
