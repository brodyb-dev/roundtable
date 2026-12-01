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
 * Words that ALWAYS mean "starts, heats, moves or changes hardware", wherever they are in the name.
 * Checked first, so a name that also reads something ("get_and_start_print", "status_then_heat")
 * still asks.
 */
const ACTION_WORDS = [
  "start", "resume", "heat", "preheat", "home", "homing", "move", "jog", "extrude", "retract",
  "power", "macro", "rpc", "raw",
  "target", "nozzle", "bed", "hotend", "fan", "motor", "motors", "stepper", "filament", "level", "calibrate",
];
/** Words that can mean an action or a report ("print_3mf" vs "print_progress", "set_temp" vs "get_temp"). */
const MAYBE_ACTION_WORDS = ["print", "temperature", "temp"];
/** With only a "maybe" word (or on a printer-looking server), these make the name clearly a report or a stop. */
const REPORT_OR_STOP_WORDS = ["get", "list", "read", "inspect", "check", "query", "fetch", "show", "describe", "status", "progress", "info", "history", "record", "state", "cancel", "pause", "stop", "abort"];
/** Plain nouns a report name may also have ("counterpart_print_progress", "inspect_print_file"). Any other word means "not clearly a report". */
const NEUTRAL_WORDS = ["printer", "file", "files", "job", "jobs", "current", "tool", "extruder", "plate", "layer", "counterpart", "octoprint", "klipper", "moonraker", "bambu", "prusa", "3mf", "stl"];
/** Sending printer instructions directly ("gcode_script", "printer_command"): dangerous on its own, without needing a verb. */
const PASS_THROUGH = ["gcode", "command", "commands", "script"];
/** Details (arguments) that start or power a printer as part of another tool ("upload_gcode" with print: true). */
const START_ARGS = ["print", "start", "startprint", "autostart", "printafterupload", "poweron", "power"];
/** Argument keys carrying raw instructions (any non-empty text could heat or move the printer). */
const RAW_ARG_KEYS = ["gcode", "script", "commands"];
/** Argument keys naming an action/subcommand ("job" with { command: "start" }). */
const ACTION_ARG_KEYS = ["command", "action"];
/** Words inside a command/action argument that mean "do something" (not cancel/pause/stop/status). */
const ARG_ACTION_WORDS = [...ACTION_WORDS, ...PASS_THROUGH, ...MAYBE_ACTION_WORDS, "run", "exec", "execute", "send", "set", "on", "enable", "restart", "reboot", "reset", "select"];

/** Words that show a tool server is about 3D printers. */
const PRINTER_HINT = /print|octo|klipper|moonraker|bambu|prusa|creality|duet|repetier|marlin|3d|nozzle|extruder|filament|g-?code/i;

