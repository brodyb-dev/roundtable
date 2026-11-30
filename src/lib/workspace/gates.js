// workspace/gates.js – which actions wait for the person's Approve click, and
// what the approval card says. Pure, so every gate type is tested.
//
// Writing a file needs no click: a checkpoint is taken first, so "Undo last
// change" brings the old file back. These always ask:
//   - deleting a file
//   - running a command, and installing anything (said so plainly)
//   - anything that leaves this PC (a git push)
//   - spending past the run's limit (handled by costGuard.js)

import { isInstall, isPush } from "./actions.js";

/**
 * The approval card for one action, or null when it needs no click.
 * @param {{type: string, path?: string, command?: string, program?: string, args?: string[]}} action
 * @param {string} [seatName]  who asks ("Builder")
 * @returns {null | {kind: "delete"|"run"|"install"|"push", title: string, detail: string}}
 */
export function gateFor(action, seatName = "An AI", { askWrites = false } = {}) {
  // The project's "Ask before each file change" switch: every save waits for a click too.
  if (action.type === "write" && askWrites) {
    return { kind: "write", title: `Save ${action.path}?`, detail: `${seatName} wants to save this file. A checkpoint is taken first, so "Undo last change" can bring the old version back.` };
  }
  if (action.type === "delete") {
    return {
      kind: "delete",
      title: `Delete the file ${action.path}?`,
      detail: `${seatName} asks to delete it. A checkpoint is saved first, so "Undo last change" can bring it back.`,
    };
  }
  if (action.type === "run") {
    const cmd = { program: action.program, args: action.args ?? [] };
    if (isPush(cmd)) {
      return { kind: "push", title: `Connect to another computer? (${action.command})`, detail: `${seatName} asks to run this, which sends or fetches files over the internet. Only approve it if you meant to share, back up or download something.` };
    }
    if (isInstall(cmd)) {
      return { kind: "install", title: `Install something? (${action.command})`, detail: `${seatName} asks to install software. It downloads code from the internet and runs it on this PC with your permissions. Undo can't reverse an install. Only approve it if you trust what's being installed.` };
    }
    return { kind: "run", title: `Run ${action.command}?`, detail: `${seatName} asks to start this program. A program can change anything your Windows account can, not just this project, so only approve commands you understand. Roundtable saves a checkpoint of the project first (Undo can put the project's files back, but not changes made elsewhere). It stops after 3 minutes.` };
  }
  return null; // writes (unless the project asks first): checkpointed and undoable
}

/** The approval card for a GitHub push started by the person (the Push button). */
export function pushGate(remote) {
  return { kind: "push", title: `Push this project to ${remote}?`, detail: "Every file in the project folder is sent to GitHub. Check that nothing private (keys, passwords, personal data) is in the folder first." };
}
