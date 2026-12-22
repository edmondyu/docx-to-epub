import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { houseAppendix, measureColophonColumn } from "../../src/epub/css.js";
import { writeEpub } from "../../src/epub/zip.js";
import { chapter } from "../helpers/book.js";

const colophon = (...lines: string[]): string =>
  ['<div class="copyright">', ...lines.map((line) => `<p>${line}</p>`), "</div>"].join("\n");

describe("measureColophonColumn", () => {
  it("takes the modal label width, the colon included", () => {
    const html = colophon("作　者：甲", "編　輯：乙", "出版者：丙", "A very long label: x", "沒有冒號");
    expect(measureColophonColumn([chapter("版權", { html })])).toBe(4);
  });

  it("counts ASCII as half", () => {
    const html = colophon("ISBN：1", "ISBN：2", "ISBN: 3");
    expect(measureColophonColumn([chapter("版權", { html })])).toBe(3);
  });

  it("is 0 without a repeating column or a colophon", () => {
    const html = colophon("作者：甲", "出版者：乙", "地址一二三：丙");
    expect(measureColophonColumn([chapter("版權", { html })])).toBe(0);
    expect(measureColophonColumn([chapter("章", { html: "<p>甲：乙</p>\n<p>甲：乙</p>\n<p>甲：乙</p>" })])).toBe(0);
  });
});

describe("houseAppendix", () => {
  it("is empty for a 明體 book without a colophon column", () => {
    expect(houseAppendix({ dominantFont: "m", colophonEm: 0 })).toBe("");
  });

  it("re-points the body font and hangs the colophon", () => {
    const css = houseAppendix({ dominantFont: "g", colophonEm: 4.5 });
    expect(css).toContain('p { font-family: "Microsoft JhengHei",');
    expect(css).toContain("  padding-inline-start: 4.5em;\n");
    expect(houseAppendix({ dominantFont: "k", colophonEm: 0 })).toContain('p { font-family: "DFKai-SB",');
  });
});

describe("written stylesheets", () => {
  it("carry no comments, which hold internal notes", async () => {
    const epub = await writeEpub({
      meta: { title: "書", author: "某" },
      chapters: [chapter("章")],
      images: [],
      houseAppendix: houseAppendix({ dominantFont: "g", colophonEm: 4.5 }),
    });
    const zip = await JSZip.loadAsync(epub);
    const sheets = zip.file(/\.css$/);
    expect(sheets.length).toBeGreaterThan(5);
    for (const sheet of sheets) {
      const css = await sheet.async("string");
      expect(css, sheet.name).not.toContain("/*");
      expect(css, sheet.name).not.toMatch(/TAS-\d/);
    }
  });
});
