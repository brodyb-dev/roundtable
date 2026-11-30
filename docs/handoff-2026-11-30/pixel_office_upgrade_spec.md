# Pixel Office Upgrade Spec

> **Handoff Goal:** Expand the Pixel Office (`src/lib/pixelPerson.js`, `src/lib/workspace/office.js`, `src/ui/officeView.js`) into a lively, diverse, sci-fi-flavored **Universal Maker Studio** that visually mirrors Roundtable's real multi-agent handoffs, Lifelines, Brain lookups, and build types (apps, games, 3D prints). **Per `CLAUDE.md`, show a quick visual preview/mockup before committing layout changes.**

## 1. Settings Performance Control (Locked-In Decision)

* **Always-On by Default:** All new animations (handoff walks, Lifeline Q&A bubbles, Brain bookshelf lookups, maker props, and sci-fi Easter eggs) run **enabled by default** so the office feels alive right out of the box.

* **"Calm / Low-Power Office" Toggle in Settings:** Add a clean switch in Settings (and honor `prefers-reduced-motion`) that freezes ambient animations and drops redraws to state-change-only for older Windows laptops.

* **Auto-Pause When Hidden:** Always pause the `requestAnimationFrame` loop completely whenever `document.hidden` is true or the user is on another tab, keeping idle RAM/CPU well under the 190 MB target.

## 2. Six New Diverse Pixel Office People (Expanding 8 -> 14)

Right now the office has 8 pixel people skewed heavily toward darker/brown skin tones. Below are **6 new ready-to-add character presets** featuring **fair, porcelain, peach, olive, and warm tan skin tones**, varied hair styles/colors, and distinct outfits so every team feels like a full, diverse studio.

> **Implementation note for Claude:** Inspect the existing character preset schema in `src/lib/pixelPerson.js` and `src/lib/agentLook.js`, then append these 6 presets using the exact same field names. Update `tests/pixelPerson.test.js` and `tests/office.test.js` to assert `>= 12` (14 total) presets and palette contrast.

| \# | Codename / Archetype | Skin Tone (Base / Shadow) | Hair (Color / Style) | Outfit (Top / Bottom) | Signature Detail | 
| ----- | ----- | ----- | ----- | ----- | ----- | 
| 9 | **Claire** (Fair / Redhead Architect) | `#F9DFC8` / `#DFB89B` | `#B84A27` (copper bun / shoulder-length) | `#2F5D62` (teal sweater) / `#2B2E38` (charcoal slacks) | Round wire-frame glasses (`#D8DEE9`) | 
| 10 | **Liam** (Light Peach / Systems Dev) | `#F4CBB2` / `#D6A284` | `#D9B26F` (sandy blonde side-part) | `#3B4D6B` (slate hoodie) / `#252A34` (dark jeans) | Over-ear headphones around neck (`#7AA7FF`) | 
| 11 | **Sofia** (Warm Olive / UX Designer) | `#E2B48C` / `#BF8D66` | `#2E231D` (dark espresso wavy bob) | `#8A4F7D` (plum cardigan) / `#333742` (dark trousers) | Brass lanyard badge (`#F5B74F`) | 
| 12 | **Mateo** (Sunlit Tan / Data & CAD) | `#D69F72` / `#B27B50` | `#1F1B18` (short textured fade) | `#C86D51` (terracotta oxford) / `#2D323E` (navy chinos) | Rolled sleeves + wristwatch | 
| 13 | **Hannah** (Porcelain / QA Reviewer) | `#FCE5D4` / `#E2BEAA` | `#5C4332` (chestnut ponytail) | `#4A5568` (graphite vest over `#E8ECF1` shirt) / `#1E222B` | Reading glasses + clipboard | 
| 14 | **Kenji** (Light Warm Tan / Lead Planner) | `#EAC29B` / `#C69A72` | `#1A1D24` (neat side-swept black) | `#2C3E50` (crisp navy blazer) / `#22262F` (slacks) | Subtle axon-blue collar pin (`#7AA7FF`) | 

### Rendering Polish for All 14 People

* Keep the natural slightly-reclined seated pose (`FIX-LIST.md` E8) and add a subtle **1-pixel typing/breathing bob** while working vs. a **coffee-sipping idle frame** in the break area.

* Ensure every skin tone uses a 1-pixel darker outline (`#181B22`) so porcelain, peach, and tan sprites read crisply against both the dark floor and bright monitor glow.

## 3. Upgraded Office & "Universal Maker Studio" Props

Build on the realistic office layout (`FIX-LIST.md` E3–E7) with crisp 1px dark outlines and neural-palette accent LEDs (`--accent` blue, `--synapse` violet, `--spark` amber, `--dendrite` teal, `--ok` green):

