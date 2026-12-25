import { describe, expect, it } from "vitest";
import { contentsItems, findContentsPages, type ContentsLine } from "../../src/build/contents-page.js";
import { build } from "../../src/node.js";
import { makeDocx, type ParaSpec } from "../helpers/make-docx.js";

const TEXT = "雨下了整夜，屋簷的水一直滴到天亮才停。";
const line = (text: string, extra: Partial<ContentsLine> = {}): ContentsLine => ({ text, isHeading: false, isOther: false, isLinked: () => false, ...extra });
const heading = (text: string): ContentsLine => line(text, { isHeading: true });
const found = (...lines: (string | ContentsLine)[]) =>
  findContentsPages(lines.map((item) => (typeof item === "string" ? line(item) : item))).map((page) => page.lines);
const BOOK = [heading("第一章　渡口"), TEXT, heading("第二章　燈塔"), TEXT, heading("後記"), TEXT];

describe("findContentsPages", () => {
  it("finds lines that repeat the headings, however they are spaced, and names between them", () => {
    expect(found("序言的話", "目　錄", "第一章：渡口", "", "下篇", "第二章 燈塔", "後記", TEXT, ...BOOK)).toEqual([
      ["目　錄", "第一章：渡口", "下篇", "第二章 燈塔", "後記"],
    ]);
  });

  it("goes by page numbers too, after a tab or run on to the words", () => {
    const tabs = ["目次", "渡口\t3", "小結\t9", "燈塔\t12", "小結\t20"];
    expect(found(...tabs, TEXT)).toEqual([tabs]);
    const glued = ["目次", "渡口003", "燈塔012", "歸舟120"];
    expect(found(...glued, "寫於2019", TEXT)).toEqual([glued]);
    const tabbed = ["目錄", "房間101\t3", "燈塔\t12", "後記\t20"];
    expect(found(...tabbed, "房間101", TEXT)).toEqual([tabbed]);
    expect(found(...tabbed, "第一章 燈塔", "一共100", TEXT)).toEqual([tabbed]);
    expect(found(...tabbed, `${"他說那年冬天的事情".repeat(8)}每個月的工資只有120`, TEXT)).toEqual([tabbed]);
    const long = ["目錄", "渡口\t3", `${"The Lighthouse Keeper ".repeat(4)}\t9`, `${"很長的篇名".repeat(16)}\t11`, "燈塔\t12", "後記\t20"];
    expect(found(...long, TEXT)).toEqual([long]);
    const wide = ["目次", "渡口003", `${"The Lighthouse Keeper ".repeat(4)}and I009`, "燈塔012", "歸舟120"];
    expect(found(...wide, TEXT)).toEqual([wide]);
    const mixed = ["目錄", "渡口  503", "燈塔  512", "歸舟520"];
    expect(found(...mixed, TEXT)).toEqual([mixed]);
    const leaders = ["目錄", `渡口${".".repeat(80)}3`, `燈塔${".".repeat(80)}12`, `歸舟${".".repeat(80)}20`];
    expect(found(...leaders, TEXT)).toEqual([leaders]);
    expect(found(...glued, "渡口", "一共150", TEXT)).toEqual([glued]);
  });

  it("says when lines after the list still look like it", () => {
    const list = ["目錄", "渡口\t3", "燈塔\t12", "歸舟\t20"].map((text) => line(text));
    const partial = (...after: ContentsLine[]) => findContentsPages([...list, ...after]).map(({ isPartial }) => isPartial);
    expect(partial(line("", { isOther: true }), line("後記\t31"), line(TEXT))).toEqual([true]);
    expect(partial(line(TEXT.repeat(4)), line("後記\t31"))).toEqual([true]);
    expect(partial(line(TEXT), line(TEXT))).toEqual([false]);
    const pages = findContentsPages([...list, line("", { isOther: true }), line("後記\t31")]);
    for (const isDropped of [true, undefined]) {
      expect(contentsItems(pages, isDropped).find(({ code }) => code === "contents-page-partial")).toMatchObject({ level: "yellow", paragraph: 3 });
    }
  });

  it("stops at the chapter itself, marked as a heading or not", () => {
    const list = ["目錄", "渡口\t3", "燈塔\t12", "歸舟\t20"];
    expect(found(...list, "渡口", TEXT)).toEqual([list]);
    expect(found(...list, heading("渡口"), TEXT)).toEqual([list]);
  });

  it("ends before a sentence, and at another list", () => {
    const list = ["目錄", "渡口\t3", "燈塔\t12", "歸舟\t20"];
    for (const said of ["那年的雨特別大。", "他說：「走吧！」", "誰在敲門？", "雨還在下⋯⋯", "It rained all night.", "雨下了整夜｡", "It rained all night．", "「走吧！｣", "【那年的雨特別大。】", "［雨停了。］", "雨停了。*", "雨停了。[1]", "《雨停了。》", "雨停了。（12）"]) {
      const pages = findContentsPages([...list, said, "夜航\t31", TEXT].map((text) => line(text)));
      expect(pages.map(({ lines, isPartial }) => ({ lines, isPartial }))).toEqual([{ lines: list, isPartial: true }]);
      const untabbed = ["目錄", "第一章 渡口", "第二章 燈塔", "後記"];
      expect(findContentsPages([...untabbed, said, "第二章 燈塔"].map((text) => line(text)).concat(BOOK.map((one) => (typeof one === "string" ? line(one) : one))))).toMatchObject([{ lines: untabbed, isPartial: true }]);
    }
    expect(found(...list, "獻給母親", ...list, TEXT)).toEqual([list, list]);
    expect(findContentsPages([...list, "獻給母親", ...list, TEXT].map((text) => line(text))).map(({ isPartial }) => isPartial)).toEqual([false, false]);
    expect(found("｛目錄｝", ...list, TEXT)).toEqual([["｛目錄｝", ...list]]);
    const asks = ["目錄", "誰在敲門？\t3", "走吧！", "燈塔\t12", "No. 5 St.\t20"];
    expect(found(...asks, TEXT, heading("走吧！"), TEXT)).toEqual([asks]);
  });

  it("keeps a sentence whose note's number could be the next page", () => {
    const list = ["目錄", "渡口\t3", "燈塔\t12", "歸舟\t15"];
    for (const said of ["他走了。16", "「走吧！」18", "他走了。1", "他走了。¹", "他走了。①", "他走了。16、17", "他走了．16", "He left.16"]) {
      const pages = findContentsPages([...list, said, "夜航20", TEXT].map((text) => line(text)));
      expect(pages.map(({ lines, isPartial }) => ({ lines, isPartial }))).toEqual([{ lines: list, isPartial: true }]);
    }
    const glued = ["目錄", "渡口3", "誰在敲門？ 012", "走吧！16", "燈塔20", "歸舟25"];
    expect(found(...glued, heading("走吧！"), TEXT)).toEqual([glued]);
    const spaced = findContentsPages([...list, "他走了． 16", "He left. 17", "版本1.18", "誰在敲門？\t19", TEXT].map((text) => line(text)));
    expect(spaced).toMatchObject([{ strays: [4, 5, 6], isPartial: false }]);
    expect(spaced[0]!.lines).toHaveLength(8);
  });

  it("takes dots that lead to no page for no sentence", () => {
    for (const dots of ["………", "⋯⋯⋯⋯", "........"]) {
      const list = ["目錄", `塔下的人${dots}`, `渡口${dots}3`, `燈塔${dots}12`, `歸舟${dots}20`];
      expect(found(...list, TEXT)).toEqual([list]);
    }
  });

  it("says when a sentence leaves too little of a list to know it by", () => {
    const missedIn = (...lines: string[]) => {
      const missed: number[] = [];
      expect(findContentsPages(lines.map((text) => line(text)), missed)).toEqual([]);
      return missed;
    };
    const split = missedIn("序", "目錄", "渡口\t3", "燈塔\t12", TEXT, "歸舟\t20", "後記\t31");
    expect(split).toEqual([1]);
    expect(missedIn("目錄", "誰在敲門？", "渡口\t3", "燈塔\t12", "歸舟\t20")).toEqual([0]);
    expect(missedIn("目錄", "渡口\t3", "燈塔\t12", TEXT.repeat(4), "歸舟\t20")).toEqual([0]);
    expect(missedIn("目錄", "渡口\t3", TEXT, TEXT)).toEqual([]);
    expect(missedIn("目錄", TEXT, TEXT)).toEqual([]);
    for (const isDropped of [true, undefined]) {
      expect(contentsItems([], isDropped, split)).toMatchObject([{ level: "yellow", code: "contents-page-unclear", paragraph: 1 }]);
    }
    expect(contentsItems([], false, split)).toEqual([]);
  });

  it("asks about the lines within it that may be none of it", () => {
    const pages = findContentsPages(["目錄", "渡口\t3", "獻給母親", "-----", "燈塔\t12", "歸舟\t20", "獻給父親", TEXT].map((text) => line(text)));
    expect(pages[0]!.strays).toEqual([2]);
    for (const isDropped of [true, undefined]) {
      expect(contentsItems(pages, isDropped).find(({ code }) => code === "contents-page-strays")).toMatchObject({ level: "yellow", paragraph: 2, detail: "獻給母親" });
    }
    expect(contentsItems(pages, false)).toEqual([]);
  });

  it("knows a title of one character only where a heading is no more than that", () => {
    const straysOf = (...headings: string[]) => findContentsPages([...["目錄", "渡口\t3", "序", "燈塔\t12", "歸舟\t20", TEXT].map((text) => line(text)), ...headings.map((text) => ({ ...line(text), isHeading: true }))])[0]!.strays;
    expect(straysOf("序", "渡口")).toEqual([]);
    expect(straysOf("序幕", "渡口")).toEqual([2]);
  });

  it("asks about lines that only end in a number, unless most of the list is typed so", () => {
    const straysOf = (lines: string[], ...more: ContentsLine[]) => findContentsPages([...lines.map((text) => line(text)), ...more])[0]!.strays;
    expect(straysOf(["目錄", "渡口\t3", "燈塔\t12", "那年他剛好18", "歸舟 20", "後記\t31", TEXT])).toEqual([3, 4]);
    expect(straysOf(["目錄", "渡口\t3", "燈塔\t12", "歸舟 20", "後記\t31", TEXT], line("歸舟", { isHeading: true }))).toEqual([]);
    expect(straysOf(["目錄", "渡口 13", "燈塔 15", "獻給母親", "歸舟 20", "他走了。 21", "後記\t31", TEXT])).toEqual([3, 5]);
  });

  it("names every line that is gone, and the first of those it asks about", () => {
    const pages = findContentsPages(["目錄", ...Array.from({ length: 30 }, (_, i) => `渡口之${i + 1}\t${i + 3}`)].map((text) => line(text)));
    expect(contentsItems(pages, true)[0]).toMatchObject({ code: "contents-page-dropped", detail: pages[0]!.lines.join("\n").replace(/\t/g, " ") });
    expect(contentsItems(pages, undefined)[0]!.detail!.split("\n").at(-1)).toBe("另有 11 行");
  });

  it("leaves a line 目錄 with no list, too short a list, and a list without that line", () => {
    expect(found("目錄", TEXT, TEXT, ...BOOK)).toEqual([]);
    expect(found("目錄", "第一章　渡口", "後記", TEXT, ...BOOK)).toEqual([]);
    expect(found("第一章　渡口", "第二章　燈塔", "後記", TEXT, ...BOOK)).toEqual([]);
    expect(found("目錄", line("第一章　渡口", { isOther: true }), "第二章　燈塔", "後記", TEXT, ...BOOK)).toEqual([]);
  });
});

