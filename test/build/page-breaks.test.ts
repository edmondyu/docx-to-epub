import { describe, expect, it } from "vitest";
import { build } from "../../src/node.js";
import { buildBook } from "../helpers/book.js";
import { makeDocx, type DocSpec, type ParaSpec } from "../helpers/make-docx.js";
import type { ChaptersOptions } from "../../src/build/chapters.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const BREAK = '<w:r><w:br w:type="page"/></w:r>';
const BROKEN: ParaSpec = { runs: "", raw: BREAK };
const p = (runs: string, more: Partial<ParaSpec> = {}): ParaSpec => ({ runs, ...more });
const h1 = (runs: string, more: Partial<ParaSpec> = {}): ParaSpec => p(runs, { style: "Heading1", ...more });
const section = (type?: string) => ({ raw: `<w:p><w:pPr><w:sectPr>${type ? `<w:type w:val="${type}"/>` : ""}</w:sectPr></w:pPr></w:p>` });

/** The first chapter of a book that has `body` between 渡口 and 燈塔. */
async function chapter(body: DocSpec["paragraphs"], opts: Partial<ChaptersOptions> = {}) {
  const result = await buildBook(
    { styles: [{ id: "Heading1", name: "heading 1", outlineLvl: 0 }, { id: "Heading2", name: "heading 2", outlineLvl: 1 }], paragraphs: [h1("渡口"), ...body, h1("燈塔"), p("終")] },
    opts,
  );
  const { html } = result.chapters[0]!;
  expect(result.chapters.map((one) => one.html).join("")).not.toContain("<!--");
  return { ...result, html, news: html.match(/class="[^"]*nextpage/g)?.length ?? 0, codes: result.review.map(({ code }) => code) };
}

