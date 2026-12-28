import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { joinTitles, lineAfterTitle, partTitle } from "../../src/idml/broken-titles.js";
import { levelsOf, titleInfos } from "../../src/idml/headings.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para, type BookSpec } from "../helpers/make-idml.js";

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋。", "細雨落在屋簷，孩子數着鐘聲等候天亮。", "林間小路通向湖邊，船夫收起了漁網。", "夜色漸深，燈塔的光掃過平靜的海面。"];
const NAMES = [["在山谷裏點燈的孤獨", "守夜人"], ["渡口與", "漁網"], ["霧中", "行走的人"], ["石塔", "之夜"]];
/** The paragraphs of a frame are parted by a bar. */
type Frame = [text: string, y: number, size?: number];

async function make(pages: Frame[][], pitch = 1.4): Promise<IdmlBook> {
  const spec: BookSpec = { pages: pages.length, stories: {}, items: [] };
  pages.forEach((frames, page) => frames.forEach(([text, y, size = 10], i) => {
    const story = `s${page}x${i}`;
    const own = text.split("|");
    spec.stories[story] = own.map((one) => para(one, { size })).join("");
    spec.items.push({ page, story, box: [40, y - 10, 390, y + 20 * own.length] });
  }));
  const pdf = fakePdf(pages.map((frames) => frames.flatMap(([text, y, size = 10]) => text.split("|").map((one, i): [number, number, string] => [40, y + size * pitch * i, one]))));
  return readIdml({ idml: await makeIdml(spec), pdf });
}
const chapters = (title: (names: string[]) => Frame[]): Frame[][] => NAMES.map((names, i) => [...title(names), [`${LINES[i]}|${LINES[(i + 1) % 4]}`, 300]]);
const titles = (read: IdmlBook): string[] => titleInfos(read).filter(({ headingLevel }) => headingLevel).map(({ text }) => text);
const JOINED = NAMES.map((names) => names.join("\u3000"));

