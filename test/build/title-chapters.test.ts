import { describe, expect, it } from "vitest";
import { analyze } from "../../src/analyze.js";
import { build } from "../../src/node.js";
import { makeDocx, type ParaSpec } from "../helpers/make-docx.js";
import { buildBook } from "../helpers/book.js";

const title = (runs: string): ParaSpec => ({ runs, style: "Title" });
const h1 = (runs: string): ParaSpec => ({ runs, style: "Heading1" });
const body: ParaSpec = { runs: "船來了。" };
const contents = async (paragraphs: ParaSpec[]) => {
  const { chapters } = await buildBook(paragraphs);
  const { outline } = await analyze(await makeDocx({ paragraphs }));
  const listed = chapters.filter(({ nav }) => nav).map((chapter) => chapter.title);
  expect(outline.map(({ text }) => text)).toEqual(listed);
  return listed;
};

describe("Word's Title style within the text", () => {
  it("opens a chapter where it is worded as one, before or after the first", async () => {
    expect(await contents([title("渡口紀事"), h1("內容簡介"), body, title("前言"), body, h1("第一章"), body, title("後記"), body])).toEqual(["內容簡介", "前言", "第一章", "後記"]);
    expect(await contents([{ runs: "簡介" }, title("前言"), body, h1("第一章"), body])).toEqual(["前言", "第一章"]);
  });

  it("opens one with any new words once the chapters have begun", async () => {
    expect(await contents([title("渡口紀事"), h1("第一章"), body, title("燈塔"), body, title("渡口紀事"), body, title("《渡口紀事》"), body])).toEqual(["第一章", "燈塔"]);
  });

  it("still names the book on its title page, and after a preface", async () => {
    expect(await contents([title("渡口紀事"), title("燈塔之卷"), body, h1("第一章"), body])).toEqual(["第一章"]);
    expect(await contents([h1("推薦序"), body, title("渡口紀事"), h1("第一章"), body])).toEqual(["推薦序", "第一章"]);
  });

  it("does not take the book's title after other pages for a chapter, but asks", async () => {
    const paragraphs = [h1("內容簡介"), body, title("渡口紀事"), title("燈塔之卷"), h1("第一章"), body];
    expect(await contents(paragraphs)).toEqual(["內容簡介", "第一章"]);
    const { report } = await analyze(await makeDocx({ paragraphs }));
    expect(report.find(({ code }) => code === "possible-headings")?.detail).toBe("〈內容簡介〉「渡口紀事」");
    expect(await contents([h1("《推薦序》"), body, title("渡口紀事"), h1("第一章"), body])).toEqual(["《推薦序》", "第一章"]);
  });

  it("leaves a lone volume number to the title page, but splits at several", async () => {
    expect(await contents([title("渡口紀事"), title("第一集"), h1("第一章"), body])).toEqual(["第一章"]);
    expect(await contents([title("第一部"), h1("第一章"), body, title("第二部"), h1("第二章"), body])).toEqual(["第一部", "第一章", "第二部", "第二章"]);
  });

  it("opens none at the second line of a title, a tab's name or an end mark", async () => {
    expect(await contents([title("第一章"), title("燈塔"), body, title("第二章"), title("渡口"), body])).toEqual(["第一章", "第二章"]);
    expect(await contents([title("分頁 1"), h1("第一章"), body, title("分頁 2"), h1("第二章"), body, title("全書完")])).toEqual(["第一章", "第二章"]);
  });

  it("tells a lone volume by its own words, and each counter by itself", async () => {
    expect(await contents([title("第一篇 論風"), body, title("後記"), body])).toEqual(["第一篇 論風", "後記"]);
    expect(await contents([title("渡口紀事"), title("第三集"), body, title("第一部"), title("第一章"), body])).toEqual(["第一章"]);
  });

  it("asks about a line right under a heading, and splits past a picture or at a new page", async () => {
    const paragraphs = [h1("第一部"), title("燈塔"), body, title("渡口"), body];
    expect(await contents(paragraphs)).toEqual(["第一部", "渡口"]);
    const { report } = await analyze(await makeDocx({ paragraphs }));
    expect(report.find(({ code }) => code === "possible-headings")?.detail).toBe("〈第一部〉「燈塔」");
    const picture: ParaSpec = { runs: "", image: { png: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) } };
    expect(await contents([h1("第一章"), body, title("燈塔"), picture, title("渡口"), picture])).toEqual(["第一章", "燈塔", "渡口"]);
    expect(await contents([h1("第一章"), body, title("燈塔"), { ...title("渡口"), breakBeforeProp: true }, body])).toEqual(["第一章", "燈塔", "渡口"]);
  });

  it("reads a break or a picture at the end of the title above, and no end mark as a title", async () => {
    const pageBreak = '<w:r><w:br w:type="page"/></w:r>';
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    expect(await contents([h1("第一章"), body, { ...title("燈塔"), raw: pageBreak }, title("渡口"), body])).toEqual(["第一章", "燈塔", "渡口"]);
    expect(await contents([h1("第一章"), body, { ...title("燈塔"), image: { png } }, title("渡口"), body])).toEqual(["第一章", "燈塔", "渡口"]);
    expect(await contents([title("第一章"), { ...title("燈塔"), raw: pageBreak }, body, title("第二章"), body])).toEqual(["第一章", "第二章"]);
    expect(await contents([h1("第一章"), body, { ...title("燈塔"), pageBreakBefore: true }, title("副題"), body])).toEqual(["第一章", "燈塔"]);
    expect(await contents([h1("第一章"), body, title("後記 完"), title("番外篇 完")])).toEqual(["第一章"]);
  });

  it("gives way to a call on the paragraph", async () => {
    const { chapters } = await buildBook([h1("第一章"), body, title("後記"), body], { structure: [{ index: 2, role: "body" }] });
    expect(chapters.map((chapter) => chapter.title)).toEqual(["第一章"]);
  });
});

