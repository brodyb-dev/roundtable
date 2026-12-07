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
    title: "Ask for small, focused changes",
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

export const STARTER_RULES = [
  {
    id: "r1-crisp",
    code: "R1",
    title: "Keep answers short and direct",
    who: "Every agent",
    summary: "Start with the answer, skip repeating the question, and use short bullets.",
    text: "Lead with the answer, avoid restating the prompt, and use short bullet points for non-code replies unless more detail is requested.",
  },
  {
    id: "r2-patch",
    code: "R2",
    title: "Make small edits instead of full rewrites",
    who: "Builder",
    summary: "Read the file first and edit only the lines that need to change.",
    text: "Inspect the target file first and prefer minimal <rt-edit> find/replace blocks over full-file rewrites to preserve surrounding code and cut output tokens.",
  },
  {
    id: "r3-brain-first",
    code: "R3",
    title: "Check your notes first",
    who: "Every agent",
    summary: "Read matching Brain notes before guessing, cite note titles, and follow saved preferences.",
    text: "Check relevant Brain notes before searching or guessing, cite note titles with [[note]], and never silently override owner preferences.",
  },
  {
    id: "r4-verify",
    code: "R4",
    title: "Show proof before marking work done",
    who: "Reviewer",
    summary: "Back up every passed check with a file line, measurement, or test output.",
    text: "Every passed done-check must reference a concrete file line, measurement, command output, or test result; never rubber-stamp.",
  },
  {
    id: "r5-plain-errors",
    code: "R5",
    title: "Write plain-English errors",
    who: "Builder",
    summary: "Explain what went wrong clearly with one next step, without raw technical logs.",
    text: "User-facing errors must explain what happened in plain English and give one concrete next step; never expose raw stack traces or keys.",
  },
  {
    id: "r6-budget",
    code: "R6",
    title: "Keep context lean and focused",
    who: "Lead",
    summary: "Summarize long outputs, avoid re-reading unchanged files, and keep tasks small.",
    text: "Summarize long tool outputs into 5-line facts, avoid re-reading unchanged files, and split tasks cleanly before context grows past 60%.",
  },
  {
    id: "r7-ask-risky",
    code: "R7",
    title: "Ask before risky changes",
    who: "Every agent",
    summary: "Wait for your OK before deleting files, overwriting data, or pushing changes.",
    text: "Never delete or overwrite user data, push to remote, or trigger external, hardware, or 3D printer actions without explicit confirmation.",
  },
];

/**
 * Pure (F4): suggest 1-3 targeted Brain rules after a project run whenever a task took 2+ fix rounds
 * or a Reviewer caught a recurring issue. Filters out rules already saved in `existingRules`.
 * @returns {{ id: string, who: string, text: string, reason: string }[]}
 */
export function suggestRulesFromRun(project, existingRules = []) {
  const tasks = project?.run?.plan?.tasks ?? [];
  const msgs = project?.messages ?? [];
  const existing = new Set((existingRules ?? []).map((r) => String(r?.text ?? "").trim().toLowerCase()));
  const out = [];
  const add = (id, who, text, reason) => {
    const clean = String(text ?? "").trim();
    if (!clean || existing.has(clean.toLowerCase()) || out.some((x) => x.text.toLowerCase() === clean.toLowerCase())) return;
    out.push({ id, who, text: clean, reason });
  };

  const hardTasks = tasks.filter((t) => (Number(t?.round) || 0) >= 2 || t?.state === "stuck");
  const failedReviews = msgs.filter((m) => m?.kind === "review" && (m.checks ?? []).some((c) => !c.pass));
  if (!hardTasks.length && failedReviews.length < 2) return [];

  const failTexts = failedReviews
    .flatMap((m) => (m.checks ?? []).filter((c) => !c.pass).map((c) => `${c.check ?? ""} ${c.why ?? ""}`))
    .join("\n")
    .toLowerCase();

  if (/rewrit|truncat|overwrit|broke|missing.*earlier|removed/i.test(failTexts)) {
    const r = STARTER_RULES[1];
    add(r.id, r.who, r.text, "A fix round changed or dropped earlier code; patching keeps files safer.");
  }
  if (/not shown|no evidence|unverified|placeholder|missing.*file|empty/i.test(failTexts)) {
    const r = STARTER_RULES[3];
    add(r.id, r.who, r.text, "A review caught missing evidence or unverified files.");
  }
  if (/too long|verbose|bloat|wordy|readme/i.test(failTexts)) {
    const r = STARTER_RULES[0];
    add(r.id, r.who, r.text, "Answers or project docs ran long during this run.");
  }
  if (/bed|fit|mm|margin|corner|dimension|height/i.test(failTexts)) {
    add(
      "cad-fit-check",
      "Builder",
      "Verify overall X, Y, Z dimensions and printer keep-out zones before exporting final 3D models.",
      "A 3D model failed a build-volume or bed-fit check during this run.",
    );
  }
  // Synthesize a targeted rule from the most repeated failed check if we still have room.
  const firstFail = failedReviews.flatMap((m) => (m.checks ?? []).filter((c) => !c.pass))[0];
  if (out.length < 2 && firstFail?.why) {
    const why = String(firstFail.why).replace(/\s+/g, " ").trim().slice(0, 120);
    add(
      `run-${hardTasks[0]?.n ?? 1}`,
      "Builder",
      `Double-check before hand-off: ${why}`,
      `Task ${hardTasks[0]?.n ?? "?"} needed ${hardTasks[0]?.round ?? 2}+ rounds because of this review issue.`,
    );
  }
  if (!out.length && hardTasks.length) {
    const r = STARTER_RULES[1];
    add(r.id, r.who, r.text, `Task ${hardTasks[0].n} took ${hardTasks[0].round} rounds; smaller edits reduce retries.`);
  }
  return out.slice(0, 3);
}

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
