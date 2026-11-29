# Next session plan (owner request 2026-11-28, run on 2026-11-29)

> **Done (2026-11-29).** Every item below was built and reviewed (see ROADMAP.md and git history). Kept as history; open work is in `docs/FIX-LIST.md`.

Start by reading this file, then `docs/KNOWN_ISSUES.md`. Project rules still apply
(`CLAUDE.md`): show a mockup first for anything visual and get the owner's OK, commit after
each item, ask before adding a dependency or pushing, keep AI token use low, and **keep the
existing code** (item 7). Change older code only where a bug exists or is likely.

**State at the end of 2026-11-28:** v1.0.0 (Windows) installed at `A:\Program Files\Roundtable`.
468 JS and 37 Rust tests pass. **8 commits not pushed yet** (ask the owner first). Mac build still open.

---

## Order for tomorrow
1. Item 1 (research): read-only, cheap. Write findings first so they can shape items 4–6.
2. Items 2 and 3 (small fixes) as soon as the owner OKs the icon mockup.
3. Item 8 (logo mockups) and item 6 (look and feel mockup): **one mockup page together**, owner picks.
4. Items 4 and 5 (Home charts): build after the mockup is approved.
5. Item 6 (refine and clean up): after the charts, so the new look covers them.
6. The open item from KNOWN_ISSUES: stop paying for project rounds that can't succeed.

---

## 1. Research: open-source projects worth learning from
**Goal:** see what highly recommended open-source AI apps on GitHub offer that Roundtable
could use, and whether more options would help users or just clutter.
- Look at well-known projects in the same space, for example Open WebUI, LibreChat,
  LobeChat, Jan, AnythingLLM, Msty-style local apps, Continue, Aider, OpenHands, CrewAI,
  AutoGen and LangGraph (agents), Khoj and Obsidian Copilot (second brain), and the official
  MCP servers list. Check stars, recent activity and license (only MIT/Apache-style ideas are safe to borrow;
  never copy code, logos or names).
- For each: two or three features users like, and whether Roundtable already has it.
- **Output:** `docs/research/open-source-review.md` with a table (project, what it does well,
  do we have it, worth adding? yes/no and why) and a short list of the top 5 ideas.
- **Question to answer:** would more options give users more to choose from, or more
  to get lost in? Recommend using the Simple/Team pattern: simple by default, more behind one click.
- **Cost:** web reading only, no paid AI calls. Use subagents (web-fetch) sparingly.

## 2. Center the numbers in the calendar days
- Home calendar: `src/ui/todayView.js` (calendar()), `src/styles/today.css` (`.td-day`, `.td-day-n`).
- Numbers sit top-left now. Center them (both the full and compact calendar), keep the
  task dots and "due" text readable below the number.
- **Done when:** numbers are centered at Small and full width, light and dark theme.

## 3. Fix the Chat and other rail buttons; replace the Brain icon
- The Brain icon (dots joined by lines) looks too much like a fitness brand's mark (owner:
  "looks like an orange theory symbol"). Draw our own simple icon, for example a brain
  outline, a lightbulb with a node, or a stack of notes. No copyrighted or brand shapes.
- "The chat looks very wonky": review the Chats rail icon and the chat screen layout
  (message bubbles, the Solo/Team row, the composer row at 1100 px and at full screen).
  Take screenshots first (the CDP script in the scratchpad: `shots/app.mjs`), list what's
  off, fix it.
- Icons live in `src/ui/icons.js`; rail in `src/ui/sidebar.js`; chat styles in
  `src/styles/app.css` and `src/styles/v095-chat.css`.
- **Mockup first:** 3 icon options for Brain, plus a before/after of the chat screen.

## 4. Project progress chart (GitHub-style squares)
- **Idea:** like GitHub's contribution graph. Each project is a row of small boxes, one per
  task or milestone. A box fills in when that task passes. When the whole project is done,
  the row changes to a "done" color.
- Where: a new Home card, "Projects progress" (`todayView.js`), using data the Home page
  already loads (`tv.projects`, each project's `run.plan.tasks` with `state`).
- Colors: empty = outline, in progress = soft accent, passed = accent, project done = green
  (always with a word too, never color alone, for accessibility). Hover/focus shows the task name.
- Works for Simple-mode projects too: count saved notes or answers as small milestones,
  or show "Simple mode" with the number of saved notes.
- Resizable like the other Home cards (the existing drag handles).
- **Done when:** the owner's projects (vacation-planning, RPG, token-test) show correct boxes.

## 5. Token usage line chart on Home
- A Home card with a line chart of **total tokens per day** (input + output), from the
  Usage data (`src/lib/costs.js`, `loadUsage()` events: `at`, `servedBy`, `inTok`, `outTok`, `costUsd`).
- A menu on the card: **All models together** (one line) / **One model** (pick) /
  **Split by model** (one line per model, legend). Remember the choice in settings.
- Period: last 7 / 30 / 90 days.
- Draw it with plain SVG (no new library; ask first if one is ever needed). Follow the
  dataviz guidance: consistent colors per model, readable in both themes, labels on axes.
- Lazy-load like the Usage page (memory target).
- **Done when:** the chart matches the Usage page numbers for the same days.

## 6. Look and feel: dark-mode gradients, glowing borders, clean-up
- Explore subtle dark gradients for page backgrounds and cards, a glow on focused or active
  borders (rail selection, the open card, the active project), and pick an accent palette
  that works with it. Keep contrast WCAG AA. Respect "reduce motion".
- Design tokens are in `src/styles/tokens.css`. Change tokens, not every rule.
- **Mockup first** (same page as the logos): 2–3 palette and glow options side by side,
  on a real Roundtable screen (Home, Chat, a project).
- **Clean up** what's no longer used: old CSS from removed features (blind test, scoreboard,
  the old sidebar, size menus), unused imports, dead functions. Use a quick scan (grep for
  class names in CSS that no JS uses, exports nothing imports). Remove only what's clearly
  unused; run the tests and a screenshot pass after.
