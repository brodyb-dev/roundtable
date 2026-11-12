// http.js – one `fetch` that works everywhere.
//
// Inside the Tauri app we use the HTTP plugin's fetch. It runs the request
// from Rust, not from the web page, so the browser's CORS rules don't block
// calls to Ollama or cloud APIs. In a normal browser (`npm run dev`) or in
// Node (tests), we fall back to the built-in fetch.
//
// NEW CONCEPT – dynamic import: `await import("...")` loads a module only when
// this line runs. We use it so the Tauri plugin is never loaded in a browser.

/** True when running inside the Tauri desktop app. */
export function isTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Same arguments and return value as the standard `fetch(url, options)`.
 * Safe to pass to libraries that accept a custom fetch (e.g. the Claude SDK).
 */
export async function httpFetch(input, init) {
  if (isTauri()) {
    const { fetch: tauriFetch } = await import("@tauri-apps/plugin-http");
    return tauriFetch(input, init);
  }
  return globalThis.fetch(input, init);
}
