// Free live check: does Ollama read a ~3,500-token prompt in full when num_ctx is sent?
import { chatStream, contextSizeFor } from "file:///A:/roundtable/src/lib/providers/ollama.js";

const filler = Array.from({ length: 450 }, (_, i) => `Line ${i}: the river map shows bridges and roads near town.`).join("\n");
const system = "RULE: The secret word is PELICAN. When asked, answer with only the secret word.";
const messages = [
  { role: "system", content: system },
  { role: "user", content: `${filler}\n\nWhat is the secret word? Answer with one word.` },
];

for (const numCtx of [contextSizeFor(null), 0]) {
  const label = numCtx ? `num_ctx ${numCtx}` : "no num_ctx (Ollama default)";
  const r = await chatStream("qwen3:8b", messages, null, undefined, { think: false, keepAlive: "0", numCtx });
  console.log(`${label}: prompt tokens read = ${r.inputTokens}, answer = ${JSON.stringify(r.text.trim().slice(0, 60))}`);
}
