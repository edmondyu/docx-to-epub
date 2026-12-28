import { numberApart } from "../../src/idml/headings.js";
import { describe, expect, it } from "vitest";
import { navName, navNames, oneGap } from "../../src/idml/nav-names.js";
import type { IdmlBook } from "../../src/idml/read.js";

/** What the contents of the EPUB call these titles, each with the number of its page, by the lines of a printed list. */
function named(list: string[], titles: [text: string, folio: string][]): { titles: string[]; told: Record<string, string | undefined> } {
  const texts = [...list, ...titles.map(([text]) => text)];
  const book = {
    infos: texts.map((text, index) => ({ index, text })), contents: new Set(list.map((_, at) => at)),
    paragraphs: texts.map((_, at) => ({ page: Math.max(0, at - list.length + 1) })),
    layout: { pages: ["", ...titles.map(([, folio]) => folio)].map((name) => ({ name })) }, print: [{ number: 1 }], match: { offset: 0 },
  } as unknown as IdmlBook;
  const { names, report } = navNames(book, titles.map(([text], i) => ({ own: [list.length + i], text })));
  return { titles: titles.map(([text], i) => names.get(list.length + i) ?? text), told: Object.fromEntries(report.map(({ code, detail }) => [code, detail])) };
}

describe("the names in the contents of an EPUB", () => {
  it("are those of the printed contents where it says who wrote it, numbers it, or says less", () => {
    expect(named(["目錄", "推薦序・林溪博士  vii", "一、渡口  3", "石塔  9"], [["推薦序", "vii"], ["渡口", "3"], ["石塔——岸上的人", "9"]]).titles).toEqual(["推薦序・林溪博士", "一、渡口", "石塔"]);
    expect(named(["序一 山谷的早晨 林溪\u3000iv"], [["序一　山谷的早晨", "iv"]]).titles).toEqual(["序一　山谷的早晨　林溪"]);
  });
  it("are so past the thousandth page, and keep a year that ends a title", () => {
    expect(named(["推薦序　998", "一、渡口　1024", "石塔 1998"], [["推薦序", "998"], ["渡口", "1024"], ["石塔 1998", "1030"]]).titles).toEqual(["推薦序", "一、渡口", "石塔 1998"]);
  });
  it("have nothing of a slash before the number of the page", () => {
    expect(named(["序　/5", "渡口　/ 12"], [["序", "5"], ["渡口", "12"]]).titles).toEqual(["序", "渡口"]);
  });
  it("are so with wide digits, and have no number of a page, be it Roman or after p.", () => {
    expect(named(["１ 山谷的燈　林溪 ２", "２ 渡口　周岸 p. 12", "推薦序 vii", "石塔 …… p.20", "River VI"], [["山谷的燈", "2"], ["渡口", "12"], ["推薦序", "vii"], ["石塔", "20"], ["River VI", "30"]]))
      .toEqual({ titles: ["１　山谷的燈　林溪", "２　渡口　周岸", "推薦序", "石塔", "River VI"], told: {} });
  });
  it("find a title that the book says more of than the list, which has its author", () => {
    expect(named(["２ 渡口　周岸 3"], [["渡口　與漁網", "3"], ["周岸", "4"]])).toEqual({ titles: ["２　渡口　周岸", "周岸"], told: {} });
    expect(named(["The Storm 5"], [["The Lamp", "9"]]).titles).toEqual(["The Lamp"]);
    expect(named(["渡口 之夜"], [["渡口 與漁網", "9"]]).titles).toEqual(["渡口 與漁網"]);
  });
  it("have a space between the number of a chapter and its name, be there a printed contents or not", () => {
    expect(named([], [["第一章山谷的燈", "1"], ["第 2 章「渡口」", "2"], ["第三章：石塔", "3"], ["第一課堂", "4"], ["第四章", "5"]]).titles).toEqual(["第一章　山谷的燈", "第 2 章　「渡口」", "第三章：石塔", "第一課堂", "第四章"]);
    expect(named(["第一章山谷的燈 3"], [["山谷的燈", "3"]]).titles).toEqual(["第一章　山谷的燈"]);
  });
  it("are the book's where only the spaces differ, or where two entries would be one title", () => {
    expect(named(["1 渡口  3", "自 序  1"], [["1　渡口", "3"], ["自序", "1"]]).titles).toEqual(["1　渡口", "自序"]);
    expect(named(["推薦序／林溪 1", "推薦序／周岸 2"], [["推薦序", "9"]]).titles).toEqual(["推薦序"]);
  });
  it("tell prefaces of one name by their pages, and take one called by its writer", () => {
    expect(named(["推薦序／林溪 1", "推薦序／周岸 5", "序言・周岸 8"], [["推薦序", "1"], ["推薦序", "5"], ["周序", "8"]]).titles).toEqual(["推薦序／林溪", "推薦序／周岸", "序言・周岸"]);
  });
  it("tell prefaces listed under one name by their writers alone, and are none of the numbers of parts and further writers", () => {
    expect(named(["推薦序", "林溪 (渡口書會) 004", "周岸 006"], [["推薦序", "4"], ["推薦序", "6"]])).toEqual({ titles: ["推薦序　林溪 (渡口書會)", "推薦序　周岸"], told: {} });
    expect(named(["Chapter 1", "渡口  3", "／周岸 5"], [["渡口", "3"]]).told).toEqual({});
  });
  it("keep a number at their end that is of no page", () => {
    expect(named(["山谷 COVID-19", "番外 2", "9", "20"], [["山谷 COVID-19", "9"], ["番外 2", "20"]])).toEqual({ titles: ["山谷 COVID-19", "番外 2"], told: {} });
  });
  it("have a plain space between Latin words", () => {
    expect(oneGap("The River\nValley")).toBe("The River Valley");
    expect(oneGap("渡口\tThe River")).toBe("渡口　The River");
  });
  it("are whole where the list has them over two lines, after a part, or with whoever wrote them in another column", () => {
    expect(named(["渡口要等一百年：", "岸上的人", "「石塔」", "林溪", "周岸", "3", "9"], [["渡口要等一百年：岸上的人｜林溪", "3"], ["「石塔」｜周岸", "9"]]).titles).toEqual(["渡口要等一百年：岸上的人　林溪", "「石塔」　周岸"]);
    expect(named(["春之部 渡口 3"], [["春之部", "2"], ["渡口", "3"]])).toEqual({ titles: ["春之部", "渡口"], told: {} });
  });
  it("tell of what the book calls otherwise or does not have", () => {
    const { titles, told } = named(["渡口上的燈 3", "石塔 9"], [["岸邊的人", "3"]]);
    expect(titles).toEqual(["岸邊的人"]);
    expect(told).toEqual({ "contents-wording": "PDF 第 1 頁「渡口上的燈」，正文是「岸邊的人」", "contents-untitled": "PDF 第 1 頁「石塔」" });
  });
  it("are of no one writer where another preface of the same name follows", () => {
    expect(named(["推薦序／林溪 2", "／周岸 3"], [["推薦序", "2"]]).titles).toEqual(["推薦序"]);
    expect(named(["推薦序／林溪 2", "／周岸 3"], [["推薦序", "2"], ["推薦序", "3"]]).titles).toEqual(["推薦序／林溪", "推薦序／周岸"]);
    expect(named(["渡口／林溪 2", "／攝影：周岸"], [["渡口", "2"]]).titles).toEqual(["渡口／林溪"]);
  });
  it("have the writer after each on its line, where the writers are in columns", () => {
    const rows: [text: string, story: string, x: number, y: number][] = [
      ["山谷", "t", 50, 10], ["石塔", "t", 50, 30], ["後記", "t", 50, 50], ["橋上的燈", "t", 260, 10], ["渡口", "t", 50, 70], ["渡口要等一百年：", "t", 100, 62], ["岸上的人", "t", 100, 78],
      ["林溪", "w", 200, 10], ["許舟", "w", 200, 30], ["120", "w", 200, 50], ["周岸", "w", 410, 10], ["顧川", "w", 300, 70],
    ];
    const titles = ["山谷", "橋上的燈", "石塔　許舟", "後記", "渡口", "渡口要等一百年：岸上的人"];
    const texts = [...rows.map(([text]) => text), ...titles];
    const book = {
      infos: texts.map((text, index) => ({ index, text })), contents: new Set(rows.keys()),
      paragraphs: texts.map((_, at) => ({ page: at < rows.length ? 0 : at, story: rows[at]?.[1] ?? "s", size: 10, place: rows[at] ? { page: 0, at } : null })),
      layout: { pages: texts.map(() => ({ name: "" })) }, print: [{ number: 1, x: rows.map(([, , x]) => x), y: rows.map(([, , , y]) => y) }], match: { offset: 0 },
    } as unknown as IdmlBook;
    const { names } = navNames(book, titles.map((text, i) => ({ own: [rows.length + i], text })));
    expect(titles.map((text, i) => names.get(rows.length + i) ?? text)).toEqual(["山谷　林溪", "橋上的燈　周岸", "石塔　許舟", "後記", "渡口", "渡口要等一百年：岸上的人"]);
  });
  it("tell of the same letters in another order", () => {
    const { titles, told } = named(["岸上貴族 3"], [["貴族岸上", "3"]]);
    expect(titles).toEqual(["貴族岸上"]);
    expect(told).toEqual({ "contents-wording": "PDF 第 1 頁「岸上貴族」，正文是「貴族岸上」" });
  });
  it("tell of nothing where a name in two languages has the other first", () => {
    expect(named(["渡口 River 3"], [["River／渡口", "3"]]).told).toEqual({});
    expect(named(["2032年日記 3"], [["2023年日記", "3"]]).told).toHaveProperty("contents-wording");
  });
  it("have a wide space for the dash after what a preface is called, and one about the stroke after a number", () => {
    expect(navName("自序－只想看燈")).toBe("自序　只想看燈");
    expect(navName("推薦序三 －River & Valley")).toBe("推薦序三　River & Valley");
    expect(navName("1 / 要點燈")).toBe("1 / 要點燈");
  });
  it("have one wide space for each gap", () => {
    expect(navName("第一章： 渡口\n石塔")).toBe("第一章：渡口　石塔");
    expect(navName("附錄一 －渡口")).toBe("附錄一　渡口");
    expect(navName("－渡口之燈")).toBe("渡口之燈");
    expect(navName("序 章：渡口︱石塔")).toBe("序章：渡口——石塔");
    expect(oneGap("推薦序     ◎林溪")).toBe("推薦序　◎林溪");
    expect(oneGap("School Island")).toBe("School Island");
  });
});

describe("the number of a title", () => {
  it("has a wide space after it, whatever it counts", () => {
    expect(["第一章山谷", "第一節山谷", "第二篇山谷", "第三部山谷", "第四卷山谷"].map(numberApart)).toEqual(["第一章\u3000山谷", "第一節\u3000山谷", "第二篇\u3000山谷", "第三部\u3000山谷", "第四卷\u3000山谷"]);
    for (const text of ["第一部分", "第一節課", "第一課堂", "第三回合", "第二篇文章", "第一章 山谷"]) expect(numberApart(text)).toBe(text);
  });
});
