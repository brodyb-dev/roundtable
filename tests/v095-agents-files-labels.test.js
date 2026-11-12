// Tests for three v0.95 items: more text file types, a model per agent, and real model names.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TEXT_EXTENSIONS,
  NOT_YET_TYPES,
  DOCUMENT_TYPES,
  MAX_DOCUMENT_BYTES,
  MAX_TEXT_TOTAL_BYTES,
  documentTextCheck,
  ACCEPT_ATTRIBUTE,
  IMAGE_TYPES,
  MAX_FILE_BYTES,
  extensionOf,
  isTextFileName,
  looksBinary,
  fileKind,
  checkDroppedFile,
  sortFiles,
} from "../src/lib/files.js";
import { agentModelId, agentModelChoices, DEFAULT_PERSONAS } from "../src/lib/personas.js";
import { CLI_MODELS, parseCliLine, cleanReportedModel, subscriptionModelId, parseSubscriptionModelId, reportedLabel } from "../src/lib/providers/cli.js";
import { CLOUD_MODELS, findModel, modelLabel, answerLabel, subscriptionModels } from "../src/lib/providers/index.js";
import { priceFor, costFor } from "../src/lib/pricing.js";

// ---------- Read more file types ----------

test("code and data files that are plain text count as text files", () => {
  const names = ["data.json", "script.py", "app.js", "types.ts", "page.html", "style.css", "feed.xml", "roads.geojson", "run.log", "a.yaml", "b.yml", "q.sql", "s.ini", "c.toml", "go.sh", "setup.ps1", "Main.java", "model.r"];
  for (const name of names) assert.equal(fileKind({ name }), "text", name);
  // The file ending decides, in any letter case; the old three still work.
  assert.equal(fileKind({ name: "ANALYSIS.R" }), "text");
  assert.equal(fileKind({ name: "Notes.TXT" }), "text");
  assert.equal(fileKind({ name: "table.csv" }), "text");
  assert.deepEqual(checkDroppedFile({ name: "roads.geojson", size: 1000 }), { ok: true, kind: "text" });
});

