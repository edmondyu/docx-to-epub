import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { versionItems } from "../../src/idml/align.js";
import { cutter, lyingItems, piecesOf } from "../../src/idml/capture.js";
import { compareWithPrint, lettersOf } from "../../src/idml/print.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, paintedRender, para, run, type ItemSpec } from "../helpers/make-idml.js";

/** Words of its own for every page, so that each is found on one alone. */
const words = (page: number, line: number): string => Array.from({ length: 24 }, (_, i) => String.fromCodePoint(0x4e00 + ((page * 977 + line * 131 + i * 37) % 9000))).join("");
type Page = [number, number, string][];
const sheet = (page: number): Page => [0, 1, 2].map((line) => [40, 80 + line * 30, words(page, line)]);
const PAGES = 24;
const all = Array.from({ length: PAGES }, (_, i) => i);
/** Four pages to a chapter, each in a thread of its own. */
const CHAPTER = 4;

async function read(pdf: Page[], { tail = {}, wordless, lacking = [], asked = [], ...more }: { asked?: number[]; lacking?: number[]; tail?: Record<number, string>; wordless?: number; items?: ItemSpec[]; stories?: Record<string, string> } = {}): Promise<{ book: IdmlBook; item: (code: string) => IdmlBook["report"][number] | undefined; said: string }> {
  const stories: Record<string, string> = {};
  const pages = all;
  const items: ItemSpec[] = pages.map((_, at) => {
    const [first, id] = [Math.floor(at / CHAPTER) * CHAPTER, `f${at}`];
    return { page: at, id, story: `s${first}`, previous: at === first ? "n" : `f${at - 1}`, next: at === first + CHAPTER - 1 ? "n" : `f${at + 1}`, box: [40, 60, 360, 160] };
  });
  // The chapter then begins on the page after.
  if (wordless !== undefined) {
    items.splice(wordless, 1);
    items[wordless]!.previous = "n";
  }
  pages.forEach((page, at) => {
    if (page === wordless) return;
    const id = `s${Math.floor(at / CHAPTER) * CHAPTER}`;
    stories[id] = (stories[id] ?? "") + sheet(page).map(([, , text]) => para(text)).join("") + (tail[at] ? para(tail[at]) : "");
  });
  Object.assign(stories, more.stories);
  const own = fakePdf(pdf);
  const book = await readIdml({ idml: await makeIdml({ pages: pages.length, stories, items: [...items, ...(more.items ?? [])] }), pdf: { ...own, page: async (number) => ({ ...(asked.push(number), await own.page(number)), isMissing: lacking.includes(number - 1) }) } });
  return { book, item: (code) => book.report.find((one) => one.code === code), said: book.paragraphs.map((one) => textOf(one)).join("") };
}
const isWhole = (said: string): boolean => all.every((page) => sheet(page).every(([, , text]) => said.includes(text)));

