# Roundtable – UI spec (v1)

_Written by the ux-designer agent. Change from the original: `--control-border` is #737B8E. The designer's #6B7385 measured only 2.95:1 on `--hover`; #737B8E measures at least 3.3:1 on every surface._

Default window 1100x720, minimum 800x560. Dark theme, one blue-grey color family plus one accent. System fonts only, so it works offline. No emojis in the app's chrome. Every error says what happened and gives one button that fixes it.

## 1. Tokens
```css
:root{
  /* neutrals (cool blue-grey family) */
  --bg:#0F1115; --surface:#171A21; --raised:#1F242D; --hover:#262C37;
  --divider:#2A303B;          /* decorative hairlines only */
  --control-border:#737B8E;   /* inputs, toggles, chips: 4.5 bg / 4.1 surface / 3.7 raised / 3.3 hover */
  --text:#E8EAEE;   /* 15.7:1 on bg, 12.9:1 on raised */
  --muted:#A3AAB7;  /* 8.1 / 6.7, secondary text */
  --faint:#8A92A0;  /* 6.0 / 5.0, timestamps and meta; never below 12px */
  /* the ONE accent */
  --accent:#7AA7FF; /* 7.9:1 on bg; text on an accent fill uses --bg (7.9:1) */
  --accent-hover:#9BBEFF; --accent-tint:rgba(122,167,255,.14);
  /* status: always paired with an icon and words, never color alone */
  --danger:#FF8A80; /* 8.3:1 on bg */ --danger-tint:rgba(255,138,128,.12);
  /* spacing (4px base) */
  --s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:24px;--s6:32px;--s7:48px;
  --r-sm:6px;--r-md:10px;--r-lg:14px;--r-pill:999px;
  --font:-apple-system,"Segoe UI Variable Text","Segoe UI",system-ui,Roboto,"Helvetica Neue",Arial,sans-serif;
  --mono:"Cascadia Mono",Consolas,ui-monospace,monospace;
  /* type scale, size/line-height. Weights: 400 body, 500 labels, 600 headings */
  --t-xs:12px/16px; --t-sm:13px/20px; --t-base:15px/24px; --t-md:17px/26px; --t-lg:22px/30px; --t-xl:28px/36px;
  --focus:0 0 0 2px var(--bg),0 0 0 4px var(--accent); /* :focus-visible only */
  --dur:150ms; --ease:cubic-bezier(.2,0,0,1);
  --sidebar-w:264px; --sidebar-w-collapsed:56px; --topbar-h:52px; --reading-max:720px;
}
```
- Body text is 15px.
- Every click target is at least 32x32px; WCAG only requires 24.
- Chat text is capped at 720px wide, about 75 characters per line.

## 2. Layout
```
+-----------+----------------------------------------------------------------+
| [=] Round | [ Chat | Compare | Blind test ]  (Private)   This month: $0.43 |  52px
|-----------|----------------------------------------------------------------|
| + New chat|                                                                |
| Search    |      main area (max 720 in Chat, full width in Compare/Blind)  |
| Today     |                                                                |
|  chat 1   |                                                                |
| Earlier   |  +----------------------------------------------------------+  |
|  ...      |  | [Model v] [Persona v]                          [?]       |  |
|-----------|  | Ask anything...                               [Send]     |  |
| Scoreboard|  +----------------------------------------------------------+  |
| Insights* |                                                                |
| Settings  |                                                                |
+-----------+----------------------------------------------------------------+
```
**Sidebar**
- v0.99.12: a 72px icon rail (places, each with a short label under its icon) plus a 264px chat panel (`--surface`). The panel shows only on Home, Chat and Second opinions; pages with their own left column (Brain, Workspace, Settings) don't get it. Ctrl+B, the Chats button (while in a chat) or the panel's [=] button hide and show it.
- Below a 960px window width the rail stays and the chat panel overlays the main area with a dim scrim.
- The collapsed or open state is remembered between sessions.
- Chat rows are 36px tall, with the title on one line and ellipsis if it's too long. The active row gets a `--raised` background and a 3px accent bar on its left edge.
- Hovering or focusing a row shows a "..." menu: Rename, Export as Markdown, Delete (Delete asks to confirm).
- \*Insights appears only when that experiment is turned on.

