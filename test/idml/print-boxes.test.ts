import { describe, expect, it } from "vitest";
import { printedBoxes } from "../../src/idml/print-boxes.js";
import { noteMarks } from "../../src/idml/note-numbers.js";
import type { BookPara } from "../../src/idml/read.js";
import type { PrintedPage } from "../../src/idml/print.js";
import { make } from "../helpers/make-book.js";
import { para } from "../helpers/make-idml.js";

const HEIGHT = 600;
/** Lines of text by how far down each stands, from `x` on. */
const page = (lines: number[], x = 60): PrintedPage => {
  const letters = lines.flatMap((y) => Array.from({ length: 10 }, (_, i) => ({ x: x + i * 10, y })));
  return { letters: "山".repeat(letters.length), x: letters.map((one) => one.x), y: letters.map((one) => one.y), left: 0, top: 0, view: [0, 0, 400, HEIGHT], number: 1 } as unknown as PrintedPage;
};
/** A line by its left, top, right and bottom, as the PDF has it, from the bottom up. */
const drawn = (...lines: [number, number, number, number][]): number[][] => lines.map(([x0, y0, x1, y1]) => [x0, HEIGHT - y1, x1, HEIGHT - y0]);
const layout = (pages: number): Parameters<typeof printedBoxes>[0]["layout"] => ({ pages: Array.from({ length: pages }, () => ({ width: 400, height: HEIGHT })), frames: Array.from({ length: pages }, (_, at) => ({ page: at, box: { x0: 40, y0: 60, x1: 360, y1: 540 } })) }) as never;
const found = (print: PrintedPage[], lines: number[][][]) => printedBoxes({ layout: layout(print.length), print, offset: 0, size: 10 }, (at) => lines[at] ?? []).map(({ page: at, box, kind }) => [at, kind, box.y0, box.y1, box.x1]);

const TEXT = [100, 120, 140, 160, 180, 200];
const FRAME: [number, number, number, number][] = [[50, 98, 50, 172], [60, 90, 200, 90], [60, 180, 200, 180]];

describe("what the PDF has around a text", () => {
  it("is a box with lines on three sides or four, whose corners may be round, as wide as its text", () => {
    expect(found([page(TEXT)], [drawn(...FRAME)])).toEqual([[0, "lines", 90, 180, 360]]);
    expect(found([page(TEXT)], [drawn(...FRAME, [210, 98, 210, 172])])).toEqual([[0, "lines", 90, 180, 360]]);
    // Two sides are none, nor are the lines of a table.
    expect(found([page(TEXT)], [drawn(FRAME[0]!, FRAME[1]!)])).toEqual([]);
    expect(found([page(TEXT)], [drawn(...FRAME, [60, 130, 200, 130])])).toEqual([]);
    expect(found([page(TEXT)], [drawn(...FRAME, [120, 98, 120, 172])])).toEqual([]);
  });
  it("is a bar on its left where it stands near to two lines or more, and is no other's", () => {
    expect(found([page(TEXT)], [drawn([45, 108, 50, 170])])).toEqual([[0, "left", 108, 170, 360]]);
    // Beside one line, too near, too far, with one like it, with a line at its end, or with text on both sides.
    for (const lines of [[[45, 108, 50, 130]], [[52, 108, 58, 170]], [[20, 108, 25, 170]], [[45, 108, 50, 170], [300, 108, 305, 170]], [[45, 108, 50, 170], [45, 170, 200, 170]]] as [number, number, number, number][][]) expect(found([page(TEXT)], [drawn(...lines)])).toEqual([]);
    const both = page(TEXT, 60);
    expect(found([{ ...both, letters: both.letters + "山", x: [...both.x, 35], y: [...both.y, 140] }], [drawn([45, 108, 50, 170])])).toEqual([]);
  });
  it("is a line close along a frame of its own, from whose foot one may lead to where the words are from", () => {
    const frames = [{ page: 0, box: { x0: 58, y0: 90, x1: 360, y1: 205 } }];
    const kindsOf = (...lines: [number, number, number, number][]) => printedBoxes({ layout: { ...layout(1), frames } as never, print: [page(TEXT)], offset: 0, size: 10 }, () => drawn(...lines)).map(({ kind, box }) => [kind, box.y0, box.y1, box.x1]);
    const LINE: [number, number, number, number] = [56, 90, 57, 195];
    expect(kindsOf(LINE)).toEqual([["left", 90, 205, 360]]);
    expect(kindsOf(LINE, [55, 195, 200, 196])).toEqual([["left", 90, 205, 360]]);
    // Along but half of it, or with a line at its top, or one as wide as the frame.
    for (const lines of [[[56, 90, 57, 140]], [LINE, [55, 90, 200, 91]], [LINE, [55, 195, 358, 196]]] as [number, number, number, number][][]) expect(kindsOf(...lines)).toEqual([]);
    // A sign that hangs beside it, and between two columns.
    const hung = page(TEXT);
    expect(printedBoxes({ layout: { ...layout(1), frames } as never, print: [{ ...hung, letters: `${hung.letters}「`, x: [...hung.x, 46], y: [...hung.y, 100] }], offset: 0, size: 10 }, () => drawn(LINE))).toHaveLength(1);
    const [own, beside] = [page(TEXT), page(TEXT, -50)];
    const columns = { ...own, letters: own.letters + beside.letters, x: [...own.x, ...beside.x], y: [...own.y, ...beside.y] };
    expect(printedBoxes({ layout: { ...layout(1), frames } as never, print: [columns], offset: 0, size: 10 }, () => drawn(LINE))).toEqual([]);
  });
  it("is of the design where most pages have it, and none where it is a mark to cut by", () => {
    const same = Array.from({ length: 5 }, () => drawn([45, 108, 50, 170]));
    expect(found(same.map(() => page(TEXT)), same)).toEqual([]);
    expect(found(same.map(() => page(TEXT)), same.slice(0, 2))).toHaveLength(2);
    expect(found([page(TEXT)], [drawn([-20, 108, -10, 170])])).toEqual([]);
  });
});

