import { describe, expect, it } from "vitest";
import type { BookPara } from "../../src/idml/read.js";
import { isBold } from "../../src/idml/styles.js";
import type { Marks } from "../../src/idml/types.js";
import { settleColours } from "../../src/idml/voices.js";

const RED = "Color/red";
const run = (text: string, marks: Partial<Marks> = {}): unknown => ({ kind: "text", text, marks: { bold: false, font: "m", link: null, ...marks } });
const para = (...inlines: unknown[]): BookPara => ({ inlines, size: 10, align: null, look: { mark: null }, page: 0 }) as unknown as BookPara;
const talk = (turns: number, marks: Partial<Marks> = {}, end = "。"): BookPara[] =>
  Array.from({ length: turns + 1 }, (_, i) => para(run(`溪水流過山谷${end}`, { ...marks, ...(i % 2 && { fill: RED }) })));
const settled = (text: BookPara[]): { codes: string[]; marks: Partial<Marks>[][] } => {
  const report = settleColours(text, text, 10, (level, code, message, own) => (own.length ? [{ level, code, message, detail: "" }] : []));
  return { codes: report.map(({ code }) => code), marks: text.map(({ inlines }) => inlines.map((one) => (one as { marks: Marks }).marks)) };
};

describe("what print tells by colours", () => {
  it("is another voice in 楷體 where whole paragraphs take turns", () => {
    const { codes, marks } = settled(talk(6));
    expect(codes).toEqual(["colour-voices"]);
    expect(marks.map(([one]) => one!.font)).toEqual(["m", "k", "m", "k", "m", "k", "m"]);
    expect(marks.flat().some((one) => "fill" in one)).toBe(false);
  });
  it("is that of whoever says less, though that one is in black", () => {
    const text = Array.from({ length: 5 }, () => [run("甲說了很多。", { fill: RED }), run("甲再說。", { fill: RED }), run("乙答。")]).flat().map((one) => para(one));
    expect(settled(text).marks.map(([one]) => one!.font)).toEqual(Array.from({ length: 5 }, () => ["m", "m", "k"]).flat());
  });
  it("is in bold where the text is in 楷體", () => {
    expect(settled(talk(6, { font: "k" })).marks.map(([one]) => one!.bold)).toEqual([false, true, false, true, false, true, false]);
  });
  it("is nothing where they take few turns, or where the coloured ones are names in a list", () => {
    expect(settled(talk(5)).codes).toEqual([]);
    const { codes, marks } = settled(talk(8, {}, ""));
    expect(codes).toEqual([]);
    expect(marks.flat().every((one) => one.font === "m" && !one.bold && !("fill" in one))).toBe(true);
  });
  it("is a word made bold among others", () => {
    const { codes, marks } = settled([para(run("提着"), run("燈籠", { fill: RED }), run("走過山谷。"))]);
    expect(codes).toEqual(["colour-stress"]);
    expect(marks[0]!.map((one) => one.bold)).toEqual([false, true, false]);
  });
});

describe("a line around letters", () => {
  const letters = (own: Record<string, string>): boolean => isBold(new Map(Object.entries({ PointSize: "10", FillColor: "Color/Black", ...own })));
  it("makes them bold in their own colour and at such a width only", () => {
    expect(letters({ StrokeColor: "Color/Black", StrokeWeight: "0.15" })).toBe(true);
    expect(letters({ StrokeColor: "Color/Registration", StrokeWeight: "0.25" })).toBe(true);
    expect(letters({ StrokeColor: "Color/Black", StrokeWeight: "0.1" })).toBe(false);
    expect(letters({ StrokeColor: RED, StrokeWeight: "0.5" })).toBe(false);
    expect(letters({ StrokeColor: "Color/Black", FillColor: "Swatch/None", StrokeWeight: "0.5" })).toBe(false);
    expect(letters({})).toBe(false);
  });
});
