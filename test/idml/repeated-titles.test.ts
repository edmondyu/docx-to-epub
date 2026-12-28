import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const TEXT = ["晨霧籠罩山谷，牧人趕着羊群走過木橋，", "孩子在後面數着遠處傳來的悠長鐘聲。"];
/** A line of a page: "#" before the title of a chapter, "+" before a larger line, "*" before a bold one, "~" before a bold one with no room over it; "" is two lines of text. */
type Sign = "#" | "+" | "*" | "~";
const BOLD = { attributes: `FontStyle="Bold"` };
const SET = { "#": { size: 20 }, "+": { size: 12 }, "*": BOLD, "~": BOLD };
async function make(pages: string[][], { styles = "", setAs = SET as Record<Sign, Parameters<typeof para>[1]>, text = {} as Parameters<typeof para>[1] } = {}): Promise<{ read: IdmlBook; pdf: ReturnType<typeof fakePdf> }> {
  const signOf = (line: string): Sign | undefined => (line[0]! in setAs ? (line[0] as Sign) : undefined);
  const plain = (line: string): string => (signOf(line) ? line.slice(1) : line || TEXT.join(""));
  const pdf = fakePdf(pages.map((lines) => {
    let y = 60;
    return lines.flatMap((line): [number, number, string][] => {
      const sign = signOf(line);
      y += sign && sign !== "~" ? 36 : 16;
      if (line) return [[40, y, plain(line)]];
      y += 16;
      return [[40, y - 16, TEXT[0]!], [40, y, TEXT[1]!]];
    });
  }));
  const read = await readIdml({ idml: await makeIdml({ pages: pages.length, styles, stories: Object.fromEntries(pages.map((lines, i) => [`s${i}`, lines.map((line) => para(plain(line), signOf(line) ? setAs[signOf(line)!] : text)).join("")])), items: pages.map((_, page) => ({ page, story: `s${page}`, box: [40, 40, 400, 580] as [number, number, number, number] })) }), pdf });
  return { read, pdf };
}
const titles = ({ infos }: IdmlBook): string[] => infos.filter(({ headingLevel }) => headingLevel > 1).map(({ headingLevel, text }) => `${headingLevel} ${text}`);
const groups = ({ repeated }: IdmlBook): [number, number][] => repeated.map(({ level, own }) => [level, own.length]);
/** Three chapters, each with the same lines. */
const book = (...lines: string[]): string[][] => ["一", "二", "三"].map((n) => [`#山谷${n}`, "", ...lines.map((line) => (line ? line.replace(/(?=。?$)/, n) : line))]);

