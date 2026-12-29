import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { printedContents, titleInfos } from "../../src/idml/headings.js";
import { navNames } from "../../src/idml/nav-names.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { StoryPara, TypedNote } from "../../src/idml/types.js";
import { fakePdf, makeIdml, note, para, run, type BookSpec } from "../helpers/make-idml.js";
import { make as makeBook } from "../helpers/make-book.js";

const LINES = ["晨霧籠罩山谷，牧人趕着羊群走過木橋。", "細雨落在屋簷，孩子數着鐘聲等候天亮。", "林間小路通向湖邊，船夫收起了漁網。", "夜色漸深，燈塔的光掃過平靜的海面。", "春風吹過麥田，農夫在田埂上歇息。", "雪停之後，郵差踏着腳印走進村口。"];
const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];

/** A page of a book: its frames, each with its text, size and where it stands. */
/** A line after an arrow is set at the right. */
type Frame = [text: string, x: number, y: number, size?: number, width?: number];
async function make(pages: Frame[][], print = pages) {
  const spec: BookSpec = { pages: pages.length, stories: {}, items: [], styles: `<ParagraphStyle Self="ParagraphStyle/right" Name="right" Justification="RightAlign"/>` };
  pages.forEach((frames, page) =>
    frames.forEach(([text, x, y, size = 10, width = 380 - x], i) => {
      const story = `s${page}x${i}`;
      const lines = text.split("|");
      spec.stories[story] = lines.map((line) => (line.startsWith("→") ? para(line.slice(1), { size, style: "right" }) : para(line, { size }))).join("");
      spec.items.push({ page, story, box: [x, y - 10, x + width, y + 20 * lines.length] });
    }),
  );
  const bare = (text: string): string => text.replace(/<[^>]*>|^→/g, "");
  const pdf = fakePdf(print.map((frames) => frames.flatMap(([text, x, y]) => text.split("|").map((line, i): [number, number, string] => [x, y + 20 * i, bare(line)]))));
  const read = await readIdml({ idml: await makeIdml(spec), pdf });
  return { read, pdf };
}
const titles = (read: IdmlBook) => titleInfos(read).filter(({ headingLevel }) => headingLevel).map(({ text, headingLevel }) => `${headingLevel} ${text}`);
const listed = (read: IdmlBook) => [...read.contents].map((index) => textOf(read.paragraphs[index]!));

/** Pages 1 to 7: the list, then a part, two pieces of it, another part and two of its own. */
const LIST: Frame[] = [["甲部", 40, 60, 14], ["木橋|漁網", 40, 100], ["3|4", 200, 100], ["乙部", 40, 200, 14], ["麥田|郵差", 40, 240], ["6|7", 200, 240]];
const BOOK: Frame[][] = [
  LIST,
  [["甲部", 100, 200, 20]],
  [["木橋", 40, 60, 12], [LINES[0]!, 40, 100]],
  [["漁網", 40, 60, 12], [LINES[2]!, 40, 100]],
  [["乙部", 100, 200, 20]],
  [["麥田", 40, 60, 12], [LINES[4]!, 40, 100]],
  [["郵差", 40, 60, 12], [LINES[5]!, 40, 100]],
];

