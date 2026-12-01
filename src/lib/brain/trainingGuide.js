// trainingGuide.js – "How to train your agents well" (the Train page). Pure data, tested.
//
// Seven short principles, each with a rule the person can add in one click. Every source was
// checked on 2026-11-30; a suggested principle whose source couldn't be found was left out
// (the last two were added the same day, once their sources were found).
// The rules are written in Roundtable's own words (not quotes).

export const TRAINING_INSIGHTS = [
  {
    id: "right-altitude",
    title: "Write rules at the right height",
    summary: "Not \"do a good job\", and not a 50-step script: a clear goal, a boundary, and one example of what good looks like.",
    rule: "When a format or standard is unclear, show one short option and say what you assumed.",
    who: "Every agent",
    source: "Anthropic, \"Effective context engineering for AI agents\"",
    url: "https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents",
  },
  {
    id: "lean-context",
    title: "Treat what the agents read as a budget",
    summary: "More notes don't make a smarter agent. A short, relevant set beats a whole folder in every prompt.",
    rule: "Read the project brief and the notes for this task first; look up more only when something specific is missing.",
    who: "Every agent",
    source: "Anthropic, \"Effective context engineering for AI agents\"",
    url: "https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents",
  },
  {
    id: "clear-checks",
    title: "Agree on pass or fail checks up front",
    summary: "A test, a measurement or a checklist that clearly passes or fails makes the work more reliable than rewording the request.",
    rule: "End every task with a check that clearly passes or fails, and say which one you ran.",
    who: "Every agent",
    source: "Anthropic, \"Building effective agents\" (clear evaluation criteria)",
    url: "https://www.anthropic.com/engineering/building-effective-agents",
  },
  {
    id: "surgical",
    title: "Ask for small, surgical changes",
    summary: "Coding agents tend to rewrite and \"tidy\" code they weren't asked about, which brings new bugs. Ask them to touch only what the task needs.",
    rule: "Change only what the task needs. Don't reformat, rename or refactor anything else; mention it instead.",
    who: "Builder",
    source: "Karpathy-inspired coding guidelines (from Andrej Karpathy's notes on coding agents, January 2026)",
    url: "https://github.com/forrestchang/andrej-karpathy-skills",
  },
  {
    id: "compounding-notes",
    title: "Keep a library that grows",
    summary: "Instead of finding the same data again each project, keep checked data sources, palettes and templates as linked notes the agents can reuse.",
    rule: "When you find a data source, palette, formula or template worth reusing, suggest it as a note under assets/ or sources/.",
    who: "Every agent",
    source: "Andrej Karpathy, \"LLM Wiki\" (April 2026)",
    url: "https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f",
  },
  {
    id: "verified-memory",
    title: "Save checked facts, not guesses",
    summary: "A wrong number or rule saved in memory misleads every later run. Keep what agents save to things that were checked, and label the rest as estimates.",
    rule: "Only suggest saving facts, sources or templates you checked; label estimates and assumptions as such.",
    who: "Every agent",
    source: "OWASP Top 10 for Agentic Applications 2026, ASI06 Memory and Context Poisoning",
    url: "https://genai.owasp.org/agentic-applications-2026/asi06-memory-context-poisoning/",
  },
  {
    id: "newer-wins",
    title: "Date notes so newer decisions win",
    summary: "Specs and preferences change. Dated notes let you (and the agents) spot old claims that a newer note replaced, instead of following both.",
    rule: "When two notes disagree, follow the newer dated one and say which you followed; the current task's instructions come first.",
    who: "Every agent",
    source: "Andrej Karpathy, \"LLM Wiki\" (the lint step: stale claims newer sources replaced)",
    url: "https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f",
  },
];

// ---------- "Test my rules" (Train page): a free check on this PC before a paid run ----------

/** A small sample task per job, so the test shows the rules at work (not just repeated back). */
export const RULE_TEST_TASKS = {
  "Every agent": "Explain in a short paragraph how to measure a room for new flooring.",
  Lead: "Plan a small project: a one-page website for a school bake sale. Give 1 to 3 tasks, each with a done check.",
  Builder: "Write a small HTML page with a heading and a button that shows today's date when clicked.",
  Reviewer: 'Check this work. Done check: "the button shows today\'s date". The work: <button>Show date</button> with no script.',
  Researcher: "Compare two ways to back up family photos at home, in a few lines.",
};

/**
 * Pure: the message for "Test my rules": do a sample task while following the rules, then grade each rule.
 * @param {string} who  one of RULE_WHO
 * @param {{text: string}[]} rules  the rules this job follows (on, for it or for every agent)
 */
export function rulesTestPrompt(who, rules) {
  const task = RULE_TEST_TASKS[who] ?? RULE_TEST_TASKS["Every agent"];
  return `This is a quick test of the rules you were given. Do this sample task while following every rule:
${task}

Then, under the heading "Rules check", write one line per rule: the rule in a few words, then "followed", "not followed" or "unclear", and why in a few words. If a rule is unclear or two rules clash, say how to word it better.
The rules: ${rules.map((r, i) => `${i + 1}. ${r.text}`).join(" ")}`;
}
