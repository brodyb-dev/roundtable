// workspace/branch.js – "Try another way": start a new project from an earlier checkpoint.
//
// The person picks a checkpoint (Files > Checkpoints) and presses "Try another way".
// Roundtable makes a NEW project folder with the files as they were before that change
// (project_fs.rs: branch_from_checkpoint), and a fresh record with the same goal, seats
// and switches. The original project, its files and its checkpoints are not touched, so
// the person can try a different model or prompt and keep whichever result is better.

import { projectIO } from "./fs.js";
import { newProject } from "./loop.js";
import { saveProject } from "./projects.js";

/** The project switches a branch keeps (spending limits, Autopilot, printer build volume, restrictions, and other switches). */
export const KEPT_SWITCHES = ["limit", "cap", "autopilot", "runToEnd", "coach", "noYouTasks", "allowAsk", "askWrites", "printBed", "restrictions"];

/**
 * Pure: the record for a branch. Same goal, done checks, seats and switches; an empty
 * conversation with one note saying where it came from; no run (the person starts it).
 * @param {object} from  the original project's record
 * @param {string} folder  the new folder's name
 * @param {{ label: string, when?: string }} checkpoint  what the checkpoint was taken before
 */
export function branchRecord(from, folder, checkpoint) {
  const record = newProject({
    folder,
    name: `${from.name} (another way)`,
    kind: from.kind,
    goal: from.goal ?? "",
    checks: [...(from.checks ?? [])],
    seats: structuredClone(from.seats ?? []), // deep copy: changing a seat here leaves the original alone
  });
  for (const key of KEPT_SWITCHES) if (from[key] !== undefined) record[key] = structuredClone(from[key]);
  record.branchOf = { folder: from.folder, name: from.name, checkpoint: checkpoint.label };
  record.messages.push({
    id: `b${Date.now()}`,
    from: "app",
    kind: "note",
    text: `Started from "${from.name}", with the files as they were before "${checkpoint.label}"${checkpoint.when ? ` (${checkpoint.when})` : ""}. The original project is unchanged. Change a seat's AI on the Plan tab or write a different request, then run it.`,
    at: new Date().toISOString(),
  });
  return record;
}

/**
 * Make the branch: the folder (in Rust) and its record. Returns the new record.
 * @param {object} project  the open project's record
 * @param {string} id  the checkpoint's id
 * @param {{ label: string, when?: string }} checkpoint
 */
export async function branchFromCheckpoint(project, id, checkpoint) {
  const folder = await projectIO().branchCheckpoint(project.folder, id);
  const record = branchRecord(project, folder, checkpoint);
  await saveProject(record);
  return record;
}
