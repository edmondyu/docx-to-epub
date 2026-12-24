import { describe, expect, it } from "vitest";
import { chapterNumber, parseChineseNumber, reviewChapterNumbers, type HeadingLevel } from "../src/rules/index.js";
import type { ParaInfo } from "../src/types.js";

const manuscript = (texts: string[]): ParaInfo[] =>
  texts.map((text, index) => ({
    index,
    text,
    styleId: "a",
    styleName: "Normal",
    headingLevel: 0,
    fontSizePt: 12,
    bold: false,
    centered: false,
    pageBreakBefore: false,
    inTable: false,
    hasImage: false,
  }));

const TEXT = "雨下了整夜，屋簷的水一直滴到天亮才停。";
const h = (...indexes: number[]): HeadingLevel[] => indexes.map((index) => ({ index, level: 1 }));

describe("parseChineseNumber", () => {
  it.each([
    ["七十八", 78], ["十", 10], ["十二", 12], ["二十", 20], ["廿一", 21], ["卅", 30], ["一百零三", 103],
    ["一百一十", 110], ["兩百", 200], ["一〇三", 103], ["78", 78], ["７８", 78],
  ])("reads %s as %i", (text, n) => expect(parseChineseNumber(text)).toBe(n));

  it("refuses what is no number", () => {
    expect(parseChineseNumber("")).toBeNull();
    expect(parseChineseNumber("甲")).toBeNull();
  });
});

describe("chapterNumber", () => {
  it("reads numbered titles, spaced or not", () => {
    expect(chapterNumber("第七十八章")).toEqual({ unit: "章", n: 78 });
    expect(chapterNumber(" 第 3 回　渡口 ")).toEqual({ unit: "回", n: 3 });
    expect(chapterNumber("第三章：誰在敲門？")).toEqual({ unit: "章", n: 3 });
  });

  it.each(["第三章已經說過這件事。", "第三章　渡口\t27", "第三章 渡口⋯⋯⋯ 27", `第三章${"長".repeat(40)}`, "三章", "第一次見面"])(
    "refuses %s",
    (text) => expect(chapterNumber(text)).toBeNull(),
  );
});

describe("reviewChapterNumbers", () => {
  it("fills a hole with the paragraph that carries the number", () => {
    const paragraphs = manuscript(["第一章", TEXT, "第二章", TEXT, "第三章", TEXT]);
    expect(reviewChapterNumbers(paragraphs, h(0, 4))).toEqual({ added: h(2), relevelled: [], gaps: [] });
  });

  it("reports a hole nothing fills, inventing nothing", () => {
    const paragraphs = manuscript(["第一章", TEXT, "第二章已經說過這件事。", "第四章", TEXT]);
    expect(reviewChapterNumbers(paragraphs, h(0, 3))).toEqual({
      added: [],
      relevelled: [],
      gaps: [{ after: 0, before: 3, unit: "章", missing: [2, 3] }],
    });
  });

  it("finds chapters missed at either end", () => {
    const paragraphs = manuscript(["第一章", TEXT, "第二章", TEXT, "第三章", TEXT, "第四章", TEXT]);
    expect(reviewChapterNumbers(paragraphs, h(2, 4)).added).toEqual(h(0, 6));
  });

  it("skips a typed contents list", () => {
    const paragraphs = manuscript(["目錄", "第一章", "第二章", "第三章", TEXT, "第一章", TEXT, "第二章", TEXT, "第三章", TEXT]);
    expect(reviewChapterNumbers(paragraphs, h(7, 9)).added).toEqual(h(5));
  });

  it("takes numbering that starts again as a new volume", () => {
    const paragraphs = manuscript(["第一章", TEXT, "第二章", TEXT, "第一章", TEXT, "第二章", TEXT]);
    expect(reviewChapterNumbers(paragraphs, h(0, 2, 4, 6))).toEqual({ added: [], relevelled: [], gaps: [] });
  });

  it("gives numbered headings the level most of their unit have", () => {
    const paragraphs = manuscript(["第一卷", "第一章", TEXT, "第二章", TEXT, "第三章", TEXT]);
    const headings: HeadingLevel[] = [
      { index: 0, level: 1 }, { index: 1, level: 2 }, { index: 3, level: 2 }, { index: 5, level: 1 },
    ];
    expect(reviewChapterNumbers(paragraphs, headings).relevelled).toEqual([{ index: 5, level: 2 }]);
  });

  it("leaves a split vote and a lone numbered heading alone", () => {
    const paragraphs = manuscript(["第一章", TEXT, "第二章", TEXT]);
    expect(reviewChapterNumbers(paragraphs, [{ index: 0, level: 1 }, { index: 2, level: 2 }]).relevelled).toEqual([]);
    expect(reviewChapterNumbers(paragraphs, h(0)).added).toEqual([]);
  });

  it("ignores numbered lines inside tables", () => {
    const paragraphs = manuscript(["第一章", TEXT, "第二章", TEXT, "第三章", TEXT]);
    paragraphs[2]!.inTable = true;
    expect(reviewChapterNumbers(paragraphs, h(0, 4)).gaps).toHaveLength(1);
  });
});