describe("a page break within a chapter", () => {
  it.each<[string, DocSpec["paragraphs"]]>([
    ["in a paragraph of its own", [p("甲"), BROKEN, p("乙")]],
    ["at the start of a paragraph", [p("甲"), p("乙", { pageBreakBefore: true })]],
    ["at the end of a paragraph", [p("甲", { raw: BREAK }), p("乙")]],
    ["set as a property", [p("甲"), p("乙", { breakBeforeProp: true })]],
    ["where a section ends", [p("甲"), section(), p("乙")]],
    ["several in a row, with blank lines", [p("甲", { raw: BREAK }), p(""), BROKEN, section(), p("乙")]],
  ])("starts a new page, %s", async (_, body) => {
    const { html, codes, pageBreaks } = await chapter(body);
    expect(html).toBe('<h1>渡口</h1>\n<p>甲</p>\n<p class="nextpage">乙</p>');
    expect(pageBreaks).toMatchObject([{ chapter: "渡口", text: "乙", isPlaced: true }]);
    expect(codes).toContain("page-breaks-kept");
  });

  it.each<[string, DocSpec["paragraphs"]]>([
    ["right under the title", [BROKEN, p("甲")]],
    ["before the next title", [p("甲"), BROKEN]],
    ["only drawn there last time", [p("甲"), p("乙", { raw: "<w:r><w:lastRenderedPageBreak/></w:r>" })]],
  ])("starts none, %s", async (_, body) => {
    const { news, pageBreaks, codes } = await chapter(body);
    expect([news, pageBreaks]).toEqual([0, []]);
    expect(codes).not.toContain("page-breaks-kept");
  });

  it("goes by the type of the next section, which says how that one starts", async () => {
    const { html, news } = await chapter([p("甲"), section(), p("乙"), section("continuous"), p("丙")]);
    expect(news).toBe(1);
    expect(html).toContain('<p class="nextpage">丙</p>');
  });

  it("stays before a heading that opens no file, a picture, a list and a line of asterisks", async () => {
    const { html, news } = await chapter([
      p("甲"), BROKEN, p("小節", { style: "Heading2" }), p("乙"), BROKEN, { runs: "", image: { png: PNG } }, p("丙"), BROKEN, p("＊＊＊"), p("丁"),
    ]);
    expect(news).toBe(3);
    expect(html).toContain('<h2 class="nextpage">小節</h2>');
    expect(html).toMatch(/<p class="[^"]*nextpage"><img/);
    expect(html).toContain('<p class="star nextpage">');
  });

  it("cuts a list or a poem, whose numbers go on, but no box or sentence", async () => {
    const item = (runs: string): ParaSpec => p(runs, { list: { numId: 1, ilvl: 0 } });
    const { chapters: [listed] } = await buildBook({ numbering: [{ numId: 1, fmt: "decimal", lvlText: "%1." }], paragraphs: [h1("渡口"), item("甲"), BROKEN, item("乙")] });
    expect(listed!.html).toContain("</ol>");
    expect(listed!.html).toMatch(/<ol(?=[^>]*start="2")(?=[^>]*class="nextpage")/);

    const poem = await chapter([p("[poem]"), p("甲"), BROKEN, p("乙"), p("[/poem]")]);
    expect(poem.html).toMatch(/<div class="poem">\n.*甲.*\n<\/div>\n<div class="poem nextpage">\n.*乙.*\n<\/div>/);

    const after = await chapter([p("序"), BROKEN, p("[poem]"), p("甲"), BROKEN, p("乙"), p("[/poem]")]);
    expect(after.pageBreaks.map(({ isPlaced }) => isPlaced)).toEqual([true, true]);
    expect(after.html.match(/<div class="poem nextpage">/g)).toHaveLength(2);

    const box = await chapter([p("[box]"), p("甲"), BROKEN, p("乙"), p("[/box]"), BROKEN, p("丙")]);
    expect(box.news).toBe(1);
    expect(box.html).toContain('<p class="nextpage">丙</p>');
    expect(box.pageBreaks.map(({ isPlaced }) => isPlaced)).toEqual([false, true]);

    const inner = await chapter([p("甲", { raw: `${BREAK}<w:r><w:t>乙</w:t></w:r>` })]);
    expect(inner.html).toContain("<p>甲乙</p>");
    expect(inner.codes).toContain("page-break-not-kept");
  });

  it.each(["poem", "box"])("starts none where a %s closes the chapter, not even for the notes under it", async (kind) => {
    const { html, news, pageBreaks } = await chapter([p(`[${kind}]`), p("甲", { footnotes: [{ afterRun: 0, text: "註文" }] }), BROKEN, p(`[/${kind}]`)]);
    expect(html).toContain("註文");
    expect([news, pageBreaks]).toEqual([0, []]);
    expect(html.match(/<div\b/g)?.length).toBe(html.match(/<\/div>/g)?.length);
  });

  it("lists a break within a paragraph that has one before it too", async () => {
    const { html, pageBreaks } = await chapter([p("序"), p("甲", { breakBeforeProp: true, raw: `${BREAK}<w:r><w:t>乙</w:t></w:r>` })]);
    expect(html).toContain('<p class="nextpage">甲乙</p>');
    expect(pageBreaks.map(({ isPlaced }) => isPlaced).sort()).toEqual([false, true]);
  });

  it("becomes a line of asterisks or nothing, as chosen, without a word lost", async () => {
    const paragraphs = [h1("渡口"), p("甲"), BROKEN, p("乙"), BROKEN, p("＊＊＊"), p("丙"), h1("燈塔"), p("終")];
    const body = paragraphs.slice(1, 7);
    const star = await chapter(body, { pageBreaks: "star" });
    expect([star.news, star.html.match(/class="star"/g)?.length]).toEqual([0, 2]);
    const drop = await chapter(body, { pageBreaks: "drop" });
    expect([drop.news, drop.html.match(/class="star"/g)?.length]).toEqual([0, 1]);
    expect(drop.pageBreaks).toHaveLength(2);
    for (const pageBreaks of ["keep", "star", "drop"] as const) {
      const { conservation, report } = await build({ docx: await makeDocx({ paragraphs }), meta: { title: "書", author: "某" }, options: { pageBreaks } });
      expect(conservation.ok).toBe(true);
      expect(report.map(({ code }) => code)).not.toContain("page-breaks-kept");
    }
  });
});

