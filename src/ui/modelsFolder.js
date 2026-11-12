// modelsFolder.js – the "Where should models be stored?" dialog (Settings > Models and the setup wizard).
// Models are what fill a drive (2–40 GB each), so this lets people put them on a
// bigger drive. It saves Ollama's OLLAMA_MODELS setting; Ollama must restart to use it.
// Existing models are never moved or deleted here (the person decides).

import { h, render, announce } from "./dom.js";
import { infoDialog } from "./focus.js";
import { isTauri } from "../lib/http.js";
import { bytesText, parseInfo, driveOf, suggestedFolders } from "../lib/modelsFolder.js";

export async function openModelsFolderDialog() {
  const body = h("div", { class: "models-folder" });
  const close = infoDialog({ title: "Where should models be stored?", content: body });
  if (!isTauri()) {
    render(body, h("p", { class: "muted" }, "Choosing the models folder works in the desktop app only."));
    return close;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const draw = async (message) => {
    let info;
    try {
      info = parseInfo(await invoke("ollama_models_info"));
    } catch (err) {
      return render(body, h("p", { class: "muted" }, `Couldn't read the folder setting (${err}).`));
    }
    const here = driveOf(info.current, info.drives);
    const input = h("input", { class: "input", value: info.current, "aria-label": "Models folder", spellcheck: "false" });
    const status = h("p", { class: "muted", role: "status" }, message ?? "");
    const save = async (folder) => {
      try {
        await invoke("set_ollama_models_dir", { path: folder });
      } catch (err) {
        status.textContent = String(err);
        return;
      }
      announce("Models folder saved");
      draw(
        folder
          ? `Saved. New models will go to ${folder} once Ollama restarts: quit Ollama from the taskbar tray (bottom right), then start it again from the Start menu.`
          : "Saved. Ollama will use its normal folder again once it restarts.",
      );
    };
    render(
      body,
      h("p", {}, "Each local model is 2–40 GB, so a drive with lots of free space is best."),
      h(
        "p",
        { class: "muted" },
        `Now: ${info.current}${info.saved ? "" : " (Ollama's normal folder)"}`,
        h("br"),
        `Models there use ${bytesText(info.sizeBytes)}`,
        here ? ` · ${bytesText(here.free)} free on ${here.mount}` : "",
      ),
      h("h3", { class: "addai-group" }, "Drives on this PC"),
      h(
        "ul",
        { class: "drive-list" },
        info.drives.map((d) => h("li", {}, h("strong", {}, d.mount), ` ${bytesText(d.free)} free of ${bytesText(d.total)}`)),
      ),
      suggestedFolders(info.drives, info.current).length
        ? h(
            "div",
            { class: "row-actions" },
            suggestedFolders(info.drives, info.current).map((s) => h("button", { type: "button", class: "btn", onclick: () => (input.value = s.folder) }, `Use ${s.folder}`)),
          )
        : null,
      h("label", { class: "field" }, h("span", {}, "Folder for new models"), input),
      h(
        "div",
        { class: "row-actions" },
        h("button", { type: "button", class: "btn btn-primary", onclick: () => save(input.value.trim()) }, "Save folder"),
        info.saved ? h("button", { type: "button", class: "btn", onclick: () => save("") }, "Go back to the normal folder") : null,
      ),
      status,
      h(
        "p",
        { class: "faint" },
        `Models already downloaded stay where they are (${bytesText(info.sizeBytes)}). To move them, quit Ollama, move the contents of the old folder into the new one, then start Ollama. Or download them again and delete the old folder.`,
      ),
    );
  };
  await draw();
  return close;
}
