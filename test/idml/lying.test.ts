import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cutter, lyingItems, quarterTurned } from "../../src/idml/capture.js";
import { readIdml } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import { fakePdf, makeIdml, paintedRender, PAGE, para } from "../helpers/make-idml.js";

const SAID = "晨霧籠罩山谷，牧人趕着羊群走過木橋，村口的老榕樹下有孩子圍坐。";
const BOX = { x0: 100, y0: 100, x1: 300, y1: 500 };

/** What is cut out of a page with these letters over a chart, whose top is dark. */
async function cutOf(texts: { text: string; transform: number[] }[], paint: (x: number, y: number) => number[] = (x) => (x < 250 ? [40, 40, 40] : [250, 250, 250])) {
  const own = fakePdf([[[40, 40, "山谷"]]]);
  const pdf: PdfSource = {
    ...own,
    page: async (number) => {
      const page = await own.page(number);
      return { ...page, items: [...page.items, ...texts.flatMap(({ text, transform }) => [...text].map((str, i) => ({ str, transform: [...transform, 200, PAGE.height - 150 - i * 10], width: 10, height: 10 })))] as typeof page.items };
    },
    render: (number, scale) => paintedRender((x, y) => paint(x / scale, y / scale))(number, scale),
  };
  const book = await readIdml({ idml: await makeIdml({ pages: 1, stories: { s: para("山谷") }, items: [{ page: 0, box: [40, 30, 360, 60], story: "s" }] }), pdf });
  const { data } = await cutter(book, pdf, await nodeImageProcessor())(1, BOX);
  const { width, height } = await sharp(data!).metadata();
  const at = async (x: number, y: number): Promise<number> => (await sharp(data!).extract({ left: Math.floor(width! * x), top: Math.floor(height! * y), width: 1, height: 1 }).greyscale().raw().toBuffer())[0]!;
  return { isWide: width! > height!, at, told: lyingItems(book) };
}

const [LEFT, RIGHT, UPRIGHT] = [[0, 10, -10, 0], [0, -10, 10, 0], [10, 0, 0, 10]];

describe("a picture that lies on its side", () => {
  it("is turned by a quarter, either way", () => {
    const data = new Uint8ClampedArray([1, 2, 3, 4, 5, 6].flatMap((n) => [n, n, n, 255]));
    const seen = (top: "left" | "right") => {
      const one = quarterTurned({ data, width: 3, height: 2 }, top);
      return [one.width, one.height, [...one.data].filter((_, i) => i % 4 === 0)];
    };
    // Of 1 2 3 over 4 5 6.
    expect(seen("left")).toEqual([2, 3, [4, 1, 5, 2, 6, 3]]);
    expect(seen("right")).toEqual([2, 3, [3, 6, 2, 5, 1, 4]]);
  });

  it("is put upright where its letters lie on one side", async () => {
    const left = await cutOf([{ text: SAID, transform: LEFT }]);
    expect([left.isWide, left.told]).toEqual([true, []]);
    // What was at its left is at the top.
    expect(await left.at(0.5, 0.1)).toBeLessThan(100);
    const right = await cutOf([{ text: SAID, transform: RIGHT }]);
    expect(right.isWide).toBe(true);
    expect(await right.at(0.5, 0.9)).toBeLessThan(100);
  });

  it("stays where its letters stand, as those of a column do, or one of its labels alone lies", async () => {
    for (const texts of [[{ text: SAID, transform: UPRIGHT }], [{ text: SAID, transform: UPRIGHT }, { text: "高度（米）高度", transform: LEFT }], []]) expect(await cutOf(texts)).toMatchObject({ isWide: false, told: [] });
  });

  it("stays and is told of where too few letters lie", async () => {
    const { isWide, told } = await cutOf([{ text: SAID.slice(0, 8), transform: LEFT }]);
    expect(isWide).toBe(false);
    expect(told).toMatchObject([{ level: "yellow", code: "picture-lying", pages: [1] }]);
  });
});
