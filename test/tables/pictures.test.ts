import { describe, expect, it } from "vitest";
import { pdfPictures, throughLetters } from "../../src/tables/pictures.js";

const NAMES = [
  "save", "restore", "transform", "paintFormXObjectBegin", "paintFormXObjectEnd", "beginGroup", "endGroup", "constructPath", "fill", "endPath", "clip",
  "paintImageXObject", "paintImageXObjectRepeat", "paintInlineImageXObjectGroup", "paintImageMaskXObjectGroup",
  "showText", "setFillColorN", "setFillRGBColor", "setStrokeColorN", "shadingFill", "setTextRenderingMode", "beginText", "endText",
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

  it("leaves out what is drawn beyond the shape it is pasted into", () => {
    const curve = [0, 0, 0, 2, 1, 1, 2, 2, 3, 0, 4];
    const drawn = (x: number) => ["constructPath", OPS.fill, [curve], [x, 0, x + 3, 2]] as [(typeof NAMES)[number], ...unknown[]];
    const frame = ["constructPath", OPS.endPath, [[0, 0, 0, 1, 9, 9]], [0, 0, 9, 9]] as [(typeof NAMES)[number], ...unknown[]];
    expect(read(["save"], ["clip"], frame, drawn(2), drawn(20), ["restore"], drawn(30)).drawings).toEqual([[2, 0, 5, 2], [30, 0, 33, 2]]);
    // Nothing shows within two that do not meet.
    expect(read(["clip"], frame, ["transform", [1, 0, 0, 1, 50, 0]], ["clip"], frame, ["transform", [1, 0, 0, 1, -50, 0]], ["paintImageXObject", ["i", 9, 9]]).images).toEqual([]);
    expect(read(["paintFormXObjectBegin", null, [0, 0, 9, 9]], drawn(20), ["paintFormXObjectEnd"], drawn(20)).drawings).toEqual([[20, 0, 23, 2]]);
  });

  it("tells of as much as shows of what a shape cuts, and where all of an image would be", () => {
    const line = (box: number[], path: number[]) => ["constructPath", OPS.fill, [path], box] as [(typeof NAMES)[number], ...unknown[]];
    const cut = read(
      ["paintFormXObjectBegin", null, [0, 0, 9, 9]],
      line([5, 5, 25, 25], [0, 5, 5, 1, 25, 25]), line([5, 5, 25, 5], [0, 5, 5, 1, 25, 5]),
      ["transform", 100, 0, 0, 50, 0, 0], ["paintImageXObject", "a", 400, 200], ["paintFormXObjectEnd"],
    );
    expect(cut).toMatchObject({ drawings: [[5, 5, 9, 9]], rules: [[5, 5, 9, 5]], images: [[0, 0, 9, 9]], wholes: [[0, 0, 100, 50]], sizes: [[400, 200]] });
  });

  it("leaves out an image that is wholly cut away", () => {
    const image = (x: number) => [["save"], ["transform", 3, 0, 0, 2, x, 0], ["paintImageXObject", "a", 4, 6], ["restore"]] as [(typeof NAMES)[number], ...unknown[]][];
    const found = read(["paintFormXObjectBegin", null, [0, 0, 9, 9]], ...image(20), ...image(2), ["paintFormXObjectEnd"]);
    expect(found).toMatchObject({ images: [[2, 0, 5, 2]], sizes: [[4, 6]] });
  });

  it("counts the outlines of each drawing", () => {
    const curve = [0, 0, 0, 2, 1, 1, 2, 2, 3, 0, 4];
    expect(read(["constructPath", OPS.fill, [[...curve, ...curve]], [0, 0, 3, 2]], ["constructPath", OPS.fill, [[0, 0, 0, 1, 3, 0]], [0, 0, 3, 0]])).toMatchObject({ drawings: [[0, 0, 3, 2]], parts: [2], rules: [[0, 0, 3, 0]] });
  });

  it("tells text drawn as shapes for its pattern, until its colour is plain again", () => {
    expect(read(["setFillColorN"], ["showText"])).toMatchObject({ hasDrawnText: true });
    // An outline set in a pattern is not seen where text is only filled.
    expect(read(["setStrokeColorN"], ["showText"])).not.toHaveProperty("hasDrawnText");
    expect(read(["setStrokeColorN"], ["setTextRenderingMode", 2], ["showText"])).toMatchObject({ hasDrawnText: true });
    expect(read(["save"], ["setFillColorN"], ["restore"], ["showText"])).not.toHaveProperty("hasDrawnText");
    expect(read(["setFillColorN"], ["setFillRGBColor"], ["showText"])).not.toHaveProperty("hasDrawnText");
  });

  it("takes what shows through letters alone for text", () => {
    const image = ["paintImageXObject", "a", 4, 6] as const;
    const letters = [["beginText"], ["setTextRenderingMode", 7], ["showText"], ["endText"]] as const;
    const path = ["constructPath", OPS.fill, [[0, 0, 0, 2, 1, 1, 2, 2, 3, 0, 4]], [0, 0, 3, 2]] as const;
    const steps = [["save"], ...letters, [...image], [...path], ["restore"], [...image]] as [(typeof NAMES)[number], ...unknown[]][];
    expect(read(...steps)).toMatchObject({ images: [[0, 0, 1, 1]], drawings: [] });
    expect(read(...steps)).not.toHaveProperty("hasDrawnText");
    const list = { fnArray: steps.map(([name]) => OPS[name]!), argsArray: steps.map(([, ...args]) => args) };
    expect([...throughLetters(list, OPS)]).toEqual([5, 6]);
    // A path that only clips is needed for what is drawn after it.
    const clipping = [...letters, ["clip"], ["constructPath", OPS.endPath, [[0, 0, 0, 1, 9, 9]], [0, 0, 9, 9]], [...image]] as unknown as typeof steps;
    expect([...throughLetters({ fnArray: clipping.map(([name]) => OPS[name]!), argsArray: clipping.map(([, ...args]) => args) }, OPS)]).toEqual([6]);
    // Letters that are drawn clip nothing, nor do those of a group that has ended.
    expect(read(["beginText"], ["showText"], ["endText"], [...image]).images).toHaveLength(1);
    expect(read(["beginGroup", {}], ...(letters as unknown as typeof steps), ["endGroup"], [...image]).images).toHaveLength(1);
    expect(read(["setTextRenderingMode", 2], ["showText"])).not.toHaveProperty("hasDrawnMask");
  });

  it("tells shapes and text that mask something from those that do not", () => {
    const path = ["constructPath", 9, [[0, 0, 0, 1, 9, 9]], [0, 0, 9, 9]] as const;
    const mask = ["beginGroup", { smask: { subtype: "Luminosity" } }] as const;
    expect(read([...mask], [...path], ["endGroup"])).toMatchObject({ hasDrawnMask: true });
    // A gradient is drawn whatever is left out.
    expect(read([...mask], ["shadingFill"], ["endGroup"])).not.toHaveProperty("hasDrawnMask");
    expect(read([...mask], ["showText"], ["endGroup"])).toMatchObject({ hasDrawnMask: true, hasDrawnText: true });
    expect(read([...mask], ["paintImageXObject", "a", 4, 6], ["endGroup"], [...path], ["showText"])).not.toHaveProperty("hasDrawnMask");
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

describe("what a picture hides", () => {
  const glyphs = [..."山谷，雨"].map((unicode) => ({ unicode }));
  const NAMES_USED = ["showText", "paintImageXObject", "setGState", "paintImageMaskXObject"] as const;
  const ops = Object.fromEntries(NAMES_USED.map((name, i) => [name, i + 1]));
  const hides = (...steps: [(typeof NAMES_USED)[number], ...unknown[]][]) => pdfPictures({ fnArray: steps.map(([name]) => ops[name]!), argsArray: steps.map(([, ...args]) => args) }, ops).hides;

  it("is the letters drawn before it, not those after it", () => {
    expect(hides(["paintImageXObject", "a"], ["showText", glyphs], ["paintImageXObject", "b"])).toEqual([0, 3]);
  });
  it("is nothing where it lets them show", () => {
    for (const setting of [["ca", 0.4], ["BM", "multiply"], ["SMask", {}]]) expect(hides(["showText", glyphs], ["setGState", [setting]], ["paintImageXObject", "a"])).toEqual([0]);
    expect(hides(["showText", glyphs], ["setGState", [["ca", 1], ["BM", "source-over"]]], ["paintImageXObject", "a"])).toEqual([3]);
    expect(hides(["showText", glyphs], ["paintImageMaskXObject", "a"])).toEqual([0]);
  });
  it("goes by settings that a later change does not name", () => {
    expect(hides(["showText", glyphs], ["setGState", [["BM", "multiply"]]], ["setGState", [["ca", 1]]], ["paintImageXObject", "a"])).toEqual([0]);
  });
});
