import { defineConfig } from "vitest/config";
import { rawCssWithoutComments } from "./vite.raw-css";

export default defineConfig({
  plugins: [rawCssWithoutComments()],
  test: {
    include: ["test/**/*.test.ts"],
    // Vitest empties CSS by default, ?raw imports of it included.
    css: true,
    // Large pictures and whole books take long on a busy machine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
