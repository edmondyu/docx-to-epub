import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { checkConservation } from "../../src/index.js";
import { build } from "../../src/node.js";
import { captureTables } from "../../src/tables/capture.js";
import type { BuildInput } from "../../src/types.js";
import { makeDocx, type DocSpec } from "../helpers/make-docx.js";
import { line, makePdf, tableOn, together, type PageSpec } from "../helpers/make-pdf.js";

const ROWS = [["地塊", "作物", "收成"], ["甲", "黃瓜", "三斤"], ["乙", "番茄", "四斤"]];
const HEADING = { runs: "第一章　園地", style: "Heading1" };
const around = (table: DocSpec["paragraphs"][number]): DocSpec => ({ paragraphs: [HEADING, { runs: "春天的園地。" }, table, { runs: "以上是記錄。" }] });
const PAGE: PageSpec = together(line("第一章　園地", 40), line("春天的園地。", 60), tableOn(ROWS, { at: [40, 100], widths: [100, 110, 110] }), line("以上是記錄。", 220));

async function make(spec: DocSpec, options: BuildInput["options"] = {}, pages?: PageSpec[]) {
  const docx = await makeDocx(spec);
  const tables = pages && (await captureTables(docx, makePdf(pages)));
  const result = await build({ docx, meta: { title: "園地", author: "某人" }, options, tables });
  const zip = await JSZip.loadAsync(result.epub);
  const names = Object.keys(zip.files);
  const html = (await Promise.all(names.filter((name) => /Text\/.*\.xhtml$/.test(name) && !/nav|cover/.test(name)).map((name) => zip.file(name)!.async("string")))).join("\n");
  const codes = result.report.filter(({ level }) => level !== "green").map(({ code }) => code).filter((code) => code !== "cover-missing");
  return { ...result, zip, html, codes, lines: [...html.matchAll(/<p class="(row-\w+)">(.*?)<\/p>/g)].map((m) => [m[1], m[2]!.replace(/<[^>]+>/g, "")]) };
}

const cell = (text: string, pPr = "", tcPr = ""): string => `<w:tc><w:tcPr>${tcPr}</w:tcPr><w:p><w:pPr>${pPr}</w:pPr>${text ? `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>` : ""}</w:p></w:tc>`;
const bold = (text: string): string => `<w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r></w:p></w:tc>`;
const row = (...cells: string[]): string => `<w:tr>${cells.join("")}</w:tr>`;
const table = (...rows: string[]): { raw: string } => ({ raw: `<w:tbl>${rows.join("")}</w:tbl>` });
const NUMBERED = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>';

