import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { joinTitles } from "../../src/idml/broken-titles.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { sectionNumber } from "../../src/idml/section-numbers.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋，孩子在後面數着鐘聲。", "細雨落在屋簷，孩子數着鐘聲等候天亮，船夫收起了漁網。", "林間小路通向湖邊，船夫收起了漁網，燈塔的光掃過海面。"];
const STYLES = `<ParagraphStyle Self="ParagraphStyle/c" Name="c" Justification="CenterAlign"/><ParagraphStyle Self="ParagraphStyle/h2" Name="標題2"/><ParagraphStyle Self="ParagraphStyle/h3" Name="標題3" SpaceAfter="12"/>`;
/** Each line of a page: "#" before a title, "@" before one set in the middle, "=" before one in a style of titles, "+" before one that is larger too, "~" before one with room under it. */
async function make(pages: string[][]): Promise<{ read: IdmlBook; pdf: ReturnType<typeof fakePdf> }> {
  const set = (line: string): [string, { style?: string; size?: number }] => (line[0] === "#" ? [line.slice(1), { size: 20 }] : line[0] === "@" ? [line.slice(1), { style: "c" }] : line[0] === "=" ? [line.slice(1), { style: "h2" }] : line[0] === "+" ? [line.slice(1), { style: "h2", size: 16 }] : line[0] === "~" ? [line.slice(1), { style: "h3" }] : [line, {}]);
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
    const { contents, outline } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, options: { splitLevels: [1, 2], navLevel: 4 } }, await nodeImageProcessor());
    for (const all of [contents, outline]) expect(all.map(({ title }) => title)).toEqual(["山谷的燈", "渡口與漁網", "石塔之夜"]);
    expect(new Set(contents.map(({ file }) => file)).size).toBe(3);
  });

  it("are titles as others are once joined by hand to what follows", async () => {
    const { read, pdf } = await make(book("@1", "@2").map((lines) => lines.flatMap((line) => (line === "@1" ? [line, "燈下的人"] : [line]))));
    const at = read.infos.findIndex(({ text }) => text === "1");
    joinTitles(read, at, at + 1);
    const { contents } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, structure: [{ index: at, role: "h2" }], options: { navLevel: 2 } }, await nodeImageProcessor());
    expect(contents.map(({ title }) => title)).toEqual(["山谷的燈", "1\u3000燈下的人", "渡口與漁網", "石塔之夜"]);
  });

  it("leave a small title after them where it is, and in the contents", async () => {
    const { read, pdf } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, "@1", LINES[0]!, "+燈下的人", LINES[1]!, "@2", LINES[2]!]));
    expect(titles(read).slice(0, 4)).toEqual(["1 山谷的燈", "2 1", "2 燈下的人", "2 2"]);
    const { contents } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, options: { navLevel: 2 } }, await nodeImageProcessor());
    expect(contents.slice(0, 2).map(({ title }) => title)).toEqual(["山谷的燈", "燈下的人"]);
  });

  it("are in their order though one stands over what is no text", async () => {
    const { read } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, "@1", LINES[0]!, "@2", "+燈下的人", LINES[1]!, "@3", LINES[2]!]));
    expect(titles(read).slice(0, 5)).toEqual(["1 山谷的燈", "2 1", "2 2", "2 燈下的人", "2 3"]);
    expect(warned(read)).toBeUndefined();
  });

  it("stay titles where they are set as such, though one is missing", async () => {
    const { read } = await make(book("+1", "+2", "+4"));
    expect(titles(read).slice(0, 4)).toEqual(["1 山谷的燈", "2 1", "2 2", "2 4"]);
    expect([read.sections.size, warned(read)]).toEqual([9, expect.stringContaining("4")]);
  });

  it("are in no contents and told of where a chapter goes on from the one before with one missing", async () => {
    const pages = [["#山谷的燈", "+1", LINES[0]!, "+燈下的人", LINES[1]!, "+2", LINES[2]!], ["#渡口與漁網", "+4", LINES[0]!, "+船上的人", LINES[1]!, "+5", LINES[2]!], ["#石塔之夜", LINES[0]!]];
    const { read, pdf } = await make(pages);
    expect(titles(read)).toEqual(["1 山谷的燈", "2 1", "2 燈下的人", "2 2", "1 渡口與漁網", "2 4", "2 船上的人", "2 5", "1 石塔之夜"]);
    expect(warned(read)?.split("\n").map((line) => line.at(-1))).toEqual(["4", "5"]);
    const { contents } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, options: { splitLevels: [1, 2], navLevel: 2 } }, await nodeImageProcessor());
    expect(contents.map(({ title }) => title)).toEqual(["山谷的燈", "燈下的人", "渡口與漁網", "船上的人", "石塔之夜"]);
  });

  it("leave those with names as they are, though bare ones of the next chapter go on from them", async () => {
    const { read, pdf } = await make([["#山谷的燈", ...["渡口", "木橋", "漁網"].flatMap((name, i) => [`+${i + 1}`, `+${name}`, LINES[i]!])], ["#石塔之夜", "+4", LINES[0]!, "+5", LINES[1]!], ["#鐘聲", LINES[0]!]]);
    const { contents } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, options: { navLevel: 2 } }, await nodeImageProcessor());
    expect(contents.map(({ title }) => title)).toEqual(["山谷的燈", "1\u3000渡口", "2\u3000木橋", "3\u3000漁網", "石塔之夜", "鐘聲"]);
  });

  it("are chapters and told of where each opens a page and one is missing", async () => {
    const parts = ["春之部", "秋之部", "冬之部"];
    // Whether the name of their style calls them titles or not.
    for (const sign of ["+", "@"]) {
      const { read } = await make([["目錄", ...parts.map((name, i) => `${name} ${i * 4 + 2}`)], ...parts.flatMap((name) => [[`#${name}`], [`${sign}1`, LINES[0]!], [`${sign}2`, LINES[1]!], [`${sign}4`, LINES[2]!]])]);
      expect(titles(read).slice(0, 4)).toEqual(["1 春之部", "2 1", "2 2", "2 4"]);
      expect([read.sections.size, warned(read)]).toEqual([0, expect.stringContaining("4")]);
    }
  });

  it("are one title with the name right after them, though one is missing", async () => {
    const { read, pdf } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, "+1", LINES[0]!, "+2", LINES[1]!, "+4", "+燈下的人", LINES[2]!]));
    const { contents } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, options: { navLevel: 2 } }, await nodeImageProcessor());
    expect(contents.slice(0, 2).map(({ title }) => title)).toEqual(["山谷的燈", "4\u3000燈下的人"]);
  });

  it("are told of where all have a name right after them and one is missing", async () => {
    const names = ["燈下的人", "船上的人", "石塔", "木橋"];
    const chapters = (numbers: number[]): string[][] => ["山谷的燈", "渡口與漁網"].map((name, i) => [`#${name}`, ...[0, 1].flatMap((n) => [`+${numbers[i * 2 + n]}`, `+${names[i * 2 + n]}`, LINES[n]!])]);
    const { read, pdf } = await make([...chapters([1, 2, 4, 5]), ["#石塔之夜", LINES[0]!]]);
    expect([read.sections.size, warned(read)?.split("\n").map((line) => line.at(-1))]).toEqual([0, ["4", "5"]]);
    const { contents } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, options: { navLevel: 2 } }, await nodeImageProcessor());
    expect(contents.map(({ title }) => title)).toEqual(["山谷的燈", "1\u3000燈下的人", "2\u3000船上的人", "渡口與漁網", "4\u3000石塔", "5\u3000木橋", "石塔之夜"]);
    for (const numbers of [[1, 2, 3, 4], [1, 2, 1, 2]]) expect(warned((await make([...chapters(numbers), ["#石塔之夜", LINES[0]!]])).read)).toBeUndefined();
  });

  it("are text with a warning where one is missing or it is alone", async () => {
    for (const own of [["@1", "@3"], ["@1"], ["@2", "@1"]]) {
      const { read } = await make(book(...own));
      expect(titles(read)).toEqual(["1 山谷的燈", "1 渡口與漁網", "1 石塔之夜"]);
      expect(warned(read)).toContain(own[0]!.slice(1));
    }
  });

  it("go on from the chapter before, be it with one number", async () => {
    const pages = [["#山谷的燈", "@1", LINES[0]!, "@2", LINES[1]!], ["#渡口與漁網", "@3", LINES[2]!, "@4", LINES[0]!], ["#石塔之夜", "@5", LINES[1]!]];
    const { read } = await make(pages);
    expect(titles(read)).toEqual(["1 山谷的燈", "2 1", "2 2", "1 渡口與漁網", "2 3", "2 4", "1 石塔之夜", "2 5"]);
    expect([read.sections.size, warned(read)]).toEqual([5, undefined]);
  });

  it("are chapters where each opens a page, in the contents only as deep as someone has it below the parts of the printed list", async () => {
    const parts = ["春之部", "秋之部", "冬之部"];
    const pages = [["目錄", ...parts.map((name, i) => `${name} ${i * 3 + 2}`)], ...parts.flatMap((name) => [[`#${name}`], ["#1", LINES[0]!], ["#2", LINES[1]!]])];
    const { read, pdf } = await make(pages);
    expect(titles(read)).toEqual(parts.flatMap((name) => [`1 ${name}`, "2 1", "2 2"]));
    expect([read.sections.size, read.contentsLevel]).toEqual([0, 1]);
    const built = async (navLevel?: 2) => (await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, options: { splitLevels: [1, 2], navLevel } }, await nodeImageProcessor())).contents;
    expect((await built()).map(({ title }) => title)).toEqual(parts);
    const contents = await built(2);
    expect(contents.map(({ title }) => title)).toEqual(parts.flatMap((name) => [name, "1", "2"]));
    expect(new Set(contents.map(({ file }) => file.split("#")[0])).size).toBeGreaterThan(3);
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
    expect(sectionNumber("(i)")!.way).not.toBe(sectionNumber("i")!.way);
    expect(["Ⅳ", "iv", "XIV", "③", "十二", "12.", "第三章", "0", "xyz", "山"].map((one) => sectionNumber(one)?.n)).toEqual([4, 4, 14, 3, 12, 12, undefined, undefined, undefined, undefined]);
  });
});