describe("a printed list of contents with its page numbers apart", () => {
  it("is known by the pages it names, and gives the titles and the parts they are under", async () => {
    const { read } = await make(BOOK);
    expect(titles(read)).toEqual(["1 甲部", "2 木橋", "2 漁網", "1 乙部", "2 麥田", "2 郵差"]);
    expect(listed(read)).toHaveLength(10);
    expect(read.report.map(({ code }) => code)).not.toContain("columns-unsure");
  });

  /** Three parts, each of one piece, with their names in this size on the list. */
  const singles = (size: number): Frame[][] => [
    [["甲部", 40, 60, size], ["木橋", 40, 100], ["3", 200, 100], ["乙部", 40, 200, size], ["漁網", 40, 240], ["5", 200, 240], ["丙部", 40, 300, size], ["郵差", 40, 340], ["7", 200, 340]],
    BOOK[1]!, BOOK[2]!, BOOK[4]!, BOOK[3]!, [["丙部", 100, 200, 20]], BOOK[6]!,
  ];

  it("has all on one level where a part is only what one piece is called by", async () => {
    const { read } = await make(singles(10));
    expect(titles(read)).toEqual(["1 甲部", "1 木橋", "1 乙部", "1 漁網", "1 丙部", "1 郵差"]);
  });

  it("has a piece under its part, be it the only one, where the list sets the names of parts larger", async () => {
    const { read } = await make(singles(14));
    expect(titles(read)).toEqual(["1 甲部", "2 木橋", "1 乙部", "2 漁網", "1 丙部", "2 郵差"]);
  });

  it("has the name of a part that is printed over each of its pieces once, over the first", async () => {
    const list: Frame[] = [["推薦序", 40, 60, 14], ["木橋|漁網", 40, 100], ["2|3", 200, 100], ["乙部", 40, 200, 14], ["麥田", 40, 240], ["5", 200, 240], ["後記", 40, 300, 14], ["郵差", 40, 340], ["6", 200, 340]];
    const under = (name: string, [title, ...rest]: Frame[]): Frame[] => [[name, 40, 150, 8], [title![0], 40, 180, 12], [rest[0]![0], 40, 220]];
    const { read, pdf } = await make([list, under("推薦序", BOOK[2]!), under("推薦序", BOOK[3]!), BOOK[4]!, BOOK[5]!, under("後記", BOOK[6]!)]);
    expect(titles(read)).toEqual(["1 推薦序", "2 木橋", "2 漁網", "1 乙部", "2 麥田", "1 後記", "2 郵差"]);
    const { epub } = await buildIdmlWith({ book: read, pdf, meta, processor: nodeImageProcessor } as Parameters<typeof buildIdmlWith>[0]);
    const zip = await JSZip.loadAsync(epub);
    const texts = await Promise.all(Object.keys(zip.files).filter((name) => /chapter_\d+\.xhtml$/.test(name)).map((name) => zip.file(name)!.async("string")));
    expect(texts.find((text) => text.includes("<h1>推薦序</h1>"))).toContain("木橋</h2>");
  });

  it("finds a title that is set on two lines, or has its author after it", async () => {
    const pages = BOOK.map((page) => [...page]);
    pages[0] = [["甲部", 40, 60, 14], ["走過木橋：|到湖邊去", 40, 100], ["3", 200, 100], ["漁網", 40, 160], ["4", 200, 160], ["牧人", 280, 160], ["乙部", 40, 200, 14], ...LIST.slice(4)];
    pages[2] = [["走過木橋：|到湖邊去", 40, 60, 12], [LINES[0]!, 40, 120]];
    pages[3] = [["漁網｜牧人", 40, 60, 12], [LINES[2]!, 40, 100]];
    const { read } = await make(pages);
    expect(titles(read).slice(0, 3)).toEqual(["1 甲部", "2 走過木橋：到湖邊去", "2 漁網｜牧人"]);
  });

  it("takes along the name of a part that ends in a question", async () => {
    const { read } = await make([[...LIST, ["誰在敲鐘？", 40, 300, 14]], ...BOOK.slice(1)]);
    expect(listed(read)).toContain("誰在敲鐘？");
  });

  it("is none where the pages say something else, and then gives no titles and is told of", async () => {
    const list: Frame[] = [["湖水|山石|雲影|鐘樓|石階|水井", 40, 100, 14], ["2|3|4|5|6|7", 200, 100]];
    const { read } = await make([list, ...BOOK.slice(1)]);
    expect(read.contents.size).toBe(0);
    expect(read.report.find(({ code }) => code === "contents-unsure")).toMatchObject({ level: "yellow", pages: [1] });
    expect(titles(read).filter((one) => /湖水|山石|雲影|鐘樓|石階|水井/.test(one))).toEqual([]);
  });

  it("is told of too where a remark stands under it", async () => {
    const list: Frame[] = [["湖水|山石|雲影|鐘樓|石階|水井", 40, 100, 14], ["2|3|4|5|6|7", 200, 100], [LINES.slice(0, 4).join(""), 40, 400]];
    expect((await make([list, ...BOOK.slice(1)])).read.report.find(({ code }) => code === "contents-unsure")).toMatchObject({ pages: [1] });
  });

  it("tells the author's name from a title in one paragraph with it", async () => {
    const { read } = await make([[["目錄|新序 2|漁網 3|麥田 4", 40, 60]], [["新序　牧人", 40, 60], [LINES[0]!, 40, 100]], [["漁網", 40, 60], [LINES[2]!, 40, 100]], [["麥田", 40, 60], [LINES[4]!, 40, 100], ["作者　牧人", 40, 500]]]);
    expect(titles(read)).toEqual(["1 新序", "1 漁網", "1 麥田"]);
    expect(read.paragraphs.map((one) => textOf(one))).toContain("牧人");
  });

  it("keeps the rest of a title that is not known for a name", async () => {
    const { read } = await make([[["目錄|新序 2|漁網 3|麥田 4", 40, 60]], [["新序", 40, 60], [LINES[0]!, 40, 100]], [["漁網　湖邊的一夜", 40, 60], [LINES[2]!, 40, 100]], [["麥田", 40, 60], [LINES[4]!, 40, 100]]]);
    expect(titles(read)).toEqual(["1 新序", "1 漁網　湖邊的一夜", "1 麥田"]);
  });

  it("has no titles of the authors' names, though they look like the titles", async () => {
    const names = ["牧人", "船夫", "農夫"];
    const { read } = await make([[["目錄|木橋 2|漁網 3|麥田 4", 40, 60]], ...["木橋", "漁網", "麥田"].map((one, i): Frame[] => [[`${one}　${names[i]}`, 40, 60, 14], [LINES[i]!, 40, 100]]), [["作者　牧人|作者　船夫|作者　農夫", 40, 60]]]);
    expect(titles(read)).toEqual(["1 木橋", "1 漁網", "1 麥田"]);
  });

  it("goes on over the next page, which has few numbers or has them on one line", async () => {
    for (const second of [[["麥田|郵差", 40, 100], ["7|8", 200, 100]], [["麥田 7|郵差 8", 40, 100]]] as Frame[][]) {
      const { read } = await make([[["甲部", 40, 60, 14], ["木橋|漁網|燈塔", 40, 100], ["4|5|6", 200, 100]], second, [["甲部", 100, 200, 20]], ...["木橋", "漁網", "燈塔", "麥田", "郵差"].map((one, i): Frame[] => [[one, 40, 60, 12], [LINES[i]!, 40, 100]])]);
      expect(titles(read)).toEqual(["1 甲部", "2 木橋", "2 漁網", "2 燈塔", "2 麥田", "2 郵差"]);
      expect(listed(read)).toEqual(expect.arrayContaining(second.flatMap(([text]) => text.split("|"))));
    }
  });

  it("takes its own title from the page before, and tells of an entry whose page says something else", async () => {
    const { read } = await make([[["目錄", 40, 60, 14]], [["木橋|漁網|燈塔|麥田", 40, 100], ["3|4|5|6", 200, 100]], ...["木橋", "漁網", "燈塔", "郵差"].map((one, i): Frame[] => [[i === 3 ? LINES[5]! : one, 40, 60, 10], [LINES[i]!, 40, 100]])]);
    expect(listed(read)).toEqual(expect.arrayContaining(["目錄", "麥田"]));
    expect(read.report.find(({ code }) => code === "contents-missed")).toMatchObject({ level: "yellow", pages: [2], detail: "PDF 第 2 頁的目次：6" });
  });

  it("does not take a part of another title for a name", async () => {
    const { read } = await make([[["目錄|新序 2|漁網 3|湖邊小鎮 4", 40, 60]], [["新序", 40, 60], [LINES[0]!, 40, 100]], [["漁網　湖邊", 40, 60], [LINES[2]!, 40, 100]], [["湖邊小鎮", 40, 60], [LINES[4]!, 40, 100]]]);
    expect(titles(read)).toEqual(["1 新序", "1 漁網　湖邊", "1 湖邊小鎮"]);
  });

  it("leaves the text that begins under the list", async () => {
    const { read } = await make([[...LIST, ["前言", 40, 300, 14], ["「早安。」", 40, 340], [LINES.slice(0, 3).join(""), 40, 380]], ...BOOK.slice(1)]);
    expect(listed(read)).toHaveLength(10);
  });

  it("leaves its title to a page that has numbers like a list", async () => {
    const page: Frame[] = [["附錄　各站距離", 40, 40, 14], ["湖水|山石|雲影|鐘樓|石階|水井", 40, 100], ["2|3|4|5|6|7", 200, 100]];
    const { read } = await make([[["目錄|漁網 2|麥田 3|附錄　各站距離 4", 40, 60]], [["漁網", 40, 60], [LINES[2]!, 40, 100]], [["麥田", 40, 60], [LINES[4]!, 40, 100]], page]);
    expect(titles(read)).toEqual(["1 漁網", "1 麥田", "1 附錄　各站距離"]);
  });

  it("joins a title that the list has on two lines without a number", async () => {
    const { read } = await make([[["目錄", 40, 40], ["走過木橋|到湖邊去", 40, 80, 12], ["漁網 3|麥田 4|郵差 5", 40, 140]], [["走過木橋|到湖邊去", 40, 60, 20]], ...[2, 4, 5].map((i): Frame[] => [[["", "", "漁網", "", "麥田", "郵差"][i]!, 40, 60, 12], [LINES[i]!, 40, 100]])]);
    expect(titles(read)).toEqual(["1 走過木橋　到湖邊去", "2 漁網", "2 麥田", "2 郵差"]);
  });
});

