import { defineConfig } from "vitest/config";
import { rawCssWithoutComments } from "./vite.raw-css";

export default defineConfig({
  plugins: [rawCssWithoutComments()],
  test: {
    include: ["test/**/*.test.ts"],
    // Vitest empties CSS by default, ?raw imports of it included.
    css: true,
  },
});
