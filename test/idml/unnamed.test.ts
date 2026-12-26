import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { namedBy, UNNAMED } from "../../src/idml/unnamed.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { ReportItem } from "../../src/types.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const TEXT = "牧人趕着羊群慢慢走過村口的老木橋，孩子圍坐在樹下，聽老人說起從前山谷裏的故事。";
const REST = "黃昏時分，遠處傳來悠長的鐘聲，漁船一艘接一艘駛回港灣，燈火漸漸亮起。";
const EXTRA = "此外還有一段只在印刷時加上的補充說明文字";

/** The text with each of `letters` drawn but not named. */
const unnamed = (text: string, ...letters: string[]): string => letters.reduce((all, one) => all.replaceAll(one, UNNAMED), text);

/** What is reported of a book of two paragraphs whose first is printed as `printed`. */
async function report(printed: string, text = TEXT): Promise<Record<string, ReportItem>> {
  const lines = printed.match(/[^]{1,20}/gu) ?? [];
  const pdf = fakePdf([[...lines.map((line, i): [number, number, string] => [40, 80 + i * 20, line]), [40, 300, REST.slice(0, 20)], [40, 320, REST.slice(20)]]]);
  const idml = await makeIdml({ pages: 1, stories: { body: para(text) + para(REST) }, items: [{ page: 0, box: [40, 60, 360, 400], story: "body" }] });
  const made = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta }, await nodeImageProcessor());
  return Object.fromEntries(made.report.map((one) => [one.code, one]));
}

describe("letters a PDF draws but does not name", () => {
  it("are not told of as missing or as more, but counted", async () => {
    const items = await report(unnamed(TEXT, "慢", "村", "樹", "谷"));
    expect([items["pdf-unproved"], items["pdf-only-text"]]).toEqual([undefined, undefined]);
    expect(items["pdf-unnamed"]).toMatchObject({ level: "green" });
    expect(items["pdf-unnamed"]!.message).toContain("5 個字或符號");
  });

  it("are not spoken of where the PDF names all", async () => {
    const items = await report(TEXT);
    expect(["pdf-unproved", "pdf-only-text", "pdf-unnamed"].filter((code) => items[code])).toEqual([]);
  });

  // The words right beside one not named are where a loss could be taken for it.
  it.each([
    ["far from", "羊群", "孩子圍坐在樹下，聽老人說起"],
    ["right after", "口", "的老木橋，孩子圍坐在樹下"],
    ["right before", "聽", "的老木橋，孩子圍坐在樹下，"],
  ])("do not hide words the print lacks %s one", async (_, letter, lost) => {
    expect(TEXT).toContain(lost);
    const items = await report(unnamed(TEXT, letter).replace(lost, ""));
    expect(items["pdf-unproved"]).toMatchObject({ level: "yellow", pages: [1] });
  });

  it.each([
    ["far from", "羊群", "說起"],
    ["right after", "口", "口"],
    ["right before", "聽", "，"],
  ])("do not hide words only the print has %s one", async (_, letter, after) => {
    const at = after === "，" ? TEXT.indexOf("，聽") + 1 : TEXT.indexOf(after) + after.length;
    const items = await report(unnamed(TEXT.slice(0, at) + EXTRA + TEXT.slice(at), letter));
    expect(items["pdf-only-text"]).toMatchObject({ level: "yellow", pages: [1] });
    expect(items["pdf-only-text"]!.detail).toContain(EXTRA.slice(2, 12));
  });

  it("do not hide other words printed in the place of the text's", async () => {
    const items = await report(unnamed(TEXT, "群").replace("孩子圍坐在樹下，聽老人說起", "婦女忙着在河邊洗衣又唱歌"));
    expect([items["pdf-unproved"]?.level, items["pdf-only-text"]?.level]).toEqual(["yellow", "yellow"]);
  });

  it.each([10, 12, 16])("are told of where %i in a row are more than the text has", async (count) => {
    const items = await report(TEXT + UNNAMED.repeat(count));
    expect(items["pdf-unnamed"]).toMatchObject({ level: "yellow", pages: [1] });
    expect(items["pdf-unnamed"]!.message).toContain("1 頁連續多個未能對上");
    expect(items["pdf-only-text"]).toBeUndefined();
  });

  it("show as empty squares among words only the print has", async () => {
    const { detail } = (await report(TEXT + unnamed(EXTRA, "段")))["pdf-only-text"]!;
    expect(detail).toContain("□");
    expect(detail).not.toContain(UNNAMED);
  });

  it("do not make a loss after a sign seem shorter than it is", async () => {
    // Ten letters, the fewest told of, are gone right after a comma that is not named.
    const items = await report(`牧人趕着羊群慢慢走過村口的老木橋${UNNAMED}老人說起從前山谷裏的故事。`, "牧人趕着羊群慢慢走過村口的老木橋，孩子圍坐在樹下靜靜聽老人說起從前山谷裏的故事。");
    expect(items["pdf-unproved"]).toMatchObject({ level: "yellow" });
  });

  it("do not make a short line seem to be missing for a sign in it", async () => {
    expect((await report(`第一章${UNNAMED}緒論`, "第一章：緒論"))["pdf-unproved"]).toBeUndefined();
  });
});

describe("namedBy", () => {
  it("fills in only where enough letters around are the same", () => {
    expect(namedBy([unnamed(TEXT, "羊")], TEXT)).toEqual([TEXT]);
    const other = `江上清風山間${UNNAMED}月耳得之而為聲`;
    expect(namedBy([other], TEXT)).toEqual([other]);
  });

  it("leaves one that could be either of two letters", () => {
    const ask = "請先細讀下列各段文字然後回答問題";
    const text = `練習一${ask}練習二${ask}`;
    expect(namedBy([`練習${UNNAMED}${ask}`], text)).toEqual([`練習${UNNAMED}${ask}`]);
  });

  it("leaves pages alone where all is named", () => {
    const pages = ["甲乙丙", TEXT];
    expect(namedBy(pages, TEXT)).toBe(pages);
  });
});
