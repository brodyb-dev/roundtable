// Fake AIs for the Workspace tests: they answer like a Lead, Builder, Reviewer
// or Researcher would, from the prompt alone, and never call a real service.

/**
 * @param {object} [o]
 * @param {boolean|boolean[]} [o.reviewPasses=true]  true/false, or one value per review in order
 * @param {string[]} [o.questions]  the Lead asks these first (once)
 * @param {(prompt: string) => string} [o.builder]  custom Builder answer
 * @param {number} [o.costEach=0]  dollars each call reports
 * @param {string} [o.cite]  a Brain note the Lead says it used, when it was given that note
 */
export function fakeAis({ reviewPasses = true, questions = null, builder = null, costEach = 0, cite = null } = {}) {
  const calls = [];
  let reviews = 0;
  let asked = false;
  const ask = async ({ seat, modelId, system = "", prompt, kind }) => {
    calls.push({ role: seat.role, modelId, kind, system, prompt });
    const reply = (text) => ({ text, costUsd: costEach });
    if (seat.role === "lead" && kind === "plan") {
      if (questions && !asked) {
        asked = true;
        return reply(JSON.stringify({ questions }));
      }
      const used = cite && system.includes(`### ${cite}`) ? [cite] : [];
      return reply(
        "```json\n" +
          JSON.stringify({
            summary: "A one-page site in two steps.",
            tasks: [
              { title: "Write the page", seat: "builder", checks: ["index.html has a heading", "There is a menu section"] },
              { title: "Add styles", seat: "builder", checks: ["styles.css sets a font"] },
            ],
            notes_used: used,
          }) +
          "\n```",
      );
    }
    if (seat.role === "lead") return reply("Your site is ready: open index.html.");
    if (seat.role === "builder") {
      if (builder) return reply(builder(prompt));
      if (/Add styles/.test(prompt)) return reply('Styled it.\n<rt-file path="styles.css">\nbody { font-family: system-ui; }\n</rt-file>');
      return reply('Wrote the page.\n<rt-file path="index.html">\n<!doctype html>\n<h1>Rosie\'s Bakery</h1>\n<section id="menu">Menu</section>\n</rt-file>');
    }
    if (seat.role === "reviewer") {
      const pass = Array.isArray(reviewPasses) ? (reviewPasses[reviews] ?? reviewPasses.at(-1)) : reviewPasses;
      reviews++;
      const n = (prompt.match(/^\d+\. /gm) ?? []).length || 1;
      return reply(JSON.stringify({ checks: Array.from({ length: n }, () => ({ pass, why: pass ? "Looks right." : "The text is too small." })), summary: pass ? "Good." : "Needs a fix." }));
    }
    return reply("Here are my notes.");
  };
  return { ask, calls };
}