**Top bar**
- Mode switch: a segmented control, 32px tall, pill-shaped. The selected mode gets an `--accent-tint` background, `--accent` text and weight 600, plus `aria-pressed="true"`.
- Private badge: a pill with a lock icon and the words "Private: on this PC only", a `--control-border` outline and `--text` color. Clicking it opens a short explanation.
- Cost: `--muted` text reading "This month: $0.43". Clicking it opens a cost breakdown per model. If no cloud key is set, it reads "Free so far".

**Composer (message box)**
- `--raised` background, `--r-lg` corners, padding 12px top/bottom and 16px left/right.
- Grows from 1 to 8 lines, then scrolls. Pinned to the bottom with a 24px gap.
- Its top row holds the model and persona pickers.
- Send button: 32px, filled with accent. When the box is empty it's disabled (opacity .4 and `aria-disabled`). While an answer is streaming it becomes "Stop", with a square icon and the word.

**Dropping a file**
- Dropping a supported file (text, code or data files, PDF, Word .docx, or a picture) shows a dashed `--accent` outline around the whole main area.
- Any other file type shows the error banner, listing what works (see `WORKS_TEXT` in `src/lib/files.js`).

## 3. Screens and states

### Chat
```
                                   You
                                   What's the capital of Australia?   (right, --raised bubble)
Llama 3.2 3B  [Local]                                                  (name 500 --muted)
Canberra. Many people guess Sydney, but...                             (plain text, no bubble)
1.2 s · 84 tokens · Free            [Copy] [Retry] [Compare this]
```
- Message actions appear on hover or focus. They're always visible on the last answer.
- "Compare this" sends the same prompt into Compare mode.

### Compare
2 or 3 equal-width columns with a 16px gap. Each column scrolls on its own. Below a 1000px window width, three columns become tabs: A | B | C.
```
+------------------------+------------------------+------------------------+
| Claude Haiku   [Cloud] | Llama 3.2 3B   [Local] | DeepSeek V3    [Cloud] |  header 44px, sticky
| [change v]             | [change v]             | [remove x]             |
|------------------------|------------------------|------------------------|
| answer...              | answer...              | (skeleton lines)       |
|------------------------|------------------------|------------------------|
| 2.4 s · 312 tok · $0.002 | 6.1 s · 290 tok · Free | Writing...           |  footer 36px, --faint
+------------------------+------------------------+------------------------+
     [ Where do they disagree? ]   [ Export as Markdown ]   [ + Add model ]
```
- Local and Cloud tags are chips: 20px tall, 12px text at weight 500, `--control-border` outline. Each carries an icon (a PC for Local, a cloud for Cloud), so the label never depends on color.
- "Where do they disagree?" is the only accent-filled button on this screen. It becomes active once at least 2 answers have finished.
- If one model fails, its error shows inside that column, not in the top banner.

### Where do they disagree? (panel)
Slides in from the right, 400px wide, `--surface` background, over the columns. Esc closes it.
```
| Where do they disagree?                          [x] |
| Checked by: Claude Haiku [change v]                  |
| AGREE (3)                                            |
|  - Canberra is the capital                           |
| DIFFER (1)                                           |
|  - Population: A says 460k, C says 430k              |
|    Worth double-checking.   [Show in answers]        |
| Note: this summary is also written by an AI.         |
```
- Section labels are 12px, weight 600, uppercase, `--muted`, letter-spacing .06em.
- "Show in answers" scrolls to the conflicting text in each column and highlights it with an `--accent-tint` background plus an underline.
- While it runs: "Comparing answers..." with skeleton lines.

### Blind test
Same layout as Compare, but the headers read "Answer A" and "Answer B". There are no tags, times or costs, and the order is shuffled.
```
| Answer A                  | Answer B                  |
     Which was better?   [ A ]   [ It's a tie ]   [ B ]     (40px tall, outlined)
--- after the vote ---
| A = Llama 3.2 3B [Local]  (check) Your pick | B = Claude Haiku [Cloud] |
     Saved to your scoreboard.   [ Try another question ]
```
- Vote buttons stay disabled until both answers have finished.
- Model names fade in over 200ms, or appear instantly when reduced motion is on.
- After the reveal, each footer shows time, tokens and cost.

