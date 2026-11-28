# Open-source review: projects in Roundtable's space

Researched on 2026-11-28. Star counts, licenses and last-push dates come from the GitHub API on that date and are approximate. Every claim has a link in section 5.

This document lists ideas only. Nothing here suggests copying code, logos, names or interface designs from another project. Every idea below would be built from scratch in Roundtable's own style.

---

## 1. The projects at a glance

### 1a. Facts

| Project | Stars (approx.) | Last push | License | License flag |
|---|---|---|---|---|
| Open WebUI | 160k | 2026-11-27 (very active) | Open WebUI License (BSD-3 plus a branding clause) | **Not MIT/Apache.** Branding may not be removed above 50 users. |
| LibreChat | 48k | 2026-11-28 (very active) | MIT | None |
| LobeChat / LobeHub | 86k | 2026-11-28 (very active) | LobeHub Community License (Apache-2.0 plus conditions) | **Not MIT/Apache.** Derivative works need a commercial license. |
| Jan | 46k | 2026-11-23 (active) | Apache-2.0 (attribution requested) | None |
| AnythingLLM | 69k | 2026-11-24 (active) | MIT | None |
| Msty (Msty Studio) | n/a | n/a | Proprietary (closed source) | **Not open source.** Note only. |
| Continue | 37k | 2026-11-28 | Apache-2.0 | None, but the README says the repository is **no longer actively maintained** (final 2.0.0 release). |
| Aider | 50k | 2026-05-22 (slowing) | Apache-2.0 | None |
| OpenHands | 95k | 2026-11-28 (very active) | MIT | None |
| CrewAI | 61k | 2026-11-28 (very active) | MIT | None. Note: anonymous telemetry is on by default. |
| AutoGen | 62k | 2026-11-12 | Code MIT, docs CC-BY-4.0 | **Archived.** Microsoft points users to Microsoft Agent Framework. |
| LangGraph | 46k | 2026-11-26 (active) | MIT | None |
| Khoj | 38k | 2026-08-02 (slowing; team now promotes Pipali) | AGPL-3.0 | **Not MIT/Apache** (strong copyleft). |
| Obsidian Copilot | 8k | 2026-11-28 (active) | AGPL-3.0 | **Not MIT/Apache.** Hosted back end is closed source and paid. |
| MCP servers (official) | 92k | 2026-11-27 (active) | Moving from MIT to Apache-2.0; docs CC-BY-4.0 | Mixed. Check each server's own license. |

### 1b. Comparison

