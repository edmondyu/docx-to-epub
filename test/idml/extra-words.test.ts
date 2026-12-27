import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { FRAME, LINES } from "../helpers/make-book.js";
import { fakePdf, makeIdml, para, type BookSpec, type ItemSpec } from "../helpers/make-idml.js";

const BEFORE = LINES[0].slice(0, 9);
const AFTER = LINES[0].slice(9);
type Drawn = "box" | "stroke" | "nothing";

/** A line with one letter in the middle, and what print has there. */
async function withLetter(letter: string, drawn: Drawn, isNamed = false) {
  const x = 40 + BEFORE.length * 10;
  const print: [number, number, string][] = [[40, 80, BEFORE], ...(isNamed ? [[x, 80, letter] as [number, number, string]] : []), [x + 10, 80, AFTER]];
  const pdf = fakePdf([print, [[40, 80, LINES[1]]]]);
  const render = pdf.render.bind(pdf);
  pdf.render = async (number, scale) => {
    const raster = await render(number, scale);
    if (number !== 1 || drawn === "nothing") return raster;
    const [x0, y0, x1, y1] = [x + 1, 72, x + 9, 80].map((one) => one * scale) as [number, number, number, number];
    for (let down = y0; down < y1; down += 1) for (let across = x0; across < x1; across += 1) {
      const isEdge = across < x0 + 2 || across >= x1 - 2 || down < y0 + 2 || down >= y1 - 2;
      if (drawn === "box" ? isEdge : Math.abs(across - x0 - (down - y0)) < 3) raster.data.fill(0, (down * raster.width + across) * 4, (down * raster.width + across) * 4 + 3);
    }
    return raster;
  };
  const book = await readIdml({ idml: await makeIdml({ pages: 2, stories: { a: para(BEFORE + letter + AFTER), b: para(LINES[1]) }, items: [{ page: 0, story: "a", box: FRAME }, { page: 1, story: "b", box: FRAME }] }), pdf });
  const { report } = await buildIdmlWith({ book, pdf, meta: { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"] }, await nodeImageProcessor());
  return { text: book.paragraphs.map(textOf).join("\n"), report };
}

describe("a letter that print has an empty box for", () => {
  it.each([["＼", false], ["ａ", false], ["ａ", true]])("is not in the book, and told of: %s", async (letter, isNamed) => {
    const { text, report } = await withLetter(letter, "box", isNamed);
    expect(text).toContain(BEFORE + AFTER);
    expect(report.find(({ code }) => code === "letters-missing")).toMatchObject({ level: "yellow", pages: [1], detail: `PDF 第 1 頁：「${BEFORE.slice(-8)}〔${letter}〕${AFTER.slice(0, 8)}」` });
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
  });

  it.each<[string, Drawn]>([["＼", "stroke"], ["ａ", "nothing"], ["□", "box"], ["山", "box"]])("stays where print shows it, or it says something: %s", async (letter, drawn) => {
    const { text, report } = await withLetter(letter, drawn);
    expect(text).toContain(BEFORE + letter + AFTER);
    expect(report.map(({ code }) => code)).not.toContain("letters-missing");
  });
});

describe("a running head in a frame of its own on each page", () => {
  const texts = async (head: (page: number) => string, box: ItemSpec["box"], on: number[] = [0, 1, 2, 3, 4, 5]): Promise<string[]> => {
    const spec: BookSpec = {
      pages: 6,
      stories: { body: [0, 1, 2, 3, 4, 5].map((page) => para(LINES[page % 4]! + page)).join(""), ...Object.fromEntries(on.map((page) => [`h${page}`, para(head(page))])) },
      items: [
        ...[0, 1, 2, 3, 4, 5].map((page) => ({ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 5 ? `f${page + 1}` : "n", story: "body", box: FRAME })),
        ...on.map((page) => ({ page, story: `h${page}`, box })),
      ],
    };
    const pdf = fakePdf([0, 1, 2, 3, 4, 5].map((page) => [...(on.includes(page) ? [[box[0], box[1] + 10, head(page)] as [number, number, string]] : []), [40, 120, LINES[page % 4]! + page]]));
    return (await readIdml({ idml: await makeIdml(spec), pdf })).paragraphs.map(textOf);
  };

  it("is none of the text with the number of the page typed in it", async () => {
    const said = await texts((page) => `山谷故事　${page + 1}`, [40, 20, 200, 35]);
    expect(said.join()).not.toContain("山谷故事");
    expect(said).toHaveLength(6);
  });

  it("is none of the text where its frame reaches into that", async () => {
    expect((await texts(() => "山谷故事", [40, 50, 200, 90])).join()).not.toContain("山谷故事");
  });
});
