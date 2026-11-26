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
export function gateFor(action, seatName = "An AI") {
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
      return { kind: "push", title: `Send the project off this PC? (${action.command})`, detail: `${seatName} asks to run this git command, which sends files to another computer. Only approve it if you meant to share or back up this project.` };
    }
    if (isInstall(cmd)) {
      return { kind: "install", title: `Install something? (${action.command})`, detail: `${seatName} asks to install software into this project. It downloads code from the internet and runs it on this PC. Only approve it if you trust what's being installed.` };
    }
    return { kind: "run", title: `Run ${action.command}?`, detail: `${seatName} asks to run this in the project folder. It can read and change the project's files, and stops after 3 minutes.` };
  }
  return null; // writes: checkpointed and undoable
}

/** The approval card for a GitHub push started by the person (the Push button). */
export function pushGate(remote) {
  return { kind: "push", title: `Push this project to ${remote}?`, detail: "Every file in the project folder is sent to GitHub. Check that nothing private (keys, passwords, personal data) is in the folder first." };
}
