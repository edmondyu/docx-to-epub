import { describe, expect, it } from "vitest";
import type { PageCandidates } from "../../src/idml/candidates.js";
import type { PlacedImage } from "../../src/idml/codes.js";
import { describedItems, descriptionsOf, publisherMarks, usableDescription } from "../../src/idml/described.js";
import { finishPictures } from "../../src/idml/figures.js";
import { parsePictureResponse } from "../../src/rules/index.js";
import type { Box } from "../../src/idml/types.js";

type Book = Parameters<typeof descriptionsOf>[0];
const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
const trim = box(0, 0, 400, 600);
/** Pages of the INDD, the first on the second of the PDF, with what is written on each. */
const bookOf = (...texts: string[]): Book => ({
  match: { offset: 1 },
  print: ["", ...texts].map((_, at) => ({ number: at + 1, left: 0, top: 0 })),
  layout: { pages: texts.map(() => ({ width: 400, height: 600 })) },
  paragraphs: texts.flatMap((text, page) => (text ? [{ page, opensPage: true, story: `s${page}`, inlines: [{ kind: "text", text }] }] : [])),
}) as unknown as Book;
const placed = (page: number, own: Box, more: Partial<PlacedImage["image"]> = {}): PlacedImage => ({ page, box: own, image: { id: `i${page}`, href: `Images/${page}-${own.x0}.jpg`, data: new Uint8Array(), mediaType: "image/jpeg", alt: "", ...more } });
const page = (number: number, ...boxes: Box[]): PageCandidates => ({ number, trim, candidates: boxes.map((own, i) => ({ id: `P${i + 1}`, kind: "picture", box: own, share: 0.3, repeats: 0, isTaken: true, text: "", paragraphs: [] })) });
const saying = (...said: [string, unknown][]) => ({ pictures: said.map(([id, description]) => ({ parts: [id], kind: "photo", caption: [], words: [], description })), decoration: [], unsure: [] });

describe("a reply with descriptions", () => {
  const items = [{ id: "P1", kind: "picture" as const }];
  it("keeps one that is text, and is no worse for one that is not", () => {
    expect(parsePictureResponse(saying(["P1", " 山谷裏的羊羣 "]), items)!.pictures[0]!.description).toBe("山谷裏的羊羣");
    for (const wrong of [undefined, null, 5, "", " ", ["山谷"], "山".repeat(500)]) {
      expect(parsePictureResponse(saying(["P1", wrong]), items)).toEqual({ pictures: [{ parts: ["P1"], kind: "photo", caption: [], words: [] }], decoration: [], unsure: [] });
    }
  });
});

describe("a description", () => {
  it.each([
    ["牧人趕着羊羣走過木橋", "zh-Hant"], ["牧人赶着羊群走过木桥", "zh-Hans"], ["羊飼いが橋を渡る", "ja"], ["A shepherd crossing a wooden bridge", "en"], ["穿 T恤的男孩站在海邊", "zh"],
  ])("can be %s in %s", (text, language) => expect(usableDescription(text, language)).toBe(text));

  it.each([
    ["in another language", "A shepherd crossing a bridge", "zh"], ["in the other script", "牧人赶着羊群走过木桥", "zh-Hant"], ["in the other script", "牧人趕着羊羣走過木橋", "zh-Hans"],
    ["in Chinese for an English book", "牧人趕着羊羣", "en"], ["too long", "山".repeat(41), "zh"], ["too short", "山", "zh"], ["the plain name", "一幅圖片", "zh"],
    ["of the boxes", "紅框內的山谷和羊羣", "zh"], ["of the numbers", "P1 是山谷和羊羣", "zh"], ["markup", "<b>山谷和羊羣</b>", "zh"],
  ])("is of no use %s", (_, text, language) => expect(usableDescription(text, language)).toBeNull());
});

