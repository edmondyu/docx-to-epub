import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { FRAME, LINES } from "../helpers/make-book.js";
import { fakePdf, makeIdml, para, type BookSpec, type ItemSpec } from "../helpers/make-idml.js";

const BEFORE = LINES[0].slice(0, 9);
const AFTER = LINES[0].slice(9);
type Drawn = "box" | "crossed" | "barred" | "thin A" | "stroke" | "nothing";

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
      const [left, up] = [across - x0, down - y0];
      const isWithin = { box: false, stroke: false, nothing: false, crossed: Math.abs(left - up) < 2 || Math.abs(left + up - (x1 - x0)) < 2, barred: Math.abs(left - (x1 - x0) / 2) < 1.5 && up > 7 && up < 25,
        "thin A": up > 6 && up < 26 && (Math.abs(Math.abs(left - 16) - (up - 6) / 2.4) < 1 || (up === 18 && Math.abs(left - 16) < 5)) }[drawn];
      const isEdge = isWithin || across < x0 + 2 || across >= x1 - 2 || down < y0 + 2 || down >= y1 - 2;
      if (drawn !== "stroke" ? isEdge : Math.abs(across - x0 - (down - y0)) < 3) raster.data.fill(0, (down * raster.width + across) * 4, (down * raster.width + across) * 4 + 3);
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

  it("is so where the box is crossed out", async () => {
    expect((await withLetter("＼", "crossed")).text).toContain(BEFORE + AFTER);
  });

  it.each<[string, Drawn]>([["Ｉ", "barred"], ["Ａ", "thin A"], ["＼", "stroke"], ["ａ", "nothing"], ["□", "box"], ["山", "box"]])("stays where print shows it, or it says something: %s", async (letter, drawn) => {
    const { text, report } = await withLetter(letter, drawn);
    expect(text).toContain(BEFORE + letter + AFTER);
    expect(report.map(({ code }) => code)).not.toContain("letters-missing");
  });
});

