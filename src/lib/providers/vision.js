// providers/vision.js – pictures in messages, in each AI service's own format.
//
// Inside Roundtable a message is { role, content: "text", images?: [...] },
// where each image is { name, mediaType: "image/jpeg", data: "<base64>" }.
// `content` always stays plain text, so older code (and older saved chats)
// that reads msg.content as a string keeps working. Pictures ride alongside.
//
// Each service wants pictures in a different shape, so these pure functions
// build that shape just before sending. They're tested in tests/pictures.test.js.
//
// NEW CONCEPT – base64: a way to write any bytes (like a picture) as plain
// letters and numbers, so it can travel inside JSON text.

/** Does any message carry pictures? (Then the request sends pictures.) */
export function hasImages(messages) {
  return (messages ?? []).some((m) => m.images?.length);
}

/**
 * Does the newest question carry pictures? Only then do we tell the person
 * "this AI can't see pictures" (chip and banner). Pictures from earlier in the
 * chat are still left out for text-only AIs, but quietly: the person already
 * heard about them when they were sent.
 */
export function latestHasImages(messages) {
  const last = (messages ?? []).findLast((m) => m.role === "user");
  return Boolean(last?.images?.length);
}

/**
 * Can this model look at pictures?
 * - "yes": send pictures.
 * - "no": send the text only (and tell the user).
 * - "try": we can't know ahead of time (services in "Add an AI" host many
 *   models), so send pictures and fall back to text only if the service refuses.
 */
export function imageSupport(model) {
  if (!model) return "no";
  if (model.provider === "claude") return "yes";
  if (model.provider === "ollama") return model.canSee ? "yes" : "no";
  if (model.provider === "compat") return "try";
  return "no"; // DeepSeek's chat API and the subscription apps take text only
}

/** The note that stands in for a picture the AI can't see. */
function unseenNote(images) {
  const names = images.map((img) => img.name || "picture").join(", ");
  return `[The person attached ${images.length === 1 ? "a picture" : `${images.length} pictures`} (${names}), but you can't see pictures, so only this text was sent.]`;
}

/**
 * Messages with the pictures removed, for AIs that read text only. A message
 * that had pictures gets a short note, so the AI knows something was left out
 * (and an only-a-picture message isn't empty, which some services reject).
 */
export function stripImages(messages) {
  return messages.map((m) => {
    if (!m.images?.length) return { role: m.role, content: m.content };
    const text = (m.content ?? "").trim();
    return { role: m.role, content: text ? `${text}\n\n${unseenNote(m.images)}` : unseenNote(m.images) };
  });
}

/**
 * Claude (Anthropic SDK): content becomes a list of "blocks", pictures first,
 * then the text. Messages without pictures stay as plain text.
 */
export function toClaudeMessages(messages) {
  return messages.map((m) => {
    if (!m.images?.length) return { role: m.role, content: m.content };
    const blocks = m.images.map((img) => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } }));
    if (m.content?.trim()) blocks.push({ type: "text", text: m.content });
    return { role: m.role, content: blocks };
  });
}

/**
 * OpenAI-compatible services (ChatGPT, Gemini, Grok, OpenRouter, ...): content
 * becomes a list of parts; each picture is a "data URL" (data:image/jpeg;base64,...).
 */
export function toOpenAiMessages(messages) {
  return messages.map((m) => {
    if (!m.images?.length) return { role: m.role, content: m.content };
    const parts = m.content?.trim() ? [{ type: "text", text: m.content }] : [];
    for (const img of m.images) parts.push({ type: "image_url", image_url: { url: `data:${img.mediaType};base64,${img.data}` } });
    return { role: m.role, content: parts };
  });
}

/** Ollama: the text stays as it is, and the pictures go in an `images` list of plain base64. */
export function toOllamaMessages(messages) {
  return messages.map((m) => (m.images?.length ? { role: m.role, content: m.content ?? "", images: m.images.map((img) => img.data) } : { role: m.role, content: m.content }));
}

/**
 * The text of a message's content, whatever its shape: a string, or a list of
 * parts/blocks (only the text parts count). Used for token estimates, so a
 * picture's base64 letters are never counted as words.
 */
export function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text")
    .map((part) => part.text ?? "")
    .join(" ");
}

/**
 * Ollama model names that are known to see pictures. Used only when Ollama is
 * too old to report a model's "vision" ability itself.
 */
const VISION_NAMES = /llava|bakllava|vision|moondream|minicpm-v|gemma3|qwen2\.5-?vl|qwen3-vl|granite3\.2-vision|llama4|mistral-small3\.[12]/i;

/** Pure: can this Ollama model see pictures? `capabilities` is from Ollama's /api/tags (newer versions). */
export function ollamaCanSee(name, capabilities) {
  if (Array.isArray(capabilities) && capabilities.length) return capabilities.includes("vision");
  return VISION_NAMES.test(name ?? "");
}