| Project | What it does well | Do we have it? | Worth adding? |
|---|---|---|---|
| **Open WebUI** | (1) Blind A/B "arena" with an Elo leaderboard. (2) Web search with cited sources. (3) A prompt library opened with "/", with typed variables. Also voice input and read-aloud. | Partly. We have side-by-side Compare (2 to 6 models), Blind test with medals and a Scoreboard. We have no web search, no "/" prompt library and no voice. | **Yes**, for web search (a tool server, see section 4a) and a "/" prompt library. **No** to Elo: our points system is easier for beginners to read. |
| **LibreChat** | (1) Agents with MCP tools and clear approvals. (2) Web search that combines a search service, a page reader and a reranker. (3) Code artifacts (HTML, React, Mermaid) and Read Aloud. Also conversation forking. | Mostly. Agents, MCP with approval for each use, Projects, and Canvas we have. No web search, no forking, no read-aloud. | **Yes**, for forking (branching) and read-aloud. The multi-user and Slack features are not relevant to a desktop app for one person. |
| **LobeChat / LobeHub** | (1) Agent Groups that work in parallel or refine each other's output. (2) Editable personal memory. (3) A marketplace of agents and MCP servers. | Mostly. Team mode and Workspace cover agent groups; the Brain covers memory. No marketplace. | **No** to a marketplace: it adds clutter and a trust problem (unknown tools and prompts). A short, hand-checked list of suggested tool servers is enough. |
| **Jan** | (1) Local-first desktop app that is also built on Tauri. (2) Downloads models from Hugging Face inside the app. (3) A local OpenAI-compatible server (localhost:1337) for other apps. | Mostly. Local models through Ollama, MCP and assistants (Agents) we have. Roundtable can already connect to Jan as a service. | **No.** A local API server is a power-user feature; Ollama already provides one. |
| **AnythingLLM** | (1) Workspaces that answer from your documents, with source citations. (2) "Intelligent skill selection": sends only the tools that matter, cutting tokens per question. (3) Scheduled tasks and a no-code agent-flow builder. | Partly. Projects, Brain search by meaning and memory we have. No citations under answers, no tool trimming, no scheduled tasks. | **Yes** to citations ("which notes were used") and tool trimming (saves users money). **No** to scheduled AI tasks: they spend tokens in the background, against the owner's rule, unless they are local-only and opt-in. |
| **Msty** (closed source) | (1) Split chats that compare models in one view. (2) Edit a reply and explore alternative branches. (3) Reusable prompts, personas and "crews". | Partly. Compare, Personas and Agents we have. No branching. | **Yes** to branching (also in LibreChat and LobeHub, so it is a common, expected feature). |
| **Continue** | (1) A coding agent inside VS Code and JetBrains. (2) A command-line version. (3) Removed telemetry in its final release. | Not applicable. Roundtable is not an editor plug-in. | **No.** The project is no longer maintained, and editor plug-ins do not fit our users. |
| **Aider** | (1) A "repository map" so the model sees how the code is laid out without reading every file. (2) Automatic git commits for every change, so every edit can be undone. (3) Runs the linter and tests after each edit and fixes what fails. | Mostly. The Workspace saves a checkpoint before every change with Undo, and the Reviewer checks pass/fail done checks. No repository map. | **Maybe later.** A plain list of project files with a one-line note each would cut tokens for larger Workspace projects. Low priority for non-technical users. |
| **OpenHands** | (1) Runs coding agents in a sandbox (Docker or a VM). (2) Can drive other agents (Claude Code, Codex, Gemini CLI) from one screen. (3) Automations on a schedule or triggered by GitHub and Slack events. | Partly. The Workspace asks before deleting, running commands, installing or using the network, and Claude Code runs in agent mode. No containers and no automations. | **No.** Docker is too heavy for low-end PCs and too technical for our users. Our approvals plus checkpoints are the right level. |
| **CrewAI** | (1) Agents defined by a role, a goal and a backstory, which is easy to understand. (2) "Flows" for fixed, step-by-step work next to free-form "Crews". (3) Many worked examples (trip planner, job descriptions). | Yes. Agents with instructions, Team mode, Workspace plans and life templates cover all three. | **Maybe.** A "goal" line on each agent card would make agents clearer. Note: CrewAI collects anonymous telemetry by default; Roundtable has none, which is worth saying in the README. |
| **AutoGen** | (1) Group chat where agents take turns. (2) AutoGen Studio, a no-code builder. (3) Human-in-the-loop turns. | Yes. Discussion rounds (1 to 5), Team mode and approvals cover this. | **No.** The project is archived and no longer maintained. |
| **LangGraph** | (1) Durable runs that resume exactly where they stopped. (2) Human-in-the-loop pauses to inspect or change the state. (3) Short-term and long-term memory. | Yes. "Continue the run", the plan card before Run, approvals and the 3-tier Brain memory cover this. | **No** new feature needed. It confirms our design choices. |
| **Khoj** | (1) A "second brain" with search by meaning across notes and PDFs. (2) Research mode that also searches the internet. (3) Automations that email you a regular research newsletter. | Partly. The Brain with search by meaning and the 3D map we have. No internet search and no automations. | **Yes** to web search (section 4a). **No** to automations (background token spending). |
| **Obsidian Copilot** | (1) Chat with your whole vault. (2) Saved prompts run with "/" or from the command palette. (3) "Quick Ask" about a selected passage, with replace, insert or copy of the answer. | Partly. Brain "Ask an AI" covers vault chat. No "/" commands and no ask-about-selection. | **Yes** to "/" saved prompts (same idea as Open WebUI). **Maybe** to "ask about this selection" in the Brain editor. |
| **Official MCP servers** | Reference servers: Fetch (reads a web page as text), Filesystem (file access limited to chosen folders), Git, Memory, Time, Sequential Thinking, Everything (for testing). | We have the MCP client in Settings > Tools, but no suggested servers. | **Yes.** Offer **Fetch** next to the web-search pick: it needs no key and reads the pages that search finds. Note that the GitHub server in this repository is **archived**; the maintained one is GitHub's own `github/github-mcp-server`. The Workspace already handles files, so Filesystem is low priority. |

