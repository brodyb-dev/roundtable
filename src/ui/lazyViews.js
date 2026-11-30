// lazyViews.js – the Brain and Workspace pages load the first time they're needed,
// so starting Roundtable (on Home or a chat) doesn't spend memory on them.
// Other parts of the app call these small stand-ins instead of importing the pages.

import { brainLinks } from "./brainSaw.js";

let brainLoad = null;
let wsLoad = null;
let wsMod = null;

/** Load the Brain page (once). */
export function loadBrain() {
  brainLoad ??= import("./brainView.js")
    .then((m) => (m.initBrain(document.getElementById("view-brain")), m))
    .catch((err) => {
      brainLoad = null; // try again next time
      failed("Brain", err);
      throw err;
    });
  return brainLoad;
}

function failed(page, err) {
  import("./banner.js").then((b) => b.showMessage(`The ${page} page couldn't open (${err?.message ?? err}). Try again, or restart Roundtable.`));
}

/** Load the Workspace page (once). */
export function loadWorkspace() {
  wsLoad ??= import("./workspaceView.js")
    .then((m) => ((wsMod = m), m.initWorkspace(document.getElementById("view-workspace")), m))
    .catch((err) => {
      wsLoad = null;
      failed("Projects", err);
      throw err;
    });
  return wsLoad;
}

export const showInBrain = async (opts) => (await loadBrain()).showInBrain(opts);
export const openWorkspaceProject = async (...args) => (await loadWorkspace()).openWorkspaceProject(...args);
/** Open Projects with the New project form, that kind of project already picked (Home's starters). */
export const startNewProject = async (kindId) => (await loadWorkspace()).startNewProject(kindId);
/** The project open in the Workspace, or null (also null while the Workspace hasn't been opened). */
export const workspaceFolder = () => wsMod?.workspaceFolder() ?? null;

// "What it saw" chips under answers jump to the Brain.
brainLinks.show = showInBrain;
