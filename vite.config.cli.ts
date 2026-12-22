import { defineConfig } from "vite";
import { resolve } from "path";

// The CLI is Node only and self-contained, with no declarations.
export default defineConfig({
  build: {
    target: "node24",
    lib: {
      entry: resolve(__dirname, "src/cli.ts"),
      formats: ["es"],
      fileName: () => "cli.js",
    },
    rollupOptions: {
      external: ["jszip", "@xmldom/xmldom", "@likecoin/epubcheck-ts", "sharp", /^node:/],
    },
    sourcemap: true,
    emptyOutDir: false,
  },
});
