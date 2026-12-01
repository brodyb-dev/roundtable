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

/**
 * Words that ALWAYS mean "starts, heats or moves", wherever they are in the name. Checked first,
 * so a name that also reads something ("get_and_start_print", "status_then_heat") still asks.
 */
const ACTION_WORDS = ["start", "resume", "heat", "preheat", "home", "homing", "move", "jog", "extrude", "retract", "power", "macro", "rpc", "raw"];
/** Words that can mean an action or a report ("print_3mf" vs "print_progress", "set_temp" vs "get_temp"). */
const MAYBE_ACTION_WORDS = ["print", "temperature", "temp"];
/** With only a "maybe" word, these make the name clearly a report or a stop ("get_temperature", "cancel_print"). */
const REPORT_OR_STOP_WORDS = ["get", "list", "read", "inspect", "check", "query", "fetch", "show", "describe", "status", "progress", "info", "history", "record", "state", "cancel", "pause", "stop", "abort"];
/** Plain nouns a report name may also have ("counterpart_print_progress", "inspect_print_file"). Any other word means "not clearly a report". */
const NEUTRAL_WORDS = ["printer", "file", "files", "job", "jobs", "current", "bed", "nozzle", "tool", "extruder", "plate", "layer", "counterpart", "octoprint", "klipper", "moonraker", "bambu", "prusa", "3mf", "stl", "gcode"];
/** Sending printer instructions directly ("send_gcode", "run_command"): any instruction can heat or move it. */
const PASS_THROUGH = ["gcode", "command", "commands", "script"];
const PASS_VERBS = ["send", "run", "execute", "exec", "call"];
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
 * @param {string} [about]  the server's name, program or address and the tool's description. It only
 *   picks the wording (printer words, or a general "this may control a machine" card); it never
 *   lets a matching tool skip the question, because a printer server may not say it's one.
 * @returns {null | { kind: "print", title: string, detail: string, always: false }}
 */
export function printGate(toolName, args = {}, who = "An AI", about = "") {
  if (!isPrinterAction(toolName, args)) return null;
  const name = String(toolName ?? "");
  // The default (no description, or one that mentions printers) is the printer card.
  if (!about || PRINTER_HINT.test(about)) {
    return {
      kind: "print",
      title: `Let it control the 3D printer? (${name})`,
      detail: `${who} asks to start, heat or move a 3D printer. Before you allow it: check the print bed is clear and the right filament is loaded, and stay near the printer. The nozzle and bed get hot enough to burn, and the printer moves on its own. Roundtable asks every time for this, even with Autopilot on.`,
      always: false,
    };
  }
  return {
    kind: "print",
    title: `Let it start or move something? (${name})`,
    detail: `${who} asks to use a tool whose name says it starts, heats, moves or powers something. If this tool controls a machine (a 3D printer, a heater, a motor), check it's safe to start and stay near it. If it only changes files or data, it's fine to allow. Roundtable asks every time for tools like this.`,
    always: false,
  };
}

/**
 * Pure: does this tool use start, heat or move something? Cautious: when unsure, yes.
 *   1. An action word anywhere in the name ("start", "heat", "move"...): yes, whatever else it says.
 *   2. Sending raw instructions ("send_gcode", "run_command"): yes.
 *   3. A "maybe" word ("print", "temperature"): yes, unless the WHOLE name is clearly a report or a
 *      stop: it has a report/stop word and every other word is a plain noun
 *      ("counterpart_print_progress", "get_temperature", "cancel_print"; not "print_then_show_status").
 *   4. Details that switch printing or power on ({ print: true }, { power_on: true }): yes.
 */
export function isPrinterAction(toolName, args = {}) {
  const words = toolWords(toolName);
  const has = (list) => words.some((w) => list.includes(w));
  if (has(ACTION_WORDS)) return true;
  if (has(PASS_THROUGH) && has(PASS_VERBS)) return true;
  if (has(MAYBE_ACTION_WORDS)) {
    const known = [...MAYBE_ACTION_WORDS, ...REPORT_OR_STOP_WORDS, ...NEUTRAL_WORDS];
    const clearlyReport = has(REPORT_OR_STOP_WORDS) && words.every((w) => known.includes(w));
    if (!clearlyReport) return true;
  }
  return startsSomething(args);
}
