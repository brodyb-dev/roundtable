# Roundtable v0.9 – testing checklist

A short list for testing Roundtable yourself with real AI models before sharing it with friends.
Tick each box as you go. If something goes wrong, write down what you clicked and the exact message, then move on.

**Before you start**
- Install from `src-tauri\target\release\bundle\nsis\Roundtable_0.9.0_x64-setup.exe` (or the `.msi` in `bundle\msi\`).
- Have Ollama installed with at least one model. For the picture tests, also pull a model that can see pictures, for example `ollama pull gemma3:4b` (about 3.3 GB).
- Open each service's billing page in your browser. You'll compare their numbers with Roundtable's at the end.

## 1. Each kind of AI

- [ ] **Ollama (free, on this PC):** ask a short question. The answer streams in, and the footer says "Free".
- [ ] **Ollama not running:** quit Ollama from the tray, then ask something. The banner says "Ollama isn't running". Click **Start Ollama** and ask again.
- [ ] **Claude with an API key:** Settings > API keys. In the "Choose a service..." list, pick **Claude** (under "Pay per question"), then click **Connect**. Follow the three steps and paste a key: it should say "Connected: key ending ...". Ask something; the footer shows a cost.
- [ ] **Claude Code (your subscription):** Settings > Subscriptions, switch on "Use Claude Code in Roundtable", then ask something. The footer says "Your plan (no extra cost)", and the top right shows the plan ring.
- [ ] **One OpenAI-compatible service** (for example Groq or OpenRouter, both have free tiers): click **Add an AI** in the sidebar. Under "Free or free tier (key needed)", click **Add** next to the service, then follow "1. Get a key", "2. Paste it here" and "3. Pick your models". Ask something.
- [ ] **DeepSeek:** same as Claude (pick **DeepSeek** in the list, then **Connect**). Ask something. Its cost is marked "(est.)" because DeepSeek's prices aren't confirmed yet.
- [ ] **A wrong key:** paste a made-up key in the Connect panel. You get a plain-English "didn't work" message, not a crash.
- [ ] **Too much to send** (optional, costs a little): with a paid AI, attach 4 large text files and ask something. If the AI can't take that much, the banner should say "This chat is too long for ...". Write down the exact wording if it says something else, because the error text from each service is only tested with made-up answers.

## 2. Pictures

- [ ] Attach a photo (paperclip, drag it in, or paste a screenshot with Ctrl+V). A thumbnail appears above the box.
- [ ] Send it to **a model that can see pictures** (Claude, or an Ollama vision model like `gemma3:4b`). The answer talks about what's in the picture.
- [ ] Send it to **a model that can't see pictures** (DeepSeek, or `qwen3:8b`). The answer has a "Text only (can't see pictures)" chip, and a banner says so.
- [ ] Ask a follow-up question **without** a picture in that same chat. There should be no "Text only" chip this time.
- [ ] Click a picture in the chat: a bigger view opens. Press **Esc**: it closes. Tab to a picture and press **Enter**: it opens too.
- [ ] Close Roundtable, open it again and open that chat: the pictures are still there.
- [ ] **The `*` repeat:** turn on Settings > Experiments > "Symbol shortcuts". In a chat with a picture, type `*` and send: the same question and picture are asked again.
- [ ] Delete that chat (the ⋯ next to it in the sidebar > Delete). Then open `%APPDATA%\com.brucietheg.roundtable\pictures` in File Explorer: it should be empty, unless other chats still have pictures.
- [ ] **An older chat:** if you still have a chat with pictures from before v0.9 (when pictures were kept inside the chat), open it. The pictures should still show and can still be sent.

## 3. Text file cards

- [ ] Attach a `.txt`, `.md` or `.csv` file. A card with the file name and size appears above the box (not the text itself). The × removes it.
- [ ] Try to add a 5th text file: it's refused with a short message (the limit is 4 files, 500 KB together, per message).
- [ ] **A CSV saved from Excel:** Excel's plain "CSV (Comma delimited)" uses an older Windows encoding, so letters like é or ü may show as odd symbols (like �) in the card and in what the AI gets. If you see that, save it again as "CSV UTF-8 (Comma delimited)" and compare. Note what you found.
- [ ] Send it with a question like "Summarize this file". The card shows under your message, and the answer clearly used the file.
- [ ] Click the card (or Tab to it and press Enter): the file's text opens in a scrollable view. Esc closes it.
- [ ] Try the same with Claude Code (subscription) and with Ollama: both should read the file.
- [ ] Export the chat (the ⋯ next to the chat in the sidebar > Export as Markdown): the file in Downloads includes the file's text.

## 4. Compare, Blind test, discussion

- [ ] **Compare:** two or three AIs answer side by side. Try once with a picture and once with a text file. Click "Where do they disagree?".
- [ ] **Blind test:** ask a question; vote **A**, **B** or **It's a tie**; the names are revealed and the scoreboard updates. A text file works here; a picture is refused with a short explanation.
- [ ] **Discuss / Combine:** after two AIs have answered in Chat, click **Discuss / Combine…** (right side of the "Sending to" row). Check the cost line, change the speaking order with the arrows, pick 2 rounds and "Combine into one final answer with" a model. The file is saved in `Documents\Roundtable\Discussions`. Then try **Combine** on its own.
- [ ] **Compare with 4+ models:** "Add model" until there are 4; after answers arrive, click a few "Pick the best" categories, then **Combine answers** and **Discuss these answers**.
- [ ] **Saved comparisons:** close and reopen Roundtable; the comparison is in the sidebar with a "Compare" tag and reopens with its answers and picks.
- [ ] **Trash:** ⋯ next to a chat > Move to trash > Undo. Trash it again, open **Trash (1)** under the list, Restore it. Then Delete forever.
- [ ] **Export all:** Settings > Privacy > Export all…: one Markdown file in Downloads with every chat and comparison.
- [ ] **Blind test with 3 models:** rank 1st, 2nd and 3rd; the scoreboard shows medals and points per round.

## 4b. New in v0.98

- [ ] **PDF and Word:** attach a real PDF (a few pages) and a .docx. A green note shows pages, words and tokens; the AI can answer questions about it. A scanned PDF (pictures only) gives a plain message.
- [ ] **DeepSeek (important):** DeepSeek retired the name `deepseek-chat` on 2026-07-24. Roundtable now sends `deepseek-flash` (shown as "DeepSeek V4.1 Flash") and offers "DeepSeek V4 Pro". Ask both one question with a real key.
- [ ] **Add an AI:** Claude, ChatGPT, Gemini and DeepSeek are at the top with "Which way should I connect?". Connect ChatGPT with an API key: the recommended models (Smartest, Balanced, Fast and cheap, Small) appear at the top, and "Show all models" reveals the rest.
- [ ] **Models folder:** Settings > Models > Choose folder… Pick a folder on another drive, save, quit Ollama from the tray, start it again, download a small model: it lands in the new folder. Then "Go back to the normal folder".
- [ ] **Plan limits:** with Claude Code turned on, ask a question, then open Usage > Your plans and the model picker. If Claude Code reported a percentage it shows; otherwise "not available", plus Roundtable's own count for the week.
- [ ] **Chat footer:** Review ▾ menu (Accept / Accept with rework / Reject / Clear review) and ⋯ (Compare this) work with the keyboard (arrows, Esc).

## 4c. New in v0.99: Agent desk (Team mode)

- [ ] **Agents link:** the sidebar's **Agents** (above History) opens Settings > Agents. Cards: Manager first ("Always active", no Delete), then Research Agent, Reviewer Agent, Career Coach and the rest. Flip an Active switch, change a model, edit and Save the instructions; reopen the page and check they stuck.
- [ ] **Free path first:** set the Manager and every Active agent to a local model (e.g. Qwen3 8B). Click **Team** on the Solo | Team switch in the message box. The line above the box names the Manager's model. Send a question.
- [ ] "Manager (Qwen3 8B) is planning..." shows with a spinner, then the plan card: each step's agent, model, task and "Why: ...", the cost line ("Free"), and **Run plan** / **Cancel**. Nothing else runs yet.
- [ ] Edit the plan: change an agent and a model, move a step with ↑ ↓, remove one, add one (no more than 5). Empty the task of a step and press Run: a plain-English message asks for a task.
- [ ] **Run plan:** each row shows "Manager is calling ... to be the ... Agent..." with a spinner, then a check mark, time, tokens and cost. Click a row: it opens to show the task and what that agent wrote (also while it's still writing). Then "Manager is combining the results..." and the final answer streams in below.
- [ ] The footer says "Whole team: ..." with the total. Copy copies the final answer only. Switch to another chat and back: the rows and the answer are still there.
- [ ] **Mixed path:** Research Agent on DeepSeek V4.1 Flash, Reviewer Agent on ChatGPT (gpt-5-mini). The plan card shows an estimated cost before Run. Afterwards, **Usage** shows the step costs; "Save all usage as CSV" lists them as "Agent desk (Manager)" and "Agent desk (agent step)", and the run counts as one question.
- [ ] **Stop partway** (Stop button or Esc): the current agent keeps what it wrote ("was stopped"), later steps say "skipped", and the footer says "Stopped".
- [ ] **A failing step:** remove a key (or stop Ollama) used by one step and run a plan. The row says "... failed:" with a plain-English reason and a **Retry step** button. Fix it, press Retry step: finished steps are kept and the run continues.
- [ ] **Unreadable plan:** with a very small model as the Manager, if the plan can't be read you see "The Manager's plan couldn't be read." with **Try again** and **Write the plan myself**.
- [ ] **Setting off:** untick "Show the plan first" next to the message box (or Settings > Agents > "Show the Manager's plan before running"); the two stay in step. A plan using only AIs on this PC starts right away after planning; a plan with a paid model **or a subscription plan** (Claude Code, Codex, Gemini CLI) asks once ("Run the Manager's plan?") with the cost or "uses your plan".
- [ ] **No lost runs:** during a run, open Agents or History and click another chat (or New chat): a note says "Wait for the answer to finish, or press Stop." Clicking the running chat takes you back to it. Close the app mid-run and reopen: finished steps are kept, the rest say stopped/skipped, and **Continue the run** finishes it.
- [ ] **Files count in the cost:** attach a big text file, send in Team mode with a paid agent: the plan card's estimate is higher than without the file.
- [ ] **Preview a plan** (Agents page): type a goal. The line under **Preview plan** names the Manager's model and the cost of that one call. Press it, check the plan and reasons, then **Run Workflow**: a new chat opens and runs it (or tick "Add to the open chat").
- [ ] **Gemini:** connect an AI Studio key (or Gemini CLI in Settings > Subscriptions) and give it to an agent; run a plan that uses it.
- [ ] **Export:** save the chat as .md: the final answer comes first, then "What each agent did".
- [ ] **Narrow window** (under 560 px): the plan card's dropdowns stack and nothing overflows.

## 4d. New in v0.99.5: Team workspace and the spend ticker

- [ ] **Ticker (top right):** after a few answers it cycles every 3.5 s: each paid AI's spend this month, your plans, AIs on this PC ("$0.00 (Local)"), then "Total this month". Point at it (or Tab to it): it stops. Click it: Usage opens. With Windows "reduce motion" on (Settings > Accessibility > Visual effects > Animation effects off) it shows only the total.
- [ ] **Team tab** (replaced in v0.99.8: team mode now lives in Chat, see 4g): Ctrl+4 or the Team button. (The "Team (Manager plans it)" dropdown option no longer exists; v0.99.9 uses the Solo | Team switch, see 4h.) A v0.99 Team chat from the sidebar (tagged "Team") opens in Team.
- [ ] **Before Send:** the "New task" card shows the Manager's model (change it with the picker; Settings > Agents shows the same), and "Cost before Send" with the planning call.
- [ ] **Free path:** everything on Qwen3 8B. Send a task: the Task & Manager card shows the numbered plan with Focus badges and reasons, and the cost bar says "Free: runs on this PC". Press **Run team**: each lane shows a spinner, then a check mark with time, tokens and cost. Open a lane: its output, and "Handed to next agent ↓". The final answer card has Copy and Review.
- [ ] **Models & agents:** click a step's name (it highlights), then a model on the right: the step's model and the cost bar change. Drag a model onto a step: same. Click **+ Pull into Team** on an agent before sending: the Manager includes it. After a plan exists, pull another: a new step appears with its task box focused. Check Usage: none of these added a call.
- [ ] **Keyboard only:** Tab to a step name, Enter; Tab into the dock, Enter on a model. Tab to "+ Pull into Team", Enter.
- [ ] **Narrow window** (under 1100 px): the right column becomes a "Models & agents" button that opens a drawer; Esc closes it.
- [ ] **Reviewer check off** (default): Send makes one call (planning only); no Reviewer row in the cost.
- [ ] **Reviewer check on** (Team card or Settings > Agents): the cost before Send has a "Reviewer check" row. Send: "Agreed" with **Approve & run**, or "Suggested changes" with the issues, a diff (Changed / Added / Removed), and the three buttons. Try each: Accept (plan replaced), Proceed (plan unchanged), Edit manually (editable plan).
- [ ] **Mixed path with the Reviewer on:** Research Agent on DeepSeek V4.1 Flash, Reviewer on ChatGPT gpt-5-mini. The cost bar shows "Paid AI in this plan" and a price per call before you run. Afterwards Usage lists Manager, Reviewer, agent and final calls under one question, and the ticker shows the new spend.

## 4e. New in v0.99.6: Team board

- [ ] **Board:** in Team, a finished run shows a Manager node, a card per agent in two columns (a snake: left to right, then right to left), and arrows: a curve from the Manager, solid arrows between agents, dashed amber arrows into and back from a reviewing step. Compare with the Gemini mockup.
- [ ] **While running:** the active card glows and its one-line activity changes as the agent writes. Its ▾ opens the full output. With Windows "reduce motion" on, the glow doesn't pulse.
- [ ] **Narrow:** make the window narrower: one column, then (below about 520 px for the board) the List. The arrows follow when you resize. **Board | List** in the header switches too, and the run stays.
- [ ] **Identity:** Settings > Agents > "Edit identity" (or ⋯ on a board card). With the keyboard only: Tab to the icons, arrow keys to pick, Tab to the colors, arrow keys, Save. The board and the dock show the new icon and color. Check the light theme too: borders and arrows are easy to see.
- [ ] **Dock:** Models | Agents tabs switch with the arrow keys and remember the last one; « folds the dock.
- [ ] **Feedback loop (free path):** everything on Qwen3 8B, with the Reviewer Agent as a step. Before Run, the cost bar has a "... re-run (only if Reviewer Agent asks for changes)" row and "up to". If the Reviewer says VERDICT: REVISE, the checked agent runs once more ("Revising", then "Revised after review"), its first version is under ▾ > "Show the first version", and the feedback arrow turns solid. Usage shows one extra agent call. With VERDICT: AGREE there's no extra call.
- [ ] **Paid re-run:** put the checked agent on a paid model, turn "Show the plan first" off: the plan still asks before running, because the possible re-run costs money.

## 4f. New in v0.99.7: Board polish

- [ ] **Compare with the mockup** (`Desktop\Gemeni Code\Gemini_Generated_Image_hrqn8shrqn8shrqn.jpg`): compact cards, "Name · Model" and ⌄ on the first line, the status pill and a one-line preview on the second, lots of space between cards, thin connectors with one arrowhead, the Manager card centered with its cost pill.
- [ ] **While a run goes:** the working card glows in its own color; the arrow into it is blue; every other arrow is light grey. Waiting cards are dimmed. A check that agrees shows a green **Agreed** badge. Light theme too: the grey and blue arrows are easy to see.
- [ ] **Open a card:** click its head (or Tab to it and press Enter). It shows the focus, task, output and what it hands on; the arrows follow. In a plan that hasn't run, "Select for model" picks the card for a model from the right.
- [ ] **Agents tab** (right): **Edit** (pencil icon) opens the identity dialog: change the name, model, portrait (big tiles) and color, Save Changes; the board updates. Try it with the keyboard only (Tab, arrow keys, Home/End, Enter, Esc).
- [ ] **+ New Agent:** leaving the name, "What does this agent do?" or Instructions empty shows a plain-English message. Fill them in, Save Changes: the agent appears in the list; **Pull into Team** it and send a task.

## 4g. New in v0.99.8: the board in Chat

- [ ] **Compare with the board mockup** (`Downloads\Gemini_Generated_Image_kyw5ixkyw5ixkyw5.jpg`): no Team tab; the Manager node on top, four cards in a ring, the lines, the message box. Cards: the pill on top with ⌄, the name and "• model" on two lines, the portrait on the right, a divider, the activity line. Dock rows: portrait, name, + Pull.
- [ ] **Pull 4 agents** (Researcher, Software Engineer, Career Strategist, Reviewer) from the right: 4 **Ready** nodes in a ring, the Reviewer last (bottom-left), a grey return line from it to the Manager's left side. Nothing appears on the Usage page.
- [ ] **Send a task:** the Plan bar says "Plan ready · 4 agents · ..." (with "up to" for paid models). View plan lists a "fix (only if ...)" and a "re-check" row. Edit opens the plan in a dialog. **Run**: the line into the working card is blue and moves along.
- [ ] **A FIX:** when the Reviewer names an agent, a dashed blue line goes to it while it re-runs; the Reviewer checks once more; the return line turns blue while the Manager writes; the final answer appears below. Usage lists every call. A task the Reviewer passes the first time has no extra calls.
- [ ] **Manager panel by keyboard:** Tab to the Manager node, Enter, change the model, tick "Show as list" (the run becomes lanes), Esc returns to the node.
- [ ] **Narrow window** (below about 760 px): one column, the return line in the left margin; below 1100 px the dock is a drawer.
- [ ] **Old Team chats** (tagged "Team") open in Chat as boards. **Normal chats** look exactly as before.
- [ ] **Pencil and ⋯ on dock rows** appear on hover and when you Tab into the row; + New Agent is at the bottom. The identity dialog shows the new portraits.

## 4h. New in v0.99.9: Solo | Team switch and rounded lines

- [ ] **Find Team:** in Chat, the message box shows a **Solo | Team** switch. The Agent dropdown no longer lists Team. The switch is hidden in Compare and Blind test.
- [ ] **Team, then Solo on an empty Team chat:** the board appears, your typed text stays. Pull an agent, then click Solo: back to a normal chat, and a note says the pulled agents were removed.
- [ ] **Solo on a Team chat with runs:** a new empty chat opens, the note says the team chat is saved in History, it is there in the sidebar, and your typed text stays.
- [ ] **Refusals:** click Solo while a plan waits for Run, or Team or Solo while an answer is written: a plain-English message says what to do, and nothing changes.
- [ ] **Keyboard / screen reader:** Tab to the switch, Enter or Space toggles it; Narrator reads the mode change (and refusals).
- [ ] **Rounded lines:** on a board with 4 agents, the long lines around the outside and the return line to the Manager turn with soft curves, not sharp corners. Check at full width and in a narrow window (one column). Arrowheads still point the right way.

## 4i. New in v0.99.12: layout, Snap screen, models

- [ ] **Layout:** the left bar shows Home, Chats, Workspace, Brain, History, then Add AI, Agents, Usage, Settings. The chat list shows only on Home, Chat and Second opinions. Clicking Chats while in a chat hides or shows the list (Ctrl+B too).
- [ ] **Ctrl+K:** type part of a chat title, a project name, a note name or "privacy": Enter opens it. Esc closes.
- [ ] **Snap screen:** in a chat, press the screen button (or Ctrl+Shift+S). Windows asks which screen or window. Pick one: a crop window opens. Drag a box and press Attach selection, or Attach whole picture. The picture waits above the message box; nothing is sent until Send. The Windows "sharing" indicator goes away right after.
- [ ] **Snap screen, cancel:** press Cancel in the Windows picker: nothing happens and no error shows.
- [ ] **Side panels:** Add an AI, Connect Claude, the Trash and the Brain's dialogs open from the right with a close button; Esc closes and focus goes back.
- [ ] **Models:** Settings > API keys shows company tiles. Open ChatGPT with a key: 4 picks show; "Show all N models" opens the full list with search.
- [ ] **Retired models:** add gpt-5-mini (type it under Show all): a yellow note says it stops on Dec 11 with "Switch to gpt-6.1-terra". Press it: the model is swapped everywhere it was used.
- [ ] **Brain:** one header row; "Changelog" (or "N to review") opens the third column; Options has both switches with their own labels.
- [ ] **Agents:** hover or Tab to the ? next to "Your agents": the explanation shows. "Open a Team chat" switches the message box to Team.
- [ ] **What's new:** after installing over 0.99.11, a side panel lists what changed, once.

## 4j. New in v0.99.13: list column, tools, pictures, canvas

- [ ] **List column:** Chats, Projects, Brain, Agents and Settings each show their own list next to the left bar; pressing the same rail button again hides it. Home and Usage have no list.
- [ ] **Project tag:** a chat's ⋯ menu > Link to a project. The tag shows in the list; ask a question and open "What it saw": the project's README is listed as "Project brief (pinned)".
- [ ] **3D Brain:** right-drag or Shift+drag pans; Shift+arrows pan; Home (button or key) goes back. The open note's links are bright.
- [ ] **Tools:** Settings > Tools > Add a tool server. Try a local one (e.g. `npx -y @modelcontextprotocol/server-filesystem C:\Users\you\Documents`) and press Test: it lists tools. In a chat, ask "list the files in my Documents": a side panel asks to allow the tool; Allow once; the answer uses the result.
- [ ] **Make a picture:** the picture button in the message box. With a Gemini key: the price shows, Make adds the picture to the chat and opens it in the canvas; Save puts it in Downloads.
- [ ] **Canvas:** ask for "a one-page HTML calculator": "Open web page in canvas" shows a working preview; the Code tab shows the code; Esc closes.
- [ ] **Paste crop:** paste a screenshot (Ctrl+V): the crop window opens; Attach whole picture works in one click.
- [ ] **Spending limit:** set Agents > Team settings > limit to 0.01 and run a paid Team task: it pauses with a plain message; Continue the run carries on.
- [ ] **Idle clean-up (optional):** Brain > Options > Free clean-up suggestions on, Ollama running with a model, leave the app alone 2 minutes: suggestions appear in "to review", labeled ADD/UPDATE/DELETE.

## 4k. Brain clean-up (2026-11-29)
- [ ] **Right-click Delete:** in the Brain list, right-click a project folder (e.g. projects/rt-test-trip/): Delete folder... asks first, then the folder leaves the list and the map and shows up in the Windows Recycle Bin. The same works on one note, and with the Menu key or Shift+F10 on a focused row.
- [ ] **Protected notes:** right-click map.md or projects/: the menu says Roundtable needs it, with no Delete.
- [ ] **Tidy up delete:** Tidy up, then Approve a DELETE suggestion: the note (or folder) goes to the Recycle Bin, not to archive/.
- [ ] **Archive:** archived notes sit in the closed Archive section at the bottom of the list, aren't on the map, and aren't in "What it saw" for a question.

## 4l. Owner fixes (2026-11-29, evening)

- [ ] **Plan review:** in a Team project press Plan it. The plan card shows "Who works on this plan" with an AI picker per seat; change one and the estimate updates. Each task's "Done by" / "checked by" lists name the AI in brackets.
- [ ] **Office, dark theme:** it's night: dark room, dark window frames, no bright white blinds. Windows in the Lead's office, over the desk row and over the kitchen sink.
- [ ] **Office, light theme:** daytime sky, same layout.
- [ ] **Layout:** a desk row under the windows, a 4-desk pod (two people face you), a meeting table, water cooler and copier against walls, a kitchen with cabinets, sink, microwave, fridge, couch and dining table. The police box and arcade stand against the kitchen wall; no purple boxes.
- [ ] **Walls:** the Lead's office and kitchen walls look solid; when someone walks behind one it turns see-through, then solid again.
- [ ] **Desks:** the Builder has headphones, a glowing keyboard and dinosaurs; the Reviewer books, a picture frame and a glass of water; other seats a poster on their own panel and a mug.
- [ ] **People:** seated people lean back a little (no stiff right angle); skin tones are mixed. The droid is easy to see on the floor.
- [ ] **Whiteboard:** a normal goal fits on the board. With a very long goal, "Shorten the goal for the board" appears; pressing it asks first and shows the price (free with a local AI).
- [ ] **Team chat and Agents:** the agent pictures are pixel people (no knights or kings), in each agent's color. The identity dialog's picture names are Manager, Builder, Thinker, Researcher, Advisor, Reviewer, Writer, Mapmaker.
- [ ] **Brain Select:** press Select under the notes: check boxes appear. Tick a folder (its notes tick too), press Delete selected, confirm: they go to the Recycle Bin. Cancel hides the boxes again.
- [ ] **Small fixes:** in a canvas preview, click into the page and press Esc: it closes. A Team chat run that reaches its spending limit says "Paused at limit" with Continue. Searching the Brain finds words inside archived notes.

## 4m. Teamwork and quality of life (2026-11-29, late)

- [ ] **Home > Connections:** shows your saved API keys (names only), signed-in plans, and whether Ollama is running, each with a small green/red bar.
- [ ] **Hands-off plan:** a goal like "piece me together a budget for buying a home" plans with no tasks for you, and the plan card says "Hands-off".
- [ ] **Remove a task:** on the plan card, press Remove on any task; the others renumber.
- [ ] **Don't give me tasks:** turn it on (plan card or Plan tab), press Plan again: no task is yours.
- [ ] **Team board:** cards are tinted by job with lines between them. Drag the ⟷ from one card onto another: a dotted line appears (drag again to remove). Open a card: "Works with" check boxes do the same with the keyboard.
- [ ] **Hand-off notes:** after a run, each AI answer ends with "Note for the team: ...", and the next seat mentions it.
- [ ] **Teammates ask each other (Plan tab):** with it on and two seats connected, a seat may ask one question; it shows as "Question for the ..." and the reply.
- [ ] **Ask before each file change (Plan tab):** every file a Builder saves waits for your OK.
- [ ] **Continue / Try again** show "What's left: about $...".

## 4n. Autopilot, the Lead stepping in, and the office (2026-11-29, night)

- [ ] **Autopilot (Plan tab):** turning it on also ticks Run to the end, Don't give me tasks and Let teammates ask. Plan and Run: the team finishes without asking you, then checks the whole project.
- [ ] **The Lead steps in:** if a task keeps failing, a message "I stepped in on task N: ..." appears before the run ever stops for you.
- [ ] **Office:** a glass front door, no hanging light over the couch or in the office, a round wall clock showing the real time, rugs, a visitor in the break room who chats, and people talking about the project.
- [ ] **Token board:** the dark screen on the back wall shows TOKENS BURNED, the cost, and a scrolling list per AI; the number jumps (with "+") after each call.
- [ ] **Failed checks pile:** when a review fails, a red "N failing" badge appears by the Lead's door. Hover or tab to it: the failing checks are listed, and "Send the Lead a note" puts the cursor in the note box addressed to the Lead.

## 4o. Living Brain, agent training, build anything, office (2026-11-30)

- [ ] **Brain > Train agents:** pick Guided, then Manual, with the arrow keys; the picked card says "Selected". Add a rule for the Builder, turn it off and on, edit it; open me/agent-rules.md and see the same rules. Type a line of your own in that note and save a rule: your line is still there.
- [ ] **How to train your agents well:** five principles; "Add as rule" adds one; each "Source" link opens the right page.
- [ ] **Constellation:** drag a note; it stays after a restart. Shift + an arrow key moves the focused note. "Put ... back" returns them.
- [ ] **A project run (DeepSeek Flash is cheap):** with the Brain page open on Constellation, amber lines go from the seat to the notes it reads, with a card naming them. Give a task that finds something reusable (e.g. "pick a color ramp for a flood map"): after the task passes, a suggestion waits in Suggestions (Manual) and a violet line points to a "new note" ring.
- [ ] **Suggestions > Recently approved:** approve one, then Undo: a new note is deleted (Recycle Bin); an addition goes back to before. Edit the note first and Undo refuses with a plain message.
- [ ] **Brain annex (Projects, Team view):** who's-who cards show each seat's AI and what it's doing; lines fire to the notes. Hide and Show work.
- [ ] **Lifelines:** with "Let teammates ask each other" on, a paid seat asks at most once per task; a "?" shows over the asker and "!" over the one answering.
- [ ] **3D print project:** New project > 3D print or CAD part. With OpenSCAD installed, ask for a part: the Builder's "openscad -o model.stl model.scad" asks for your OK, then model.stl appears in Files.
- [ ] **Settings > Tools > Ready-made servers:** Set up fills in the form; nothing is added until Add.
- [ ] **Home:** with no projects, four starters open New project with the right kind picked; the "Today $..." pill opens the per-AI list; in a chat, "Going with this message: Brain: N notes" appears after you stop typing, not in a Team chat.
- [ ] **Agent pictures:** Agents > an agent's picture offers 14 pixel people (the first 8 unchanged).
- [ ] **Office:** the Brain shelf by the Lead's office glows when a seat reads a note; hover the towel, the cube, the dinosaurs and the green terminal for their notes. Settings > Appearance > Calm office makes it calmer.

## 4p. Audit fixes: office, Home, team lines, tables, Train (2026-11-30)

- [ ] **Office:** the wall token board shows all five lines inside its screen (title, number, steady/up, cost, ticker). The fridge looks solid. Someone on the couch sits sideways on it (shoulders along the couch, feet on the floor), the near couch arm in front of the person at the far end. When the sheriff visits, his hat sits on his head with no hair band under it.
- [ ] **Home:** open Home, go to Chats and back a few times: the Tokens per day card doesn't turn into a loading skeleton and the cards don't jump. With Home open, start Ollama: within about 5 seconds the Connections bar turns green and the local AIs appear; stop it and it turns grey.
- [ ] **Team board (Projects > Team > Boxes):** lines have square corners and small arrows: the Lead's line splits to each card with a task, a short line between neighbours, longer links run under the row, a line goes into Result. No line runs behind a card, at a wide and a narrow window.
- [ ] **Tables:** ask an AI for a comparison table: it shows as a real table (numbers right-aligned when the AI asks for it) in Chats and in a project's Output. A "> quote" and a "---" line show as a quote and a line.
- [ ] **Train (rail):** Train opens its own page; pick Builder and add a rule: it shows under Builder and in me/agent-rules.md. Turn off "Lessons and patterns" and run a task: no learnings/ suggestion appears. The Brain's "Train agents" button opens Train. Seven principles, each Source link opens.

## 4q. Late-night audit, office polish, note-card planner & 3D Bambu studio (2026-11-30)

- [ ] **Ambient office & persistent view:** open Projects with no project selected: the live ambient pixel-art office appears below the "Build something with your AI team" card (no note-drop bar). Open a Team project: the office and Team board stay visible in idle, planning, ready, running and done states (only switching automatically for Lead questions).
- [ ] **Smooth human-like NPC walking & visitor door exit:** watch people walk diagonally in the break room and across the floor: they walk along smooth straight segments without rapid 90-degree flickering. Wait for the break-room visitor to finish their stay: they walk out through the kitchen doorway and glass front door (fading walls behind them) before a different visitor walks back in through the door.
- [ ] **Shield & solid fridge:** in dark mode, check the kitchen fridge next to the sink window: it looks completely solid with no bright see-through patch over its corner. Check Captain America's shield on the left wall: crisp red/white/blue rings with a centered five-point star.
- [ ] **Note-card planner (planning phase vs regular):** press Plan it on a Team project. While the plan is ready (before Run), the Team board note cards expand with each seat's inline AI picker, assigned tasks (Done by, checked by, compareWith, due date, collapsible done checks, Break it down, Remove), Lead plan summary/Hands-off/Run/Plan again, pencil Edit buttons on every card, and an inline `+ Add agent` card. Press Run: cards collapse back to clean regular note cards.
- [ ] **Lead completion & whiteboard cue:** when a run finishes, the Lead card shows `RESULTS PUBLISHED` with a green `Check Output` button, the `Output` tab button gets a green dot, the office shows a clickable `Results published · Check Output` bubble, and the whiteboard checks off `[x] Results: check Output` (with the full line and an `Open Output` button in the whiteboard reader card).
- [ ] **Whiteboard & token board reader cards:** hover or click the whiteboard or token board: flat reader cards open cleanly with the full goal/plan and the live burn-rate sparkline graph.
- [ ] **Brain annex:** tethers connect notes to Core, labels appear clearly, live activity line updates, and clicking a dot opens the note.
- [ ] **Learning, failure coach & Brain health:** on a stuck task, click "Explain this failure" (opens a linked chat); after a fix round, test the one-click lesson suggestion buttons; on Train, run free "Test my rules" (Ollama); on Brain, run "Check Brain health".
- [ ] **3D Print Studio & Bambu Studio:** in a 3D print project with a `.stl` or `.gcode` file, check the Preview tab and the Result card: rotate the 3D view, press **Save PNG** (downloads a crisp 2x opaque PNG snapshot), press **Download .stl** (downloads the file), and press **Open in Bambu Studio** (launches Bambu Studio if installed, or falls back to Windows' default slicer).
- [ ] **Security & MCP scoping:** verify MCP "Only for these seats" setting; verify sub-cent spend limit (`$0.005`); if a printer MCP server (OctoPrint/Moonraker) is added, verify every control/temperature/gcode tool asks every time with no "Always allow" button, while `cancel_print` / status reads stay unobstructed.
- [ ] **Checkpoints "Try another way":** open Files > Checkpoints and click "Try another way": creates a branched project copy while keeping the original untouched.
- [ ] **Office sizing, Expand, Geordi VISOR, BSG arcade & wall clock (2026-12-01):** open Projects full-screen: the ambient office scales up cleanly to fit the window; click **Expand** (and press `Esc` or **Restore**): it fills the window cleanly. Wait for the Visiting engineer (Geordi) to walk in: slim front-only gold VISOR with clearly visible face. Hover and inspect the break-room arcade cabinet: chrome Cylon visor with sweeping red eye, Colonial Viper CRT, and Battlestar hover note. Check the wall clock in dark and light themes: crisp enlarged round dial clear of the window and desk monitors.
- [ ] **Gemini API pricing (2026-12-01):** open Add an AI > Gemini (or Settings > Pricing): Gemini 4 / 3.x / 2.5 models have built-in pricing with no "unknown price" error.
- [ ] **3D STL Z-buffer, material swatches & Preview Pop-out (2026-12-01):** open a thin-walled `.stl` with cutouts in Preview: solid outer walls cleanly block inner cutouts (no see-through bleed), default color is high-contrast **Slate Grey**, switching material swatches (e.g. Bambu Orange, Matte Charcoal) redraws crisply. Click **Pop out** on an HTML website preview or 3D STL preview (or the inline 3D Result card): opens a large full-window modal with file switcher and `Esc`/Close restore.

## 4r. Measured 3D fit check before review (2026-12-01)

- [ ] **Preview tab, real printers:** open the laptop-stand `model.stl` (254 x 210 x 56.8 mm) in Preview and pick **Bambu Lab P1S (256 x 256 mm)** in the bed list: the readout says it fits only if placed right ("turn it 180 degrees about Z so the narrow end faces the front", and that it's under the 5 mm safety margin). Pick **Bambu Lab A1 mini**: it says it's bigger than the 180 x 180 mm plate. The old "220 x 220 mm" and "256 x 256 mm" beds are still in the list.
- [ ] **In Bambu Studio (by hand):** import the same STL with the P1S profile: centred it overlaps the grey front-left box; rotate it 180 degrees (or move it back so its front edge is 28 mm or more from the plate front) and the warning goes away.
- [ ] **New 3D project:** printing.md's "Printer" line starts empty and no printer model is named anywhere in the starter files.
- [ ] **In a run:** in a 3D print project whose goal (or the "Printer" line of printing.md) names "Bambu Lab P1S", let the Builder export a part that doesn't fit: the conversation shows "Free fit check before review (no AI, $0)" with the measured size, and the Reviewer isn't called that round. With a part that only fits turned, a "Free fit check" note says how to place it, and the Reviewer's verdict talks about the measured numbers.
- [ ] **No printer named:** the task is never sent back; the note says no printer is named in the goal or printing.md, and the Reviewer is told to ask which printer.
- [ ] **Not a print project:** a website with a 3D model file (e.g. `assets/scene.obj`) gets no fit check and no fit rule.
- [ ] **Team-named printer:** with no printer in the goal or printing.md when the run starts, a printer the Builder writes into printing.md shows as "written down by the team, not by you" and never sends the task back.
- [ ] **Export nudge:** if the Builder changes model.scad but doesn't export the STL again, it's sent back once ("export the STL again"), not round and round.
- [ ] **Bambu Lab H2D:** a 310 mm wide part in Preview says which nozzle and the exact left-edge position, never "centred".
- [ ] **Big file:** an STL over 25 MB says "too large to measure (over 25 MB)" with the binary-STL tip, and isn't sent back.

## 4s. CAD pop-out build table, custom build volume, hard agent boundary & run-loop audit (2026-12-01)

- [ ] **Pop-out build table framing:** open a 3D `.stl` preview (Preview tab or inline Result card) and click **Pop out**: the full printer build table stays framed at its measured size (not blown up around a small model), shows the exact outer perimeter (256 x 256 mm, not truncated at 240 mm), dashed 5 mm margin guide, shaded blocked keep-out corner (e.g. Bambu Lab P1S front-left 18 x 28 mm), build-volume height cage, `FRONT` label, and corner volume badge. Toggle **Fit bed** off/on and press **Reset view** to confirm smooth framing.
- [ ] **Verified standard printers & Custom build table:** switch between standard printers (Bambu Lab P1S / A1 mini / H2S / H2D / H2C, Prusa MK4 / MK3S / MINI, Creality Ender-3 / K1 / K1 Max, Elegoo Neptune 4, Voron 2.4 300/350) in either the 3D Preview or a 3D project's **Plan** tab (`Printer / build volume`): the plate size and fit readout update immediately. Pick **Custom build table...** and enter custom X / Y / Z mm values (e.g. `150 x 150 x 100`): the build table resizes live and saves on the project.
- [ ] **Hard build-volume boundary for agents:** select a printer or custom table on a 3D print project, then press **Plan it** and **Run**: the Lead, Builder (from Round 1 and in `@Builder` messages), and Reviewer all receive the selected build volume as a hard boundary they cannot cross; any exported STL crossing it is rejected by the free fit check ($0) before calling the Reviewer.
- [ ] **Run-loop token-waste guards:** verify multi-task runs no longer pay for duplicate review-only tasks assigned to Reviewer, Reviewer calls skip `notes/team-log.md` and unrelated earlier task notes, retry rounds do not repeat the task's own failed draft in "What the team did before", rejecting an `openscad` run does not trigger a wasted export-nudge round, and same-size binary STL re-exports are properly detected as changed.
- [ ] **Unified talk-to-team composer & inline Lead questions:** open a Team project in **Both** or **Office** view: only ONE message box appears at the bottom (with recipient pills `Team | Lead | Builder | Reviewer | Researcher` and the draggable envelope icon when the office is visible; no duplicate office mail box above it). Dragging the envelope onto someone in the office still drops the message onto their desk; picking a seat mid-run drops a desk note (`Drop note`); clicking "Send the Lead a note" on the failed-checks pile focuses the unified composer targeting Lead. When the Lead asks questions, Team / Office view stays open, displays **THE LEAD HAS QUESTIONS** inline right above the office, and lets you answer directly from the unified box without switching tabs. During planning (`Plan ready`) and completion (`Done`), duplicate `Run`/`Plan again` and `Open Output` buttons are condensed.
- [ ] **Streamlined Projects (2 tabs + Guardrails Ribbon + inline Failure Coach):** verify Projects has only **Team | Output** (Simple switcher removed) and a single collapsible **Files & Preview** right pane (no `Plan | Files | Preview` tab bar). Click the Guardrails chips (`Volume`, `Rules`, `Lock files`, `Limit`, `Run controls`): adding a Do-Not-Cross rule or locking a file syncs `RULES.md`, tags locked files with `LOCKED`, and hard-blocks edits/deletes on locked files. On a stuck task, click **Explain this failure**: the Failure Coach answers inline inside **Output** (no jump to Chats), supports follow-ups via `To: Failure Coach`, and offers **Apply suggested fix & plan again**.

## 4t. Brain frontmatter, context gauge, safety loop, weather and 3D prep (2026-12-07)

- [ ] **Brain frontmatter and backlinks:** make a new note: it starts with a short `---` block (id, project, tags, updated_at, summary). In Read mode the block is hidden. Add `[[other-note]]` to it: the **Links to · Linked from** bar under the note lists the link, and each chip opens its note.
- [ ] **Local graph:** on the Constellation map, select a note and press **Local graph (1-hop)**: only that note and its direct neighbours show. Press it again: every note is back.
- [ ] **Context gauge:** in a long chat, the gauge above the message box fills up as the chat grows. Press **Summarize & shrink context**: older turns become one pinned summary, the last 4 messages stay, and nothing is charged. In a project, the Guardrails bar shows **Context** and, when it's getting full, **Shrink context**.
- [ ] **Per-task command limit:** ask the Builder for a task that needs more than 4 commands: after the 4th, the run pauses with a "Safety circuit breaker" note. The same command failing twice in a row with the same error also pauses it. Open `notes/run-audit.md`: it lists the run, the Guardrails and the pause.
- [ ] **Locked files:** lock a file in Guardrails, then ask the team to change it: the file stays as it was and the conversation says it is locked.
- [ ] **Push blocked when a key is found:** put a fake key (`sk-ant-` followed by 20 letters) in a project file and press **Push to GitHub**: the push is blocked and the file is named. Remove it: the push goes ahead after your OK.
- [ ] **Break-room weather (off by default):** Settings > Appearance > Break-room weather: type a city and press Save; the office people mention the real weather. Turn on Private mode: no weather is fetched. Clear the city: weather is off.
- [ ] **3D Dims, Cutaway, presets and Prep for Bambu Studio:** open a `.stl` in Files & Preview: **Dims** shows the X, Y, Z sizes; **Cutaway** slices the model by height with a slider; the slicer preset list changes the settings shown; **Prep for Bambu Studio** opens a free ($0) check of size, bed fit, edges, overhangs and walls, and pressing it again closes it.
- [ ] **Delete project:** Files & Preview > More > Delete project: after the confirm, the project leaves the list and its folder is in `Documents\Round Table Projects\.deleted`.
- [ ] **What's New:** after updating from an older version, the panel shows the 1.0.3 notes first.

## 4u. Schedules: reminders and timed AI tasks (2026-12-07)

- [ ] **Card on Home:** Home shows a **Schedules** card (Customize can hide it) with **New reminder**, **New AI task**, and "AI tasks this month: $0.00 of 2 dollars".
- [ ] **Reminder:** New reminder, title "Stretch", note "Stand up", Once, today, 2 minutes from now, **Add reminder**. Within about a minute of that time a green notice says "Reminder: Stretch. Stand up"; **Open Schedules** goes to Home. The row then says "Done (ran once today at <time>)" and History lists it.
- [ ] **Every timing type:** make one of each (Once, Every day, Weekdays, Weekly with Mon + Wed, Every 4 hours). Each row reads like "Weekdays at 8:00 · Next: tomorrow at 8:00". Weekly with no day ticked, a Once time in the past, or 0 hours shows a plain error and doesn't save.
- [ ] **Job listings template:** New AI task > **Job listings**, type a job title and a place: the prompt fills in, the time is Weekdays 8:00, and Perplexity Sonar is picked when it's connected. With another AI picked, the hint says only web-search AIs like Perplexity Sonar see today's listings. Also try **Morning news brief** and **Weekly summary of my Brain notes** (the Brain box is ticked).
- [ ] **Cost shown first:** each AI task shows "about $x per run" (or "free", or "price unknown"). **Run now** on a paid AI asks first with the cost. An AI with no known price (Perplexity before you set one in Settings > Pricing) records "Skipped: this AI's price isn't known" instead of running.
- [ ] **Run now and the saved note:** Run now with a cheap or local AI: the button says "Running...", then a notice says it's done; **Open note** opens `schedules/<name>-<id>/<date time>.md` in the Brain with tags `schedule`, source, model, the prompt and the answer. Usage > "Where the calls came from" has a **Schedules** row.
- [ ] **Note for the skip checks below:** Run now on a paid AI first asks to confirm the cost; press **Run it** to see the skip being recorded (nothing is charged when it's skipped).
- [ ] **15-minute guard:** press Run now again right away: History says "Skipped: it already ran less than 15 minutes ago" and no second call shows in Usage.
- [ ] **Private mode:** turn on Private mode, make a due AI task (Run now): History says "Skipped: Private mode is on." Reminders still show.
- [ ] **Monthly limit:** set the limit to 0 and Run now a paid AI task: it's skipped with "would go past the monthly limit". A local (Ollama) task still runs. Set it back to 2.
- [ ] **Not connected:** pick an AI, then remove its key: the row says "(not connected)" and a run records a plain error with a next step (no crash).
- [ ] **Missed while closed:** make a daily task for a time a few minutes ahead, close Roundtable before then, reopen after: it runs ONCE about 5 seconds after start-up (one History entry, not one per missed day), and Next shows the next future time.
- [ ] **On/off, Edit, Delete:** the switch turns a schedule off (Next: Off) and back on from now (nothing missed while off runs). Edit keeps History. Delete asks first; saved answers stay in the Brain. Edit a finished Once reminder to a later time: it turns back on.
- [ ] **Several at once:** make two reminders for the same minute: one notice lists both ("2 schedule notices: ..."), with **Open Schedules**.

## 5. Cost tracker vs the real bill

- [ ] After a few paid questions, open **Usage** in Roundtable. Note the total for each AI.
- [ ] Compare with each service's own billing page (they can be a few minutes behind):
  - Claude: console.anthropic.com > Usage
  - DeepSeek: platform.deepseek.com > Usage
  - The OpenAI-compatible service's usage page
- [ ] Write down any difference bigger than a cent or two. (DeepSeek and stopped answers are estimates, marked "est.".)

## 6. A fresh install on a low-end PC

- [ ] On a modest PC (8 GB RAM if you have one), run the installer. No Node, Python or Rust should be needed.
- [ ] The setup wizard opens on first start and suggests a model that fits the PC's memory.
- [ ] **If the window opens blank** (on any PC), suspect the security setting added in v0.9 (the CSP in `src-tauri\tauri.conf.json`). Write down what you did just before; the fix is in that file, and the app can be rebuilt without it to check.
- [ ] Measure memory with no Ollama model loaded. The script isn't part of the installer, so copy `scripts\measure-ram.ps1` from the repo to that PC (a USB stick is fine). With Roundtable open, run this in PowerShell from the folder holding the script:
  `powershell -ExecutionPolicy Bypass -File .\measure-ram.ps1`
  Write down "private" and "working set" when idle, and again after a 30-message chat. The goal is under 1 GB before any Ollama model loads.

## Results

| Date | PC | What you tested | Problem (if any) |
|---|---|---|---|
| | | | |
