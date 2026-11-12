# Idea picks

The ideas came from three files: the Claude docs (`README.md`, `ROADMAP.md`) and the two idea lists in this folder (`ollama-ideas.md`, `more-ideas.md`). These notes record which ones made it into the first build and why.

## Built: from the Claude roadmap (v0.1 to v0.4, plus most "Someday" items)
- Chat with a model dropdown, local history, dark single-accent theme
- Side-by-side compare (2–3 models), response time and a local/cloud label under each answer
- Blind taste test with voting and reveal, plus a scoreboard
- "Where do they disagree?" summary, made by a model the user chooses
- Private mode (local only) with a visible badge
- Running cost tracker
- First-run setup wizard (checks Ollama, suggests a model for your RAM), plain-English model descriptions, prompt starter buttons, friendly errors
- Someday items: personas, drop a text file into chat, export a comparison as markdown, keyboard shortcuts, collapsible sidebar

## Built as experiments (from the Ollama and MORE lists), each behind a toggle in Settings > Experiments
| Idea | Source | Why it's worth testing |
|---|---|---|
| **Answer cache**: same prompt, same model, same settings gives the saved answer instantly, at $0, with a "cached" tag and a "re-ask" button | "Smart Contextual Caching" | Saves money when friends repeat questions. Risk: stale answers, which is why there's a re-ask button. |
| **Symbol shortcuts**: start a message with `*` to repeat the last question, `#` to summarize this chat, `^` to flag a message, or `≡` to pin a key insight to the side panel | "Symbol-Driven Workflows" / "Custom Symbol Shortcuts" | Fast for power users. Risk: confusing for beginners, so it's off by default and has an on-screen cheat sheet. |
| **Token meter**: token counts and estimated cost under each answer, plus a tip when a prompt is very long | "Token Efficiency Dashboard" | Builds on the cost tracker. Shows people *why* something costs money. |
| **Key insights panel**: answers you pinned with `≡`, kept across chats | "Contextual Memory Lane" | A lighter version of the timeline idea. |

## Not built, and why
- **Real-time collaboration, Jira/GitHub sync, team task automation**: the audience is non-technical friends on low-end PCs. These need servers and accounts, which go against the "no server, no tracking" rule.
- **Embedded code editor (Monaco)**: heavy on old hardware and outside the app's core purpose (comparing answers).
- **UI that switches modes automatically while you type**: surprising for beginners, since the layout changing under you feels broken.
- **Drag-and-drop prompt builder and multi-step workflow builder**: the prompt starter buttons and personas cover most of the value with far less UI.
- **Multi-agent "Agent A debugs, Agent B explains"**: compare mode plus personas already gets close. Revisit after v1.0.
- **Images and PDFs in chat**: text files only for now. Small local models mostly can't read images.
