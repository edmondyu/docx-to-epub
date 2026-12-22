import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Vitest empties CSS by default, ?raw imports of it included.
    css: true,
  },
});
