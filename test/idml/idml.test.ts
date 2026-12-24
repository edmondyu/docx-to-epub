import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith, type IdmlBuildResult } from "../../src/idml/build.js";
import { checkIdml } from "../../src/idml/check.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import type { StructureLabel } from "../../src/types.js";
import { fakePdf, makeIdml, note, para, run, type BookSpec } from "../helpers/make-idml.js";

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋。", "村口的老榕樹下，孩子圍坐聽故事。", "黃昏時分，遠處傳來悠長的鐘聲。", "夜裡下起細雨，屋簷滴滴答答作響。"];
const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];

/** Three pages of running text in one thread, with whatever else a test adds. */
function book({ stories = {}, items = [], body, ...rest }: Partial<BookSpec> & { body?: string } = {}): BookSpec {
  const frame = (page: number, id: string, previous: string, next: string) => ({ page, id, previous, next, story: "body", box: [40, 60, 360, 540] as [number, number, number, number] });
  return {
    pages: 3,
    stories: { body: body ?? [para("第一章　山谷", { style: "title", size: 20 }), para(LINES[0]!), para(LINES[1]!), para("第二章　鐘聲", { style: "title", size: 20 }), para(LINES[2]!), para("第三章　細雨", { style: "title", size: 20 }), para(LINES[3]!)].join(""), ...stories },
    items: [frame(0, "f1", "n", "f2"), frame(1, "f2", "f1", "f3"), frame(2, "f3", "f2", "n"), ...items],
    styles: `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`,
    ...rest,
  };
}
const PRINT: [number, number, string][][] = [
  [[40, 80, "第一章　山谷"], [40, 110, LINES[0]!], [40, 140, LINES[1]!]],
  [[40, 80, "第二章　鐘聲"], [40, 110, LINES[2]!]],
  [[40, 80, "第三章　細雨"], [40, 110, LINES[3]!]],
];

