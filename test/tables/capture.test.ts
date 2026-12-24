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

  it("gives no picture where a character stands in another cell, though the row reads the same", async () => {
    const rows = [["地塊", "月份", "斤數"], ["甲", "12", "3"], ["乙", "4", "56"], ["丙", "8", "90"]];
    const differing = async (row: number, cells: string[], widths = [100, 110, 110]) =>
      (await capture(docOf(rows), [pageOf(rows.map((own, i) => (i === row ? cells : own)), { widths })])).tables[0]!;
    expect((await differing(0, rows[0]!)).problem).toBeNull();
    expect(await differing(1, ["甲", "1", "23"])).toMatchObject({ problem: "differs", pictures: [], pages: [1], differences: [{ row: 2, word: "甲｜12｜3", pdf: "甲｜1｜23" }] });
    expect(await differing(3, ["丙", "", "890"])).toMatchObject({ problem: "differs", pictures: [], differences: [{ row: 4, word: "丙｜8｜90", pdf: "丙｜890" }] });
    const gaps = [["地塊", "月份", "斤數"], ["甲", "12", ""], ["乙", "", "56"], ["丙", "8", "90"]];
    expect((await capture(docOf(gaps), [pageOf(gaps)])).tables[0]!.problem).toBeNull();
    const moved = await capture(docOf(gaps), [pageOf(gaps.map((row, i) => (i === 1 ? ["甲", "", "12"] : row)))]);
    expect(moved.tables[0]).toMatchObject({ problem: "differs", pictures: [], pages: [1] });
  });

  it("gives no picture where a digit is raised or lowered on one side only", async () => {
    const run = (text: string, align = ""): string => `<w:r><w:rPr>${align && `<w:vertAlign w:val="${align}"/>`}</w:rPr><w:t>${text}</w:t></w:r>`;
    const cell = (inner: string): string => `<w:tc><w:p>${inner}</w:p></w:tc>`;
    const word = (inner: string): DocSpec => ({ paragraphs: [{ raw: `<w:tbl><w:tr>${cell(run("面積"))}${cell(run("分子"))}</w:tr><w:tr>${cell(inner)}${cell(run("水"))}</w:tr></w:tbl>` }] });
    const grid = (text: string): PageSpec => tableOn([["面積", "分子"], [text, "水"]], { at: [40, 100], widths: [120, 120] });
    /** A small figure after the first, `by` points above the line. */
    const raised = (by: number): PageSpec => {
      const page = grid("8");
      const { x, y } = page.texts[2]!;
      return { ...page, texts: page.texts.toSpliced(3, 0, { x: x + 12, y: y - by, text: "2", size: 7 }) };
    };
    const tableOf = async (inner: string, page: PageSpec) => (await capture(word(inner), [page])).tables[0]!;
    const [plain, up, down] = [run("82"), run("8") + run("2", "superscript"), run("8") + run("2", "subscript")];
    for (const [inner, page, alt] of [[plain, grid("82"), "82"], [up, raised(4), "8²"], [up, grid("8²"), "8²"], [run("8²"), raised(4), "8²"], [run("8²"), grid("8²"), "8²"], [down, raised(-2), "8₂"], [plain, raised(0), "82"]] as const) {
      expect(await tableOf(inner, page)).toMatchObject({ problem: null, pictures: [{ alt: `面積｜分子\n${alt}｜水` }] });
    }
    for (const [inner, page, own, pdf] of [[plain, grid("8²"), "82", "8²"], [plain, raised(4), "82", "8²"], [up, grid("82"), "8²", "82"], [run("8²"), grid("82"), "8²", "82"], [down, raised(4), "8₂", "8²"], [plain, raised(-2), "82", "8₂"]] as const) {
      expect(await tableOf(inner, page)).toMatchObject({ problem: "differs", pictures: [], differences: [{ row: 2, word: own, pdf }] });
    }
  });

  it("takes only small or raised characters for a note's mark, and leaves their size aside", async () => {
    const cell = (text: string, isNoted = false): string => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r>${isNoted ? '<w:r><w:footnoteReference w:id="2"/></w:r>' : ""}</w:p></w:tc>`;
    const word = (first: string, second: string): DocSpec => ({ paragraphs: [{ raw: `<w:tbl><w:tr>${cell("地塊")}${cell("收成")}${cell("備註")}</w:tr><w:tr>${cell("甲")}${cell(first, true)}${cell(second)}</w:tr></w:tbl>` }] });
    const page = (first: string, mark: string, second: string, size = 7): PageSpec => {
      const own = tableOn([["地塊", "收成", "備註"], ["甲", first, second]], { at: [40, 100], widths: [110, 110, 110] });
      const { x, y } = own.texts[4]!;
      return { ...own, texts: own.texts.toSpliced(5, 0, ...(mark ? [{ x: x + first.length * 12, y: y - (size < 12 ? 5 : 0), text: mark, size }] : [])) };
    };
    const tableOf = async (doc: DocSpec, own: PageSpec) => (await capture(doc, [own])).tables[0]!;
    for (const mark of ["1", "12", "iv", ""]) expect(await tableOf(word("4", "好"), page("4", mark, "好"))).toMatchObject({ problem: null, pictures: [{ alt: "地塊｜收成｜備註\n甲｜4｜好" }] });
    expect((await tableOf(word("4", "好"), page("4", "1", "好"))).phoneSize).toBe((await tableOf(word("4", "好"), page("4", "", "好"))).phoneSize);
    expect(await tableOf(word("黃瓜", "67"), page("黃瓜", "1", "67"))).toMatchObject({ problem: null, pictures: [{ alt: "地塊｜收成｜備註\n甲｜黃瓜｜67" }] });
    for (const digits of ["5", "123"]) expect(await tableOf(word("4", "好"), page("4", digits, "好", 12))).toMatchObject({ problem: "differs", pictures: [] });
    expect(await tableOf(word("黃瓜", "67"), page("黃瓜", "1", "68"))).toMatchObject({ problem: "differs", differences: [{ row: 2, word: "67", pdf: "68" }] });
  });

  it("keeps a table's pictures, and gives none where one may be left out", async () => {
    const picture = "<w:p><w:r><w:drawing/></w:r></w:p>";
    const cell = (inner: string): string => `<w:tc>${inner || "<w:p/>"}</w:tc>`;
    const text = (own: string): string => `<w:p><w:r><w:t>${own}</w:t></w:r></w:p>`;
    const word = (...rows: string[][]): DocSpec => ({ paragraphs: [{ raw: `<w:tbl>${rows.map((own) => `<w:tr>${own.map(cell).join("")}</w:tr>`).join("")}</w:tbl>` }] });
    const page = (...boxes: [number, number, number, number][]): PageSpec => ({ ...tableOn([["甲地"], ["乙地"]], { at: [40, 100], widths: [100], rowHeight: 60, isRuled: false }), boxes: boxes.map((box) => ({ box, grey: 90 })) });
    const tableOf = async (doc: DocSpec, own: PageSpec) => (await capture(doc, [own])).tables[0]!;
    const beside = word([text("甲地"), picture], [text("乙地"), picture]);
    const whole = await tableOf(beside, page([200, 105, 300, 155], [200, 165, 300, 215]));
    expect(whole.problem).toBeNull();
    // 46 to 300 across and 105 to 215 down, and what is kept around them.
    expect(whole.pictures[0]!.width / whole.pictures[0]!.height).toBeCloseTo(262 / 126, 1);
    const below = word([text("甲地")], [text("乙地")], [picture]);
    expect((await tableOf(below, page([46, 230, 146, 280]))).problem).toBe("not-clean");
    expect((await tableOf(below, page())).problem).toBe("not-clean");
  });

  describe("with pictures in a table", () => {
    const picture = '<w:p><w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/></w:drawing></w:r></w:p>';
    const cell = (inner: string): string => `<w:tc>${inner}</w:tc>`;
    const text = (own: string): string => `<w:p><w:r><w:t>${own}</w:t></w:r></w:p>`;
    const row = (...cells: string[]): string => `<w:tr>${cells.map(cell).join("")}</w:tr>`;
    const doc = (...rows: string[]): DocSpec => ({ paragraphs: [{ raw: `<w:tbl>${row(text("地塊"), text("相片"))}${rows.join("")}</w:tbl>` }] });
    const TWO = doc(row(text("甲地"), picture), row(text("乙地"), picture));
    const [FIRST, SECOND, BESIDE] = [[200, 170, 260, 210], [200, 230, 260, 270], [330, 170, 380, 210]] as [number, number, number, number][];
    const page = (images: [number, number, number, number][], { isRuled = true, isShaded = false, rotate = 0 as PageSpec["rotate"], last = "" } = {}): PageSpec => {
      const own = tableOn([["地塊", "相片"], ["甲地", ""], ["乙地", last]], { at: [40, 100], widths: [130, 130], rowHeight: 60, isRuled });
      const shade = isShaded ? [{ box: [40, 100, 300, 160] as [number, number, number, number], grey: 170 }, { box: [170, 160, 300, 280] as [number, number, number, number], grey: 220 }] : [];
      return { ...own, rotate, images, boxes: [...shade, ...(own.boxes ?? []), ...images.map((box) => ({ box, grey: 90 }))] };
    };
    const tableOf = async (own: PageSpec, spec = TWO) => (await capture(spec, [own])).tables[0]!;

    it("counts them in the PDF, whatever fills the cells, and stops where it has none", async () => {
      for (const options of [{}, { isRuled: false }, { isShaded: true }, { isRuled: false, isShaded: true }, { rotate: 90 as const }]) {
        expect(await tableOf(page([FIRST!, SECOND!], options))).toMatchObject({ problem: null, picturesInWord: 2, picturesFound: 2 });
        expect(await tableOf(page([FIRST!], options))).toMatchObject({ problem: null, picturesInWord: 2, picturesFound: 1 });
        expect(await tableOf(page([], options))).toMatchObject({ problem: "no-picture", pictures: [], picturesFound: 0 });
      }
      // One behind the text is no picture of a cell, but may be one.
      expect(await tableOf({ ...page([], { isShaded: true }), images: [[40, 100, 300, 160]] })).toMatchObject({ problem: null, picturesFound: 0 });
    });

    it("takes an image in parts for one, and leaves drawings and unread pages for the author to check", async () => {
      const [x0, y0, x1, y1] = FIRST!;
      expect((await tableOf(page([[x0, y0, x1, 190], [x0, 190, x1, y1]]))).picturesFound).toBe(1);
      expect(await tableOf({ ...page([FIRST!, SECOND!]), images: [], drawings: [FIRST!, SECOND!] })).toMatchObject({ problem: null, picturesFound: 0 });
      const { pictures: _, ...source } = makePdf([page([])]);
      expect((await captureTables(await makeDocx(TWO), source)).tables[0]).toMatchObject({ problem: null, picturesInWord: 2, picturesFound: null });
    });

    it("gives no picture where one beside a table without lines may not be its own", async () => {
      const one = doc(row(text("甲地"), picture), row(text("乙地"), text("無圖")));
      const options = { isRuled: false, last: "無圖" };
      expect(await tableOf(page([FIRST!], options), one)).toMatchObject({ problem: null, picturesFound: 1 });
      expect(await tableOf(page([FIRST!, BESIDE!], options), one)).toMatchObject({ problem: "not-clean", pictures: [], picturesFound: 2 });
      expect(await tableOf({ ...page([FIRST!, BESIDE!], options), images: [FIRST!], drawings: [BESIDE!] }, one)).toMatchObject({ problem: "not-clean", pictures: [] });
    });
  });

  it("gives no picture where the table goes off the page", async () => {
    for (const isRuled of [true, false]) {
      const problemAt = async (left: number) => (await capture(docOf(ROWS), [tableOn(ROWS, { ...AT, at: [left, 100], isRuled })])).tables[0]!.problem;
      const width = AT.widths.reduce((sum, one) => sum + one, 0);
      expect(await problemAt(PAGE.width - width - 4)).toBeNull();
      expect(await problemAt(PAGE.width - width + AT.widths.at(-1)! - 14)).toBe("not-clean");
      expect(await problemAt(-14)).toBe("not-clean");
    }
  });

  it("draws no page larger than a browser can, however narrow the table", async () => {
    const pdf = makePdf([tableOn([["甲", "三"], ["乙", "四"]], { at: [40, 100], widths: [30, 30] })]);
    const { tables } = await captureTables(await makeDocx(docOf([["甲", "三"], ["乙", "四"]])), pdf);
    expect(tables[0]!.problem).toBeNull();
    for (const { scale } of pdf.drawn) expect(PAGE.width * PAGE.height * scale ** 2).toBeLessThan(16.1e6);
    expect(tables[0]!.pictures[0]!.width).toBeGreaterThan(300);
  });

  it("tells tables of the same text apart by their rows and columns", async () => {
    const words = ["甲", "乙", "丙", "丁", "戊", "己"];
    const [two, three] = [[words.slice(0, 3), words.slice(3)], [words.slice(0, 2), words.slice(2, 4), words.slice(4)]];
    const doc: DocSpec = { paragraphs: [{ table: two }, { runs: "中間的一段。" }, { table: three }] };
    const page = together(tableOn(two, { at: [40, 100], widths: [90, 90, 90] }), line("中間的一段。", 200), tableOn(three, { at: [40, 260], widths: [90, 90] }));
    const { tables } = await capture(doc, [page]);
    expect(tables.map(({ problem }) => problem)).toEqual([null, null]);
    expect(tables.map(({ pictures }) => pictures[0]!.alt.split("\n").length)).toEqual([2, 3]);
  });

  it("reads a table in alternate content once, and none that was removed", async () => {
    const own = (first: string): string => `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>${first}</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>三斤</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;
    const MC = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
    const raw = `<mc:AlternateContent ${MC}><mc:Choice Requires="wps">${own("黃瓜")}</mc:Choice><mc:Fallback>${own("黃瓜")}</mc:Fallback></mc:AlternateContent>`;
    const { tables } = await capture({ paragraphs: [{ raw }] }, [tableOn([["黃瓜", "三斤"]], { at: [40, 100], widths: [100, 100] })]);
    expect(tables.map(({ problem }) => problem)).toEqual([null]);
  });

  it("shows the empty cells where the same text stands further along its row", async () => {
    const rows = [["地塊", "月份", "斤數", "備註"], ["乙", "4", "56", "佳"], ["甲", "12", "", "好"]];
    const moved = [...rows.slice(0, 2), ["甲", "", "12", "好"]];
    const { tables } = await capture(docOf(rows), [tableOn(moved, { at: [40, 100], widths: [100, 100, 100, 100] })]);
    expect(tables[0]).toMatchObject({ problem: "differs", differences: [{ row: 3, word: "甲｜12｜（空）｜好", pdf: "甲｜（空）｜12｜好" }] });
  });

  it("tells a circled number, a fraction and a unit from plain text, but not a wide digit", async () => {
    const problemOf = async (word: string, pdf: string) => (await capture(docOf([["名", "數"], ["甲", word]]), [pageOf([["名", "數"], ["甲", pdf]])])).tables[0]!.problem;
    for (const [one, plain] of [["①", "1"], ["½", "1/2"], ["㎡", "m2"], ["㈠", "(一)"], ["№™", "NoTM"]] as const) {
      expect(await problemOf(one, one)).toBeNull();
      expect(await problemOf(plain, one)).not.toBeNull();
      expect(await problemOf(one, plain)).not.toBeNull();
    }
    expect(await problemOf("８０", "80")).toBeNull();
  });

  it("names a page once where it has the same table twice", async () => {
    const twice = [together(pageOf(ROWS), tableOn(ROWS, { ...AT, at: [40, 300] }))];
    expect((await capture(docOf(ROWS), twice)).tables[0]).toMatchObject({ problem: "several", pages: [1] });
  });

  it("tells rare characters from one another", async () => {
    const rows = [["姓", "名"], ["\u{20bb7}田", "\u{20bb7}一"]];
    expect((await capture(docOf(rows), [pageOf(rows)])).tables[0]).toMatchObject({ problem: null, pictures: [{ alt: "姓｜名\n\u{20bb7}田｜\u{20bb7}一" }] });
    expect((await capture(docOf(rows), [pageOf([rows[0]!, ["\u{20bb6}田", "\u{20bb7}一"]])])).tables[0]).toMatchObject({ problem: "differs", pictures: [], differences: [{ row: 2, word: "\u{20bb7}田", pdf: "\u{20bb6}田" }] });
    const body = "春天的\u{20bb7}家園地。";
    expect((await capture(docOf(ROWS, body), [together(line(body, 40), pageOf(ROWS))])).missingParagraphs).toEqual([]);
  });

  it("reads letters with their accents and marks apart as one", async () => {
    const [apart, one] = [["地", "Cafe\u0301 au lait"], ["地", "Caf\u00e9 au lait"]];
    const [half, full] = [["乙", "\uff76\uff9e\uff70\uff84"], ["乙", "ガート"]];
    for (const [word, pdf] of [[[apart, half], [one, full]], [[one, full], [apart, half]]]) {
      const { tables } = await capture(docOf(word!), [pageOf(pdf!)]);
      expect(tables[0]).toMatchObject({ problem: null, pictures: [{ alt: word!.map((row) => row.join("｜")).join("\n") }] });
    }
  });

  it("leaves out a line beside it that is no part of it", async () => {
    const rule: PageSpec = { texts: [], boxes: [{ box: [370, 160, 395, 161] }] };
    const narrow = { widths: [30, 30], at: [40, 100] as [number, number] };
    const rows = [["甲", "一"], ["乙", "二"], ["丙", "三"]];
    const alone = (await capture(docOf(rows), [pageOf(rows, narrow)])).tables[0]!;
    const beside = (await capture(docOf(rows), [together(pageOf(rows, narrow), { texts: [], boxes: [{ box: [130, 176, 200, 177] }] })])).tables[0]!;
    expect(beside.pictures[0]).toMatchObject({ height: alone.pictures[0]!.height });
    expect((await capture(docOf(ROWS), [together(pageOf(ROWS), rule)])).tables[0]!.problem).toBeNull();
  });

  it("finds a table on a page that is stored turned", async () => {
    const upright = (await capture(docOf(ROWS), [pageOf(ROWS)])).tables[0]!;
    for (const rotate of [90, 180, 270] as const) {
      const { tables, missingParagraphs } = await capture(docOf(ROWS), [{ ...pageOf(ROWS), rotate }]);
      expect(tables[0]).toEqual(upright);
      expect(missingParagraphs).toEqual([]);
    }
  });

  it("takes a long number before the first cell with the table", async () => {
    const cell = (text: string, pPr = ""): string => `<w:tc><w:p><w:pPr>${pPr}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
    const numPr = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';
    const spec: DocSpec = {
      paragraphs: [{ runs: "春天的園地3" }, { raw: `<w:tbl><w:tr>${cell("浸種", numPr)}${cell("一晚")}</w:tr><w:tr>${cell("鬆土", numPr)}${cell("一日")}</w:tr></w:tbl>` }],
      numbering: [{ numId: 1, fmt: "upperRoman", lvlText: "%1." }],
    };
    for (const [first, second] of [["XVIII.", "XIX."], ["1000.", "1001."], ["VIII.", "IX."]] as const) {
      const table = tableOn([[`${first}浸種`, "一晚"], [`${second}鬆土`, "一日"]], { at: [40, 100], widths: [140, 120] });
      expect((await capture(spec, [together(line("春天的園地3", 60), table)])).tables[0]).toMatchObject({ problem: null, pictures: [{ alt: `${first} 浸種｜一晚\n${second} 鬆土｜一日` }] });
    }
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
    expect((await at(7)).tables[0]).toMatchObject({ problem: null, pictures: [{ width: 1600 }] });
    expect((await at(5)).tables[0]).toMatchObject({ problem: null, isSmall: true, pictures: [{ width: 1676 }] });
    expect((await at(3)).tables[0]).toMatchObject({ problem: "too-small", pictures: [] });
  });

  it("keeps a tall table within the pixels that stores take, though its text is small", async () => {
    const tall = Array.from({ length: 40 }, (_, i) => [`${i + 1}號`, "黃瓜", "三斤"]);
    const own = tableOn(tall, { at: [40, 20], widths: [70, 70, 70], rowHeight: 12, size: 5 });
    const { width, height } = (await capture(docOf(tall), [own])).tables[0]!.pictures[0]!;
    expect(width * height).toBeLessThanOrEqual(3_900_000);
    expect(width * height).toBeGreaterThan(3_500_000);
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

  it("is not misled by a page's head that begins as the text there does", async () => {
    const head = line("地方園藝手記", 30);
    const [first, second] = split([HEAD, ...rows(1, 4)], rows(4, 7));
    const { tables } = await capture(docOf([HEAD, ...rows(1, 7)]), [first!, together(head, second!), together(head, line("別的一頁。", 100))]);
    expect(tables[0]).toMatchObject({ problem: null, pages: [1, 2] });
    const [from, to] = ["春天到了，園裡的花都開了，", "地上滿是落下的花瓣。"];
    const text = await capture(docOf(ROWS, from + to), [line(from, 500), together(line("地方園藝手記", 30), line(to, 60), tableOn(ROWS, AT))]);
    expect(text.missingParagraphs).toEqual(["以上是記錄。"]);
  });

  it("is two pictures where it would be too tall, each with its own text", async () => {
    const { tables } = await capture(docOf([HEAD, ...rows(1, 24)]), split([HEAD, ...rows(1, 12)], rows(12, 24)));
    const { pictures } = tables[0]!;
    expect(pictures.map(({ alt }) => alt.split("\n").length)).toEqual([12, 12]);
    expect(pictures[1]!.alt).toMatch(/^地12｜/);
    expect(pictures.map(({ repeatedLines }) => repeatedLines)).toEqual([0, 0]);
    expect(await Promise.all(pictures.map(({ data }) => linesIn(data)))).toEqual([13, 13]);
  });

  it("says a header again for each picture that shows it, and reads one of several rows", async () => {
    const heads = [["園地", "作物", "收成"], ["名稱", "名稱", "斤數"]];
    const marked = (cells: string[]): string => `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cells.map((text) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`).join("")}</w:tr>`;
    const body = (cells: string[]): string => marked(cells).replace("<w:trPr><w:tblHeader/></w:trPr>", "");
    const all = rows(1, 24);
    const spec: DocSpec = { paragraphs: [{ runs: "春天的園地。" }, { raw: `<w:tbl>${heads.map(marked).join("")}${all.map(body).join("")}</w:tbl>` }, { runs: "以上是記錄。" }] };
    const { tables } = await capture(spec, split([...heads, ...rows(1, 12)], [...heads, ...rows(12, 24)]));
    expect(tables[0]).toMatchObject({ problem: null, pictures: [{ repeatedLines: 0 }, { repeatedLines: 2 }] });
    for (const { alt } of tables[0]!.pictures) expect(alt).toMatch(/^園地｜作物｜收成\n名稱｜名稱｜斤數\n地/);
    const joined = await capture({ paragraphs: [{ raw: `<w:tbl>${heads.map(marked).join("")}${rows(1, 5).map(body).join("")}</w:tbl>` }] }, split([...heads, ...rows(1, 3)], [...heads, ...rows(3, 5)]));
    expect(joined.tables[0]).toMatchObject({ problem: null, pictures: [{ repeatedLines: 0 }] });
    expect(await linesIn(joined.tables[0]!.pictures[0]!.data)).toBe(7);
  });

  it("gives no picture where a row the manuscript has not stands at the page's end, though headers and notes may", async () => {
    const spec = docOf([HEAD, ...rows(1, 7)]);
    const pages = (foot: PageSpec, head: PageSpec, more = false): PageSpec[] => {
      const [first, second] = [[HEAD, ...rows(1, 4)], rows(4, 7)].map((part, i) => tableOn(part, { ...AT, at: [40, i ? 100 : 380], isRuled: false }));
      return [together(line("春天的園地。", 40), first!, foot), together(head, second!, line("以上是記錄。", 260)), ...(more ? [together(head, line("別的一頁。", 100))] : [])];
    };
    const none = line("8", 540, 200);
    const added = (y: number): PageSpec => tableOn([["丁", "通菜", "一斤"]], { ...AT, at: [40, y], isRuled: false });
    const problemOf = async (...args: Parameters<typeof pages>) => (await capture(spec, pages(...args))).tables[0]!;
    expect(await problemOf(none, line("園地記事", 40), true)).toMatchObject({ problem: null });
    expect(await problemOf(none, line("園地記事", 40))).toMatchObject({ problem: "differs" });
    expect(await problemOf({ texts: [{ x: 40, y: 500, text: "1本地品種。", size: 9 }] }, none)).toMatchObject({ problem: null });
    expect(await problemOf(none, added(30), true)).toMatchObject({ problem: null });
    expect(await problemOf(none, added(76))).toMatchObject({ problem: "differs", pictures: [], differences: [{ word: "", pdf: "丁通菜一斤" }] });
    expect(await problemOf(added(476), none)).toMatchObject({ problem: "differs", pictures: [], differences: [{ word: "", pdf: "丁通菜一斤" }] });
    expect(await problemOf(none, line("丁", 92, 46))).toMatchObject({ problem: "differs", pictures: [] });
    // Whatever the numbers look like, only a page's own is left out.
    const extra = (cells: string[], y: number): PageSpec => tableOn([cells], { ...AT, at: [40, y], isRuled: false });
    for (const amount of ["8", "4,300", "3.5", "50%", "$30", "12/24", "-5", "–"]) {
      expect(await problemOf(none, extra(["", "61", amount], 76))).toMatchObject({ problem: "differs", pictures: [], differences: [{ word: "", pdf: `61${amount}` }] });
      expect(await problemOf(extra(["", "61", amount], 476), none)).toMatchObject({ problem: "differs", pictures: [] });
    }
    for (const one of [["", "", "8"], ["", "3.5", ""], ["丁", "", ""]]) expect(await problemOf(none, extra(one, 76))).toMatchObject({ problem: "differs", pictures: [] });
    for (const number of ["– 3 –", "12 / 34", "第 3 頁", "iv"]) expect(await problemOf(line(number, 540, 150), none)).toMatchObject({ problem: null });
  });

  it("never takes two rare characters for one, however many the PDF has", async () => {
    const rare = (i: number): string => String.fromCodePoint(0x20000 + i);
    const many = Array.from({ length: 1030 }, (_, i) => rare(i)).join("");
    const page = (own: string): PageSpec => together({ texts: [{ x: 1, y: 20, text: many, size: 0.3 }] }, tableOn([["甲", own], ["乙", "番茄"]], AT));
    const problemOf = async (inWord: string, inPdf: string) => (await capture(docOf([["甲", inWord], ["乙", "番茄"]]), [page(inPdf)])).tables[0]!.problem;
    expect(await problemOf(`${rare(5)}瓜`, `${rare(5)}瓜`)).toBeNull();
    expect(await problemOf(`${rare(2000)}瓜`, `${rare(2001)}瓜`)).not.toBeNull();
  });

  it("keeps a header alone at a page's foot with the rows after it, however tall", async () => {
    const { tables } = await capture(docOf([HEAD, ...rows(1, 19)]), split([HEAD], rows(1, 19)));
    const { pictures } = tables[0]!;
    expect(pictures).toHaveLength(1);
    expect(pictures[0]!.height / pictures[0]!.width).toBeGreaterThan(1.33);
    expect(await linesIn(pictures[0]!.data)).toBe(20);
  });

  it("knows the manuscript's own notes at a page's foot, though as large as the table's text", async () => {
    const note = `${"園丁說這是本地品種，".repeat(20)}見前文。`;
    const spec: DocSpec = { paragraphs: [{ runs: "春天的園地。", footnotes: [{ afterRun: 0, text: note }] }, { table: [HEAD, ...rows(1, 7)] }, { runs: "以上是記錄。" }] };
    const problemOf = async (...foot: string[]) => {
      const [first, second] = [[HEAD, ...rows(1, 4)], rows(4, 7)].map((part, i) => tableOn(part, { ...AT, at: [40, i ? 100 : 280], isRuled: false }));
      const notes = foot.map((text, i) => ({ x: 20, y: 400 + i * 14, text }));
      return (await capture(spec, [together(line("春天的園地。", 40), first!, { texts: notes }), together(second!, line("以上是記錄。", 260))])).tables[0]!.problem;
    };
    const lines = (`1${note}`.match(/.{1,30}/gu) ?? []) as string[];
    expect(await problemOf(...lines)).toBeNull();
    // A note's mark as typically set: small, and well above the line.
    for (const by of [0, 4, 6]) {
      const [first, second] = [[HEAD, ...rows(1, 4)], rows(4, 7)].map((part, i) => tableOn(part, { ...AT, at: [40, i ? 100 : 280], isRuled: false }));
      const foot = note.match(/.{1,30}/gu)!.map((text, i) => ({ x: 27, y: 400 + i * 14, text }));
      const pages = (texts: PageSpec["texts"]): PageSpec[] => [together(line("春天的園地。", 40), first!, { texts: [{ x: 20, y: 400 - by, text: "1", size: 7 }, ...texts] }), together(second!, line("以上是記錄。", 260))];
      expect((await capture(spec, pages(foot))).tables[0]!.problem).toBeNull();
      expect((await capture(spec, pages(foot.slice(0, -1)))).tables[0]!.problem).toBe("differs");
      expect((await capture(spec, pages(foot.with(1, { ...foot[1]!, text: "改了的一行字。" })))).tables[0]!.problem).toBe("differs");
    }
    expect(await problemOf(...lines.slice(0, 2), "別的一行字。")).toBe("differs");
    expect(await problemOf("1另一本書的註釋。")).toBe("differs");
  });

  it("tells notes that begin alike, and takes one of several paragraphs whole", async () => {
    const run = (text: string): string => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
    const footnotes = ["參見前文甲。", "參見前文乙。", { raw: run("這條註有兩段，") + run("這是第二段。") }, { raw: run("種法如下：") + ["浸種。", "鬆土。", "1990年的記錄。"].map((text) => run(text).replace("<w:p>", '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>')).join("") }].map((text) => ({ afterRun: 0, text }));
    const spec: DocSpec = { paragraphs: [{ runs: "春天的園地。", footnotes }, { table: [HEAD, ...rows(1, 7)] }, { runs: "以上是記錄。" }] };
    const problemOf = async (...foot: string[]) => {
      const [first, second] = [[HEAD, ...rows(1, 4)], rows(4, 7)].map((part, i) => tableOn(part, { ...AT, at: [40, i ? 100 : 280], isRuled: false }));
      return (await capture(spec, [together(line("春天的園地。", 40), first!, { texts: foot.map((text, i) => ({ x: 20, y: 400 + i * 14, text })) }), together(second!, line("以上是記錄。", 260))])).tables[0]!.problem;
    };
    expect(await problemOf("1參見前文", "甲。", "2參見前文", "乙。")).toBeNull();
    expect(await problemOf("3這條註有兩段，", "這是第二段。")).toBeNull();
    expect(await problemOf("4種法如下：", "1.浸種。", "2.鬆土。", "3.1990年的記錄。")).toBeNull();
    expect(await problemOf("4種法如下：", "1.浸種。", "2.播種。", "3.1990年的記錄。")).toBe("differs");
    expect(await problemOf("2參見前文", "丙。")).toBe("differs");
    expect(await problemOf("3這條註有兩段，")).toBe("differs");
  });

  it("gives no picture where a table without lines has a row more than the manuscript at either end", async () => {
    const own = [HEAD, ...rows(1, 4)];
    const problemOf = async (inPdf: string[][], ...after: string[]) => {
      const table = tableOn(inPdf, { ...AT, isRuled: false });
      const tail = after.map((text, i) => line(text, table.bottom + 14 + i * 20));
      return (await capture(docOf(own, "春天的園地。", after[0] ?? "以上是記錄。"), [together(line("春天的園地。", 60), table, ...tail)])).tables[0]!;
    };
    expect(await problemOf(own, "以上是記錄。")).toMatchObject({ problem: null });
    expect(await problemOf([...own, ["丁", "通菜", "一斤"]], "以上是記錄。")).toMatchObject({ problem: "differs", pictures: [], differences: [{ row: 5, word: "", pdf: "丁通菜一斤" }] });
    expect(await problemOf([...own, ["", "61", "4,300"]], "以上是記錄。")).toMatchObject({ problem: "differs", pictures: [] });
    expect(await problemOf([["甲", "乙", "丙"], ...own], "以上是記錄。")).toMatchObject({ problem: "differs", pictures: [] });
    // One that begins as a number would, that is a row again, or whose characters stand somewhere in the text.
    for (const more of [["12", "34", "56"], ["丁", "", "8"], ["丁", "7", ""], ["", "7", "8"], own.at(-1)!, own[0]!]) {
      expect(await problemOf([...own, more], "以上是一九年的7塊地，共8種，見1234567頁。")).toMatchObject({ problem: "differs", pictures: [] });
      expect(await problemOf([more, ...own], "以上是記錄。")).toMatchObject({ problem: "differs", pictures: [] });
    }
    // The manuscript's own line, though set in the table's columns.
    const signed = tableOn([["記錄", "春日", "園丁"]], { ...AT, at: [40, 100 + own.length * 24], isRuled: false });
    const page = together(line("春天的園地。", 60), tableOn(own, { ...AT, at: [40, 100], isRuled: false }), signed);
    expect((await capture(docOf(own, "春天的園地。", "記錄　春日　園丁"), [page])).tables[0]).toMatchObject({ problem: null });
    // On the page after, too.
    const [first, second] = split(own, [["丁", "通菜", "一斤"]]);
    expect((await capture(docOf(own), [first!, second!])).tables[0]).toMatchObject({ problem: "differs", differences: [{ pdf: "丁通菜一斤" }] });
  });

  it("keeps a header alone at a page's foot where the next page repeats only some of its rows", async () => {
    const cells = (own: string[]): string => own.map((text) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`).join("");
    const heads = [HEAD, ["編號", "名稱", "斤兩"]];
    const spec: DocSpec = {
      paragraphs: [{ runs: "春天的園地。" }, { raw: `<w:tbl>${heads.map((row) => `<w:tr><w:trPr><w:tblHeader/></w:trPr>${cells(row)}</w:tr>`).join("")}${rows(1, 5).map((row) => `<w:tr>${cells(row)}</w:tr>`).join("")}</w:tbl>` }, { runs: "以上是記錄。" }],
    };
    const some = (await capture(spec, split(heads, [HEAD, ...rows(1, 5)]))).tables[0]!;
    expect(some).toMatchObject({ problem: null });
    expect(some.pictures).toHaveLength(1);
    expect(await linesIn(some.pictures[0]!.data)).toBe(7);
    const all = (await capture(spec, split(heads, [...heads, ...rows(1, 5)]))).tables[0]!;
    expect(await linesIn(all.pictures[0]!.data)).toBe(7);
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