describe("the descriptions of a book", () => {
  const [left, right] = [box(50, 50, 180, 300), box(220, 50, 350, 300)];
  const book = bookOf("", "");
  it("go to the pictures in the same place, those the book has among them", () => {
    const own = [placed(0, left), placed(0, right), placed(1, left)];
    const judged = [{ page: page(2, left, box(222, 52, 350, 300)), reply: saying(["P1", "牧人趕着羊羣"], ["P2", "孩子坐在樹下"]) }];
    expect([...descriptionsOf(book, own, judged, "zh")]).toEqual([["Images/0-50.jpg", "牧人趕着羊羣"], ["Images/0-220.jpg", "孩子坐在樹下"]]);
  });

  it("are not of a picture elsewhere, nor of one of two in one place, nor there without a reply", () => {
    expect(descriptionsOf(book, [placed(0, right)], [{ page: page(2, left), reply: saying(["P1", "牧人趕着羊羣"]) }], "zh").size).toBe(0);
    expect(descriptionsOf(book, [placed(0, left), placed(0, box(51, 50, 180, 300))], [{ page: page(2, left), reply: saying(["P1", "牧人趕着羊羣"]) }], "zh").size).toBe(0);
    expect(descriptionsOf(book, [placed(0, left)], [{ page: page(2, left), reply: null }], "zh").size).toBe(0);
  });

  it("are told of with their pages and words", () => {
    expect(describedItems(book, [placed(0, left), placed(1, left)], new Map([["Images/1-50.jpg", "牧人趕着羊羣"]]))).toMatchObject([{ level: "yellow", code: "pictures-described", detail: "PDF 第 3 頁：牧人趕着羊羣", pages: [3] }]);
    expect(describedItems(book, [placed(0, left)], new Map())).toEqual([]);
  });

  it("stand only where nothing of the book says what a picture is", () => {
    const image = (name: string, alt = ""): string => `<p class="align-center"><img class="fit" src="../Images/${name}.jpg" alt="${alt}"/></p>`;
    const own = { parts: [image("a"), image("b", "書內的字"), image("c"), image("d")] } as Parameters<typeof finishPictures>[0];
    const described = new Map(["a", "b", "c"].map((name) => [`Images/${name}.jpg`, `"${name}" & 山谷`]));
    expect(finishPictures(own, new Map(), "圖片", new Map([["Images/c.jpg", "二維碼"]]), described)).toEqual(["Images/a.jpg", "Images/d.jpg"]);
    expect(own.parts.map((part) => /alt="([^"]*)"/.exec(part)![1])).toEqual(["&quot;a&quot; &amp; 山谷", "書內的字", "二維碼", "圖片"]);
  });
});

describe("the mark of a publisher", () => {
  const small = box(150, 500, 210, 540);
  const marks = (book: Book, own: PlacedImage[], first = 1) => [...publisherMarks(book, own, { first, width: 300, language: "zh-Hant" }).values()];
  it("is the one small picture of a title page that names a publisher", () => {
    expect(marks(bookOf("山谷\n晨霧出版社", "正文"), [placed(0, small)])).toEqual(["出版社標誌"]);
  });

  it.each([
    ["there is no publisher", bookOf("山谷\n某某著", "正文"), [placed(0, small)]],
    ["it is large", bookOf("山谷\n晨霧出版社", "正文"), [placed(0, box(100, 300, 300, 540))]],
    ["there are two", bookOf("山谷\n晨霧出版社", "正文"), [placed(0, small), placed(0, box(250, 500, 300, 540))]],
    ["it is a code", bookOf("山谷\n晨霧出版社", "正文"), [placed(0, small, { isCode: true })]],
    ["it is in the text", bookOf("山谷", "他在晨霧出版社工作"), [placed(1, small)]],
    ["the page is long", bookOf(`晨霧出版社${"山".repeat(400)}`, "正文"), [placed(0, small)]],
  ])("is not told where %s", (_, book, own) => expect(marks(book, own)).toEqual([]));
});
