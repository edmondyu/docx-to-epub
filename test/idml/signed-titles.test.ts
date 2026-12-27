import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋，孩子在後面數着鐘聲。", "細雨落在屋簷，孩子數着鐘聲等候天亮，船夫收起了漁網。", "林間小路通向湖邊，船夫收起了漁網，燈塔的光掃過海面。"];
/** A book of one story, "#" before the title of each chapter. */
async function make(pages: string[][]): Promise<{ read: IdmlBook; pdf: ReturnType<typeof fakePdf> }> {
  const plain = (line: string): string => line.replace(/^#/, "");
  const pdf = fakePdf(pages.map((lines) => lines.map((line, i): [number, number, string] => [40, 80 + i * 30, plain(line)])));
  const read = await readIdml({ idml: await makeIdml({ pages: pages.length, stories: Object.fromEntries(pages.map((lines, i) => [`s${i}`, lines.map((line) => para(plain(line), line[0] === "#" ? { size: 20 } : {})).join("")])), items: pages.map((_, page) => ({ page, story: `s${page}`, box: [40, 60, 360, 580] as [number, number, number, number] })) }), pdf });
  return { read, pdf };
}
const around = (...piece: string[]): string[][] => [["#山谷的燈", LINES[0]!, LINES[1]!], piece, ["#渡口與漁網", LINES[1]!], ["#石塔之夜", LINES[2]!]];
const titles = ({ infos }: IdmlBook): string[] => infos.filter(({ headingLevel }) => headingLevel).map(({ headingLevel, text }) => `${headingLevel} ${text}`);
const maybe = ({ possible, infos }: IdmlBook): string[] => possible.flatMap(({ own }) => own.map((at) => infos[at]!.text));
const CHAPTERS = ["1 山谷的燈", "1 渡口與漁網", "1 石塔之夜"];

describe("the title of a signed piece in a chapter", () => {
  it("is under that of the chapter, in its file and in no contents but a deeper one, and told of", async () => {
    for (const by of ["文／林溪（山谷日報記者）", "林溪 著", "◎林溪"]) {
      const { read, pdf } = await make(around("鐘聲現象：一本書如何傳遍山谷", by, LINES[2]!));
      expect(titles(read)).toEqual(["1 山谷的燈", "2 鐘聲現象：一本書如何傳遍山谷", "1 渡口與漁網", "1 石塔之夜"]);
      expect(read.report.find(({ code }) => code === "titles-signed")).toMatchObject({ level: "yellow", pages: [2] });
      const listed = async (navLevel?: 1 | 2, isSignedInNav = false): Promise<{ title: string; file: string }[]> => (await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never, options: { splitLevels: [1, 2], navLevel, isSignedInNav } }, await nodeImageProcessor())).contents;
      const contents = await listed();
      for (const own of [contents, await listed(2)]) expect(own.map(({ title }) => title)).toEqual(["山谷的燈", "渡口與漁網", "石塔之夜"]);
      // Whoever wants a deeper one has it there.
      expect((await listed(2, true)).map(({ title }) => title)).toEqual(["山谷的燈", "鐘聲現象：一本書如何傳遍山谷", "渡口與漁網", "石塔之夜"]);
      expect(new Set(contents.map(({ file }) => file)).size).toBe(3);
    }
  });

  it("is only offered where it is not first on its page, or has no text there", async () => {
    for (const piece of [[LINES[0]!, "鐘聲現象", "文／林溪", LINES[2]!], ["鐘聲現象", "文／林溪"]]) {
      const { read } = await make(around(...piece));
      expect([titles(read), maybe(read)]).toEqual([CHAPTERS, ["鐘聲現象"]]);
    }
  });

  it("is none of a quotation, a dedication, a title page or a list", async () => {
    for (const piece of [["鐘聲響起時，山谷就醒了。", "林溪 著", LINES[2]!], ["鐘聲響起", "——節錄自《山谷》，林溪著", LINES[2]!], ["獻給山谷的孩子", "文／林溪", LINES[2]!]]) {
      const { read } = await make(around(...piece));
      expect([titles(read), maybe(read)]).toEqual([CHAPTERS, []]);
    }
    expect(titles((await make([["鐘聲現象", "林溪 著"], ...around(LINES[0]!)])).read)).toEqual(CHAPTERS);
    const dishes = await make([["#山谷的燈", LINES[0]!], ["番茄湯", "◎材料", LINES[1]!], ["蘑菇飯", "◎材料", LINES[2]!], ["#渡口與漁網", LINES[1]!], ["#石塔之夜", LINES[2]!]]);
    expect([titles(dishes.read), maybe(dishes.read)]).toEqual([CHAPTERS, []]);
  });
});