- Measure memory before and after (`scripts/measure-ram.ps1`).

## 7. Rule for all of the above
- Keep as much existing code as possible. Add the new features; change older code only
  where a bug exists or is likely to show up.
- Owner, 2026-11-28: reuse existing helpers, stores, components and CSS before writing new
  ones, so we don't add bugs or spend time redoing code that already works.

## 8. Six logo options (mockup)
- The idea behind the app now: a round table of AIs and agents that plan, build, check
  and remember (the Brain) to help one person finish things. Several minds, one table,
  one finished result.
- Six different directions, modern, at least one or two risky, for example:
  1. A ring of dots around a center (the table), one dot lit.
  2. An "R" made from a circle and a single cut line.
  3. A round table seen from above as a pie with one slice pulled out (the person's part).
  4. Overlapping speech bubbles forming a circle.
  5. A circle with a check mark made from connected nodes (done, together).
  6. A bold wordmark "roundtable" with the "o" as a glowing ring (risky: glow/gradient).
- Each shown at app-icon size (32/64 px), on dark and light, plus the wordmark.
- Original shapes only: no likeness to existing brands (check against well-known logos).
- Deliver as one mockup page (Artifact), together with the item 6 palettes. The owner picks one.

## Open item from KNOWN_ISSUES (#4)
- When a seat can't do its task (wrong job, asks to see a file, changes nothing), the
  rounds repeat and each one costs money. Stop after a round where the worker changed
  nothing and asked for something, and tell the person what's missing.
- Code: `src/lib/workspace/loop.js` (doTask, workOn).

## Also still open
- Push the 8 commits (ask first).
- Mac build: build on the MacBook or set up a GitHub Actions macOS build (owner to choose).
- Owner's Windows hands-on test list (in the 1.0 message and `docs/TESTING-CHECKLIST.md` 4i/4j).

## 10. Frontend Design plugin (for Claude's design work on Roundtable)
- Anthropic's official Claude Code plugin for distinctive interfaces: https://claude.com/marketplace/plugins/frontend-design
- Install (owner OK needed, it changes Claude Code's setup): `/plugin install frontend-design@claude-plugins-official`
- Use it for items 3, 6 and 8 (icons, chat cleanup, gradients/glow, logo mockups).
- Optional in the app: a built-in "Designer" agent preset with design instructions written in
  our own words (don't copy the plugin's text), for Builders in website projects.

## 11. Meshy (3D models) for agents, through Tools (MCP)
- Official: https://claude.com/marketplace/plugins/meshy · MCP server: https://github.com/meshy-dev/meshy-mcp-server (npm `@meshy-ai/meshy-mcp-server`, 24 tools: text/image to 3D, retexture, rig, animate).
- Needs a Meshy API key (paid credits) passed as an environment setting.
- To build: Settings > Tools gets an optional "Key for the program" field (NAME=value), saved
  with the locked API keys and passed as the program's environment (`mcp_start` already takes env).
- Test with a Game project: the Builder asks Meshy for a simple model; approve the tool use; the file lands in the project.
- Showing 3D models in the canvas needs a viewer library (three.js): ask the owner before adding it.
  Until then, link the saved .glb/.obj file.
- Check Meshy's MCP version: Roundtable falls back to the older handshake automatically.

## 12. More plugins and tool servers worth trying (check each before installing; ask the owner)
**For building Roundtable (Claude Code plugins/MCP):**
- **Playwright MCP** (browser automation): let Claude click through the real app UI in tests instead of hand-written CDP scripts. Fits the screenshot/test passes.
- **Context7** (up-to-date library docs): fewer outdated API guesses for Tauri, Vite and the providers' SDKs.
- **Anthropic's code-review / security-guidance / pr-review plugins** (official marketplace): a second automated pass before pushes, alongside the reviewer agent.

**Inside Roundtable, for users (Settings > Tools, MCP):**
- **A web-search MCP server**: lets the Researcher look up live prices and sources (fixes KNOWN_ISSUES #7: "nobody can browse"). Pick one with a free tier; costs shown before use.
- **Meshy** (item 11): 3D models for Game projects.
- **Filesystem / GitHub servers** (the official MCP servers list): let agents read docs folders and push to repos with approval.

**For the owner's GIS career and portfolio (portfolio and public data only; never employer data):**
- **QGIS MCP** (plugin + MCP server; lets Claude drive QGIS: layers, processing, map rendering): https://github.com/jjsantos01/qgis_mcp and the QGIS plugin repo version (needs QGIS 3.28+). Check the license first.
- **MCP for ArcGIS Location Services** (Esri-hosted, beta, API key: geocoding, routing, elevation, map images): https://developers.arcgis.com/ai/mcp-arcgis-location-services/
- **ArcGIS developer docs MCP** (Esri-hosted, searches public developer docs): handy while learning ArcPy/JS SDK.
- Idea: a Roundtable "Map/GIS" project template that seats a GIS Analyst agent with the QGIS MCP tools, for portfolio pieces (public datasets only).
