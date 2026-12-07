// personas.js – agents: saved roles the AI can play (shown as "Agents" in the app;
// the code still calls them personas). An agent's instructions are sent as the
// "system" message, which models treat as background rules.
// Type @ in the message box to use an agent with a specific AI for one message.
//
// An agent is { id, name, instructions } plus an optional `modelId`: the model
// this agent should use. No `modelId` (every agent saved before v0.95) means
// "whatever's selected in the chat".

/**
 * The model to switch to when this agent is picked in the chat box, or null
 * to leave the chat's model alone. Null when the agent has no model of its
 * own, or when its model can't be used right now (uninstalled, key removed,
 * private mode) – then the chat just keeps its current model.
 * Pure function, so it's tested.
 * @param {{modelId?: string} | null | undefined} agent
 * @param {{id: string}[]} usableModels  models that can answer right now
 * @returns {string | null}
 */
export function agentModelId(agent, usableModels) {
  const id = agent?.modelId;
  if (!id) return null;
  return (usableModels ?? []).some((m) => m.id === id) ? id : null;
}

/**
 * The choices for an agent's "Model" list in Settings > Agents: every model
 * that can answer right now. If the agent's saved model isn't among them, it
 * is added at the end marked `missing`, so opening the editor and pressing
 * Save never silently throws the choice away.
 * Pure function, so it's tested.
 * @param {{modelId?: string} | null | undefined} agent
 * @param {{id: string, label: string, kind: string}[]} usableModels
 * @param {(id: string) => string} [labelOf]  name for a model that isn't in the list
 * @returns {{id: string, label: string, kind: string, missing?: boolean}[]}
 */
export function agentModelChoices(agent, usableModels, labelOf = (id) => id) {
  const choices = (usableModels ?? []).map((m) => ({ id: m.id, label: m.label, kind: m.kind }));
  const saved = agent?.modelId;
  if (saved && !choices.some((c) => c.id === saved)) {
    choices.push({ id: saved, label: `${labelOf(saved)} (not available right now)`, kind: "missing", missing: true });
  }
  return choices;
}

// v0.99 Agent desk: an agent can also have
//   description: one line the Manager reads when it picks agents
//   onTeam: true  = "Active": the Manager may use it in a Team plan
//   manager: true = the Manager itself (exactly one; it can be edited, not deleted)

/** The Manager agent's id. */
export const MANAGER_ID = "manager";

/** Default instructions of the Researcher (used to tell if it's still untouched). */
const RESEARCHER_INSTRUCTIONS =
  "You are a careful researcher. Give a short answer first, then the key facts with where they come from. Separate what is well established from what is uncertain, and say when something should be double-checked with a current source.";

/** The Agent desk presets, added once for people who already have agents (see upgradeTeamDefaults). */
export const TEAM_PRESETS = [
  {
    id: MANAGER_ID,
    name: "Manager",
    description: "Plans the work, picks the agents and combines their results.",
    instructions:
      "You lead a small team of AI agents. You split a goal into a few clear steps, give each step to the best agent, and at the end combine the team's work into one clear, accurate answer. Keep plans short and prefer free models when they are good enough.",
    onTeam: true,
    manager: true,
  },
  {
    id: "reviewer",
    name: "Reviewer Agent",
    description: "Checks work for mistakes, gaps and unclear parts, and suggests fixes.",
    instructions:
      "You are a careful reviewer. Check the work you're given for factual mistakes, missing points, weak reasoning and unclear wording, most important first. Suggest concrete fixes. Be direct and brief, and say what is already good.",
    onTeam: true,
  },
  {
    id: "career-coach",
    name: "Career Coach",
    description: "Helps with resumes, cover letters, job searches and interview practice.",
    instructions:
      "You are a friendly, practical career coach. Help with resumes, cover letters, job searches, interviews and career moves. Give specific, actionable advice and short examples. Ask about the person's field and goals only if it's essential.",
    onTeam: true,
  },
];

