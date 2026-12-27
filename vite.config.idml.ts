import { defineConfig } from "vite";
import { resolve } from "path";
import { rawCssWithoutComments } from "./vite.raw-css";

// Books from InDesign, apart from the main entry as few need both; vite.config.ts emits the declarations.
export default defineConfig({
  plugins: [rawCssWithoutComments()],
  build: {
    lib: {
      entry: resolve(__dirname, "src/idml/index.ts"),
      formats: ["es", "cjs"],
      fileName: (format) => (format === "es" ? "idml.js" : "idml.cjs"),
    },
    rollupOptions: {
      external: ["jsqr", "jszip", "@xmldom/xmldom", "@likecoin/epubcheck-ts"],
    },
    sourcemap: true,
    emptyOutDir: false,
  },
});