describe("a printed list of contents with words under its entries", () => {
  const DOTS = "…………";
  const list: Frame[][] = [
    [["目錄", 40, 40, 14], [`前言${DOTS}3`, 40, 80, 8], ["第一章：漁網，湖上時光——水的故事", 40, 110, 13], [`木橋${DOTS}5`, 40, 140, 12], ["牧人趕着羊群走過", 40, 170, 8]],
    [`燈塔${DOTS}6`, "｜ 甲，《山谷》", "　 乙，《海面》", "夜裏的光……", `麥田${DOTS}7`, "｜ 丙，《田埂》", "　 丁，《春風》", "農夫歇息……", `郵差${DOTS}8`, "｜ 戊，《雪地》", "　 己，《腳印》", "雪停之後……"].map((text, i): Frame => [text, 40, 40 + i * 24, /\d$/.test(text) ? 12 : 9]),
  ];
  const plate: Frame[] = [["第一章", 40, 60, 14], ["漁網，湖上時光", 40, 100, 24], ["——水的故事", 40, 150, 16]];
  const piece = (title: string, i: number, book = ""): Frame[] => [[title, 40, 60, 20], ...(book ? [[book, 40, 100, 12] as Frame] : []), [LINES[i]!, 40, 140], [LINES[(i + 1) % 6]!, 40, 180]];
  const book = [...list, piece("前言", 0), plate, piece("木橋", 1), piece("燈塔", 2, "—— 甲，《山谷》"), piece("麥田", 3), piece("郵差", 4)];

  it("goes on over its pages, and gives the parts and what is under them", async () => {
    const { read } = await make(book);
    expect(titles(read)).toEqual(["1 前言", "1 第一章　漁網，湖上時光", "2 木橋", "2 燈塔", "2 麥田", "2 郵差"]);
    expect(listed(read)).toEqual(expect.arrayContaining(["甲，《山谷》", "農夫歇息……"].map((text) => expect.stringContaining(text))));
    expect(listed(read)).not.toContain("—— 甲，《山谷》");
  });

  it("has no title of the name signed under a preface, though the list has it with its number", async () => {
    const [first, ...rest] = list;
    const named = first!.map(([text, ...at], i): Frame => [i === 1 ? "推薦序|甲 (湖邊作家) …………3" : text, ...at]);
    for (const arrow of ["", "→"]) {
      const { read } = await make([named, ...rest, [["推薦序", 40, 60, 20], [LINES[0]!, 40, 100], [`${arrow}甲|${arrow}湖邊作家`, 40, 300]], ...book.slice(3)]);
      expect(titles(read).some((one) => one.includes("甲"))).toBe(!arrow);
    }
  });

  it("has the second of two prefaces by whoever wrote it, though the list calls only the first a preface and the title page has the name", async () => {
    const pages: Frame[][] = [
      [["山谷故事", 100, 100, 30], ["林溪", 100, 200], ["周山", 100, 240]],
      [["目錄", 40, 40, 14], [`序 林溪${DOTS}3`, 40, 70], [`周山${DOTS}4`, 40, 100], [`木橋${DOTS}5`, 40, 130], [`燈塔${DOTS}6`, 40, 160]],
      ...["林溪", "周山"].map((name, i): Frame[] => [["序", 40, 60, 20], [name, 40, 100], [LINES[i]!, 40, 140], [LINES[i + 1]!, 40, 180]]),
      [["木橋", 40, 60, 20], [LINES[4]!, 40, 140]], [["燈塔", 40, 60, 20], [LINES[5]!, 40, 140]],
    ];
    const { read } = await make(pages);
    const pageOf = (name: string): number[] => read.infos.filter(({ headingLevel, text }) => headingLevel && text.includes(name)).map(({ index }) => read.paragraphs[index]!.page);
    expect(pageOf("周山")).not.toContain(0);
    expect(pageOf("序")).toEqual([2, 3]);
    // The list of the EPUB has each with its writer, who is no title there.
    const infos = read.infos.map((info) => (["林溪", "周山"].includes(info.text) ? { ...info, headingLevel: 0 as const } : info));
    const { names, report } = navNames({ ...read, infos }, infos.filter(({ headingLevel }) => headingLevel).map(({ index, text }) => ({ own: [index], text })));
    expect([...names.values()]).toEqual(["序\u3000林溪", "序\u3000周山"]);
    expect(report).toEqual([]);
  });

  it.each([["long", "燈塔", "—— 甲，《山谷裏的牧人和羊群》"], ["short", "燈塔", "甲"], ["under a title on two lines", "燈\u2028塔", "—— 甲，《山谷裏的牧人和羊群》"]])("tells a title from a %s line under it in one paragraph", async (_, title, under) => {
    const both = `<Content>${title}\u2028</Content></CharacterStyleRange><CharacterStyleRange PointSize="12"><Content>${under}</Content>`;
    const { read } = await make([...book.slice(0, 5), [[both, 40, 60, 20], [LINES[2]!, 40, 140], [LINES[3]!, 40, 180]], ...book.slice(6)]);
    expect(titles(read).map((one) => one.replace("\n", ""))).toEqual(["1 前言", "1 第一章　漁網，湖上時光", "2 木橋", "2 燈塔", "2 麥田", "2 郵差"]);
    expect(read.infos.map(({ text }) => text)).toContain(under);
  });

  it("keeps the name of a part in small print that the book sets on two lines", async () => {
    const list: Frame[] = [["目錄", 40, 40, 14], [`木橋${DOTS}2`, 40, 70, 12], ["—— 甲，《山谷》", 40, 90, 9], ["第一部：漁網", 40, 120, 9], [`燈塔${DOTS}4`, 40, 150, 12], [`麥田${DOTS}5`, 40, 180, 12]];
    const { read } = await make([list, piece("木橋", 1), [["第一部", 100, 160, 20], ["漁網", 100, 200, 20]], piece("燈塔", 2), piece("麥田", 3)]);
    expect(titles(read).map((one) => one.slice(2))).toEqual(["木橋", expect.stringContaining("第一部"), "燈塔", "麥田"]);
  });

  it("leaves what is set under a list that says nothing of its entries, and the text of a page with dots and a number", async () => {
    const plain = [["目錄", 40, 40, 14], ...["木橋", "燈塔", "麥田"].map((text, i): Frame => [`${text}${DOTS}${i + 3}`, 40, 70 + i * 30, 12]), ["封面設計　甲", 40, 180, 9]] as Frame[];
    const { read } = await make([plain, [["木橋", 100, 60, 20], [LINES[0]!, 40, 140], [`倒數${DOTS}1`, 40, 180], [LINES[1]!, 40, 220]], piece("燈塔", 2), piece("麥田", 3)]);
    expect(titles(read).map((one) => one.slice(2))).toEqual(["木橋", "燈塔", "麥田"]);
    expect([...printedContents(read.infos, read.paragraphs.map(({ page }) => `${page}`)).paragraphs]).toEqual([0, 1, 2, 3]);
    expect(listed(read)).not.toContain(LINES[0]);
  });

  it("says nothing of an entry by words under a few of them, or as large as a smaller one", async () => {
    const list: Frame[] = [["目錄", 40, 40, 14], [`推薦序${DOTS}2`, 40, 70, 9], ["甲，《山谷》", 40, 90, 9], [`木橋${DOTS}3`, 40, 120, 12], [`燈塔${DOTS}4`, 40, 150, 12], [`麥田${DOTS}5`, 40, 180, 12]];
    const { read } = await make([list, [["推薦序", 100, 60, 20], ["甲，《山谷》", 40, 100, 12], [LINES[0]!, 40, 140], [LINES[1]!, 40, 180]], piece("木橋", 1), piece("燈塔", 2), piece("麥田", 3)]);
    expect(titles(read).map((one) => one.slice(2))).toEqual(["推薦序", "木橋", "燈塔", "麥田"]);
  });

  it("keeps the names of parts in small print, and the last page with one entry", async () => {
    const parts: Frame[][] = [
      [["目錄", 40, 40, 14], ["甲部", 40, 70, 10], [`木橋${DOTS}4`, 40, 100, 12], [`燈塔${DOTS}5`, 40, 130, 12], ["乙部", 40, 160, 10], [`麥田${DOTS}7`, 40, 190, 12]],
      [`郵差${DOTS}8`, "｜ 戊，《雪地》", "　 己，《腳印》", "雪停之後……"].map((text, i): Frame => [text, 40, 40 + i * 24, i ? 9 : 12]),
    ];
    const { read } = await make([...parts, [["甲部", 100, 200, 20]], piece("木橋", 1), piece("燈塔", 2), [["乙部", 100, 200, 20]], piece("麥田", 3), piece("郵差", 4)]);
    expect(titles(read).map((one) => one.slice(2))).toEqual(["甲部", "木橋", "燈塔", "乙部", "麥田", "郵差"]);
    expect(listed(read)).toContain("雪停之後……");
  });
});