* **Workstations & Universal Harness Hardware:**

  * **Dual-monitor standing desk:** Sitting/standing desk variant for Builders with tiny animated syntax-colored code lines.

  * **Mini 3D Printer Workbench:** A compact CoreXY-style desktop 3D printer on a side bench whose tiny nozzle moves back and forth with a warm `--spark` amber build-plate glow whenever an STL/CAD project is running.

  * **Game Devkit & Controller Dock:** A small retro/indie controller sitting on the Builder's desk that lights up softly when a Game project is active.

  * **Local Ollama Server Rack:** Corner mini-tower with blinking `--dendrite` teal and `--ok` green LEDs that pulse faster whenever a free local Ollama seat is active.

  * **Brain Archive Bookshelf / Terminal:** Styled with `--synapse` violet spine accents—agents interact with it whenever Brain notes are read or suggested.

* **Break Room & Office Life:**

  * **Espresso machine + mug rack:** Kitchen counter prop with a 2-pixel rising steam animation.

  * **Water cooler:** Idle agents occasionally wander over for a brief 3-second chat bubble.

  * **Potted Monstera & tall Fiddle-Leaf Fig:** Matte ceramic planters softening dark wall corners.

  * **Live Kanban Corkboard:** Near the meeting table with tiny colored sticky notes that flip in real time as project tasks move from `todo` (amber) to `passed` (green).

  * **Cozy Office Dog Bed:** Tucked neatly in a corner with a tiny sleeping pixel dog that occasionally wags its tail.

## 4. Surprise Sci-Fi Pop Culture Easter Eggs

Alongside existing nods to **Star Trek**, **Battlestar Galactica**, and **Eureka**, place these **8 fresh sci-fi Easter eggs** cleanly against walls, on desks, or on shelves (never blocking walkways) with crisp 1px dark outlines and optional hover tooltips:

1. **Stargate SG-1 — Miniature Wall Stargate (`wall-prop`):** Small dark-grey ring mounted on the conference room wall with 7 tiny chevron pixels; when a multi-agent run starts, the center glows a soft axon-blue event horizon (`#7AA7FF`). Tooltip: *"Chevron 7, locked."*

2. **The Expanse — Rocinante Coffee Mug (`desk-prop`):** Dark-steel coffee mug with a tiny orange/red Roci stripe on the Builder's desk. Tooltip: *"Remember the Cant (and save your checkpoints)."*

3. **Firefly — Tiny Desk Dinosaurs (`desk-prop`):** Two 4x4 pixel dinosaurs (green stegosaurus + orange T-Rex) perched next to a monitor. Tooltip: *"Curse your sudden but inevitable betrayal!"*

4. **Portal — Weighted Companion Cube Bookend (`shelf-prop`):** 10x10 grey cube with a tiny pink heart pixel holding up books on the Reviewer's shelf. Tooltip: *"The Enrichment Center reminds you that the Companion Cube will never threaten to stab you."*

5. **Hitchhiker's Guide to the Galaxy — "42" Desk Plaque & Folded Towel (`chair-prop`):** Tiny brass `42` nameplate on the Researcher's desk and a neatly folded teal towel draped over a break-room chair. Tooltip: *"Don't Panic — always know where your towel is."*

6. **Babylon 5 — "Zathras" Station Blueprint (`wall-prop`):** Framed dark-space blueprint of a rotating O'Neill cylinder on the hallway wall. Tooltip: *"No one ever listens to Zathras. Quietly fixing the code."*

7. **Doctor Who — Tiny Blue Desk Police Box (`shelf-prop`):** Miniature `#1D4E89` TARDIS paperweight on the filing cabinet whose 1-pixel warm-white top lamp blinks once whenever a checkpoint is restored ("Undo"). Tooltip: *"Bigger on the inside (just like your Brain vault)."*

8. **Severance — Retro Green CRT "Macrodata" Terminal (`corner-prop`):** Chunky beige-grey retro monitor on a side table displaying tiny floating green numbers. Tooltip: *"The work is mysterious and important."*

## 5. Living Handoff, Lifeline & Brain Animations (Tying All 3 Docs Together)

Make the Pixel Office visually communicate what the AI harness is doing without forcing the user to read raw logs:

* **Desk Handoff Walk (`<handoff>`):** When Seat A finishes a task, Seat A stands up, walks to Seat B's desk carrying a tiny glowing `--spark` amber note icon, pauses 1.5s with a short `"Handoff ->"` bubble, and returns.

* **Lifeline Q&A (`<rt-ask>`):** Both seats turn toward each other with a subtle `?` / `!` bubble labeled **"Lifeline"** (with a quiet green/teal local-model pulse when an Ollama seat uses unlimited free Lifelines).

* **Brain Vault Lookup (`<rt-brain-search>` / `<rt-brain-read>` / project-scoped load):** Draw a brief `--synapse` violet pulse from the agent's desk to the Brain Archive Bookshelf (or have them walk over to grab a glowing violet note).