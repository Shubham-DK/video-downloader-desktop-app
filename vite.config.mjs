import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: "app",
  // Electron loads the production build straight off disk, so every asset URL
  // must be relative rather than rooted at "/".
  base: "./",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": path.resolve(here, "app/src") },
  },
  build: {
    outDir: path.resolve(here, "dist-renderer"),
    emptyOutDir: true,
    // Electron ships a known-modern Chromium, so there is no legacy target.
    target: "chrome128",
  },
  server: { port: 5173, strictPort: true },
});