describe("a printed list of contents that names an author after each title", () => {
  const [NAMES, AUTHORS, WIDE] = [["山谷的燈", "渡口", "霧中行走的人", "石塔"], ["林溪", "周岸", "陳舟山", "何遠"], [..."１２３４５"]];
  const FOLIOS = [2, 3, 4, 5];
  const column = (texts: (string | number)[], x: number): Frame => [texts.join("|"), x, 60];
  const signed = (more: (i: number) => string): Frame => column(NAMES.map((name, i) => `${WIDE[i]} ${name}　${AUTHORS[i]}${more(i)}`), 40);
  const book = (list: Frame[], size = 16): Frame[][] => [[["目錄", 40, 30, 14], ...list], ...NAMES.map((name, i): Frame[] => [[name, 40, 60, size], [AUTHORS[i]!, 40, 90, 9], [LINES[i]!, 40, 130], [LINES[i + 1]!, 40, 160]])];

  it.each<[string, Frame[]]>([
    ["on the line of its page", [signed((i) => ` ${FOLIOS[i]}`)]],
    ["on the line of its page in wide digits", [signed((i) => `　${WIDE[i + 1]}`)]],
    ["without any page", [signed(() => "")]],
    ["beside a column of pages", [signed(() => ""), column(FOLIOS, 300)]],
    ["beside a column of pages in wide digits", [signed(() => ""), column(WIDE.slice(1), 300)]],
    ["in a column of its own", [column(NAMES.map((name, i) => `${WIDE[i]} ${name}`), 40), column(AUTHORS, 180), column(FOLIOS, 300)]],
    ["where the numbers of the chapters have a column too", [column(WIDE.slice(0, 4), 20), column(NAMES, 60), column(AUTHORS, 180), column(FOLIOS, 300)]],
  ])("has the titles alone, %s", async (_, list) => {
    for (const size of [16, 10]) {
      const { read } = await make(book(list, size));
      expect(titles(read)).toEqual(NAMES.map((name) => `1 ${name}`));
      expect(read.report.map(({ code }) => code)).not.toContain("contents-missed");
    }
  });

  it("has the names under the numbers of chapters, which are no authors", async () => {
    const list: Frame[] = [column(NAMES.map((name, i) => `第${"一二三四"[i]}章 ${name}`), 40), column(FOLIOS, 300)];
    const { read } = await make([[["目錄", 40, 30, 14], ...list], ...NAMES.map((name, i): Frame[] => [[`第${"一二三四"[i]}章`, 40, 60, 20], [name.slice(0, 4), 40, 90, 14], [LINES[i]!, 40, 130], [LINES[i + 1]!, 40, 160]])].map((page) => page.map((frame): Frame => (frame[0].includes(NAMES[2]!) ? [frame[0].replaceAll(NAMES[2]!, NAMES[2]!.slice(0, 4)), ...(frame.slice(1) as [number, number, number?])] : frame))));
    expect(titles(read)).toEqual(NAMES.map((name, i) => `1 第${"一二三四"[i]}章\u3000${name.slice(0, 4)}`));
  });

  it("has what follows the numbered entries where none has a page", async () => {
    const list = column([...NAMES.map((name, i) => `${i + 1} ${name}`), "後記", "鳴謝"], 40);
    const { read } = await make([...book([list]), ...["後記", "鳴謝"].map((name, i): Frame[] => [[name, 40, 60, 16], [LINES[i]!, 40, 130], [LINES[i + 1]!, 40, 160]])]);
    expect(titles(read)).toEqual([...NAMES, "後記", "鳴謝"].map((name) => `1 ${name}`));
    expect(read.contents.size).toBe(7);
  });

  it("leaves a preface that begins under the list, and takes a year for a title", async () => {
    const list = column(NAMES.map((name, i) => `${i + 1} ${name}`), 40);
    const pages = book([list]);
    pages[0]!.push(["前言", 40, 400, 16], [LINES[0]!, 40, 440], [LINES[1]!, 40, 470]);
    expect(titles((await make(pages)).read)).toContain("1 前言");
  });

  it("keeps a second name of a title that is no author", async () => {
    const pages = book([column(NAMES.map((name, i) => `${name}　${LINES[i]!.slice(0, 6)} ${FOLIOS[i]}`), 40)]);
    const { read } = await make(pages.map((frames, page) => frames.map((frame, i): Frame => (page && i === 1 ? [LINES[page - 1]!.slice(0, 6), 40, 90, 9] : frame))));
    expect(titles(read)).toEqual(NAMES.map((name, i) => `1 ${name}　${LINES[i]!.slice(0, 6)}`));
  });
});

