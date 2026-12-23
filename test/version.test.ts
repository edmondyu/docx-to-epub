import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/index.js";

describe("VERSION", () => {
  it("is package.json's version, so the two cannot drift", async () => {
    const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });

  it("is read from package.json, not written out", async () => {
    const source = await readFile(new URL("../src/version.ts", import.meta.url), "utf8");
    expect(source).toContain("package.json");
  });
});
