import { describe, expect, it } from "vitest";
import { openDocx } from "../../src/docx/package.js";
import { StyleResolver } from "../../src/docx/styles.js";
import { makeDocx, type StyleSpec } from "../helpers/make-docx.js";

const resolver = async (styles: StyleSpec[] = []): Promise<StyleResolver> =>
  new StyleResolver((await openDocx(await makeDocx({ paragraphs: [], styles }))).styles);

describe("StyleResolver.nameOf", () => {
  it("returns UI names for built-in styles, as python-docx does", async () => {
    const styles = await resolver([{ id: "Mine", name: "My style" }]);
    expect(styles.nameOf("Heading1")).toBe("Heading 1");
    expect(styles.nameOf("Title")).toBe("Title");
    expect(styles.nameOf("Mine")).toBe("My style");
  });

  it("falls back to the default paragraph style", async () => {
    const styles = await resolver();
    expect(styles.nameOf("Missing")).toBe("Normal");
    expect(styles.nameOf("")).toBe("Normal");
    expect(new StyleResolver(null).nameOf("Missing")).toBe("");
  });
});

describe("StyleResolver.headingLevel", () => {
  it("recognises built-in, Chinese and outline-level headings", async () => {
    const styles = await resolver([
      { id: "a1", name: "標題 1" },
      { id: "a2", name: "標題 2" },
      { id: "Outline", name: "章名", outlineLvl: 0 },
      { id: "Outline3", name: "節名", outlineLvl: 2 },
      { id: "Body", name: "內文層級", outlineLvl: 9 },
      { id: "Derived", name: "章名延伸", basedOn: "Heading2" },
      { id: "Heading4", name: "heading 4", basedOn: "Heading3" },
    ]);
    expect(styles.headingLevel("Heading1")).toBe(1);
    expect(styles.headingLevel("Heading3")).toBe(3);
    expect(styles.headingLevel("a1")).toBe(1);
    expect(styles.headingLevel("a2")).toBe(2);
    expect(styles.headingLevel("Outline")).toBe(1);
    expect(styles.headingLevel("Outline3")).toBe(3);
    expect(styles.headingLevel("Derived")).toBe(2);
    expect(styles.headingLevel("Heading4")).toBe(0);
    expect(styles.headingLevel("Body")).toBe(0);
    expect(styles.headingLevel("Normal")).toBe(0);
    expect(styles.headingLevel("Title")).toBe(0);
    expect(styles.headingLevel("Missing")).toBe(0);
  });
});

describe("StyleResolver.flag", () => {
  it("inherits along basedOn and lets the nearest style win", async () => {
    const styles = await resolver([
      { id: "Parent", name: "Parent", vanish: true },
      { id: "Child", name: "Child", basedOn: "Parent" },
      { id: "Shown", name: "Shown", basedOn: "Child", vanish: false },
    ]);
    expect(styles.flag("Child", "vanish")).toBe(true);
    expect(styles.flag("Shown", "vanish")).toBe(false);
    expect(styles.flag("Normal", "vanish")).toBeNull();
    expect(styles.flag("Missing", "vanish")).toBeNull();
  });

  it("stops after 20 styles, which also ends a basedOn cycle", async () => {
    const chain: StyleSpec[] = Array.from({ length: 21 }, (_, i) => ({
      id: `S${i}`,
      name: `S${i}`,
      basedOn: `S${i + 1}`,
    }));
    const styles = await resolver([
      ...chain,
      { id: "S21", name: "S21", vanish: true },
      { id: "Loop", name: "Loop", basedOn: "Loop" },
    ]);
    expect(styles.flag("S2", "vanish")).toBe(true);
    expect(styles.flag("S1", "vanish")).toBeNull();
    expect(styles.flag("Loop", "vanish")).toBeNull();
  });
});

describe("StyleResolver default paragraph style", () => {
  it("answers name, heading level and flags for a missing or unknown id", async () => {
    const styles = await resolver([{ id: "Normal", name: "Normal", outlineLvl: 1, vanish: true }]);
    for (const id of ["", "Missing"]) {
      expect(styles.nameOf(id)).toBe("Normal");
      expect(styles.headingLevel(id)).toBe(2);
      expect(styles.flag(id, "vanish")).toBe(true);
      expect(styles.characterFlag(id, "vanish")).toBeNull();
    }
  });
});
