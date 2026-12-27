import { defineConfig } from "vite";
import { resolve } from "path";
import { rawCssWithoutComments } from "./vite.raw-css";
import dts from "vite-plugin-dts";

export default defineConfig({
  // The rules import files outside src, which would otherwise move the declarations under dist/src.
  plugins: [rawCssWithoutComments(), dts({ entryRoot: "src" })],
  build: {
    lib: {
      entry: resolve(__dirname, "src/index.ts"),
      formats: ["es", "cjs"],
      fileName: (format) => (format === "es" ? "index.js" : "index.cjs"),
    },
    rollupOptions: {
      external: ["jsqr", "jszip", "@xmldom/xmldom", "@likecoin/epubcheck-ts"],
    },
    sourcemap: true,
  },
});
