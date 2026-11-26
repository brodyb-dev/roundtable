// suggest.js – the AIs suggest Brain changes on their own.
//
// The Brain notes sent with a question end with a short instruction: if the AI
// learns something worth keeping, it may end its answer with
//
//   <brain-suggest file="learnings.md">
//   - what to add
//   </brain-suggest>
//
// takeSuggestions() pulls those blocks out of the answer (so the person sees a
// clean answer) and returns them. The app then adds each one to the review
// queue; nothing is written until the person clicks Approve.

export const MAX_SUGGESTIONS = 2;

/** The instruction added after the notes in the system prompt. */
export const SUGGEST_HOW = `If this work taught you something the person would want kept for next time (a decision, a preference, a fix to a mistake, project progress), you may suggest a change to their Brain notes. Put it at the very end of your answer, at most ${MAX_SUGGESTIONS}, like this:
<brain-suggest file="learnings.md">
- the short text to add
</brain-suggest>
Use learnings.md for what worked, corrections.md for mistakes to avoid, me/README.md for the person's preferences, or projects/<project-name>/progress.md or decisions.md for a project. The person reviews every suggestion before it is saved. Keep it short, never include keys or passwords, and don't suggest anything when there's nothing worth keeping.`;

const BLOCK = /<brain-suggest\s+file\s*=\s*["']([^"'<>]{1,200})["']\s*>([\s\S]*?)<\/brain-suggest>/gi;

/**
 * Split an answer into the answer itself and its Brain suggestions.
 * @returns {{ text: string, suggestions: { file: string, text: string }[] }}
 */
export function takeSuggestions(answer) {
  const suggestions = [];
  const text = String(answer ?? "")
    .replace(BLOCK, (_, file, body) => {
      const clean = body.trim();
      if (clean && suggestions.length < MAX_SUGGESTIONS) suggestions.push({ file: file.trim(), text: clean });
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
  return { text, suggestions };
}
