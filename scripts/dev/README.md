# Dev check scripts (from the 2026-11-30 audit session)

Hand-run helpers, not part of the app or `npm test`. Run from A:/roundtable with Node.

| Script | What it does |
|---|---|
| shots.mjs | Screenshots of the office and Brain annex with a seeded project (vite dev + headless Edge CDP). `node --experimental-websocket scripts/dev/shots.mjs <prefix>`. Edit its output folder before use. |
| ollama-live.mjs | Free live proof that Ollama reads a long prompt only when `num_ctx` is sent (needs Ollama + qwen3:8b). |
| coachlive.mjs | Free live check of the "Explain this failure" coach prompt on a local model. |
| gatecheck.mjs | Runs the free syntax gate over every .js/.json/.html/.scad file to look for false alarms. |
| pg.mjs | Lists which printer tool names the print safety check asks about. |

Screenshots from that session (before / after the office and annex work): `docs/screenshots/2026-11-30/`.