describe("an InDesign file and a PDF of two versions", () => {
  it("are not told of where they are of one", async () => {
    const { item, said } = await read(all.map(sheet));
    expect(isWhole(said)).toBe(true);
    expect(item("versions-differ")).toBeUndefined();
  });

  it("are told of with the pages of the book, where a page of the PDF has two of them", () => {
    const print = [1, 1, 2, 3].map((number) => ({ number, letters: "", x: [], y: [], view: [], left: 0, top: 0 }));
    const told = (pages: typeof print): string => versionItems({ gaps: [], absent: [4], isParted: false, isShort: false, own: 5 } as never, { missing: 0, kept: [], lacked: ["5"] }, [], pages, () => 1)[0]!.message;
    expect(told(print)).toMatch(/^INDD 有 5 頁，PDF 有 4 頁（PDF 檔有 3 頁，跨頁當作兩頁計算），兩份/);
    expect(told(print.map((one, at) => ({ ...one, number: at + 1 })))).toMatch(/^INDD 有 5 頁，PDF 有 4 頁，兩份/);
  });

  it("are brought together where print has more pages, and told of with the places", async () => {
    // Two chapters each go on for two pages more in print.
    const more = (page: number): Page => [[40, 80, words(page + 500, 0)]];
    const { book, item, said } = await read([...all.slice(0, 8), 100, 101, ...all.slice(8, 16), 102, 103, ...all.slice(16)].map((page) => (page >= 100 ? more(page) : sheet(page))));
    expect(isWhole(said)).toBe(true);
    for (const one of book.paragraphs) expect(book.print[one.page + book.match.offset]!.letters).toContain(lettersOf(textOf(one)));
    expect(item("versions-differ")).toMatchObject({ level: "yellow", pages: [11, 21], message: expect.stringContaining("INDD 有 24 頁，PDF 有 28 頁，兩份檔案可能不是同一版。如果 INDD 是為電子書修改過的版本，可以照用") });
    expect(item("versions-differ")!.detail).toBe("PDF 第 11 頁之前：INDD 少 2 頁\nPDF 第 21 頁之前：INDD 少 2 頁");
    expect(compareWithPrint(book).map(({ code }) => code)).not.toContain("pages-unsure");
  });

  it("lose no text the pages of a chapter go on with in print alone", async () => {
    const tail = Array.from({ length: 12 }, (_, i) => words(700 + i, 0)).join("");
    const over: Page = [[40, 80, tail]];
    const { item, said } = await read([...all.slice(0, 8).map(sheet), over, over.map(([x, y]) => [x, y, words(900, 0)]), ...all.slice(8).map(sheet)], { tail: { 7: tail } });
    expect(isWhole(said)).toBe(true);
    expect(said).toContain(tail);
    expect(item("overset-kept")).toBeUndefined();
  });

  it("are brought together where print lacks pages between others, and told of with their names", async () => {
    const lacking = { middle: [9, 10, 11], ends: [7, 15] };
    for (const [name, pages] of Object.entries(lacking)) {
      const { book, item, said } = await read(all.filter((page) => !pages.includes(page)).map(sheet));
      expect(isWhole(said), name).toBe(true);
      expect(pages.map((page) => book.print[page + book.match.offset]), name).toEqual(pages.map(() => undefined));
      const found = book.paragraphs.filter(({ place }) => place);
      expect(found, name).toHaveLength((PAGES - pages.length) * 3);
      for (const one of found) expect(book.print[one.page + book.match.offset]!.letters, name).toContain(lettersOf(textOf(one)));
      expect(item("versions-differ")!.message, name).toContain("已按各章的文字重新對位");
      expect(item("versions-differ")!.detail, name).toContain(`PDF 少了 INDD 第 ${pages.map((page) => page + 1).join("、")} 頁`);
    }
  });

  describe("with a picture over a spread that print has made smaller on one page", () => {
    // Pages 10 and 11 face each other, and the PDF has one page for the two.
    const box: [number, number, number, number] = [-380, 20, 380, 580];
    const cutFrom = async (printed: number[], isTurned = false) => {
      const stories = Object.fromEntries(all.filter((page) => page !== 10 && page !== 11).map((page) => [`p${page}`, sheet(page).map(([, , text]) => para(text)).join("")]));
      const items: ItemSpec[] = Object.keys(stories).map((story) => ({ page: Number(story.slice(1)), story, box: [40, 60, 360, 160] }));
      const pdf = fakePdf(all.filter((page) => page !== 11).map((page) => (page === 10 ? [] : sheet(page))), { images: { 11: [{ box: printed, size: [1520, 1120] }] } });
      const book = await readIdml({ idml: await makeIdml({ pages: PAGES, isFacing: true, stories, items: [...items, { page: 11, box, file: "map.jpg", isTurned }] }), pdf });
      return { book, pdf, own: [...book.pictures.values()], skipped: book.skipped.map(({ reason }) => reason) };
    };

    it("take all of it from there", async () => {
      // As wide to its height as in the file.
      const { book, own, skipped } = await cutFrom([10, 160, 390, 440]);
      expect(own).toHaveLength(1);
      expect(piecesOf(book, own[0]!)).toEqual([{ number: 11, box: { x0: 10, y0: 160, x1: 390, y1: 440 } }]);
      expect(skipped).toEqual([]);
    });

    it("put it upright where the file has it turned", async () => {
      const { book, pdf } = await cutFrom([10, 160, 390, 440], true);
      // A chart, dark at what is its right as it lies.
      pdf.render = (number, scale) => paintedRender((x) => (x / scale > 330 ? [40, 40, 40] : [150, 150, 150]))(number, scale);
      pdf.renderWithout = pdf.render;
      const { data } = await cutter(book, pdf, await nodeImageProcessor())(11, { x0: 10, y0: 160, x1: 390, y1: 440 });
      const { width, height } = await sharp(data!).metadata();
      expect(height! > width!).toBe(true);
      expect(lyingItems(book)).toEqual([]);
    });

    it.each([["of another shape", [10, 60, 390, 540]], ["too small to be it", [150, 260, 250, 334]]])("take none that is %s", async (_, printed) => {
      expect((await cutFrom(printed)).own).toEqual([]);
    });
  });

  it("are brought together where the PDF says itself which pages it lacks", async () => {
    const lacking = [9, 10];
    const { book, item, said } = await read(all.map((page) => (lacking.includes(page) ? [] : sheet(page))), { lacking });
    expect(isWhole(said)).toBe(true);
    expect(lacking.map((page) => book.print[page + book.match.offset])).toEqual([undefined, undefined]);
    expect(item("versions-differ")!.detail).toContain("PDF 少了 INDD 第 10、11 頁");
  });

  it("are read where one lacks a page and the other has a sign with no letter by it", async () => {
    const asked: number[] = [];
    const sign = `<Content>⋯⋯</Content></CharacterStyleRange><CharacterStyleRange><Properties><AppliedFont type="string">Zapf Dingbats</AppliedFont></Properties><Content>\u00a0</Content>${run("⋯⋯")}`;
    await read(all.map((page) => (page === 9 ? [] : sheet(page))), { lacking: [9], tail: { 3: sign }, asked });
    expect(asked.every((number) => Number.isInteger(number))).toBe(true);
  });

  it("lose no text where the PDF has only the first pages, or has the chapters in another order", async () => {
    const cases = {
      first: all.slice(0, 10),
      swapped: [...all.slice(0, 4), ...all.slice(12, 16), ...all.slice(8, 12), ...all.slice(4, 8), ...all.slice(16)],
    };
    for (const [name, pages] of Object.entries(cases)) {
      const { item, said } = await read(pages.map(sheet));
      expect(isWhole(said), name).toBe(true);
      expect(item("versions-differ"), name).toMatchObject({ level: "yellow", message: expect.stringContaining("未能重新對位") });
    }
  });

  it("keep the text of chapters the PDF does not begin with in their order, and name their pages", async () => {
    const { book, item, said } = await read(all.slice(8).map(sheet));
    const heads = [0, 4, 8, 12].map((page) => said.indexOf(sheet(page)[0]![2]));
    expect(heads).toEqual([...heads].sort((a, b) => a - b));
    expect(book.paragraphs[0]!.page).toBe(0);
    expect(item("versions-differ")!.detail).toContain("INDD 第 1、2、3、4、5、6、7、8 頁在 PDF 沒有");
  });

  it("are told of where print has ever fewer pages, however few stories agree on how many", async () => {
    const { item, said } = await read(all.filter((page) => ![3, 7, 11, 15].includes(page)).map(sheet));
    expect(isWhole(said)).toBe(true);
    expect(item("versions-differ")).toBeDefined();
  });

  it("are read where only short texts tell how far they are apart, each another way", async () => {
    const at = [0, 1, 2, 3];
    const pages = 12;
    const idml = await makeIdml({ pages, stories: Object.fromEntries(at.map((i) => [`s${i}`, para(words(i, 0))])), items: at.map((i) => ({ page: i, box: [40, 60, 360, 160], story: `s${i}` })) });
    const pdf = fakePdf(Array.from({ length: pages }, (_, i): Page => (i % 2 || i > 6 ? [] : [[40, 80, words(i / 2, 0)]])));
    expect((await readIdml({ idml, pdf })).paragraphs.map(textOf)).toEqual(at.map((i) => words(i, 0)));
  });

  it("do not make pages of one short text that is printed elsewhere", async () => {
    const more = (page: number): Page => [[40, 80, words(page + 500, 0)]];
    const label = words(950, 0);
    const pdf = [...all.slice(0, 8).map(sheet), more(1), ...all.slice(8, 16).map(sheet), more(2), ...all.slice(16).map(sheet), more(3), more(4), [[40, 80, label]] as Page];
    const { item, said } = await read(pdf, { items: [{ page: PAGES - 1, box: [40, 300, 360, 320], story: "label" }], stories: { label: para(label) } });
    expect(isWhole(said)).toBe(true);
    expect(item("versions-differ")!.detail).toBe("PDF 第 10 頁之前：INDD 少 1 頁\nPDF 第 19 頁之前：INDD 少 1 頁");
  });

  it("put the page of a picture before a chapter with that chapter", async () => {
    // Page 8 has a picture alone, and print has two more pages before it.
    const blank: Page = [];
    const pdf = [...all.slice(0, 8).map(sheet), [[40, 80, words(501, 0) + words(501, 1)]] as Page, [[40, 80, words(502, 0) + words(502, 1)]] as Page, blank, ...all.slice(9, 16).map(sheet), [[40, 80, words(503, 0)]] as Page, ...all.slice(16).map(sheet)];
    const { item } = await read(pdf, { wordless: 8 });
    expect(item("versions-differ")!.detail).toContain("PDF 第 11 頁之前：INDD 少 2 頁");
  });
});

