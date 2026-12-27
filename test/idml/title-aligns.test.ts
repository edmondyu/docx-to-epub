import { describe, expect, it } from "vitest";
import type { IdmlBook } from "../../src/idml/read.js";
import { titleAligns } from "../../src/idml/title-aligns.js";
import { lettersOf } from "../../src/text/letters.js";
import type { BookPara } from "../../src/idml/read.js";

const BODY = "山谷的早晨很靜".repeat(20);
/** A title of 10 pt by its lines, each with where it begins, on a page whose text runs from 100 to 300. `isAcross` for one with a letter in each line. */
interface Line { text: string; from: number }
interface Title { lines: Line[]; align?: BookPara["align"]; isBare?: boolean; isAcross?: boolean }

function alignsOf(titles: Title[], isVertical = false): { aligns: BookPara["align"][]; detail: string | undefined } {
  const para = (text: string, page: number, at: number, align: BookPara["align"]): BookPara => ({ story: "s", inlines: [{ kind: "text", text, marks: {} }], page, place: { page, at }, size: 10, align, look: {} }) as unknown as BookPara;
  const paragraphs = titles.flatMap(({ lines, align = null, isBare }, page) => {
    const text = lines.map((line) => line.text).join("\n");
    return [para(text, page, 0, align), ...(isBare ? [] : [para(BODY, page, lettersOf(text).length, null)])];
  });
  const own = paragraphs.flatMap((one, at) => (one.place!.at === 0 ? [at] : []));
  const print = titles.map(({ lines, isBare, isAcross }, page) => {
    const spots = lines.flatMap(({ text, from }, line) => [...text].map((letter, i) => ({ letter, along: isAcross ? from : from + i * 10, over: isAcross ? 50 + i * 12 : 50 + line * 15 }))).filter(({ letter }) => lettersOf(letter));
    if (!isBare) spots.push(...[...BODY].map((letter, i) => ({ letter, along: 100 + (i % 20) * 10, over: 150 + Math.floor(i / 20) * 15 })));
    const [along, over] = [spots.map((one) => one.along), spots.map((one) => one.over)];
    return { letters: spots.map(({ letter }) => letter).join(""), x: isVertical ? over : along, y: isVertical ? along : over, number: page + 1 };
  });
  const box = isVertical ? { x0: 40, x1: 400, y0: 100, y1: 300 } : { x0: 100, x1: 300, y0: 40, y1: 400 };
  const book = {
    paragraphs, print, isVertical, match: { offset: 0 }, titleGroups: [{ own }], possible: [],
    layout: { frames: titles.map((_, page) => ({ story: "s", page, box })) },
  } as unknown as IdmlBook;
  const { aligns, report } = titleAligns(book, own.map((at) => [at]));
  return { aligns: own.map((at) => (aligns.has(at) ? aligns.get(at)! : paragraphs[at]!.align)), detail: report[0]?.detail };
}
const line = (text: string, from: number): Title => ({ lines: [{ text, from }] });

describe("how the titles are aligned", () => {
  it("is measured on the page between the ends of its text", () => {
    for (const isVertical of [false, true]) {
      expect(alignsOf([line("渡口的燈", 180)], isVertical).aligns).toEqual(["align-center"]);
      expect(alignsOf([line("渡口的燈", 260)], isVertical).aligns).toEqual(["align-right"]);
      expect(alignsOf([{ ...line("渡口的燈", 100), align: "align-center" }], isVertical).aligns).toEqual([null]);
    }
    // Its brackets take up room too.
    expect(alignsOf([line("《渡口的》", 175)]).aligns).toEqual(["align-center"]);
  });
  it("is what the file says where print does not tell", () => {
    expect(alignsOf([{ ...line("渡口".repeat(10), 100), align: "align-center" }]).aligns).toEqual(["align-center"]);
    expect(alignsOf([{ ...line("渡口的燈", 220), align: "align-center" }]).aligns).toEqual(["align-center"]);
    expect(alignsOf([{ ...line("渡口的燈", 285), align: "align-right", isAcross: true }, line("石塔的人", 180), line("岸上的人", 180)]).aligns).toEqual(["align-right", "align-center", "align-center"]);
  });
  it("is told by the lines of a title, wherever it stands", () => {
    expect(alignsOf([{ lines: [{ text: "渡口", from: 125 }, { text: "岸上的人家", from: 110 }] }]).aligns).toEqual(["align-center"]);
    expect(alignsOf([{ lines: [{ text: "渡口", from: 140 }, { text: "岸上的人家", from: 110 }] }]).aligns).toEqual(["align-right"]);
    expect(alignsOf([{ lines: [{ text: "渡口的", from: 110 }, { text: "岸上人", from: 110 }], align: "align-center" }]).aligns).toEqual(["align-center"]);
  });
  it("is that of most of its kind, but for what both the file and print say, or where many differ", () => {
    const centred = Array.from({ length: 9 }, () => ({ ...line("渡口的燈", 180), align: "align-center" as const }));
    expect(alignsOf([...centred, line("石塔的人", 180)]).aligns.at(-1)).toBe("align-center");
    expect(alignsOf([...centred, { ...line("石塔的人", 100), align: "align-center" }])).toEqual({ aligns: Array(10).fill("align-center"), detail: undefined });
    expect(alignsOf([...centred, line("石塔的人", 100)])).toEqual({ aligns: [...Array(9).fill("align-center"), null], detail: undefined });
    expect(alignsOf([...centred.slice(0, 3), { ...line("石塔的人", 100), align: "align-center" }])).toEqual({ aligns: [...Array(3).fill("align-center"), null], detail: "PDF 第 4 頁「石塔的人」靠左" });
  });
  it("is measured by the pages on its side where its own has no text", () => {
    expect(alignsOf([line("渡口的燈", 180), line("石塔的人", 100), { ...line("春之部山", 180), isBare: true }]).aligns.at(-1)).toBe("align-center");
  });
});
