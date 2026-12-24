import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { captureTables } from "../../src/tables/capture.js";
import { makeDocx, type DocSpec } from "../helpers/make-docx.js";
import { PAGE, line, makePdf, tableOn, together, type PageSpec } from "../helpers/make-pdf.js";

const HEAD = ["地塊", "作物", "收成"];
const ROWS = [HEAD, ["甲", "黃瓜", "三斤"], ["乙", "番茄", "四斤"], ["丙", "菠菜", "兩斤"]];
const AT = { at: [40, 100] as [number, number], widths: [100, 110, 110] };
const docOf = (rows: string[][], ...around: string[]): DocSpec => ({ paragraphs: [{ runs: around[0] ?? "春天的園地。" }, { table: rows }, { runs: around[1] ?? "以上是記錄。" }] });
const capture = async (spec: DocSpec, pages: PageSpec[]) => captureTables(await makeDocx(spec), makePdf(pages));
const pageOf = (rows: string[][], options: Partial<Parameters<typeof tableOn>[1]> = {}): PageSpec => {
  const table = tableOn(rows, { ...AT, ...options });
  return together(line("春天的園地。", 60), table, line("以上是記錄。", table.bottom + 40));
};
/** How many dark rows of pixels, one run each, cross the middle of a picture between columns. */
async function linesIn(png: Uint8Array): Promise<number> {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  const x = Math.round(info.width * 0.28);
  const isDark = (y: number): boolean => data[(y * info.width + x) * info.channels]! < 100;
  return Array.from({ length: info.height }, (_, y) => y).filter((y) => isDark(y) && !(y > 0 && isDark(y - 1))).length;
}