describe("a table in a book", () => {
  it("is red without a PDF, with what to do about it", async () => {
    const { report, tables, codes, conservation } = await make(around({ table: ROWS }));
    expect(codes).toEqual(["table-present"]);
    expect(conservation).toMatchObject({ ok: false, ledger: { deleted: 16 }, besidesTables: { ok: true, ledger: { deleted: 0, added: 0 } } });
    expect(report.find(({ code }) => code === "table-present")).toMatchObject({ level: "red", paragraph: 2, detail: "表 1「地塊 作物 收成 甲 黃瓜 三斤 乙 番」" });
    expect(tables).toEqual([{ number: 1, paragraph: 2, opening: "地塊 作物 收成 甲 黃瓜 三斤 乙 番", rows: 3, columns: 3, rowsProblem: null, isShaded: false, shownAs: null }]);
  });

  it("is all that is red without a PDF, its notes too, unless other text is lost", async () => {
    const noted = `<w:tc><w:p><w:r><w:t>黃瓜</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p></w:tc>`;
    // Two of its cells refer to the note.
    const spec = around(table(row(cell("甲"), noted), row(cell("乙"), noted)));
    spec.paragraphs.push({ runs: "另有一註。", footnotes: [{ afterRun: 0, text: "本地品種。" }] });
    // The note belongs to the text too.
    expect((await make(spec)).codes).toEqual(["table-present"]);
    const own = await JSZip.loadAsync(await makeDocx(spec));
    const xml = await own.file("word/document.xml")!.async("string");
    const last = xml.lastIndexOf("<w:footnoteReference");
    own.file("word/document.xml", xml.slice(0, last) + xml.slice(xml.indexOf("/>", last) + 2));
    const alone = await build({ docx: await own.generateAsync({ type: "uint8array" }), meta: { title: "園地", author: "某人" } });
    expect(alone.report.map(({ code }) => code)).toContain("table-present");
    expect(alone.report.map(({ code }) => code)).not.toContain("conservation-failed");

    const docx = await makeDocx(around({ table: ROWS }));
    const { epub } = await build({ docx, meta: { title: "園地", author: "某人" } });
    const zip = await JSZip.loadAsync(epub);
    const [page] = zip.file(/Text\/.*\.xhtml$/).filter(({ name }) => !/nav|cover/.test(name));
    zip.file(page!.name, (await page!.async("string")).replace("以上是記錄。", "以上是"));
    const short = await zip.generateAsync({ type: "uint8array" });
    // 記錄。 is lost besides the table, though the table alone is left aside.
    expect(await checkConservation(docx, short, { missingTables: [[2, 3, 4, 5, 6, 7, 8, 9, 10]] })).toMatchObject({ ok: false, besidesTables: { ok: false, ledger: { deleted: 3, added: 0 } } });
  });

  it("says （圖） for a cell of pictures alone, on the page of its row, and takes no more of them for the table's", async () => {
    const drawn = '<w:tc><w:p><w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/></w:drawing></w:r></w:p></w:tc>';
    const rows = Array.from({ length: 23 }, (_, i) => [`地${i + 1}`, "", "三斤"]);
    const at = { widths: [100, 110, 110] };
    const pages = [tableOn([["地塊", "相片", "收成"], ...rows.slice(0, 11)], { ...at, at: [40, 212] }), tableOn(rows.slice(11), { ...at, at: [40, 60] })];
    const inWord = rows.map(([name, , crop], i) => row(cell(name!), i === 1 || i === 20 ? drawn : cell(""), cell(crop!)));
    const docx = await makeDocx(around(table(row(cell("地塊"), cell("相片"), cell("收成")), ...inWord)));
    const { pictures: _, ...source } = makePdf(pages);
    const capture = await captureTables(docx, source);
    const { pictures } = capture.tables[0]!;
    expect(pictures.map(({ alt }) => alt.split("\n").filter((own) => own.includes("圖")))).toEqual([["地2｜（圖）｜三斤"], ["地21｜（圖）｜三斤"]]);
    const okOf = async () => (await build({ docx, meta: { title: "園地", author: "某人" }, tables: capture })).conservation.ok;
    expect(await okOf()).toBe(true);
    pictures[1]!.alt = pictures[1]!.alt.replace("地22｜", "地22｜（圖）｜");
    expect(await okOf()).toBe(false);
  });

  it("does not take a text that says （圖） for a cell of pictures", async () => {
    const drawn = '<w:tc><w:p><w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/></w:drawing></w:r></w:p></w:tc>';
    const rows = [row(cell("甲"), cell("乙")), row(drawn, cell("（圖）")), row(cell("丙"), cell("丁"))];
    const pdf = (...texts: string[][]) => {
      const { pictures: _, ...source } = makePdf([tableOn(texts, { at: [40, 100], widths: [100, 100] })]);
      return source;
    };
    const texts = [["甲", "乙"], ["", "（圖）"], ["丙", "丁"]];
    const docx = await makeDocx(around(table(...rows)));
    const tables = await captureTables(docx, pdf(...texts));
    const isKept = async () => (await build({ docx, meta: { title: "園地", author: "某人" }, tables })).conservation.ok;
    const [picture] = tables.tables[0]!.pictures;
    expect(picture!.alt).toBe("甲｜乙\n（圖）｜（圖）\n丙｜丁");
    expect(await isKept()).toBe(true);
    picture!.alt = "甲｜乙\n（圖）\n丙｜丁";
    expect(await isKept()).toBe(false);

    // The PDF lacks that text, in a row, among the names of columns, or as a row of its own.
    const without = async (own: string[], ...shown: string[][]) => (await captureTables(await makeDocx(around(table(...own))), pdf(...shown))).tables[0]!.problem;
    expect(await without(rows, texts[0]!, ["", ""], texts[2]!)).not.toBeNull();
    expect(await without([row(cell("甲"), cell("（圖）")), rows[2]!], ["甲", ""], texts[2]!)).not.toBeNull();
    expect(await without([rows[0]!, row(cell("（圖）"), cell("（圖）")), rows[2]!], texts[0]!, texts[2]!)).not.toBeNull();
  });

  it("finds a text that reads as the word for a picture, after several cells of pictures", async () => {
    const drawn = '<w:tc><w:p><w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/></w:drawing></w:r></w:p></w:tc>';
    const docx = await makeDocx(around(table(row(cell("甲"), cell("乙"), cell("丙"), cell("丁"), cell("戊")), row(drawn, drawn, drawn, drawn, cell("圖")))));
    const { pictures: _, ...source } = makePdf([tableOn([["甲", "乙", "丙", "丁", "戊"], ["", "", "", "", "圖"]], { at: [40, 100], widths: [60, 60, 60, 60, 60] })]);
    const capture = await captureTables(docx, source);
    expect(capture.tables[0]!.pictures[0]!.alt).toBe("甲｜乙｜丙｜丁｜戊\n（圖）｜（圖）｜（圖）｜（圖）｜圖");
    expect((await build({ docx, meta: { title: "園地", author: "某人" }, tables: capture })).conservation.ok).toBe(true);
  });

  it("puts a row of pictures alone after the end of a row that goes over the page", async () => {
    const drawn = '<w:tc><w:p><w:r><w:drawing><a:blip xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"/></w:drawing></w:r></w:p></w:tc>';
    const [above, below] = [Array.from({ length: 22 }, (_, i) => `上段${i + 1}`), Array.from({ length: 22 }, (_, i) => `下段${i + 1}`)];
    const long = `<w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${[...above, ...below].map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join("")}</w:tc>`;
    const docx = await makeDocx(around(table(row(cell("欄一"), cell("欄二")), row(long), row(drawn, drawn), row(cell("末行"), cell("二格")))));
    const pages = [tableOn([["欄一", "欄二"], ...above.map((text) => [text, ""])], { at: [40, 60], widths: [160, 160], rowHeight: 20 }), tableOn([...below.map((text) => [text, ""]), ["", ""], ["末行", "二格"]], { at: [40, 60], widths: [160, 160], rowHeight: 20 })];
    const { pictures: _, ...source } = makePdf(pages);
    const capture = await captureTables(docx, source);
    const { problem, pictures } = capture.tables[0]!;
    expect(problem).toBeNull();
    expect(pictures.map(({ alt }) => alt.includes("（圖）｜（圖）"))).toEqual([false, true]);
    expect((await build({ docx, meta: { title: "園地", author: "某人" }, tables: capture })).conservation.ok).toBe(true);
  });

  it("stands in its place as a picture, stored as drawn, with its words as the alt text", async () => {
    const { html, zip, codes, conservation, tables, report } = await make(around({ table: ROWS }), {}, [PAGE]);
    expect(codes).toEqual([]);
    expect(conservation.ok).toBe(true);
    expect(tables[0]!.shownAs).toBe("pictures");
    expect(report.find(({ code }) => code === "tables-pictured")).toMatchObject({ level: "green" });
    expect(html).toMatch(/春天的園地。<\/p>\s*<p class="align-center"><img data-table="1" class="fit table-picture" src="\.\.\/Images\/image_001\.png" alt="地塊｜作物｜收成&#10;甲｜黃瓜｜三斤&#10;乙｜番茄｜四斤"\/><\/p>\s*<p>以上是記錄。/);
    const png = await zip.file(/image_001\.png$/)[0]!.async("uint8array");
    expect(new DataView(png.buffer, png.byteOffset).getUint32(16)).toBe(1200);
  });

  it("fails the conservation check where a picture's alt text lacks some of the table", async () => {
    const docx = await makeDocx(around({ table: ROWS }));
    const capture = await captureTables(docx, makePdf([PAGE]));
    capture.tables[0]!.pictures[0]!.alt = capture.tables[0]!.pictures[0]!.alt.replace("四斤", "五斤");
    const { report } = await build({ docx, meta: { title: "園地", author: "某人" }, tables: capture });
    const item = report.find(({ code }) => code === "conservation-failed")!;
    expect(item.level).toBe("red");
    // Where to look, and never whole paragraphs.
    expect(item.detail).toMatch(/^刪 16 字，增 0 字\ntext-deleted /);
  });

  it("fails the conservation check where an alt text says more than the table, other than its numbers", async () => {
    const spec: DocSpec = {
      ...around(table(row(cell("浸種", NUMBERED), cell("一晚")), row(cell("鬆土", NUMBERED), cell("一日")))),
      numbering: [{ numId: 1, fmt: "decimal", lvlText: "%1." }],
    };
    const docx = await makeDocx(spec);
    const page = tableOn([["1.浸種", "一晚"], ["2.鬆土", "一日"]], { at: [40, 100], widths: [160, 160] });
    const okWith = async (from: string, to: string): Promise<boolean> => {
      const capture = await captureTables(docx, makePdf([page]));
      const [picture] = capture.tables[0]!.pictures;
      expect(picture!.alt).toBe("1. 浸種｜一晚\n2. 鬆土｜一日");
      picture!.alt = picture!.alt.replace(from, to);
      return (await build({ docx, meta: { title: "園地", author: "某人" }, tables: capture })).conservation.ok;
    };
    expect(await okWith("", "")).toBe(true);
    expect(await okWith("2. 鬆", "鬆")).toBe(true);
    for (const [from, to] of [["1. ", "額外文字"], ["1. ", "1. 額外"], ["一晚", "3. 一晚"], ["2. ", "2. • "], ["一日", "一日。"], ["鬆土", ""]] as const) expect(await okWith(from, to)).toBe(false);
  });

  it("takes a header said again in a second picture for no added text", async () => {
    const HEAD = ["地塊", "作物", "收成"];
    const rows = Array.from({ length: 23 }, (_, i) => [`地${i + 1}`, "黃瓜", "三斤"]);
    const at = { widths: [100, 110, 110] };
    const pages = [tableOn([HEAD, ...rows.slice(0, 11)], { ...at, at: [40, 212] }), tableOn([HEAD, ...rows.slice(11)], { ...at, at: [40, 60] })];
    const docx = await makeDocx(around({ table: [HEAD, ...rows] }));
    const capture = await captureTables(docx, makePdf(pages));
    const { pictures } = capture.tables[0]!;
    expect(pictures.map(({ repeatedLines }) => repeatedLines)).toEqual([0, 1]);
    const okOf = async () => (await build({ docx, meta: { title: "園地", author: "某人" }, tables: capture })).conservation.ok;
    expect(await okOf()).toBe(true);
    pictures[1]!.alt = pictures[1]!.alt.replace("地塊", "額外");
    expect(await okOf()).toBe(false);
  });

  it("says raised digits as such in the alt text, and still finds all of the source there", async () => {
    const area = `<w:tc><w:p><w:r><w:t>8 m</w:t></w:r><w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:t>2</w:t></w:r></w:p></w:tc>`;
    const page = tableOn([["甲", "8 m"], ["乙", "番茄"]], { at: [40, 100], widths: [160, 160] });
    const { x, y } = page.texts[1]!;
    page.texts.splice(2, 0, { x: x + 36, y: y - 4, text: "2", size: 7 });
    const { html, conservation } = await make(around(table(row(cell("甲"), area), row(cell("乙"), cell("番茄")))), {}, [page]);
    expect(html).toContain('alt="甲｜8 m²&#10;乙｜番茄"');
    expect(conservation.ok).toBe(true);
  });

  it("counts on after a table as Word does, however the table is set", async () => {
    const item = (text: string): DocSpec["paragraphs"][number] => ({ raw: `<w:p><w:pPr>${NUMBERED}</w:pPr><w:r><w:t>${text}</w:t></w:r></w:p>` });
    const spec: DocSpec = {
      paragraphs: [HEADING, item("選地"), table(row(cell("浸種", NUMBERED), cell("一晚")), row(cell("鬆土", NUMBERED), cell("一日"))), item("澆水")],
      numbering: [{ numId: 1, fmt: "decimal", lvlText: "%1." }],
    };
    const page = tableOn([["2.浸種", "一晚"], ["3.鬆土", "一日"]], { at: [40, 100], widths: [160, 160] });
    for (const made of [await make(spec, {}, [page]), await make(spec, { tablesAsRows: [2] }), await make(spec)]) expect(made.html).toMatch(/<ol start="4">\s*<li>澆水/);
  });

  it("says why a table was not cut out, and what differs", async () => {
    const other = together(tableOn(ROWS.map((cells) => cells.map((text) => (text === "四斤" ? "五斤" : text))), { at: [40, 100], widths: [100, 110, 110] }));
    const { report } = await make(around({ table: ROWS }), {}, [other]);
    expect(report.find(({ code }) => code === "table-not-captured")).toMatchObject({ level: "red", detail: "表 1「地塊 作物 收成 甲 黃瓜 三斤 乙 番」\nPDF 第 1 頁\n第 3 列：Word「四斤」，PDF「五斤」" });
    const scan = await make(around({ table: ROWS }), {}, [{ texts: [] }]);
    expect(scan.report.find(({ code }) => code === "table-not-captured")!.message).toMatch(/掃描/);
  });

  it("neither hides the title of its chapter nor names a page", async () => {
    const spec: DocSpec = { paragraphs: [{ runs: "地塊作物", style: "Heading1" }, { table: ROWS }] };
    const { html, outline } = await make(spec, {}, [PAGE]);
    expect(html).not.toContain("displaynone");
    expect(outline.map(({ title }) => title)).toEqual(["地塊作物"]);
  });

  it("is not shrunk to share a page with its caption", async () => {
    const spec: DocSpec = { styles: [{ id: "Caption", name: "caption" }], paragraphs: [HEADING, { runs: "表 1　收成", style: "Caption" }, { table: ROWS }, { runs: "以上是記錄。" }] };
    const { html } = await make(spec, {}, [PAGE]);
    expect(html).toMatch(/<div class="figure">\s*<p class="caption">表 1　收成<\/p>\s*<p class="align-center"><img data-table="1" class="fit table-picture"/);
  });

  it("lists its notes after the picture", async () => {
    const noted = `<w:tc><w:p><w:r><w:t>黃瓜</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p></w:tc>`;
    const spec = around(table(row(cell("甲"), noted), row(cell("乙"), cell("番茄"))));
    spec.paragraphs.push({ runs: "另有一註。", footnotes: [{ afterRun: 0, text: "本地品種。" }] });
    const page = tableOn([["甲", "黃瓜"], ["乙", "番茄"]], { at: [40, 100], widths: [160, 160] });
    const { x, y } = page.texts[1]!;
    page.texts.splice(2, 0, { x: x + 24, y: y - 5, text: "1", size: 7 });
    const { html, codes, conservation } = await make(spec, {}, [page]);
    expect(codes).toContain("table-notes");
    expect(conservation.ok).toBe(true);
    expect(html).toMatch(/table-picture"[^>]*alt="甲｜黃瓜&#10;乙｜番茄"\/><\/p>\s*<p><[^>]*>.*?noteref/s);
  });
});

describe("a table as lines of text", () => {
  it("says the names of three columns for each row", async () => {
    const { lines, codes, conservation, tables } = await make(around(table(row(bold("地塊"), bold("作物"), bold("收成")), row(cell("甲"), cell("黃瓜"), cell("三斤")), row(cell("乙"), cell("番茄"), cell("")))), { tablesAsRows: [2] });
    expect(lines).toEqual([["row-line", "地塊：甲"], ["row-item", "作物：黃瓜"], ["row-item", "收成：三斤"], ["row-line", "地塊：乙"], ["row-item", "作物：番茄"]]);
    expect({ codes, ok: conservation.ok, shownAs: tables[0]!.shownAs }).toEqual({ codes: ["tables-as-rows"], ok: true, shownAs: "rows" });
  });

  it("knows a column's name of several paragraphs, or with a number, when it is said again", async () => {
    const two = `<w:tc>${["地塊", "編號"].map((text) => `<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>${text}</w:t></w:r></w:p>`).join("")}</w:tc>`;
    const numbered = bold("作物").replace("<w:p>", `<w:p><w:pPr>${NUMBERED}</w:pPr>`);
    const spec: DocSpec = { ...around(table(row(two, numbered, bold("收成")), row(cell("甲"), cell("黃瓜"), cell("三斤")))), numbering: [{ numId: 1, fmt: "decimal", lvlText: "%1." }] };
    const { lines, conservation } = await make(spec, { tablesAsRows: [2] });
    expect(lines).toEqual([["row-line", "地塊 編號：甲"], ["row-item", "1.作物：黃瓜"], ["row-item", "收成：三斤"]]);
    expect(conservation.ok).toBe(true);
  });

  it("puts two columns side by side under their names, with the numbers Word gives", async () => {
    const spec: DocSpec = {
      ...around(table(row(bold("步驟"), bold("要做的事")), row(cell("", NUMBERED), cell("浸種")), row(cell("", NUMBERED), cell("鬆土")))),
      numbering: [{ numId: 1, fmt: "chineseCounting", lvlText: "%1、" }],
    };
    const { lines, conservation } = await make(spec, { tablesAsRows: [2] });
    expect(lines).toEqual([["row-head", "步驟　要做的事"], ["row-pair", "一、　浸種"], ["row-pair", "二、　鬆土"]]);
    expect(conservation.ok).toBe(true);
  });

  it("takes the first row for names only where it is marked or alone in bold", async () => {
    const plain = await make(around({ table: ROWS }), { tablesAsRows: [2] });
    expect(plain.lines[0]).toEqual(["row-line", "地塊"]);
    expect(plain.conservation.ok).toBe(true);
    const marked = table(`<w:tr><w:trPr><w:tblHeader/></w:trPr>${cell("地塊")}${cell("作物")}</w:tr>`, row(cell("甲"), cell("黃瓜")));
    expect((await make(around(marked), { tablesAsRows: [2] })).lines[0]).toEqual(["row-head", "地塊　作物"]);
    const off = table(`<w:tr><w:trPr><w:tblHeader w:val="0"/></w:trPr>${cell("地塊")}${cell("作物")}</w:tr>`, row(cell("甲"), cell("黃瓜")));
    expect((await make(around(off), { tablesAsRows: [2] })).lines[0]).toEqual(["row-pair", "地塊　作物"]);
  });

  it("joins a row's number to what follows it", async () => {
    const { lines } = await make(around(table(row(bold("編號"), bold("作物"), bold("收成")), row(cell("01"), cell("黃瓜"), cell("三斤")))), { tablesAsRows: [2] });
    expect(lines).toEqual([["row-line", "編號：01　作物：黃瓜"], ["row-item", "收成：三斤"]]);
  });

  it("refuses a table that lines of text would not do justice", async () => {
    const problem = async (raw: { raw: string }, numbering?: DocSpec["numbering"]) => (await make({ ...around(raw), numbering }, { tablesAsRows: [2] })).tables[0]!;
    const two = row(cell("甲"), cell("黃瓜"));
    expect((await problem(table(two, row(cell("乙", "", '<w:gridSpan w:val="2"/>'))))).rowsProblem).toBe("merged-cells");
    const area = `<w:tc><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>面積m</w:t></w:r><w:r><w:rPr><w:b/><w:vertAlign w:val="superscript"/></w:rPr><w:t>2</w:t></w:r></w:p></w:tc>`;
    expect((await problem(table(row(bold("甲"), area, bold("丙")), row(cell("甲"), cell("乙"), cell("丙"))))).rowsProblem).toBe("header");
    const shifted = `<w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr>${cell("乙")}${cell("番茄")}</w:tr>`;
    expect((await problem(table(two, shifted))).rowsProblem).toBe("merged-cells");
    expect((await problem(table(row(cell("甲"), cell("乙"), cell("丙"), cell("丁")), row(cell("甲"), cell("乙"), cell("丙"), cell("丁"))))).rowsProblem).toBe("columns");
    expect((await problem(table(two, row(cell(""), cell("番茄"))))).rowsProblem).toBe("empty-first-cell");
    expect((await problem(table(row(cell("甲", NUMBERED), cell("黃瓜")), two), [{ numId: 1, fmt: "thaiLetters" }])).rowsProblem).toBe("numbering");
    expect((await problem(table(row(bold("甲"), bold("乙"), bold("丙")), row(cell("甲"), cell("乙"), cell("")))))).toMatchObject({ rowsProblem: "header", shownAs: null });
    expect(await problem(table(two, row(cell("乙", "", '<w:shd w:val="clear" w:fill="FFFF00"/>'), cell("番茄"))))).toMatchObject({ rowsProblem: null, isShaded: true, shownAs: "rows" });
  });

  it("goes before a picture of the same table", async () => {
    const { tables, html } = await make(around({ table: ROWS }), { tablesAsRows: [2] }, [PAGE]);
    expect(tables[0]!.shownAs).toBe("rows");
    expect(html).not.toContain("<img");
  });
});
