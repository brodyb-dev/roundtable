// rankPicker.js – ranking the answers in a Blind test with 3 or more models:
// choose which answer gets 1st, 2nd and 3rd place. Also the little medal
// label used after the vote and on the Scoreboard.

import { h } from "./dom.js";

const PLACES = [
  { emoji: "🥇", label: "1st" },
  { emoji: "🥈", label: "2nd" },
  { emoji: "🥉", label: "3rd" },
];

/**
 * A medal with its place in words, e.g. "🥇 1st". The emoji is hidden from
 * screen readers (they'd read "first place medal 1st"); the word carries the meaning.
 * @param {1|2|3} place
 * @param {string} [suffix]  extra words after the place, e.g. " place"
 */
export function medal(place, suffix = "") {
  const info = PLACES[place - 1];
  if (!info) return null;
  return h("span", { class: "medal" }, h("span", { "aria-hidden": "true" }, info.emoji), ` ${info.label}${suffix}`);
}

/**
 * Three rows of choices: "1st place: A B C D", "2nd place: ...", "3rd place: ...".
 * They're ordinary radio buttons, so the keyboard works as usual: Tab moves
 * between the rows, the arrow keys choose a letter.
 * An answer can only hold one place: choosing it again moves it.
 * @param {object} p
 * @param {string[]} p.letters  ["A", "B", "C", ...]
 * @param {boolean} p.disabled  true until every answer has finished
 * @param {(places: number[]) => void} p.onSave  gets the answer positions for 1st, 2nd, 3rd (0 = A)
 */
export function rankPicker({ letters, disabled, onSave }) {
  const chosen = PLACES.map(() => null); // answer position per place, null = not chosen yet
  const radios = PLACES.map(() => []); // radios[place][answer]
  const hint = h("span", { class: "muted rank-hint" });
  const saveBtn = h("button", { type: "button", class: "btn btn-primary", disabled: true, onclick: () => onSave([...chosen]) }, "Save ranking");

  function choose(place, answer) {
    // If this answer already had another place, take it away from there.
    chosen.forEach((current, other) => {
      if (other !== place && current === answer) {
        chosen[other] = null;
        radios[other][answer].checked = false;
      }
    });
    chosen[place] = answer;
    update();
  }

  function update() {
    const missing = PLACES.filter((_, place) => chosen[place] === null).map((p) => p.label);
    saveBtn.disabled = disabled || missing.length > 0;
    hint.textContent = disabled ? "You can rank once every answer has finished." : missing.length ? `Still to choose: ${missing.join(", ")}.` : "";
  }

  const rows = PLACES.map((_, place) =>
    h(
      "fieldset",
      { class: "rank-place", disabled },
      h("legend", {}, medal(place + 1, " place")),
      letters.map((letter, answer) => {
        const input = h("input", { type: "radio", name: `rank-place-${place + 1}`, value: letter, onchange: () => choose(place, answer) });
        radios[place][answer] = input;
        return h("label", { class: "rank-option" }, input, letter);
      }),
    ),
  );
  update();
  return h("div", { class: "rank-picker", role: "group", "aria-label": "Rank the answers" }, h("span", { class: "rank-title" }, "Rank your top three:"), rows, h("div", { class: "rank-save" }, saveBtn, hint));
}