describe("a title that print has on two lines", () => {
  it("is one, be the lines in one frame or in two", async () => {
    expect(titles(await make(chapters((names) => [[names.join("|"), 60, 18]])))).toEqual(JOINED);
    expect(titles(await make(chapters((names) => names.map((name, i): Frame => [name, 60 + i * 26, 18]))))).toEqual(JOINED);
  });

  it("is one where the printed contents has its first line alone", async () => {
    const list: Frame[] = [["目錄", 30, 14], [NAMES.map(([name], i) => `${name} ${i + 2}`).join("|"), 60]];
    expect(titles(await make([list, ...chapters((names) => [[names.join("|"), 60, 18]])]))).toEqual(JOINED);
  });

  it("is two where the contents has each, they stand apart, are set otherwise, or go on as a list", async () => {
    const list: Frame[] = [["目錄", 30, 14], [NAMES.flatMap((names, i) => names.map((name) => `${name} ${i + 2}`)).join("|"), 60]];
    expect(titles(await make([list, ...chapters((names) => [[names.join("|"), 60, 18]])]))).toEqual(NAMES.flat());
    expect(titles(await make(chapters((names) => [[names.join("|"), 60, 18]]), 4))).toEqual(NAMES.flat());
    expect(titles(await make(chapters((names) => [[[...names, "鐘聲"].join("|"), 60, 18]])))).toHaveLength(12);
    expect(titles(await make(chapters(([first, second]) => [[first!, 60, 18], [second!, 86, 14]])))).toEqual(NAMES.flat());
  });

  it("is one over all its lines where a bracket goes on over them, or holds the last", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/h2" Name="h2"/>`;
    const said = ["山谷及渡口", "之間（今石塔及", "燈塔一帶）"];
    const other = ["渡口：", "漁網與麥田", "（今石塔一帶）"];
    const bold = { style: "h2", attributes: `FontStyle="Bold"` };
    const read = await readIdml({
      idml: await makeIdml({ pages: 1, styles, stories: { a: [...said.map((one) => para(one, bold)), para(LINES[0]!), ...other.map((one) => para(one, bold)), para(LINES[1]!)].join("") }, items: [{ page: 0, story: "a", box: [40, 50, 390, 400] }] }),
      pdf: fakePdf([[...said, LINES[0]!, ...other, LINES[1]!].map((one, i): [number, number, string] => [40, 60 + 14 * i, one])]),
    });
    expect(titles(read).map((one) => one.replace(/\s/g, ""))).toEqual([said.join(""), other.join("")]);
  });

  it("is not all that comes after a bracket that nothing closes", async () => {
    const said = ["山谷（上", "渡口", "漁網", "燈塔"];
    const read = await readIdml({
      idml: await makeIdml({ pages: 1, styles: `<ParagraphStyle Self="ParagraphStyle/h2" Name="h2"/>`, stories: { a: [...said.map((one) => para(one, { style: "h2", attributes: `FontStyle="Bold"` })), para(LINES[0]!)].join("") }, items: [{ page: 0, story: "a", box: [40, 50, 390, 400] }] }),
      pdf: fakePdf([[...said, LINES[0]!].map((one, i): [number, number, string] => [40, 60 + 14 * i, one])]),
    });
    expect(titles(read)).toHaveLength(4);
  });

  it.each([["the number of a section", "（一）", 2], ["a part of the book", "（附錄）", 2], ["more of the title", "（今石塔）", 1], ["a year", "（1984）", 1]])("is so or not where what is in brackets is %s", async (_, second, expected) => {
    const said = ["山谷渡口", second];
    const read = await readIdml({
      idml: await makeIdml({ pages: 1, styles: `<ParagraphStyle Self="ParagraphStyle/h2" Name="h2"/>`, stories: { a: [...said.map((one) => para(one, { style: "h2", attributes: `FontStyle="Bold"` })), para(LINES[0]!)].join("") }, items: [{ page: 0, story: "a", box: [40, 50, 390, 400] }] }),
      pdf: fakePdf([[...said, LINES[0]!].map((one, i): [number, number, string] => [40, 60 + 14 * i, one])]),
    });
    expect(titles(read)).toHaveLength(expected);
    expect(read.unproven?.size ?? 0).toBe(2 - expected);
  });

  it("is joined and parted by hand, with no space after a line that is full", async () => {
    const read = await make([[["山谷的燈火照着每一個晚歸的人", 60, 18], ["渡口", 200, 18], ["鐘聲", 340, 18], [LINES[0]!, 500]]]);
    const [first, second] = read.infos.map(({ index }) => index);
    read.infos.slice(0, 3).forEach((info) => { info.headingLevel = 1; });
    read.joined.clear();
    expect(read.infos.map(({ index }) => lineAfterTitle(read, index))).toEqual([1, 2, 3, null]);
    joinTitles(read, first!, second!);
    joinTitles(read, first!, second! + 1);
    joinTitles(read, second! + 1, first!);
    expect(titles(read)[0]!.replace(/\s/g, "")).toBe("山谷的燈火照着每一個晚歸的人渡口鐘聲");
    partTitle(read, first!);
    joinTitles(read, second!, second! + 1);
    joinTitles(read, first!, second!);
    expect(levelsOf(read, [{ index: first!, role: "h3" }]).slice(0, 3)).toEqual([3, 3, 3]);
    read.infos[1]!.headingLevel = 0;
    partTitle(read, first!, new Set([second!]));
    expect(read.infos[1]!.headingLevel).toBe(0);
    joinTitles(read, first!, second!);
    partTitle(read, first!);
    expect([read.joined.size, titles(read)]).toEqual([0, ["山谷的燈火照着每一個晚歸的人", "渡口", "鐘聲"]]);
  });

  it("keeps the space between words in Latin letters, however full the line is", async () => {
    const read = await make([[["The Long Road Over the", 60, 18], ["Mountain", 200, 18], [LINES[0]!, 500]]]);
    read.infos.slice(0, 2).forEach((info) => { info.headingLevel = 1; });
    joinTitles(read, 0, 1);
    expect(titles(read)[0]).toBe("The Long Road Over the Mountain");
  });

  it("has no space after a hyphen that parts a word", async () => {
    const read = await make([[["A Portrait of the Self-", 60, 18], ["Made Man", 200, 18], [LINES[0]!, 500]]]);
    read.infos.slice(0, 2).forEach((info) => { info.headingLevel = 1; });
    joinTitles(read, 0, 1);
    expect(titles(read)[0]).toBe("A Portrait of the Self-Made Man");
  });

  it("stays two in the EPUB where its number was parted from its name by hand", async () => {
    const pages: Frame[][] = [[["第一章", 60, 18], ["山谷", 100, 18], [LINES[0]!, 300]], [["第二章", 60, 18], ["渡口", 100, 18], [LINES[1]!, 300]]];
    const names = async (isParted: boolean): Promise<string[]> => {
      const read = await make(pages);
      const at = read.infos.flatMap(({ index, text }) => (/^(?:第.章|山谷|渡口)$/.test(text) ? [index] : []));
      if (isParted) partTitle((joinTitles(read, at[0]!, at[1]!), read), at[0]!);
      const built = await buildIdmlWith({ book: read, pdf: fakePdf(pages.map((own) => own.map(([text, y]) => [40, y, text]))), meta: { title: "書", author: "甲" } as never, structure: at.map((index) => ({ index, role: "h1" as const })) }, await nodeImageProcessor());
      return built.outline.map(({ title }) => title);
    };
    expect(await names(false)).toEqual(["第一章\u3000山谷", "第二章\u3000渡口"]);
    expect(await names(true)).toEqual(["第一章", "山谷", "第二章\u3000渡口"]);
  });

  it("is told of in the report where nothing but its look makes it one, until it is parted", async () => {
    const pages = chapters((names) => [[names.join("|"), 60, 18]]);
    const reportOf = async (read: IdmlBook) => (await buildIdmlWith({ book: read, pdf: fakePdf(pages.map((own) => own.flatMap(([text, y]) => text.split("|").map((one, i): [number, number, string] => [40, y + 14 * i, one])))), meta: { title: "書", author: "甲" } as never }, await nodeImageProcessor())).report.find(({ code }) => code === "titles-joined");
    const read = await make(pages);
    expect((await reportOf(read))?.detail?.split("\n")).toEqual(JOINED.map((title, i) => `PDF 第 ${i + 1} 頁「${title}」`));
    for (const first of [...read.joined.keys()]) partTitle(read, first);
    expect(await reportOf(read)).toBeUndefined();
  });

  it("is parted from what was joined to it by hand first, and only then into its own lines", async () => {
    const read = await make(chapters((names) => [[names.join("|"), 60, 18]]));
    const [first, third] = [0, 2];
    joinTitles(read, first, third);
    partTitle(read, first, new Set([third]));
    expect(titles(read)).toEqual(JOINED);
    partTitle(read, first, new Set());
    expect(titles(read)).toEqual([...NAMES[0]!, ...JOINED.slice(1)]);
  });
});
