import { describe, expect, it } from "vitest";
import { printFontItems } from "../../src/idml/print-font.js";
import type { BookPara } from "../../src/idml/read.js";
import type { PdfPictures, PdfSource } from "../../src/tables/pdf.js";

const LINE = "溪水流過山谷燈籠在橋上亮了一整晚天亮前沒有人經過".repeat(12);
/** What is told of a book in one font that its PDF has under another name. */
const told = (font: string, name: string, odd?: string): Promise<string[]> => {
  const text = [{ size: 10, page: 0, place: { page: 0, at: 0 }, inlines: [{ kind: "text", text: LINE, marks: { font } }], ...(odd && { oddFonts: new Map([[odd, LINE.length]]) }) }] as unknown as BookPara[];
  const items = [{ str: LINE, fontName: "f1", transform: [10, 0, 0, 10, 0, 0], width: 10 }, { str: "山谷".repeat(300), fontName: "f2", transform: [20, 0, 0, 20, 0, 0], width: 10 }];
  const pdf = { numPages: 1, page: () => Promise.resolve({ view: [], items }) } as unknown as PdfSource;
  return printFontItems(pdf, [{ images: [], drawings: [], fonts: { f1: name, f2: "ABCDEF+DFKai" } } as PdfPictures], text, 10, () => 1).then((all) => all.map(({ message }) => message));
};

describe("the font of the text", () => {
  it("is told of where print has another kind", async () => {
    expect((await told("m", "ABCDEF+MicrosoftJhengHei"))[0]).toContain("INDD 是明體（宋體），PDF 是黑體");
  });
  it("is nothing to tell of where it is the same, or where either has a name that tells nothing", async () => {
    expect(await told("g", "ABCDEF+MicrosoftJhengHei")).toEqual([]);
    expect(await told("m", "ABCDEF+F1")).toEqual([]);
    expect(await told("m", "ABCDEF+MicrosoftJhengHei", "山谷手寫")).toEqual([]);
  });
});
