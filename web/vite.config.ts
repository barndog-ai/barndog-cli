// Builds the `barndog ui` client into dist/web/, which the CLI serves.
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/** The `barndog ui` that `pnpm web:dev` works with. */
const UI_SERVER = "http://127.0.0.1:4870";

export default defineConfig({
  root: import.meta.dirname,
  base: "/",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { "@": resolve(import.meta.dirname, "src") },
  },
  build: {
    outDir: resolve(import.meta.dirname, "../dist/web"),
    emptyOutDir: true,
    // The page is served from this machine, so one file per chunk is fine.
    chunkSizeWarningLimit: 1500,
  },
  server: {
    // `pnpm web:dev` proxies API calls to a running `barndog ui --port 4870`,
    // which answers only its own page, so they are sent as if from there. Open
    // the link it prints with Vite's address in place of its own.
    proxy: {
      "/api": {
        target: UI_SERVER,
        changeOrigin: true,
        headers: { origin: UI_SERVER },
      },
    },
  },
});
