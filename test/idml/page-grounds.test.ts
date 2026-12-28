import { describe, expect, it } from "vitest";
import { printedContents } from "../../src/idml/headings.js";
import { addBanners, bannerText, tintOf, tintedParts } from "../../src/idml/page-grounds.js";
import { readPrint } from "../../src/idml/print.js";
import type { BookPara } from "../../src/idml/read.js";
import type { ParaInfo } from "../../src/types.js";
import { fakePdf } from "../helpers/make-idml.js";

const page = (colour: number[], at: (x: number, y: number) => number[] | null = () => null) => {
  const [width, height] = [40, 60];
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([...(at(x, y) ?? colour), 255], (y * width + x) * 4);
  return { data, width, height };
};
const para = (text: string, on: number, more: Partial<BookPara> = {}): BookPara => ({ inlines: [{ kind: "text", text, marks: {} }], page: on, place: null, isPicture: false, ...more }) as unknown as BookPara;
const LONG = "山谷的早上很安靜。".repeat(6);

describe("the ground of a page", () => {
  it("is told from paper, a picture and a dark page", () => {
    expect(tintOf(page([244, 244, 244]), 2)).toEqual([244, 244, 244]);
    expect(tintOf(page([255, 255, 255]), 2)).toBeNull();
    expect(tintOf(page([20, 20, 20]), 2)).toBeNull();
    expect(tintOf(page([244, 244, 244], (x) => (x % 2 ? [120, 200, 90] : null)), 2)).toBeNull();
  });
  it("is told where white is drawn on it, and where it fades a little", () => {
    expect(tintOf(page([244, 244, 244], (x, y) => (x > 10 && x < 30 && y > 10 && y < 30 ? [255, 255, 255] : null)), 2)).not.toBeNull();
    expect(tintOf(page([244, 244, 244], (_, y) => (y < 10 ? [248, 248, 248] : null)), 2)).not.toBeNull();
  });
});

describe("a banner", () => {
  it("is read from left to right where its letters overlap in height", () => {
    expect(bannerText([{ text: "漁網", x: 60, y: 120, size: 18, end: 96 }, { text: "山谷", x: 10, y: 112, size: 24, end: 58 }])).toBe("山谷漁網");
  });
  it("is not guessed where nothing tells the order", () => {
    expect(bannerText([{ text: "山谷", x: 10, y: 60, size: 24, end: 58 }, { text: "漁網", x: 60, y: 120, size: 18, end: 96 }])).toBeNull();
    expect(bannerText([{ text: "山谷", x: 10, y: 112, size: 24, end: 58 }, { text: "漁網", x: 30, y: 116, size: 18, end: 66 }])).toBeNull();
  });
});

describe("the parts on tinted pages", () => {
  const banner = (on: number) => para("山谷", on, { isBanner: true });
  const chapter = para("第一章", 0);
  const plain = Array.from({ length: 6 }, (_, at) => para(LONG, at + 1));
  const parts = (own: BookPara[], tinted: number[], reachOf = ({ page: on }: BookPara) => on, grounds: Record<number, number> = {}) => tintedParts(own, [{ title: chapter, own }], new Map(tinted.map((on) => [on, grounds[on] ?? 0])), (one) => !!one.isBanner, reachOf);

  it("begin at their titles, each at its own", () => {
    const own = [...plain, banner(7), para(LONG, 7), banner(8), para(LONG, 8)];
    expect(parts(own, [7, 8]).parts).toEqual([own.slice(6, 8), own.slice(8)]);
  });
  it("are not told of where whole chapters or most pages are so", () => {
    const chapters = [{ title: chapter, own: plain }, { title: para("第二章", 7), own: [para(LONG, 8)] }];
    expect(tintedParts([], chapters, new Map([[8, 0]]), () => false, ({ page: on }) => on).parts).toEqual([]);
    expect(parts([plain[0]!, banner(2), para(LONG, 2), para(LONG, 3)], [2, 3]).parts).toEqual([]);
  });
  it("are told of by each ground of the book, where one has whole chapters and another parts of them", () => {
    const own = [...plain, banner(7), para(LONG, 7)];
    const whole = [para(LONG, 12)];
    const runs = [{ title: chapter, own }, { title: para("第二章", 10), own: whole }];
    const found = (ground: number) => tintedParts([], runs, new Map([[7, 0], [12, ground]]), (one) => !!one.isBanner, ({ page: on }) => on).parts;
    expect(found(1)).toEqual([own.slice(6)]);
    expect(found(0)).toEqual([own.slice(6), whole]);
  });
  it("are two where another ground begins", () => {
    const own = [...plain, banner(7), para(LONG, 7), para("木橋", 8, { isBanner: true }), para(LONG, 8)];
    expect(parts(own, [7, 8], undefined, { 8: 1 }).parts).toEqual([own.slice(6, 8), own.slice(8)]);
  });
  it("are left as they are where text runs into them", () => {
    const own = [...plain, banner(7), para(LONG, 7)];
    const found = parts(own, [7], (one) => (one === plain[5] ? 7 : one.page));
    expect(found.parts).toEqual([]);
    expect(found.unsure).toEqual([7]);
  });
});

describe("a printed list of contents", () => {
  it("has the pages of the front matter in Roman numbers, and whoever wrote a piece in brackets", () => {
    const lines = ["目錄", "山序  viii", "谷序  xi", "林序  xv", "溪序  xix", "山谷的早上  3", "漁網  19", "（林溪）"];
    const infos = lines.map((text, index) => ({ index, text, styleName: "", fontSizePt: 10, bold: false, pageBreakBefore: index === 0 }) as unknown as ParaInfo);
    const { paragraphs, entries } = printedContents(infos, lines.map(() => "1"));
    expect(paragraphs.size).toBeGreaterThanOrEqual(7);
    expect([...entries.values()].map(({ text }) => text)).toEqual(expect.arrayContaining(["山序", "溪序", "漁網"]));
    expect([...entries.values()].some(({ text }) => text.includes("林溪"))).toBe(false);
  });
});

describe("a banner that only print has", () => {
  it("is read once where print has it twice, and is no title where it is on the next page too", async () => {
    const added = async (lines: [number, number, string][][]) => {
      const pdf = fakePdf(lines);
      const print = await readPrint(pdf, { width: 400, height: 600 }, false);
      const layout = { pages: lines.map(() => ({ width: 400, height: 600 })) } as unknown as Parameters<typeof addBanners>[3]["layout"];
      const own = lines.map((_, page) => ({ ...para(LONG, page), place: null }));
      return (await addBanners(pdf, own, new Map(lines.map((_, page) => [page, 0])), { print, layout, offset: 0, body: 6, owned: new Map() })).added;
    };
    expect(await added([[[40, 150, "山谷"], [40, 150, "山谷"]], [[40, 150, "鐘聲"]]])).toEqual(["山谷", "鐘聲"]);
    expect(await added([[[40, 150, "山谷"]], [[40, 150, "山谷"]]])).toEqual([]);
  });
});
