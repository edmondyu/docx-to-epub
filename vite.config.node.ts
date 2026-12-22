import { defineConfig } from "vite";
import { resolve } from "path";
import dts from "vite-plugin-dts";

export default defineConfig({
  plugins: [dts()],
  build: {
    target: "node24",
    lib: {
      entry: resolve(__dirname, "src/node.ts"),
      formats: ["es", "cjs"],
      fileName: (format) => (format === "es" ? "node.js" : "node.cjs"),
    },
    rollupOptions: {
      external: ["jszip", "@xmldom/xmldom", "@likecoin/epubcheck-ts", "sharp", /^node:/],
    },
    sourcemap: true,
    emptyOutDir: false,
  },
});