---

## 2. Top 5 ideas for Roundtable, ranked

| Rank | Idea | Seen in | One-line build sketch | Costs users AI tokens? |
|---|---|---|---|---|
| 1 | **Web search for the Researcher** | Open WebUI, LibreChat, Khoj | A suggested-server card in Settings > Tools that sets up the Tavily tool server plus the official Fetch server, with a "Key for the program" field stored with the locked API keys; each search goes through the existing tool-approval card (see section 4a). | No extra AI call. Each search uses one of Tavily's free monthly credits, and the results add some input tokens to the model that asked. Show "1 search credit" on the approval card. |
| 2 | **Edit and branch a conversation** | Msty, LibreChat, Open WebUI | Store each message's parent id so a chat becomes a tree; "Edit" on a question makes a sibling branch, with a small "2 of 3" switcher on that message; exports and later questions use the branch that is showing. | Only when the user presses Send on the edited question, at the normal price shown next to Send. |
| 3 | **"Sources used" under each answer** | AnythingLLM, Open WebUI | The Brain context builder already knows which notes (brief, linked notes, search-by-meaning hits) it sent; save that list with the answer and show it as small chips that open the note. | No. It only displays what was already sent. |
| 4 | **Saved prompts with "/"** | Open WebUI, Obsidian Copilot | Keep prompts as Markdown notes in a Brain "prompts" folder with optional {{blanks}}; typing "/" in the message box opens a short searchable list, and the blanks become small fields before sending. | No. It only fills in the message box. |
| 5 | **Read aloud** | LibreChat, Open WebUI | A speaker button on each answer that uses the voices built into Windows (the browser speech API in the app's WebView), with Stop and a speed setting; nothing is downloaded and nothing goes online. | No. It runs on the computer. Check first that the installed Windows voices work offline in WebView2. |

Runners-up: sending only the relevant tools to a model when many tool servers are connected (AnythingLLM; it lowers the cost of every question), a "goal" line on agent cards (CrewAI), and "ask about this selection" in the Brain editor (Obsidian Copilot).

Not recommended: marketplaces (LobeHub), Docker sandboxes (OpenHands), scheduled AI tasks (AnythingLLM, Khoj, OpenHands), and a local API server (Jan). Each adds weight, clutter or background spending.

---

## 3. More options or more clutter?

**Answer:** more options help only when they stay out of sight until they are needed. The reviewed projects show both sides.

- **Clutter at the top level.** Open WebUI and LibreChat expose many features at once (pipelines, functions, channels, code interpreter, multi-user admin). They are popular with technical self-hosters, but both need Docker or Python to install, and their settings screens are long. LobeHub's marketplace of thousands of tools is impressive, but a beginner cannot judge which tools are safe.
- **Simple by default, more one click away.** Jan opens to a plain chat and keeps the model hub and local server in Settings. Msty starts as a single chat and offers split chats as an action, not a separate mode. Obsidian Copilot keeps saved prompts behind "/", so nobody sees them until they type it. CrewAI separates "Crews" (free-form) from "Flows" (fixed steps), so people choose the level of control they want.

**Recommendation:** keep Roundtable's Simple | Team pattern and apply it to every new feature:

1. **The default view stays plain.** One chat, one model, the Send button with its price. New features appear as a single button or a "/" command, not as new panels.
2. **More is one click away.** Compare, Team, branching ("2 of 3"), sources chips and web search are each one click from the plain chat, and folded away when not used.
3. **Power settings live in one place.** Tool servers, API keys and rate limits stay in Settings, with a short hand-checked list of suggestions instead of a marketplace.
4. **Anything that costs money asks first.** Every new feature in section 2 either costs nothing or shows its price before it runs, so the extra options never become hidden spending.

---

## 4. Web-search tool server (TOMORROW item 12), QGIS MCP and Meshy

### 4a. Web-search pick: Tavily MCP

| Item | Detail |
|---|---|
| Name | Tavily MCP server (`tavily-ai/tavily-mcp`, npm package `tavily-mcp`) |
| License | MIT |
| How it is launched | Two ways. **Local:** `npx -y tavily-mcp@latest` with the key in the `TAVILY_API_KEY` environment setting (needs Node.js on the computer). **Remote:** the https address `https://mcp.tavily.com/mcp/` with the key added as `?tavilyApiKey=...`, or with Tavily's own sign-in (OAuth). |
| Key needed | A Tavily API key from a free account at app.tavily.com |
| Free tier | 1,000 API credits per month, no credit card required. A basic search costs 1 credit and an advanced search 2 credits; reading pages costs 1 credit per 5 pages. The free plan allows 100 requests per minute. Past the free tier, pay-as-you-go is $0.008 per credit. |

**Why Tavily:** it is MIT-licensed, actively maintained, the free tier needs no credit card (important for non-technical users), and it offers a remote address, so users do not need Node.js. The remote address fits Roundtable's existing "remote (https address)" tool servers.

**Build notes:**
- The remote address carries the key inside the URL. Store the whole address with the locked API keys (DPAPI), never in plain settings or logs.
- The local option needs the "Key for the program" field from TOMORROW item 11 (`mcp_start` already takes environment settings).
- Show "uses 1 of your free search credits" on the tool-approval card.

**Alternatives considered:**
- **Brave Search MCP** (`brave/brave-search-mcp-server`, MIT, `npx` with `BRAVE_API_KEY`): $5 of free credit each month (about 1,000 searches), but Brave asks for a credit card to prevent abuse, which is a barrier for beginners.
- **Exa MCP** (`exa-labs/exa-mcp-server`, MIT, hosted at `https://mcp.exa.ai/mcp`): the hosted server works without a key, with rate limits that are not published. This makes it a good "try it with no sign-up" option, but its limits are less predictable.

### 4b. QGIS MCP

- **`jjsantos01/qgis_mcp`** (about 1.2k stars, last push 2025-10-01): **the repository has no license file**, and neither `pyproject.toml` nor the plugin's `metadata.txt` names one. Without a license, all rights are reserved by default, so it may be used for personal experiments but **should not be bundled with, copied into or redistributed with Roundtable.** Its README says it was tested only on QGIS 3.22 and that one tool runs any Python code inside QGIS, which needs care. It is launched with `uv` (Python 3.10 or later; `pyproject.toml` asks for 3.12).
- **`nkarasiak/qgis-mcp`** (about 460 stars, last push 2026-11-23): this is the version installable from the QGIS plugin manager, for QGIS 3.28 to 4.x, with about 125 tools. It is **GPL-2.0** (not MIT/Apache). That is fine for the owner to install and use as a separate program that Roundtable talks to over MCP, but its code must not be copied into Roundtable. It is launched with `uvx` and needs `uv` installed.
- **Recommendation:** for the portfolio, use `nkarasiak/qgis-mcp` as a separate local tool server (portfolio and public data only), and keep it out of the Roundtable installer.

### 4c. Meshy MCP server

`meshy-dev/meshy-mcp-server` is MIT-licensed (about 100 stars, last push 2026-11-25). It now comes in two forms:

| | Hosted | Local (npm `@meshy-ai/meshy-mcp-server`) |
|---|---|---|
| Address or launch | `https://mcp.meshy.ai/mcp` (Streamable HTTP) | Started by the client; needs Node.js 18 or later |
| Sign-in | Meshy account sign-in (OAuth), or `Authorization: Bearer msy_...` with an API key | API key in `MESHY_API_KEY` |
| Tools | 13 (text/image to 3D, texture, images, tasks, download, balance) | 29 (adds rigging, animation, conversion, 3D printing, saving files on the computer) |

- Any Meshy plan can connect, including the free plan, but **every generation spends Meshy credits.** `get_balance` / `meshy_check_balance` shows the balance and each generation's price, which Roundtable could show on the approval card.
- An API key with an IP allowlist is refused by the hosted server.
- Below the Pro plan, models cannot be downloaded (only an encrypted preview in Meshy's viewer), so a Game project on a free plan cannot save a .glb file.
- For Roundtable: the hosted address needs a way to send the key as an `Authorization` header (or OAuth); the local version needs the "Key for the program" field from item 11. TOMORROW item 11 says "24 tools"; the README now lists 29.

---

## 5. Sources

**Stars, licenses and activity (GitHub API, 2026-11-28)**
- Open WebUI: https://github.com/open-webui/open-webui and its license https://github.com/open-webui/open-webui/blob/main/LICENSE
- LibreChat: https://github.com/LibreChat-AI/LibreChat (moved from danny-avila/LibreChat)
- LobeHub: https://github.com/lobehub/lobehub and its license https://github.com/lobehub/lobehub/blob/main/LICENSE
- Jan: https://github.com/janhq/jan and its license https://github.com/janhq/jan/blob/main/LICENSE
- AnythingLLM: https://github.com/Mintplex-Labs/anything-llm
- Continue: https://github.com/continuedev/continue (README notes it is no longer maintained)
- Aider: https://github.com/Aider-AI/aider
- OpenHands: https://github.com/OpenHands/OpenHands and its license https://github.com/OpenHands/OpenHands/blob/main/LICENSE
- CrewAI: https://github.com/crewAIInc/crewAI (README sections "Key Features" and "Telemetry")
- AutoGen: https://github.com/microsoft/autogen (archived notice and LICENSE / LICENSE-CODE)
- LangGraph: https://github.com/langchain-ai/langgraph
- Khoj: https://github.com/khoj-ai/khoj
- Obsidian Copilot: https://github.com/logancyang/obsidian-copilot (README sections "Built around your vault" and "Paid Plan Disclosure")
- MCP servers: https://github.com/modelcontextprotocol/servers and its license https://github.com/modelcontextprotocol/servers/blob/main/LICENSE

**Features**
- Open WebUI features: https://docs.openwebui.com/features/
- LibreChat features (agents, MCP, web search, artifacts, Read Aloud, projects): https://github.com/LibreChat-AI/LibreChat#readme and https://www.librechat.ai/docs/features/web_search
- LobeHub features (artifacts, knowledge base, agent groups, memory, marketplace): https://lobehub.com/docs/usage/start
- Jan features: https://github.com/janhq/jan#features
- AnythingLLM features (citations, skill selection, scheduled tasks, agent flows): https://github.com/Mintplex-Labs/anything-llm#cool-features-of-anythingllm and https://docs.anythingllm.com/agent/intelligent-tool-selection
- Msty Studio features (split chats, branching, knowledge stacks, prompts, personas, MCP): https://docs.msty.ai/studio/ and https://msty.ai/
- Aider features (repository map, git, lint and test): https://aider.chat/docs/repomap.html, https://aider.chat/docs/git.html, https://aider.chat/docs/usage/lint-test.html
- OpenHands features (Agent Canvas, backends, automations, ACP agents): https://github.com/OpenHands/OpenHands#readme
- CrewAI Crews and Flows: https://github.com/crewAIInc/crewAI#readme
- LangGraph features (durable execution, human-in-the-loop, memory): https://docs.langchain.com/oss/python/langgraph/durable-execution, https://docs.langchain.com/oss/python/langgraph/interrupts, https://docs.langchain.com/oss/python/langgraph/memory
- Khoj features: https://github.com/khoj-ai/khoj#overview
- Obsidian Copilot commands and Quick Ask: https://github.com/logancyang/obsidian-copilot/blob/master/docs/custom-commands.md
- MCP reference and archived servers: https://github.com/modelcontextprotocol/servers#-reference-servers

**Web search**
- Tavily MCP (license, launch, remote address): https://github.com/tavily-ai/tavily-mcp
- Tavily pricing (1,000 free credits, no card, $0.008 per credit): https://www.tavily.com/pricing
- Tavily credit costs: https://docs.tavily.com/documentation/api-credits
- Tavily rate limits: https://docs.tavily.com/documentation/rate-limits
- Brave Search MCP: https://github.com/brave/brave-search-mcp-server
- Brave Search API pricing: https://brave.com/search/api/
- Exa MCP: https://github.com/exa-labs/exa-mcp-server

**QGIS MCP and Meshy**
- QGIS MCP (jjsantos01; no LICENSE file in the repository tree): https://github.com/jjsantos01/qgis_mcp
- QGIS MCP (nkarasiak; GPL-2.0, QGIS 3.28 to 4.x): https://github.com/nkarasiak/qgis-mcp
- Meshy MCP server (hosted and local, tools, plans): https://github.com/meshy-dev/meshy-mcp-server
- Meshy API pricing: https://docs.meshy.ai/en/api/pricing
