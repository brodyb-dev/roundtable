# Roundtable

> **Ask once. See what every AI thinks. Spot where they disagree.**
> Free, private, and runs on your own computer.

<!-- TODO (v1.0): add a screenshot or GIF here -->

**Version 0.9: ready for testing.** Everything planned for 1.0 is built. It's being tested with real AI services before it's shared more widely.

Roundtable is a simple desktop app for chatting with several AI models in one place: cloud models like Claude and DeepSeek, and free local models through [Ollama](https://ollama.com). Instead of trusting one AI's answer, you can put them side by side.

It's built for people who are new to AI, and it runs well on modest computers.

---

## Why not just use ChatGPT in a browser?

| In a browser tab | In Roundtable |
|---|---|
| One AI's opinion | Several AIs answer the same question side by side |
| You can't tell when it's wrong | A "Where do they disagree?" check flags answers worth double-checking |
| Needs an account | Local models work with no sign-up |
| Your chats go to a company's servers | Private mode: nothing leaves your computer |
| A monthly subscription per service | Pay only for what you use with your own API keys, or use free local models |

---

## Features

**Available now** (tested with local Ollama models)
- 💬 **Chat** with saved history, search, rename, export as Markdown, and a **Trash** (Undo right away, Restore later; items are deleted for good after 30 days)
- 🆚 **Side-by-side compare**: one prompt, 2 to 6 answers, with time and a Local/Cloud label under each. Pick the best answer per category (Best overall, Most accurate, Clearest...), add a model to a finished comparison, combine every answer into one, or hand them to a Roundtable discussion. Finished comparisons are saved in the sidebar with a "Compare" tag
- 🙈 **Blind taste test**: 2 to 6 answers labeled A, B, C...; vote (or rank 🥇🥈🥉 with 3 or more), then see which model was which. The scoreboard gives 5/3/1 points and shows points per round
- 🔍 **Where do they disagree?**: a summary of what the models agree on and where they differ
- 🔒 **Private mode**: local models only, clearly marked
- 🧭 **Setup wizard**: checks for Ollama and suggests a model that fits your computer's memory
- 🧩 **Personas**: saved roles like "GIS Analyst," "Editor," or "Explain like I'm new"
- 📎 **Files as cards**: add up to 4 files per message: text (.txt, .md, .csv), code and data files (.json, .py, .html, .sql and about 40 more types, 200 KB each), and **PDF and Word (.docx)** files up to 25 MB, whose text is read on your PC (500 KB of text per message together) with the paperclip, drag-and-drop or paste. Each shows as a card with its name and size; click the card to read the file. Every AI gets the file's text, and it works in Compare and Blind test too (sending files to the subscription apps is unit-tested; needs owner test with a real subscription)
- 🖼️ **Your pictures**: attach up to 4 pictures (.png, .jpg, .gif, .webp, up to 10 MB and 40 megapixels each) with the paperclip, drag-and-drop or Ctrl+V. They're shrunk first and, in the desktop app, saved as separate files in Roundtable's data folder. Click one (or press Enter on it) for a bigger view. Claude and Ollama vision models (like `llava` or `gemma3`) get the pictures. Add an AI services get them too; if one refuses, it's asked again with your text only, and Roundtable remembers that until you restart it. DeepSeek and the subscription apps get your text only, and the answer says so
- 💲 **Running cost tracker**: the top bar cycles through this month's spend per AI and the total, updated after every answer (it pauses when you point at it; click it for the Usage page)
- 📊 **Usage page**: a short summary first, the full tables behind "More data", "Save all usage as CSV", and a "Your plans" section (plan limits when Claude Code reports them, plus what Roundtable itself sent this week)
- 🙂 **Plain-English errors** with a button for the next step ("Ollama isn't running" > Start Ollama, "Too much to send" > Start a new chat). Recognizing each cloud service's "too long" or "too large" error text is unit-tested; needs owner test with a real key
- ⌨️ **Keyboard shortcuts** (Ctrl+/ lists them) and a collapsible sidebar

**Brought over from AI Hub v0.2 (being tested)**
- 🗂️ **History**: search every chat (questions and answers), reopen one, or save it as .md or .txt
- 📝 **Notes**: write down what each AI is good or bad at
- 🔖 **Saved prompts**: the bookmark next to the message box keeps questions you ask often
- 🌗 **Light and dark mode**, or match your computer, plus a text-size setting (Settings > Appearance)
- 🎟️ **Use your subscription** (Settings > Subscriptions, off by default): Claude Pro/Max through Claude Code, ChatGPT Plus/Pro through Codex, or a Google account through Gemini CLI. You install the official app and sign in to it yourself; Roundtable never handles your login. Answers show "Your plan (no extra cost)". This is for personal use on your own PC, and each company's terms apply.
- 🏷️ **@mentions**: type `@claude @software-engineer write the script @deepseek @researcher find sources` and each AI answers its own part, using that agent
- ➕ **Add an AI**: Claude, ChatGPT, Gemini and DeepSeek come first, each with "Which way should I connect?" (your plan, an API key, or a free tier). Each service shows 3–4 recommended models (Smartest, Balanced, Fast and cheap, Small) with a price hint, and hides models that aren't for chatting unless you ask. Below that, the long list from AI Hub. Subscriptions (Claude Code, Codex, Gemini CLI), free tiers (Gemini, Groq, OpenRouter, Mistral), pay per question (Claude, ChatGPT, Grok, Perplexity, DeepSeek), and on this PC (Ollama, LM Studio, Jan), plus more services (Together AI, Fireworks, DeepInfra, Cerebras, Hugging Face, NVIDIA, Cohere, Kimi, Qwen). Ollama Cloud models work after signing in with your Ollama account. Each service's model list comes live from the service, with a "Small models only" filter so local AIs get fair matches
- ✅ **Reviews**: Accept, Accept w/ rework (send a comment, get a v2), or Reject on every answer; Usage shows approval per AI and highlights
- 🔁 **Discuss / Combine** (from Compare, "Discuss these answers"): pick the AIs and their speaking order (or random), 1–5 rounds; they take turns, each reading your question and every answer so far. Or have one AI combine every answer into a final one. The estimated cost is shown before anything is sent. Each discussion is saved as a file in Documents\Roundtable\Discussions
- 🧑‍💼 **Agents** (was Personas): Software engineer, Research Agent, Code reviewer, Proofreader and more, from AI Hub v0.2. Each agent can have its own model. The **Agents** link in the sidebar opens them as cards, each with an Active switch, its model and its instructions
- 👥 **Team tab (Agent desk, new in v0.99, Team workspace in v0.99.5, Team board in v0.99.6, being tested)**: open **Team** (or pick **Team (Manager plans it)** in Chat). The Manager agent plans which agents and AIs handle your task, and why; you see the plan with a Focus per agent and a cost row per call, edit it if you like, and press **Run team**. Pull agents in and give steps other models from the **Models & agents** column (click or drag). Turn on the **Reviewer check** to have the Reviewer agree with the plan or suggest a revised one first. The **Board** shows the Manager and a card per agent, linked by arrows, with each card's status and live activity (or switch to **List**). Cards start compact (name, model, status and a one-line preview) and open with a click; the arrow into the agent that's working is blue, the rest grey. Give each agent its own portrait and color, or create a **New Agent**, from the **Agents** tab on the right. A reviewing step can send one earlier step back for changes once; that possible extra call is in the cost before you run. Each agent works in turn with a live status line ("Manager is calling DeepSeek V4.1 Flash to be the Research Agent..."), and you can open any line to read what that agent wrote. Then the Manager writes the final answer. Stop keeps what's done, a failed step can be retried, and every call shows up on the Usage page. You can also **Preview a plan** on the Agents page before running it. Presets: Manager, Research Agent, Reviewer Agent, Career Coach and Code & GIS Architect
- 🏷️ **Real model names everywhere**, e.g. "Claude Opus 5.5 (your plan)" when the subscription app reports which model answered
- 💭 **Show thinking** on chat answers, Compare columns and discussion turns (hidden in Blind test until you vote)
- 💾 **Where models are stored**: put Ollama's models on a bigger drive (Settings > Models, or the setup wizard)

**Built, waiting on a test with a real API key or vision model**
- ☁️ **Connect Claude or DeepSeek** with a guided "Connect" button (sign in, create a key, paste it; Roundtable checks it before saving)
- 💲 Whether the cost tracker's numbers match each service's own bill
- 🖼️ Pictures sent to a real vision model (Claude, or an Ollama model like `gemma3`)

---

## Install (Windows)

1. Until v1.0 there's no download page: the installer is `src-tauri\target\release\bundle\nsis\Roundtable_0.9.0_x64-setup.exe` after building (see [Develop](#develop)). Copy it to the PC and double-click it. Windows may warn that the app is from an unknown publisher (it isn't code-signed yet): click **More info**, then **Run anyway**.
2. *(Optional, for free AI on your PC)* Install [Ollama](https://ollama.com/download).
3. Open Roundtable from the Start menu. The setup wizard asks how you'd like to use AI and helps you pick a model that fits your computer.

The PC you install on doesn't need Node, Python or anything else. A GitHub release with a download comes with v1.0.

**Minimum computer:** 8 GB RAM for small local models; any PC for cloud-only use.

---

## Privacy

- API keys are stored **only on your computer** and are never sent anywhere except the AI provider you chose. They're saved as plain text in Roundtable's data folder on this PC (`%APPDATA%\com.brucietheg.roundtable\api-keys.json` on Windows), so don't share that folder.
- Chat history is saved locally, and so are the pictures you attach (in a `pictures` folder next to it). Deleting a chat deletes its pictures. There's no Roundtable server and no tracking.
- In private mode, nothing leaves your machine.
- Showing pictures from links (in your messages or in answers) loads them from that website, so the website can see your IP address. Turn it off in Settings > Privacy > "Show pictures from links".

---

## Built with

- [Tauri v2](https://v2.tauri.app): a small desktop app shell (Rust underneath, much lighter than Electron)
- [Vite](https://vite.dev) + plain JavaScript (no framework)
- Anthropic's official [Claude SDK](https://github.com/anthropics/anthropic-sdk-typescript) for Claude, and direct API calls for DeepSeek and Ollama

## Develop

You need [Node.js](https://nodejs.org) 20+. The desktop app also needs [Rust](https://www.rust-lang.org/tools/install) and, on Windows, the Microsoft C++ Build Tools ([Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)).

```bash
npm install        # install the JavaScript packages
npm run dev        # run in your browser at http://localhost:1420 (no Rust needed)
npm run tauri dev  # run as the desktop app
npm test           # run the tests
npm run tauri build  # build the Windows installers (src-tauri/target/release/bundle/)
```

In browser mode, settings and API keys are saved in the browser's localStorage. That's for testing only. The desktop app saves them in your app-data folder, never in this project folder.

## Contributing

Ideas and bug reports are welcome. Open an issue.

## License

[MIT](LICENSE) © 2026 BrucieTheG

---

Made by [BrucieTheG](https://github.com/BrucieTheG)
