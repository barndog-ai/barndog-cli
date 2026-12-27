// Builds the `barndog ui` client into dist/web/, which the CLI serves.
import { isBuiltin } from "node:module";
import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** The `barndog ui` that `pnpm web:dev` works with. */
const UI_SERVER = "http://127.0.0.1:4870";

/**
 * Fails the build when something the page imports needs Node. Vite would only
 * warn, and the page would open blank in the browser.
 */
const browserOnly: Plugin = {
  name: "barndog:browser-only",
  apply: "build",
  enforce: "pre",
  resolveId(source, importer) {
    if (isBuiltin(source)) {
      this.error(
        `The page can't use Node's "${source}", imported by ${importer ?? "the page"}.`,
      );
    }
  },
};

export default defineConfig({
  root: import.meta.dirname,
  base: "/",
  plugins: [browserOnly, react(), tailwindcss()],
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