describe("lines that only the name of their style calls titles", () => {
  it("are text where print sets them as the text, to be ticked by hand", async () => {
    const { read } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, LINES[0]!, "=牧人過橋", LINES[1]!, LINES[2]!]));
    expect(titles(read).filter((one) => one.includes("牧人"))).toEqual([]);
    expect(read.possible.flatMap(({ own }) => own.map((at) => read.infos[at]!.text))).toEqual(["牧人過橋", "牧人過橋", "牧人過橋"]);
  });

  it("are titles where print has room under them", async () => {
    const { read } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, LINES[0]!, "~牧人過橋", LINES[1]!, LINES[2]!]));
    expect(titles(read).filter((one) => one.includes("牧人"))).toHaveLength(3);
  });

  it("are all offered, however long they are", async () => {
    const long = "牧人趕着羊群走過木橋的那個早晨我們都在山谷裏等候";
    const { read } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, LINES[0]!, `=${long}`, LINES[1]!, LINES[2]!]));
    expect(titles(read)).toHaveLength(3);
    expect(read.possible.flatMap(({ own }) => own.map((at) => read.infos[at]!.text))).toEqual([long, long, long]);
  });

  it("are text where they are sentences no larger than the text, to be ticked by hand", async () => {
    const { read } = await make(["山谷的燈", "渡口與漁網", "石塔之夜"].map((name) => [`#${name}`, LINES[0]!, "=牧人走過木橋。", LINES[1]!]));
    expect(titles(read).some((one) => one.includes("牧人"))).toBe(false);
    expect(read.possible.map(({ own }) => own.length)).toEqual([3]);
  });

  it("are titles where they are sentences that are larger or open a page", async () => {
    const names = ["我走了。", "你還在。", "他回來了。"];
    for (const sign of ["=", "+"]) expect(titles((await make(names.map((name) => [`${sign}${name}`, LINES[0]!, LINES[1]!]))).read).map((one) => one.slice(2))).toEqual(names);
    expect(titles((await make([[LINES[0]!, ...names.flatMap((name) => [`+${name}`, LINES[1]!])]])).read).map((one) => one.slice(2))).toEqual(names);
  });
});