test("only the ending counts, and risky or unknown files are still refused", () => {
  assert.equal(extensionOf("archive.tar.GZ"), ".gz");
  assert.equal(extensionOf("README"), "");
  assert.equal(isTextFileName("notes.py.exe"), false); // ".py" in the middle doesn't count
  assert.equal(isTextFileName("letter"), false); // a name that merely ends in "r" is not ".r"
  assert.equal(isTextFileName(undefined), false);
  assert.equal(fileKind({ name: "secrets.env" }), "unsupported"); // usually holds passwords
  assert.equal(fileKind({ name: "logo.svg" }), "unsupported"); // can hold scripts
  assert.equal(fileKind({ name: "setup.exe" }), "unsupported");
  assert.match(checkDroppedFile({ name: "setup.exe", size: 10 }).message, /^setup\.exe can't be added\. Text files .* code and data files such as \.json, \.py and \.html\.$/);
});

test("PDF and Word (.docx) are documents; Excel and old .doc still get a plain 'not supported yet' message", () => {
  assert.deepEqual(checkDroppedFile({ name: "report.pdf", size: 10 }), { ok: true, kind: "document" });
  assert.deepEqual(checkDroppedFile({ name: "Letter.DOCX", size: 10 }), { ok: true, kind: "document" });
  const big = checkDroppedFile({ name: "scan.pdf", size: MAX_DOCUMENT_BYTES + 1 });
  assert.equal(big.ok, false);
  assert.match(big.message, /scan\.pdf is too big .*25 MB/);
  assert.match(checkDroppedFile({ name: "budget.xlsx", size: 10 }).message, /Excel files aren't supported yet/);
  assert.match(checkDroppedFile({ name: "old.doc", size: 10 }).message, /Old Word \(\.doc\) files aren't supported yet/);
  // None of the "not yet" types may slip into the text or document lists by mistake.
  for (const ext of Object.keys(NOT_YET_TYPES)) {
    assert.equal(TEXT_EXTENSIONS.includes(ext), false, ext);
    assert.equal(ext in DOCUMENT_TYPES, false, ext);
  }
});

test("documents count toward the 4-file limit; their text size is checked after reading", () => {
  const sorted = sortFiles([{ name: "big.pdf", size: 20 * 1024 * 1024 }, { name: "a.txt", size: 10 }]);
  assert.deepEqual(sorted.texts.map((f) => f.name), ["big.pdf", "a.txt"]); // a 20 MB PDF isn't 20 MB of text
  const five = sortFiles(["a.pdf", "b.docx", "c.txt", "d.md", "e.pdf"].map((name) => ({ name, size: 10 })));
  assert.equal(five.texts.length, 4);
  assert.match(five.messages[0], /e\.pdf wasn't added/);
});

test("documentTextCheck: scanned PDFs, too much text, and the summary line", () => {
  const scan = documentTextCheck({ name: "scan.pdf", text: "  \n ", pages: 3, kind: "PDF" });
  assert.equal(scan.ok, false);
  assert.match(scan.message, /this PDF is pictures only/);
  assert.equal(documentTextCheck({ name: "empty.docx", text: "", kind: "Word" }).message, "empty.docx has no text in it.");
  const ok = documentTextCheck({ name: "r.pdf", text: "one two three four", pages: 1, kind: "PDF" });
  assert.deepEqual(ok, { ok: true, summary: "1 page · 4 words · about 5 tokens" });
  assert.equal(documentTextCheck({ name: "w.docx", text: "hi", kind: "Word" }).summary, "1 word · about 1 token");
  const full = documentTextCheck({ name: "long.pdf", text: "x", pages: 1, kind: "PDF" }, MAX_TEXT_TOTAL_BYTES);
  assert.equal(full.ok, false);
  assert.match(full.message, /too much text/);
});

test("the size limits are unchanged for the new file types", () => {
  assert.equal(MAX_FILE_BYTES, 200 * 1024);
  const big = checkDroppedFile({ name: "big.json", size: 300 * 1024 });
  assert.equal(big.ok, false);
  assert.match(big.message, /big\.json is too big .*200 KB/);
  // Still at most 4 text files per message, whatever their type.
  const many = ["a.py", "b.json", "c.sql", "d.html", "e.css"].map((name) => ({ name, size: 10 }));
  const sorted = sortFiles(many);
  assert.deepEqual(sorted.texts.map((f) => f.name), ["a.py", "b.json", "c.sql", "d.html"]);
  assert.match(sorted.messages[0], /e\.css wasn't added/);
});

test("the file window's accept list is built from the same lists as the rules", () => {
  const accepted = ACCEPT_ATTRIBUTE.split(",");
  assert.deepEqual(accepted, [...TEXT_EXTENSIONS, ...Object.keys(DOCUMENT_TYPES), ...Object.keys(IMAGE_TYPES)]);
  assert.equal(new Set(accepted).size, accepted.length); // no repeats
  for (const ext of accepted) assert.match(ext, /^\.[a-z0-9]+$/);
  assert.equal(accepted.includes(".pdf"), true);
  assert.equal(accepted.includes(".svg"), false);
});

test("looksBinary spots files that aren't really text", () => {
  assert.equal(looksBinary("print('hello')\n"), false);
  assert.equal(looksBinary(""), false);
  assert.equal(looksBinary(undefined), false);
  assert.equal(looksBinary("G@\u0000\u0010video bytes"), true);
});

// ---------- A model for each agent ----------

const usable = [
  { id: "ollama:qwen3:4b", label: "Qwen3 4B", kind: "local" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", kind: "cloud" },
];

test("agentModelId: the agent's model, only if it can be used right now", () => {
  assert.equal(agentModelId({ id: "a", modelId: "claude-opus-5-5" }, usable), "claude-opus-5-5");
  // No model of its own = "whatever's selected in the chat" (null: leave the chat alone).
  assert.equal(agentModelId({ id: "a" }, usable), null);
  assert.equal(agentModelId({ id: "a", modelId: "" }, usable), null);
  assert.equal(agentModelId({ id: "a", modelId: null }, usable), null);
  // The model was removed, its key deleted, or private mode is on: keep the current model, no error.
  assert.equal(agentModelId({ id: "a", modelId: "deepseek-chat" }, usable), null);
  assert.equal(agentModelId({ id: "a", modelId: "claude-opus-5-5" }, []), null);
  assert.equal(agentModelId({ id: "a", modelId: "claude-opus-5-5" }, undefined), null);
  // "No agent" picked in the chat box.
  assert.equal(agentModelId(undefined, usable), null);
  assert.equal(agentModelId(null, usable), null);
});

test("agents saved before the Model picker keep working unchanged", () => {
  for (const agent of DEFAULT_PERSONAS) {
    assert.equal("modelId" in agent, false, agent.id);
    assert.equal(agentModelId(agent, usable), null);
  }
});

test("agentModelChoices: usable models, plus the saved one if it has gone missing", () => {
  assert.deepEqual(agentModelChoices({ id: "a" }, usable), [
    { id: "ollama:qwen3:4b", label: "Qwen3 4B", kind: "local" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", kind: "cloud" },
  ]);
  assert.equal(agentModelChoices({ id: "a", modelId: "claude-opus-5-5" }, usable).length, 2); // already listed: not repeated
  const withMissing = agentModelChoices({ id: "a", modelId: "deepseek-chat" }, usable, () => "DeepSeek Chat");
  assert.deepEqual(withMissing.at(-1), { id: "deepseek-chat", label: "DeepSeek Chat (not available right now)", kind: "missing", missing: true });
  assert.deepEqual(agentModelChoices(null, undefined), []);
});

// ---------- Always show the real model name ----------

test("every built-in cloud model is named by its real model, with a plain-English note", () => {
  for (const m of CLOUD_MODELS) {
    assert.ok(m.label.length > 0 && m.description.length > 0, m.id);
    assert.equal(modelLabel(m.id), m.label);
  }
  assert.equal(modelLabel("claude-opus-5-5"), "Claude Opus 5.5");
  assert.match(findModel("claude-opus-5-5").description, /Smartest, slower, costs more/);
  // "DeepSeek" alone doesn't say which model; the label and note now do.
  assert.equal(modelLabel("deepseek-chat"), "DeepSeek V4.1 Flash");
  assert.match(findModel("deepseek-chat").description, /deepseek-flash/);
});

test("subscription apps never name a model before the app reports one", () => {
  assert.equal(modelLabel("sub:claude-code"), "Claude (your plan)");
  assert.equal(modelLabel("sub:codex"), "ChatGPT (your plan)");
  assert.equal(modelLabel("sub:gemini"), "Gemini (your Google account)");
  for (const m of CLI_MODELS) {
    assert.match(m.description, /chooses the model itself/, m.id);
    // No model name appears in the label or the note until one is reported.
    assert.doesNotMatch(`${m.label} ${m.description}`, /opus|sonnet|haiku|gpt-|gemini-\d/i, m.id);
  }
});

test("parseCliLine picks up the model the app reports", () => {
  assert.deepEqual(parseCliLine('{"type":"system","subtype":"init","model":"claude-opus-5-5"}'), { model: "claude-opus-5-5" });
  assert.deepEqual(parseCliLine('{"type":"assistant","message":{"model":"claude-sonnet-5-5","content":[]}}'), { model: "claude-sonnet-5-5" });
  assert.deepEqual(parseCliLine('{"type":"assistant","message":{}}'), {}); // no model named: nothing to show
  assert.deepEqual(parseCliLine('{"type":"init","session_id":"x","model":"some-model-1"}'), { model: "some-model-1" });
  assert.deepEqual(parseCliLine('{"type":"init","session_id":"x"}'), {});
});

test("cleanReportedModel keeps real-looking names and drops everything else", () => {
  assert.equal(cleanReportedModel(" claude-opus-5-5-20260101 "), "claude-opus-5-5-20260101");
  assert.equal(cleanReportedModel("claude-opus-5-5[1m]"), "claude-opus-5-5[1m]");
  for (const bad of [undefined, null, 42, "", "   ", "auto", "Default", "<synthetic>", "two words", "a@b", "x".repeat(81)]) {
    assert.equal(cleanReportedModel(bad), null, String(bad));
  }
});

test("reportedLabel: a friendly name for known models, the exact reported name otherwise", () => {
  const claudeApp = CLI_MODELS.find((m) => m.id === "sub:claude-code");
  const geminiApp = CLI_MODELS.find((m) => m.id === "sub:gemini");
  assert.equal(reportedLabel(claudeApp, "claude-opus-5-5", CLOUD_MODELS), "Claude Opus 5.5 (your plan)");
  assert.equal(reportedLabel(claudeApp, "claude-haiku-5-5-20260101", CLOUD_MODELS), "Claude Haiku 5.5 (your plan)"); // dated name
  assert.equal(reportedLabel(claudeApp, "claude-sonnet-5-5[1m]", CLOUD_MODELS), "Claude Sonnet 5.5 (your plan)");
  // A model Roundtable has no friendly name for is shown as reported, never "rounded" to a known one.
  assert.equal(reportedLabel(claudeApp, "claude-opus-9", CLOUD_MODELS), "claude-opus-9 (your plan)");
  assert.equal(reportedLabel(geminiApp, "some-model-1", CLOUD_MODELS), "some-model-1 (your Google account)");
  // Nothing (usable) reported: the plain label stays.
  assert.equal(reportedLabel(claudeApp, undefined, CLOUD_MODELS), "Claude (your plan)");
  assert.equal(reportedLabel(claudeApp, "<synthetic>", CLOUD_MODELS), "Claude (your plan)");
});

test("an id with a reported model is found, labeled, and still free on the plan", () => {
  const id = subscriptionModelId("sub:claude-code", "claude-opus-5-5");
  assert.equal(id, "sub:claude-code@claude-opus-5-5");
  assert.deepEqual(parseSubscriptionModelId(id), { baseId: "sub:claude-code", reported: "claude-opus-5-5" });
  assert.equal(subscriptionModelId("sub:claude-code", "auto"), "sub:claude-code"); // nothing usable reported
  assert.equal(parseSubscriptionModelId("sub:claude-code"), null);
  assert.equal(parseSubscriptionModelId("claude-opus-5-5"), null);
  assert.equal(parseSubscriptionModelId(null), null);

  const model = findModel(id);
  assert.equal(model.label, "Claude Opus 5.5 (your plan)");
  assert.equal(model.subscription, true);
  assert.equal(model.kind, "cloud");
  assert.equal(model.app, "Claude Code");
  assert.equal(modelLabel(id), "Claude Opus 5.5 (your plan)");
  assert.equal(findModel("sub:not-an-app@claude-opus-5-5"), null);
  assert.equal(modelLabel("sub:not-an-app@claude-opus-5-5"), "sub:not-an-app@claude-opus-5-5");
  // It must never be priced like the paid API model of the same name.
  assert.equal(priceFor(id).subscription, true);
  assert.equal(costFor(id, 1000, 1000), 0);
});

test("answerLabel names the model that really answered", () => {
  assert.equal(answerLabel({ modelId: "sub:claude-code", servedBy: "sub:claude-code", reportedModel: "claude-opus-5-5" }), "Claude Opus 5.5 (your plan)");
  assert.equal(answerLabel({ modelId: "sub:claude-code", servedBy: "sub:claude-code" }), "Claude (your plan)"); // nothing reported
  assert.equal(answerLabel({ modelId: "claude-opus-5-5", servedBy: "claude-sonnet-5-5" }), "Claude Sonnet 5.5"); // a backup model
  assert.equal(answerLabel({ modelId: "deepseek-chat" }), "DeepSeek V4.1 Flash"); // older saved answers have no servedBy
  assert.equal(answerLabel({}), undefined);
});

test("the picker note says which model an app last answered with, once it has", () => {
  const settings = { subscriptions: { "claude-code": true, codex: true } };
  const found = ["claude-code", "codex"];
  const before = subscriptionModels(settings, found, {});
  assert.doesNotMatch(before[0].description, /last answer/);
  const after = subscriptionModels(settings, found, { "claude-code": "claude-opus-5-5" });
  assert.match(after[0].description, /Its last answer came from Claude Opus 5\.5\.$/);
  assert.equal(after[0].label, "Claude (your plan)"); // the label itself doesn't promise a model for the next answer
  assert.doesNotMatch(after[1].description, /last answer/); // Codex reported nothing
});