describe("notes typed at the foot of the pages", () => {
  const mark = (n: number): string => run(String(n), 'Position="Superscript"') + run("", "");
  const line = (at: number, n: number): string => `<Content>${LINES[at]!.slice(0, 6)}</Content>${mark(n)}<Content>${LINES[at]!.slice(6)}</Content>`;
  const chapters = async (pages: Frame[][]) => {
    const { read, pdf } = await make(pages);
    const built = await buildIdmlWith({ book: read, pdf, meta, structure: [{ index: 0, role: "h1" }] }, await nodeImageProcessor());
    const zip = await JSZip.loadAsync(built.epub);
    const html = await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).sort().map((one) => zip.file(one)!.async("string")));
    return { read, built, html: html.join("\n"), codes: built.report.map(({ code }) => code) };
  };

  it.each([["that count on past one left out", [7, 9], ["7", "9"]], ["that start over", [1, 1], ["1", "2"]]] as const)("are shown by their own numbers, %s", async (_, [first, second], shown) => {
    const { html, codes } = await chapters([[["木橋", 40, 40, 14], [line(0, first), 40, 80], [`${first}　橋在村口。`, 40, 500, 7]], [[line(1, second), 40, 80], [`${second}　鐘在塔上。`, 40, 500, 7]]]);
    expect([...html.matchAll(/epub:type="noteref"[^>]*href="#note_(\d)"[^>]*title="(\d+)">(\d+)</g)].map(([, ...own]) => own)).toEqual([["1", shown[0], shown[0]], ["2", shown[1], shown[1]]]);
    expect(html).toMatch(new RegExp(`id="note_2">.*title="返回">${shown[1]}</a> 鐘在塔上。`));
    expect(codes).not.toContain("note-mismatch");
  });

  const native = (at: number): string => `<Content>${LINES[at]!.slice(0, 6)}</Content>${note("鐘在塔上。")}<Content>${LINES[at]!.slice(6)}</Content>`;
  const printed = (at: number, n: number | string, y: number): [number, number, string] => [40, y, `${LINES[at]!.slice(0, 6)}${n}${LINES[at]!.slice(6)}`];
  /** Two chapters with a mark in the first and two in the second, by the numbers print has for them. */
  const numbered = async (numbers: (number | string)[], roles: ("h1" | "h2")[] = ["h1", "h1"], more = "") => {
    const page = (title: string, marks: [number, number][], own = "") => ({ story: para(title, { style: "title", size: 20 }) + marks.map(([at]) => para(native(at))).join("") + own, print: [[40, 80, title], ...marks.map(([at, i], y) => printed(at, numbers[i]!, 120 + y * 30))] as [number, number, string][] });
    const { files: all, report } = await makeBook([page("木橋", [[0, 0]]), page("石塔", [[1, 1], [2, 2]], more)], { structure: [0, 2].map((index, i) => ({ index, role: roles[i]! })) });
    const files = [...all].filter(([path]) => /chapter_\d+\.xhtml$/.test(path)).sort(([a], [b]) => a.localeCompare(b)).map(([, html]) => html);
    return { files, shown: files.map((html) => [...html.matchAll(/role="doc-noteref" title="(\d+)"/g)].map(([, n]) => Number(n))).filter((own) => own.length), told: report.find(({ code }) => code === "notes-counted") };
  };

  it("have the numbers of print, which may begin again in each file", async () => {
    const again = await numbered([1, 1, 2]);
    expect(again.shown).toEqual([[1], [1, 2]]);
    expect(again.told).toBeUndefined();
    expect(new Set(again.files.join("").match(/id="note_\d+"/g)).size).toBe(3);
    expect((await numbered([1, 2, 3])).shown).toEqual([[1], [2, 3]]);
    // A title of the second level that opens a page starts a file where the numbers begin again under it.
    expect((await numbered([1, 1, 2], ["h1", "h2"])).shown).toEqual([[1], [1, 2]]);
    expect((await numbered([1, 2, 3], ["h1", "h2"])).shown).toEqual([[1, 2, 3]]);
  });

  it("are counted through the book where print begins again within a file, or has no numbers", async () => {
    const within = await numbered([1, 1, 1], ["h1", "h1"], para("詳情請參見註 1。"));
    expect(within.shown).toEqual([[1], [2, 3]]);
    expect(within.told).toMatchObject({ level: "yellow", pages: [2] });
    expect(within.told!.detail).toBe("印刷的註號在一章之內重新開始或不順序：PDF 第 2 頁\n正文提到註釋的號碼，要按新號碼修改：PDF 第 2 頁");
    const signs = await numbered(["＊", "＊", "＊"]);
    expect(signs.shown).toEqual([[1], [2, 3]]);
    expect(signs.told!.detail).toContain("印刷的註號不是數字");
  });

  it("are notes of the book where each has its own mark", async () => {
    const { html, built, codes } = await chapters([[["木橋", 40, 40, 14], [line(0, 1), 40, 80], [line(1, 2), 40, 120], ["1　橋在村口。|2　鐘在塔上。", 40, 500, 7]], [[LINES[2]!, 40, 80], [LINES[3]!, 40, 120]]]);
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(2);
    expect(html).toMatch(/id="note_1">.*橋在村口。/);
    expect(html).not.toContain("1　橋在村口");
    expect(built.report.find(({ code }) => code === "typed-notes-linked")).toMatchObject({ level: "green", pages: [1] });
    expect(codes).not.toContain("conservation-failed");
  });

  const small = (n: number, attributes = 'PointSize="6" BaselineShift="1"'): string => `</CharacterStyleRange><CharacterStyleRange ${attributes}><Content>${n}</Content>${run("", "")}`;
  const set = (at: number, n: number, attributes?: string): string => `<Content>${LINES[at]!.slice(0, 6)}</Content>${small(n, attributes)}<Content>${LINES[at]!.slice(6)}</Content>`;

  it("have marks that are only small and off the line, and a bar after their numbers", async () => {
    const { html, codes } = await chapters([[["木橋", 40, 40, 14], [set(0, 1), 40, 80], [set(1, 2), 40, 120], ["1｜ 橋在村口。|再看一遍。|2｜鐘在塔上。", 40, 500, 7]], [[set(2, 35), 40, 80], [LINES[3]!, 40, 120]]]);
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(2);
    expect(html).toMatch(/id="note_1">[^]*橋在村口。[^]*再看一遍。[^]*id="note_2">/);
    expect(html).not.toContain("｜");
    expect(codes).not.toContain("conservation-failed");
    // One of no note is of the text as it was, being all but in the middle of the line.
    expect(html.replace(/\s/g, "")).toContain(`<p>${LINES[2]!.slice(0, 6)}35${LINES[2]!.slice(6)}</p>`);
  });

  it("leave what is small and off its line above or below it, and no more than that", async () => {
    const said = async (text: string, attributes: string): Promise<string> => {
      const own = `<Content>${LINES[0]!.slice(0, 6)}</Content></CharacterStyleRange><CharacterStyleRange ${attributes}><Content>${text}</Content>${run("", "")}<Content>${LINES[0]!.slice(6)}</Content>`;
      const { html, codes } = await chapters([[["木橋", 40, 40, 14], [own, 40, 80]]]);
      expect(codes).not.toContain("conservation-failed");
      return /<su[bp]>[^<]*<\/su[bp]>/.exec(html)?.[0] ?? "";
    };
    expect(await said("(12, 51)", 'PointSize="7" BaselineShift="2"')).toBe("<sup>(12, 51)</sup>");
    expect(await said("2", 'PointSize="7" BaselineShift="-2"')).toBe("<sub>2</sub>");
    expect(await said("4+", 'PointSize="7" BaselineShift="-2"')).toBe("<sub>4+</sub>");
    expect(await said("+", 'PointSize="7" BaselineShift="2"')).toBe("<sup>+</sup>");
    // In the middle of the line, hardly off it, as large as the text, words, or a sign alone.
    for (const [text, attributes] of [["12", 'PointSize="5" BaselineShift="2"'], ["12", 'PointSize="7" BaselineShift="1"'], ["12", 'PointSize="10" BaselineShift="2"'], ["小字", 'PointSize="7" BaselineShift="2"'], ["（", 'PointSize="7" BaselineShift="2"']] as const) {
      expect(await said(text, attributes), `${text} ${attributes}`).toBe("");
    }
  });

  it("have no marks in numbers on the line, below it or as large as the text", async () => {
    for (const attributes of ['PointSize="6"', 'PointSize="6" BaselineShift="-1"', 'PointSize="8" BaselineShift="1"']) {
      const { html } = await chapters([[["木橋", 40, 40, 14], [set(0, 1, attributes), 40, 80], ["1｜橋在村口。", 40, 500, 7]], [[LINES[2]!, 40, 80]]]);
      expect(html).not.toContain("noteref");
    }
  });

  it("are of marks a page after them only between those of the notes before and after", async () => {
    const linked = async (after: Frame[]): Promise<number> => (await chapters([[["木橋", 40, 40, 14], [set(0, 1), 40, 80], ["1｜橋在村口。|2｜鐘在塔上。", 40, 500, 7]], [[set(1, 2), 40, 80], ...after]])).html.match(/epub:type="noteref"/g)!.length;
    expect(await linked([[set(2, 3), 40, 120], ["3｜船在湖邊。", 40, 500, 7]])).toBe(3);
    expect(await linked([[LINES[2]!, 40, 120]])).toBe(1);
  });

  it("have raised marks before those only off the line, and none in a power", async () => {
    const both = `<Content>${LINES[0]!.slice(0, 6)}</Content>${mark(1)}<Content>${LINES[0]!.slice(6)}</Content>`;
    const power = (unit: string): string => `<Content>${LINES[1]!.slice(0, 6)}30${unit}</Content>${small(1)}<Content>${LINES[1]!.slice(6)}</Content>`;
    const notes: Frame = ["1｜橋在村口。", 40, 500, 7];
    const { html } = await chapters([[["木橋", 40, 40, 14], [both, 40, 80], [power("公里"), 40, 120], notes], [[LINES[2]!, 40, 80]]]);
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(1);
    expect(html.replace(/\s/g, "")).toContain("30公里1");
    expect((await chapters([[["木橋", 40, 40, 14], [power("m"), 40, 120], notes], [[LINES[2]!, 40, 80]]])).html).not.toContain("noteref");
  });

  it("are not the feet of pages with their numbers", async () => {
    const notes = ["", "橋在村口。", "鐘在塔上。", "船在湖邊。"];
    const page = (n: number): Frame[] => [[LINES[n + 2]!, 40, 40], [set(n - 1, n), 40, 80], [`${n}｜${notes[n]}`, 40, 400, 7], [`${n}｜山谷${"甲乙丙丁"[n]}`, 40, 440, 7]];
    const { html } = await chapters([1, 2, 3].map(page));
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(3);
    expect(html).toMatch(/id="note_2">.*鐘在塔上。/);
  });

  it("may have their numbers in frames of their own", async () => {
    const { html } = await chapters([[["木橋", 40, 40, 14], [line(0, 1), 40, 80], [line(1, 2), 40, 120], ["1", 40, 400, 7], ["2", 40, 420, 7], ["橋在村口。|鐘在塔上。", 60, 400, 7]], [[LINES[2]!, 40, 80], [LINES[3]!, 40, 120]]]);
    expect(html).toMatch(/id="note_2">.*鐘在塔上。/);
  });

  it("are proved from the file and not from what the build says", async () => {
    const { read, pdf } = await make([[["木橋", 40, 40, 14], [line(0, 1), 40, 80], [line(1, 2), 40, 120], ["1　橋在村口。|2　鐘在塔上。", 40, 500, 7]], [[LINES[2]!, 40, 80], [LINES[3]!, 40, 120]]]);
    const codes = async (typedNotes: IdmlBook["typedNotes"], notes = read.notes): Promise<string[]> => (await buildIdmlWith({ book: { ...read, typedNotes, notes }, pdf, meta }, await nodeImageProcessor())).report.flatMap(({ level, code }) => (level === "red" && code !== "cover-missing" ? [code] : []));
    const [a, b] = read.typedNotes as [TypedNote, TypedNote];
    expect(await codes([a, b])).toEqual([]);
    // The two notes the other way round, in the book alone and in what is said of them too.
    const [[one, first], [two, second]] = [...read.notes] as [[string, StoryPara[]], [string, StoryPara[]]];
    const crossed = new Map([[one, second], [two, first]]);
    expect(await codes([a, b], crossed)).toContain("note-mismatch");
    expect(await codes([{ ...a, body: b.body, number: b.number }, { ...b, body: a.body, number: a.number }], crossed)).toContain("note-mismatch");
    expect(await codes([a, { ...b, before: a.before }])).toContain("note-mismatch");
    expect(await codes([a, { ...b, body: ["2　船在湖邊。"] }])).toContain("note-mismatch");
  });

  const loose = (codes: string[]): string[] => codes.filter((code) => /^typed-notes|conservation|mismatch/.test(code));
  const ONE: Frame[] = [["木橋", 40, 40, 14], [line(0, 1), 40, 80], [line(1, 2), 40, 120]];

  it("are known in whatever way their numbers are written", async () => {
    const wide = `<Content>${LINES[0]!.slice(0, 6)}</Content>${run("１", 'Position="Superscript"')}${run("", "")}<Content>${LINES[0]!.slice(6)}</Content>`;
    const { codes } = await chapters([[["木橋", 40, 40, 14], [wide, 40, 80], ["１　橋在村口。", 40, 500, 7]]]);
    expect(loose(codes)).toEqual(["typed-notes-linked"]);
  });

  it("may be at the end of each chapter under a title, numbered anew", async () => {
    const chapter = (title: string, at: number, ...notes: string[]): Frame => [[title, line(at, 1), line(at + 1, 2), "註釋", ...notes].join("|"), 40, 40];
    const pages = [[chapter("木橋", 0, "1 橋在村口。", "2 鐘在塔上。")], [chapter("麥田", 2, "1 船在湖邊。", "2 羊在山上。")]];
    const all = await chapters(pages);
    expect(all.read.typedNotes.map(({ before, body }) => [before, body[0]])).toEqual([0, 1, 2, 3].map((i) => [LINES[i]!.slice(0, 6), ["1 橋在村口。", "2 鐘在塔上。", "1 船在湖邊。", "2 羊在山上。"][i]]));
    expect(loose(all.codes)).toEqual(["typed-notes-linked"]);
    expect(all.html.match(/<p class="note-title">註釋</g)).toHaveLength(2);
    // Two short pieces may end on one page.
    const near = await chapters([[[[chapter("木橋", 0, "1 橋在村口。")[0], chapter("麥田", 2, "1 船在湖邊。")[0]].join("|"), 40, 40]]]);
    expect(new Set(near.read.notes.keys()).size).toBe(2);
    // What comes after the last may be the next piece, and is told of.
    const more = await chapters([[chapter("木橋", 0, "1 橋在村口。", "2 鐘在塔上。", "清晨的細雨落在湖上。")], pages[1]!]);
    expect(more.html).toMatch(/<p[^>]*>清晨的細雨落在湖上。/);
    expect(more.codes).toContain("typed-notes-after");
    // One without a mark stays under the title, where it was.
    const some = await chapters([[chapter("木橋", 0, "1 橋在村口。", "2 鐘在塔上。", "3 船在湖邊。")], pages[1]!]);
    expect(some.html).toMatch(/註釋<[^]*3 船在湖邊。/);
    expect(loose(some.codes).sort()).toEqual(["typed-notes-kept", "typed-notes-linked"]);
  });

  it("do not make a note of InDesign's own beside them seem wrong", async () => {
    const own = `<Footnote Self="fn1">${para("鐘在塔上。")}</Footnote>`;
    const both = `<Content>${LINES[0]!.slice(0, 6)}</Content>${run("1", 'Position="Superscript"')}${run("", "")}<Content>${LINES[0]!.slice(6, 8)}</Content>${own}<Content>${LINES[0]!.slice(8)}</Content>`;
    const { html, codes } = await chapters([[["木橋", 40, 40, 14], [both, 40, 80], ["1　橋在村口。", 40, 500, 7]]]);
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(2);
    expect(loose(codes)).toEqual(["typed-notes-linked"]);
  });

  it("keep the number their own words begin with", async () => {
    const { html, codes } = await chapters([[["木橋", 40, 40, 14], [line(0, 1), 40, 80], ["1　3、4月間他住在湖邊。", 40, 500, 7]]]);
    expect(html).toMatch(/3、4 ?月間他住在湖邊。/);
    expect(loose(codes)).toEqual(["typed-notes-linked"]);
  });

  it("are not seen in a caption that begins with how many", async () => {
    const { html, codes } = await chapters([[["木橋", 40, 40, 14], [line(0, 3), 40, 80], ["3個孩子在湖邊玩耍", 40, 500, 7]]]);
    expect(html).toMatch(/3 ?個孩子在湖邊玩耍/);
    expect(loose(codes)).toEqual([]);
  });

  it("may have their numbers in one frame beside the notes", async () => {
    // Side by side they are read as rows, and one over the other as two frames.
    for (const width of [18, 340]) {
      const { html, codes } = await chapters([[["木橋", 40, 40, 14], [line(0, 10), 40, 80], [line(1, 11), 40, 120], [line(2, 12), 40, 160], ["10|11|12", 40, 400, 7, width], ["橋在村口。|鐘在塔上。|船在湖邊。", 60, 400, 7]]]);
      expect(html.match(/epub:type="noteref"/g)).toHaveLength(3);
      expect(loose(codes)).toEqual(["typed-notes-linked"]);
    }
  });

  it("are right where the book has one paragraph twice", async () => {
    const same = `<Content>資料來源</Content>${mark(1)}<Content>：村史</Content>`;
    const page = (note: string): Frame[] => [[LINES[0]!, 40, 40], [same, 40, 80], [note, 40, 500, 7]];
    const { html, codes } = await chapters([page("1　橋在村口。"), page("1　鐘在塔上。")]);
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(2);
    expect(loose(codes)).toEqual(["typed-notes-linked"]);
  });

  it("are told of where they are named in Chinese numbers and have no mark", async () => {
    const { codes } = await chapters([[["木橋", 40, 40, 14], [LINES[0]!, 40, 80], ["註一：橋在村口。", 40, 500, 7]]]);
    expect(loose(codes)).toEqual(["typed-notes-loose"]);
  });

  it("are not taken for one on the page after, which has lost its mark", async () => {
    const { html, built } = await chapters([[...ONE, ["1　橋在村口。|2　鐘在塔上。", 40, 500, 7]], [[LINES[2]!, 40, 80], ["1　船在湖邊。", 40, 500, 7]]]);
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(2);
    expect(built.report.find(({ code }) => code === "typed-notes-linked")).toMatchObject({ pages: [1] });
  });

  it("begin again within one frame where a new piece does", async () => {
    const { html, codes } = await chapters([[["木橋", 40, 40, 14], [line(0, 8), 40, 80], [line(1, 9), 40, 120], [line(2, 1), 40, 160], ["8　橋在村口。|9　鐘在塔上。|1　船在湖邊。", 40, 500, 7]]]);
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(3);
    expect(loose(codes)).toEqual(["typed-notes-linked"]);
  });

  it("are told of too where their numbers are in frames of their own", async () => {
    const { html, codes } = await chapters([[...ONE, [LINES[2]!, 40, 160], ["1", 40, 400, 7], ["2", 40, 420, 7], ["3", 40, 440, 7], ["橋在村口。|鐘在塔上。|船在湖邊。", 60, 400, 7]], [[LINES[3]!, 40, 80]]]);
    expect(html.match(/epub:type="noteref"/g)).toHaveLength(2);
    expect(html.indexOf("船在湖邊")).toBeGreaterThan(html.indexOf(LINES[3]!));
    expect(loose(codes).sort()).toEqual(["typed-notes-linked", "typed-notes-loose"]);
  });

  it("leave what stands above the next title to its chapter", async () => {
    const { read, pdf } = await make([[["木橋", 40, 40, 14], [line(0, 1), 40, 80], ["註3　橋在村口。", 40, 500, 7]], [["湖邊小鎮", 40, 40], ["漁網", 40, 80, 14], [LINES[2]!, 40, 120]]]);
    const at = read.paragraphs.findIndex((one) => textOf(one) === "漁網");
    const { epub } = await buildIdmlWith({ book: read, pdf, meta, structure: [{ index: 0, role: "h1" }, { index: at, role: "h1" }] }, await nodeImageProcessor());
    const zip = await JSZip.loadAsync(epub);
    const html = (await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).sort().map((one) => zip.file(one)!.async("string"))));
    expect(html.find((one) => one.includes("橋在村口"))).toContain("木橋");
    expect(html.find((one) => one.includes("湖邊小鎮"))).toContain("漁網");
    expect(html.find((one) => one.includes("湖邊小鎮"))).not.toContain("橋在村口");
  });

  it("go to the end of the chapter, and are told of, where no mark or two may be theirs", async () => {
    const { html, built, codes } = await chapters([[["木橋", 40, 40, 14], [line(0, 1), 40, 80], [line(1, 1), 40, 120], ["註1　橋在村口。", 40, 500, 7]], [[LINES[2]!, 40, 80], [LINES[3]!, 40, 120]]]);
    expect(html).not.toContain("noteref");
    expect(html.indexOf("橋在村口")).toBeGreaterThan(html.indexOf(LINES[3]!));
    expect(built.report.find(({ code }) => code === "typed-notes-loose")).toMatchObject({ level: "yellow", pages: [1] });
    expect(codes).not.toContain("conservation-failed");
  });

  it("are not seen in a small list that is numbered", async () => {
    const { html, codes } = await chapters([[["木橋", 40, 40, 14], [LINES[0]!, 40, 80], [LINES[1]!, 40, 120], ["1　兩杯水。|2　一匙鹽。", 40, 500, 7]], [[LINES[2]!, 40, 80], [LINES[3]!, 40, 120]]]);
    expect(html).toContain("兩杯水");
    expect(codes.filter((code) => code.startsWith("typed-notes"))).toEqual([]);
  });
});

