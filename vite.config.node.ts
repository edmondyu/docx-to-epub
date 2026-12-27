import { defineConfig } from "vite";
import { resolve } from "path";
import { rawCssWithoutComments } from "./vite.raw-css";
import dts from "vite-plugin-dts";

export default defineConfig({
  // The rules import files outside src, which would otherwise move the declarations under dist/src.
  plugins: [rawCssWithoutComments(), dts({ entryRoot: "src" })],
  build: {
    target: "node24",
    lib: {
      entry: resolve(__dirname, "src/node.ts"),
      formats: ["es", "cjs"],
      fileName: (format) => (format === "es" ? "node.js" : "node.cjs"),
    },
    rollupOptions: {
      external: ["jsqr", "jszip", "@xmldom/xmldom", "@likecoin/epubcheck-ts", "sharp", /^node:/],
    },
    sourcemap: true,
    emptyOutDir: false,
  },
});
