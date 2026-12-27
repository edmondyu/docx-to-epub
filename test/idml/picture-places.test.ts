import { describe, expect, it } from "vitest";
import { settlePictures, slotOf, type Printed } from "../../src/idml/picture-places.js";
import type { BookPara } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import type { Box, Graphic, Inline } from "../../src/idml/types.js";
import { PLAIN } from "../../src/idml/marks.js";
import { PLAIN_LOOK } from "../../src/idml/looks.js";

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
const words = (text: string): Inline => ({ kind: "text", text, marks: PLAIN });
const picture = (id: string): Inline => ({ kind: "graphic", id, ornament: null });

type Spot = [text: string, x: number, y: number, more?: Partial<BookPara>];
/** One page of paragraphs, each found where it is told to begin, and the frames they are in. */
function page(spots: Spot[], frames: Box[] = [box(40, 40, 360, 560)], { isVertical = false, columns }: { isVertical?: boolean; columns?: number } = {}): { paragraphs: BookPara[]; printed: Printed } {
  const all = spots.map(([text, x, y, more], at) => ({
    styleName: "", size: 10, bold: false, align: null, look: PLAIN_LOOK, startsPage: false, blanks: 0, table: null, story: "a", inlines: [words(text)],
    page: 0, place: Number.isNaN(x) ? null : { page: 0, at }, isPlaced: false, opensPage: at === 0, isPicture: false, isCaption: false, ...more,
  })) as unknown as BookPara[];
  const print = [{ number: 1, letters: spots.map(([text]) => text[0]).join(""), x: spots.map(([, x]) => x), y: spots.map(([, , y]) => y), left: 0, top: 0, view: [0, 0, 400, 600] }];
  return { paragraphs: all, printed: { layout: { frames: frames.map((one, i) => ({ story: i ? `f${i}` : "a", page: 0, box: one, ...(columns && { columns }) })), pages: [{}] }, print, offset: 0, isVertical, upright: new Set(isVertical ? ["a"] : []) } as unknown as Printed };
}
const pictureOf = (graphic: Graphic): BookPara => ({ ...page([["", 0, 0]]).paragraphs[0]!, inlines: [picture(graphic.id)], isPicture: true, isPlaced: true, opensPage: false, page: graphic.page });
/** The order the paragraphs and pictures come in. */
function settled({ paragraphs, printed }: ReturnType<typeof page>, pictures: Record<string, Box>, isInText = false): string {
  const known = new Map(Object.entries(pictures).map(([id, own]) => [id, { id, page: 0, pages: [0], box: own, file: "a.jpg", ...(isInText && { isInText }) } as Graphic]));
  const all = isInText ? paragraphs : [...paragraphs, ...[...known.values()].map(pictureOf)];
  return settlePictures(all, known, pictureOf, printed).map((para) => para.inlines.map((one) => (one.kind === "graphic" ? `[${one.id}]` : "")).join("") + textOf(para)).join(" ");
}

describe("what stands with a picture that goes elsewhere", () => {
  it("stays, though it has no letters", () => {
    const { paragraphs, printed } = page([["甲", 40, 60], ["＊＊＊", 40, 90], ["乙", 40, 400]]);
    paragraphs[1]!.inlines = [picture("p"), words("＊＊＊")];
    expect(settled({ paragraphs, printed }, { p: box(40, 420, 360, 540) }, true).split(" ").sort()).toEqual(["[p]", "乙", "甲", "＊＊＊"].sort());
  });

  it("does not open the page in its stead where it only goes on from the page before", () => {
    const { paragraphs, printed } = page([["前", 40, 40], ["甲", 40, 60], ["乙", 40, 400]]);
    const graphic = { id: "p", page: 1, pages: [1], box: box(40, 100, 360, 380), file: "a.jpg" } as Graphic;
    for (const para of paragraphs.slice(1)) Object.assign(para, { page: 1, place: { page: 1, at: para.place!.at - 1 } });
    const two = { ...printed, layout: { ...printed.layout, pages: [{}, {}], frames: [...printed.layout.frames, { ...printed.layout.frames[0]!, page: 1 }] }, print: [printed.print[0]!, { ...printed.print[0]!, number: 2, letters: "甲乙", x: [40, 40], y: [60, 400] }] } as unknown as Printed;
    const out = settlePictures([paragraphs[0]!, { ...pictureOf(graphic), opensPage: true }, ...paragraphs.slice(1)], new Map([["p", graphic]]), pictureOf, two);
    expect(out.map((para) => [textOf(para) || "[p]", para.opensPage])).toEqual([["前", true], ["甲", false], ["[p]", true], ["乙", false]]);
  });
});

