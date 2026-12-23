import { defineConfig } from "vite";
import { resolve } from "path";
import { rawCssWithoutComments } from "./vite.raw-css";

// The AI rules alone, for a server that only labels structure; vite.config.ts emits the declarations.
export default defineConfig({
  plugins: [rawCssWithoutComments()],
  build: {
    lib: {
      entry: resolve(__dirname, "src/rules/index.ts"),
      formats: ["es", "cjs"],
      fileName: (format) => (format === "es" ? "rules.js" : "rules.cjs"),
    },
    sourcemap: true,
    emptyOutDir: false,
  },
});