describe("a printed list with pages of the front matter and appendices", () => {
  const chapterOf = (title: string, i: number, size = 14): Frame[] => [[title, 40, 60, size], [LINES[i]!, 40, 100]];

  it("is known where half of its pages are in Roman numbers", async () => {
    const list: Frame[] = [["目錄", 40, 30, 14], ["山谷序 iv|木橋序 viii|湖邊序 xi|第一章　渡口 1|第二章　石塔 3", 40, 60]];
    const names = ["山谷序", "木橋序", "湖邊序", "第一章　渡口", "第二章　石塔"];
    const { read } = await make([list, ...names.map((name, i) => chapterOf(name, i))]);
    expect(titles(read)).toEqual(names.map((name) => `1 ${name}`));
    expect(read.contents.size).toBeGreaterThanOrEqual(5);
  });

  it("finds an appendix by its name, under the part of the appendices", async () => {
    const list: Frame[] = [["目錄", 40, 30, 14], ["渡口 2|石塔 3|附錄 4|附錄一：漁網 5|附錄二：麥田 6", 40, 60]];
    const { read } = await make([list, chapterOf("渡口", 0), chapterOf("石塔", 1), [["附錄", 100, 200, 20]], [...chapterOf("漁網", 2), ["附錄一：漁網", 200, 540, 7]], [...chapterOf("麥田", 3), ["附錄二：麥田", 200, 540, 7]]]);
    expect(titles(read)).toEqual(["1 渡口", "1 石塔", "1 附錄", "2 漁網", "2 麥田"]);
  });
});

