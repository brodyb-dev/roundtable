// Vite config. Vite is the dev server + bundler for the web part of the app.
// The settings below are the ones Tauri expects.
import { defineConfig } from "vite";

export default defineConfig({
  // Keep Rust/Tauri errors visible in the terminal (don't wipe the screen).
  clearScreen: false,
  server: {
    port: 1420, // tauri.conf.json points at this port
    strictPort: true, // fail instead of silently picking another port
    watch: {
      // Don't reload the page when Rust files change.
      ignored: ["**/src-tauri/**"],
    },
  },
});