describe("pages that the PDF lacks", () => {
  // Three pages before the text, each with a story of its own.
  const own = ["山谷來信", "這封信的故事由這裡開始", "木橋和鐘聲"];
  const front = async (pdf: Page[], widths: Record<number, number>) => {
    const running = Array.from({ length: 9 }, (_, i) => i);
    const book = await readIdml({
      idml: await makeIdml({
        pages: 12, isFacing: true, widths, stories: { ...Object.fromEntries(own.map((text, i) => [`o${i}`, para(text)])), ...Object.fromEntries(running.map((i) => [`s${i}`, sheet(i).map(([, , text]) => para(text)).join("")])) },
        items: [...own.map((_, i): ItemSpec => ({ page: i, box: [0, 60, 30, 160], story: `o${i}` })), ...running.map((i): ItemSpec => ({ page: i + 3, box: [40, 60, 360, 160], story: `s${i}` }))],
      }),
      pdf: fakePdf(pdf),
    });
    return { said: book.paragraphs.map(textOf), left: book.leftOut.map(({ reason, text }) => [reason, text]), differ: book.report.find(({ code }) => code === "versions-differ") };
  };
  const text = all.slice(0, 9).map(sheet);

  it("are left out where they are a cover with its spine", async () => {
    const { said, left, differ } = await front([[[40, 80, own[2]!]], ...text], { 1: 30 });
    expect(left).toEqual([["not-in-pdf", own[0]], ["not-in-pdf", own[1]]]);
    expect(said[0]).toBe(own[2]);
    expect(differ).toBeUndefined();
  });

  it("are kept and told of where they are as any other, however little they say", async () => {
    // The PDF has the first two pages, but not the next, so that most are one page off.
    const { said, left, differ } = await front([[[40, 80, own[0]!]], [[40, 80, own[1]!]], ...text], {});
    expect(left).toEqual([]);
    expect(said.slice(0, 3)).toEqual(own);
    expect(differ).toMatchObject({ level: "yellow", detail: expect.stringContaining("INDD 第 1 頁在 PDF 沒有") });
  });
});

describe("a draft past the ends of two frames", () => {
  it("is kept once", async () => {
    const draft = "雨水落在山谷，鐘聲遠去".repeat(40);
    const box = (y: number): ItemSpec["box"] => [40, y, 360, y + 30];
    const book = await readIdml({
      idml: await makeIdml({ pages: 1, stories: { a: para(words(1, 0)) + para(draft), b: para(words(2, 0)) + para(draft) }, items: [{ page: 0, box: box(60), story: "a" }, { page: 0, box: box(300), story: "b" }] }),
      pdf: fakePdf([[[40, 80, words(1, 0)], [40, 320, words(2, 0)]]]),
    });
    expect(book.paragraphs.map((one) => textOf(one)).filter((text) => text === draft)).toHaveLength(1);
    expect(book.report.filter(({ code }) => code.startsWith("overset")).map(({ code }) => code)).toEqual(["overset-kept", "overset-repeated"]);
  });
});