describe("a title whose number print writes in another way than the list", () => {
  const book = (names: string[], opened: string[]): Promise<{ read: IdmlBook }> => make([
    [["目次", 40, 40, 14], [names.map((name, i) => `${name}  /${i + 2}`).join("|"), 40, 80]],
    ...opened.map((name, i): Frame[] => [[String(i + 1), 100, 100, 16], [name, 100, 140, 13], [LINES[i]!, 40, 300]]),
  ]);

  it("is its number and its name", async () => {
    const { read } = await book(["一、木橋", "二、漁網", "三、麥田"], ["木橋", "漁網", "麥田"]);
    expect(titles(read)).toEqual(["1 1\u3000木橋", "1 2\u3000漁網", "1 3\u3000麥田"]);
  });

  it("is its number alone where the name is another", async () => {
    const { read } = await book(["一、木橋", "二、漁網", "三、麥田"], ["木橋", "漁網", "燈塔"]);
    expect(titles(read)).not.toContain("1 3\u3000燈塔");
  });
});

describe("titles in styles that name their levels", () => {
  it("are under those the list has where they are smaller, whatever their styles say", async () => {
    const names = ["木橋", "漁網", "麥田"];
    const styles = `<ParagraphStyle Self="ParagraphStyle/H2-1" Name="H2-1" PointSize="19"/><ParagraphStyle Self="ParagraphStyle/P2-h1" Name="P2-h1" PointSize="10"/>`;
    const book = (chapter: string, section: string): BookSpec => ({
      pages: 4, styles,
      stories: { list: [para("目次", { size: 14 }), ...names.map((name, i) => para(`${name} ${i + 2}`))].join(""), ...Object.fromEntries(names.map((name, i) => [`s${i}`, para(name, { style: chapter, size: 19 }) + para(`${name}的往事`, { style: section, size: 10, attributes: `FontStyle="Bold"` }) + para(LINES[i]!)])) },
      items: [{ page: 0, story: "list", box: [40, 30, 380, 300] }, ...names.map((_, i) => ({ page: i + 1, story: `s${i}`, box: [40, 30, 380, 300] as [number, number, number, number] }))],
    });
    const levels = async (spec: BookSpec): Promise<string[]> => {
      const pdf = fakePdf([["目次", ...names.map((name, i) => `${name} ${i + 2}`)], ...names.map((name, i) => [name, `${name}的往事`, LINES[i]!])].map((lines) => lines.map((line, i): [number, number, string] => [40, 50 + 30 * i, line])));
      return titles(await readIdml({ idml: await makeIdml(spec), pdf }));
    };
    const expected = names.flatMap((name) => [`1 ${name}`, `2 ${name}的往事`]);
    expect(await levels(book("H2-1", "P2-h1"))).toEqual(expected);
    // Those that say what they are stay as they are.
    expect(await levels(book("P2-h1", "H2-1"))).toEqual(expected);
  });
});
