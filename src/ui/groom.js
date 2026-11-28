// groom.js – free Brain clean-up suggestions while Roundtable sits idle (opt-in).
//
// Off by default. When on: once a day, after 2 quiet minutes (no typing or clicks),
// a model ON THIS PC (Ollama) reads the notes and suggests merges, archives and
// fixes. Its suggestions go to the Brain's review queue; nothing changes until
// you approve. It never uses a cloud or paid model (owner rule: the app never
// spends your AI money on its own). If you start using the app, it stops.

import { state, saveSettings, usableModels } from "../state.js";
import { send } from "../lib/providers/index.js";
import { readAllNotes, proposeChange } from "../lib/brain/store.js";
import { helperSystem, takeTidy, tidyRequest } from "../lib/brain/helper.js";
import { listProjects } from "../lib/workspace/projects.js";

const QUIET_MS = 2 * 60 * 1000;
let timer = 0;
let running = null; // AbortController while a clean-up runs

/** Pure: should a clean-up run now? */
export function groomDue({ on, lastDay, today, hasLocal }) {
  return Boolean(on && hasLocal && lastDay !== today);
}

const todayText = () => new Date().toLocaleDateString("en-CA"); // local date, YYYY-MM-DD
const localModel = () => usableModels().find((m) => m.kind === "local")?.id ?? null;

function onActivity() {
  running?.abort(); // the person is back: stop and let them have the PC
  clearTimeout(timer);
  timer = setTimeout(maybeGroom, QUIET_MS);
}

async function maybeGroom() {
  const model = localModel();
  if (!groomDue({ on: state.settings.brainGroomLocal, lastDay: state.settings.brainGroomDay, today: todayText(), hasLocal: Boolean(model) })) return;
  if (state.streaming) return; // an answer is being written
  running = new AbortController();
  try {
    const projects = await listProjects().catch(() => []);
    const question = tidyRequest(projects.map((p) => ({ name: p.name, status: p.status, modified: p.modified ? new Date(p.modified * 1000).toLocaleDateString() : "unknown" })));
    const { files, blocked } = await readAllNotes();
    if (!files.length) return;
    const { system } = helperSystem({ files, question, blocked });
    const res = await send({ modelId: model, system, messages: [{ role: "user", content: question }], kind: "chat", signal: running.signal, category: "brain-groom" });
    for (const c of takeTidy(res.text).changes) {
      await proposeChange({ file: c.file, action: c.action, text: c.text, seat: "Clean-up (on this PC)", modelId: model, from: "Idle clean-up", why: "Suggested while Roundtable was idle" });
    }
    await saveSettings({ brainGroomDay: todayText() });
  } catch {
    /* stopped because you came back, or the local model wasn't available: try again another time */
  } finally {
    running = null;
  }
}

/** Start listening for quiet time (cheap: one timer, reset on input). */
export function initGroom() {
  for (const ev of ["pointerdown", "keydown", "wheel"]) window.addEventListener(ev, onActivity, { passive: true, capture: true });
  onActivity();
}