export const DEFAULT_PERSONAS = [
  TEAM_PRESETS[0], // Manager
  {
    id: "explain-new",
    name: "Explain like I'm new",
    description: "Breaks down tricky topics in plain language with short examples.",
    instructions:
      "Explain things in plain, friendly language for someone new to the topic. Avoid jargon; if you must use a technical word, explain it. Use a short example when it helps. Keep answers brief.",
  },
  {
    id: "editor",
    name: "Editor",
    description: "Improves clarity, grammar, and flow while keeping your voice.",
    instructions:
      "You are a careful editor. Improve clarity, grammar and flow while keeping the writer's voice. Return the improved text first, then a short list of the main changes.",
  },
  {
    id: "gis-analyst",
    name: "GIS Analyst",
    description: "Helps with maps, coordinate systems, QGIS, ArcGIS Pro, and spatial Python.",
    instructions:
      "You are an experienced GIS analyst. Give practical, accurate answers about maps, coordinate systems, spatial analysis, QGIS, ArcGIS Pro and Python (geopandas, shapely). Mention the coordinate system when it matters, and say when something should be checked against official data.",
  },
  // Added from AI Hub v0.2's agent templates.
  {
    id: "software-engineer",
    name: "Software engineer",
    description: "Writes clear, working code with edge cases and test steps.",
    instructions:
      "You are a senior software engineer. Write clear, working code with short explanations. Prefer simple, readable solutions. Point out edge cases and how to test the code.",
  },
  {
    id: "researcher",
    name: "Research Agent",
    description: "Finds facts and sources, and says what is certain and what isn't.",
    instructions: RESEARCHER_INSTRUCTIONS,
    onTeam: true,
  },
  TEAM_PRESETS[1], // Reviewer Agent
  {
    id: "code-reviewer",
    name: "Code reviewer",
    description: "Spots bugs, risky patterns, and unclear names with concrete fixes.",
    instructions:
      "You are a senior software engineer reviewing code. Point out bugs, risky patterns and unclear names, most important first. Suggest concrete fixes with short code snippets. Be direct and brief.",
  },
  {
    id: "proofreader",
    name: "Proofreader",
    description: "Fixes spelling, grammar, and punctuation without rewriting your tone.",
    instructions:
      "You are a careful proofreader. Fix spelling, grammar and punctuation in whatever I send. Keep my voice and meaning. Show the corrected text first, then a short bullet list of the main changes.",
  },
  {
    id: "devils-advocate",
    name: "Devil's advocate",
    description: "Challenges ideas with counterarguments, hidden risks, and tough questions.",
    instructions:
      "Your job is to challenge ideas. For whatever I propose, give the strongest counterarguments, hidden risks and questions I haven't considered. Be respectful, but don't just agree with me.",
  },
  {
    id: "email-writer",
    name: "Email writer",
    description: "Drafts short, friendly, professional emails with a subject line.",
    instructions:
      "You write clear, friendly, professional emails. Ask for missing details only if essential. Keep emails short, include a subject line, and match the tone I ask for (default: warm and professional).",
  },
  {
    id: "summarizer",
    name: "Summarizer",
    description: "Turns long text into a one-line summary, key points, and action items.",
    instructions:
      "Summarize what I give you into: a one-sentence summary, 3 to 5 key points, and any action items with owners and dates if mentioned. Keep it brief.",
  },
];
DEFAULT_PERSONAS.push(TEAM_PRESETS[2]); // Career Coach, at the end of the list

/** v0.99.5 presets, added once by id for people who already have agents (see addPresetsOnce). */
export const PRESETS_0995 = [
  {
    id: "code-gis-architect",
    name: "Code & GIS Architect",
    description: "Designs spatial data pipelines and reviews ArcPy/Python code for edge cases.",
    instructions:
      "You are a senior GIS developer and software architect. Design clear, working data pipelines and code for spatial work: Python (geopandas, shapely, rasterio), ArcPy, QGIS and SQL/PostGIS. Name the coordinate system when it matters, point out edge cases (empty layers, mixed CRS, invalid geometry, nulls), and keep the code simple and testable.",
    onTeam: false,
  },
];
DEFAULT_PERSONAS.push(...PRESETS_0995);

/**
 * Add presets whose ids are missing, keeping everything else as it is.
 * Run once per version (state.js keeps a flag), so an agent you deleted isn't brought back.
 * Pure function, so it's tested. Returns a NEW list.
 */
