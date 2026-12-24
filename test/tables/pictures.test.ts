import { describe, expect, it } from "vitest";
import { pdfPictures } from "../../src/tables/pictures.js";

const NAMES = [
  "save", "restore", "transform", "paintFormXObjectBegin", "paintFormXObjectEnd", "beginGroup", "endGroup", "constructPath", "fill", "endPath",
  "paintImageXObject", "paintImageXObjectRepeat", "paintInlineImageXObjectGroup", "paintImageMaskXObjectGroup",
] as const;
const OPS = Object.fromEntries(NAMES.map((name, i) => [name, i + 1]));
const read = (...steps: [(typeof NAMES)[number], ...unknown[]][]) => pdfPictures({ fnArray: steps.map(([name]) => OPS[name]!), argsArray: steps.map(([, ...args]) => args) }, OPS);

describe("pdfPictures", () => {
  it("places images by all the transforms around them", () => {
    expect(
      read(
        ["save"], ["transform", 0.5, 0, 0, 0.5, 10, 20],
        ["paintFormXObjectBegin", [1, 0, 0, 1, 100, 0], null], ["transform", 40, 0, 0, 60, 0, 0], ["paintImageXObject", "a", 4, 6], ["paintFormXObjectEnd"],
        ["beginGroup", { matrix: [2, 0, 0, 2, 0, 0] }], ["transform", 0, 10, -20, 0, 0, 0], ["paintImageXObject", "b", 4, 6], ["endGroup"],
        ["restore"], ["transform", 30, 0, 0, 30, 5, 5], ["paintImageXObject", "c", 4, 6],
      ).images,
    ).toEqual([[60, 20, 80, 50], [-10, 20, 10, 30], [5, 5, 35, 35]]);
  });

  it("reads images painted many at a time", () => {
    expect(read(["paintImageXObjectRepeat", "a", 10, 20, [0, 0, 50, 60]]).images).toEqual([[0, 0, 10, 20], [50, 60, 60, 80]]);
    const groups = [{ transform: [10, 0, 0, -20, 0, 20] }];
    expect(read(["paintInlineImageXObjectGroup", {}, groups], ["paintImageMaskXObjectGroup", groups]).images).toEqual([[0, 0, 10, 20], [0, 0, 10, 20]]);
  });

  it("tells drawings from the lines and fills of a table, and from what only clips", () => {
    const box = [0, 0, 20, 30];
    const path = (painted: "fill" | "endPath", ...steps: number[]) => read(["constructPath", OPS[painted], [Float32Array.from(steps)], box]).drawings;
    expect(path("fill", 0, 0, 0, 1, 20, 0, 1, 20, 30, 1, 0, 30, 4)).toEqual([]);
    expect(path("fill", 0, 0, 0, 1, 20, 30)).toEqual([box]);
    expect(path("fill", 0, 0, 0, 1, 20, 0, 1, 20, 30, 4)).toEqual([box]);
    expect(path("fill", 0, 0, 0, 2, 5, 5, 10, 10, 20, 30, 4)).toEqual([box]);
    expect(path("endPath", 0, 0, 0, 2, 5, 5, 10, 10, 20, 30, 4)).toEqual([]);
  });
});
