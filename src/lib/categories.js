// categories.js – sort each question into a type (Coding, Writing, ...) so Usage
// can show which AI does best at which kind of question.
// It's a simple, free keyword check that runs on this PC instantly. If it
// guesses wrong, click the type under your question to change it.
// Only the type is saved with usage numbers, never the question text.

export const CATEGORIES = ["Coding", "Writing", "Research", "Math & Money", "Advice", "Creative", "Maps & GIS", "Other"];

// Words that hint at each type. The type with the most hits wins.
const HINTS = {
  Coding: /\b(code|coding|python|javascript|java|typescript|sql|bug|error|function|script|regex|api|html|css|compile|debug|class|variable|github|git|json|rust|c\+\+|program|stack ?trace|npm|terminal|powershell)\b/gi,
  Writing: /\b(write|rewrite|email|letter|essay|proofread|grammar|edit|resume|cover letter|summari[sz]e|paragraph|tone|draft|reword|blog|post|caption)\b/gi,
  Research: /\b(what is|who is|who was|when did|why do|history|explain|research|sources?|facts?|true|compare|difference|define|definition|study|studies|evidence|news)\b/gi,
  "Math & Money": /\b(math|calculate|equation|percent|percentage|algebra|statistics|average|budget|money|invest|investing|loan|mortgage|tax|taxes|price|cost|salary|interest|\d+\s*[-+*/x]\s*\d+)\b/gi,
  Advice: /\b(should i|advice|help me decide|recommend|best way|how do i|tips?|plan|career|health|relationship|buy or|lease|choose|pick)\b/gi,
  Creative: /\b(story|poem|song|lyrics|joke|brainstorm|ideas?|name for|creative|imagine|character|plot|slogan)\b/gi,
  "Maps & GIS": /\b(gis|map|maps|mapping|arcgis|qgis|shapefile|geojson|raster|vector|coordinate|projection|crs|epsg|geopandas|shapely|spatial|latitude|longitude|geocod\w*|buffer|chart(ing)?)\b/gi,
};

/** Pure: the most likely type for a question ("Other" if nothing matches). */
export function categorize(text) {
  const t = (text ?? "").replace(/@[\w.:-]+/g, " "); // ignore @mentions
  let best = "Other";
  let bestHits = 0;
  for (const [cat, re] of Object.entries(HINTS)) {
    const hits = (t.match(re) ?? []).length;
    if (hits > bestHits) {
      best = cat;
      bestHits = hits;
    }
  }
  return best;
}

/**
 * Pure: per type, how many questions and which AI is approved most.
 * @param {{category?: string, qid: string, servedBy?: string, modelId: string}[]} events usage events
 * @param {{category?: string, modelId: string, review: string}[]} reviews
 */
export function categoryStats(events, reviews) {
  const out = new Map();
  const row = (cat) => {
    if (!out.has(cat)) out.set(cat, { category: cat, questions: new Set(), answers: new Map(), reviews: new Map() });
    return out.get(cat);
  };
  for (const e of events) {
    if (!e.category || e.kind === "judge") continue;
    const r = row(e.category);
    r.questions.add(e.qid);
    const id = e.servedBy ?? e.modelId;
    r.answers.set(id, (r.answers.get(id) ?? 0) + 1);
  }
  for (const rv of reviews) {
    if (!rv.category) continue;
    const r = row(rv.category);
    const s = r.reviews.get(rv.modelId) ?? { points: 0, total: 0 };
    s.points += rv.review === "accept" ? 1 : rv.review === "rework" ? 0.5 : 0;
    s.total++;
    r.reviews.set(rv.modelId, s);
  }
  return [...out.values()]
    .map((r) => {
      const mostUsed = [...r.answers.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
      const best = [...r.reviews.entries()]
        .map(([modelId, s]) => ({ modelId, score: Math.round((s.points / s.total) * 100), total: s.total }))
        .sort((a, b) => b.score - a.score || b.total - a.total)[0] ?? null;
      return { category: r.category, questions: r.questions.size, mostUsed, best };
    })
    .sort((a, b) => b.questions - a.questions || CATEGORIES.indexOf(a.category) - CATEGORIES.indexOf(b.category));
}
