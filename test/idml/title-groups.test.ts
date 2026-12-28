import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { titleInfos } from "../../src/idml/headings.js";
import { readIdml } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { partsOf } from "../../src/idml/title-groups.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const LINE = "晨霧籠罩山谷，牧人趕着羊群走過木橋，孩子在後面數着鐘聲，等候天亮。";
/** How each line is set by the sign before it: parts and chapters are on the printed list, the others are not. */
const SIGNS: Record<string, [size: number, style: string]> = { "!": [12, "t"], "%": [24, "c"], "#": [18, "c"], "@": [13, "c"], "+": [11.5, "b"], "-": [10, "b"], "": [10, "t"] };
const STYLES = `<ParagraphStyle Self="ParagraphStyle/c" Name="c" Justification="CenterAlign" FontStyle="Bold"/><ParagraphStyle Self="ParagraphStyle/b" Name="b" FontStyle="Bold"/><ParagraphStyle Self="ParagraphStyle/t" Name="t"/>`;

/** Reads a book of these pages, the first of which is its printed contents; what is after a line "[" stands in a box. */
async function read(pages: string[][]) {
  const parsed = pages.map((lines) => lines.filter((line) => line !== "[").map((line) => {
    const [, sign = "", text = ""] = /^([!%#@+-]?)(.*)$/.exec(line)!;
    return { sign, text };
  }));
  const frames = parsed.flatMap((lines, page) => {
    const at = pages[page]!.indexOf("[");
    const text = { id: `s${page}`, page, from: 0, lines: at < 0 ? lines : lines.slice(0, at), isBox: false };
    return at < 0 ? [text] : [text, { id: `b${page}`, page, from: at, lines: lines.slice(at), isBox: true }];
  });
  const idml = await makeIdml({
    pages: pages.length, styles: STYLES,
    stories: Object.fromEntries(frames.map(({ id, lines }) => [id, lines.map(({ sign, text }) => para(text, { size: SIGNS[sign]![0], style: SIGNS[sign]![1] })).join("")])),
    items: frames.map(({ id, page, from, lines, isBox }) => ({ page, story: id, box: [40, 60 + from * 30, 360, 60 + (from + lines.length) * 30] as [number, number, number, number], ...(isBox && { drawn: 'StrokeColor="Color/Black" StrokeWeight="1"' }) })),
  });
  const pdf = fakePdf(parsed.map((lines) => lines.map(({ text }, i): [number, number, string] => [40, 80 + i * 30, text])));
  const book = await readIdml({ idml, pdf });
  const levels = Object.fromEntries(book.infos.filter(({ index }) => !book.contents.has(index)).map(({ text, headingLevel }) => [text, headingLevel]));
  return { book, pdf, levels };
}

const LIST = ["目錄", "!春之部 1", "木橋 2", "燈塔 3", "!秋之部 4", "渡口 5", "石塔 6"];
const chapter = (title: string, ...more: string[]): string[] => [`#${title}`, LINE, ...more.flatMap((one) => [one, LINE])];
const BOOK = [
  LIST, ["%春之部"], chapter("木橋", "@引子", "+一、橋上", "-橋的名字", "+二、橋下", "-橋的歲數"), chapter("燈塔", "@起點", "+一、塔上", "-塔的名字", "+二、塔下"),
  ["%秋之部"], chapter("渡口", "@開端", "+一、岸上", "-岸的名字", "+二、岸下"), chapter("石塔", "@緣起", "+一、石上", "-石的名字"),
];

describe("titles that only their looks tell", () => {
  it("have the levels under those of the printed contents, by which are within which", async () => {
    const { book, levels } = await read(BOOK);
    expect(levels).toMatchObject({ 春之部: 1, 木橋: 2, 引子: 3, 起點: 3, "一、橋上": 4, "二、岸下": 4, 橋的名字: 0, 石的名字: 0 });
    expect(book.contentsLevel).toBe(2);
    expect(book.titleGroups.map(({ level, own }) => [level, own.length])).toEqual([[1, 2], [2, 4], [3, 4], [4, 7]]);
    expect(book.parts.map(({ own, chapters }) => [own, ...chapters].map((at) => textOf(book.paragraphs[at]!)))).toEqual([["春之部", "木橋", "燈塔"], ["秋之部", "渡口", "石塔"]]);
  });
  it("make parts only of those whose titles open pages, not of a preface with sections", () => {
    const infos = ([[1, true], [2, false], [2, false], [1, true], [2, true], [2, true], [2, false], [1, true]] as const).map(([headingLevel, pageBreakBefore], index) => ({ index, headingLevel, pageBreakBefore, text: "渡口" }));
    expect(partsOf(infos as unknown as Parameters<typeof partsOf>[0], new Map())).toEqual([{ own: 3, chapters: [4, 5, 6] }]);
  });
  it("are no prefaces or afterwords, though their sections open pages, but 序章 and 附錄 are", () => {
    const own = (text: string): number => {
      const infos = [text, "渡口", "石塔"].map((one, index) => ({ index, text: one, headingLevel: index ? 2 : 1, pageBreakBefore: true }));
      return partsOf(infos as unknown as Parameters<typeof partsOf>[0], new Map()).length;
    };
    expect(["前言", "前　言", "譯者後記", "第一部後記", "自序　山谷", "自序——內部通訊"].map(own)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(["序章：山谷", "序幕", "尾聲", "附錄", "番外篇", "春之部", "秩序"].map(own)).toEqual([1, 1, 1, 1, 1, 1, 1]);
  });
  it("are none where they number a list, or name a passage", async () => {
    const listed = BOOK.map((lines) => lines.map((line) => line.replace(/^-.*(..)$/, "-1. $1的事")));
    expect((await read(listed)).levels).toMatchObject({ "一、橋上": 4, "1. 名字的事": 0 });
    const passages = [LIST, ["%春之部"], chapter("木橋", "+路加福音廿二章 24~27 節"), chapter("燈塔", "+約翰福音十三章3~5節", "+塔上的人"), ["%秋之部"], chapter("渡口", "+岸上的人"), chapter("石塔", "+石上的人")];
    expect((await read(passages)).levels).toMatchObject({ "路加福音廿二章 24~27 節": 0, 塔上的人: 3 });
  });
  it("are kept where they end in a number that is no passage", async () => {
    const numbered = [LIST, ["%春之部"], chapter("木橋", "+木橋功略 101"), chapter("燈塔", "+燈塔2008", "+練習 12"), ["%秋之部"], chapter("渡口", "+王上八 23-53"), chapter("石塔", "+詩篇 24:3")];
    expect((await read(numbered)).levels).toMatchObject({ "木橋功略 101": 3, 燈塔2008: 3, "練習 12": 3, "王上八 23-53": 0, "詩篇 24:3": 0 });
  });
  it("are in the contents as deep as the listed titles go, by the levels chosen", async () => {
    const { book, pdf } = await read(BOOK);
    const at = (text: string): number => book.infos.findIndex((one) => one.text === text && !book.contents.has(one.index));
    const titlesBy = async (structure: { index: number; role: "h1" | "h2" | "h3" | "h4" }[]): Promise<string[]> =>
      (await buildIdmlWith({ book, pdf, meta: { title: "書", author: "人" } as never, structure }, await nodeImageProcessor())).contents.map(({ title }) => title);
    const lower = [["春之部", "h2"], ["秋之部", "h2"], ["木橋", "h3"], ["燈塔", "h3"], ["渡口", "h3"], ["石塔", "h3"]].map(([text, role]) => ({ index: at(text!), role: role as "h2" }));
    expect(await titlesBy(lower)).toEqual(expect.arrayContaining(["春之部", "木橋", "石塔"]));
    expect(await titlesBy(lower)).not.toContain("一、橋上");
  });
  it("are of the box that they stand in with its text, unless that is most of the chapter", async () => {
    // The same box on many pages would be of their design.
    const boxed = (more: string[], own: string[]): string[][] => BOOK.map((lines) => (lines[0] === "#木橋" || lines[0] === "#渡口" ? [lines[0], LINE, "@引言", ...more, "[", "+小題", ...own] : lines));
    const levelsIn = async (pages: string[][]): Promise<number[]> => (await read(pages)).book.infos.filter(({ text }) => text === "小題" || text === "引言").map(({ headingLevel }) => headingLevel);
    expect(await levelsIn(boxed([LINE, LINE, LINE], [LINE, LINE]))).toEqual([3, 0, 3, 0]);
    expect(await levelsIn(boxed([], [LINE, LINE, LINE, LINE]))).toEqual([3, 4, 3, 4]);
  });
  it("are four levels in the EPUB, whose contents go as deep as those of print", async () => {
    const { book, pdf } = await read(BOOK);
    const { contents } = await buildIdmlWith({ book, pdf, meta: { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"] }, await nodeImageProcessor());
    expect(contents.map(({ title, level }) => [title, level])).toEqual([["春之部", 1], ["木橋", 2], ["燈塔", 2], ["秋之部", 1], ["渡口", 2], ["石塔", 2]]);
  });
});

describe("the order of the printed contents", () => {
  it("is told of only where its page numbers have another than the book", async () => {
    const codes = async (pages: string[][]) => (await read(pages)).book.report.filter(({ code }) => code === "contents-order").map(({ message, detail }) => [message, detail]);
    expect(await codes(BOOK)).toEqual([]);
    const columns = [["目錄", "渡口 5", "石塔 6", "!秋之部 4", "!春之部 1", "木橋 2", "燈塔 3"], ...BOOK.slice(1)];
    expect(await codes(columns)).toEqual([]);
    const other = [["目錄", "!春之部 1", "木橋 3", "燈塔 2", "!秋之部 4", "渡口 5", "石塔 6"], ...BOOK.slice(1)];
    expect(await codes(other)).toEqual([[expect.stringContaining("有 1 項的次序"), expect.stringMatching(/木橋|燈塔/)]]);
  });
});

describe("titles in two paragraphs", () => {
  const made = async (sets: [string, ...string[]][], ...under: string[]) => {
    const names = ["木橋", "燈塔", "渡口", "石塔"];
    const { book } = await read([LIST, ["%春之部"], ...names.slice(0, 2).map((name, i) => [`#${name}`, ...(i ? [] : under), LINE, ...sets[i]!, LINE]), ["%秋之部"], ...names.slice(2).map((name, i) => [`#${name}`, LINE, ...sets[i + 2]!, LINE])]);
    return { said: titleInfos(book).filter(({ index, headingLevel }) => headingLevel && !book.contents.has(index)).map(({ text }) => text.replace(/\s+/g, " ")), unproven: book.unproven.size };
  };

  it("are one after a colon or a word that needs a name, and told of", async () => {
    const { said, unproven } = await made([["@引子", LINE, "@綜合分析：", "@橋與山谷"], ["@起點", LINE, "@結語", "@燈塔仍然亮着"], ["@開端", LINE, "@綜合分析：", "@渡口與湖"], ["@緣起", LINE, "@結語", "@石塔的影子"]]);
    expect(said).toEqual(["春之部", "木橋", "引子", "綜合分析：橋與山谷", "燈塔", "起點", "結語 燈塔仍然亮着", "秋之部", "渡口", "開端", "綜合分析：渡口與湖", "石塔", "緣起", "結語 石塔的影子"]);
    expect(unproven).toBe(4);
  });

  it("stay two where the next is set otherwise", async () => {
    const { said } = await made([["@結語", "+橋與山谷"], ["@結語", "+燈塔仍然亮着"], ["@結語", "+渡口與湖"], ["@結語", "+石塔的影子"]]);
    expect(said.filter((one) => one === "結語")).toHaveLength(4);
  });

  it("are one with the name in another language, in brackets", async () => {
    const { said } = await made([["@引子"], ["@起點"], ["@開端"], ["@緣起"]], "#(The Bridge)");
    expect(said).toContain("木橋 (The Bridge)");
  });
});