async function make(spec: BookSpec, pdf: PdfSource, structure?: StructureLabel[]): Promise<{ read: IdmlBook; built: IdmlBuildResult; html: string[]; codes: string[] }> {
  const read = await readIdml({ idml: await makeIdml(spec), pdf });
  const built = await buildIdmlWith({ book: read, pdf, meta, structure }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const files = Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort();
  return { read, built, html: await Promise.all(files.map((path) => zip.file(path)!.async("string"))), codes: built.report.map(({ code }) => code) };
}
const item = ({ built }: { built: IdmlBuildResult }, code: string) => built.report.find((one) => one.code === code);

describe("a book from InDesign", () => {
  it("makes chapters of its titles, with all its text and no complaint", async () => {
    const made = await make(book(), fakePdf(PRINT));
    expect(made.built.outline.map(({ title }) => title)).toEqual(["第一章\u3000山谷", "第二章\u3000鐘聲", "第三章\u3000細雨"]);
    for (const line of LINES) expect(made.html.join("")).toContain(`<p>${line}</p>`);
    expect(made.codes).toEqual(["cover-missing"]);
  });

  it("follows the caller's titles over its own", async () => {
    const made = await make(book(), fakePdf(PRINT), [{ index: 3, role: "body" }]);
    expect(made.built.outline).toHaveLength(2);
    expect(made.html[0]).toContain("<p>第二章\u3000鐘聲</p>");
  });

  it("keeps notes with their references, and bold and italic text", async () => {
    const line = `<Content>甲乙丙</Content>${note("１｜註文一")}${run("粗體", 'FontStyle="Bold"')}${run("斜體", 'FontStyle="Italic"')}${run("丁戊", "")}${note("註文二")}`;
    const made = await make(book({ body: para(line) + para(LINES[1]!) }), fakePdf([[[40, 80, "甲乙丙1粗體斜體丁戊2"], [40, 110, LINES[1]!]], [], []]));
    const html = made.html.join("");
    expect(html).toMatch(/甲乙丙 <sup>.*?note_1.*?<span class="bold">粗體<\/span><span class="italic">斜體<\/span>丁戊 <sup>.*?note_2/s);
    expect(html).toMatch(/id="note_1">.*?<\/a> 註文一<\/p>/s);
    expect(item(made, "left-out-note-number")).toBeDefined();
    expect(made.codes).not.toContain("conservation-failed");
    expect(made.codes).not.toContain("note-mismatch");
  });

  it("lists text outside the pages, on hidden layers and on master pages, and leaves it out", async () => {
    const made = await make(
      book({
        stories: { outside: para("頁外的字句"), hidden: para("藏起的字句"), master: para("書眉的字句"), loose: para("沒有框的字句") },
        items: [{ page: 0, box: [900, 0, 1000, 100], story: "outside" }, { page: 0, box: [50, 50, 100, 100], story: "hidden", layer: "l2" }],
        masterStories: ["master"],
        layers: [{ id: "l1", isVisible: true }, { id: "l2", isVisible: false }],
      }),
      fakePdf(PRINT),
    );
    expect(made.html.join("")).not.toContain("的字句");
    expect(item(made, "left-out-pasteboard")).toMatchObject({ level: "yellow", detail: "頁外的字句" });
    expect(item(made, "left-out-hidden")).toMatchObject({ level: "yellow", detail: "藏起的字句" });
    expect(item(made, "left-out-no-frame")).toMatchObject({ level: "yellow", detail: "沒有框的字句" });
    expect(item(made, "left-out-master")).toMatchObject({ level: "green" });
    expect(made.codes).not.toContain("conservation-failed");
  });

  it("puts a frame of its own where the page prints it", async () => {
    const spec = book({ stories: { quote: para("題辭一句話") }, items: [{ page: 1, box: [40, 85, 360, 105], story: "quote" }] });
    const print = PRINT.map((lines) => [...lines]);
    print[1]!.push([40, 95, "題辭一句話"]);
    const { html } = await make(spec, fakePdf(print));
    expect(html[1]!.indexOf("題辭一句話")).toBeGreaterThan(html[1]!.indexOf("鐘聲</h1>"));
    expect(html[1]!.indexOf("題辭一句話")).toBeLessThan(html[1]!.indexOf(LINES[2]!));
  });

  it("drops the printed contents, whose entries say which lines are titles", async () => {
    const contents = para("目錄", { size: 14 }) + ["山谷的早晨 1", "鐘聲 2", "細雨 3"].map((line) => para(line)).join("");
    const body = [para("山谷的早晨"), para(LINES[0]!), para("鐘聲"), para(LINES[2]!), para("細雨"), para(LINES[3]!)].join("");
    const print = PRINT.map((lines) => [...lines]);
    const spec = book({ body, pages: 4, stories: { contents }, items: [{ page: 3, box: [40, 60, 360, 540], story: "contents" }] });
    const made = await make(spec, fakePdf([...print, [[40, 80, "目錄"], [40, 100, "山谷的早晨1"], [40, 120, "鐘聲2"], [40, 140, "細雨3"]]]));
    expect(made.built.outline.map(({ title, level }) => [title, level])).toEqual([["山谷的早晨", 1], ["鐘聲", 1], ["細雨", 1]]);
    expect(item(made, "contents-dropped")).toBeDefined();
    expect(made.html.join("")).not.toContain("目錄");
  });

  it("joins a chapter's number to the title in the next paragraph", async () => {
    const title = (text: string) => para(text, { style: "title", size: 20 });
    const body = [title("一"), title("山谷"), para(LINES[0]!), title("二"), title("鐘聲"), para(LINES[2]!), para(LINES[3]!)].join("");
    const { built } = await make(book({ body }), fakePdf(PRINT));
    expect(built.outline.map(({ title: one }) => one)).toEqual(["一\u3000山谷", "二\u3000鐘聲"]);
  });

  it("cuts out a picture that stands alone, with its caption, and lists the others by page", async () => {
    const spec = book({
      stories: { caption: para("圖一：木橋") },
      items: [
        { page: 0, box: [100, 200, 300, 400], file: "a.jpg", id: "single" },
        { page: 0, box: [100, 405, 300, 420], story: "caption" },
        { page: 1, box: [-5, -5, 405, 605], file: "b.jpg", id: "full" },
      ],
    });
    const print = PRINT.map((lines) => [...lines]);
    print[0]!.push([100, 415, "圖一：木橋"]);
    const pdf = fakePdf(print, { bleed: 10, images: { 1: [{ box: [100, 200, 300, 400], size: [1000, 1000] }], 2: [{ box: [0, 0, 400, 600], size: [800, 1200] }] } });
    const made = await make(spec, pdf);
    expect(made.built.counts).toMatchObject({ pictures: 1, skipped: 1 });
    expect(made.html[0]).toMatch(/<img[^>]*image_001\.jpg.*?圖一：木橋/s);
    expect(item(made, "pictures-skipped")).toMatchObject({ level: "yellow", pages: [2] });
    expect(made.codes).not.toContain("picture-low-resolution");
    expect(made.codes).not.toContain("pdf-only-picture");
  });

  it("reads a picture with text over it as none to cut out, and keeps the text", async () => {
    const spec = book({ stories: { over: para("圖中的字") }, items: [{ page: 0, box: [100, 200, 300, 400], file: "a.jpg" }, { page: 0, box: [150, 280, 250, 320], story: "over" }] });
    const print = PRINT.map((lines) => [...lines]);
    print[0]!.push([150, 300, "圖中的字"]);
    const made = await make(spec, fakePdf(print, { images: { 1: [{ box: [100, 200, 300, 400], size: [900, 900] }] } }));
    expect(made.built.counts).toMatchObject({ pictures: 0, skipped: 1 });
    expect(made.html.join("")).toContain("圖中的字");
  });

  it("tells of a picture only the PDF has", async () => {
    const made = await make(book(), fakePdf(PRINT, { images: { 3: [{ box: [100, 200, 300, 400], size: [900, 900] }] } }));
    expect(item(made, "pdf-only-picture")).toMatchObject({ level: "yellow", pages: [3] });
  });

  it("halves the spreads of a PDF", async () => {
    const { read, codes } = await make(book({ pages: 4 }), fakePdf([[...PRINT[0]!, ...PRINT[1]!.map(([x, y, text]): [number, number, string] => [x + 400, y, text])], PRINT[2]!], { isSpread: true }));
    expect(read.print).toHaveLength(4);
    expect(read.paragraphs.map(({ page }) => page)).toEqual([0, 0, 0, 1, 1, 2, 2]);
    expect(codes).not.toContain("pages-unsure");
  });

  it("says so when the PDF is of another book", async () => {
    const made = await make(book(), fakePdf([[[40, 80, "全然不同的另一本書，沒有一句相同的說話，也沒有同一個人物。"]], [], []]));
    expect(item(made, "pdf-differs")).toMatchObject({ level: "red" });
  });
});

describe("checkIdml", () => {
  const line = `<Content>${LINES[0]}</Content>${note("甲註")}`;
  const spec = book({ body: para(line) + para(`<Content>${LINES[1]}</Content>${note("乙註")}`) });
  const change = async (epub: Uint8Array, edit: (html: string) => string): Promise<Uint8Array> => {
    const zip = await JSZip.loadAsync(epub);
    for (const path of Object.keys(zip.files)) if (/chapter_\d+\.xhtml$/.test(path)) zip.file(path, edit(await zip.file(path)!.async("string")));
    return zip.generateAsync({ type: "uint8array" });
  };

  it("finds text that went missing or was added, and notes that changed places", async () => {
    const { read, built } = await make(spec, fakePdf(PRINT));
    const codes = async (epub: Uint8Array): Promise<string[]> => (await checkIdml(read.data, epub, built.leftOut)).report.map(({ code }) => code);
    expect(await codes(built.epub)).toEqual([]);
    expect(await codes(await change(built.epub, (html) => html.replace("牧人趕着", "")))).toContain("conservation-failed");
    expect(await codes(await change(built.epub, (html) => html.replace("牧人", "牧人牧人")))).toContain("conservation-failed");
    expect(await codes(await change(built.epub, (html) => html.replace("甲註", "丙").replace("乙註", "甲註").replace("丙", "乙註")))).toEqual(["note-mismatch"]);
  });

  it("does not take the reader's word for what the file holds", async () => {
    const { read, built } = await make(book({ stories: { outside: para("頁外的字句") }, items: [{ page: 0, box: [900, 0, 1000, 100], story: "outside" }] }), fakePdf(PRINT));
    expect((await checkIdml(read.data, built.epub, [])).report.map(({ code }) => code)).toEqual(["conservation-failed"]);
  });
});
