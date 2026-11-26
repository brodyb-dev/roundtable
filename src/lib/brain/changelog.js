// changelog.js – one line in changelog.md for every change to the brain:
// what changed, which seat suggested it, when, and who approved it.

/** "2026-11-25 14:04" in the person's local time. */
export function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

const VERBS = { append: "added to", replace: "rewrote", create: "created", edit: "edited", move: "moved in", restore: "put an earlier version back" };

/**
 * One changelog line, e.g.
 * "- 2026-11-25 14:04 | learnings.md | added to by Researcher (DeepSeek V4.1 Flash) | approved by you"
 */
export function changelogLine({ file, action = "append", seat = "You", approver = "you", at = new Date() }) {
  const clean = (s) => String(s).replace(/[\r\n|]+/g, " ").replace(/\s{2,}/g, " ").trim();
  return `- ${stamp(at)} | ${clean(file)} | ${VERBS[action] ?? clean(action)} by ${clean(seat)} | approved by ${clean(approver)}`;
}

/** changelog.md with a new line added at the end. */
export function appendChangelog(current, line) {
  const base = current && current.trim() ? current.replace(/\s+$/, "") : "# Changelog\n\nEvery change to these notes: what, which seat, when, and who approved it.";
  return `${base}\n${line}\n`;
}

/** The newest `limit` changelog lines (for the Brain page), newest first. */
export function recentChanges(changelogText, limit = 20) {
  return String(changelogText ?? "")
    .split("\n")
    .filter((l) => l.startsWith("- "))
    .slice(-limit)
    .reverse()
    .map((l) => {
      const [when, file, what, approved] = l.slice(2).split(" | ");
      return { when, file, what, approved, line: l };
    });
}