### Scoreboard (main area, max 720px wide)
```
Scoreboard                                   [ Reset... ]
Based on 14 blind votes · Ties: 3
1  Claude Haiku   [Cloud]  ########----   8 wins  57%
2  Llama 3.2 3B   [Local]  ####--------   4 wins  29%
3  DeepSeek V3    [Cloud]  ##----------   2 wins  14%
```
- Bars are 8px tall: accent fill on a `--raised` track. The numbers are always printed as text too.
- Empty: "No votes yet. Try a blind test to see which AI you actually prefer." [Start a blind test]

### First-run wizard
A centered 560px card on `--surface`. Progress shows as text ("Step 2 of 4") plus dots. Back and Continue sit bottom-right; Continue is the only accent button.
1. **Welcome:** "Ask once. See what every AI thinks." [Get started]
2. **Check Ollama:** "Looking for Ollama..."
   - Found: check icon and "Ollama is running."
   - Not found: "Ollama lets AI run free on your PC. It isn't installed yet." [Download Ollama] [Check again] [Skip, use cloud only]
3. **Pick a model:** "Your PC has 8 GB of memory. We suggest:"
   - One model card is pre-selected, with 2 alternatives below it.
   - Each card shows a plain-English description, its chip and the download size ("2.0 GB download").
   - Models too big for this PC are disabled with the reason ("Needs 16 GB memory").
   - Downloads show a progress bar and "1.2 of 2.0 GB, about 3 min left".
4. **Cloud keys (optional):** fields for Claude and DeepSeek.
   - Each field has a "Where do I get this?" link and a [Test key] button.
   - The line "Keys stay on this computer." sits under the fields.
   - [Skip for now]
5. **Done:** "You're set." [Start chatting]. The wizard can be re-run from Settings > About.

### Settings
Fills the main area, with a 180px sub-menu on the left: Models, API keys, Personas, Pricing, Privacy, Experiments, About.
- **Models:** connected models, each with a "Show in picker" toggle; default model; [Add model].
- **API keys:** masked value (`sk-....9f2a`) with [Show] [Test] [Remove]. Status is "Working" with a check icon, or a plain-English error.
- **Personas:** a list plus an editor with Name and "Instructions for the AI" (6-row text box). Ships with Explain like I'm new, Editor, and GIS Analyst.
- **Pricing:** a table of dollars per 1M input and output tokens for each model. It's editable and shows a "Last updated" date. Estimated prices get an "Estimate" chip.
- **Privacy:** Private mode toggle, explained as "Only models on this PC can answer. Cloud models are turned off." Also a [Clear history] button that asks to confirm.
- **Experiments:** each row has a name, one sentence explaining it, and a toggle. All are off by default.
  - Toggle is 44x24. Off: `--control-border` track. On: `--accent` track. The knob is `--text`.
  - An "On" or "Off" word sits beside each toggle, so the state doesn't depend on color.

### Empty states
Centered: a 32px `--faint` icon, a 17px title at weight 600, one line of 15px `--muted` text, and at most one button.
- **New chat:** "What do you want to ask?" with 4 prompt starters in a 2x2 grid (outlined, 48px tall): "Explain something simply", "Help me write an email", "Compare two options", "Check a fact".
- **Compare with no models:** "Pick two AIs to compare." [Choose models]
- **Search with no results:** "No chats match 'xyz'."

### Error banner
- Sits under the top bar, across the main content area.
- Style: `--danger-tint` background, a 3px `--danger` left border, an alert icon, message text in `--text`, one action button on the right, and an [x] to dismiss. Uses `role="alert"`.
- Examples:
  - "Ollama isn't running, so local models can't answer." [Start Ollama]
  - "Your Claude key didn't work. It may be mistyped or expired." [Check key]
  - "No internet connection. Local models still work." [Switch to a local model]
  - "This model took too long to answer." [Try again]

