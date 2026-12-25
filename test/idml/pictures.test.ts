import JSZip from "jszip";
import { describe, expect, it, vi } from "vitest";
import { buildIdmlWith, type IdmlBuildResult } from "../../src/idml/build.js";
import { pageCandidates, pagesToJudge, type PageCandidates } from "../../src/idml/candidates.js";
import { titleOrnament } from "../../src/idml/headings.js";
import { judgeItems, settle } from "../../src/idml/judge.js";
import { judgedScale, numberedPage } from "../../src/idml/numbered.js";
import type { JudgedPage } from "../../src/idml/plates.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { parsePictureResponse, pictureContents } from "../../src/rules/index.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";

type Item = { id: string; kind: "picture" | "drawing" | "table" | "text"; share?: number; repeats?: number; isTaken?: boolean };
const box = { x0: 0, y0: 0, x1: 100, y1: 100 };
const pageOf = (...items: Item[]): PageCandidates => ({
  number: 1, trim: { x0: 0, y0: 0, x1: 400, y1: 600 },
  candidates: items.map((one) => ({ box, share: 0.5, repeats: 0, isTaken: false, text: "", paragraphs: [], isTitle: false, ...one })),
});
const saying = (pictures: object[], decoration: string[] = [], unsure: string[] = []): object => ({ pictures, decoration, unsure });

describe("what a model says of a page", () => {
  const items: Item[] = [{ id: "P1", kind: "picture" }, { id: "P2", kind: "drawing" }, { id: "T1", kind: "text" }];
  it.each([
    ["no reply", null],
    ["a number left out", saying([{ parts: ["P1"], kind: "photo" }])],
    ["a number said twice", saying([{ parts: ["P1"], kind: "photo" }], ["P1", "P2"])],
    ["a number that was not shown", saying([{ parts: ["P1", "P9"], kind: "photo" }], ["P2"])],
    ["words for a picture", saying([{ parts: ["P1", "T1"], kind: "photo" }], ["P2"])],
    ["a picture for words", saying([{ parts: ["P1"], kind: "photo", caption: ["P2"] }], ["P2"])],
    ["the same words twice", saying([{ parts: ["P1"], kind: "photo", caption: ["T1"], words: ["T1"] }], ["P2"])],
    ["an unknown kind", saying([{ parts: ["P1"], kind: "map" }], ["P2"])],
  ])("counts for nothing with %s", (_, reply) => {
    expect(parsePictureResponse(reply, items)).toBeNull();
    expect(settle(pageOf(...items), reply)).toEqual({ judged: [], decoration: [], unsure: [{ ids: ["P1", "P2"], reason: "no-reply" }] });
  });

  it("is settled by the numbers, less tables, ornaments and what the book has", () => {
    const page = pageOf({ id: "P1", kind: "picture" }, { id: "P2", kind: "table" }, { id: "P3", kind: "picture", share: 0.01, repeats: 5 }, { id: "P4", kind: "picture", isTaken: true }, { id: "P5", kind: "drawing" });
    const got = settle(page, saying([{ parts: ["P1"], kind: "plate" }, { parts: ["P2"], kind: "table" }, { parts: ["P3"], kind: "photo" }, { parts: ["P4"], kind: "photo" }], [], ["P5"]));
    expect(got.judged).toEqual([{ kind: "plate", parts: ["P1"], box, caption: [] }]);
    expect(got.decoration).toEqual(["P3"]);
    expect(got.unsure).toEqual([{ ids: ["P5"], reason: "unsure" }, { ids: ["P2"], reason: "table" }]);
  });

  it("is asked with numbers, places and the first words alone", () => {
    const page = pageOf({ id: "P1", kind: "picture", share: 0.01, repeats: 4 }, { id: "T1", kind: "text" });
    page.candidates[1]!.text = "甲".repeat(500);
    const [picture, text] = pictureContents(judgeItems(page)).split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(picture).toEqual({ id: "P1", kind: "picture", place: "0,0,25,17", share: 0.01, repeats: 4 });
    expect(text!.text).toBe(`${"甲".repeat(199)}…`);
  });

  it("is shown the trimmed page with a box on each item", () => {
    const page = { ...pageOf({ id: "P1", kind: "picture" }), trim: { x0: 10, y0: 20, x1: 410, y1: 620 } };
    const scale = judgedScale(page);
    const size = { width: Math.ceil(430 * scale), height: Math.ceil(650 * scale) };
    const shown = numberedPage({ ...size, data: new Uint8ClampedArray(size.width * size.height * 4).fill(255) }, page, scale);
    expect([shown.width, shown.height]).toEqual([683, 1024]);
    const colours = new Set(Array.from({ length: shown.width }, (_, x) => shown.data[(100 * shown.width + x) * 4 + 1]));
    expect(colours).toEqual(new Set([0, 255]));
  });
});

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋。", "村口的老榕樹下，孩子圍坐聽故事。", "黃昏時分，遠處傳來悠長的鐘聲。"];
const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const LARGE = [0, 0, 400, 600];

