// keys.js – pure helpers for connecting cloud services (Claude, DeepSeek).
// The key itself is stored by state.js in the "apiKeys" store, as before.

export const SERVICES = {
  claude: {
    name: "Claude",
    company: "Anthropic",
    signInUrl: "https://platform.claude.com/settings/keys",
    prefix: "sk-ant-",
  },
  deepseek: {
    name: "DeepSeek",
    company: "DeepSeek",
    signInUrl: "https://platform.deepseek.com/api_keys",
    prefix: "sk-",
  },
};

/**
 * Tidy a pasted key: remove spaces, line breaks and surrounding quotes that
 * often come along when copying from a web page.
 */
export function cleanPastedKey(text) {
  return String(text ?? "")
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, "");
}

/**
 * A quick check before we test the key online, so obvious mistakes get a
 * clear message without a network call.
 * @returns {{ok: true} | {ok: false, message: string}}
 */
export function checkKeyShape(provider, key) {
  const service = SERVICES[provider];
  if (!key) return { ok: false, message: "Paste your key into the box first." };
  if (key.length < 20) return { ok: false, message: "That looks too short to be a key. Copy the whole key and paste it again." };
  if (service && !key.startsWith(service.prefix)) {
    return { ok: false, message: `${service.name} keys start with "${service.prefix}". Check that you copied the right thing.` };
  }
  return { ok: true };
}

/** "Connected: key ending 9f2a" or "Not connected". */
export function connectionStatus(key) {
  const k = (key ?? "").trim();
  return k ? `Connected: key ending ${k.slice(-4)}` : "Not connected";
}