### Experiments
- **Cached answer:** a "Saved answer · $0" chip with a clock icon in the answer footer, plus a [Re-ask] text button. Its tooltip reads "Same question, same model: showing the earlier answer instantly."
- **Symbol cheat sheet:** a 280px popover above the composer.
  - It opens when a message starts with `*`, `#`, `^` or `≡`, or from the [?] icon in the composer.
  - It lists: `*` Repeat last question, `#` Summarize this chat, `^` Flag this message, `≡` Pin to Insights.
  - Arrow keys and Enter pick an item; Esc closes it.
- **Token meter:**
  - The answer footer adds "312 in / 840 out · about $0.003".
  - Above the composer, in `--muted`: "Long message: about 4,200 tokens (~$0.01)" once a message passes 2,000 tokens (estimate 1 token ≈ 4 characters).
- **Key insights panel:** a section in the sidebar.
  - Each pin shows a 2-line snippet, a link to its source chat, and [Unpin].
  - Empty: "Pin a useful answer by starting a message with ≡."

## 4. Model picker
A 360px popover that opens from the composer or a column header. It has a search field at the top and two groups: "On your PC", then "Cloud".
```
| Llama 3.2 3B                  [Free · runs on your PC] |
|   Quick everyday answers. Good on most laptops.        |
| Claude Haiku                  [Costs a few cents]      |
|   Clear, careful writing. Needs internet.              |
```
- Rows are 56px tall. Name 15px at weight 500; description 13px in `--muted`.
- Chips are 12px at weight 500, pill-shaped, with a `--control-border` outline. The "Free" chip uses `--accent` text.
- In private mode, cloud rows are disabled with the note "Turn off private mode to use".

## 5. Keyboard and focus
| Keys | Action |
|---|---|
| Ctrl+N | New chat |
| Ctrl+B | Show or hide the chat list |
| Enter / Shift+Enter | Send / new line (Ctrl+Enter also sends) |
| Ctrl+1 / 2 / 3 | Chat / Compare / Blind test |
| Ctrl+K | Go to anything: chats, projects, Brain notes, settings |
| Ctrl+M | Open model picker |
| Ctrl+, | Settings |
| Ctrl+D | Where do they disagree? (in Compare) |
| A / T / B | Vote in a blind test (only when the message box isn't focused) |
| Esc | Stop the answer being written; otherwise close the open popover or panel |
| Ctrl+/ | Show the shortcut list |

**Focus order**
1. "Skip to message box" link
2. Sidebar: new chat, search, chat list, bottom links
3. Top bar: mode switch, private badge, cost
4. Error banner
5. Main content
6. Composer

**Focus behavior**
- After sending, focus stays in the composer.
- Popovers and panels keep focus inside them while open, then return it to the button that opened them.
- Landmarks: `nav` for the sidebar, `header` for the top bar, `main`, and a `form` for the composer.
- Every interactive element shows `--focus` on `:focus-visible`.

## 6. Streaming, loading and motion
- **Streaming:** text streams in, batched into one DOM update per animation frame so it stays cheap on low-end PCs.
  - A 2px `--accent` caret blinks at the end, once per second.
  - Auto-scroll only if the user is within 80px of the bottom. Otherwise show a "Jump to latest" pill.
- **Before the first word arrives:** 3 skeleton lines (`--raised`, 12px tall, 90%, 75% and 60% wide).
  - After 3 seconds, add: "Waking up Llama... local models can take up to 30 seconds the first time."
- **Footer:** reads "Writing..." during streaming, then the final stats.
- **Screen readers:** use `aria-live="polite"`. Announce only "Answer finished", not each word.
- **Motion:** by default only opacity and position change, over 150ms.
  - With `prefers-reduced-motion: reduce`: no caret blink, no skeleton shimmer, and panels appear without sliding. All durations are 0ms.

## Open questions for the owner
- Body text is 15px. Raise it to 16px if testers struggle to read it.
- Blind-test voting uses the single keys A, T and B. They only work when the message box doesn't have focus.
