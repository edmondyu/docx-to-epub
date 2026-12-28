import JSZip from "jszip";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildIdmlWith, type IdmlBuildInput, type IdmlBuildResult } from "../../src/idml/build.js";
import { capturePictures } from "../../src/idml/capture.js";
import { checkIdml } from "../../src/idml/check.js";
import { titleInfos } from "../../src/idml/headings.js";
import type { Layout } from "../../src/idml/layout.js";
import { pageCandidates, pagesToJudge } from "../../src/idml/candidates.js";
import { sortPictures } from "../../src/idml/pictures.js";
import { findPlace, readPrint, type PrintedPage } from "../../src/idml/print.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import type { Stories } from "../../src/idml/stories.js";
import type { Graphic, Inline, StoryPara } from "../../src/idml/types.js";
import { uprightPdf } from "../../src/idml/upright.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import type { StructureLabel } from "../../src/types.js";
import { PAGE, fakePdf, makeIdml, note, para, paintedRender, run, type BookSpec, type ItemSpec } from "../helpers/make-idml.js";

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

async function make(spec: BookSpec, pdf: PdfSource, structure?: StructureLabel[], options?: IdmlBuildInput["options"]): Promise<{ read: IdmlBook; built: IdmlBuildResult; html: string[]; codes: string[] }> {
  const read = await readIdml({ idml: await makeIdml(spec), pdf });
  const built = await buildIdmlWith({ book: read, pdf, meta, structure, options }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const files = Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort();
  return { read, built, html: await Promise.all(files.map((path) => zip.file(path)!.async("string"))), codes: built.report.map(({ code }) => code) };
}
/** The same PDF with its pages stored on their side. */
function turned(pdf: PdfSource): PdfSource {
  return uprightPdf({
    ...pdf,
    page: async (number) => {
      const { view, trim, items } = await pdf.page(number);
      // Read a quarter turn clockwise, its left is stored at the bottom.
      const [, y0, , y1] = view as [number, number, number, number];
      const at = (x: number, y: number): [number, number] => [y0 + y1 - y, x];
      const boxOf = ([a, b, c, d]: number[]): number[] => [at(a!, d!), at(c!, b!)].flat();
      return { view: boxOf(view), trim: trim && boxOf(trim), rotate: 90, items: items.map((one) => ({ ...one, transform: [0, one.transform[0]!, -one.transform[3]!, 0, ...at(one.transform[4]!, one.transform[5]!)] })) };
    },
  });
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
    expect(made.html[0]).toContain("<p><span class=\"bold\">第二章\u3000鐘聲</span></p>");
  });

  it("keeps notes with their references, and bold and italic text", async () => {
    const line = `<Content>甲乙丙</Content>${note("１｜註文一")}${run("粗體", 'FontStyle="Bold"')}${run("斜體", 'FontStyle="Italic"')}${run("丁戊", "")}${note("註文二")}`;
    const made = await make(book({ body: para(line) + para(LINES[1]!) }), fakePdf([[[40, 80, "甲乙丙1粗體斜體丁戊2"], [40, 110, LINES[1]!]], [], []]));
    const html = made.html.join("");
    expect(html).toMatch(/甲乙丙 <sup>.*?note_1.*?<span class="bold">粗體<\/span><span class="kfont">斜體<\/span>丁戊 <sup>.*?note_2/s);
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

  it("goes by the words of a frame that begins above the title they follow", async () => {
    const items: ItemSpec[] = [{ page: 1, box: [40, 60, 360, 105], story: "quote" }];
    const print = PRINT.map((lines) => [...lines]);
    print[1]!.push([40, 95, "題辭一句話"]);
    for (const size of [10, 18]) {
      const { html } = await make(book({ stories: { quote: para("題辭一句話", { size }) }, items }), fakePdf(print));
      expect(html[0]).not.toContain("題辭一句話");
      expect(html[1]!.indexOf("題辭一句話")).toBeGreaterThan(html[1]!.indexOf("鐘聲</h1>"));
      expect(html[1]!.indexOf("題辭一句話")).toBeLessThan(html[1]!.indexOf(LINES[2]!));
    }
  });

  it("drops the printed contents, whose entries say which lines are titles", async () => {
    const contents = para("目錄", { size: 14 }) + para(`<Content>山谷的早晨 1</Content>${note("目次的註")}`) + ["鐘聲 2", "細雨 3"].map((line) => para(line)).join("");
    const body = [para("山谷的早晨"), para(LINES[0]!), para("鐘聲"), para(LINES[2]!), para("細雨"), para(LINES[3]!)].join("");
    const print = PRINT.map((lines) => [...lines]);
    const spec = book({ body, pages: 4, stories: { contents }, items: [{ page: 3, box: [40, 60, 360, 540], story: "contents" }] });
    const made = await make(spec, fakePdf([...print, [[40, 80, "目錄"], [40, 100, "山谷的早晨1"], [40, 120, "鐘聲2"], [40, 140, "細雨3"]]]));
    expect(made.built.outline.map(({ title, level }) => [title, level])).toEqual([["山谷的早晨", 1], ["鐘聲", 1], ["細雨", 1]]);
    expect(item(made, "contents-dropped")).toBeDefined();
    expect(made.html.join("")).not.toContain("目");
    expect(item(made, "left-out-contents")!.detail).toContain("目次的註");
    expect(made.codes).not.toContain("conservation-failed");
    expect(made.codes).not.toContain("note-mismatch");
  });

  it.each([
    ["over its text", "1", [LINES[0]!, LINES[1]!]],
    ["over its name", "1", ["山谷的早晨"]],
    ["before its name", "1 山谷的早晨", [LINES[0]!, LINES[1]!]],
  ])("keeps the chapter on the page after the printed contents, with its number %s", async (_, number, rest) => {
    const lines = ["目錄", "山谷 3", "鐘聲 9", "細雨 12"];
    const own = [number, ...rest];
    const spec: BookSpec = {
      pages: 2, stories: { contents: lines.map((line) => para(line)).join(""), body: own.map((line) => para(line)).join("") },
      items: [{ page: 0, box: [40, 60, 360, 540], story: "contents" }, { page: 1, box: [40, 60, 360, 540], story: "body" }],
    };
    const at = (texts: string[]): [number, number, string][] => texts.map((text, i) => [40, 80 + i * 30, text]);
    const { read } = await make(spec, fakePdf([at(lines), at(own)]));
    expect([...read.contents].map((index) => read.infos[index]!.text)).toEqual(lines);
  });

  it("drops the pictures among the printed contents, and says so", async () => {
    const stories = { first: para("目錄", { size: 14 }) + para("山谷 1"), rest: para("鐘聲 2") + para("細雨 3") };
    const spec = book({ pages: 4, stories, items: [{ page: 3, box: [40, 60, 360, 120], story: "first" }, { page: 3, box: [40, 300, 360, 360], story: "rest" }, { page: 3, box: [100, 200, 140, 240], file: "a.jpg", id: "ornament" }] });
    const pdf = fakePdf([...PRINT, [[40, 80, "目錄"], [40, 110, "山谷 1"], [40, 320, "鐘聲 2"], [40, 350, "細雨 3"]]], { images: { 4: [{ box: [100, 200, 140, 240], size: [40, 40] }] } });
    const made = await make(spec, pdf);
    const files = Object.keys((await JSZip.loadAsync(made.built.epub)).files);
    expect(made.read.contents.size).toBe(5);
    expect(files.filter((path) => /image_\d+/.test(path))).toEqual([]);
    expect(made.codes).not.toContain("picture-low-resolution");
    expect(item(made, "contents-dropped")!.message).toContain("1 張圖");
  });

  it("joins a chapter's number to the title in the next paragraph", async () => {
    const title = (text: string) => para(text, { style: "title", size: 20 });
    const body = [title("一"), title("山谷"), para(LINES[0]!), title("二"), title("鐘聲"), para(LINES[2]!), para(LINES[3]!)].join("");
    const { built } = await make(book({ body }), fakePdf(PRINT));
    expect(built.outline.map(({ title: one }) => one)).toEqual(["一\u3000山谷", "二\u3000鐘聲"]);
  });

  it("does not join a chapter's number to the next chapter, which has its own", async () => {
    const title = (text: string) => para(text, { style: "title", size: 20 });
    const name = await make(book({ body: [title("第三章"), para(LINES[0]!), title("30 歲那年"), para(LINES[2]!), para(LINES[3]!)].join("") }), fakePdf(PRINT), [0, 2].map((index) => ({ index, role: "h1" })));
    expect(name.built.outline.map(({ title: one }) => one)).toEqual(["第三章\u300030 歲那年"]);
    const part = await make(book({ body: [title("第二部"), para(LINES[0]!), title("5 山谷"), para(LINES[2]!), para(LINES[3]!)].join("") }), fakePdf(PRINT), [0, 2].map((index) => ({ index, role: "h1" })));
    expect(part.built.outline.map(({ title: one }) => one)).toEqual(["第二部", "5 山谷"]);
    for (const own of [["第一章", "第二章\u3000鐘聲"], ["一", "二 鐘聲"], ["第一回", "第二回鐘聲響起"]]) {
      const { built } = await make(book({ body: [title(own[0]!), para(LINES[0]!), title(own[1]!), para(LINES[2]!), para(LINES[3]!)].join("") }), fakePdf(PRINT), [0, 2].map((index) => ({ index, role: "h1" })));
      expect(built.outline.map(({ title: one }) => one)).toEqual(own.map((one) => one.replace("第二回鐘", "第二回\u3000鐘")));
    }
  });

  it("lists a title set in two as one, without the printed contents, and settles both halves by the first", async () => {
    const contents = ["目錄", "一 山谷 1", "二 鐘聲 2"].map((line) => para(line)).join("");
    const body = [para("一"), para("山谷"), para(LINES[0]!), para("二"), para("鐘聲"), para(LINES[2]!)].join("");
    const spec = book({ body, pages: 4, stories: { contents }, items: [{ page: 3, box: [40, 60, 360, 540], story: "contents" }] });
    const pdf = fakePdf([[[40, 80, "一"], [40, 100, "山谷"], [40, 120, LINES[0]!]], [[40, 80, "二"], [40, 100, "鐘聲"], [40, 120, LINES[2]!]], [], [[40, 80, "目錄"], [40, 100, "一山谷1"], [40, 120, "二鐘聲2"]]]);
    const read = await readIdml({ idml: await makeIdml(spec), pdf });
    const listed = titleInfos(read);
    expect(listed.map(({ text }) => text)).toEqual(["一\u3000山谷", LINES[0], "二\u3000鐘聲", LINES[2]]);
    const { built, html } = await make(spec, pdf, [{ index: listed[0]!.index, role: "body" }, { index: listed[2]!.index, role: "h2" }]);
    expect(built.outline).toEqual([]);
    expect(html.join("")).toMatch(/<p>山谷<\/p>.*<h2[^>]*>二\u3000鐘聲<\/h2>/s);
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
    // No one asked a model about it.
    expect(item(made, "pictures-skipped")).toMatchObject({ level: "yellow", pages: [2], message: expect.stringContaining("讓 AI 判斷") });
    expect(made.codes).not.toContain("picture-low-resolution");
    expect(made.codes).not.toContain("pdf-only-picture");
  });

  it.each([
    ["one page at a time", { isSpread: false, isRightToLeft: false, origin: [0, 0] as [number, number] }],
    ["in spreads, off the corner", { isSpread: true, isRightToLeft: true, origin: [15, -40] as [number, number] }],
  ])("finds the page in a PDF whose four sides are cut unevenly, %s", async (_, { isSpread, isRightToLeft, origin }) => {
    const margins = { left: 13, top: 61, right: 37, bottom: 22 };
    const pdf = fakePdf([[[40, 80, LINES[0]!]]], { isSpread, margins, origin });
    for (const source of [pdf, turned(pdf)]) {
      const own = (await readPrint(source, PAGE, isRightToLeft)).find(({ letters }) => letters)!;
      expect(own).toMatchObject({ number: 1, left: 13, top: 61 });
      expect(own.x[0]).toBeCloseTo(40);
      expect(own.y[0]).toBeCloseTo(80);
    }
  });

  it.each([["that bleeds on both sides alike", [-33, 200, 433, 640], [0], [1]], ["that goes on over the fold", [-5, 200, 433, 640], [0, 1], undefined], ["far over the edge as well", [-200, 200, 650, 640], [0, 1], undefined], ["far over the edge and little over the fold", [-60, 200, 420, 640], [0], [1]]])("tells the pages of a picture %s", async (_, box, pages, bled) => {
    const spec = book({ isFacing: true, items: [{ page: 0, box: box as [number, number, number, number], file: "a.psd" }] });
    const { layout } = await readIdml({ idml: await makeIdml(spec), pdf: fakePdf(PRINT) });
    expect(layout.graphics[0]!.pages).toEqual(pages);
    expect(layout.graphics[0]!.bled).toEqual(bled);
  });

  it("cuts a picture out as fine as the finest of what it is made of", async () => {
    const box = [100, 200, 300, 400] as [number, number, number, number];
    const spec = book({ items: [{ page: 0, box, file: "a.psd" }] });
    const pdf = fakePdf(PRINT, { images: { 1: [{ box: [...box], size: [500, 500] }, { box: [120, 220, 220, 320], size: [420, 420] }] } });
    const { built } = await make(spec, pdf);
    const data = await (await JSZip.loadAsync(built.epub)).file(/image_001\.jpg$/)[0]!.async("uint8array");
    expect((await sharp(data).metadata()).width).toBe(840);
  });

  it("writes the triangle that a font of signs has for a letter, and tells of the letters it does not know", async () => {
    const own = (font: string): string => para(`<Properties><AppliedFont type="string">${font}</AppliedFont></Properties><Content>\uf07d${LINES[0]}</Content>`);
    const known = await make(book({ stories: { body: own("Wingdings 3") } }), fakePdf(PRINT));
    expect(known.html.join("")).toContain(`\u25b6${LINES[0]}`);
    expect(known.codes).not.toContain("private-signs");
    const other = await make(book({ stories: { body: own("Other Signs") } }), fakePdf(PRINT));
    expect(item(other, "private-signs")).toMatchObject({ level: "yellow", message: expect.stringContaining("U+F07D") });
  });

  it("cuts a picture out whole where the four sides are cut unevenly", async () => {
    const box = [100, 200, 300, 400] as [number, number, number, number];
    const spec = book({ items: [{ page: 0, box, file: "a.jpg" }] });
    const images = { 1: [{ box: [...box], size: [1000, 1000] }] };
    for (const margins of [{ left: 13, top: 61, right: 37, bottom: 22 }, { left: 40, top: 10, right: 5, bottom: 55 }]) {
      const { built } = await make(spec, fakePdf(PRINT, { margins, images }));
      const file = Object.values((await JSZip.loadAsync(built.epub)).files).find(({ name }) => name.endsWith("image_001.jpg"))!;
      const { width, height } = await sharp(await file.async("uint8array")).metadata();
      // What is missed of it on one side is white on the other, which is cut off.
      expect(width! / height!).toBeCloseTo(1, 2);
      const { channels } = await sharp(await file.async("uint8array")).stats();
      expect(channels[0]!.mean).toBeCloseTo(200, -1);
    }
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

  it("tells of a logo drawn in one path, but not of a speck", async () => {
    const drawn = async (box: number[], on = [3]) => {
      const pdf = fakePdf(PRINT);
      const plain = pdf.pictures!;
      pdf.pictures = async (number) => ({ ...(await plain(number)), ...(on.includes(number) && { drawings: [box] }) });
      return item(await make(book(), pdf), "pdf-only-picture");
    };
    expect(await drawn([100, 200, 200, 300])).toMatchObject({ pages: [3], detail: "PDF 第 3 頁：圖形或標誌" });
    expect(await drawn([100, 200, 120, 220])).toBeUndefined();
    // One on every page dresses them.
    expect(await drawn([100, 200, 200, 300], [1, 2, 3])).toBeUndefined();
    expect(await drawn([50, 200, 350, 450], [1, 2, 3])).toMatchObject({ pages: [1, 2, 3] });
  });

  it("leaves out nothing it draws untold, however small or often", async () => {
    const drawn = async (drawings: number[][], on = [3], rules: number[][] = []) => {
      const pdf = fakePdf(PRINT);
      const plain = pdf.pictures!;
      pdf.pictures = async (number) => ({ ...(await plain(number)), ...(on.includes(number) && { drawings, rules }) });
      const made = await make(book(), pdf);
      return ["pdf-only-picture", "pdf-only-lettering", "pdf-only-ornament"].map((code) => item(made, code)?.pages);
    };
    const logo = [167, 252, 202, 286];
    expect(await drawn([logo])).toEqual([[3], undefined, undefined]);
    // Of the pages to be judged, those with small ones alone come last.
    const both = fakePdf(PRINT, { images: { 3: [{ box: [50, 200, 350, 500], size: [900, 900] }] } });
    const plain = both.pictures!;
    both.pictures = async (number) => ({ ...(await plain(number)), ...(number === 1 && { drawings: [logo] }) });
    expect(pagesToJudge((await make(book(), both)).read)).toEqual([3, 1]);
    // So is a page only the PDF has, which has no place for a picture.
    const cover = fakePdf([...PRINT, []], { images: { 4: [{ box: [0, 0, 400, 600], size: [900, 900] }] } });
    const covered = await make(book(), cover);
    expect([item(covered, "pdf-only-picture")?.pages, pagesToJudge(covered.read)]).toEqual([[4], []]);
    expect(await drawn([logo], [1, 2, 3])).toEqual([undefined, undefined, [1, 2, 3]]);
    expect(await drawn([[167, 252, 187, 272]])).toEqual([undefined, undefined, [3]]);
    // A ground is told of too.
    expect(await drawn([[0, 0, 400, 600]])).toEqual([undefined, undefined, [3]]);
    // A frame around words is no picture, its sides being all there is of it.
    expect(await drawn([[30, 470, 32, 540], [368, 470, 370, 540], [30, 538, 370, 540], [30, 470, 370, 472]])).toEqual([undefined, undefined, [3]]);
    // A code to scan is of plain boxes, a few of them are not.
    const code = Array.from({ length: 25 }, (_, i) => [100 + (i % 5) * 10, 200 + Math.floor(i / 5) * 10, 106 + (i % 5) * 10, 206 + Math.floor(i / 5) * 10]);
    expect(await drawn([], [3], code)).toEqual([[3], undefined, undefined]);
    expect(await drawn([], [3], code.slice(0, 2))).toEqual([undefined, undefined, [3]]);
    expect(await drawn([], [3], [[100, 200, 300, 200.5]])).toEqual([undefined, undefined, undefined]);
  });

  it("tells of words drawn as shapes, but not of those the file has", async () => {
    const words = [[100, 200, 128, 230], [134, 200, 163, 229], [170, 201, 200, 231], [206, 200, 230, 230]];
    const of = async (spec: BookSpec, on = [3]) => {
      const pdf = fakePdf(PRINT);
      const plain = pdf.pictures!;
      pdf.pictures = async (number) => ({ ...(await plain(number)), ...(on.includes(number) && { drawings: words }) });
      return item(await make(spec, pdf), "pdf-only-lettering");
    };
    expect(await of(book())).toMatchObject({ level: "yellow", message: "有 1 頁的圖形可能是文字，EPUB 沒有這些字，請核對", pages: [3] });
    expect(await of(book({ stories: { title: para("星夜長歌") }, items: [{ page: 2, box: [95, 365, 235, 405], story: "title" }] }))).toBeUndefined();
    expect(await of(book(), [1, 2, 3])).toBeUndefined();
    // Words of the running text that print has as shapes are on their page alone, however far it goes on.
    const lost = book({ body: [para("第一章　山谷"), para(LINES[0]!), para("山高水長"), para(LINES[1]!), para("第二章　鐘聲"), para(LINES[2]!), para("第三章　細雨"), para(LINES[3]!)].join("") });
    expect(await of(lost, [1])).toBeUndefined();
    expect(await of(lost)).toMatchObject({ pages: [3] });
    // One too short to be looked for is printed all the same.
    const short = book({ body: [para("第一章　山谷"), para(LINES[0]!), para(LINES[1]!), para("第二章　鐘聲"), para(LINES[2]!), para("第三章　細雨"), para("細雨"), para("＊＊＊"), para(LINES[3]!)].join("") });
    expect(await of(short)).toMatchObject({ pages: [3] });
  });

  it("knows a picture that shows in part for the one the PDF has whole", async () => {
    const pdf = fakePdf(PRINT, { images: { 3: [{ box: [50, 200, 350, 500], size: [900, 900] }] } });
    const of = async (change: (idml: string) => string) => {
      const zip = await JSZip.loadAsync(await makeIdml(book({ items: [{ page: 2, id: "p", file: "a.jpg", box: [50, 200, 350, 500] }] })));
      zip.file("Spreads/2.xml", change(await zip.file("Spreads/2.xml")!.async("string")));
      return await readIdml({ idml: await zip.generateAsync({ type: "uint8array" }), pdf });
    };
    const frame = `<Rectangle Self="f"><Properties><PathGeometry><GeometryPathType><PathPointArray>${["100 250", "100 350", "200 350", "200 250"].map((at) => `<PathPointType Anchor="${at}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties>`;
    expect(await of((xml) => xml.replace(/<Rectangle Self="p".*?<\/Rectangle>/s, (one) => `${frame}${one}</Rectangle>`))).toMatchObject({ stray: [] });
    const shown = (await pageCandidates(await of((xml) => xml.replace(/<Rectangle Self="p".*?<\/Rectangle>/s, (one) => `${frame}${one}</Rectangle>`)), pdf, 3)).candidates.filter(({ kind }) => kind !== "text");
    expect(shown.map(({ box }) => [box.x1 - box.x0, box.y1 - box.y0].map(Math.round))).toEqual([[100, 100]]);
    expect(await of((xml) => xml.replace(/<Rectangle Self="p".*?<\/Rectangle>/s, ""))).toMatchObject({ stray: [{ number: 3 }] });
  });

  it("takes small pictures of one size for ornaments only where they are drawn the same, turned over or not", async () => {
    const box = [100, 200, 180, 280];
    const of = async (shade: (number: number, x: number, y: number) => number, kind: "images" | "drawings" = "images") => {
      const pdf = fakePdf(PRINT, kind === "images" ? { images: Object.fromEntries([1, 2, 3].map((number) => [number, [{ box, size: [160, 160] }]])) } : {});
      const plain = pdf.pictures!;
      if (kind === "drawings") pdf.pictures = async (number) => ({ ...(await plain(number)), drawings: [box] });
      pdf.renderWithout = (number, scale) => paintedRender((x, y) => { const own = shade(number, x / scale, y / scale); return [own, own, own]; })(number, scale);
      return (await readIdml({ idml: await makeIdml(book()), pdf })).stray.map(({ number }) => number);
    };
    for (const kind of ["images", "drawings"] as const) {
      expect(await of((_, x) => (x < 130 ? 40 : 220), kind)).toEqual([]);
      expect(await of((number, x) => ((number % 2 ? x < 130 : x >= 150) ? 40 : 220), kind)).toEqual([]);
      expect(await of((number, x, y) => (number === 1 ? 40 : number === 2 ? (x < 140 ? 40 : 220) : y % 40 < 20 ? 40 : 220), kind)).toEqual([1, 2, 3]);
    }
  });

  it("halves the spreads of a PDF", async () => {
    const { read, codes } = await make(book({ pages: 4 }), fakePdf([[...PRINT[0]!, ...PRINT[1]!.map(([x, y, text]): [number, number, string] => [x + 400, y, text])], PRINT[2]!], { isSpread: true }));
    expect(read.print).toHaveLength(4);
    expect(read.paragraphs.map(({ page }) => page)).toEqual([0, 0, 0, 1, 1, 2, 2]);
    expect(codes).not.toContain("pages-unsure");
  });

  it("counts the pictures of both halves of a spread, but is unsure of the order only within one", async () => {
    const boxes: [number, number, number, number][] = [[40, 200, 180, 340], [200, 200, 340, 340]];
    const right = ([x0, y0, x1, y1]: number[]): number[] => [x0! + 400, y0!, x1! + 400, y1!];
    const print = [[...PRINT[0]!, ...PRINT[1]!.map(([x, y, text]): [number, number, string] => [x + 400, y, text])], PRINT[2]!];
    const order = async (left: typeof boxes): Promise<ReturnType<typeof item>> => {
      const items = [...left.map((box, i) => ({ page: 0, box, file: `l${i}.jpg`, id: `l${i}` })), { page: 1, box: boxes[0]!, file: "r.jpg", id: "r" }];
      const images = { 1: [...left, right(boxes[0]!)].map((box) => ({ box, size: [900, 900] })) };
      const made = await make(book({ pages: 4, items }), fakePdf(print, { isSpread: true, images }));
      expect(made.built.counts.pictures).toBe(left.length + 1);
      return item(made, "picture-order");
    };
    expect(await order(boxes)).toMatchObject({ pages: [1], detail: "PDF 第 1 頁：3 張" });
    expect(await order(boxes.slice(0, 1))).toBeUndefined();
  });

  it("reads the pages of a PDF stored turned as they are read", async () => {
    const plain = fakePdf(PRINT, { images: { 1: [{ box: [100, 200, 300, 400], size: [900, 900] }] } });
    const { width: w, height: h } = PAGE;
    // Stored turned by 90 degrees: a point read at (x, down) is kept at (down, x).
    const turned: PdfSource = {
      ...plain,
      page: async (number) => {
        const { items } = await plain.page(number);
        return { view: [0, 0, h, w], rotate: 90, items: items.map((one) => ({ ...one, transform: [0, 10, -10, 0, h - one.transform[5]!, one.transform[4]!] })) };
      },
      pictures: async (number) => {
        const found = await plain.pictures!(number);
        return { ...found, images: found.images.map(([x0, y0, x1, y1]) => [h - y1!, x0!, h - y0!, x1!]) };
      },
    };
    expect(w).toBeLessThan(h);
    const made = await make(book({ items: [{ page: 0, box: [100, 200, 300, 400], file: "a.jpg", id: "one" }] }), turned, undefined, { hasTextOpeners: true });
    expect(made.read.paragraphs.map(({ page }) => page)).toEqual([0, 0, 0, 0, 1, 1, 2, 2]);
    expect(made.built.counts).toMatchObject({ pictures: 1, skipped: 0 });
    expect(made.codes).toEqual(["cover-missing"]);
  });

  it("finds the same words again where they are printed again", async () => {
    const same = "孩子圍坐聽故事";
    const body = [para(LINES[0]!), para(same), para(same), para(LINES[3]!)].join("");
    const { read } = await make(book({ body }), fakePdf([[[40, 80, LINES[0]!], [40, 110, same]], [[40, 80, same]], [[40, 80, LINES[3]!]]]));
    expect(read.paragraphs.map(({ page }) => page)).toEqual([0, 0, 1, 2]);
  });

  it("finds words said again in a story of two frames on the page of the second", async () => {
    const twice = para("同一句說話") + para("同一句說話");
    const items = [{ page: 0, id: "a", next: "b", box: [40, 400, 360, 450] as [number, number, number, number], story: "twice" }, { page: 1, id: "b", previous: "a", box: [40, 400, 360, 450] as [number, number, number, number], story: "twice" }];
    const print = PRINT.map((lines) => [...lines]);
    print[0]!.push([40, 420, "同一句說話"]);
    print[1]!.push([40, 420, "同一句說話"]);
    const { read } = await make(book({ stories: { twice }, items }), fakePdf(print));
    expect(read.paragraphs.filter(({ story }) => story === "twice").map(({ page }) => page)).toEqual([0, 1]);
  });

  it("gives each picture what a shared caption says of it by its place, and asks to check their order", async () => {
    const caption = para("左｜木橋") + para("右｜榕樹");
    const items = [{ page: 0, box: [40, 200, 180, 340], file: "a.jpg", id: "a" }, { page: 0, box: [200, 200, 340, 340], file: "b.jpg", id: "b" }, { page: 0, box: [40, 345, 340, 380], story: "caption" }] as BookSpec["items"];
    const print = PRINT.map((lines) => [...lines]);
    print[0]!.push([40, 355, "左｜木橋"], [40, 370, "右｜榕樹"]);
    const made = await make(book({ stories: { caption }, items }), fakePdf(print, { images: { 1: [{ box: [40, 200, 180, 340], size: [900, 900] }, { box: [200, 200, 340, 340], size: [900, 900] }] } }));
    expect(made.html[0]).toMatch(/image_001.*左｜木橋.*image_002.*右｜榕樹/s);
    expect(item(made, "picture-order")).toMatchObject({ level: "yellow", pages: [1] });
    // The caption names the right one first, though the left one comes first.
    const swapped = para("右｜榕樹") + para("左｜木橋");
    const other = await make(book({ stories: { caption: swapped }, items }), fakePdf(print, { images: { 1: [{ box: [40, 200, 180, 340], size: [900, 900] }, { box: [200, 200, 340, 340], size: [900, 900] }] } }));
    expect(other.html[0]).toMatch(/image_001.*左｜木橋.*image_002.*右｜榕樹/s);
  });

  it("gives each picture of a spread what a caption far from them says of it by its place, where it tells of all", async () => {
    const made = async (...lines: string[]): Promise<string> => {
      const items = [{ page: 0, box: [40, 200, 180, 300], file: "a.jpg", id: "a" }, { page: 1, box: [200, 200, 340, 340], file: "b.jpg", id: "b" }, { page: 0, box: [40, 420, 340, 450], story: "caption" }] as BookSpec["items"];
      const print = PRINT.map((own) => [...own]);
      lines.forEach((line, i) => print[0]!.push([40, 430 + 14 * i, line]));
      const spec = book({ stories: { caption: lines.map((line) => para(line)).join("") }, items });
      return (await make({ ...spec, isFacing: true }, fakePdf(print, { images: { 1: [{ box: [40, 200, 180, 300], size: [900, 900] }], 2: [{ box: [200, 200, 340, 340], size: [900, 900] }] } }))).html.join("");
    };
    expect(await made("左｜木橋。", "右｜榕樹。")).toMatch(/alt="左｜木橋。"[^]*class="caption">左｜木橋。[^]*alt="右｜榕樹。"[^]*class="caption">右｜榕樹。/);
    expect(await made("左｜木橋。", "上｜榕樹。")).not.toContain('class="caption"');
  });

  it("sees text that starts beside a picture and runs over it", async () => {
    const print = PRINT.map((lines) => [...lines]);
    print[0]!.push([60, 300, "這一行由圖外伸入圖內的文字"]);
    const made = await make(book({ items: [{ page: 0, box: [100, 200, 300, 400], file: "a.jpg" }] }), fakePdf(print));
    expect(made.built.counts).toMatchObject({ pictures: 0, skipped: 1 });
  });

  it("draws a page once for all the pictures cut out of it at one scale", async () => {
    const boxes: [number, number, number, number][] = [[40, 200, 140, 300], [200, 200, 300, 300]];
    const pdf = fakePdf(PRINT, { images: { 1: boxes.map((box) => ({ box, size: [400, 400] as [number, number] })) } });
    const drawn: number[] = [];
    const render = pdf.render.bind(pdf);
    pdf.render = (number, scale) => { drawn.push(number); return render(number, scale); };
    const { built } = await make(book({ items: boxes.map((box, i) => ({ page: 0, box, file: `${i}.jpg`, id: `p${i}` })) }), pdf, undefined, { hasTextOpeners: true });
    expect(built.counts.pictures).toBe(2);
    expect(drawn).toEqual([1]);
  });

  it("cuts the pictures of a book once however often it is built, and again where that failed", async () => {
    const pdf = fakePdf(PRINT);
    const { page, box } = { page: 0, box: [100, 300, 300, 400] as [number, number, number, number] };
    const read = await readIdml({ idml: await makeIdml(book({ items: [{ page, box, file: "a.jpg" }] })), pdf });
    const render = pdf.render.bind(pdf);
    let drawn = 0;
    pdf.render = (number, scale) => { drawn += 1; return drawn === 1 ? Promise.reject(new Error("closed")) : render(number, scale); };
    const told: number[][] = [];
    const processor = await nodeImageProcessor();
    const build = (): Promise<IdmlBuildResult> => buildIdmlWith({ book: read, pdf, meta, onPicture: (...counts) => told.push(counts) }, processor);
    await expect(build()).rejects.toThrow("closed");
    const [first, second] = [await build(), await build()];
    expect(drawn).toBe(2);
    expect(told).toEqual([[1, 1], [1, 1]]);
    expect(second.counts).toEqual(first.counts);
    expect(second.report).toEqual(first.report);
  });

  it("goes by the coarser way of a picture for its resolution", async () => {
    const made = await make(book({ items: [{ page: 0, box: [100, 200, 300, 400], file: "a.jpg" }] }), fakePdf(PRINT, { images: { 1: [{ box: [100, 200, 300, 400], size: [2000, 100] }] } }));
    expect(item(made, "picture-low-resolution")).toMatchObject({ pages: [1] });
  });

  it("takes only a small shape said over and over for a scene break", async () => {
    const drawn = (id: string, file: string, size: number): string =>
      `<Rectangle Self="${id}"><Properties><PathGeometry><GeometryPathType><PathPointArray>${[[0, 0], [0, size], [size, size], [size, 0]].map(([x, y]) => `<PathPointType Anchor="${x} ${y}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties><Image><Link LinkResourceURI="file:/x/${file}"/></Image></Rectangle>`;
    const body = (files: string[], size: number): string => LINES.flatMap((line, i) => [para(line), ...(files[i] ? [para(drawn(`g${i}`, files[i], size))] : [])]).join("");
    const stars = async (files: string[], size: number) => {
      const made = await make(book({ body: body(files, size) }), fakePdf(PRINT));
      return [made.html.join("").match(/class="star"/g)?.length ?? 0, made.codes.includes("picture-between-text")];
    };
    expect(await stars(["star.ai", "star.ai", "star.ai"], 20)).toEqual([3, false]);
    expect(await stars(["a.jpg", "b.jpg", "c.jpg"], 20)).toEqual([0, true]);
    expect(await stars(["a.jpg", "a.jpg", "a.jpg"], 200)).toEqual([0, true]);
  });

  it("keeps bold and italic that come from a paragraph's style, unless all text is bold", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/quote" Name="quote" FontStyle="Italic"/><ParagraphStyle Self="ParagraphStyle/heavy" Name="heavy" FontStyle="Bold"/>`;
    const made = await make(book({ styles, body: para(LINES[0]!) + para(LINES[1]!) + para(LINES[2]!, { style: "quote" }) + para("重點一句話說完。", { style: "heavy" }) }), fakePdf(PRINT));
    expect(made.html.join("")).toContain(`<p><span class="kfont">${LINES[2]}</span></p>`);
    expect(made.html.join("")).toContain(`<p><span class="bold">重點一句話說完。</span></p>`);
    const all = await make(book({ styles, body: LINES.map((line) => para(line, { style: "heavy" })).join("") }), fakePdf(PRINT));
    expect(all.html.join("")).not.toContain("bold\"");
  });

  it("takes the notes of a story that is left out along with it", async () => {
    const outside = para(`<Content>頁外的字句</Content>${note("頁外的註")}`);
    const made = await make(book({ stories: { outside }, items: [{ page: 0, box: [900, 0, 1000, 100], story: "outside" }] }), fakePdf(PRINT));
    expect(item(made, "left-out-pasteboard")).toMatchObject({ detail: "頁外的字句\n頁外的註" });
    expect(made.built.report.filter(({ level, code }) => level === "red" && code !== "cover-missing")).toEqual([]);
  });

  it("keeps a table between the text before it and after it in its paragraph", async () => {
    const cell = (name: string, text: string): string => `<Cell Name="${name}"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange><Content>${text}</Content></CharacterStyleRange></ParagraphStyleRange></Cell>`;
    const table = `<Table>${cell("0:0", "甲格")}${cell("1:0", "乙格")}${cell("0:1", "丙格")}</Table>`;
    const body = para(LINES[0]!) + para(`<Content>表前的字</Content>${table}<Content>表後的字</Content>${note("表後的註")}`) + para(table) + para(LINES[1]!);
    const made = await make(book({ body }), fakePdf(PRINT));
    expect(made.read.infos.map(({ text }) => text)).toEqual([LINES[0], "表前的字", "甲格　乙格", "丙格", "表後的字", "甲格　乙格", "丙格", LINES[1]]);
    expect(made.read.paragraphs.map(({ blanks }) => blanks)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(made.codes).not.toContain("conservation-failed");
    expect(made.codes).not.toContain("note-mismatch");
  });

  it("parts the labels down the side of a glossary from the first line under each", async () => {
    const entry = (label: string, text: string): string => para(`<Content>${label}</Content><Content>\t</Content><Content>${text}<?ACE 8?>譯名</Content>`);
    const body = entry("1.1", "alpha") + entry("", "beta") + entry("1.2", "gamma") + entry("", "delta") + entry("第二章", "epsilon") + entry("", "zeta");
    const made = await make(book({ body: para(LINES[0]!) + body }), fakePdf(PRINT));
    expect(made.read.infos.map(({ text }) => text)).toEqual([LINES[0], "1.1", "alpha\u3000譯名", "beta\u3000譯名", "1.2", "gamma\u3000譯名", "delta\u3000譯名", "第二章", "epsilon\u3000譯名", "zeta\u3000譯名"]);
    expect(made.codes).not.toContain("conservation-failed");
    // One alone may be anything, and a numbered list keeps its numbers.
    const one = await make(book({ body: entry("第一章", "alpha") + entry("", "beta") }), fakePdf(PRINT));
    expect(item(one, "label-with-text")).toMatchObject({ level: "yellow", detail: "PDF 第 1 頁：第一章 alpha\u3000譯名", pages: [1] });
    const list = await make(book({ body: ["1.", "2.", "3."].map((n) => entry(n, "alpha") + entry("", "beta")).join("") }), fakePdf(PRINT));
    expect(list.read.infos).toHaveLength(6);
    expect(list.codes).not.toContain("label-with-text");
    // One whose text hangs beside it is all of its row, however long the label is.
    const hung = await make(book({ body: ["紅色類", "橙黃色類", "其他", "藍色類"].map((label) => para(`<Content>${label}	<?ACE 7?>山谷</Content>`) + entry("", "beta")).join("") }), fakePdf(PRINT));
    expect(hung.read.infos.map(({ text }) => text).filter((text) => text.includes("山谷"))).toEqual(["紅色類 山谷", "橙黃色類 山谷", "其他 山谷", "藍色類 山谷"]);
  });

  it("keeps small print at a page's edge that says a title once, and drops it where others stand alike", async () => {
    const title = "山谷的早晨故事";
    const small = para(title, { size: 5 });
    const at = (page: number, story: string): ItemSpec => ({ page, box: [40, 20, 200, 30], story });
    const head = para(title, { size: 20 });
    const once = await make(book({ body: head + LINES.map((line) => para(line)).join(""), stories: { small }, items: [at(2, "small")] }), fakePdf(PRINT));
    const said = ({ html }: { html: string[] }): number => [...html.join("").matchAll(new RegExp(`<p[^>]*>${title}</p>`, "g"))].length;
    expect(said(once)).toBe(2);
    const twice = await make(book({ body: head + LINES.map((line) => para(line)).join(""), stories: { small, again: small }, items: [at(1, "again"), at(2, "small")] }), fakePdf(PRINT));
    expect(item(twice, "left-out-running-head")).toBeDefined();
    expect(said(twice)).toBe(1);
  });

  it("finds a title listed on a line with another, under the name of the book and again in translation", async () => {
    const contents = para("目次") + para("解 說／甲（作家） 推薦序／乙（導演）") + ["山谷 1", "鐘聲 2", "細雨 3"].map((line) => para(line)).join("");
    const title = (text: string): string => para(text, { style: "title", size: 20 });
    const body = title("《谷の朝》解說") + para(LINES[0]!) + title("《山谷的早晨》解說") + para(LINES[1]!) + title("山谷") + para(LINES[2]!) + title("鐘聲") + para(LINES[3]!);
    const spec = book({ body, pages: 4, stories: { contents }, items: [{ page: 3, box: [40, 60, 360, 540], story: "contents" }] });
    const { read } = await make(spec, fakePdf([...PRINT, [[40, 80, "目次"]]]));
    expect(read.infos.filter(({ headingLevel }) => headingLevel).map(({ text, headingLevel }) => [text, headingLevel])).toEqual([["《谷の朝》解說", 1], ["《山谷的早晨》解說", 2], ["山谷", 1], ["鐘聲", 1]]);
  });

  it("leaves the white around a code to scan", async () => {
    const width = 100;
    const code = (isBlack: (x: number, y: number) => boolean): PdfSource => ({
      ...fakePdf(PRINT),
      render: (_, scale) => {
        const raster = { width: Math.ceil(PAGE.width * scale), height: Math.ceil(PAGE.height * scale), data: new Uint8ClampedArray(Math.ceil(PAGE.width * scale) * Math.ceil(PAGE.height * scale) * 4).fill(255) };
        for (let y = 0; y < 80 * scale; y += 1) for (let x = 0; x < 80 * scale; x += 1) if (isBlack(Math.floor(x / scale / 8), Math.floor(y / scale / 8))) raster.data.set([0, 0, 0, 255], ((Math.floor(210 * scale) + y) * raster.width + Math.floor(110 * scale) + x) * 4);
        return Promise.resolve(raster);
      },
    });
    const read = await readIdml({ idml: await makeIdml(book({ items: [{ page: 0, box: [100, 200, 100 + width, 200 + width], file: "code.ai", id: "code" }] })), pdf: code((x, y) => (x + y) % 2 === 0) });
    const sizes: number[] = [];
    const processor = { toSrgbJpeg: (png: Uint8Array) => { sizes.push(new DataView(png.buffer, png.byteOffset).getUint32(16)); return Promise.resolve({ data: png }); } } as never;
    await capturePictures(read, code((x, y) => (x + y) % 2 === 0), processor);
    const full = Math.min(6, 1600 / width) * width;
    expect(sizes[0]! / full).toBeGreaterThan(0.93);
  });

  it("draws a black and white picture in pure greys, and leaves colours alone", async () => {
    const painted = (at: (x: number) => [number, number, number]): PdfSource => ({
      ...fakePdf(PRINT),
      render: paintedRender(at),
    });
    const first = async (pdf: PdfSource): Promise<number[]> => {
      const read = await readIdml({ idml: await makeIdml(book({ items: [{ page: 0, box: [100, 200, 200, 300], file: "a.jpg", id: "a" }] })), pdf });
      const pngs: Uint8Array[] = [];
      await capturePictures(read, pdf, { toSrgbJpeg: (png: Uint8Array) => { pngs.push(png); return Promise.resolve({ data: png }); } } as never);
      return [...(await sharp(pngs[0]).removeAlpha().raw().toBuffer()).subarray(0, 3)];
    };
    const [r, g, b] = await first(painted((x) => (x % 2 ? [44, 46, 53] : [200, 202, 208])));
    expect([g, b]).toEqual([r, r]);
    expect(new Set(await first(painted((x) => (x % 2 ? [44, 46, 53] : [200, 120, 60])))).size).toBeGreaterThan(1);
    // A ground of beige beside the grey of black ink.
    const beside: [number, number, number][] = [[242, 238, 237], [240, 242, 243], [34, 31, 33]];
    expect(new Set(await first(painted((x) => beside[x % 3]!))).size).toBeGreaterThan(1);
    const [pr, pg, pb] = await first(painted((x) => (x % 2 ? [34, 31, 33] : [240, 242, 243])));
    expect([pg, pb]).toEqual([pr, pr]);
  });

  describe("the imprint", () => {
    const IMPRINT = ["山谷的書", "作　者　甲", "出　版　某某出版社", "出版日期　二〇二五年一月", "國際書號　ISBN 978-0-00-000000-0", "版權所有　翻印必究"];
    const NOT_SEEN = `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" FillColor="Swatch/None">`;
    const at = (page: number, lines: string[]) => ({
      spec: book({ pages: 4, stories: { imprint: lines.map((line) => para(line)).join("") }, items: [{ page, id: "imp", story: "imprint", box: [40, 60, 360, 540] }] }),
      pdf: fakePdf([...PRINT, lines.map((line, i): [number, number, string] => [40, 80 + i * 30, line])]),
    });

    it("makes a chapter of it, with a title only the contents show", async () => {
      const { spec, pdf } = at(3, IMPRINT);
      const made = await make(spec, pdf);
      expect(made.built.outline.map(({ title }) => title)).toEqual(["第一章\u3000山谷", "第二章\u3000鐘聲", "第三章\u3000細雨", "版權頁"]);
      expect(made.html.at(-1)).toMatch(/<h1 class="displaynone" data-source="name">版權頁<\/h1>\n<div class="copyright">\n<p>山谷的書<\/p>.*翻印必究<\/p>\n<\/div>/s);
      expect(made.html.at(-2)).not.toContain("ISBN");
      expect(item(made, "imprint-chapter")).toMatchObject({ level: "green", pages: [4] });
      expect(made.codes).not.toContain("conservation-failed");
    });

    it("is told for one though the name of the book over it is set as the titles are", async () => {
      const { spec, pdf } = at(3, IMPRINT);
      spec.stories.imprint = spec.stories.imprint!.replace(para(IMPRINT[0]!), para(IMPRINT[0]!, { style: "title", size: 20 }));
      const made = await make(spec, pdf);
      expect(made.built.outline.map(({ title }) => title)).toEqual(["第一章\u3000山谷", "第二章\u3000鐘聲", "第三章\u3000細雨", "版權頁"]);
      expect(made.html.at(-1)).toContain("山谷的書</");
    });

    it("knows its number in wide letters set apart", async () => {
      const { spec, pdf } = at(3, IMPRINT.map((line) => line.replace("國際書號　ISBN", "I Ｓ Ｂ Ｎ ——")));
      expect((await make(spec, pdf)).built.outline.at(-1)!.title).toBe("版權頁");
    });

    it("tells what the two files have differently in it, and takes the words of the INDD file", async () => {
      const { spec } = at(3, [...IMPRINT, "通訊地址　北岸燈塔街四號二樓"]);
      const { pdf } = at(3, [...IMPRINT, "發行　鐘聲文化服務有限公司"]);
      const made = await make(spec, pdf);
      const told = item(made, "imprint-differs");
      expect(told).toMatchObject({ level: "yellow", pages: [4] });
      expect(told!.detail).toBe("只在 INDD，已保留：「通訊地址 北岸燈塔街四號二樓」\n只在 PDF，沒有放入：「發行 鐘聲文化服務有限公司」");
      expect(made.html.at(-1)).toContain("燈塔街四號二樓");
      expect(made.html.at(-1)).not.toContain("鐘聲文化");
      expect(made.codes.filter((code) => ["pdf-unproved", "pdf-only-text"].includes(code))).toEqual([]);
      const same = at(3, IMPRINT);
      expect((await make(same.spec, same.pdf)).codes).not.toContain("imprint-differs");
    });

    it("pairs the lines that say one thing in two ways, and minds neither their order nor their breaks", async () => {
      const { spec } = at(3, [...IMPRINT, "編輯：甲乙", "書號：ABCDE014E", "山谷出版社　燈塔街四號二樓"]);
      const { pdf } = at(3, ["書號：ABCDE014", ...IMPRINT, "山谷出版社", "燈塔街四號二樓", "編　輯：丙丁"]);
      expect(item(await make(spec, pdf), "imprint-differs")!.detail).toBe("兩邊不同：INDD「書號：ABCDE014E」，PDF「書號：ABCDE014」\n兩邊不同：INDD「編輯：甲乙」，PDF「編 輯：丙丁」");
    });

    it("tells two columns apart", async () => {
      const { spec } = at(3, [...IMPRINT, "翻印必究", "第一次印刷", "校對：甲乙"]);
      const { pdf } = at(3, IMPRINT);
      const run = (str: string, x: number, y: number) => ({ str, dir: "ltr", transform: [10, 0, 0, 10, x, y], width: str.length * 10, height: 10 });
      const beside: PdfSource = { ...pdf, page: async (number) => {
        const page = await pdf.page(number);
        return number === 4 ? { ...page, items: [...page.items, run("翻印必究", 65, 262), run("第一次印刷", 120, 262), run("校對：甲乙", 65, 222)] } : page;
      } };
      expect((await make(spec, beside)).codes).not.toContain("imprint-differs");
    });

    it("reads the lines of a page that is set down the page, with letters the PDF does not name", async () => {
      const { spec } = at(3, [...IMPRINT, "鐘聲與山谷", "通訊地址　燈塔街四號"]);
      const { pdf } = at(3, []);
      const lines = [...IMPRINT.map((line) => line.replace("山", "\ufffd")), "發行　鐘聲文化 20 號"];
      const down: PdfSource = { ...pdf, page: async (number) => {
        const page = await pdf.page(number);
        if (number !== 4) return page;
        return { ...page, items: lines.map((str, i) => ({ str, dir: "ttb", transform: [10, 0, 0, 10, 340 - i * 20, 520], width: 10, height: str.length * 10 })).reverse().concat([..."鐘聲與山谷"].map((str, i) => ({ str, dir: "ltr", transform: [12, 0, 0, 12, 260 + i * 20, 500], width: 12, height: 12 }))) };
      } };
      expect(item(await make(spec, down), "imprint-differs")!.detail).toBe("只在 INDD，已保留：「通訊地址 燈塔街四號」\n只在 PDF，沒有放入：「發行 鐘聲文化 20 號」");
    });

    it("has the sign © that the file has no code for, and none of the letters in no colour", async () => {
      const { spec } = at(3, IMPRINT);
      spec.stories.imprint += para(`<Content>作</Content>${NOT_SEEN}<Content>者者</Content></CharacterStyleRange><Content>者：甲乙</Content>`) + para("<Content>版權所有<?ACE 1a?>2026 山谷出版社</Content>");
      const { pdf } = at(3, [...IMPRINT, "作者：甲乙", "版權所有 2026 山谷出版社"]);
      const made = await make(spec, pdf);
      expect(made.html.at(-1)).toMatch(/作者：甲乙<.*版權所有 © 2026 山谷出版社/s);
      expect(made.codes).not.toContain("conservation-failed");
      expect(made.codes).not.toContain("imprint-differs");
      expect(item(made, "unpainted-letters")).toMatchObject({ level: "green", pages: [4], detail: expect.stringContaining("（沒有放入「者者」）") as string });
      expect(item(made, "copyright-restored")).toMatchObject({ level: "green", pages: [4] });
      // Print that has them after all, or has the line nowhere, leaves it to be checked.
      const seen = await make(spec, at(3, [...IMPRINT, "作者者者：甲乙", "版權所有 2026 山谷出版社"]).pdf);
      expect([item(seen, "unpainted-letters"), item(seen, "unpainted-unsure")]).toMatchObject([undefined, { level: "yellow", pages: [4] }]);
    });

    it("leaves such letters out of notes and cells too, and they tell nothing of the rest", async () => {
      const unseen = `${NOT_SEEN.replace("FillColor", 'PointSize="30" FontStyle="Bold" FillColor')}<Content>一二三四五</Content></CharacterStyleRange>`;
      const cell = (name: string, text: string): string => `<Cell Name="${name}">${para(text)}</Cell>`;
      const note = `<Footnote>${para(`<Content>橋在</Content>${unseen}<Content>北岸</Content>`)}</Footnote>`;
      const { spec, pdf } = at(3, IMPRINT);
      spec.stories.body += `${para(`${unseen}<Content>鐘在塔上</Content>${note}`)}${para(`<Table>${cell("0:0", "甲格")}${cell("1:0", `<Content>乙</Content>${unseen}<Content>格</Content>`)}</Table>`)}`;
      const made = await make(spec, pdf);
      expect(made.html.join("")).not.toContain("一二三四五");
      expect(made.codes).not.toContain("conservation-failed");
      expect(item(made, "unpainted-unsure")!.detail!.split("\n")).toHaveLength(3);
      expect(item(made, "unpainted-unsure")!.detail).toContain("註釋：橋在北岸（沒有放入「一二三四五」）");
      expect(made.read.paragraphs.find((one) => one.inlines.some((own) => own.kind === "text" && own.text === "鐘在塔上"))).toMatchObject({ size: 10, bold: false });
    });

    it("says so where print has no letters to compare it with", async () => {
      const { spec } = at(3, IMPRINT);
      const made = await make(spec, at(3, []).pdf);
      expect(item(made, "imprint-unread")).toMatchObject({ level: "yellow", pages: [4] });
      expect(made.codes).not.toContain("imprint-differs");
    });

    it("tells of another letter without a code, and keeps a line that is all in no colour", async () => {
      const { spec, pdf } = at(3, IMPRINT);
      spec.stories.imprint += para("<Content>山谷<?ACE 1a?>鐘聲</Content>") + para(`${NOT_SEEN}<Content>整行沒有填色</Content></CharacterStyleRange>`);
      const made = await make(spec, pdf);
      expect(made.html.at(-1)).toMatch(/山谷鐘聲<.*整行沒有填色/s);
      expect(item(made, "unknown-signs")!.message).toContain("沒有字碼的字");
      expect(made.codes).not.toContain("conservation-failed");
    });

    it("leaves out a paragraph that is all in no colour where print has the words around it and not that", async () => {
      const { spec } = at(3, IMPRINT);
      const line = (size: number): string => para(`${NOT_SEEN.replace("FillColor", `PointSize="${size}" FontStyle="Bold" FillColor`)}<Content>整行沒有填色</Content></CharacterStyleRange>`);
      const { imprint } = spec.stories;
      spec.stories.imprint = imprint + line(11) + para("設計：丙丁");
      const [gone, seen, unread] = await Promise.all([[...IMPRINT, "設計：丙丁"], [...IMPRINT, "整行沒有填色", "設計：丙丁"], []].map(async (lines) => make(spec, at(3, lines).pdf)));
      expect(gone!.html.join("")).not.toContain("整行沒有填色");
      expect(item(gone!, "unpainted-paragraphs")).toMatchObject({ level: "green", pages: [4], detail: "PDF 第 4 頁：整行沒有填色" });
      for (const one of [seen!, unread!]) {
        expect(one.html.at(-1)).toContain("整行沒有填色");
        expect(one.read.paragraphs.find((own) => own.unseen)).toMatchObject({ size: 11, bold: true });
      }
      expect(item(seen!, "unpainted-kept")).toBeUndefined();
      expect(item(unread!, "unpainted-kept")).toMatchObject({ level: "yellow", pages: [4] });
      // Print may have a title as a drawing, whose words the file has in no colour.
      spec.stories.imprint = imprint + line(20) + para("設計：丙丁");
      const title = await make(spec, at(3, [...IMPRINT, "設計：丙丁"]).pdf);
      expect(title.html.join("")).toContain("整行沒有填色");
      expect(item(title, "unpainted-kept")).toMatchObject({ level: "yellow", pages: [4] });
      for (const one of [gone!, seen!, unread!, title]) expect(one.codes).not.toContain("conservation-failed");
    });

    it("keeps the room in no colour between words, and the line to write on that is drawn along such letters", async () => {
      const { spec, pdf } = at(3, IMPRINT);
      const unseen = (text: string, line = ""): string => `${NOT_SEEN.replace("FillColor", `${line} FillColor`)}<Content>${text}</Content></CharacterStyleRange>`;
      spec.stories.imprint += para(`<Content>River</Content>${unseen(" ")}<Content>Press</Content>`)
        + para(`<Content>姓名：</Content>${unseen("某某某某", 'Underline="true" UnderlineColor="Color/Black"')}<Content>先生</Content>`)
        + para(`<Content>地址：</Content>${unseen("某某某某", 'Underline="true" UnderlineColor="Text Color"')}<Content>北岸</Content>`);
      const made = await make(spec, pdf);
      expect(made.html.at(-1)).toContain("River Press");
      expect(made.html.at(-1)!.replace(/<[^>]+>/g, "")).toMatch(/姓名：＿＿＿＿先生\s+地址：北岸/);
      expect(made.codes).not.toContain("conservation-failed");
    });

    it("moves the places of tabs with what is left out or put in before them", async () => {
      const { spec, pdf } = at(3, IMPRINT);
      const parted = "\t";
      spec.stories.imprint += para(`<Content>版權所有<?ACE 1a?>2026${parted}山谷</Content>`) + para(`<Content>山谷<?ACE 1a?>鐘聲${parted}北岸</Content>`) + para(`<Content>作</Content>${NOT_SEEN}<Content>者者</Content></CharacterStyleRange><Content>者${parted}甲乙</Content>`);
      const { paragraphs } = (await make(spec, pdf)).read;
      const before = paragraphs.filter(({ tab, story }) => tab !== undefined && story === "imprint").map((one) => one.inlines.map((own) => (own.kind === "text" ? own.text : "")).join("").slice(0, one.tab));
      expect(before).toEqual(["版權所有 © 2026", "山谷鐘聲", "作者"]);
    });

    it("has the sign © in a font of signs too, and in a line that is hidden", async () => {
      const { spec, pdf } = at(3, IMPRINT);
      const font = `<CharacterStyleRange><Properties><AppliedFont type="string">Symbol</AppliedFont></Properties><Content><?ACE 1a?></Content></CharacterStyleRange>`;
      spec.stories.imprint += para(`<Content>版權所有</Content></CharacterStyleRange>${font}<CharacterStyleRange><Content>2026 山谷</Content>`)
        + para(`<Content>北岸</Content></CharacterStyleRange><CharacterStyleRange AppliedConditions="off"><Content>版權所有<?ACE 1a?>2025 鐘聲</Content>`);
      const made = await make({ ...spec, map: `<Condition Self="off" Visible="false"/>` }, pdf);
      expect(made.html.at(-1)).toContain("版權所有 © 2026 山谷");
      expect(made.html.at(-1)).not.toContain("2025");
      expect(made.codes).not.toContain("conservation-failed");
    });

    it("tells a number from one that has it within, and a line from the longer one it is in", async () => {
      const { spec } = at(3, [...IMPRINT, "定價：HK$10", "印刷：丙丁印務"]);
      const { pdf } = at(3, [...IMPRINT, "定價：HK$1000", "承印者 丙丁印務 北岸燈塔街"]);
      expect(item(await make(spec, pdf), "imprint-differs")!.detail!.split("\n").sort()).toEqual(["兩邊不同：INDD「印刷：丙丁印務」，PDF「承印者丙丁印務北岸燈塔街」", "兩邊不同：INDD「定價：HK$10」，PDF「定價：HK$1000」"].sort());
    });

    it("minds no running head with its folio, and tells of the page that faces it in the PDF", async () => {
      const lines = IMPRINT.map((line, i): [number, number, string] => [PAGE.width + 40, 80 + i * 30, line]);
      const spec = book({ pages: 2, isFacing: true, body: para(LINES[0]!) + para(LINES[1]!), stories: { imprint: [...IMPRINT, "山谷小記", "題名：山谷小記／甲乙著", "427.07 109014479"].map((line) => para(line)).join(""), head: para("山谷小記") }, masterStories: ["head"], items: [] });
      const items = [{ page: 0, story: "body", box: [40, 60, 360, 540] as [number, number, number, number] }, { page: 1, story: "imprint", box: [40, 60, 360, 540] as [number, number, number, number] }];
      const pdf = fakePdf([[[40, 80, LINES[0]!], [40, 110, LINES[1]!], [40, 140, "只有印刷才有的一句話在此。"], ...lines, [PAGE.width + 40, 300, "題名："], [PAGE.width + 90, 300, "山谷小記"], [PAGE.width + 150, 300, "甲乙著"], [PAGE.width + 40, 330, "427.07"], [PAGE.width + 40, 360, "109014479"], [PAGE.width + 40, 570, "山谷小記 12"]]], { isSpread: true });
      const made = await make({ ...spec, items }, pdf);
      expect(made.codes).toContain("imprint-chapter");
      expect(made.codes).not.toContain("imprint-differs");
      expect(item(made, "pdf-only-text")!.detail).toContain("只有印刷才有的一句話");
    });

    it("takes along the page beside it that goes on with it, and no other", async () => {
      const two = async (lines: string[]) => {
        const spec = book({ pages: 5, stories: { imprint: IMPRINT.map((line) => para(line)).join(""), more: lines.map((line) => para(line)).join("") }, items: [{ page: 3, story: "imprint", box: [40, 60, 360, 540] }, { page: 4, story: "more", box: [40, 60, 360, 540] }] });
        return make(spec, fakePdf([...PRINT, ...[IMPRINT, lines].map((own) => own.map((line, i): [number, number, string] => [40, 80 + i * 30, line]))]));
      };
      const on = await two(["地址：北岸燈塔街四號", "電話：2345 6789", "定價：HK$100"]);
      expect(on.html.at(-1)).toMatch(/ISBN.*燈塔街四號.*HK\$100/s);
      expect(item(on, "imprint-chapter")).toMatchObject({ pages: [4, 5] });
      for (const lines of [["作者簡介", "甲，住在北岸。", "電郵：a@b.example"], ["獻給山谷的孩子"]]) expect((await two(lines)).html.at(-1)).not.toContain("燈塔街");
      const unsure = await two(["電話：2345 6789", "定價：HK$100", "晨霧籠罩山谷", "牧人走過木橋", "黃昏的鐘聲"]);
      expect(item(unsure, "imprint-beside")).toMatchObject({ level: "yellow", pages: [5] });
      // A list of books says who published each, and no more.
      const listed = await two(["甲：晨霧，山谷出版社", "乙：木橋，山谷出版社", "丙：鐘聲，北岸出版社"]);
      expect(listed.html.at(-1)).not.toContain("北岸出版社");
      expect(listed.codes).toContain("imprint-chapter");
    });

    it("is last in the book where print has it first", async () => {
      const spec = book({ pages: 4, stories: { imprint: IMPRINT.map((line) => para(line)).join("") }, items: [{ page: 0, id: "imp", story: "imprint", box: [40, 60, 360, 540] }] });
      const body = spec.items.filter(({ id }) => id !== "imp").map((one) => ({ ...one, page: one.page + 1 }));
      const made = await make({ ...spec, items: [spec.items.at(-1)!, ...body] }, fakePdf([IMPRINT.map((line, i): [number, number, string] => [40, 80 + i * 30, line]), ...PRINT]));
      expect(made.built.outline.map(({ title }) => title)).toEqual(["第一章\u3000山谷", "第二章\u3000鐘聲", "第三章\u3000細雨", "版權頁"]);
      expect(item(made, "imprint-moved")).toMatchObject({ level: "green", pages: [1] });
    });

    it("leaves a page that only says some of it where it is, and names the page", async () => {
      const { spec, pdf } = at(3, ["其他好書", "出　版　某某出版社", "國際書號　ISBN 978-0-00-000000-0", "版權所有　翻印必究"]);
      const made = await make(spec, pdf);
      expect(made.built.outline).toHaveLength(3);
      expect(item(made, "imprint-unsure")).toMatchObject({ level: "yellow", pages: [4] });
    });

    it("follows the caller who made a title of a line in it", async () => {
      const { spec, pdf } = at(3, IMPRINT);
      const made = await make(spec, pdf, [{ index: 7, role: "h1" }]);
      expect(made.built.outline.map(({ title }) => title).at(-1)).toBe("山谷的書");
    });
  });

  it("puts the other name of a title after the one it goes with", async () => {
    const title = (text: string) => para(text, { style: "title", size: 20 });
    const contents = para("目錄") + ["Harbour／港口 1", "Forest／樹林 2", "Desert／沙漠 3"].map((line) => para(line)).join("");
    const body = [title("／港口"), title("Harbour"), para(LINES[0]!), title("Forest"), title("／樹林"), para(LINES[2]!), title("Desert"), title("／沙漠"), para(LINES[3]!)].join("");
    const spec = book({ body, pages: 4, stories: { contents }, items: [{ page: 3, box: [40, 60, 360, 540], story: "contents" }] });
    const { built, codes } = await make(spec, fakePdf([...PRINT, [[40, 80, "目錄"]]]));
    expect(built.outline.map(({ title: one }) => one)).toEqual(["Harbour／港口", "Forest／樹林", "Desert／沙漠"]);
    expect(codes).not.toContain("conservation-failed");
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

  it("finds a number whose figures changed places, though a note was typed with one", async () => {
    const body = para("12個蘋果") + para(`<Content>${LINES[0]}</Content>${note("12、甲註")}`);
    const { read, built } = await make(book({ body }), fakePdf(PRINT));
    const codes = async (epub: Uint8Array): Promise<string[]> => (await checkIdml(read.data, epub, built.leftOut)).report.map(({ code }) => code);
    expect(built.leftOut).toContainEqual(expect.objectContaining({ reason: "note-number" }));
    expect(await codes(built.epub)).toEqual([]);
    expect(await codes(await change(built.epub, (html) => html.replace(/12(\s?個)/, "21$1")))).toEqual(["conservation-failed"]);
  });

  it("counts words in brackets that a Word manuscript would use as marks", async () => {
    const { read, built } = await make(book({ body: para("請看[tip]這一句。") + para("[quote]") + para(LINES[1]!) }), fakePdf(PRINT));
    const codes = async (epub: Uint8Array): Promise<string[]> => (await checkIdml(read.data, epub, built.leftOut)).report.map(({ code }) => code);
    expect(await codes(built.epub)).toEqual([]);
    expect(await codes(await change(built.epub, (html) => html.replace("[tip]", "")))).toEqual(["conservation-failed"]);
  });

  it("reads what looks like an entity once decoded as the words it is", async () => {
    const { read, built } = await make(book({ body: para("寫作&#38;lt;或&amp;#65;即可") + para(LINES[1]!) }), fakePdf(PRINT));
    expect((await checkIdml(read.data, built.epub, built.leftOut)).report).toEqual([]);
  });

  it("keeps the note of a line that parts scenes", async () => {
    const { read, built, html } = await make(book({ body: para(LINES[0]!) + para(`<Content>***</Content>${note("甲註")}`) + para(LINES[1]!) }), fakePdf(PRINT));
    expect(html.join("")).toMatch(/<p class="star">[^]*noteref/);
    expect(html.join("")).toContain("甲註");
    expect((await checkIdml(read.data, built.epub, built.leftOut)).report).toEqual([]);
  });

  describe("in its details", () => {
    const of = async (body: string, extra: Partial<BookSpec> = {}, structure?: StructureLabel[]) => make(book({ body, ...extra }), fakePdf(PRINT), structure);

    it("keeps the words of a cross-reference", async () => {
      const made = await of(para(`<Content>詳見</Content><CrossReferenceSource Self="x"><Content>第三章</Content></CrossReferenceSource><Content>。</Content>`));
      expect(made.html.join("")).toContain("詳見第三章。");
      expect(made.codes).not.toContain("conservation-failed");
    });

    it.each([["3.5 億人口", "3.5 億人口"], ["10:30 開始", "10:30 開始"], ["3. 億人口", "億人口"], ["2｜2020 年", "2020 年"], ["1、1998 年出版", "1998 年出版"], ["1.2019 年初版", "2019 年初版"]])("takes only a number typed for a note off its head: %s", async (typed, kept) => {
      const { html } = await of(para(`<Content>正文</Content>${note(typed)}`));
      expect(html.join("")).toContain(`</a> ${kept}</p>`);
    });

    it("leaves the end of a chapter where it is when the next title stands on the same page", async () => {
      const lines = [["山谷的早晨", "晨霧籠罩着山谷", "牧人走過了木橋", "孩子圍坐聽故事"], ["黃昏的鐘聲", "遠處傳來了鐘聲", "屋簷滴答地作響", "老榕樹落下葉子", "河水流過了田野", "燈火一盞盞亮起", "夜裡的細雨", "窗外下起了細雨"]];
      const titles = new Set(["山谷的早晨", "黃昏的鐘聲", "夜裡的細雨"]);
      const pageBreak = `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange ParagraphBreakType="NextPage"><Br/></CharacterStyleRange></ParagraphStyleRange>`;
      const body = lines.map((page) => page.map((line) => para(line, titles.has(line) ? { style: "title", size: 20 } : {})).join("")).join(pageBreak);
      const print = [...lines, []].map((page) => page.map((line, i): [number, number, string] => [40, 80 + i * 20, line]));
      const { html } = await make(book({ body }), fakePdf(print));
      expect(html.map((one) => one.includes("燈火一盞盞亮起"))).toEqual([false, true, false]);
    });

    it("puts a picture above a title into the chapter it opens", async () => {
      const print = [PRINT[0]!, [[40, 480, "第二章　鐘聲"], [40, 510, LINES[2]!]] as [number, number, string][], PRINT[2]!];
      const items = [{ page: 1, box: [100, 80, 300, 300] as [number, number, number, number], file: "a.jpg" }, { page: 1, box: [40, 460, 360, 490] as [number, number, number, number], story: "head" }];
      const body = [para("第一章　山谷", { style: "title", size: 20 }), para(LINES[0]!), para(LINES[1]!), para("第三章　細雨", { style: "title", size: 20 }), para(LINES[3]!)].join("");
      const spec = book({ body, stories: { head: para("第二章　鐘聲", { style: "title", size: 20 }) }, items });
      const { html } = await make(spec, fakePdf(print, { images: { 2: [{ box: [100, 80, 300, 300], size: [900, 900] }] } }));
      const at = html.findIndex((one) => one.includes("鐘聲</h1>"));
      expect(html.findIndex((one) => one.includes("image_001"))).toBe(at);
      expect(html[at]!.indexOf("image_001")).toBeLessThan(html[at]!.indexOf("<h1"));
    });

    it("leaves the end of a chapter under a picture where it is", async () => {
      const lines = ["第一章　山谷", LINES[0]!, LINES[1]!, "河水流過了田野", "第二章　鐘聲", LINES[2]!];
      const body = lines.map((line) => para(line, line.startsWith("第") ? { style: "title", size: 20 } : {})).join("");
      const at = (from: number, to: number, y: number): [number, number, string][] => lines.slice(from, to).map((line, i) => [350, y + i * 30, line]);
      const upright = (xml: string): string => xml.replace("<ParagraphStyleRange", '<StoryPreference StoryOrientation="Vertical"/><ParagraphStyleRange');
      const spec = book({ body: upright(body) });
      spec.items = [...spec.items.map((one) => (one.page === 1 ? { ...one, box: [40, 320, 360, 540] as [number, number, number, number] } : one)), { page: 1, box: [100, 80, 300, 300], file: "a.jpg" }];
      const { html } = await make(spec, fakePdf([at(0, 3, 80), at(3, 6, 340), []], { images: { 2: [{ box: [100, 80, 300, 300], size: [900, 900] }] } }), [{ index: 0, role: "h1" }, { index: 5, role: "h1" }]);
      expect(html.map((one) => [one.includes("image_001"), one.includes("河水流過了田野")])).toEqual([[true, true], [false, false]]);
    });

    it("matches a note after hidden words, and one hidden with its reference", async () => {
      const off = 'AppliedConditions="off"';
      const line = `<Content>晨霧籠罩</Content>${run("藏起", off)}${run("", "")}${note("可見的註文")}${run("山谷", "")}</CharacterStyleRange><CharacterStyleRange ${off}><Content>暗處</Content>${note("藏起的註文")}`;
      const made = await of(para(line), { map: `<Condition Self="off" Visible="false"/>` });
      expect(made.built.counts.notes).toBe(1);
      expect(made.codes).not.toContain("note-mismatch");
      expect(made.codes).not.toContain("conservation-failed");
    });

    it("allows for characters no reader sees, and for words hidden within a note", async () => {
      const body = `</Content></CharacterStyleRange>${"<CharacterStyleRange AppliedConditions=\"off\"><Content>藏起</Content></CharacterStyleRange>"}<CharacterStyleRange><Content>`;
      const made = await of(para(`<Content>晨霧&#xFFFC;籠罩山谷</Content>${note(`可見${body}的註文`)}`), { map: `<Condition Self="off" Visible="false"/>` });
      expect(made.html.join("")).toContain("晨霧籠罩山谷");
      expect(made.html.join("")).toContain("可見的註文");
      expect(made.codes).not.toContain("conservation-failed");
      expect(made.codes).not.toContain("note-mismatch");
    });

    /** Which pictures of two facing pages are cut out, with a frame of a story over the first. */
    const cutOut = (graphics: Partial<Graphic>[], printed: [string, string] = ["", ""], more = 0, flow: { page: number; place: object | null }[] = []): string[] => {
      const box = { x0: 100, y0: 200, x1: 300, y1: 400 };
      const words: StoryPara = { inlines: [{ kind: "text", text: "鐘聲從遠處傳來" } as Inline] } as StoryPara;
      const layout = {
        pages: [0, 1].map((at) => ({ name: String(at + 1), left: at * 400, top: 0, width: 400, height: 600 })),
        frames: [0, 1, ...Array<number>(more).fill(1)].map((page) => ({ story: "two", page, box: page ? { x0: 40, y0: 500, x1: 360, y1: 560 } : box })),
        graphics: graphics.map((one, i) => ({ id: `g${i}`, page: 0, pages: [0], box, file: `${i}.jpg`, ...one })),
      } as unknown as Layout;
      const print = printed.map((letters, i): PrintedPage => ({ letters, x: [...letters].map(() => 50), y: [...letters].map(() => 520), number: i + 1, view: [0, 0, 400, 600], left: 0, top: 0 }));
      return sortPictures({ layout, print, offset: 0, stories: { paragraphs: new Map([["two", [words]]]), notes: new Map() } as unknown as Stories, flow: flow.map((one) => ({ ...words, story: "two", ...one, place: one.place && { page: one.page, at: 0, ...one.place } })) as Parameters<typeof sortPictures>[0]["flow"] }).single.map(({ id }) => id);
    };

    it("cuts out a picture under a frame whose text is printed on the next page, but none under outlined text", () => {
      expect(cutOut([{}], ["", "鐘聲從遠處傳來"])).toEqual(["g0"]);
      expect(cutOut([{}])).toEqual([]);
      // Nor where the running text is outlined on that page, whatever it is on others.
      expect(cutOut([{}], ["", ""], 3, [{ page: 0, place: null }, { page: 1, place: {} }])).toEqual([]);
      expect(cutOut([{}], ["", ""], 3, [{ page: -1, place: {} }, { page: -1, place: null }, { page: 1, place: {} }])).toEqual([]);
      expect(cutOut([{}], ["", ""], 3, [{ page: 0, place: null }, { page: 0, place: {} }])).toEqual(["g0"]);
      expect(cutOut([{}], ["", ""], 3, [{ page: -1, place: null }, { page: -1, place: {} }, { page: 1, place: {} }, { page: 1, place: null }])).toEqual(["g0"]);
      // The letters there that are of no frame of its own, as a folio, say nothing.
      expect(cutOut([{}], ["山谷鐘聲一二三四五六", ""], 3, [{ page: -1, place: {} }, { page: -1, place: null }, { page: 1, place: {} }])).toEqual([]);
      // Print has it on the other page, in other words.
      expect(cutOut([{}], ["", "鐘聲由遠方傳到木橋邊"], 3, [{ page: 0, place: null }, { page: 1, place: { at: 7 } }])).toEqual(["g0"]);
    });

    it("cuts out no picture that one from the page beside it runs over", () => {
      const right = { page: 1, pages: [1], box: { x0: 20, y0: 100, x1: 200, y1: 300 } };
      const wide = (x1: number): Partial<Graphic> => ({ pages: [0, 1], box: { x0: 0, y0: 100, x1, y1: 300 } });
      expect(cutOut([right, wide(550)])).toEqual([]);
      expect(cutOut([right, wide(415)])).toEqual(["g0"]);
    });

    it("tells of blank lines in a story of its own", async () => {
      const lines = Array.from({ length: 12 }, (_, i) => `短文第${"一二三四五六七八九十甲乙"[i]}句。`);
      const stories = { essay: lines.map((line, i) => (i === 6 ? para("") : "") + para(line)).join("") };
      const { built } = await of(para(LINES[0]!), { stories, items: [{ page: 1, box: [40, 60, 360, 540], story: "essay" }] });
      expect(built.blankLines).toHaveLength(1);
    });

    it("parts the words of an English title broken over lines, but not those of a Chinese one", async () => {
      const title = (text: string) => para(text, { style: "title", size: 20 });
      const { built } = await of([title("The Great\u2028Gatsby"), para(LINES[0]!), title("山谷\u2028早晨"), para(LINES[1]!)].join(""), {}, [{ index: 0, role: "h1" }, { index: 2, role: "h1" }]);
      expect(built.outline.map(({ title: one }) => one)).toEqual(["The Great Gatsby", "山谷早晨"]);
    });

    it("knows the printed contents whose title has a page to itself", async () => {
      const lines = ["山谷 3", "鐘聲 9", "細雨 12"];
      const stories = { name: para("目錄"), list: lines.map((line) => para(line)).join("") };
      const spec: BookSpec = { pages: 2, stories, items: [{ page: 0, box: [40, 60, 360, 540], story: "name" }, { page: 1, box: [40, 60, 360, 540], story: "list" }] };
      const { read } = await make(spec, fakePdf([[[40, 80, "目錄"]], lines.map((line, i) => [40, 80 + i * 30, line])]));
      expect(read.contents.size).toBe(4);
    });

    it.each([
      ["entries that end as sentences, with their numbers apart", ["目錄", "山谷 3", "鐘聲 9"], ["你快樂嗎？", "15", "細雨", "20"], 7],
      ["a remark under the last entry", ["目錄", "山谷 3", "鐘聲 9"], ["細雨 15", "作品依年份排列。"], 4],
      ["a chapter after a list that is not text", ["目錄"], ["1", "山谷的早晨"], 0],
      ["a chapter in numbered parts", ["目錄", "山谷 3", "鐘聲 9"], ["1", LINES[0]!, "2", LINES[1]!], 3],
    ])("tells the printed contents from %s", async (_, first, second, size) => {
      const spec: BookSpec = { pages: 2, stories: { first: first.map((line) => para(line)).join(""), second: second.map((line) => para(line)).join("") }, items: [{ page: 0, box: [40, 60, 360, 540], story: "first" }, { page: 1, box: [40, 60, 360, 540], story: "second" }] };
      const { read } = await make(spec, fakePdf([first, second].map((lines) => lines.map((line, i): [number, number, string] => [40, 80 + i * 30, line]))));
      expect(read.contents.size).toBe(size);
    });

    it("has a page begin with the text after a blank line at its head", async () => {
      const opening = `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange ParagraphBreakType="NextPage"><Br/></CharacterStyleRange></ParagraphStyleRange>${para("")}`;
      const { read } = await of([para(LINES[0]!), opening, para("一"), para(LINES[1]!)].join(""));
      expect(read.infos.map(({ text, pageBreakBefore }) => [text, pageBreakBefore]).slice(1, 3)).toEqual([["一", true], [LINES[1], false]]);
    });

    it("tells of a picture anchored alone, in the running text or in a frame of its own", async () => {
      const picture = `<Rectangle Self="r"><Properties><PathGeometry><GeometryPathType><PathPointArray>${["0 0", "0 200", "200 200", "200 0"].map((at) => `<PathPointType Anchor="${at}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties><Image><Link LinkResourceURI="file:/x/a.jpg"/></Image></Rectangle>`;
      const made = await of(para(LINES[0]!) + para(picture), { stories: { own: para(picture) }, items: [{ page: 1, box: [40, 60, 360, 540], story: "own" }] });
      expect(item(made, "picture-between-text")).toMatchObject({ message: expect.stringContaining("2 處"), detail: expect.stringMatching(/^PDF 第 \d 頁\nPDF 第 \d 頁$/) });
      expect(made.codes).not.toContain("picture-in-text");
      const twice = await of(para(LINES[0]!) + para(picture) + para(picture));
      expect(item(twice, "picture-between-text")).toMatchObject({ message: expect.stringContaining("2 處"), detail: "PDF 第 1 頁：2 處" });
    });
  });

  it("allows for typed scene breaks and for words hidden within a paragraph", async () => {
    const condition = `<Condition Self="off" Visible="false"/>`;
    const line = `<Content>晨霧籠罩</Content>${run("藏起", 'AppliedConditions="off"')}${run("山谷", "")}`;
    const made = await make(book({ body: para(line) + para("----") + para(LINES[1]!), map: condition }), fakePdf(PRINT));
    expect(made.html.join("")).toContain("晨霧籠罩山谷");
    expect(item(made, "left-out-hidden")).toMatchObject({ detail: "藏起" });
    expect(made.codes).not.toContain("conservation-failed");
  });

  it("allows for more hidden words within a paragraph than there are ways to try", async () => {
    const condition = `<Condition Self="off" Visible="false"/>`;
    const hidden = [..."甲乙丙丁戊己庚辛壬癸"];
    const line = `<Content>晨霧</Content>${hidden.map((one, i) => run(one, 'AppliedConditions="off"') + run("籠罩山谷鐘聲細雨木橋"[i]!, "")).join("")}`;
    const made = await make(book({ body: para(line) + para(LINES[1]!), map: condition }), fakePdf(PRINT));
    expect(made.html.join("")).toContain("晨霧籠罩山谷鐘聲細雨木橋");
    expect(made.codes).not.toContain("conservation-failed");
  });

  it("takes no comment in the file for text", async () => {
    const { built, codes } = await make(book({ body: para("<Content>晨霧<!-- <Content>編者</Content> > -->籠罩山谷</Content>") + para(LINES[1]!) }), fakePdf(PRINT));
    expect(built.report.filter(({ level }) => level === "red").map(({ code }) => code)).not.toContain("conservation-failed");
    expect(codes).not.toContain("conservation-failed");
  });

  it("does not take the reader's word for what the file holds", async () => {
    const { read, built } = await make(book({ stories: { outside: para("頁外的字句") }, items: [{ page: 0, box: [900, 0, 1000, 100], story: "outside" }] }), fakePdf(PRINT));
    expect((await checkIdml(read.data, built.epub, [])).report.map(({ code }) => code)).toEqual(["conservation-failed"]);
  });
});

describe("findPlace", () => {
  it("gives the start of a paragraph far off that is found by its end alone", () => {
    const [head, printedHead, tail] = ["甲乙丙丁戊己庚辛壬癸", "一二三四五六七八九十", "晨霧籠罩山谷牧人趕着羊群走過木橋"];
    const before = "前文在此";
    const page = (letters: string, number: number): PrintedPage => ({ letters, x: [], y: [], number, left: 0, top: 0 });
    const print = Array.from({ length: 12 }, (_, i) => page(i === 10 ? before + printedHead + tail : "", i + 1));
    expect(findPlace(print, head + tail, { page: 0, at: 0 })).toEqual({ page: 10, at: before.length });
  });

  it("never gives a place before the one it looks from", () => {
    const [head, tail] = ["甲乙丙丁戊己庚辛壬癸", "晨霧籠罩山谷牧人趕着"];
    const print = [{ letters: `一二三四五六七八九十${tail}`, x: [], y: [], number: 1, view: [], left: 0, top: 0 }];
    expect(findPlace(print, head + tail, { page: 0, at: 0 })).toEqual({ page: 0, at: 0 });
    // Its end is that of the paragraph before, printed too soon to be of one that begins here.
    expect(findPlace(print, head + tail, { page: 0, at: 8 })).toBeNull();
  });
});
