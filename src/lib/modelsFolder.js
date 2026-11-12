// modelsFolder.js – pure helpers for "Where should Ollama's models be stored?"
// (The Rust side, src-tauri/src/ollama_dir.rs, reads and saves the setting.)

/** "12.3 GB", "850 MB" – for drive space and model sizes. */
export function bytesText(bytes) {
  const gb = (bytes ?? 0) / 1024 ** 3;
  if (gb >= 1) return `${gb >= 100 ? Math.round(gb) : gb.toFixed(1)} GB`;
  return `${Math.max(0, Math.round((bytes ?? 0) / 1024 ** 2))} MB`;
}

/**
 * Turn what Rust sends back into named fields.
 * @param {[string|null, string, string, number, [string, number, number][]]} raw
 */
export function parseInfo(raw) {
  const [saved, defaultDir, current, sizeBytes, drives] = raw ?? [];
  return {
    saved: saved ?? null,
    defaultDir: defaultDir ?? "",
    current: current ?? defaultDir ?? "",
    sizeBytes: sizeBytes ?? 0,
    drives: (drives ?? []).map(([mount, free, total]) => ({ mount, free, total })),
  };
}

/** Which drive a folder is on (the longest matching mount point), or null. */
export function driveOf(folder, drives) {
  const f = (folder ?? "").toLowerCase();
  return [...drives].sort((a, b) => b.mount.length - a.mount.length).find((d) => f.startsWith(d.mount.toLowerCase())) ?? null;
}

/**
 * A ready-made folder on each drive with room for models (at least `minFreeGb` free),
 * most free space first, e.g. "D:\Ollama\models". The drive in use now is left out.
 */
export function suggestedFolders(drives, currentFolder, minFreeGb = 20) {
  const here = driveOf(currentFolder, drives)?.mount;
  return drives
    .filter((d) => d.mount !== here && d.free >= minFreeGb * 1024 ** 3)
    .sort((a, b) => b.free - a.free)
    .map((d) => ({ ...d, folder: /^[a-z]:\\$/i.test(d.mount) ? `${d.mount}Ollama\\models` : `${d.mount.replace(/\/$/, "")}/Ollama/models` }));
}
