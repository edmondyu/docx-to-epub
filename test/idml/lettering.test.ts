import { describe, expect, it } from "vitest";
import { drawingIn, pictureIn, widened } from "../../src/idml/capture.js";
import { isLetteringAt, letteringIn } from "../../src/idml/lettering.js";
import type { IdmlBook } from "../../src/idml/read.js";
import type { Box } from "../../src/idml/types.js";
import { sortLeftovers, type Leftovers } from "../../src/idml/untold.js";

const at = (x0: number, y0: number, width: number, height: number, parts = 1) => ({ box: { x0, y0, x1: x0 + width, y1: y0 + height }, parts });

describe("lettering drawn as shapes", () => {
  it.each([
    ["a title down the page", [at(100, 100, 31, 31), at(102, 134, 28, 30), at(100, 168, 32, 32), at(101, 203, 6, 10)], [{ x0: 100, y0: 100, x1: 132, y1: 213 }]],
    ["one across, in wide letters", [at(100, 100, 57, 33), at(180, 102, 58, 29), at(260, 100, 56, 33)], [{ x0: 100, y0: 100, x1: 316, y1: 133 }]],
    ["letters of several strokes", [at(100, 100, 10, 4), at(102, 103, 7, 9), at(114, 100, 11, 12), at(129, 101, 9, 11)], [{ x0: 100, y0: 100, x1: 138, y1: 112 }]],
    ["kerned capitals", [at(100, 100, 18, 20), at(120, 100, 17, 20), at(136, 100, 20, 20), at(154, 100, 20, 20), at(176, 100, 14, 20)], [{ x0: 100, y0: 100, x1: 190, y1: 120 }]],
    ["letters some of which are straight strokes", [at(100, 100, 12, 20, 0), at(116, 100, 14, 20), at(134, 100, 4, 20, 0)], [{ x0: 100, y0: 100, x1: 138, y1: 120 }]],
    ["a line in one path with a sign after it", [at(100, 100, 85, 13, 20), at(186, 101, 8, 11, 2)], [{ x0: 100, y0: 100, x1: 194, y1: 113 }]],
    ["a line in one path", [at(100, 100, 9, 120, 40)], [{ x0: 100, y0: 100, x1: 109, y1: 220 }]],
  ])("is known in %s", (_, drawn, lines) => {
    const found = letteringIn(drawn);
    expect([found.lines.map(({ box }) => box), found.rest]).toEqual([lines, []]);
  });

  it.each([
    ["one mark over and over", [at(100, 100, 8, 8), at(114, 100, 8, 8), at(128, 100, 8, 8), at(142, 100, 8, 8)]],
    ["a dotted line between two corners of a frame", [at(43, 74, 12, 12, 6), at(60, 74, 306, 1, 103), at(371, 74, 12, 12, 6)]],
    ["a logo", [at(100, 100, 35, 34)]],
    ["two shapes", [at(100, 100, 20, 20), at(130, 100, 18, 20)]],
    ["shapes far apart", [at(100, 100, 20, 20), at(160, 100, 18, 20), at(220, 100, 19, 20)]],
    ["a flourish in one path", [at(100, 100, 120, 9, 3)]],
    ["the boxes of a table", [at(100, 100, 30, 20, 0), at(131, 100, 20, 20, 0), at(152, 100, 25, 20, 0)]],
    ["a page with too many shapes to be words", Array.from({ length: 4001 }, (_, i) => at(100 + (i % 80) * 12, 100 + Math.floor(i / 80) * 20, 7 + (i % 3), 10))],
    ["dust", [at(100, 100, 2, 2), at(103, 100, 1, 2), at(105, 100, 2, 1)]],
  ])("is not seen in %s", (_, drawn) => expect(letteringIn(drawn)).toEqual({ lines: [], rest: drawn }));

  it("takes up a box it fills, not one it stands in", () => {
    const line = { x0: 100, y0: 100, x1: 200, y1: 110 };
    expect(isLetteringAt({ x0: 98, y0: 98, x1: 202, y1: 112 }, [line])).toBe(true);
    expect(isLetteringAt({ x0: 0, y0: 0, x1: 300, y1: 300 }, [line])).toBe(false);
  });
});

