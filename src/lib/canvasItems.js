// canvasItems.js – which parts of an answer can open in the canvas (pure, tested).
// Kept apart from ui/canvas.js so the chat only loads the canvas when it opens.

/** Pure: the things in an answer worth opening in the canvas: [{ kind, title, content, lang }]. */
export function canvasItems(text, images = []) {
  const items = [];
  const fence = /^```([\w+#-]*)[^\n]*\n([\s\S]*?)^```/gm;
  let m;
  while ((m = fence.exec(String(text ?? "")))) {
    const lang = m[1].toLowerCase();
    const code = m[2];
    if (lang === "html" || (/^\s*<!doctype html|^\s*<html/i.test(code) && !lang)) items.push({ kind: "page", title: "Web page", content: code, lang: "html" });
    else if (lang === "svg" || /^\s*<svg[\s>]/i.test(code)) items.push({ kind: "page", title: "Drawing (SVG)", content: code, lang: "svg" });
    else if (code.split("\n").length >= 25) items.push({ kind: "code", title: `${lang || "Code"} (${code.split("\n").length} lines)`, content: code, lang });
  }
  for (const img of images ?? []) items.push({ kind: "image", title: "Picture", content: img });
  if (!items.length && String(text ?? "").length > 4000) items.push({ kind: "doc", title: "Document", content: text });
  return items;
}

