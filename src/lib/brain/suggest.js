// suggest.js – the AIs suggest Brain changes on their own.
//
// The Brain notes sent with a question end with a short instruction: if the AI
// learns something worth keeping, it may end its answer with
//
//   <brain-suggest file="learnings.md">
//   - what to add
//   </brain-suggest>
//
// takeSuggestions() takes those blocks off the END of the answer (so the person
// sees a clean answer) and returns them. The app then adds each one to the
// review queue; nothing is written until the person clicks Approve.
// Blocks in the middle of an answer (an AI explaining the format, a quoted
// document) are left alone, and the rest of the answer is never changed.

export const MAX_SUGGESTIONS = 2;

/** The instruction added after the notes in the system prompt. */
export const SUGGEST_HOW = `If this work taught you something the person would want kept for next time (a decision, a preference, a fix to a mistake, project progress), you may suggest a change to their Brain notes. Put it at the very end of your answer, at most ${MAX_SUGGESTIONS}, like this:
<brain-suggest file="learnings.md">
- the short text to add
</brain-suggest>
Use learnings.md for what worked, corrections.md for mistakes to avoid, me/README.md for the person's preferences, or projects/<project-name>/progress.md or decisions.md for a project. The person reviews every suggestion before it is saved. Keep it short, never include keys or passwords, and don't suggest anything when there's nothing worth keeping.`;

// One complete block at the very end of the text (after optional whitespace).
const LAST_BLOCK = /<brain-suggest\s+file\s*=\s*["']([^"'<>]{1,200})["']\s*>((?:(?!<brain-suggest)[\s\S])*?)<\/brain-suggest>\s*$/i;
// A block that was cut off (Stop, or the answer hit its length limit): from its opening to the end.
// It must start a line and name a file, so a passing mention of the tag doesn't cut an answer short.
const CUT_OFF = /(?:^|\n)[ \t]*<brain-suggest\s+file\s*=(?![\s\S]*<\/brain-suggest>)[\s\S]*$/i;

/**
 * Split an answer into the answer itself and its Brain suggestions (only blocks at the end).
 * @returns {{ text: string, suggestions: { file: string, text: string }[], leftOut: number }}
 *   leftOut = blocks past MAX_SUGGESTIONS, or empty ones, that were dropped
 */
export function takeSuggestions(answer) {
  let text = String(answer ?? "");
  const found = [];
  let changed = false;
  if (CUT_OFF.test(text)) {
    text = text.replace(CUT_OFF, "");
    changed = true;
  }
  for (let m = LAST_BLOCK.exec(text); m; m = LAST_BLOCK.exec(text)) {
    found.unshift({ file: m[1].trim(), text: m[2].trim() });
    text = text.slice(0, m.index);
    changed = true;
  }
  const usable = found.filter((s) => s.text);
  const suggestions = usable.slice(0, MAX_SUGGESTIONS);
  return { text: changed ? text.trimEnd() : text, suggestions, leftOut: found.length - suggestions.length };
}

/** Text from an answer that was stopped or cut short: suggestion blocks are removed and never queued. */
export function withoutSuggestions(answer) {
  return takeSuggestions(answer).text;
}
