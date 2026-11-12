// documents.js – pull the text out of PDF and Word (.docx) files, inside the app.
// Nothing is uploaded anywhere: the file is read on this PC, and only its text
// is sent to the AI, the same way as a .txt file card.
//
// NEW CONCEPT – `await import("...")` (a "dynamic import") loads a library only
// when it's first needed. The PDF and Word readers are fairly big, so they're
// not loaded at startup; they load the first time someone attaches one of those
// files (this keeps startup fast and memory low on modest PCs).

import { extensionOf, DOCUMENT_TYPES } from "./files.js";

/**
 * Read a PDF or .docx file and return its text.
 * @param {File} file
 * @returns {Promise<{text: string, pages?: number, kind: "PDF"|"Word"}>}
 */
export async function extractDocumentText(file) {
  const ext = extensionOf(file.name);
  const kind = DOCUMENT_TYPES[ext];
  const data = await file.arrayBuffer();
  if (ext === ".pdf") return { ...(await pdfText(data)), kind };
  if (ext === ".docx") return { text: await docxText(data), kind };
  throw new Error(`${file.name} isn't a PDF or Word file.`);
}

let pdfjs = null; // the PDF library, once loaded

async function pdfText(data) {
  if (!pdfjs) {
    pdfjs = await import("pdfjs-dist");
    // The PDF reader does its work in a "worker" (a background thread), so the
    // window stays responsive. `?url` asks Vite for the worker file's address.
    const { default: workerUrl } = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  }
  // isEvalSupported: false = never run code from inside the PDF (safer, and the app's CSP forbids it anyway).
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      // Each item is a run of text; `hasEOL` marks the end of a line.
      pages.push(content.items.map((item) => (item.str ?? "") + (item.hasEOL ? "\n" : "")).join(""));
      page.cleanup();
    }
    return { text: pages.join("\n\n").replace(/[ \t]+\n/g, "\n").trim(), pages: doc.numPages };
  } finally {
    await doc.destroy(); // free the memory straight away
  }
}

async function docxText(data) {
  // mammoth's ready-made browser version (no Node.js parts needed).
  const mammoth = (await import("mammoth/mammoth.browser.js")).default;
  const result = await mammoth.extractRawText({ arrayBuffer: data });
  return result.value.replace(/\n{3,}/g, "\n\n").trim();
}
