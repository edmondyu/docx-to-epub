import { defineConfig } from "vite";
import { resolve } from "path";
import { rawCssWithoutComments } from "./vite.raw-css";

// The CLI is Node only and self-contained, with no declarations.
export default defineConfig({
  plugins: [rawCssWithoutComments()],
  build: {
    target: "node24",
    lib: {
      entry: resolve(__dirname, "src/cli.ts"),
      formats: ["es"],
      fileName: () => "cli.js",
    },
    rollupOptions: {
      external: ["jsqr", "jszip", "@xmldom/xmldom", "@likecoin/epubcheck-ts", "sharp", /^node:/],
    },
    sourcemap: true,
    emptyOutDir: false,
  },
});
