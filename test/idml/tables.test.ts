import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { saidIn } from "../../src/idml/tables.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { ReportItem } from "../../src/types.js";
import { TITLE } from "../helpers/make-book.js";
import { fakePdf, makeIdml, paintedRender, para, type ItemSpec } from "../helpers/make-idml.js";

const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const LONG = "黃昏時分，遠處傳來悠長的鐘聲，牧人趕着羊群慢慢走過村口的老木橋，孩子圍坐在樹下聽老人說故事。".repeat(2);
const LAST = "夜深以後，村裏只剩下一盞燈，老人把木門輕輕關上，然後慢慢走回自己的房間。";
const ROWS = [["村口的木橋", "三座", "木"], ["黃昏的鐘聲", "四次", "銅"], ["清晨的細雨", "五場", "水"]];

type Line = [x: number, y: number, text: string];

/** A page with rows printed from y = 200 on, 20 apart, and something drawn there. */
async function make({ body, rows = ROWS, more = [], rules, stories = {}, items = [], pages = 1, paint, isNext = false }: { body: string; rows?: string[][]; more?: Line[]; rules?: number[][]; stories?: Record<string, string>; items?: ItemSpec[]; pages?: number; paint?: number[][]; isNext?: boolean }): Promise<{ html: string; report: ReportItem[]; pictures: Uint8Array[] }> {
  const lines: Line[] = rows.flatMap((row, i) => row.map((cell, j): Line => [40 + j * 100, 200 + i * 20, cell]));
  const pdf = fakePdf([[[40, 80, LONG], ...lines, ...(isNext ? [] : [[40, 400, LAST] as Line]), ...more], ...Array.from({ length: pages - 1 }, (_, i): Line[] => (isNext && !i ? [[40, 80, LAST]] : []))], { images: { 1: [{ box: [42, 192, 300, 238], size: [900, 300] }] } });
  // The image only draws something there.
  const own = pdf.pictures!.bind(pdf);
  pdf.pictures = async (number) => ({ ...(await own(number)), images: [], sizes: [], rules: (rules ?? []).map(([x0, y0, x1, y1]) => [x0!, 600 - y1!, x1!, 600 - y0!]) });
  if (paint) pdf.render = paintedRender((x) => paint[Math.floor(x / 40) % paint.length]!);
  const read = await readIdml({ idml: await makeIdml({ pages, stories: { body, ...stories }, items: [{ page: 0, box: [40, 60, 360, 540], story: "body" }, ...(isNext ? [{ page: 1, box: [40, 60, 360, 540], story: "body" } as ItemSpec] : []), ...items] }), pdf });
  const { epub, report } = await buildIdmlWith({ book: read, pdf, meta }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(epub);
  const files = await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).map((one) => zip.file(one)!.async("string")));
  return { html: files.map((page) => /<body[^>]*>([^]*)<\/body>/.exec(page)![1]!.replace(/\s*\n\s*/g, "")).join(""), read, report, pictures: await Promise.all(Object.keys(zip.files).filter((one) => /image_\d+\.jpg$/.test(one)).map((one) => zip.file(one)!.async("uint8array"))) };
}

const cell = (name: string, text: string): string => `<Cell Name="${name}"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange PointSize="10"><Content>${text.replace(/\^(\d+)$/, '</Content></CharacterStyleRange><CharacterStyleRange PointSize="10" Position="Superscript"><Content>$1')}</Content></CharacterStyleRange></ParagraphStyleRange></Cell>`;
const table = (rows: string[][]): string => `<Table>${rows.flatMap((row, i) => row.map((text, j) => cell(`${j}:${i}`, text))).join("")}</Table>`;
const ALT = "表格：村口的木橋、三座、木；黃昏的鐘聲、四次、銅；清晨的細雨、五場、水";
const has = (report: ReportItem[], code: string): boolean => report.some((one) => one.code === code);