describe("captureTables", () => {
  it("cuts a table out of the page, lines and all, and nothing around it", async () => {
    const { tables, missingParagraphs, hasText } = await capture(docOf(ROWS), [pageOf(ROWS)]);
    expect({ missingParagraphs, hasText }).toEqual({ missingParagraphs: [], hasText: true });
    expect(tables).toMatchObject([{ number: 1, paragraphs: Array.from({ length: 12 }, (_, i) => i + 1), problem: null, pages: [1], isSmall: false, isCellSplit: false }]);
    const [picture] = tables[0]!.pictures;
    expect(picture).toMatchObject({ width: 1200, mediaType: "image/png", alt: "地塊｜作物｜收成\n甲｜黃瓜｜三斤\n乙｜番茄｜四斤\n丙｜菠菜｜兩斤" });
    expect(await sharp(picture!.data).metadata()).toMatchObject({ format: "png", width: 1200, height: picture!.height });
    // 97pt of rows on 321pt of columns.
    expect(picture!.height / 1200).toBeCloseTo(98.2 / 322.2, 1);
    expect(await linesIn(picture!.data)).toBe(5);
  });

  it("takes a table without lines too", async () => {
    const { tables } = await capture(docOf(ROWS), [pageOf(ROWS, { isRuled: false })]);
    expect(tables[0]).toMatchObject({ problem: null, pictures: [{ width: 1200 }] });
  });

  it("is not taken in by the same words in a paragraph", async () => {
    const { tables } = await capture(docOf(ROWS, ROWS.flat().join("")), [line(ROWS.flat().join(""), 60, 0), pageOf(ROWS)]);
    expect(tables[0]).toMatchObject({ problem: null, pages: [2] });
    expect((await capture(docOf(ROWS), [line(ROWS.flat().join(""), 60, 0)])).tables[0]!.problem).toBe("not-found");
  });

  it("gives no picture where the PDF differs, and says where", async () => {
    const other = ROWS.map((row, i) => (i === 2 ? ["乙", "番茄", "五斤"] : row));
    const { tables } = await capture(docOf(ROWS), [pageOf(other)]);
    expect(tables[0]).toMatchObject({ problem: "differs", pictures: [], pages: [1], differences: [{ row: 3, word: "四斤", pdf: "五斤" }] });
    const longer = [...ROWS.slice(0, 2), ["丁", "通菜", "一斤"], ...ROWS.slice(2)];
    expect((await capture(docOf(ROWS), [pageOf(longer)])).tables[0]).toMatchObject({ problem: "differs", pictures: [], differences: [{ word: "", pdf: "丁通菜一斤" }] });
    expect((await capture(docOf(longer), [pageOf(ROWS)])).tables[0]).toMatchObject({ problem: "differs", pictures: [], differences: [{ row: 3, word: "丁｜通菜｜一斤" }] });
  });

  it("reads the radicals that a PDF made by macOS holds in place of characters", async () => {
    const rows = [["日期", "地點"], ["一月", "西門"], ["十二月", "長青里"]];
    const mac = [["\u2f47期", "地點"], ["\u2f00\u2f49", "\u2ec4\u2fa8"], ["\u2f17\u2f06\u2f49", "\u2ed1\u2ed8\u2fa5"]];
    const { tables } = await capture(docOf(rows), [pageOf(mac)]);
    expect(tables[0]).toMatchObject({ problem: null, pictures: [{ alt: "日期｜地點\n一月｜西門\n十二月｜長青里" }] });
    expect((await capture(docOf(rows), [pageOf([...mac.slice(0, 2), ["\u2f17\u2f06\u2f49", "\u2ed3\u2ed8\u2fa5"]])])).tables[0]!.problem).toBe("differs");
  });

  it("tells a scan, and text of another version", async () => {
    expect(await capture(docOf(ROWS), [{ texts: [] }])).toMatchObject({ hasText: false, tables: [{ problem: "not-found" }] });
    const { tables, missingParagraphs } = await capture(docOf(ROWS, "秋天的大園地。"), [pageOf(ROWS)]);
    expect(tables[0]!.problem).toBeNull();
    expect(missingParagraphs).toEqual(["秋天的大園地。"]);
  });

  it("pairs tables of the same text by their order, only where there are as many", async () => {
    const spec: DocSpec = { paragraphs: [{ table: ROWS }, { runs: "再記一次。" }, { table: ROWS }] };
    const page = together(tableOn(ROWS, { ...AT, at: [40, 60] }), line("再記一次。", 200), tableOn(ROWS, { ...AT, at: [40, 260] }));
    expect((await capture(spec, [page])).tables.map(({ problem }) => problem)).toEqual([null, null]);
    expect((await capture(spec, [pageOf(ROWS)])).tables).toMatchObject([{ problem: "several", pages: [1] }, { problem: "several", pages: [1] }]);
  });

  it("gives the numbers Word makes by itself in the alt text", async () => {
    const numbered = (text: string): string => `<w:tc><w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${text ? `<w:r><w:t>${text}</w:t></w:r>` : ""}</w:p></w:tc>`;
    const cell = (text: string): string => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const spec: DocSpec = {
      numbering: [{ numId: 1, fmt: "decimal" }],
      paragraphs: [{ raw: `<w:tbl><w:tr>${numbered("")}${cell("浸種")}</w:tr><w:tr>${numbered("過夜")}${cell("鬆土")}</w:tr></w:tbl>` }],
    };
    const { tables } = await capture(spec, [tableOn([["1.", "浸種"], ["2.過夜", "鬆土"]], { ...AT, widths: [160, 160] })]);
    expect(tables[0]!.pictures[0]!.alt).toBe("1.｜浸種\n2. 過夜｜鬆土");
    const only: DocSpec = {
      numbering: [{ numId: 1, fmt: "decimal" }],
      paragraphs: [{ raw: `<w:tbl>${["浸種", "鬆土", "播種", "澆水"].map((text) => `<w:tr>${numbered("")}${cell(text)}</w:tr>`).join("")}</w:tbl>` }],
    };
    const widths = [160, 160];
    const pages = [
      together(tableOn([["1.", "浸種"], ["2.", "鬆土"]], { at: [40, 440], widths }), line("7", 540, 200)),
      together(tableOn([["3.", "播種"], ["4.", "澆水"]], { at: [40, 60], widths }), line("8", 540, 200)),
    ];
    const split = (await capture(only, pages)).tables[0]!;
    expect(split).toMatchObject({ problem: null, pages: [1, 2] });
    expect(split.pictures.map(({ alt }) => alt).join("\n")).toBe("1.｜浸種\n2.｜鬆土\n3.｜播種\n4.｜澆水");
  });

  it("says when the text would come out small, and gives no picture where it is too small", async () => {
    const at = (size: number) => capture(docOf(ROWS), [pageOf(ROWS, { size })]);
    expect((await at(7)).tables[0]).toMatchObject({ problem: null, isSmall: true, pictures: [{ width: 1600 }] });
    expect((await at(5)).tables[0]).toMatchObject({ problem: "too-small", pictures: [] });
  });
});

