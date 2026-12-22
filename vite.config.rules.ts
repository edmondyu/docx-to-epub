import { defineConfig } from "vite";
import { resolve } from "path";

// The AI rules alone, for a server that only labels structure; vite.config.ts emits the declarations.
export default defineConfig({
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
