// workspace/gates.js – which actions wait for the person's Approve click, and
// what the approval card says. Pure, so every gate type is tested.
//
// Writing a file needs no click: a checkpoint is taken first, so "Undo last
// change" brings the old file back. These always ask:
//   - deleting a file
//   - running a command, and installing anything (said so plainly)
//   - anything that leaves this PC (a git push)
//   - spending past the run's limit (handled by costGuard.js)
//   - a tool that starts, heats or moves a 3D printer (printGate below): every time,
//     never "always allow"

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

// ---------- 3D printers (physical safety) ----------
// A printer connected as a tool server (OctoPrint, Moonraker/Klipper...) can heat to over
// 200 degrees C and move on its own. Any tool use that starts, heats or moves it asks the
// person EVERY time: never "always allow", never skipped by Autopilot.

/** Words in a tool's name that mean it starts, heats or moves a printer. */
const PRINTER_ACTION_WORDS = ["start", "resume", "heat", "preheat", "temperature", "temp", "home", "homing", "move", "jog", "extrude", "retract", "power", "macro", "rpc", "raw"];
/** Sending printer instructions directly ("send_gcode", "run_command"): any instruction can heat or move it. */
const PASS_THROUGH = ["gcode", "command", "commands", "script"];
const PASS_VERBS = ["send", "run", "execute", "exec", "call"];
/** A first word that only reads something ("get_temperature" asks nothing). */
const READ_ONLY_FIRST = ["get", "list", "read", "inspect", "check", "query", "fetch", "show", "describe", "find", "search", "camera"];
/** With "print" first, these words mean it only reports ("print_status"). */
const PRINT_REPORT_WORDS = ["status", "progress", "info", "list", "history", "record", "state"];
/** Details (arguments) that start or power a printer as part of another tool ("upload_gcode" with print: true). */
const START_ARGS = ["print", "start", "startprint", "autostart", "printafterupload", "poweron", "power"];

/** Words that show a tool server is about 3D printers. */
const PRINTER_HINT = /print|octo|klipper|moonraker|bambu|prusa|creality|duet|repetier|marlin|3d|nozzle|extruder|filament|g-?code/i;

/** "set_printerTemperature" or "octoprint.start-print" -> ["set", "printer", "temperature"] / ["start", "print"]. */
export function toolWords(name) {
  const tool = String(name ?? "").split(".").pop(); // "server.tool": only the tool's own name
  return tool
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** True for a tool-use detail that switches printing or power on ({ print: true }, { power_on: "yes" }). */
const startsSomething = (args) =>
  Object.entries(args && typeof args === "object" ? args : {}).some(([k, v]) => START_ARGS.includes(k.toLowerCase().replace(/[^a-z]/g, "")) && v !== false && v !== 0 && v !== null && v !== "" && !/^(false|no|off|0)$/i.test(String(v)));

/**
 * Pure: the physical-safety card for a tool use, or null when it doesn't start, heat or move a
 * printer. When a card comes back, the person is asked every time ("Always allow" isn't offered
 * and an earlier "always" doesn't count). Deliberately cautious: when unsure, it asks.
 * @param {string} toolName  "server.tool" or "tool" ("start_print", "set_printer_temperature")
 * @param {object} [args]  the details the AI sent
 * @param {string} [who]  who asks ("DeepSeek")
 * @param {string} [about]  the server's name, program or address and the tool's description, so a
 *   tool of a server that has nothing to do with printers ("start_timer" in a notes app) doesn't
 *   get the printer card. Left empty, every matching tool gets the card (the cautious choice).
 * @returns {null | { kind: "print", title: string, detail: string, always: false }}
 */
export function printGate(toolName, args = {}, who = "An AI", about = "") {
  if (about && !PRINTER_HINT.test(about)) return null;
  const words = toolWords(toolName);
  const first = words[0] ?? "";
  const byName =
    !READ_ONLY_FIRST.includes(first) &&
    (words.some((w) => PRINTER_ACTION_WORDS.includes(w)) ||
      (words.some((w) => PASS_THROUGH.includes(w)) && words.some((w) => PASS_VERBS.includes(w))) ||
      (first === "print" && !words.some((w) => PRINT_REPORT_WORDS.includes(w))));
  if (!byName && !startsSomething(args)) return null;
  return {
    kind: "print",
    title: `Let it control the 3D printer? (${String(toolName ?? "")})`,
    detail: `${who} asks to start, heat or move a 3D printer. Before you allow it: check the print bed is clear and the right filament is loaded, and stay near the printer. The nozzle and bed get hot enough to burn, and the printer moves on its own. Roundtable asks every time for this, even with Autopilot on.`,
    always: false,
  };
}