describe("a table over two pages", () => {
  const rows = (from: number, to: number): string[][] => Array.from({ length: to - from }, (_, i) => [`地${from + i}`, "黃瓜", "三斤"]);
  const FOOT = 500;
  /** `first` at the foot of a page and `second` at the head of the next, with page numbers between. */
  const split = (first: string[][], second: string[][], rowHeight = 24): PageSpec[] => [
    together(line("春天的園地。", 40), tableOn(first, { ...AT, at: [40, FOOT - first.length * rowHeight], rowHeight }), line("7", 540, 200)),
    together(tableOn(second, { ...AT, at: [40, 60], rowHeight }), line("以上是記錄。", 60 + second.length * rowHeight + 30), line("8", 540, 200)),
  ];

  it("is joined into one picture with one line between, where it is not too tall", async () => {
    const { tables } = await capture(docOf([HEAD, ...rows(1, 7)]), split([HEAD, ...rows(1, 4)], rows(4, 7)));
    expect(tables[0]).toMatchObject({ problem: null, pages: [1, 2], pictures: [{ alt: [HEAD, ...rows(1, 7)].map((row) => row.join("｜")).join("\n") }] });
    expect(await linesIn(tables[0]!.pictures[0]!.data)).toBe(8);
  });

  it("loses a header the PDF repeats, where the parts are joined", async () => {
    const { tables } = await capture(docOf([HEAD, ...rows(1, 7)]), split([HEAD, ...rows(1, 4)], [HEAD, ...rows(4, 7)]));
    expect(tables[0]!.pictures).toHaveLength(1);
    expect(tables[0]!.pictures[0]!.alt.match(/地塊/g)).toHaveLength(1);
    expect(await linesIn(tables[0]!.pictures[0]!.data)).toBe(8);
  });

  it("is two pictures where it would be too tall, each with its own text", async () => {
    const { tables } = await capture(docOf([HEAD, ...rows(1, 24)]), split([HEAD, ...rows(1, 12)], rows(12, 24)));
    const { pictures } = tables[0]!;
    expect(pictures.map(({ alt }) => alt.split("\n").length)).toEqual([12, 12]);
    expect(pictures[1]!.alt).toMatch(/^地12｜/);
    expect(await Promise.all(pictures.map(({ data }) => linesIn(data)))).toEqual([13, 13]);
  });

  it("keeps a header alone at a page's foot with the rows after it, however tall", async () => {
    const { tables } = await capture(docOf([HEAD, ...rows(1, 19)]), split([HEAD], rows(1, 19)));
    const { pictures } = tables[0]!;
    expect(pictures).toHaveLength(1);
    expect(pictures[0]!.height / pictures[0]!.width).toBeGreaterThan(1.33);
    expect(await linesIn(pictures[0]!.data)).toBe(20);
  });

  it("leaves out a header alone where the next page repeats it", async () => {
    const { tables } = await capture(docOf([HEAD, ...rows(1, 5)]), split([HEAD], [HEAD, ...rows(1, 5)]));
    expect(tables[0]).toMatchObject({ problem: null, pictures: [{ alt: [HEAD, ...rows(1, 5)].map((row) => row.join("｜")).join("\n") }] });
    expect(await linesIn(tables[0]!.pictures[0]!.data)).toBe(6);
  });

  it("says when a merged cell goes over the page", async () => {
    const cell = (text: string, merge = ""): string => `<w:tc><w:tcPr>${merge}</w:tcPr><w:p>${text ? `<w:r><w:t>${text}</w:t></w:r>` : ""}</w:p></w:tc>`;
    const START = '<w:vMerge w:val="restart"/>';
    const row = (...cells: string[]): string => `<w:tr>${cells.join("")}</w:tr>`;
    const spec: DocSpec = { paragraphs: [{ raw: `<w:tbl>${row(cell("春", START), cell("二月"))}${row(cell("", "<w:vMerge/>"), cell("三月"))}${row(cell("夏"), cell("五月"))}</w:tbl>` }] };
    const widths = [160, 160];
    const splitAt = (n: number): PageSpec[] => {
      const all = [["春", "二月"], ["", "三月"], ["夏", "五月"]];
      return [tableOn(all.slice(0, n), { at: [40, 400], widths }), tableOn(all.slice(n), { at: [40, 60], widths })];
    };
    expect((await capture(spec, splitAt(1))).tables[0]).toMatchObject({ problem: null, isCellSplit: true });
    expect((await capture(spec, splitAt(2))).tables[0]).toMatchObject({ problem: null, isCellSplit: false });
  });
});

it("draws each page small to find the table and once more at the size of the picture", async () => {
  const pdf = makePdf([pageOf(ROWS)]);
  await captureTables(await makeDocx(docOf(ROWS)), pdf);
  expect(pdf.drawn).toHaveLength(2);
  expect(pdf.drawn[1]!.scale * PAGE.width).toBeGreaterThan(1200);
});