describe("lines set alike all through a book", () => {
  it("are titles under those of the chapters, by which holds which and how large they are, and told of", async () => {
    const { read, pdf } = await make(book("+渡口", "", "*漁網", "", "*燈塔", "", "+木橋", ""));
    expect(titles(read).slice(0, 4)).toEqual(["2 渡口一", "3 漁網一", "3 燈塔一", "2 木橋一"]);
    expect(groups(read)).toEqual([[3, 6]]);
    expect(read.titleGroups.filter(({ isInferred }) => isInferred).map(({ level, own }) => [level, own.length])).toEqual([[3, 6]]);
    expect(read.report.find(({ code }) => code === "titles-inferred")).toMatchObject({ level: "yellow", pages: [1, 2] });
    // The contents goes no deeper for them.
    const { contents } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never }, await nodeImageProcessor());
    expect(contents.map(({ title }) => title)).toEqual(["一", "二", "三"].flatMap((n) => [`山谷${n}`, `渡口${n}`, `木橋${n}`]));
  });

  it("are so by their numbers alone where each opens a page, with one between them that is set otherwise", async () => {
    const pages = (...numbers: string[]): string[][] => ["一", "二", "三"].flatMap((name, i) => [[`#山谷${name}`, ""], ...numbers.map((n, at) => [`${n === "2" && !i ? "~" : "*"}${n}　${["渡口", "漁網", "燈塔"][at]}${name}`, ""])]);
    const { read } = await make(pages("1", "2", "3"), { setAs: { ...SET, "~": { size: 9 } } });
    expect(titles(read)).toEqual(["一", "二", "三"].flatMap((name) => [`2 1　渡口${name}`, `2 2　漁網${name}`, `2 3　燈塔${name}`]));
    expect(titles((await make(pages("4", "9", "7"))).read)).toEqual([]);
  });

  it("are of one group alone, where some of those numbered are set otherwise in every chapter", async () => {
    const pages = ["一", "二", "三", "四", "五", "六"].map((name) => [`#山谷${name}`, "", `*1　渡口${name}`, "", `+2　漁網${name}`, "", `*3　燈塔${name}`, ""]);
    const { read } = await make(pages, { setAs: { ...SET, "+": { size: 11, attributes: `FontStyle="Bold"` } } });
    const own = read.repeated.flatMap((one) => one.own);
    expect(own.length).toBeGreaterThan(0);
    expect(new Set(own).size).toBe(own.length);
  });

  it("are none where they are few, together, sentences, with no room over them or with no text under them", async () => {
    const few = [["#山谷", "", "*渡口", "", "*漁網", ""], ["#木橋", "", "*燈塔", ""], ["#鐘聲", ""]];
    for (const pages of [few, book("*渡口", "*漁網", "*燈塔", ""), book("*渡口的燈亮了。", "", "*漁網收起了。", ""), book("~渡口", "", "~漁網", ""), book("*渡口", "漁網", "", "*燈塔", "木橋", "")]) {
      const { read } = await make(pages);
      expect([titles(read), groups(read)]).toEqual([[], []]);
    }
  });

  it("are none where they are names of who speaks, passages or days", async () => {
    const pages = (...lines: string[]): string[][] => ["山谷", "木橋", "鐘聲"].map((title, i) => [`#${title}`, "", ...lines.slice(i * 2, i * 2 + 2).flatMap((line) => [`*${line}`, ""])]);
    const lists = [["阿明", "小雲", "阿明", "小雲", "阿明", "小雲"], ["約翰福音三章一節", "詩篇二十三篇", "路加福音十章二十五至三十七節", "羅馬書八章一節上", "創世記一章", "馬可福音二章三、四節"], ["三月一日", "3月2日", "三月", "四月五日（星期三）", "星期一", "十二月三十一號"]];
    for (const lines of lists) {
      const { read } = await make(pages(...lines));
      expect([titles(read), groups(read)]).toEqual([[], []]);
      expect(read.possible.flatMap(({ own }) => own).length).toBeGreaterThan(0);
    }
    // Some that many chapters have are among others all the same.
    expect(groups((await make(pages("引言", "結語", "三月的雨", "結語", "二章書", "結語"))).read)).toEqual([[2, 6]]);
  });

  it("make the contents no deeper where there are no others of their level", async () => {
    const { read, pdf } = await make(book("*漁網", "", "*燈塔", ""));
    expect(groups(read)).toEqual([[2, 6]]);
    const { contents } = await buildIdmlWith({ book: read, pdf, meta: { title: "書", author: "甲" } as never }, await nodeImageProcessor());
    expect(contents.map(({ title }) => title)).toEqual(["山谷一", "山谷二", "山谷三"]);
  });

  it("are titles though few in a style of their own, larger and in another font", async () => {
    const style = (name: string, size: number, font: string): string => `<ParagraphStyle Self="ParagraphStyle/${name}" Name="${name}" PointSize="${size}"><Properties><AppliedFont type="string">${font}</AppliedFont></Properties></ParagraphStyle>`;
    const pages = [["#山谷", "", "*漁網", ""], ["#木橋", "", "*燈塔", ""], ["#鐘聲", ""]];
    const all = async (font: string): Promise<string[]> => titles((await make(pages, { styles: style("a", 10.5, font) + style("t", 10, "MSungHK"), setAs: { ...SET, "*": { style: "a", size: 10.5 } }, text: { style: "t" } })).read);
    expect(await all("MSungHK Medium")).toEqual(["2 漁網", "2 燈塔"]);
    expect(await all("MSungHK")).toEqual([]);
  });

  it("are of the level of the titles that they are set as, though there is one", async () => {
    const pages = book("+渡口", "", "+木橋", "");
    pages[1]!.push("~細雨", "");
    const { read } = await make(pages, { setAs: { ...SET, "~": { size: 11.45 } } });
    expect(titles(read).slice(2)).toEqual(["2 渡口二", "2 木橋二", "2 細雨", "2 渡口三", "2 木橋三"]);
    // Not so the names of who speaks.
    pages[1]!.push(..."阿明 小雲 阿明 小雲 阿明 小雲".split(" ").flatMap((name) => [`~${name}`, ""]));
    expect(titles((await make(pages, { setAs: { ...SET, "~": { size: 11.45 } } })).read).filter((one) => /阿明|小雲/.test(one))).toEqual([]);
  });
});