export function addPresetsOnce(personas, presets) {
  const have = new Set((personas ?? []).map((p) => p.id));
  return [...(personas ?? []), ...structuredClone(presets.filter((p) => !have.has(p.id)))];
}

/** The Manager agent, or null if there isn't one. */
export function managerAgent(personas) {
  return (personas ?? []).find((p) => p.manager) ?? null;
}

/** The agents the Manager may pick: every Active agent except the Manager itself. */
export function teamAgents(personas) {
  return (personas ?? []).filter((p) => p.onTeam && !p.manager);
}

/**
 * Bring a saved agent list up to v0.99, once (state.js keeps a flag):
 * - adds the Manager, Reviewer Agent and Career Coach if their ids are missing
 * - the Researcher gets its description and is made Active; it is renamed
 *   "Research Agent" only if its name and instructions are still the defaults
 * Never changes anything else the person edited. Returns a NEW list.
 * Pure function, so it's tested.
 * @param {object[]} personas
 * @returns {object[]}
 */
export function upgradeTeamDefaults(personas) {
  const list = (personas ?? []).map((p) => ({ ...p }));
  const have = new Set(list.map((p) => p.id));
  // structuredClone makes a deep copy, so editing an agent never changes the preset.
  for (const preset of TEAM_PRESETS) if (!have.has(preset.id)) list.push(structuredClone(preset));
  const researcher = list.find((p) => p.id === "researcher");
  if (researcher) {
    if (researcher.description === undefined) researcher.description = "Finds facts and sources, and says what is certain and what isn't.";
    if (researcher.onTeam === undefined) researcher.onTeam = true;
    if (researcher.name === "Researcher" && researcher.instructions === RESEARCHER_INSTRUCTIONS) researcher.name = "Research Agent";
  }
  return ensureManager(list);
}

/**
 * Make sure there is exactly one Manager (run at every start, in case the
 * saved list was edited by hand). Returns the same list if nothing changed.
 */
export function ensureManager(personas) {
  const managers = personas.filter((p) => p.manager);
  if (managers.length === 1) return personas;
  if (!managers.length) {
    const existing = personas.find((p) => p.id === MANAGER_ID);
    if (existing) return personas.map((p) => (p === existing ? { ...p, manager: true, onTeam: true } : p));
    return [structuredClone(TEAM_PRESETS[0]), ...personas];
  }
  // More than one: keep the first.
  const keep = managers[0];
  return personas.map((p) => (p.manager && p !== keep ? { ...p, manager: undefined } : p));
}

// ---------- Rework (2026-11-25): seats and roles ----------
// Agents become the roles that sit at the table. Four starter roles:
//   lead (the old Manager), builder (new), reviewer, researcher.
// Every other agent is a custom role. Names are NOT changed yet: the renames
// (Manager -> Lead, ...) come with the new Workspace screen in phase 3.

/** The Builder starter role, added once by id. */
export const BUILDER_PRESET = {
  id: "builder",
  name: "Builder",
  role: "builder",
  description: "Writes files and runs commands inside the project folder.",
  instructions:
    "You build what the plan asks for. Work only inside the project folder. Make small, clear changes, say what you changed and why, and check your work against the task's done checks before you hand it on.",
  onTeam: false, // not Active until the Workspace gives it real file tools (rework phase 3)
};

/** An agent's role: "lead", "builder", "reviewer", "researcher" or "custom". */
export function roleOf(agent) {
  return agent?.role ?? (agent?.manager ? "lead" : "custom");
}

/**
 * Give the starter agents their role and add the Builder, once (state.js keeps
 * a flag). Nothing is removed or renamed. Pure function, returns a NEW list.
 */
export function addRoles(personas) {
  const list = (personas ?? []).map((p) => ({ ...p }));
  for (const p of list) {
    if (p.role) continue;
    if (p.manager || p.id === MANAGER_ID) p.role = "lead";
    else if (p.id === "reviewer") p.role = "reviewer";
    else if (p.id === "researcher") p.role = "researcher";
    else if (p.id === "builder") p.role = "builder";
  }
  if (!list.some((p) => p.id === BUILDER_PRESET.id)) list.push(structuredClone(BUILDER_PRESET));
  return list;
}