describe("the marks of notes that cannot be read", () => {
  const note = (id: string): BookPara => ({ inlines: [{ kind: "text", text: "山谷" }, { kind: "note", id }], page: 0, place: null }) as unknown as BookPara;
  const text = { inlines: [{ kind: "text", text: "山谷" }], page: 0, place: null } as unknown as BookPara;
  it("follow the one before them, but not from another chapter", () => {
    const paragraphs = [note("a"), text, note("b")];
    const numbers = (isTitle: (at: number) => boolean): (number | null)[] => noteMarks([[0], [1], [2]], paragraphs, new Map([["a", 7]]), [], 0, isTitle).map(({ n }) => n);
    expect(numbers(() => false)).toEqual([7, 8]);
    expect(numbers((at) => at === 1)).toEqual([7, null]);
  });
});

describe("a text with a bar beside it", () => {
  const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋。", "細雨落在屋簷，孩子數着鐘聲等候天亮。", "林間小路通向湖邊，船夫收起了漁網。", "夜色漸深，燈塔的光掃過平靜的海面。"] as const;
  it("has a line on its left, its first lines set in as in print and its title with what is under it", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/title" Name="title"/><ParagraphStyle Self="ParagraphStyle/in" Name="in" LeftIndent="20" FirstLineIndent="20"/><ParagraphStyle Self="ParagraphStyle/head" Name="head" LeftIndent="20" FontStyle="Bold"/>`;
    const story = para(LINES[0]) + para("木橋的歷史", { style: "head" }) + para(LINES[1], { style: "in" }) + para(LINES[2], { style: "in" }) + para(LINES[3]);
    const print: [number, number, string][] = [[40, 100, LINES[0]], [60, 160, "木橋的歷史"], [80, 190, LINES[1]], [80, 220, LINES[2]], [40, 280, LINES[3]]];
    const { html, css, report } = await make([{ story, print }], { styles, rules: { 1: [[45, 600 - 225, 49, 600 - 148]] } });
    expect(html).toContain('<div class="box box-left long-box"><p class="with-next"><span class="bold">木橋的歷史</span></p>');
    expect(html).toContain(`<p class="box-first-2em">${LINES[1]}</p><p class="box-first-2em">${LINES[2]}</p></div>`);
    expect(css).toMatch(/div\.box\.box-left \{[^}]*border-width: 0 0 0 4px/);
    expect(css).toMatch(/div\.box > p\.box-first-2em \{ text-indent: 2em; \}/);
    expect(report.map(({ code }) => code)).not.toContain("format-not-kept");
  });
  it("has where the words are from at the end of its last line, which one paragraph may be set with", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/end" Name="end" Justification="RightJustified"/>`;
    const SOURCE = "（木橋記第二章）";
    const quoted = [LINES[1], LINES[2]].join("");
    const print = (last: string): [number, number, string][] => [[40, 100, LINES[0]], [60, 160, LINES[1]], [60, 178, LINES[2]], [200, 196, last], [40, 280, LINES[3]]];
    const build = async (last: string): Promise<string> => (await make([{ story: para(LINES[0]) + para(quoted + last, { style: "end" }) + para(LINES[3]), print: print(last) }], { styles })).html;
    expect(await build(SOURCE)).toMatch(new RegExp(`<p>${quoted}</p><p class="align-right[^"]*">${SOURCE}</p>`));
    // The room about them both is not between them.
    const spaced = styles.replace("/>", ` SpaceBefore="10" SpaceAfter="10"/>`);
    expect((await make([{ story: para(LINES[0]) + para(quoted + SOURCE, { style: "end" }) + para(LINES[3]), print: print(SOURCE) }], { styles: spaced })).html).not.toMatch(new RegExp(`m-top[^"]*">${SOURCE}`));
    // Words that go on to the last line are of the text.
    expect(await build("木橋記第二章")).toContain(`<p>${quoted}木橋記第二章</p>`);
  });
});
