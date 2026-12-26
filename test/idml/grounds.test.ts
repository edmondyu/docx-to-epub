import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { pagesToJudge } from "../../src/idml/candidates.js";
import { buildIdmlWith } from "../../src/idml/build.js";
import { smoothColour } from "../../src/idml/grounds.js";
import { readIdml } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";

const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const FRAME: ItemSpec["box"] = [40, 60, 360, 480];
const GREY = 'FillColor="Color/Black" FillTint="10" StrokeWeight="0"';
const TOLD = ["清晨的市集剛剛開始熱鬧起來了", "漁夫把船停在小島的北岸邊上", "山上的燈塔在霧裏一明一暗", "郵差騎着單車送來一個包裹", "晚飯之後大家在院子裏乘涼", "第二天的風比前一天大得多", "他們沿着河岸走到舊橋旁邊"];
const LETTER = ["親愛的朋友我在遠方寫信給你", "這裏的冬天比家鄉要長得多呢", "窗外的雪已經積到門檻上面了", "希望春天到來時我們能夠見面"];
const NOTE = "這封信寫於很多年前的一個冬天";

interface Tile {
  box: ItemSpec["box"];
  isPicture?: boolean;
}

/** A book whose letter, from the middle of page 2 to that of page 4, print has on a grey ground made of images. */
async function make({ after = TOLD[3]!, noteSize = 7, items: more = [], drawn = GREY, tiles = {}, isMasked = false, grounds = { 1: [30, 300, 370, 480], 2: [30, 50, 370, 480], 3: [30, 50, 370, 200] } }: { isMasked?: boolean; after?: string; noteSize?: number; items?: ItemSpec[]; drawn?: string | null; tiles?: Record<number, Tile[]>; grounds?: Record<number, ItemSpec["box"]> } = {}) {
  const lines: [number, number, string][][] = [
    [[40, 80, TOLD[0]!], [40, 120, TOLD[1]!]],
    [[40, 80, TOLD[2]!], [40, 320, "友人："], [40, 360, LETTER[0]!]],
    [[40, 80, LETTER[1]!], [40, 120, LETTER[2]!], [40, 520, NOTE]],
    [[40, 80, LETTER[3]!], [40, 120, "父"], [40, 260, after]],
    [[40, 80, TOLD[4]!]],
    [[40, 80, TOLD[5]!], [40, 120, TOLD[6]!]],
  ];
  const own = Object.fromEntries(lines.map((_, page) => [page, [...(grounds[page] ? [{ box: grounds[page] }] : []), ...(tiles[page] ?? [])]])) as Record<number, Tile[]>;
  const pdf = fakePdf(lines, { images: Object.fromEntries(Object.entries(own).map(([page, all]) => [Number(page) + 1, all.map(({ box }) => ({ box, size: [500, 500] }))])) });
  const pictures = pdf.pictures!.bind(pdf);
  if (isMasked) pdf.pictures = async (number) => ({ ...(await pictures(number))!, hasDrawnMask: true });
  const plain = pdf.render;
  pdf.render = async (number, scale) => {
    const raster = await plain(number, scale);
    for (const { box, isPicture } of own[number - 1]!) if (!isPicture) {
      const [x0, y0, x1, y1] = box.map((value) => Math.round(value * scale)) as ItemSpec["box"];
      for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) if (!own[number - 1]!.some((one) => one.isPicture && x >= one.box[0] * scale && x < one.box[2] * scale && y >= one.box[1] * scale && y < one.box[3] * scale)) raster.data.set([230, 231, 232, 255], (y * raster.width + x) * 4);
    }
    return raster;
  };
  const body = [TOLD[0]!, TOLD[1]!, TOLD[2]!, "友人：", ...LETTER, "父", after, ...TOLD.slice(4)].map((text) => para(text)).join("");
  const items: ItemSpec[] = [
    ...(drawn === null ? [] : Object.entries(grounds).map(([page, box], i): ItemSpec => ({ page: Number(page), box, story: `empty${i}`, drawn }))),
    ...lines.map((_, page): ItemSpec => ({ page, box: FRAME, story: "body", id: `f${page}`, ...(page > 0 && { previous: `f${page - 1}` }), ...(page < 5 && { next: `f${page + 1}` }) })),
    { page: 2, box: [40, 505, 360, 540], story: "note" },
    ...more,
  ];
  const empties = Object.fromEntries(Object.keys(grounds).map((_, i) => [`empty${i}`, ""]));
  const book = await readIdml({ idml: await makeIdml({ pages: 6, stories: { body, note: para(NOTE, { size: noteSize }), ...empties }, items, graphic: '<Graphic><Color Self="Color/Black" Space="CMYK" ColorValue="0 0 0 100"/></Graphic>' }), pdf });
  const { epub, report } = await buildIdmlWith({ book, pdf, meta }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(epub);
  const pages = await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).sort().map((one) => zip.file(one)!.async("string")));
  const html = pages.join("");
  return { book, report, html, boxes: [...html.matchAll(/<div class="box[^"]*">([^]*?)<\/div>/g)].map(([, inner]) => inner!.replace(/<[^>]*>/g, "").replace(/\s+/g, "")) };
}

describe("a ground that the PDF has as images", () => {
  it("is a box over the pages it goes on over, with no page of it to judge", async () => {
    const { book, report, boxes } = await make();
    expect(pagesToJudge(book)).toEqual([]);
    expect(boxes).toEqual([["友人：", ...LETTER, "父"].join("")]);
    expect(report.find(({ code }) => code === "grounds-boxed")).toMatchObject({ level: "green", message: "有 1 段有底色的文字已放入淺底框", detail: "起始頁：PDF 第 2 頁", pages: [2] });
    expect(report.map(({ code }) => code)).not.toContain("pdf-only-picture");
  });

  it("is not looked for on a page with a drawn mask, which would lose what the mask shows", async () => {
    const { report } = await make({ isMasked: true });
    expect(report.map(({ code }) => code)).not.toContain("grounds-boxed");
  });

  it("has the notes printed under it after it", async () => {
    const { html, report } = await make();
    expect(report.find(({ code }) => code === "grounds-notes")).toMatchObject({ level: "yellow", pages: [3] });
    expect(html.indexOf(NOTE)).toBeGreaterThan(html.indexOf("父"));
    expect(html.indexOf(NOTE)).toBeLessThan(html.indexOf(TOLD[3]!));
  });

  it("leaves the picture on it to be judged", async () => {
    const { book, boxes } = await make({ tiles: { 2: [{ box: [80, 200, 320, 460], isPicture: true }] } });
    expect(pagesToJudge(book)).toEqual([3]);
    expect(boxes).toHaveLength(1);
  });

  it("is no picture where an image has a part of it and of the picture on it", async () => {
    const on: ItemSpec["box"] = [80, 200, 320, 400];
    const { book, report } = await make({ grounds: { 1: [30, 300, 370, 480], 2: [30, 50, 370, 480] }, tiles: { 2: [{ box: on, isPicture: true }, { box: [80, 380, 320, 480] }] }, items: [{ page: 2, box: on, file: "a.psd" }] });
    expect([...book.cleared.get(3)!.images].at(-1)).toEqual([80, 200, 320, 220]);
    expect(report.map(({ code }) => code)).not.toContain("pdf-only-picture");
  });

  it("keeps each of two pictures on it", async () => {
    const [a, b]: ItemSpec["box"][] = [[80, 100, 320, 200], [80, 300, 320, 400]];
    const { book } = await make({ tiles: { 2: [{ box: a, isPicture: true }, { box: b, isPicture: true }] }, items: [a, b].map((box, i) => ({ page: 2, box, file: `${i}.psd` })) });
    expect(book.cleared.get(3)!.images.slice(0, 2)).toEqual([[80, 400, 320, 500], [80, 200, 320, 300]]);
    expect(book.grounds.map(({ page }) => page)).toContain(2);
  });

  it("holds the last line of a text where what follows it begins with the same letter", async () => {
    const { boxes } = await make({ after: "父親後來才把這件事告訴我們" });
    expect(boxes).toEqual([["友人：", ...LETTER, "父"].join("")]);
  });

  it("leaves text of its own that is no note where it is", async () => {
    const { html } = await make({ noteSize: 10 });
    expect(html.indexOf(NOTE)).toBeLessThan(html.indexOf(LETTER[3]!));
  });

  it("is told of in small boxes on every page as in others", async () => {
    const { report } = await make({ grounds: Object.fromEntries([0, 1, 2, 3, 4, 5].map((page) => [page, [30, 65, 370, 95]])) as Record<number, ItemSpec["box"]> });
    expect(report.map(({ code }) => code)).not.toContain("grounds-design");
  });

  it("is none where InDesign has no shape there, or one of another colour", async () => {
    for (const drawn of [null, 'FillColor="Color/Black" StrokeWeight="0"']) {
      const { book, report } = await make({ drawn });
      expect(book.grounds).toEqual([]);
      expect(pagesToJudge(book)).toEqual([2, 3, 4]);
      expect(report.map(({ code }) => code)).not.toContain("grounds-boxed");
    }
  });

  it("is of the design where nearly all pages have it", async () => {
    const { report, boxes, book } = await make({ grounds: Object.fromEntries([0, 1, 2, 3, 4, 5].map((page) => [page, [30, 50, 370, 480]])) as Record<number, ItemSpec["box"]> });
    expect(pagesToJudge(book)).toEqual([]);
    expect(boxes).toEqual([]);
    expect(report.map(({ code }) => code)).toContain("grounds-design");
  });
});

describe("the colour of a part of a page", () => {
  const [width, height] = [40, 40];
  const paint = (at: (x: number, y: number) => number) => {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) data.set([...Array<number>(3).fill(at(i % width, Math.floor(i / width))), 255], i * 4);
    return smoothColour({ width, height, data }, { x0: 0, y0: 0, x1: width, y1: height });
  };

  it("is told where it is smooth, also with soft edges", () => {
    expect(paint(() => 230)).toEqual([230, 230, 230]);
    expect(paint((x) => Math.min(255, 230 + Math.max(0, 5 - x) * 5))).toEqual([230, 230, 230]);
  });

  it("is none for paper, a picture and what has lines in it", () => {
    expect(paint(() => 252)).toBeNull();
    expect(paint((x) => 100 + x * 3)).toBeNull();
    expect(paint((x) => (x % 8 ? 230 : 180))).toBeNull();
  });

  it("is none where something small is drawn on it, wherever that is, but a line is no drawing", () => {
    const [width, height] = [300, 300];
    const seen = (isInk: (x: number, y: number) => boolean) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let i = 0; i < width * height; i += 1) data.fill(isInk(i % width, Math.floor(i / width)) ? 180 : 230, i * 4, i * 4 + 4);
      return smoothColour({ width, height, data }, { x0: 0, y0: 0, x1: width, y1: height });
    };
    for (const at of [98, 104, 110, 120]) expect(seen((x, y) => x > at && x < at + 20 && y > at && y < at + 20 && (x + y) % 6 === 0)).toBeNull();
    expect(seen((_, y) => y === 100)).toEqual([230, 230, 230]);
    expect(seen((x, y) => x > 280 || y > 280)).toEqual([230, 230, 230]);
  });
});

describe("the page of a paragraph", () => {
  it("is not where its words are said again, when what follows is printed before that", async () => {
    // Print has the first of these as outlines, so it goes with what follows.
    const said = "萬物都由同一粒種子長成各種樣子";
    const pages = [[TOLD[0]!], [TOLD[1]!, TOLD[2]!], [TOLD[3]!], [TOLD[4]!], [`他又讀出${said}`]];
    const items = pages.map((_, page): ItemSpec => ({ page, box: FRAME, story: "body", id: `f${page}`, ...(page > 0 && { previous: `f${page - 1}` }), ...(page < 4 && { next: `f${page + 1}` }) }));
    const body = [TOLD[0]!, said, ...TOLD.slice(1, 5), `他又讀出${said}`].map((text) => para(text)).join("");
    const pdf = fakePdf(pages.map((own) => own.map((text, i): [number, number, string] => [40, 80 + i * 40, text])));
    const { paragraphs } = await readIdml({ idml: await makeIdml({ pages: 5, stories: { body }, items }), pdf });
    expect(paragraphs.map(({ page }) => page)).toEqual([0, 1, 1, 1, 2, 3, 4]);
  });
});
