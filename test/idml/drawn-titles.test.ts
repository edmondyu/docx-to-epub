import { describe, expect, it } from "vitest";
import { drawnOpener } from "../../src/idml/drawn-titles.js";
import { spotOf } from "../../src/idml/capture.js";
import type { Box } from "../../src/idml/types.js";

const PAGE = { width: 400, height: 600 };
const GRID: Edges = [60, 80, 340, 380];
type Edges = [x0: number, y0: number, x1: number, y1: number];
const box = ([x0, y0, x1, y1]: Edges): Box => ({ x0, y0, x1, y1 });
const inPdf = ([x0, y0, x1, y1]: Edges): number[] => [x0, PAGE.height - y1, x1, PAGE.height - y0];

interface Told {
  titles?: [text: string, story: string][];
  frames?: Record<string, Edges>;
  words?: string[];
  images?: Edges[];
  drawings: Edges[];
  rules?: Edges[];
  loose?: Edges[];
  running?: Edges[];
  found?: Record<number, Edges>;
}
/** Looks at a page with titles of 20 points, by what is drawn on it. */
function told({ titles = [["山谷", "t"]], frames = { t: [189, 100, 211, 370], s: [60, 420, 340, 500] }, words = ["出發以前"], images = [GRID], drawings, rules = [], loose = [], running = [], found = {} }: Told): ReturnType<typeof drawnOpener> {
  const all = [...titles.map(([text, story]) => ({ text, story, size: 20 })), ...words.map((text) => ({ text, story: "s", size: 10 }))];
  const book = {
    paragraphs: all.map(({ text, ...own }) => ({ ...own, page: 0, inlines: [{ kind: "text", text }] })),
    print: [{ letters: "", x: [], y: [], number: 1, view: [0, 0, PAGE.width, PAGE.height], left: 0, top: 0 }],
    match: { offset: 0 }, running: new Set(running.map(inPdf).map(spotOf)),
    layout: { pages: [PAGE], frames: Object.entries(frames).map(([story, own]) => ({ story, page: 0, box: box(own) })) },
  } as unknown as Parameters<typeof drawnOpener>[0];
  const indexes = all.map((_, i) => i);
  return drawnOpener(book, 0, indexes.slice(0, titles.length), indexes.slice(titles.length), new Map(Object.entries(found).map(([index, own]) => [Number(index), box(own)])), loose.map(box), { images: images.map(inPdf), drawings: drawings.map(inPdf), rules: [...rules, ...running].map(inPdf) });
}
const DOWN: Edges = [190, 101, 209, 141];

describe("a title told by its shapes", () => {
  it("is in the pattern around it, apart from the words outside", () => {
    expect(told({ drawings: [DOWN] })).toMatchObject({ drawn: new Set([0]), apart: box(GRID) });
  });

  it("may run across a frame that is taller than wide, and have strokes apart from each other", () => {
    const strokes: Edges[] = [[72, 102, 88, 104], [73, 110, 87, 112], [70, 118, 90, 120], [91, 101, 110, 121]];
    for (const drawings of [strokes, [...strokes].reverse()]) expect(told({ titles: [["三谷", "t"]], frames: { t: [70, 100, 330, 370], s: [60, 420, 340, 500] }, drawings }).drawn.size).toBe(1);
  });

  it("may be on two lines, begin with a space, or have a letter of straight strokes or little ink", () => {
    const wide = { t: [70, 100, 330, 200] as Edges, s: [60, 420, 340, 500] as Edges };
    expect(told({ titles: [["第一章\n山谷", "t"]], frames: wide, drawings: [[70, 100, 130, 120], [70, 130, 110, 150]] }).drawn.size).toBe(1);
    expect(told({ titles: [["\u3000山谷", "t"]], frames: wide, drawings: [[90, 100, 130, 120]] }).drawn.size).toBe(1);
    expect(told({ titles: [["一\u3000山谷", "t"]], frames: wide, drawings: [[110, 100, 150, 120]], rules: [[71, 109, 89, 111]] }).drawn.size).toBe(1);
    expect(told({ titles: [["1", "t"], ["山谷", "t"]], frames: wide, drawings: [[72, 100, 78, 120], [70, 130, 110, 150]] }).drawn.size).toBe(2);
  });

  it("may be of one letter with its strokes apart, larger than the name under it", () => {
    const titles: [string, string][] = [["二", "t"], ["海邊", "t"]];
    expect(told({ titles, frames: { t: [70, 100, 330, 200] }, words: [], drawings: [[72, 103, 88, 105], [70, 116, 90, 118], [70, 130, 110, 150]] }).drawn.size).toBe(2);
  });

  it("is all in the picture where it stands out of its pattern, whatever faces it or runs through the book", () => {
    expect(told({ drawings: [[190, 71, 209, 111]], frames: { t: [189, 70, 211, 300], s: [60, 420, 340, 500] } }).apart).toEqual(box([60, 71, 340, 380]));
    expect(told({ drawings: [DOWN], images: [GRID, [-400, 0, 0, 600]] }).apart).toEqual(box(GRID));
    expect(told({ drawings: [DOWN], running: [[60, 560, 340, 560]] }).apart).toEqual(box(GRID));
  });

  it("is not apart where a picture stands among the words outside", () => {
    expect(told({ drawings: [DOWN], images: [GRID, [100, 440, 140, 480]] }).apart).toBeNull();
    expect(told({ drawings: [DOWN, [100, 440, 140, 480]], found: { 1: [60, 420, 200, 430] } }).apart).toBeNull();
  });

  it("is not known where its shapes are of another length, or its frame has more", () => {
    expect(told({ drawings: [[190, 101, 209, 221]] }).drawn.size).toBe(0);
    expect(told({ drawings: [DOWN], frames: { t: [189, 100, 211, 370] }, titles: [["山谷", "t"], ["海邊", "t"]] }).drawn.size).toBe(0);
    expect(told({ drawings: [DOWN], images: [] }).drawn.size).toBe(0);
  });

  it("is not apart where the page has more outside its pattern, or words whose place is not known", () => {
    const { apart } = told({ drawings: [DOWN], images: [GRID, [360, 560, 390, 590]] });
    expect(apart).toBeNull();
    expect(told({ drawings: [DOWN], loose: [[60, 560, 70, 570]] }).apart).toBeNull();
    expect(told({ drawings: [DOWN], frames: { t: [189, 100, 211, 370] } }).apart).toBeNull();
    expect(told({ drawings: [DOWN], frames: { t: [189, 100, 211, 370], s: [60, 300, 340, 500] } }).apart).toBeNull();
  });
});