describe("where a picture goes among the text", () => {
  const TEXT: Spot[] = [["甲", 40, 60], ["小節", 40, 300, { size: 14 }], ["乙", 40, 330]];

  it("is between the paragraphs print has it between, and not in the next section of the page", () => {
    expect(settled(page(TEXT), { p: box(40, 100, 360, 280) })).toBe("甲 [p] 小節 乙");
    expect(settled(page(TEXT), { p: box(40, 400, 360, 500) })).toBe("甲 小節 乙 [p]");
  });

  it("is after the paragraph that goes on around it, and before all that begin on the page where it stands over them", () => {
    expect(settled(page([["甲", 40, 60], ["乙", 40, 90], ["丙", 40, 400]]), { p: box(40, 150, 360, 280) })).toBe("甲 乙 [p] 丙");
    expect(settled(page([["甲", 40, 300], ["乙", 40, 400]]), { p: box(40, 60, 360, 200) })).toBe("[p] 甲 乙");
  });

  it("is with the title it begins level with, and does not part that from its text", () => {
    expect(settled(page(TEXT), { p: box(220, 290, 360, 420) })).toBe("甲 小節 乙 [p]");
  });

  it("knows a title of the size of the text by its weight", () => {
    const bold = (text: string): Spot[] => [["甲", 40, 60], [text, 40, 300, { bold: true }], ["乙", 40, 320], ["丙", 40, 500]];
    expect(settled(page(bold("小節")), { p: box(220, 300, 360, 420) })).toBe("甲 小節 乙 [p] 丙");
    expect(settled(page(bold("一句話。")), { p: box(220, 300, 360, 420) })).toBe("甲 一句話。 [p] 乙 丙");
  });

  it("is by its own column", () => {
    const columns: Spot[] = [["甲", 40, 60], ["乙", 40, 300], ["丙", 210, 60], ["丁", 210, 300]];
    expect(settled(page(columns, undefined, { columns: 2 }), { p: box(210, 100, 350, 280) })).toBe("甲 乙 丙 [p] 丁");
    expect(settled(page(columns, undefined, { columns: 2 }), { p: box(40, 100, 180, 280) })).toBe("甲 [p] 乙 丙 丁");
  });

  it("goes by lines read from the right where they are upright", () => {
    const upright: Spot[] = [["甲", 340, 50], ["乙", 240, 50], ["丙", 100, 50]];
    expect(settled(page(upright, undefined, { isVertical: true }), { p: box(120, 300, 200, 500) })).toBe("甲 乙 [p] 丙");
    expect(settled(page(upright, [box(40, 300, 360, 560)], { isVertical: true }), { p: box(60, 50, 340, 280) })).toBe("[p] 甲 乙 丙");
  });

  it("is read after all that begins over it where the lines are upright, unless the last goes on over the page or leads to it", () => {
    const upright = (last: string): Spot[] => [["甲", 340, 50], ["乙", 240, 50], [last, 100, 50]];
    const p = box(60, 300, 260, 500);
    expect(settled(page(upright("丙"), undefined, { isVertical: true }), { p })).toBe("甲 乙 丙 [p]");
    expect(settled(page(upright("丙："), undefined, { isVertical: true }), { p })).toBe("甲 乙 [p] 丙：");
    const over = page(upright("丙丁戊己"), undefined, { isVertical: true });
    over.printed.print.push({ ...over.printed.print[0]!, number: 2, letters: "甲子丁戊己", x: [], y: [] });
    expect(settled(over, { p })).toBe("甲 乙 [p] 丙丁戊己");
  });

  it("is read before the first that begins under it where the lines are upright", () => {
    const upright: Spot[] = [["甲", 340, 300], ["乙", 240, 300], ["丙", 100, 300]];
    expect(settled(page(upright, undefined, { isVertical: true }), { p: box(60, 50, 260, 280) })).toBe("甲 [p] 乙 丙");
  });

  it("goes by lines across the page on one that is so in a book of upright ones", () => {
    const { paragraphs, printed } = page([["甲", 40, 60], ["乙", 40, 90], ["丙", 40, 400]]);
    expect(settled({ paragraphs, printed: { ...printed, isVertical: true } }, { p: box(200, 150, 300, 280) })).toBe("甲 乙 [p] 丙");
  });

  it("is under a title that is found nowhere in print, by its frame", () => {
    const title: Spot = ["章", NaN, NaN, { story: "f1", isPlaced: true, size: 18 }];
    expect(settled(page([title], [box(0, 0, 1, 1), box(150, 80, 250, 110)]), { p: box(40, 200, 360, 500) })).toBe("章 [p]");
  });

  it("is under a title that stands on the empty frame of the text", () => {
    const title: Spot = ["章", 150, 100, { story: "f1", isPlaced: true, size: 18 }];
    const upright: Spot = ["章", 150, 100, { story: "a", isPlaced: true, size: 18 }];
    expect(settled(page([title], [box(40, 40, 360, 560), box(150, 80, 200, 110)]), { p: box(40, 200, 360, 500) })).toBe("章 [p]");
    const { paragraphs, printed } = page([upright], [box(140, 80, 170, 300)], { isVertical: true });
    (printed.layout.frames as unknown[]).push({ story: "f9", page: 0, box: box(40, 40, 360, 560) });
    expect(settled({ paragraphs, printed }, { p: box(40, 400, 360, 500) })).toBe("章 [p]");
  });

  it("keeps two in the order they are read in, each with its caption", () => {
    const { paragraphs, printed } = page([["甲", 40, 60], ["乙", 40, 500]]);
    const known = new Map([["p", box(40, 300, 200, 400)], ["q", box(40, 100, 200, 200)]].map(([id, own]) => [id as string, { id, page: 0, pages: [0], box: own } as Graphic]));
    const caption = (text: string): BookPara => ({ ...page([[text, 0, 0]]).paragraphs[0]!, isCaption: true, opensPage: false });
    const all = [...paragraphs, pictureOf(known.get("p")!), caption("說 p"), pictureOf(known.get("q")!), caption("說 q")];
    const out = settlePictures(all, known, pictureOf, printed);
    expect(out.map((para) => (para.isPicture ? "圖" : textOf(para))).join(" ")).toBe("甲 圖 說 q 圖 說 p 乙");
  });

  it("is where it is printed and not where it is anchored, unless that is the same", () => {
    const anchored = (at: number): Spot[] => TEXT.map((one, i) => (i === at ? [one[0], one[1], one[2], { ...one[3], inlines: [picture("p"), words(one[0])] }] : one) as Spot);
    expect(settled(page(anchored(0)), { p: box(40, 400, 360, 500) }, true)).toBe("甲 小節 乙 [p]");
    expect(settled(page(anchored(1)), { p: box(40, 100, 360, 280) }, true)).toBe("甲 [p]小節 乙");
  });

  it("leaves one that no text of its page tells of", () => {
    const { paragraphs, printed } = page([["甲", 40, 60]]);
    expect(slotOf(box(0, 0, 100, 100), 1, paragraphs, printed)).toBeNull();
  });
});
