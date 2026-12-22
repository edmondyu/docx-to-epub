import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as {
  exports: Record<string, unknown>;
  devDependencies: Record<string, string>;
};

describe("package.json", () => {
  it("exports itself", () => {
    expect(pkg.exports["./package.json"]).toBe("./package.json");
  });

  // The declarations are ES modules, so pointing require at them would misstate the CommonJS build.
  it("types only the import condition of each entry", () => {
    for (const [name, entry] of Object.entries(pkg.exports)) {
      if (name === "./package.json") continue;
      const { import: esm, require: cjs } = entry as { import: { types: string; default: string }; require: unknown };
      expect(esm.types, name).toMatch(/\.d\.ts$/);
      expect(esm.default, name).toMatch(/\.js$/);
      expect(cjs, name).toMatch(/\.cjs$/);
    }
  });

  it("lists vite-node, which the CLI tests and parity script run", () => {
    expect(pkg.devDependencies["vite-node"]).toBeDefined();
  });
});
