import { describe, expect, it } from "vitest";
import { chapterNumber, findUnnumberedHeadings, parseChineseNumber, reviewChapterNumbers, type HeadingLevel } from "../src/rules/index.js";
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
    expect(reviewChapterNumbers(paragraphs, h(0, 4))).toEqual({ added: h(2), relevelled: [], gaps: [], doubtful: [] });
  });

  it("reports a hole nothing fills, inventing nothing", () => {
    const paragraphs = manuscript(["第一章", TEXT, "第二章已經說過這件事。", "第四章", TEXT]);
    expect(reviewChapterNumbers(paragraphs, h(0, 3))).toEqual({
      added: [],
      relevelled: [],
      gaps: [{ after: 0, before: 3, unit: "章", missing: [2, 3] }],
      doubtful: [],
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
    expect(reviewChapterNumbers(paragraphs, h(0, 2, 4, 6))).toEqual({ added: [], relevelled: [], gaps: [], doubtful: [] });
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

  const book = (n: number, title: (n: number) => string): string[] =>
    Array.from({ length: n }, (_, i) => [title(i + 1), TEXT]).flat();
  const prefixed = (n: number): string => `渡口紀事──第${"一二三四五六七八九十"[n - 1]}章──題${n}`;

  it("fills, levels and flags numbers behind a repeated prefix", () => {
    const texts = book(8, prefixed);
    texts.splice(10, 2);
    const headings: HeadingLevel[] = [
      { index: 0, level: 1 }, { index: 2, level: 1 }, { index: 6, level: 2 }, { index: 8, level: 1 },
      { index: 10, level: 1 }, { index: 12, level: 1 },
    ];
    expect(reviewChapterNumbers(manuscript(texts), headings)).toEqual({
      added: h(4),
      relevelled: h(6),
      gaps: [{ after: 8, before: 10, unit: "章", missing: [6] }],
      doubtful: [],
    });
  });

  it("does not take a prefix seen once or twice for a title", () => {
    const texts = ["第一章", TEXT, "他寫道：第二章", TEXT, "他寫道：第三章", TEXT, "第四章", TEXT];
    expect(reviewChapterNumbers(manuscript(texts), h(0, 6)).added).toEqual([]);
  });

  it("finds a whole unstyled sequence, prefixed, bracketed or plain", () => {
    const titles = [prefixed, (n: number) => `《第${n}回》`, (n: number) => `第${n}章　題${n}`];
    for (const title of titles) {
      expect(reviewChapterNumbers(manuscript(["第一集", ...book(5, title)]), h(0)).added).toEqual(h(1, 3, 5, 7, 9));
    }
  });

  it("puts chapters under volumes when there are several", () => {
    const paragraphs = manuscript(["第一卷", ...book(3, (n) => `第${n}章`), "第二卷", ...book(3, (n) => `第${n}章`)]);
    const levels = reviewChapterNumbers(paragraphs, h(0, 7)).added.map(({ level }) => level);
    expect(levels).toEqual([2, 2, 2, 2, 2, 2]);
  });

  it("needs three lines, in order, to make a sequence", () => {
    expect(reviewChapterNumbers(manuscript(book(2, (n) => `第${n}章`)), []).added).toEqual([]);
    expect(reviewChapterNumbers(manuscript(["第九章", TEXT, "第五章", TEXT, "第二章", TEXT]), []).added).toEqual([]);
  });

  it("takes 《題目》 lines for titles only in a book without other headings", () => {
    const texts = book(3, (n) => `《題${n}》`);
    expect(reviewChapterNumbers(manuscript(texts), []).added).toEqual(h(0, 2, 4));
    expect(reviewChapterNumbers(manuscript([...texts, "甲", "乙", "丙"]), h(6, 7, 8)).added).toEqual([]);
    expect(reviewChapterNumbers(manuscript(["《甲》", "《乙》", "《丙》", TEXT]), []).added).toEqual([]);
  });

  it("doubts sentences among headings only where chapters are numbered", () => {
    const paragraphs = manuscript([...book(10, prefixed), "你終於來了。", TEXT, "後記", TEXT]);
    paragraphs[20]!.bold = true;
    expect(reviewChapterNumbers(paragraphs, h(0, 2, 20, 22)).doubtful).toEqual([20]);
    expect(reviewChapterNumbers(manuscript(["你終於來了。", TEXT]), h(0)).doubtful).toEqual([]);
  });

  it("doubts a lone volume label before the chapters, but not one with a title or several", () => {
    const texts = (label: string): ParaInfo[] => manuscript([label, ...book(4, prefixed)]);
    expect(reviewChapterNumbers(texts("第一集"), h(0)).doubtful).toEqual([0]);
    expect(reviewChapterNumbers(texts("第一集 渡口"), h(0)).doubtful).toEqual([]);
    const volumes = manuscript(["第一集", ...book(3, prefixed), "第二集", ...book(3, prefixed)]);
    expect(reviewChapterNumbers(volumes, h(0, 7)).doubtful).toEqual([]);
  });
});

describe("reviewChapterNumbers at its edges", () => {
  it("ends on numbers no book counts to", () => {
    const paragraphs = manuscript(["第9007199254740992章", TEXT, "第9007199254740994章", TEXT]);
    expect(reviewChapterNumbers(paragraphs, h(0, 2))).toEqual({ added: [], relevelled: [], gaps: [], doubtful: [] });
    expect(chapterNumber("第9999章")).toEqual({ unit: "章", n: 9999 });
  });

  it("finds the lost first chapters of a later volume, no further back than the heading before", () => {
    const texts = ["第一章 甲", "第二章 乙", "第三章 丙", "第一章 丁", "第二章 戊", "第三章 己"].flatMap((title) => [title, TEXT]);
    expect(reviewChapterNumbers(manuscript(texts), h(0, 2, 4, 8, 10)).added).toEqual([{ index: 6, level: 1 }]);
    expect(reviewChapterNumbers(manuscript(texts), h(0, 2, 4, 10)).added).toEqual([{ index: 6, level: 1 }, { index: 8, level: 1 }]);
  });
});

describe("findUnnumberedHeadings", () => {
  const found = (texts: string[], ...headings: number[]) => findUnnumberedHeadings(manuscript(texts), h(...headings)).map(({ index }) => index);

  it("finds 番外, 後記 and the like between chapters", () => {
    const texts = ["代序", TEXT, "第一章", TEXT, "第二章", TEXT, "番外（一）", TEXT, "番外篇：渡口", TEXT, "附錄二", TEXT, "後記", TEXT, "跋", TEXT];
    expect(found(texts, 2, 4)).toEqual([0, 6, 8, 10, 12, 14]);
    expect(found(texts, 0, 2, 4, 12)).toEqual([6, 8, 10, 14]);
  });

  it("puts a part within a chapter one level lower", () => {
    const levels = (texts: string[], ...headings: number[]) =>
      findUnnumberedHeadings(manuscript(texts), h(...headings)).map(({ index, level }) => [index, level]);
    const texts = ["前言", TEXT, "第一章", TEXT, "後記", TEXT, "番外", TEXT, "第二章", TEXT, "楔子", TEXT, "結語", TEXT];
    expect(levels(texts, 2, 8)).toEqual([[0, 1], [4, 2], [6, 1], [10, 2], [12, 1]]);
    // The second volume counts from one again.
    const volumes = ["第一章", TEXT, "第二章", TEXT, "後記", TEXT, "前言", TEXT, "第一章", TEXT, "第二章", TEXT, "後記", TEXT];
    expect(levels(volumes, 0, 2, 8, 10)).toEqual([[4, 1], [6, 1], [12, 1]]);
  });

  it("goes by the chapters around it, whatever sections or volumes the book has", () => {
    const levels = (...lines: [string, (1 | 2 | 3)?][]) => {
      const texts = lines.flatMap(([text]) => [text, TEXT]);
      const headings = lines.flatMap(([, level], i) => (level ? [{ index: i * 2, level }] : []));
      return findUnnumberedHeadings(manuscript(texts), headings).map(({ index, level }) => [texts[index], level]);
    };
    expect(levels(["第一章", 1], ["前言"], ["第一節", 2], ["第二節", 2], ["後記"], ["第二章", 1], ["前言"], ["第一節", 2], ["後記"]))
      .toEqual([["前言", 2], ["後記", 2], ["前言", 2], ["後記", 1]]);
    expect(levels(["前言"], ["第一卷", 1], ["第一章", 2], ["後記"], ["番外"], ["第二章", 2], ["後記"], ["第二卷", 1], ["楔子"], ["第三章", 2], ["後記"]))
      .toEqual([["前言", 1], ["後記", 3], ["番外", 2], ["後記", 2], ["楔子", 2], ["後記", 1]]);
    expect(levels(["上卷", 1], ["楔子"], ["第一章", 2], ["後記"], ["下卷", 1], ["楔子"], ["第二章", 2]))
      .toEqual([["楔子", 2], ["後記", 1], ["楔子", 2]]);
    expect(levels(["上卷", 1], ["第一章", 2], ["第二章", 2], ["下卷", 1], ["楔子"])).toEqual([["楔子", 2]]);
    expect(levels(["第一章", 1], ["第二章", 1], ["第一節", 2], ["前言"])).toEqual([["前言", 2]]);
    expect(levels(["第一章", 1], ["第二章", 1], ["第一节", 2], ["前言"])).toEqual([["前言", 2]]);
    expect(levels(["第一章", 1], ["第一回", 1], ["後記"], ["第二章", 1])).toEqual([["後記", 1]]);
  });

  it("leaves entries of a list of contents, and 外傳 about another work", () => {
    expect(found(["後記\t123", TEXT, "後記", TEXT, "第一章", TEXT, "第二章", TEXT, "後記", TEXT], 4, 6, 8)).toEqual([]);
    expect(found(["第一章", TEXT, "第二章", TEXT, "外傳《渡口》：雨夜", TEXT, "外傳：雨夜", TEXT], 0, 2)).toEqual([6]);
  });

  it("leaves names, sentences and longer words", () => {
    const texts = ["第一章", TEXT, "跋涉", TEXT, "序曲", TEXT, "後記得帶傘", TEXT, "前言：他說不下去了。", TEXT, "某某｜後記", TEXT, "第二章", TEXT];
    expect(found(texts, 0, 12)).toEqual([]);
  });

  it("leaves a typed list of contents, and a book without chapters", () => {
    expect(found(["前言", "第一章", "後記", TEXT, "第一章", TEXT, "第二章", TEXT], 4, 6)).toEqual([]);
    expect(found(["後記", TEXT], 1)).toEqual([]);
  });
});
