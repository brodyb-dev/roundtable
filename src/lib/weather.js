// weather.js – the outside weather for the office break room's small talk.
//
// The clock comes from this PC, but weather isn't stored on a PC, so it comes from Open-Meteo
// (free, no key, no account). Off until the person types a city in Settings > Appearance.
// Sent out: the city name once (to find it on the map), then only its latitude/longitude,
// at most every 30 minutes. Never in Private mode.

import { httpFetch } from "./http.js";

const EVERY_MS = 30 * 60 * 1000;
let cache = null; // { key, at, temp, code }
let pending = null;

/** Pure: a few plain words for an Open-Meteo (WMO) weather code. */
export function weatherWords(code) {
  if (code === 0) return "clear";
  if (code <= 2) return "partly cloudy";
  if (code === 3) return "cloudy";
  if (code <= 48) return "foggy";
  if (code <= 57) return "drizzly";
  if (code <= 67) return "rainy";
  if (code <= 77) return "snowy";
  if (code <= 82) return "rainy";
  if (code <= 86) return "snowy";
  return "stormy";
}

/** Pure: something a person in the break room might say about the weather now. */
export function weatherLine({ temp, code }, rand = Math.random) {
  const t = Math.round(temp);
  const w = weatherWords(code);
  const feel = t >= 85 ? "Hot one out there." : t <= 32 ? "Bundle up if you head out." : t <= 50 ? "Chilly out." : "Not bad out.";
  const lines = [`${t} degrees and ${w} outside.`, `It's ${w} out, ${t} degrees.`, `${feel} ${t} and ${w}.`];
  if (/rain|drizz|storm/.test(w)) lines.push("Did anyone bring an umbrella?");
  if (w === "snowy") lines.push("Snow out there. Stay in and code.");
  if (w === "clear" && t > 60) lines.push(`Sunny and ${t}. Shame we're inside.`);
  return lines[Math.min(lines.length - 1, Math.floor(rand() * lines.length))];
}

/** Find a city typed by the person. Returns { name, lat, lon } or null. */
export async function findCity(text) {
  const q = String(text ?? "").split(",")[0].trim();
  if (!q) return null;
  const res = await httpFetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=en&format=json`);
  if (!res.ok) throw new Error(`The weather service answered ${res.status}.`);
  const list = (await res.json()).results ?? [];
  // "Edwardsville, IL": prefer the match whose state/country fits the part after the comma.
  const hint = String(text).split(",")[1]?.trim().toLowerCase();
  const pick = (hint && list.find((r) => [r.admin1, r.country, r.country_code].some((v) => v && (v.toLowerCase() === hint || v.toLowerCase().startsWith(hint))))) || list[0];
  return pick ? { name: [pick.name, pick.admin1].filter(Boolean).join(", "), lat: pick.latitude, lon: pick.longitude } : null;
}

/**
 * The current weather for the saved place (cached 30 minutes), or null when off, private or offline.
 * Never throws: small talk just falls back to the usual lines.
 */
export function weatherNow(settings) {
  const place = settings?.weatherPlace;
  if (!place || settings?.privateMode) return null;
  const key = `${place.lat},${place.lon}`;
  const fresh = cache?.key === key && Date.now() - cache.at < EVERY_MS;
  if (!fresh && !pending) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,weather_code&temperature_unit=fahrenheit`;
    pending = httpFetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j) => { if (j?.current) cache = { key, at: Date.now(), temp: j.current.temperature_2m, code: j.current.weather_code }; })
      .catch(() => (cache = { ...(cache?.key === key ? cache : { key, temp: null }), at: Date.now() })) // offline: keep the last reading, try again in 30 minutes
      .finally(() => (pending = null));
  }
  return cache?.key === key && cache.temp != null ? cache : null;
}
