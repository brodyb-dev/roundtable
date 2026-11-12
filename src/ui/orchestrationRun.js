// orchestrationRun.js – runs the Agent desk: the Manager's planning call, each
// agent's step, and the Manager's final answer, all through send().
// (Step 1 of v0.99: the screens only. The AI calls are connected in step 2.)

import { showMessage } from "./banner.js";

let ctx = null; // { readingEl, scroller, renderChat, drawTeamBlock } from chatView.js

/** Called once by chatView.js with what the Agent desk needs to draw into the chat. */
export function initOrchestration(context) {
  ctx = context;
}

const notYet = () => showMessage("The Agent desk isn't connected to the AIs yet in this build.");

/** The plan card's and status rows' buttons for messages in this chat. */
export function teamActions() {
  return { run: notYet, cancel: notYet, replan: notYet, writeOwn: notYet };
}

/** Team mode Send: plan with the Manager, then show the plan. */
export async function startTeam() {
  void ctx;
  notYet();
}