/** Letters that are all of a paragraph, for each of which print has a box, the last perhaps without the side at its foot, and no name. */
async function onLineOfOwn(text: string, { isOpen = false, named = "\ufffd".repeat(text.length), isDrawn = true } = {}) {
  const pdf = fakePdf([[[40, 80, LINES[0]], [40, 110, named], [40, 140, LINES[1]]]]);
  const render = pdf.render.bind(pdf);
  pdf.render = async (number, scale) => {
    const raster = await render(number, scale);
    for (let i = 0; isDrawn && i < text.length; i += 1) {
      const [x0, y0, x1, y1] = [41 + 10 * i, 102, 49 + 10 * i, 110].map((one) => one * scale) as [number, number, number, number];
      for (let down = y0; down < y1; down += 1) for (let across = x0; across < x1; across += 1) {
        if (across < x0 + 2 || across >= x1 - 2 || down < y0 + 2 || (down >= y1 - 2 && !isOpen)) raster.data.fill(0, (down * raster.width + across) * 4, (down * raster.width + across) * 4 + 3);
      }
    }
    return raster;
  };
  const book = await readIdml({ idml: await makeIdml({ pages: 1, stories: { a: para(LINES[0]) + para(text) + para(LINES[1]) }, items: [{ page: 0, story: "a", box: FRAME }] }), pdf });
  const { report } = await buildIdmlWith({ book, pdf, meta: { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"] }, await nodeImageProcessor());
  return { text: book.paragraphs.map(textOf).join("\n"), report };
}

describe("letters on a line of their own that print has empty boxes for", () => {
  it.each([["＼＼", false], ["ａ", false], ["ａ", true]])("are not in the book, and told of: %s, with a side under what is below: %s", async (own, isOpen) => {
    const { text, report } = await onLineOfOwn(own, { isOpen });
    expect(text).not.toContain(own);
    expect(report.find(({ code }) => code === "letters-missing")).toMatchObject({ pages: [1], detail: `PDF 第 1 頁：〔${own}〕自成一行` });
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
  });

  it.each([["print names them", { named: "ａ" }], ["nothing is drawn", { isDrawn: false }]])("stay where %s", async (_, options) => {
    expect((await onLineOfOwn("ａ", options)).text).toContain("ａ");
  });
});

describe("a running head in a frame of its own on each page", () => {
  const PAGES = [0, 1, 2, 3, 4, 5, 6, 7];
  /** What the book says, with a frame like that on some of its pages. */
  const read = async (head: (page: number) => string, box: ItemSpec["box"], { on = PAGES, title, size = 10 }: { on?: number[]; title?: string; size?: number } = {}): Promise<{ texts: string[]; codes: string[]; detail?: string }> => {
    const lines = PAGES.map((page) => LINES[page % 4]! + page);
    const spec: BookSpec = {
      pages: PAGES.length,
      stories: { body: (title ? para(title, { size: 20 }) : "") + lines.map((line) => para(line)).join(""), ...Object.fromEntries(on.map((page) => [`h${page}`, para(head(page), { size })])) },
      items: [
        ...PAGES.map((page) => ({ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 7 ? `f${page + 1}` : "n", story: "body", box: FRAME })),
        ...on.map((page) => ({ page, story: `h${page}`, box })),
      ],
    };
    const pdf = fakePdf(PAGES.map((page) => [...(on.includes(page) ? [[box[0], box[1] + 10, head(page)] as [number, number, string]] : []), ...(title && !page ? [[40, 100, title] as [number, number, string]] : []), [40, 120, lines[page]!]]));
    const book = await readIdml({ idml: await makeIdml(spec), pdf });
    return { texts: book.paragraphs.map(textOf), codes: book.report.map(({ code }) => code), detail: book.report.find(({ code }) => code === "heads-kept")?.detail };
  };
  const WITHIN: ItemSpec["box"] = [40, 62, 200, 78];

  it("is none of the text with the number of the page typed in it", async () => {
    const { texts } = await read((page) => `山谷故事　${page + 1}`, [40, 20, 200, 35]);
    expect(texts.join()).not.toContain("山谷故事");
    expect(texts).toHaveLength(8);
  });

  it("is none of the text where its own number has the number of a page in it", async () => {
    expect((await read(() => "1984年", [40, 20, 200, 35], { on: [0, 3, 5, 7] })).texts).not.toContain("1984年");
    expect((await read((page) => (page === 0 ? "1984" : page === 7 ? "8184" : "1984"), [40, 20, 200, 35])).texts).not.toContain("1984");
  });

  it("is none of the text where it reaches into that and is how a title begins", async () => {
    const { texts } = await read(() => "山谷故事", WITHIN, { title: "山谷故事：木橋", size: 8 });
    expect(texts).not.toContain("山谷故事");
    expect(texts).toContain("山谷故事：木橋");
  });

  it("is of the text where a title only begins with the same letters", async () => {
    const { texts, codes } = await read(() => "材料", WITHIN, { title: "材料與工具", size: 8 });
    expect(texts.filter((text) => text === "材料")).toHaveLength(8);
    expect(codes).toContain("heads-kept");
    for (const title of ["材料：木與石", "材料　木與石", "材料——木與石"]) expect((await read(() => "材料", WITHIN, { title, size: 8 })).texts).not.toContain("材料");
  });

  it.each([["every leaf", [0, 2, 4, 6]], ["three of them", [1, 3, 5]]])("is the name of what each page has where it stands within the text on %s, and is told of", async (_, on) => {
    const { texts, codes, detail } = await read(() => "今日默想", WITHIN, { on });
    expect(texts.filter((text) => text === "今日默想")).toHaveLength(on.length);
    expect(codes).toContain("heads-kept");
    expect(detail).toBe(`「今日默想」：PDF 第 ${on.map((page) => page + 1).join("、")} 頁`);
  });
});