describe("the paper around a drawing", () => {
  /** A page of 100 by 100 pixels, one to the point, with boxes of black on `ground`. */
  const pageOf = (boxes: number[][], ground = 255) => {
    const data = new Uint8ClampedArray(100 * 100 * 4).fill(255);
    for (let i = 0; i < data.length; i += 4) data.fill(ground, i, i + 3);
    for (const [x0, y0, x1, y1] of boxes) for (let y = y0!; y < y1!; y += 1) data.fill(0, (y * 100 + x0!) * 4, (y * 100 + x1!) * 4);
    return { data, width: 100, height: 100 };
  };
  const box: Box = { x0: 40, y0: 40, x1: 60, y1: 60 };
  const most: Box = { x0: 0, y0: 0, x1: 100, y1: 100 };
  it("is four points wide on each side", () => expect(widened(pageOf([[40, 40, 60, 60]]), box, most, 1)).toEqual({ x0: 36, y0: 36, x1: 64, y1: 64 }));
  it("begins past the line the box runs through", () => expect(widened(pageOf([[39, 39, 61, 61]]), box, most, 1)).toEqual({ x0: 35, y0: 35, x1: 65, y1: 65 }));
  it("ends before what is printed beside it", () => expect(widened(pageOf([[40, 40, 60, 60], [63, 40, 70, 60], [40, 30, 60, 38]]), box, most, 1)).toEqual({ x0: 36, y0: 39, x1: 62, y1: 64 }));
  it("is none where something goes on from it", () => expect(widened(pageOf([[40, 40, 90, 60]]), box, most, 1)).toEqual({ x0: 36, y0: 36, x1: 60, y1: 64 }));
  it("does not leave the page", () => expect(widened(pageOf([[40, 40, 60, 60]]), box, { x0: 38, y0: 40, x1: 100, y1: 100 }, 1)).toEqual({ x0: 38, y0: 40, x1: 64, y1: 64 }));
  it("is of the colour of its ground", () => expect(widened(pageOf([[40, 40, 60, 60]], 230), box, most, 1, [230, 230, 230])).toEqual({ x0: 36, y0: 36, x1: 64, y1: 64 }));
  it("does not hide that there is nothing but one colour, nor look for ever beside the page", () => {
    expect(drawingIn(pageOf([[40, 40, 60, 60]]), box, most, 1)).toMatchObject({ width: 20, height: 20 });
    expect(drawingIn(pageOf([[40, 40, 59, 60], [59, 50, 60, 60]]), box, most, 1)).toMatchObject({ width: 28, height: 28 });
    // A coloured page is not cut down to what is on it, though the colour goes on past its edge.
    expect(drawingIn(pageOf([[45, 45, 55, 55]], 60), { x0: 10, y0: 10, x1: 90, y1: 90 }, { x0: 10, y0: 10, x1: 90, y1: 90 }, 1)).toMatchObject({ width: 80, height: 80 });
    // An old map on paper of its own ends where that does.
    const map = (page: Raster): Raster => { for (let y = 40; y < 60; y += 1) for (let x = 40; x < 60; x += 1) if (page.data[(y * page.width + x) * 4] === 255) page.data.set([239, 237, 225], (y * page.width + x) * 4); return page; };
    expect(drawingIn(map(pageOf([[45, 45, 52, 47]])), box, most, 1)).toMatchObject({ width: 20, height: 20 });
    // A dark line around a pale one is whole, and has paper around.
    expect(drawingIn(map(pageOf([[40, 40, 60, 41], [40, 59, 60, 60], ...Array.from({ length: 18 }, (_, i) => [[40, 41 + i, 41, 42 + i], [59, 41 + i, 60, 42 + i]]).flat()])), box, most, 1)).toMatchObject({ width: 28, height: 28 });
    expect(drawingIn(pageOf([]), { x0: -30, y0: 40, x1: -4, y1: 60 }, most, 1)).toMatchObject({ width: 0 });
  });
  it("is around a chart whose frame leaves none, but not around a photograph, nor over what is beside it", () => {
    // Letters at the ends of four sides, as the names of axes are.
    const chart = [[40, 48, 42, 52], [58, 48, 60, 52], [48, 40, 52, 42], [48, 58, 52, 60]];
    expect(pictureIn(pageOf(chart), box, most, 1)).toMatchObject({ width: 28, height: 28 });
    expect(pictureIn(pageOf([...chart, [62, 40, 70, 60]]), box, most, 1)).toMatchObject({ width: 25, height: 28 });
    // No line of the page comes with it, nor stands where the paper around it would.
    const [line, beside] = [{ x0: 32, y0: 0, x1: 34, y1: 100 }, { x0: 38, y0: 0, x1: 39, y1: 100 }];
    expect(pictureIn(pageOf([...chart, [32, 0, 34, 100]]), box, most, 1, [line])).toMatchObject({ width: 28, height: 28 });
    expect(pictureIn(pageOf([...chart, [38, 0, 39, 100]]), box, most, 1, [beside])).toMatchObject({ width: 25, height: 28 });
    expect(drawingIn(pageOf([...chart, [38, 0, 39, 100]]), box, most, 1, [beside])).toMatchObject({ width: 25, height: 28 });
    // One with a pale sky ends in little on that side alone.
    expect(pictureIn(pageOf([[40, 45, 60, 60], [48, 40, 52, 45]]), box, most, 1)).toMatchObject({ width: 20, height: 20 });
  });
});