/** Text over three pages, the second opening a chapter, with pictures only the PDF has. */
async function make({ stories = {}, items = [], texts = [], images, reply, change }: {
  stories?: Record<string, string>; items?: ItemSpec[]; texts?: [number, number, string][]; images: number[][]; reply: (page: PageCandidates) => unknown; change?: (pdf: PdfSource) => void;
}): Promise<{ built: IdmlBuildResult; html: string; book: IdmlBook; pdf: PdfSource }> {
  const frame = (page: number, id: string, previous: string, next: string): ItemSpec => ({ page, id, previous, next, story: "body", box: [40, 60, 360, 540] });
  const idml = await makeIdml({
    pages: 3, styles: `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`,
    stories: { body: [para("第一章　山谷", { style: "title", size: 20 }), para(LINES[0]!), para("第二章　鐘聲", { style: "title", size: 20 }), para(LINES[1]!), para(LINES[2]!)].join(""), ...stories },
    items: [frame(0, "f1", "n", "f2"), frame(1, "f2", "f1", "f3"), frame(2, "f3", "f2", "n"), ...items],
  });
  const pdf = fakePdf([[[40, 80, "第一章　山谷"], [40, 110, LINES[0]!]], [[40, 80, "第二章　鐘聲"], [40, 110, LINES[1]!], [40, 500, LINES[2]!], ...texts], []], { images: { 2: images.map((own) => ({ box: own, size: [1600, 2400] })) } });
  change?.(pdf);
  const book = await readIdml({ idml, pdf });
  const judged: JudgedPage[] = await Promise.all(pagesToJudge(book).map(async (number) => {
    const page = await pageCandidates(book, pdf, number);
    return { page, reply: reply(page) };
  }));
  const built = await buildIdmlWith({ book, pdf, meta, judged, structure: [{ index: 0, role: "h1" }, { index: 2, role: "h1" }] }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const files = Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort();
  return { built, book, pdf, html: (await Promise.all(files.map((path) => zip.file(path)!.async("string")))).join("") };
}
const find = (built: IdmlBuildResult, code: string) => built.report.find((one) => one.code === code);
const all = (kind: string) => ({ candidates }: PageCandidates) => saying(candidates.filter((one) => one.kind !== "text").map(({ id }) => ({ parts: [id], kind })));
const idOf = ({ candidates }: PageCandidates, text: string): string => candidates.find((one) => one.kind === "text" && one.text.includes(text))!.id;

describe("the pictures a model chose", () => {
  it("stand after the title of their page, cut from under its text, which stays", async () => {
    const drawn = vi.fn();
    const { built, html } = await make({ images: [LARGE], reply: all("plate"), change: (pdf) => {
      const own = pdf.renderWithout!.bind(pdf);
      pdf.renderWithout = (number, scale, what) => (drawn(what), own(number, scale, what));
    } });
    expect(drawn).toHaveBeenCalledWith("all-but-images");
    expect(html).toMatch(/鐘聲<\/h1>.*?image_001\.jpg.*?村口的老榕樹下/s);
    for (const line of LINES) expect(html.split(line)).toHaveLength(2);
    expect(built.counts).toMatchObject({ pictures: 1, skipped: 0 });
    expect(find(built, "pictures-judged")).toMatchObject({ level: "yellow", pages: [2] });
    expect(find(built, "pdf-only-picture")).toBeUndefined();
    expect(built.report.filter(({ level }) => level === "red").map(({ code }) => code)).toEqual(["cover-missing"]);
  });

  it("stand between the lines they are printed between, with their caption", async () => {
    const { built, html } = await make({
      stories: { note: para("圖一　木橋") }, items: [{ page: 1, box: [100, 410, 300, 430], story: "note" }], texts: [[100, 422, "圖一　木橋"]], images: [[100, 200, 300, 400]],
      reply: (page) => saying([{ parts: ["P1"], kind: "photo", caption: [idOf(page, "木橋")] }]),
    });
    expect(html).toMatch(/村口的老榕樹下.*?image_001\.jpg.*?<p class="caption">圖一\u3000木橋<\/p>.*?黃昏時分/s);
    expect(html.split("圖一")).toHaveLength(2);
    expect(find(built, "conservation-failed")).toBeUndefined();
  });

  it("take the words in a diagram out of the text and into their description", async () => {
    const { built, html } = await make({
      stories: { label: para("起點") }, items: [{ page: 1, box: [180, 290, 220, 310], story: "label" }], texts: [[190, 300, "起點"]], images: [[100, 200, 300, 400]], reply: all("diagram"),
    });
    expect(html).toMatch(/image_001\.jpg" alt="起點"|alt="起點"[^>]*image_001\.jpg/);
    expect(html).not.toContain("<p>起點</p>");
    expect(find(built, "left-out-in-picture")).toMatchObject({ level: "green" });
    expect(find(built, "conservation-failed")).toBeUndefined();
  });

  it("are left out and told of where running text would be drawn with them", async () => {
    const paragraph = "這一整段文字很長，讀者要讀的是文字本身。它不是圖內的標籤，不可變成圖。";
    const inDiagram = await make({
      stories: { label: para(paragraph) }, items: [{ page: 1, box: [110, 290, 290, 310], story: "label" }], texts: [[110, 300, paragraph.slice(0, 18)]], images: [[100, 200, 300, 400]], reply: all("diagram"),
    });
    expect(inDiagram.html).toContain(paragraph);
    expect(inDiagram.built.counts.pictures).toBe(0);
    expect(find(inDiagram.built, "pictures-unsure")).toMatchObject({ pages: [2], detail: "PDF 第 2 頁：圖和文字未能分開" });

    // The text of the page is printed as outlines, which pdf.js gives no letters of.
    const drawn = vi.fn();
    const outlined = (kind: string) => make({ images: [LARGE], reply: all(kind), change: (pdf) => {
      const [page, own] = [pdf.page.bind(pdf), pdf.renderWithout!.bind(pdf)];
      pdf.renderWithout = (number, scale, what) => (drawn(what), own(number, scale, what));
      pdf.page = async (number) => {
        const read = await page(number);
        return number === 2 ? { ...read, items: read.items.slice(0, 1) } : read;
      };
    } });
    expect(find((await outlined("diagram")).built, "pictures-unsure")).toMatchObject({ pages: [2] });
    expect(drawn).not.toHaveBeenCalled();
    expect((await outlined("photo")).built.counts.pictures).toBe(1);
    expect(drawn.mock.calls).toEqual([["all-but-images"]]);

    const cannot = await make({ images: [LARGE], reply: all("plate"), change: (pdf) => void delete pdf.renderWithout });
    expect(cannot.built.counts.pictures).toBe(0);
  });

  it("tell by page of what was left out", async () => {
    const none = await make({ images: [LARGE], reply: () => null });
    expect(find(none.built, "pictures-unsure")).toMatchObject({ level: "yellow", pages: [2], detail: "PDF 第 2 頁：AI 沒有回覆或回覆無法使用" });
    expect(none.built.counts).toMatchObject({ pictures: 0, skipped: 1 });
    const decoration = await make({ images: [LARGE], reply: ({ candidates }) => saying([], candidates.filter(({ kind }) => kind !== "text").map(({ id }) => id)) });
    expect(find(decoration.built, "pictures-decoration")).toMatchObject({ level: "yellow", pages: [2], detail: "PDF 第 2 頁：約佔版面 100%" });
    const table = await make({ images: [LARGE], reply: all("table") });
    expect(find(table.built, "pictures-unsure")!.detail).toContain("表格");
    const unasked = await make({ images: [LARGE], reply: all("plate") });
    const built = await buildIdmlWith({ book: unasked.book, pdf: unasked.pdf, meta }, await nodeImageProcessor());
    expect(find(built, "pdf-only-picture")).toMatchObject({ pages: [2] });
  });
});

describe("the marks around a title", () => {
  it.each([["\\一\\", ["\\", "\\"]], ["／序章／", ["／", "／"]], ["\\二/", ["\\", "/"]], ["—— 春 ——", ["——", "——"]]])("are told from %s", (text, marks) => {
    expect(titleOrnament(text)).toEqual(marks);
  });
  it.each(["〈一〉", "「山谷」", "一", "1/2", "\\一", "—", "/是/非/", "《甲》／《乙》", "A—B"])("are none in %s", (text) => {
    expect(titleOrnament(text)).toBeNull();
  });

  it("go from the title and the contents, and are told of", async () => {
    const idml = await makeIdml({
      pages: 1, styles: `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`,
      stories: { body: para("\\一\\", { style: "title", size: 20 }) + para(LINES[0]!) }, items: [{ page: 0, story: "body", box: [40, 60, 360, 540] }],
    });
    const pdf = fakePdf([[[40, 80, "\\一\\"], [40, 110, LINES[0]!]]]);
    const built = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta, structure: [{ index: 0, role: "h1" }] }, await nodeImageProcessor());
    expect(built.outline.map(({ title }) => title)).toEqual(["一"]);
    expect(find(built, "left-out-title-ornament")).toMatchObject({ level: "green" });
    expect(find(built, "conservation-failed")).toBeUndefined();
  });
});
