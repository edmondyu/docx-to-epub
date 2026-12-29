import { describe, expect, it } from "vitest";
import type { IdmlBook } from "../../src/idml/read.js";
import { onSpread, scatteredItems } from "../../src/idml/scattered.js";
import type { Box, Graphic } from "../../src/idml/types.js";

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
const [WIDTH, HEIGHT] = [400, 600];
const graphic = (id: string, page: number, own: Box, pages = [page]): Graphic => ({ id, page, pages, box: own }) as Graphic;

/** A spread of two pages, the 11th and the 12th of the PDF, with these words each in a frame of its own on the first. */
function make(words: string[], more: object = {}): IdmlBook {
  return {
    match: { offset: 0 },
    print: [11, 12].map((number) => ({ number, left: 0, top: 0 })),
    layout: {
      pages: [0, 1].map((page) => ({ spread: 0, left: page * WIDTH, top: 0, width: WIDTH, height: HEIGHT })),
      frames: words.map((_, i) => ({ story: `s${i}`, page: 0, box: box(150, 120 + 20 * i, 190, 130 + 20 * i) })),
    },
    paragraphs: words.map((text, i) => ({ story: `s${i}`, page: 0, isPlaced: true, isCaption: false, table: null, inlines: [{ kind: "text", text }], ...more })),
  } as unknown as IdmlBook;
}
const NAMES = ["碼頭", "街市", "車站"];
const LEFT = graphic("a", 0, box(100, 100, 400, 500));
const RIGHT = graphic("b", 1, box(0, 100, 300, 500));
const [IN_LEFT, IN_RIGHT] = [{ number: 11, box: LEFT.box }, { number: 12, box: RIGHT.box }];
const NONE = new Set<number>();
const codes = (...args: Parameters<typeof scatteredItems>): string[] => scatteredItems(...args).report.map(({ code }) => code);

describe("the names on a picture that are in the text", () => {
  it("are told of by their page, with whether the picture is in the book", () => {
    const [left] = scatteredItems(make(NAMES), [LEFT], [], NONE, false).report;
    expect(left).toMatchObject({ level: "yellow", code: "labels-in-text", pages: [11], detail: "PDF 第 11 頁：3 個標籤，圖沒有放入或不完整（碼頭、街市、車站）" });
    expect(left!.message).not.toContain("讓 AI 判斷");
    expect(scatteredItems(make(NAMES), [LEFT], [IN_LEFT], NONE, false).report[0]!.detail).toContain("圖已放入");
    expect(scatteredItems(make(NAMES), [LEFT], [], NONE, true).report[0]!.message).toContain("讓 AI 判斷");
  });

  it("are told of though there is but one, where the picture is not in the book, unless that is the ground of its page", () => {
    expect(codes(make(["碼頭"]), [LEFT], [], NONE, false)).toEqual(["labels-in-text"]);
    expect(codes(make(["碼頭"]), [LEFT], [IN_LEFT], NONE, false)).toEqual([]);
    // What is known to be no picture is not looked for, but many names are of one all the same.
    expect(codes(make(["碼頭"]), [LEFT], [], NONE, false, new Set([11]))).toEqual([]);
    expect(codes(make(NAMES), [LEFT], [], NONE, false, new Set([11]))).toEqual(["labels-in-text"]);
    const ground = graphic("g", 0, box(0, 0, 400, 600));
    expect(codes(make(["碼頭"]), [ground], [], NONE, false)).toEqual([]);
    expect(codes(make(NAMES), [ground], [], NONE, false)).toEqual(["labels-in-text"]);
  });

  it("are not told of where they are few in a picture of the book, seen in the picture, of something else, or no names", () => {
    expect(codes(make(NAMES.slice(1)), [LEFT], [IN_LEFT], NONE, false)).toEqual([]);
    expect(codes(make(NAMES), [LEFT], [], new Set([0, 1, 2]), false)).toEqual([]);
    expect(codes(make(NAMES, { isCaption: true }), [LEFT], [], NONE, false)).toEqual([]);
    expect(codes(make(NAMES, { isPlaced: false }), [LEFT], [], NONE, false)).toEqual([]);
    expect(codes(make(NAMES.map((name) => `${name}在這裏。`)), [LEFT], [], NONE, false)).toEqual([]);
    expect(codes(make(NAMES), [graphic("c", 0, box(200, 300, 400, 500))], [], NONE, false)).toEqual([]);
  });
});

describe("a picture over two pages", () => {
  it("is told of where one half alone is in the book, as two files or one", () => {
    expect(scatteredItems(make([]), [LEFT, RIGHT], [IN_RIGHT], NONE, false).report).toMatchObject([{ code: "pictures-halved", pages: [11, 12], detail: "PDF 第 12 頁的圖已放入，PDF 第 11 頁的另一半沒有放入" }]);
    expect(codes(make([]), [graphic("a", 0, box(100, 100, 700, 500), [0, 1])], [IN_LEFT], NONE, false)).toEqual(["pictures-halved"]);
  });

  it("is not where both or neither are, or they are two pictures", () => {
    expect(codes(make([]), [LEFT, RIGHT], [IN_LEFT, IN_RIGHT], NONE, false)).toEqual([]);
    expect(codes(make([]), [LEFT, RIGHT], [], NONE, false)).toEqual([]);
    expect(codes(make([]), [LEFT, graphic("b", 1, box(0, 150, 300, 500))], [IN_LEFT], NONE, false)).toEqual([]);
    expect(codes(make([]), [LEFT, graphic("b", 1, box(40, 100, 300, 500))], [IN_LEFT], NONE, false)).toEqual([]);
  });

  it("is on both its pages where it was put together and is known by the first", () => {
    expect(onSpread(make([]), { page: 0, box: box(100, 100, 700, 500) })).toEqual([{ number: 11, box: LEFT.box }, { number: 12, box: RIGHT.box }]);
  });
});