describe("what is left of the pages", () => {
  const pageWith = (number: number, own: Partial<Leftovers>): Leftovers => ({ number, left: 10, top: 20, area: 240000, bare: [], lettered: [], images: [], plain: [], said: [], isStray: () => true, hasLetters: () => false, ...own });
  const pagesOf = async (own: Partial<Leftovers>[]) => {
    const { lettering, slight, ornaments } = await sortLeftovers(own.map((one, i) => pageWith(i + 1, one)));
    return [lettering, slight, ornaments].map((marks) => [...new Set(marks.map(({ number }) => number))].sort());
  };
  const [first, last] = [at(100, 100, 30, 31), at(180, 100, 29, 31)];
  it("tells titles that differ in one letter alone from a running head", async () => {
    expect(await pagesOf([12, 20, 26].map((height) => ({ bare: [first, at(140, 100, 31, height), last] })))).toEqual([[1, 2, 3], [], []]);
    expect(await pagesOf([12, 12, 12].map((height) => ({ bare: [first, at(140, 100, 31, height), last] })))).toEqual([[], [], [1, 2, 3]]);
  });
  it("knows an ornament of every page by its place, whatever is drawn beside it", async () => {
    expect(await pagesOf([4, 6, 11].map((width) => ({ bare: [at(200, 500, 30, 30), at(235, 510, width, 9)] })))).toEqual([[], [], [1, 2, 3]]);
  });
  it("tells at the least of a shape among words the book has", async () => {
    const said = [{ x0: 0, y0: 0, x1: 400, y1: 600 }];
    expect(await pagesOf([{ said, bare: [at(100, 100, 40, 41)] }])).toEqual([[], [], [1]]);
    expect(await pagesOf([{ said, bare: [first, at(140, 100, 31, 26), last] }])).toEqual([[], [], []]);
  });
  it("is told by where it is on the page of the PDF", async () => {
    expect((await sortLeftovers([pageWith(1, { bare: [at(100, 100, 40, 40)] })])).slight).toEqual([{ number: 1, box: { x0: 110, y0: 120, x1: 150, y1: 160 } }]);
  });
});
