import { describe, expect, it } from "vitest";
import { jacketChapters, jacketTexts, isPreface, withoutJacket, type JacketStory } from "../../src/idml/jacket.js";
import type { LeftOut, StoryPara } from "../../src/idml/types.js";
import { LINES as SHORT } from "../helpers/make-book.js";

const LINES = SHORT.map((line) => `${line}${line.split("").reverse().join("")}`);

const paras = (...lines: string[]): StoryPara[] => lines.map((text) => ({ inlines: [{ kind: "text", text }], size: 8 }) as unknown as StoryPara);
const story = (id: string, y0: number, y1: number, lines: string[], more: Partial<JacketStory> = {}): JacketStory => ({ id, page: 0, box: { x0: 20, y0, x1: 200, y1 }, paragraphs: paras(...lines), ...more });
const layout = { pages: [{ label: "i" }, { label: "ii" }] } as unknown as Parameters<typeof jacketTexts>[1];
const texts = (stories: JacketStory[], print: string[] = []) => jacketTexts(stories, layout, print);

describe("the texts of a jacket", () => {
  it("are those of some length that the pages do not have, each frame one", () => {
    const found = texts([
      story("title", 0, 10, ["山谷晨霧"]), story("isbn", 20, 40, ["ISBN 978-0-00-000000-0", "定價：港幣一百二十元正，全球發行，歡迎訂購"]),
      story("by", 50, 60, ["Design by Somebody of the North Bank"]), story("web", 70, 80, ["www.example-of-a-valley.com/the/book"]),
      story("known", 90, 120, [LINES[0]!]), story("author", 200, 240, ["林溪", LINES[1]!]),
    ], [LINES[0]!]);
    expect(found.map(({ id, page, text }) => [id, page, text])).toEqual([["author", "i", `林溪\n${LINES[1]}`]]);
  });

  it("go on in the next frame when it is right under, and are told once where the file has them twice", () => {
    const found = texts([story("a", 0, 20, [LINES[1]!]), story("b", 25, 40, [LINES[2]!]), story("c", 90, 99, [LINES[3]!]), story("again", 0, 20, [LINES[2]!], { page: 1 })]);
    expect(found.map(({ id, paragraphs }) => [id, paragraphs.length])).toEqual([["a", 2], ["c", 1]]);
  });
});

describe("the chapters of a jacket", () => {
  const all = texts([story("say", 0, 20, ["說明", LINES[0]!]), story("li", 100, 120, ["周岸", LINES[1]!]), story("lin", 200, 220, ["林溪", LINES[2]!]), story("ad", 300, 320, [LINES[3]!])]);

  it("are by what each was said to be, with the title of print or one that is added", () => {
    const made = jacketChapters(all, { ad: "other", li: "endorsement", lin: "endorsement", say: "reading" });
    expect(made.map(({ kind, title, isPrinted, paragraphs }) => [kind, title, isPrinted, paragraphs.length])).toEqual([["endorsement", "推薦語", false, 4], ["other", "書衣文字", false, 1], ["reading", "說明", true, 1]]);
    expect(jacketChapters(all, {})).toEqual([]);
  });

  it("are no longer left out, but for a second copy", () => {
    const left = ["周岸", LINES[1]!, "周岸"].map((text): LeftOut => ({ reason: "not-in-pdf", text, page: "i" }));
    expect(withoutJacket(left, all.filter(({ id }) => id === "li"))).toEqual([{ reason: "not-in-pdf", text: "周岸", page: "i" }]);
  });

  it("come before the first chapter and after the prefaces", () => {
    expect(["作者序　林溪", "自序", "推薦序 周岸", "前言"].map(isPreface)).toEqual([true, true, true, true]);
    expect(["第一章　山谷", "山谷的早晨", "上冊"].map(isPreface)).toEqual([false, false, false]);
  });
});