it("parts a picture from the next chapter at the break before a list of contents left out", async () => {
  const list = ["渡口\t3", "燈塔\t12", "歸舟\t20"].map((line) => p(line));
  const { chapters } = await buildBook([h1("渡口"), p("甲"), { runs: "", image: { png: PNG } }, p("目錄", { breakBeforeProp: true }), ...list, h1("燈塔"), p("乙")], { dropContentsPages: true });
  expect(chapters.map(({ html }) => html.includes("<img"))).toEqual([true, false]);
});

it("gives each page before the first chapter a file, by a break at either end, and lists them", async () => {
  const { chapters, review } = await buildBook([p("書名", { raw: BREAK }), p("獻詞"), section(), p("人物表"), h1("渡口"), p("甲")]);
  expect(chapters.map(({ html }) => html)).toEqual(["<p>書名</p>", "<p>獻詞</p>", "<p>人物表</p>", "<h1>渡口</h1>\n<p>甲</p>"]);
  expect(review.find(({ code }) => code === "front-pages-kept")).toMatchObject({ level: "green", detail: "「獻詞」之前\n「人物表」之前" });
});

it("ends a page before the first chapter after the paragraph a break ends, not before it", async () => {
  const pagesOf = async (paragraphs: ParaSpec[]) => (await buildBook(paragraphs)).chapters.map(({ html }) => html.replace(/<img[^>]*>/, "圖").replace(/<[^>]+>/g, ""));
  expect(await pagesOf([p("甲段。"), p("末句在此。", { raw: BREAK }), p("乙段。")])).toEqual(["甲段。\n末句在此。", "乙段。"]);
  expect(await pagesOf([p("甲段。"), p("乙段。", { pageBreakBefore: true })])).toEqual(["甲段。", "乙段。"]);
  expect(await pagesOf([p("甲段。"), { runs: "", image: { png: PNG }, raw: BREAK }, p("乙段。")])).toEqual(["甲段。\n圖", "乙段。"]);
  const { chapters, review } = await buildBook([p("甲", { raw: `${BREAK}<w:r><w:t>乙</w:t></w:r>` }), p("丙")]);
  expect(chapters).toHaveLength(1);
  const { review: untitled } = await buildBook([p("甲", { raw: BREAK }), p("乙", { raw: BREAK }), p("丙")]);
  expect(untitled.find(({ code }) => code === "front-pages-kept")!.detail).toBe("「乙」之前\n「丙」之前");
  expect(review.map(({ code }) => code)).toContain("page-break-not-kept");
});

it("does not take the chapters of a book with only second-level headings for front matter", async () => {
  const paragraphs = [p("渡口", { style: "Heading2" }), p("甲"), BROKEN, p("燈塔", { style: "Heading2" }), p("乙")];
  const { report } = await build({ docx: await makeDocx({ paragraphs }), meta: { title: "書", author: "某" } });
  const codes = report.map(({ code }) => code);
  expect(codes).toContain("only-second-level-headings");
  expect(codes).not.toContain("front-pages-kept");
});

it("lists the front pages of a book with only second-level headings, but not its sections", async () => {
  const h2 = (runs: string): ParaSpec => p(runs, { style: "Heading2" });
  const detailOf = async (...front: ParaSpec[]) =>
    (await buildBook([...front, h2("渡口"), p("甲"), BROKEN, h2("燈塔"), p("乙")])).review.find(({ code }) => code === "front-pages-kept")?.detail;
  expect(await detailOf(p("書名", { raw: BREAK }), p("獻詞", { raw: BREAK }))).toBe("「獻詞」之前");
  expect(await detailOf(p("書名", { raw: BREAK }), p("獻詞"))).toBe("「獻詞」之前");
});
