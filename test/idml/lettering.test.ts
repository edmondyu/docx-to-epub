import { describe, expect, it } from "vitest";
import { widened } from "../../src/idml/capture.js";
import { isLetteringAt, letteringIn } from "../../src/idml/lettering.js";
import type { Box } from "../../src/idml/types.js";

const at = (x0: number, y0: number, width: number, height: number, parts = 1) => ({ box: { x0, y0, x1: x0 + width, y1: y0 + height }, parts });

describe("lettering drawn as shapes", () => {
  it.each([
    ["a title down the page", [at(100, 100, 31, 31), at(102, 134, 28, 30), at(100, 168, 32, 32), at(101, 203, 6, 10)], [{ x0: 100, y0: 100, x1: 132, y1: 213 }]],
    ["one across, in wide letters", [at(100, 100, 57, 33), at(180, 102, 58, 29), at(260, 100, 56, 33)], [{ x0: 100, y0: 100, x1: 316, y1: 133 }]],
    ["letters of several strokes", [at(100, 100, 10, 4), at(102, 103, 7, 9), at(114, 100, 11, 12), at(129, 101, 9, 11)], [{ x0: 100, y0: 100, x1: 138, y1: 112 }]],
    ["a line in one path", [at(100, 100, 9, 120, 40)], [{ x0: 100, y0: 100, x1: 109, y1: 220 }]],
  ])("is known in %s", (_, drawn, lines) => expect(letteringIn(drawn)).toEqual({ lines, rest: [] }));

  it.each([
    ["one mark over and over", [at(100, 100, 8, 8), at(114, 100, 8, 8), at(128, 100, 8, 8), at(142, 100, 8, 8)]],
    ["a logo", [at(100, 100, 35, 34)]],
    ["two shapes", [at(100, 100, 20, 20), at(130, 100, 18, 20)]],
    ["shapes far apart", [at(100, 100, 20, 20), at(160, 100, 18, 20), at(220, 100, 19, 20)]],
    ["a flourish in one path", [at(100, 100, 120, 9, 3)]],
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
});
