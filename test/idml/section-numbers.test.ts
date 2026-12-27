import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { sectionNumber } from "../../src/idml/section-numbers.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋，孩子在後面數着鐘聲。", "細雨落在屋簷，孩子數着鐘聲等候天亮，船夫收起了漁網。", "林間小路通向湖邊，船夫收起了漁網，燈塔的光掃過海面。"];
const STYLES = `<ParagraphStyle Self="ParagraphStyle/c" Name="c" Justification="CenterAlign"/><ParagraphStyle Self="ParagraphStyle/h2" Name="標題2"/>`;
/** Each line of a page: "#" before a title, "@" before one set in the middle, "=" before one in a style of titles. */
async function make(pages: string[][]): Promise<{ read: IdmlBook; pdf: ReturnType<typeof fakePdf> }> {
  const set = (line: string): [string, { style?: string; size?: number }] => (line[0] === "#" ? [line.slice(1), { size: 20 }] : line[0] === "@" ? [line.slice(1), { style: "c" }] : line[0] === "=" ? [line.slice(1), { style: "h2" }] : [line, {}]);
  const pdf = fakePdf(pages.map((lines) => lines.map((line, i): [number, number, string] => [40, 80 + i * 30, set(line)[0]])));
  const read = await readIdml({ idml: await makeIdml({ pages: pages.length, styles: STYLES, stories: Object.fromEntries(pages.map((lines, i) => [`s${i}`, lines.map((line) => para(...set(line))).join("")])), items: pages.map((_, page) => ({ page, story: `s${page}`, box: [40, 60, 360, 580] as [number, number, number, number] })) }), pdf });
  return { read, pdf };
}
const book = (...numbers: string[]): string[][] => ["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, ...numbers.flatMap((one, i) => [one, LINES[i % 3]!])]);
const titles = ({ infos }: IdmlBook): string[] => infos.filter(({ headingLevel }) => headingLevel).map(({ headingLevel, text }) => `${headingLevel} ${text}`);
const warned = ({ report }: IdmlBook): string | undefined => report.find(({ code }) => code === "sections-unsure")?.detail;

describe("numbers alone over the sections of a chapter", () => {
  it("are titles under that of their chapter, however they are written", async () => {
    for (const own of [["1", "2", "3"], ["一", "二"], ["（一）", "（二）"], ["I", "II", "III"], ["１", "２"]]) {
      const { read } = await make(book(...own.map((one) => `@${one}`)));
      expect(titles(read).slice(0, own.length + 1)).toEqual(["1 山谷的燈", ...own.map((one) => `2 ${one}`)]);
      expect(warned(read)).toBeUndefined();
      expect(read.titleGroups.filter(({ isSection }) => isSection).map(({ own: all }) => all.length)).toEqual([own.length * 3]);
    }
  });

  it("are in no contents however deep it goes, and start no page", async () => {
    const { read, pdf } = await make(book("@1", "@2"));
    const { outline, epub } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, splitLevels: [1, 2], navLevel: 4 }, await nodeImageProcessor());
    expect(outline.map(({ title, children }) => [title, children?.length ?? 0])).toEqual([["山谷的燈", 0], ["渡口與漁網", 0], ["石塔之夜", 0]]);
    expect(epub.length).toBeGreaterThan(0);
  });

  it("are text with a warning where one is missing or it is alone", async () => {
    for (const own of [["@1", "@3"], ["@1"], ["@2", "@1"]]) {
      const { read } = await make(book(...own));
      expect(titles(read)).toEqual(["1 山谷的燈", "1 渡口與漁網", "1 石塔之夜"]);
      expect(warned(read)).toContain(own[0]!.slice(1));
    }
  });

  it("are none of questions, of the text as it runs, or of years", async () => {
    const asked = ["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, "@1", "牧人為何走過木橋？", "@2", "船夫何時收起漁網？"]);
    for (const pages of [asked, book("1", "2"), book("@1984", "@1985")]) {
      const { read } = await make(pages);
      expect(titles(read)).toEqual(["1 山谷的燈", "1 渡口與漁網", "1 石塔之夜"]);
      expect(warned(read)).toBeUndefined();
    }
  });

  it("are read from many signs, but not from the number of a chapter", () => {
    expect(["Ⅳ", "iv", "XIV", "③", "十二", "12.", "第三章", "0", "xyz", "山"].map((one) => sectionNumber(one)?.n)).toEqual([4, 4, 14, 3, 12, 12, undefined, undefined, undefined, undefined]);
  });
});

describe("lines that only the name of their style calls titles", () => {
  it("are text where print sets them as the text, to be ticked by hand", async () => {
    const { read } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, LINES[0]!, "=牧人過橋", LINES[1]!, LINES[2]!]));
    expect(titles(read).filter((one) => one.includes("牧人"))).toEqual([]);
    expect(read.possible.flatMap(({ own }) => own.map((at) => read.infos[at]!.text))).toEqual(["牧人過橋", "牧人過橋", "牧人過橋"]);
  });

  it("are text where they are sentences", async () => {
    const { read } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, LINES[0]!, "=牧人走過木橋。", LINES[1]!]));
    expect(titles(read).some((one) => one.includes("牧人"))).toBe(false);
    expect(read.possible).toEqual([]);
  });
});