describe("build with a contents page", () => {
  const h1 = (runs: string): ParaSpec => ({ runs, style: "Heading1" });
  const book = (...before: ParaSpec[]): ParaSpec[] => [
    ...before, { runs: "渡口\t3" }, { runs: "燈塔\t12" }, { runs: "後記\t20" },
    h1("渡口"), { runs: TEXT }, { runs: "燈塔" }, h1("燈塔"), { runs: TEXT }, h1("後記"), { runs: TEXT },
  ];
  const run = async (paragraphs: ParaSpec[], dropContentsPages?: boolean) => {
    const result = await build({ docx: await makeDocx({ paragraphs }), meta: { title: "書", author: "某" }, options: { dropContentsPages } });
    return { ...result, codes: result.report.map(({ code }) => code) };
  };

  it("keeps it and asks, until told", async () => {
    const asked = await run(book({ runs: "目錄" }));
    expect(asked.contentsPages).toEqual([{ paragraphs: [0, 1, 2, 3], lines: ["目錄", "渡口\t3", "燈塔\t12", "後記\t20"], strays: [], isPartial: false, isTitleOnly: false, hasLinks: false }]);
    expect(asked.report.find(({ code }) => code === "contents-page-kept")).toMatchObject({ level: "yellow", detail: "目錄\n渡口 3\n燈塔 12\n後記 20" });
    expect((await run(book({ runs: "目錄" }), false)).codes).not.toContain("contents-page-kept");
  });

  it("knows a separator within it", async () => {
    const { conservation, contentsPages } = await run(book({ runs: "目錄" }, { runs: "渡輪\t1" }, { runs: "-----" }), true);
    expect(contentsPages[0]!.lines).toContain("-----");
    expect(conservation).toMatchObject({ ok: true });
  });

  it("leaves it out when chosen, its heading too, with nothing else lost", async () => {
    for (const title of [{ runs: "目錄" }, h1("目錄")]) {
      const { conservation, outline, codes, contentsPages } = await run(book({ runs: "獻給渡口" }, title), true);
      expect(conservation).toMatchObject({ ok: true, ledger: { deleted: 0, added: 0 } });
      expect(outline.map((entry) => entry.title)).toEqual(["渡口", "燈塔", "後記"]);
      expect(codes).toContain("contents-page-dropped");
      expect(contentsPages).toHaveLength(1);
    }
  });
});