describe("the words of a row set with tabs", () => {
  const run = (text: string, isRaised = false) => ({ kind: "text", text, marks: { position: isRaised ? "super" : null } });
  it("are cut where its tabs stand, whatever is said of the numbers of notes in it", () => {
    const row = { inlines: [run("村口的木橋"), run("12", true), run("\u3000三座\u3000木")], columnsAt: [7, 10] } as unknown as Parameters<typeof saidIn>[0];
    expect(saidIn(row, new Set())).toEqual(["村口的木橋12", "三座", "木"]);
    expect(saidIn(row, new Set([12]))).toEqual(["村口的木橋（註 12）", "三座", "木"]);
  });
});

describe("tables of an InDesign book", () => {
  it("are cut out of the PDF where they stand, their words for the alternative text", async () => {
    const { html, report } = await make({ body: para(LONG) + para(table(ROWS)) + para(LAST) });
    expect(html).toMatch(new RegExp(`${LONG}</p>.*<img[^>]*alt="${ALT}"[^>]*/?>.*${LAST}`));
    expect(html.match(/三座/g)).toHaveLength(1);
    expect(report.find(({ code }) => code === "tables-pictured")).toMatchObject({ level: "green", pages: [1] });
    for (const code of ["tables-as-text", "format-not-kept", "conservation-failed"]) expect(has(report, code)).toBe(false);
  });

  it("are so where print draws some of the words twice in one place to make them bold", async () => {
    const twice = [0, 2].map((i): Line => [40, 200 + i * 20, ROWS[i]![0]!]);
    const { html, report } = await make({ body: para(LONG) + para(table(ROWS)) + para(LAST), more: twice });
    expect(html).toContain(`alt="${ALT}"`);
    expect(has(report, "tables-as-text")).toBe(false);
  });

  it("are so where they go on over the page and print says their heads again", async () => {
    const rows = [["地點", "數目", "材料"], ...ROWS, ["深夜的燈火", "兩盞", "油"], ["山上的石屋", "六間", "石"]];
    const lines = (own: string[][], y: number): Line[] => own.flatMap((row, i) => row.map((text, j): Line => [40 + j * 100, y + i * 20, text]));
    const pdf = fakePdf([[[40, 80, LONG], ...lines(rows.slice(0, 4), 460)], [...lines([rows[0]!, ...rows.slice(4)], 80), [40, 300, LAST]]]);
    const own = pdf.pictures!.bind(pdf);
    pdf.pictures = async (number) => ({ ...(await own(number)), rules: [] });
    const [first, second] = [{ page: 0, id: "a", previous: "n", next: "b" }, { page: 1, id: "b", previous: "a", next: "n" }].map((one) => ({ ...one, box: [40, 60, 360, 540], story: "body" }) as ItemSpec);
    const book = await readIdml({ idml: await makeIdml({ pages: 2, stories: { body: para(LONG) + para(table(rows)) + para(LAST) }, items: [first!, second!] }), pdf });
    const { report, counts } = await buildIdmlWith({ book, pdf: { ...pdf, render: paintedRender((x, y) => ((x >> 3) + (y >> 3)) % 2 ? [0, 0, 0] : [255, 255, 255]) }, meta }, await nodeImageProcessor());
    expect(has(report, "tables-as-text")).toBe(false);
    expect(has(report, "conservation-failed")).toBe(false);
    expect(report.find(({ code }) => code === "tables-pictured")).toMatchObject({ pages: [1] });
    expect(counts.pictures).toBe(2);
  });

  describe("to be filled in", () => {
    const HEADS = [["地點", "數目", "材料"]];
    const EMPTY = ["", "", ""];
    const line = (y: number): number[] => [40, y, 300, y + 0.5];
    it("are cut out with their rows that have no word, and nothing after them", async () => {
      const { html, report, pictures } = await make({ body: para(LONG) + para(table([...HEADS, EMPTY, EMPTY, EMPTY])) + para(LAST), rows: HEADS, rules: [190, 210, 235, 260, 285, 384].map(line), paint: [[30, 30, 30], [250, 250, 250]] });
      expect(has(report, "tables-as-text")).toBe(false);
      expect(html).toContain("<img");
      expect(html).toContain(LAST);
      const { width, height } = await sharp(pictures[0]).metadata();
      // From the line over its heads to the last of its own: 95 to 260.
      expect(height! / width!).toBeCloseTo(95 / 260, 1);
    });

    it("are left as text where but one row has none", async () => {
      const { html } = await make({ body: para(LONG) + para(table([...HEADS, EMPTY])) + para(LAST), rows: HEADS, rules: [190, 210, 235].map(line) });
      expect(html).not.toContain("<img");
    });
  });

  it("may be set with tabs", async () => {
    const { html, report } = await make({ body: para(LONG) + ROWS.map((row) => para(row.join("\t"))).join("") + para(LAST) });
    expect(html).toContain(`alt="${ALT}"`);
    expect(has(report, "conservation-failed")).toBe(false);
  });

  it("keep a pale blue ground, which is as faint as the cast of black ink", async () => {
    const { pictures } = await make({ body: para(LONG) + para(table(ROWS)) + para(LAST), paint: [[234, 237, 240], [30, 30, 30]] });
    expect(pictures).toHaveLength(1);
    const data = await sharp(pictures[0]).removeAlpha().raw().toBuffer();
    let blue = 0;
    for (let i = 0; i < data.length; i += 3) if (data[i]! > 200 && data[i + 2]! - data[i]! >= 4) blue += 1;
    expect(blue).toBeGreaterThan(data.length / 12);
  });

  it("keep the number of each cell with it", async () => {
    const numbered = 'BulletsAndNumberingListType="NumberedList"';
    const own = table(ROWS).replaceAll("<ParagraphStyleRange ", `<ParagraphStyleRange ${numbered} `);
    const { html } = await make({ body: para(LONG) + para(own) + para(LAST), rows: ROWS.map((row, i) => row.map((text, j) => `${i * 3 + j + 1}.${text}`)) });
    expect(html).toContain('alt="表格：1. 村口的木橋、2. 三座、3. 木；4. 黃昏的鐘聲、');
  });

  it("say the lines of one cell together", async () => {
    const lines = `<Table>${ROWS.flatMap((row, i) => row.map((text, j) => (i || j ? cell(`${j}:${i}`, text) : cell("0:0", "村口的，").replace("</Cell>", `${/<ParagraphStyleRange.*<\/ParagraphStyleRange>/.exec(cell("0:0", "木橋"))![0]}</Cell>`).replace("</Content></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange", "</Content><Br/></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange")))).join("")}</Table>`;
    const { html } = await make({ body: para(LONG) + para(lines) + para(LAST), rows: [["村口的，木橋", "三座", "木"], ...ROWS.slice(1)] });
    expect(html).toContain('alt="表格：村口的，木橋、三座、木；');
  });

  it("say which cells have nothing in them, but no row or column that has nothing at all", async () => {
    const rows = [["", "用料", "", "份量"], ["湯底", "清水", "", ""], ["", "", "", ""], ["麵糰", "麵粉", "", "三杯"]];
    const own = `<Table>${rows.flatMap((row, i) => row.map((text, j) => (text ? cell(`${j}:${i}`, text) : `<Cell Name="${j}:${i}"/>`))).join("")}</Table>`;
    const { html, report } = await make({ body: para(LONG) + para(own) + para(LAST), rows, rules: [[30, 185, 390, 270]] });
    expect(html).toContain('alt="表格：（空）、用料、份量；湯底、清水、（空）；麵糰、麵粉、三杯"');
    expect(has(report, "conservation-failed")).toBe(false);
  });

  it("are described by the title over all their columns, where they have one", async () => {
    // The file has no cell for those that were joined to another.
    const own = `<Table>${cell("0:0", "一天的行程").replace("<Cell ", '<Cell ColumnSpan="3" ')}${ROWS.flatMap((row, i) => row.map((text, j) => cell(`${j}:${i + 1}`, text))).join("")}</Table>`;
    const { html, report } = await make({ body: para(LONG) + para(own) + para(LAST), rows: [["一天的行程"], ...ROWS] });
    expect(html).toContain('alt="一天的行程"');
    expect(html).not.toContain("<p>一天的行程</p>");
    expect(has(report, "conservation-failed")).toBe(false);
  });

  it("are described by all their words where they have such a title over each group of rows", async () => {
    const title = (row: number, text: string): string => cell(`0:${row}`, text).replace("<Cell ", '<Cell ColumnSpan="3" ');
    const rows = (own: string[][], from: number): string => own.flatMap((row, i) => row.map((text, j) => cell(`${j}:${i + from}`, text))).join("");
    const own = `<Table>${title(0, "第一章的事")}${rows(ROWS.slice(0, 2), 1)}${title(3, "第二章的事")}${rows([ROWS[2]!, ["山上的寺廟", "兩座", "石"]], 4)}</Table>`;
    const { html } = await make({ body: para(LONG) + para(own) + para(LAST), rows: [["第一章的事"], ...ROWS.slice(0, 2), ["第二章的事"], ROWS[2]!, ["山上的寺廟", "兩座", "石"]] });
    expect(html).toMatch(/alt="表格：第一章的事；村口的木橋[^"]*；第二章的事；清晨的細雨/);
    // One with a number over all of them is of the whole.
    const named = await make({ body: para(LONG) + para(own.replace("第一章的事", "表一　各章的事")) + para(LAST), rows: [["表一　各章的事"], ...ROWS.slice(0, 2), ["第二章的事"], ROWS[2]!, ["山上的寺廟", "兩座", "石"]] });
    expect(named.html).toMatch(/alt="表一\s各章的事"/);
  });

  it("do not share the caption of a picture on the facing page", async () => {
    const lines = ROWS.flatMap((row, i) => row.map((text, j): Line => [40 + j * 100, 200 + i * 20, text]));
    const pdf = fakePdf([[[40, 62, "第一章　木橋"], [40, 80, LONG], ...lines], [[100, 312, "圖一　木橋"], [40, 400, LAST]]], { images: { 1: [{ box: [42, 192, 300, 238], size: [900, 900] }], 2: [{ box: [100, 100, 300, 300], size: [900, 900] }] } });
    const own = pdf.pictures!.bind(pdf);
    pdf.pictures = async (number) => ({ ...(await own(number)), ...(number === 1 && { images: [], sizes: [] }), rules: [] });
    const body = { story: "body", box: [40, 60, 360, 280] as ItemSpec["box"] };
    const idml = await makeIdml({
      pages: 2, isFacing: true, styles: TITLE, stories: { body: para("第一章　木橋", { style: "title", size: 20 }) + para(LONG) + para(table(ROWS)), name: para("圖一　木橋", { size: 8 }), last: para(LAST) },
      items: [{ page: 0, ...body }, { page: 1, box: [100, 100, 300, 300], file: "a.jpg" }, { page: 1, box: [100, 305, 300, 320], story: "name" }, { page: 1, box: [40, 390, 360, 540], story: "last" }],
    });
    const { epub } = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta, structure: [{ index: 0, role: "h1" }] }, await nodeImageProcessor());
    const zip = await JSZip.loadAsync(epub);
    const html = (await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).map((one) => zip.file(one)!.async("string")))).join("");
    const [figure] = /<div class="figure">[^]*?<\/div>/.exec(html)!;
    expect(figure).toContain('<p class="caption">圖一');
    expect(figure.match(/<img/g)).toHaveLength(1);
    expect(html).toContain(`alt="${ALT}"`);
  });

  it("are not described by the unit of their numbers, though it stands over all their columns", async () => {
    const own = `<Table>${cell("0:0", "單位：萬元").replace("<Cell ", '<Cell ColumnSpan="3" ')}${ROWS.flatMap((row, i) => row.map((text, j) => cell(`${j}:${i + 1}`, text))).join("")}</Table>`;
    const { html } = await make({ body: para(LONG) + para(own) + para(LAST), rows: [["單位：萬元"], ...ROWS] });
    expect(html).toContain(`alt="${ALT.replace("表格：", "表格：單位：萬元；")}"`);
  });

  it("say cells joined into one once, and not as empty where they were", async () => {
    const joined = [["木器和銅器"], ["清晨的細雨", "五場", "水"]];
    const own = `<Table>${ROWS.slice(0, 2).flatMap((row, i) => row.map((text, j) => cell(`${j}:${i}`, text))).join("")}${cell("0:2", joined[0]![0]!).replace("<Cell ", '<Cell ColumnSpan="3" ')}${joined[1]!.map((text, j) => cell(`${j}:3`, text)).join("")}</Table>`;
    const { html } = await make({ body: para(LONG) + para(own) + para(LAST), rows: [...ROWS.slice(0, 2), ...joined] });
    expect(html).toContain(`alt="${ALT.replace("；清晨", "；木器和銅器；清晨")}"`);
  });

  it("are parted by other signs where a cell has those", async () => {
    const rows = [["村口的木橋。", "三座、新的", "木"], ...ROWS.slice(1)];
    const { html } = await make({ body: para(LONG) + para(table(rows)) + para(LAST), rows });
    expect(html).toContain('alt="表格：村口的木橋；三座、新的；木。黃昏的鐘聲；四次；銅。清晨的細雨；五場；水"');
  });

  it("stay text where something else is printed among them, or a row is not found", async () => {
    const stories = { side: para("旁邊另有一句說話") };
    const items: ItemSpec[] = [{ page: 0, box: [100, 205, 200, 218], story: "side" }];
    const among = await make({ body: para(LONG) + para(table(ROWS)) + para(LAST), stories, items, more: [[100, 212, "旁邊另有一句說話"]] });
    expect(among.html).not.toContain("<img");
    expect(has(among.report, "tables-as-text")).toBe(true);
    const gone = await make({ body: para(LONG) + para(table([...ROWS, ["深夜的星光", "六顆", "火"]])) + para(LAST) });
    expect(gone.html).not.toContain("<img");
    expect(gone.html).toContain("深夜的星光");
  });

  it("stay text where a cell has but a sign and nothing drawn tells how far they go", async () => {
    const rows = ROWS.map(([name, count]) => [name!, count!, "✓"]);
    const bare = await make({ body: para(LONG) + para(table(rows)) + para(LAST), rows });
    expect(bare.html).not.toContain("<img");
    const framed = await make({ body: para(LONG) + para(table(rows)) + para(LAST), rows, rules: [[30, 185, 300, 250]] });
    expect(framed.html).toContain('data-table="1"');
    expect(framed.html).toContain("三座、✓；");
  });

  it("stay text where a row has a note or a picture and no word", async () => {
    const own = table(ROWS).replace("</Table>", `<Cell Name="0:9"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange><Rectangle Self="r"><Properties><PathGeometry><GeometryPathType><PathPointArray>${["0 0", "0 9", "9 9", "9 0"].map((at) => `<PathPointType Anchor="${at}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties><Image><Link LinkResourceURI="file:/x/a.jpg"/></Image></Rectangle></CharacterStyleRange></ParagraphStyleRange></Cell></Table>`);
    expect((await make({ body: para(LONG) + para(own) + para(LAST) })).html).not.toContain("<img");
  });

  describe("that only their lines tell", () => {
    /** The lines around and between so many rows and columns of the words. */
    const grid = (rows: number, columns: number, width = 100): number[][] => [
      ...Array.from({ length: rows + 1 }, (_, i) => [34, 186 + i * 20, 34 + columns * width, 186.5 + i * 20]), ...Array.from({ length: columns + 1 }, (_, i) => [34 + i * width, 186, 34.5 + i * width, 186 + rows * 20]),
    ];
    const PAIRS = ROWS.map((row) => row.slice(0, 2));
    const inFrames = (rows: string[][]): Pick<Parameters<typeof make>[0], "stories" | "items"> => ({
      stories: Object.fromEntries(rows.flatMap((row, i) => row.map((one, j) => [`c${i}${j}`, para(one)]))),
      items: rows.flatMap((row, i) => row.map((_, j): ItemSpec => ({ page: 0, story: `c${i}${j}`, box: [36 + j * 100, 188 + i * 20, 130 + j * 100, 204 + i * 20] }))),
    });
    const SAID = "表格：村口的木橋、三座；黃昏的鐘聲、四次；清晨的細雨、五場";

    it("are cut out with two columns set with tabs", async () => {
      const body = para(LONG) + PAIRS.map((row) => para(row.join("\t"))).join("") + para(LAST);
      const { html, report } = await make({ body, rows: PAIRS, rules: grid(3, 2) });
      expect(html).toContain(`alt="${SAID}"`);
      expect(html.match(/三座/g)).toHaveLength(1);
      expect(has(report, "conservation-failed")).toBe(false);
      expect((await make({ body, rows: PAIRS })).html).not.toContain("alt=\"表格");
    });

    it("are cut out with each cell in a frame of its own", async () => {
      for (const rows of [PAIRS, PAIRS.slice(0, 2), ROWS.slice(0, 2)]) {
        const { html, report } = await make({ body: para(LONG) + para(LAST), rows, rules: grid(rows.length, rows[0]!.length), ...inFrames(rows) });
        expect(html).toContain(`alt="表格：${rows.map((row) => row.join("、")).join("；")}"`);
        expect(html).toMatch(new RegExp(`${LONG}</p>.*<img.*${LAST}`));
        expect(html.match(/三座/g)).toHaveLength(1);
        expect(has(report, "conservation-failed")).toBe(false);
      }
    });

    it("take no line under them for a row that is blank between others", async () => {
      const own = `<Table>${[PAIRS[0]!, ["", ""], PAIRS[1]!].flatMap((row, i) => row.map((text, j) => (text ? cell(`${j}:${i}`, text) : `<Cell Name="${j}:${i}"/>`))).join("")}</Table>`;
      const { read } = await make({ body: para(LONG) + para(own) + para(LAST), rows: PAIRS.slice(0, 2) });
      const rows = read.paragraphs.filter((one) => one.table !== null);
      expect(rows.map(({ blankRows }) => blankRows)).toEqual([1, undefined]);
    });

    it("say which cells are left blank", async () => {
      const rows = [["星期一", "早上", "下雨天"], ["星期二", "", "大晴天"]];
      const isIn = (rows: string[][]): Pick<Parameters<typeof make>[0], "stories" | "items"> => {
        const { stories, items } = inFrames(rows);
        return { stories: Object.fromEntries(Object.entries(stories!).filter(([, xml]) => xml !== para(""))), items: items!.filter(({ story }) => stories![story!] !== para("")) };
      };
      const said = async (all: string[][], rules = grid(all.length, 3)): Promise<string> => /alt="(表格[^"]*)"/.exec((await make({ body: para(LONG) + para(LAST), rows: all, rules, ...isIn(all) })).html)?.[1] ?? "";
      expect(await said(rows)).toBe("表格：星期一、早上、下雨天；星期二、（空）、大晴天");
      // One that goes on over the next has no line between them.
      const header = [["星期一", "", "下雨天"], ["星期二", "早上", "大晴天"]];
      const joined = grid(2, 3).flatMap(([x0, y0, x1, y1]) => (x0 === 134 && y1! - y0! > 1 ? [[x0, 206, x1!, y1!]] : [[x0!, y0!, x1!, y1!]]));
      expect(await said(header, joined)).toBe("表格：星期一、下雨天；星期二、早上、大晴天");
      // Nothing of a column or a row that has no words at all.
      expect(await said(rows.map(([a, , c]) => [a!, "", c!]))).toBe("表格：星期一、下雨天；星期二、大晴天");
      const tabs = await make({ body: para(LONG) + rows.map((row) => para(row.join("\t"))).join("") + para(LAST), rows, rules: grid(2, 3) });
      expect(tabs.html).toContain('alt="表格：星期一、早上、下雨天；星期二、（空）、大晴天"');
    });

    it("read across a page that lies across in an upright book", async () => {
      const { stories, items } = inFrames(PAIRS);
      const book = await make({ body: para(LONG) + para(LAST), rows: PAIRS, rules: grid(3, 2), stories, items });
      expect(book.html).toContain(`alt="${SAID}"`);
      const upright = para(LONG).replace("<ParagraphStyleRange", '<StoryPreference StoryOrientation="Vertical"/><ParagraphStyleRange') + para(LAST);
      expect((await make({ body: upright, rows: PAIRS, rules: grid(3, 2), stories, items })).html).toContain(`alt="${SAID}"`);
    });

    it.each([4, 8, 14])("are none where each cell has a frame of its own, %i points from the next", async (gap) => {
      const rows = PAIRS.slice(0, 2);
      const at = (i: number, j: number): number[] => [34 + j * (90 + gap), 186 + i * (18 + gap), 124 + j * (90 + gap), 204 + i * (18 + gap)];
      const spots = rows.flatMap((row, i) => row.map((text, j) => ({ text, i, j, box: at(i, j) })));
      const { html, report } = await make({
        body: para(LONG) + para(LAST), rows: [], rules: spots.map(({ box }) => box), more: spots.map(({ text, box }): Line => [box[0]! + 4, box[1]! + 13, text]),
        stories: Object.fromEntries(spots.map(({ text, i, j }) => [`c${i}${j}`, para(text)])), items: spots.map(({ i, j, box }): ItemSpec => ({ page: 0, story: `c${i}${j}`, box: box as [number, number, number, number] })),
      });
      for (const { text } of spots) expect(html.replace(/alt="[^"]*"/g, "")).toContain(text);
      expect(html).not.toContain('alt="表格');
      expect(has(report, "labels-pictured")).toBe(false);
    });

    it("stay text in a box without lines within, or with something else in it", async () => {
      const box = [...grid(1, 1, 200).map(([x0, y0, x1, y1]) => [x0!, y0!, x1!, y1! > 200 ? 246 : y1!]), [34, 246, 234, 246.5]];
      expect((await make({ body: para(LONG) + para(LAST), rows: PAIRS, rules: box, ...inFrames(PAIRS) })).html).not.toContain("alt=\"表格");
      expect((await make({ body: para(LONG) + para(LAST), rows: PAIRS, rules: grid(3, 2), ...inFrames(PAIRS), more: [[100, 215, "不屬此表"]] })).html).not.toContain("alt=\"表格");
    });
  });

  it("stay text in one column or one row", async () => {
    for (const rows of [ROWS.map(([first]) => [first!]), [ROWS[0]!]]) {
      const { html } = await make({ body: para(LONG) + para(table(rows)) + para(LAST), rows });
      expect(html).not.toContain("<img");
    }
  });

  describe("whose PDF lacks letters", () => {
    // As a font that is cut down may leave out a letter said before.
    const lacking = [["村口木橋", "三座", "木"], ["黃昏鐘聲", "四", "銅"], ["清晨細雨", "五場", "水"]];
    const lines = [[38, 185, 300, 186], [38, 250, 300, 251], [38, 185, 39, 251]];

    it("are cut out between what stands before and after them", async () => {
      const { html, report } = await make({ body: para(LONG) + para(table(ROWS)) + para(LAST), rows: lacking, rules: lines });
      expect(html).toMatch(new RegExp(`${LONG}</p>.*<img[^>]*alt="${ALT}"[^>]*/?>.*${LAST}`));
      expect(has(report, "tables-as-text")).toBe(false);
    });

    it("stay text where nothing is drawn, or something else is there", async () => {
      const body = para(LONG) + para(table(ROWS)) + para(LAST);
      expect((await make({ body, rows: lacking })).html).not.toContain("<img");
      expect((await make({ body, rows: lacking, rules: lines, more: [[40, 300, "旁邊另有一句說話不屬表格"]] })).html).not.toContain("<img");
    });

    it("have the notes whose numbers are in them right after, with their numbers", async () => {
      const rows = ROWS.map((row, i) => (i ? row : [row[0]!, `${row[1]}^12`, row[2]!]));
      const { html, report } = await make({
        body: para(LONG) + para(table(rows)) + para(LAST), rows: lacking.map((row, i) => (i ? row : [row[0]!, "三座12", row[2]!])), rules: lines,
        stories: { foot: para("12｜ 山谷裏最舊的一座。", { size: 7 }) + para("13｜ 另一條註釋的文字。", { size: 7 }) }, items: [{ page: 0, box: [40, 550, 360, 590], story: "foot" }],
        more: [[40, 560, "12｜ 山谷裏最舊的一座。"], [40, 575, "13｜ 另一條註釋的文字。"]],
      });
      expect(html).toMatch(new RegExp(`<img[^>]*data-table="1"[^>]*/?></p><p[^>]*>12｜ 山谷裏最舊的一座。</p>.*${LAST}.*13｜`));
      expect(report.find(({ code }) => code === "table-notes")).toMatchObject({ level: "yellow", pages: [1] });
      expect(html).toMatch(/<img[^>]*alt="表格：[^"]*三座（註 12）[^"]*"/);
      expect(html).not.toContain("（註 13）");
    });

    it("leave what opens with an amount of theirs where it is", async () => {
      const rows = ROWS.map((row, i) => (i ? row : [row[0]!, `${row[1]}12`, "12"]));
      const { report } = await make({
        body: para(LONG) + para(table(rows)) + para(LAST), rows: lacking.map((row, i) => (i ? row : [row[0]!, "三座12", "12"])), rules: lines,
        stories: { foot: para("12｜ 山谷裏最舊的一座。", { size: 7 }) }, items: [{ page: 0, box: [40, 550, 360, 590], story: "foot" }], more: [[40, 560, "12｜ 山谷裏最舊的一座。"]],
      });
      expect(has(report, "tables-pictured")).toBe(true);
      expect(has(report, "table-notes")).toBe(false);
    });

    it.each([["a mark at the end of a line", "三座^12", true], ["a circled mark", "三座⑫", true], ["one after a short word", "UK^12", true], ["the power of ten", "5×10^12", false], ["the power of a figure", "2^12", false], ["one after a figure", "2019^12", true], ["an amount of something", "共12座", false]])("know %s for what it is", async (_, text, isMark) => {
      const rows = ROWS.map((row, i) => (i ? row : [row[0]!, text, row[2]!]));
      const { report } = await make({
        body: para(LONG) + para(table(rows)) + para(LAST), rows: rows.map((row) => row.map((one) => one.replace("^", ""))),
        stories: { foot: para("12｜ 山谷裏最舊的一座。", { size: 7 }) }, items: [{ page: 0, box: [40, 550, 360, 590], story: "foot" }], more: [[40, 560, "12｜ 山谷裏最舊的一座。"]],
      });
      expect(has(report, "tables-pictured")).toBe(true);
      expect(has(report, "table-notes")).toBe(isMark);
    });

    it("stay text where the last rows are not on the page, and what follows is on the next", async () => {
      const more = [...ROWS, ["正午的烈日", "六場", "火"], ["深夜的星光", "七顆", "金"]];
      const { html } = await make({ body: para(LONG) + para(table(more)) + para(LAST), rows: lacking, rules: lines, pages: 2, isNext: true });
      expect(html).not.toContain("<img");
    });
  });
});