const splitIdentifier = (text) =>
  String(text ?? "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/**
 * Split a tool name into lowercase words, stripping ONLY the first "server." prefix so dotted
 * tool names like "octoprint.printer.heat.bed" or "printer.gcode.script" keep every tool word.
 */
export function toolWords(name) {
  const raw = String(name ?? "");
  const dot = raw.indexOf(".");
  const tool = dot >= 0 ? raw.slice(dot + 1) : raw;
  return splitIdentifier(tool);
}

const isTruthySetting = (v) => v !== false && v !== 0 && v !== null && v !== undefined && v !== "" && !/^(false|no|off|0)$/i.test(String(v).trim());

/** True when a command/action argument text looks like a printer action or raw G-code (not stop/cancel/status). */
function commandValueActs(val) {
  const text = String(val ?? "").trim();
  if (!text) return false;
  // Raw G-code / M-code / T-code line (e.g. "M104 S210", "G28").
  if (/^[gmt]\d+\b/i.test(text)) return true;
  const words = splitIdentifier(text);
  if (!words.length) return false;
  const has = (list) => words.some((w) => list.includes(w));
  if (has(ACTION_WORDS) || has(PASS_THROUGH)) return true;
  if (has(ARG_ACTION_WORDS)) {
    const safe = [...MAYBE_ACTION_WORDS, ...REPORT_OR_STOP_WORDS, ...NEUTRAL_WORDS];
    const clearlyStopOrReport = has(REPORT_OR_STOP_WORDS) && words.every((w) => safe.includes(w));
    if (!clearlyStopOrReport) return true;
  }
  return false;
}

/**
 * Pure: true when any nested argument (up to depth 6) switches printing/power on, passes raw
 * G-code/script text, or runs a mutating subcommand ({ options: { print: true } }, { command: "start" }).
 */
function startsSomething(args, depth = 0) {
  if (!args || typeof args !== "object" || depth > 6) return false;
  if (Array.isArray(args)) return args.some((item) => startsSomething(item, depth + 1));
  for (const [k, v] of Object.entries(args)) {
    const nk = k.toLowerCase().replace(/[^a-z]/g, "");
    if (v && typeof v === "object") {
      if (START_ARGS.includes(nk) && Object.keys(v).length > 0) return true;
      if (RAW_ARG_KEYS.includes(nk) && Array.isArray(v) && v.some((x) => typeof x === "string" && x.trim())) return true;
      if (startsSomething(v, depth + 1)) return true;
      continue;
    }
    if (START_ARGS.includes(nk) && isTruthySetting(v)) return true;
    if (RAW_ARG_KEYS.includes(nk) && typeof v === "string" && v.trim().length > 0) return true;
    if (ACTION_ARG_KEYS.includes(nk) && typeof v === "string" && commandValueActs(v)) return true;
  }
  return false;
}

/**
 * Pure: the physical-safety card for a tool use, or null when it doesn't start, heat or move a
 * printer. When a card comes back, the person is asked every time ("Always allow" isn't offered
 * and an earlier "always" doesn't count). Deliberately cautious: when unsure, it asks.
 * @param {string} toolName  "server.tool" or "tool" ("start_print", "set_printer_temperature")
 * @param {object} [args]  the details the AI sent
 * @param {string} [who]  who asks ("DeepSeek")
 * @param {string} [about]  the server's name, program, address, non-secret env and the tool's
 *   description. On a printer-looking server, EVERY tool asks unless its name is strictly a safe
 *   report or stop; on any other server, matching names/args still ask so an unlabeled printer
 *   server can't bypass safety.
 * @returns {null | { kind: "print", title: string, detail: string, always: false }}
 */
export function printGate(toolName, args = {}, who = "An AI", about = "") {
  if (!isPrinterAction(toolName, args, about)) return null;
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
 * Pure: does this tool use start, heat, move or control a printer? Cautious: when unsure, yes.
 *   1. An action/actuator word anywhere in the name ("start", "heat", "target", "nozzle", "fan"...): yes.
 *   2. Pass-through nouns ("command", "commands", "script", and "gcode" except plain file upload): yes.
 *   3. Nested arguments that start printing, power on, pass raw gcode/script, or send a command: yes.
 *   4. On a printer-looking server (`about` matches PRINTER_HINT): EVERY tool asks UNLESS its name
 *      is strictly a safe report or stop (has a report/stop word and every word is safe/neutral).
 *   5. Otherwise, a "maybe" word ("print", "temperature", "temp"): yes unless strictly a report/stop.
 */
export function isPrinterAction(toolName, args = {}, about = "") {
  const words = toolWords(toolName);
  const has = (list) => words.some((w) => list.includes(w));
  const printerServer = Boolean(about && PRINTER_HINT.test(about));
  if (has(ACTION_WORDS)) return true;
  // Pass-through nouns ("gcode", "command", "commands", "script") are actions on their own.
  // Exception: plain "upload_gcode" without a printer-server hint and without print: true stays a file upload.
  const uploadOnlyGcode = !printerServer && words.includes("upload") && words.every((w) => ["upload", "gcode", "file", "files"].includes(w));
  if (has(PASS_THROUGH) && !uploadOnlyGcode) return true;
  if (startsSomething(args)) return true;
  const safeWords = [...MAYBE_ACTION_WORDS, ...REPORT_OR_STOP_WORDS, ...NEUTRAL_WORDS];
  const clearlyReportOrStop = words.length > 0 && has(REPORT_OR_STOP_WORDS) && words.every((w) => safeWords.includes(w));
  if (printerServer) return !clearlyReportOrStop;
  if (has(MAYBE_ACTION_WORDS)) return !clearlyReportOrStop;
  return false;
}
