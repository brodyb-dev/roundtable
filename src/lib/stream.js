// stream.js – read a streaming HTTP response one line at a time.
//
// Ollama (NDJSON) and DeepSeek (SSE) both send their answer as many small
// lines of text. Network chunks don't line up with lines, so a chunk can end
// in the middle of a line. `splitLines` keeps the unfinished part ("rest")
// and glues it to the next chunk.

/**
 * Split text into complete lines plus a leftover partial line.
 * @param {string} buffer
 * @returns {{lines: string[], rest: string}}
 * @example splitLines('a\nb\nc') -> { lines: ["a", "b"], rest: "c" }
 */
export function splitLines(buffer) {
  const parts = buffer.split(/\r?\n/);
  const rest = parts.pop(); // the last piece has no newline yet
  return { lines: parts, rest };
}

/**
 * Call `onLine(line)` for every line in a fetch Response body.
 * NEW CONCEPT – a "reader" pulls the body in chunks (Uint8Array bytes);
 * TextDecoder turns bytes into text. `{stream: true}` handles letters
 * (like é or emoji) whose bytes are split across two chunks.
 */
export async function readLines(response, onLine) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { lines, rest } = splitLines(buffer);
    buffer = rest;
    for (const line of lines) onLine(line);
  }
  buffer += decoder.decode(); // flush any last bytes
  if (buffer.trim()) onLine(buffer);
}
