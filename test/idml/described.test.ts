import { describe, expect, it } from "vitest";
import type { PageCandidates } from "../../src/idml/candidates.js";
import type { PlacedImage } from "../../src/idml/codes.js";
import { describedItems, markItems, publisherMarks, usableDescription } from "../../src/idml/described.js";
import { finishPictures } from "../../src/idml/figures.js";
import { describedIn } from "../../src/idml/judge.js";
import { parsePictureResponse } from "../../src/rules/index.js";
import type { Box } from "../../src/idml/types.js";

type Book = Parameters<typeof describedItems>[0];
const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
/** Pages of the INDD, the first on the second of the PDF, with what is written on each. */
const bookOf = (...texts: string[]): Book => ({
  match: { offset: 1 },
  print: ["", ...texts].map((_, at) => ({ number: at + 1, left: 0, top: 0 })),
  layout: { pages: texts.map(() => ({ width: 400, height: 600 })) },
  paragraphs: texts.flatMap((text, page) => (text ? [{ page, opensPage: true, story: `s${page}`, inlines: [{ kind: "text", text }] }] : [])),
}) as unknown as Book;
const placed = (page: number, own: Box, more: Partial<PlacedImage["image"]> = {}): PlacedImage => ({ page, box: own, image: { id: `i${page}`, href: `Images/${page}-${own.x0}.jpg`, data: new Uint8Array(), mediaType: "image/jpeg", alt: "", ...more } });
const saying = (...said: [string, unknown][]) => ({ pictures: said.map(([id, description]) => ({ parts: [id], kind: "photo", caption: [], words: [], description })), decoration: [] as string[], unsure: [] as string[] });

describe("a reply with descriptions", () => {
  const items = [{ id: "P1", kind: "picture" as const }];
  it("keeps one that is text, and is no worse for one that is not", () => {
    expect(parsePictureResponse(saying(["P1", "山谷裏的羊羣"]), items)!.pictures[0]!.description).toBe("山谷裏的羊羣");
    for (const wrong of [undefined, null, 5, ["山谷"]]) {
      expect(parsePictureResponse(saying(["P1", wrong]), items)).toEqual({ pictures: [{ parts: ["P1"], kind: "photo", caption: [], words: [] }], decoration: [], unsure: [] });
    }
  });
});

describe("a description", () => {
  it.each([
    ["牧人趕着羊羣走過木橋", "zh-Hant"], ["牧人赶着羊群走过木桥", "zh-Hans"], ["羊飼いが橋を渡る", "ja"], ["A shepherd crossing a wooden bridge", "en"], ["穿 T恤的男孩站在海邊", "zh"],
  ])("can be %s in %s", (text, language) => expect(usableDescription(text, language)).toBe(text));

  it.each([
    ["圖中有兩個孩子坐在樹下。", "zh", "兩個孩子坐在樹下"], ["這是一幅手繪的山谷地圖", "zh", "手繪的山谷地圖"], ["A picture of a shepherd on a bridge.", "en", "a shepherd on a bridge"],
  ])("goes without the words that only say it is a picture: %s", (text, language, said) => expect(usableDescription(text, language)).toBe(said));

  it.each([
    ["in another language", "A shepherd crossing a bridge", "zh"], ["in the other script", "牧人赶着羊群走过木桥", "zh-Hant"], ["in the other script", "牧人趕着羊羣走過木橋", "zh-Hans"],
    ["in Chinese for an English book", "牧人趕着羊羣", "en"], ["too long", "山".repeat(41), "zh"], ["of too few words", "Wooden bridge", "en"], ["of too many", "so ".repeat(26), "en"], ["blank", " ", "zh"], ["none", undefined, "zh"], ["too short", "山", "zh"], ["the plain name", "一幅圖片", "zh"],
    ["of the boxes", "紅框內的山谷和羊羣", "zh"], ["of the numbers", "P1 是山谷和羊羣", "zh"], ["markup", "<b>山谷和羊羣</b>", "zh"],
  ])("is of no use %s", (_, text, language) => expect(usableDescription(text, language)).toBeNull());
});

describe("the descriptions of a book", () => {
  const left = box(50, 50, 180, 300);
  const book = bookOf("", "");
  it("are of the pictures that the book has, unless they may be of others too", () => {
    const own = [["P1", ["a"]], ["P2", ["b"]], ["P3", undefined], ["P4", ["c", "d"]], ["P5", ["e"]], ["P6", ["f"]], ["P7", ["g"]]] as const;
    const candidates = own.map(([id, graphics]) => ({ id, kind: "picture", box: left, share: 0.3, repeats: 0, isTaken: id !== "P2", text: "", paragraphs: [], ...(id === "P7" && { isCut: true }), ...(graphics && { graphics: [...graphics] }) })) as unknown as PageCandidates["candidates"];
    const reply = saying(["P1", "牧人趕着羊羣"], ["P2", "沒有放入的圖"], ["P3", "沒有名字的圖"], ["P4", "兩幅疊起的圖"], ["P5", undefined], ["P7", "空曠的草地"]);
    reply.unsure.push("P6");
    expect(describedIn(candidates, reply)).toEqual([["a", "牧人趕着羊羣"]]);
    expect(describedIn(candidates, null)).toEqual([]);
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
  const page = "山谷\n晨霧出版社";
  const marks = (book: Book, own: PlacedImage[], said?: string) => [...publisherMarks(book, own, new Map(said ? [[own[0]!.image.href, said]] : []), { title: "山谷：晨霧的故事", first: 1, width: 300, language: "zh-Hant" }).values()];
  it.each([page, "山谷\n出　版 —— 晨霧工作室", "山谷\n晨霧出版有限公司", "山谷\nMorning Mist Press Ltd."])("is the one small picture of a title page that names a publisher: %s", (text) => {
    expect(marks(bookOf(text, "正文"), [placed(0, small)])).toEqual(["出版社或書系標誌"]);
  });

  it("goes by a model that calls it a mark, but not by one that sees something else", () => {
    expect(marks(bookOf(page, "正文"), [placed(0, small)], "燈泡形的標誌")).toEqual(["出版社或書系標誌"]);
    expect(marks(bookOf(page, "正文"), [placed(0, small)], "戴眼鏡的女子微笑")).toEqual([]);
  });

  it.each([
    ["there is no publisher", "山谷\n某某著", [placed(0, small)]],
    ["one is only spoken of", "山谷\n作者曾任晨霧出版社編輯", [placed(0, small)]],
    ["the book is not named", "作者簡介\n晨霧出版社", [placed(0, small)]],
    ["others gave money", `${page}\n某某基金會資助`, [placed(0, small)]],
    ["it is large", page, [placed(0, box(100, 300, 300, 540))]],
    ["there are two", page, [placed(0, small), placed(0, box(250, 500, 300, 540))]],
    ["it is a code", page, [placed(0, small, { isCode: true })]],
    ["it is in the text", "山谷", [placed(1, small)]],
    ["the page is long", `${page}\n${"山".repeat(400)}`, [placed(0, small)]],
  ])("is not told where %s", (_, text, own) => expect(marks(bookOf(text, page), own)).toEqual([]));

  it("is told of by its page", () => {
    const own = [placed(0, small)];
    expect(markItems(bookOf(page), own, new Map([[own[0]!.image.href, "出版社或書系標誌"]]))).toMatchObject([{ level: "green", code: "publisher-marks", pages: [2] }]);
    expect(markItems(bookOf(page), own, new Map())).toEqual([]);
  });
});
