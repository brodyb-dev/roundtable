import { test } from "node:test";
import assert from "node:assert/strict";
import { weatherWords, weatherLine, weatherNow } from "../src/lib/weather.js";

test("weather codes become plain words, and a line names the temperature", () => {
  assert.equal(weatherWords(0), "clear");
  assert.equal(weatherWords(63), "rainy");
  assert.equal(weatherWords(73), "snowy");
  assert.equal(weatherWords(95), "stormy");
  assert.match(weatherLine({ temp: 67.6, code: 0 }, () => 0), /68 degrees and clear/);
});

test("weather is off without a city and in Private mode (no network call)", () => {
  assert.equal(weatherNow({}), null);
  assert.equal(weatherNow({ weatherPlace: { name: "X", lat: 1, lon: 2 }, privateMode: true }), null);
});