describe("lines that read as titles", () => {
  const paragraphs = [h1("第一章"), body, { runs: "番外篇" }, body, h1("第二章"), body, { runs: "《後記》" }, body];
  const listed = async (own: ParaSpec[], structure?: { index: number; role: "h1" | "body" }[]) =>
    (await build({ docx: await makeDocx({ paragraphs: own }), meta: { title: "書", author: "某" }, structure })).report.find(({ code }) => code === "possible-headings");

  it("lists them with their chapters, and splits at none", async () => {
    expect(await listed(paragraphs)).toMatchObject({ level: "yellow", paragraph: 2, detail: "〈第一章〉「番外篇」\n〈第二章〉「《後記》」" });
    expect((await buildBook(paragraphs)).chapters).toHaveLength(2);
    expect((await analyze(await makeDocx({ paragraphs }))).report.map(({ code }) => code)).toContain("possible-headings");
  });

  it("lists the bold centred lines that open a page", async () => {
    const line = (text: string): ParaSpec => ({ runs: [{ text, bold: true }], align: "center", pageBreakBefore: true });
    const { report } = await analyze(await makeDocx({ paragraphs: [h1("第一章"), body, line("燈塔"), body, line("後記"), body] }));
    expect(report.find(({ code }) => code === "headings-inconsistent")?.detail).toBe("有 2 段像章名，但沒有標題樣式：\n〈第一章〉「燈塔」\n〈第一章〉「後記」");
    expect(report.some(({ code }) => code === "possible-headings")).toBe(false);
  });

  it("lists none that is settled", async () => {
    expect(await listed(paragraphs, [{ index: 2, role: "h1" }, { index: 6, role: "body" }])).toBeUndefined();
  });

  it("lists the few of a book without headings, but not a list of contents or a sentence", async () => {
    expect((await listed([{ runs: "序" }, body, { runs: "最終回" }, body]))?.detail).toBe("「序」\n「最終回」");
    expect(await listed([{ runs: "序" }, { runs: "第一章" }, { runs: "後記" }, body, h1("第一章"), body, { runs: "後記裡提過燈塔。" }])).toBeUndefined();
  });

  it("goes by the labels the build applies: the first of a paragraph, and none it cannot", async () => {
    const labels = [{ index: 4, role: "body" }, { index: 4, role: "h1" }, { index: 2, role: "h9" }] as { index: number; role: "h1" | "body" }[];
    expect((await listed(paragraphs, labels))?.detail).toBe("〈第一章〉「番外篇」\n〈第一章〉「《後記》」");
  });

  it("lists no end mark, and points at no paragraph that is settled", async () => {
    expect(await listed([h1("第一章"), body, h1("第二章"), body, { runs: "後記 完" }, body, { runs: "《番外篇 完》" }])).toBeUndefined();
    const line = (text: string): ParaSpec => ({ runs: [{ text, bold: true }], align: "center", pageBreakBefore: true });
    const docx = await makeDocx({ paragraphs: [h1("第一章"), body, line("燈塔"), body, line("渡口"), body] });
    const paragraphOf = async (structure: { index: number; role: "h1" }[]) =>
      (await build({ docx, meta: { title: "書", author: "某" }, structure })).report.find(({ code }) => code === "headings-inconsistent")?.paragraph;
    expect(await paragraphOf([])).toBe(2);
    expect(await paragraphOf([{ index: 2, role: "h1" }])).toBe(4);
  });

  it("lists a single chapter number that has no style", async () => {
    expect((await listed([h1("第一章"), body, { runs: "第二章" }, body, h1("第三章"), body]))?.detail).toBe("〈第一章〉「第二章」");
  });
});
