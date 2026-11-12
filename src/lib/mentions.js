// mentions.js – @mentions in the message box (idea from AI Hub v0.2's group chats).
//
//   "@claude @software-engineer write the script @deepseek @researcher find sources"
//
// sends "write the script" to Claude using the Software engineer agent, and
// "find sources" to DeepSeek using the Researcher agent. Text before the first
// AI mention is shared with every AI. An @ that doesn't match an AI or agent
// (like an email address) is left alone. Everything here is pure, so it's tested.

/** "Claude Opus 5.5" -> "claude-opus-5.5". */
export function handleFor(name) {
  return (name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
}

/** The @handles people can type. Models may set their own short `handle` ("claude"). */
export function mentionTargets(models, agents) {
  return {
    bots: models.map((m) => ({ id: m.id, label: m.label, handle: m.handle ?? handleFor(m.label) })),
    // An agent's id works too, so "@researcher" still finds the renamed "Research Agent".
    agents: agents.map((a) => ({ id: a.id, label: a.name, handle: handleFor(a.name), alias: handleFor(a.id) })),
  };
}

// "@" at the start or after a space, then a handle. Emails ("bob@site.com") don't match.
const MENTION = /(^|\s)@([a-z0-9][\w.:-]*)/gi;

/** Find what a typed handle means: an exact match first, then the first that starts with it. */
function resolve(word, { bots, agents }) {
  const w = word.toLowerCase().replace(/[.:-]+$/, ""); // "@claude," or "@claude." still works
  for (const [kind, list] of [["bot", bots], ["agent", agents]]) {
    const hit = list.find((x) => x.handle === w || x.alias === w);
    if (hit) return { kind, id: hit.id, length: word.length };
  }
  for (const [kind, list] of [["bot", bots], ["agent", agents]]) {
    const hit = list.find((x) => x.handle.startsWith(w));
    if (hit && w.length >= 2) return { kind, id: hit.id, length: word.length };
  }
  return null;
}

/** Every @mention in the text that matches an AI or agent, in order. */
export function findMentions(text, targets) {
  const found = [];
  for (const m of text.matchAll(MENTION)) {
    const hit = resolve(m[2], targets);
    if (!hit) continue;
    const start = m.index + m[1].length; // where the "@" is
    found.push({ ...hit, start, end: start + 1 + m[2].length });
  }
  return found;
}

/**
 * Split a message into one job per AI.
 * @returns {null | {jobs: {modelId: string|null, agentId: string|null, prompt: string}[]}}
 *   null when there are no @mentions. modelId null = "the chat's own AI".
 */
export function parseMentions(text, targets) {
  const mentions = findMentions(text, targets);
  if (!mentions.length) return null;

  let shared = "";
  let current = null;
  let pendingAgent = null; // an agent named before its AI ("@researcher @claude ...")
  const jobs = [];
  let at = 0;
  for (const m of mentions) {
    const between = text.slice(at, m.start);
    if (current) current.text += between;
    else shared += between;
    at = m.end;
    if (m.kind === "bot") {
      current = { modelId: m.id, agentId: pendingAgent, text: "" };
      pendingAgent = null;
      jobs.push(current);
    } else if (current && !current.agentId) {
      current.agentId = m.id;
    } else {
      pendingAgent = m.id;
    }
  }
  if (current) current.text += text.slice(at);
  else shared += text.slice(at);

  // Only agents were named: the chat's own AI answers with that agent.
  if (!jobs.length) jobs.push({ modelId: null, agentId: pendingAgent, text: "" });

  const clean = (s) => s.replace(/[ \t]+/g, " ").trim();
  return {
    jobs: jobs.map((j) => ({
      modelId: j.modelId,
      agentId: j.agentId,
      prompt: [clean(shared), clean(j.text)].filter(Boolean).join("\n\n"),
    })),
  };
}

/** The partly typed "@cla" right before the cursor, or null. */
export function mentionAtCursor(textBeforeCursor) {
  const m = textBeforeCursor.match(/(^|\s)@([\w.:-]{0,40})$/);
  return m ? { query: m[2], start: textBeforeCursor.length - m[2].length - 1 } : null;
}

/** Pure: menu items for "@cla": AIs first, then agents. */
export function mentionMenu(query, targets, limit = 8) {
  const q = handleFor(query);
  const match = (x) => !q || x.handle.includes(q) || handleFor(x.label).includes(q);
  return [
    ...targets.bots.filter(match).map((x) => ({ ...x, kind: "bot" })),
    ...targets.agents.filter(match).map((x) => ({ ...x, kind: "agent" })),
  ].slice(0, limit);
}
