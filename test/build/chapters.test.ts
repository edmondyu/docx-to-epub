import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildChapters } from "../../src/build/chapters.js";
import { analyze } from "../../src/analyze.js";
import { openDocx } from "../../src/docx/package.js";
import { chapterXhtml } from "../../src/epub/chapter.js";
import { buildBook } from "../helpers/book.js";
import { makeDocx, type DocSpec, type ParaSpec } from "../helpers/make-docx.js";
import type { ChaptersResult, ReportItem, StructureLabel } from "../../src/types.js";

const PNG_A = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const PNG_B = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6]);

interface Opts {
  splitLevel?: 1 | 2;
  navLevel?: 1 | 2 | 3 | 4;
  structure?: StructureLabel[];
  altCaptions?: boolean;
  captions?: number[];
  dropContentsPages?: boolean;
}

const chapters = (spec: DocSpec | ParaSpec[], opts: Opts = {}): Promise<ChaptersResult> => buildBook(spec, opts);

const codes = (result: ChaptersResult): string[] => result.review.map((item) => item.code);

describe("buildChapters splitting", () => {
  it("puts a Title page before two Heading 1 chapters", async () => {
    const { chapters: list } = await chapters([
      { runs: "書名", style: "Title" },
      { runs: "作者：某人" },
      { runs: "第一章", style: "Heading1" },
      { runs: "正文一" },
      { runs: "第二章", style: "Heading1" },
      { runs: "正文二" },
    ]);
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ isFrontMatter: true, nav: false, title: "書名" });
    expect(list[0]!.html).toContain('<h1 class="title">書名</h1>');
    expect(list[0]!.html).toContain("<p>作者：某人</p>");
    expect(list[1]).toMatchObject({ title: "第一章", level: 1, nav: true, isFrontMatter: false });
    expect(list[1]!.html).toBe("<h1>第一章</h1>\n<p>正文一</p>");
    expect(list[2]!.title).toBe("第二章");
  });

  it("splits at Heading 2 with splitLevel 2", async () => {
    const { chapters: list } = await chapters(
      [
        { runs: "第一部", style: "Heading1" },
        { runs: "第一篇", style: "Heading2" },
        { runs: "正文" },
      ],
      { splitLevel: 2 },
    );
    expect(list.map((c) => [c.title, c.level])).toEqual([
      ["第一部", 1],
      ["第一篇", 2],
    ]);
    expect(list[1]!.html).toBe("<h2>第一篇</h2>\n<p>正文</p>");
  });

  it("keeps Heading 2 in its chapter but lists it in subnav with navLevel 2", async () => {
    const { chapters: list } = await chapters(
      [
        { runs: "第一章", style: "Heading1" },
        { runs: "一節", style: "Heading2" },
        { runs: "正文" },
        { runs: "二節", style: "Heading2" },
      ],
      { splitLevel: 1, navLevel: 2 },
    );
    expect(list).toHaveLength(1);
    expect(list[0]!.subnav).toEqual([
      { id: "nav1", title: "一節", level: 2 },
      { id: "nav2", title: "二節", level: 2 },
    ]);
    expect(list[0]!.html).toContain('<h2 id="nav1">一節</h2>');
  });

  it("leaves Heading 2 out of subnav when navLevel is 1", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "一節", style: "Heading2" },
    ]);
    expect(list[0]!.subnav).toEqual([]);
    expect(list[0]!.html).toContain("<h2>一節</h2>");
  });

  it("lets a structure label turn a Normal paragraph into a chapter", async () => {
    const { chapters: list } = await chapters(
      [
        { runs: "第一章", style: "Heading1" },
        { runs: "正文一" },
        { runs: "正文二" },
        { runs: "第二章" },
        { runs: "正文三" },
      ],
      { structure: [{ index: 3, role: "h1" }] },
    );
    expect(list.map((c) => c.title)).toEqual(["第一章", "第二章"]);
    expect(list[1]!.html).toBe("<h1>第二章</h1>\n<p>正文三</p>");
  });

  it("lets a body label demote a Word heading", async () => {
    const { chapters: list } = await chapters(
      [
        { runs: "第一章", style: "Heading1" },
        { runs: "誤標", style: "Heading1" },
      ],
      { structure: [{ index: 1, role: "body" }] },
    );
    expect(list).toHaveLength(1);
    expect(list[0]!.html).toBe("<h1>第一章</h1>\n<p>誤標</p>");
  });

  it("makes one chapter named after the book when there are no headings", async () => {
    const result = await chapters([{ runs: "只有正文" }, { runs: "第二段" }]);
    expect(result.chapters).toHaveLength(1);
    expect(result.chapters[0]).toMatchObject({ title: "測試書", nav: true, isFrontMatter: false });
    expect(result.review).toContainEqual(expect.objectContaining({ level: "yellow", code: "no-headings" }));
  });

  it("splits front matter at a page break, and keeps a chapter in one file", async () => {
    const { chapters: list } = await chapters([
      { runs: "書名頁" },
      { runs: "獻詞", pageBreakBefore: true },
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "仍在第一章", pageBreakBefore: true },
    ]);
    expect(list.map((c) => [c.title, c.nav, c.isFrontMatter])).toEqual([
      ["測試書", false, true],
      ["測試書", false, true],
      ["第一章", true, false],
    ]);
    expect(list[1]!.html).toBe("<p>獻詞</p>");
    expect(list[2]!.html).toContain("<p class=\"nextpage\">仍在第一章</p>");
  });

  it("splits front matter at a page-break-before property, its own or its style's, unless switched off", async () => {
    const { chapters: list } = await chapters({
      styles: [{ id: "Dedication", name: "Dedication", basedOn: "Normal", pageBreakBefore: true }],
      paragraphs: [
        { runs: "書名頁" },
        { runs: "獻詞", breakBeforeProp: true },
        { runs: "版權頁", style: "Dedication" },
        { runs: "同一頁", style: "Dedication", breakBeforeProp: false },
        { runs: "第一章", style: "Heading1" },
      ],
    });
    expect(list.map((c) => c.html)).toEqual([
      "<p>書名頁</p>",
      "<p>獻詞</p>",
      "<p>版權頁</p>\n<p>同一頁</p>",
      "<h1>第一章</h1>",
    ]);
  });

  it("opens a non-nav page at [newpage]", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "[newpage]" },
      { runs: "新頁" },
    ]);
    expect(list.map((c) => [c.title, c.nav, c.isFrontMatter])).toEqual([
      ["第一章", true, false],
      ["第一章", false, false],
    ]);
    expect(list[1]!.html).toBe("<p>新頁</p>");
  });

  it("keeps the alignment a heading or paragraph takes from its style", async () => {
    const { chapters: list } = await chapters({
      styles: [
        { id: "Heading1", name: "heading 1", basedOn: "Normal", outlineLvl: 0, align: "center" },
        { id: "Centred", name: "Centred", basedOn: "Normal", align: "center" },
      ],
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: "置中", style: "Centred" },
      ],
    });
    expect(list[0]!.html).toBe('<h1 class="align-center">第一章</h1>\n<p class="align-center">置中</p>');
  });

  it("keeps a heading's alignment", async () => {
    const { chapters: list } = await chapters([{ runs: "第一章", style: "Heading1", align: "center" }]);
    expect(list[0]!.html).toBe('<h1 class="align-center">第一章</h1>');
  });
});

describe("buildChapters structure label indexes", () => {
  it("addresses the paragraph analyze lists at the same index, tables included", async () => {
    const spec: DocSpec = {
      paragraphs: [
        { runs: "開首" },
        { table: [["甲", "乙"], ["丙", "丁"]] },
        { runs: "表後一" },
        { runs: "隱藏", markVanish: true },
        { runs: [{ text: "藏", vanish: true }, { text: "表後二" }] },
        { runs: "表後三" },
      ],
    };
    const docx = await makeDocx(spec);
    const { paragraphs } = await analyze(docx);
    const candidates = paragraphs.filter((p) => !p.inTable && p.text.trim());
    expect(candidates.length).toBeGreaterThan(2);
    for (const para of candidates) {
      const result = buildChapters(await openDocx(docx), {
        bookTitle: "測試書",
        splitLevel: 1,
        navLevel: 1,
        structure: [{ index: para.index, role: "h1" }],
      });
      const heading = result.chapters.find((c) => c.nav);
      expect(heading?.title).toBe(para.text.trim());
    }
  });
});

describe("buildChapters images", () => {
  it("hides the heading of a chapter holding only a plate that carries its title", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "第一部", style: "Heading1" },
      { runs: "", image: { png: PNG_A, alt: "第一部" } },
    ]);
    const [body, plate] = result.chapters;
    expect(plate).toMatchObject({ hidden: true, pageClass: "photo", title: "第一部" });
    expect(plate!.html).toBe(
      '<h1 class="displaynone">第一部</h1>\n' +
        '<p class="align-center"><img class="fit" src="../Images/image_001.png" alt="第一部"/></p>',
    );
    expect(body).toMatchObject({ hidden: false, pageClass: "main" });
    expect(result.images).toMatchObject([
      { id: "image_001", href: "Images/image_001.png", data: PNG_A, mediaType: "image/png", alt: "第一部" },
    ]);
  });

  it("keeps the text of an image paragraph as a paragraph before the picture, as in Word", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: [{ text: "圖說", bold: true }], image: { png: PNG_A, alt: "描述" } },
      { runs: "正文" },
    ]);
    expect(result.chapters[0]!.html).toBe(
      "<h1>第一章</h1>\n" +
        '<p><span class="bold">圖說</span></p>\n' +
        '<p class="align-center"><img class="fit" src="../Images/image_001.png" alt="描述"/></p>\n' +
        "<p>正文</p>",
    );
    expect(result.images[0]!.alt).toBe("描述");
    expect(result.review.map((item) => item.code)).not.toContain("image-text-as-alt");
  });

  it("keeps a picture among text in its chapter, with the text and its note", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "段末附圖。", image: { png: PNG_A }, footnotes: [{ afterRun: 0, text: "圖註" }] },
      { runs: "第二章", style: "Heading1" },
    ]);
    expect(list[0]!.html).toMatch(/<p>段末附圖。<sup>.*<\/sup><\/p>\n<p class="align-center"><img [^>]*image_001/);
    expect(list[0]!.html).toContain('id="note_1"');
    expect(list[1]!.html).toBe("<h1>第二章</h1>");
  });

  it("keeps the heading when the plate is decorative", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一部", style: "Heading1" },
      { runs: "", image: { png: PNG_A } },
    ]);
    expect(list[0]).toMatchObject({ hidden: false, pageClass: "main" });
  });

  it("hides the heading at [hide-title]", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一部", style: "Heading1" },
      { runs: "[hide-title]" },
      { runs: "引文" },
    ]);
    expect(list[0]!.hidden).toBe(true);
    expect(list[0]!.html).toBe('<h1 class="displaynone">第一部</h1>\n<p>引文</p>');
  });

  it("moves an image just before a chapter heading onto the new chapter, unless [keepimg]", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[keepimg]" },
      { runs: "", image: { png: PNG_A } },
      { runs: "", image: { png: PNG_B } },
      { runs: "第二章", style: "Heading1" },
      { runs: "正文" },
    ]);
    expect(list[0]!.html).toContain("image_001.png");
    expect(list[0]!.html).not.toContain("image_002.png");
    expect(list[1]!.html.indexOf("image_002.png")).toBeLessThan(list[1]!.html.indexOf("<h1>"));
  });

  it("applies a line or block marker in a picture's paragraph and keeps it out of the text and alt", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[poem]", image: { png: PNG_A, alt: "圖一" } },
      { runs: "詩行" },
      { runs: "[/poem]" },
      { runs: "[keepimg]", image: { png: PNG_B } },
      { runs: "第二章", style: "Heading1" },
    ]);
    expect(list[0]!.html).toBe(
      '<h1>第一章</h1>\n<div class="poem">\n' +
        '<p class="align-center"><img class="fit" src="../Images/image_001.png" alt="圖一"/></p>\n' +
        '<p class="poem">詩行</p>\n</div>\n' +
        '<p class="align-center"><img class="fit" src="../Images/image_002.png" alt=""/></p>',
    );
    expect(list[1]!.html).toBe("<h1>第二章</h1>");
  });

  it("starts a page at [newpage] in a picture's paragraph without outputting the marker", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "[newpage]", image: { png: PNG_A } },
    ]);
    expect(list.map((c) => c.html)).toEqual([
      "<h1>第一章</h1>\n<p>正文</p>",
      '<p class="align-center"><img class="fit" src="../Images/image_001.png" alt=""/></p>',
    ]);
  });

  it("leaves a prefix marker out of a picture's alt", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[cap] 圖說", image: { png: PNG_A } },
    ]);
    expect(list[0]!.html).toContain('alt="圖說"');
    expect(list[0]!.html).toContain('<p class="caption">圖說</p>');
  });

  it("places an image inline before ordinary text", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "", image: { png: PNG_A } },
      { runs: "正文" },
    ]);
    expect(list[0]!.html).toBe(
      "<h1>第一章</h1>\n" +
        '<p class="align-center"><img class="fit" src="../Images/image_001.png" alt=""/></p>\n' +
        "<p>正文</p>",
    );
  });

  it("stores identical images once", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "", image: { png: PNG_A } },
      { runs: "正文" },
      { runs: "", image: { png: new Uint8Array(PNG_A) } },
      { runs: "正文" },
    ]);
    expect(result.images).toHaveLength(1);
    expect(result.chapters[0]!.html.match(/image_001\.png/g)).toHaveLength(2);
  });

  it("puts [u:] classes on the picture, not the alt", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[u:width-050per] 圖", image: { png: PNG_A } },
      { runs: "正文" },
    ]);
    expect(list[0]!.html).toContain(
      '<img class="fit width-050per" src="../Images/image_001.png" alt=""/></p>\n<p>圖</p>',
    );
  });

  it("reports an image whose file is missing from the docx", async () => {
    const docx = await makeDocx({
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: "", image: { png: PNG_A } },
      ],
    });
    const zip = await JSZip.loadAsync(docx);
    zip.remove("word/media/image1.png");
    const pkg = await openDocx(await zip.generateAsync({ type: "uint8array" }));
    const result = buildChapters(pkg, { bookTitle: "測試書", splitLevel: 1, navLevel: 1 });
    expect(result.review).toContainEqual(
      expect.objectContaining({ level: "red", code: "image-missing", paragraph: 1, detail: "rIdImage1" }),
    );
    expect(result.images).toEqual([]);
  });
});

describe("buildChapters blocks", () => {
  it("closes an unclosed marker block at the next chapter heading and reports it", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[poem]" },
      { runs: "詩行" },
      { runs: "第二章", style: "Heading1" },
      { runs: "正文" },
    ]);
    expect(result.chapters[0]!.html).toBe('<h1>第一章</h1>\n<div class="poem">\n<p class="poem">詩行</p>\n</div>');
    expect(result.chapters[1]!.html).toBe("<h1>第二章</h1>\n<p>正文</p>");
    expect(result.review).toContainEqual(
      expect.objectContaining({ level: "yellow", code: "marker-unbalanced", chapter: "第一章" }),
    );
  });

  it("closes an unclosed marker block at the end of the document and reports it", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[quote]" },
      { runs: "引文" },
    ]);
    expect(result.chapters[0]!.html).toBe('<h1>第一章</h1>\n<div class="quote">\n<p>引文</p>\n</div>');
    expect(codes(result)).toContain("marker-unbalanced");
  });

  it("does not report a balanced marker block", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[quote]" },
      { runs: "引文" },
      { runs: "[/quote]" },
      { runs: "正文" },
    ]);
    expect(result.chapters[0]!.html).toBe('<h1>第一章</h1>\n<div class="quote">\n<p>引文</p>\n</div>\n<p>正文</p>');
    expect(codes(result)).not.toContain("marker-unbalanced");
  });

  it("turns a shaded box into a marker block when [box] follows", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "框一", shading: "grey" },
      { runs: "[box]" },
      { runs: "框二" },
      { runs: "[/box]" },
      { runs: "正文" },
    ]);
    expect(list[0]!.html).toBe('<h1>第一章</h1>\n<div class="box">\n<p>框一</p>\n<p>框二</p>\n</div>\n<p>正文</p>');
  });

  it("keeps a marker block open across a shaded or Subtitle paragraph inside it", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[poem]" },
      { runs: "詩行一" },
      { runs: "詩行二", shading: "grey" },
      { runs: "詩行三", style: "Subtitle" },
      { runs: "詩行四" },
      { runs: "[/poem]" },
    ]);
    expect(list[0]!.html).toBe(
      '<h1>第一章</h1>\n<div class="poem">\n<p class="poem">詩行一</p>\n<p class="poem">詩行二</p>\n' +
        '<p class="poem">詩行三</p>\n<p class="poem">詩行四</p>\n</div>',
    );
  });

  it("opens a box for shading after a marker block has closed", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[poem]" },
      { runs: "詩行" },
      { runs: "[/poem]" },
      { runs: "框", shading: "grey" },
      { runs: "引言", style: "Subtitle" },
    ]);
    expect(list[0]!.html).toBe(
      '<h1>第一章</h1>\n<div class="poem">\n<p class="poem">詩行</p>\n</div>\n' +
        '<div class="box">\n<p>框</p>\n</div>\n<div class="intro">\n<p>引言</p>\n</div>',
    );
  });

  it("reports a closing marker that does not match the open block", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "[poem]" },
      { runs: "詩行" },
      { runs: "[/box]" },
      { runs: "正文" },
    ]);
    expect(result.chapters[0]!.html).toBe('<h1>第一章</h1>\n<div class="poem">\n<p class="poem">詩行</p>\n</div>\n<p>正文</p>');
    expect(result.review).toContainEqual(
      expect.objectContaining({ code: "marker-unbalanced", detail: "[/box] 與開始標記 [poem] 不符" }),
    );
  });

  it("keeps a shaded box open across a blank line", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "框一", shading: "grey" },
      { runs: "" },
      { runs: "框二", shading: "grey" },
    ]);
    expect(list[0]!.html).toBe('<h1>第一章</h1>\n<div class="box">\n<p>框一</p>\n<p>框二</p>\n</div>');
  });

  it("carries a [kicker] line above the next chapter heading", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "[kicker]" },
      { runs: "二〇二六年" },
      { runs: "第二章", style: "Heading1" },
    ]);
    expect(list[0]!.html).toBe("<h1>第一章</h1>\n<p>正文</p>");
    expect(list[1]!.html).toBe("<p>二〇二六年</p>\n<h1>第二章</h1>");
  });

  it("builds lists", async () => {
    const { chapters: list } = await chapters({
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: "一", list: { numId: 1, ilvl: 0 } },
        { runs: "二", list: { numId: 1, ilvl: 0 } },
        { runs: "正文" },
      ],
      numbering: [{ numId: 1, fmt: "bullet" }],
    });
    expect(list[0]!.html).toBe("<h1>第一章</h1>\n<ul>\n<li>一\n</li>\n<li>二\n</li></ul>\n<p>正文</p>");
  });

  it("moves list items in and out of a shaded box as their shading says", async () => {
    const bullet = (runs: string, shading?: "grey"): ParaSpec => ({ runs, list: { numId: 1, ilvl: 0 }, shading });
    const { chapters: list } = await chapters({
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: "框", shading: "grey" },
        bullet("框外一"),
        bullet("框內一", "grey"),
        bullet("框內二", "grey"),
        bullet("框外二"),
      ],
      numbering: [{ numId: 1, fmt: "bullet" }],
    });
    expect(list[0]!.html).toBe(
      '<h1>第一章</h1>\n<div class="box">\n<p>框</p>\n</div>\n<ul>\n<li>框外一\n</li></ul>\n' +
        '<div class="box">\n<ul>\n<li>框內一\n</li>\n<li>框內二\n</li></ul>\n</div>\n<ul>\n<li>框外二\n</li></ul>',
    );
  });

  it("reports inline colours once, saying which headings and paragraphs use them", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: [{ text: "紅", color: "FF0000" }, { text: "藍", color: "0000ff" }, { text: "紅", color: "ff0000" }] },
      ...["第二章", "第三章", "第四章", "第五章"].map((text) => ({
        runs: [{ text, color: "0000FF" }],
        style: "Heading1",
      })),
    ]);
    const items = result.review.filter((item) => item.code === "inline-colour-dropped");
    expect(items).toEqual([expect.objectContaining({ level: "yellow", detail: "FF0000（正文：〈第一章〉「紅藍紅」）\n0000FF（標題：「第二章」、「第三章」、「第四章」等 4 處；正文：〈第一章〉「紅藍紅」）",
      }),
    ]);
  });
});

describe("buildChapters without Heading 1", () => {
  const spec = [
    { runs: "渡口", style: "Heading2" },
    { runs: "內文" },
    { runs: "", style: "Heading2" },
    { runs: "燈塔", style: "Heading2" },
    { runs: "內文" },
  ];

  it("says the chapters are Heading 2 rather than that there are none", async () => {
    const codes = (await chapters(spec)).review.map((item) => item.code);
    expect(codes).toContain("only-second-level-headings");
    expect(codes).not.toContain("no-headings");
  });

  it("splits at Heading 2 when asked, skipping a blank one", async () => {
    const result = await chapters(spec, { splitLevel: 2, navLevel: 2 });
    expect(result.chapters.filter((chapter) => chapter.nav).map((chapter) => chapter.title)).toEqual(["渡口", "燈塔"]);
    expect(result.review.map((item) => item.code)).not.toContain("only-second-level-headings");
  });
});

const flat = (result: ChaptersResult): string => result.chapters[0]!.html.replace(/\n/g, "");

describe("buildChapters list numbers", () => {
  const item = (runs: string, numId: number, ilvl = 0): ParaSpec => ({ runs, list: { numId, ilvl } });

  it("counts on after other paragraphs and after another list, as Word does", async () => {
    const result = await chapters({
      paragraphs: [item("一", 1), { runs: "插話" }, item("二", 1), item("甲", 2), item("三", 1)],
      numbering: [{ numId: 1, fmt: "decimal" }, { numId: 2, fmt: "decimal" }],
    });
    expect(flat(result)).toBe(
      '<ol><li>一</li></ol><p>插話</p><ol start="2"><li>二</li></ol><ol><li>甲</li></ol><ol start="3"><li>三</li></ol>',
    );
  });

  it("joins items that each have a list of their own, starting one higher", async () => {
    const result = await chapters({
      paragraphs: [item("一", 1), item("二", 2), item("三", 3)],
      numbering: [1, 2, 3].map((n) => ({ numId: n, fmt: "decimal", start: n })),
    });
    expect(flat(result)).toBe("<ol><li>一</li><li>二</li><li>三</li></ol>");
  });

  it("counts lists of one definition together unless one starts over", async () => {
    const spec = (startOverride?: number): DocSpec => ({
      paragraphs: [item("一", 1), { runs: "插話" }, item("二", 2)],
      numbering: [{ numId: 1, fmt: "decimal" }, { numId: 2, fmt: "decimal", abstractId: 1, startOverride }],
    });
    expect(flat(await chapters(spec()))).toContain('<ol start="2"><li>二');
    expect(flat(await chapters(spec(1)))).toContain("<ol><li>二");
  });

  it("starts deeper levels over under each item", async () => {
    const result = await chapters({
      paragraphs: [item("一", 1), item("子", 1, 1), item("二", 1), item("子", 1, 1)],
      numbering: [{ numId: 1, fmt: "decimal" }],
    });
    expect(flat(result)).not.toContain("start=");
  });

  it("counts a deeper level on where Word is told not to start it over", async () => {
    const result = await chapters({
      paragraphs: [item("一", 1), item("子", 1, 1), item("二", 1), item("丑", 1, 1)],
      numbering: [{ numId: 1, fmt: "decimal", lvlRestart: 0 }],
    });
    expect(flat(result)).toBe('<ol><li>一<ol><li>子</li></ol></li><li>二<ol start="2"><li>丑</li></ol></li></ol>');
  });

  it("leaves a list's count alone when another of its definition starts over, deeper levels included", async () => {
    const result = await chapters({
      paragraphs: [
        item("一", 1), item("二", 1), item("子", 1, 1), item("甲", 2), item("寅", 2, 1), item("丑", 1, 1), item("三", 1),
      ],
      numbering: [{ numId: 1, fmt: "decimal" }, { numId: 2, fmt: "decimal", abstractId: 1, startOverride: 1 }],
    });
    const html = flat(result);
    expect(html).toContain("<ol><li>甲<ol><li>寅</li></ol>");
    expect(html).toContain('<ol start="2"><li>丑');
    expect(html).toContain('<ol start="3"><li>三');
  });

  it("opens a new list where a list's own numbers do not run on", async () => {
    const result = await chapters({
      paragraphs: [item("一", 1), item("二", 2), item("又二", 1)],
      numbering: [1, 2].map((n) => ({ numId: n, fmt: "decimal", start: n })),
    });
    expect(flat(result)).toBe('<ol><li>一</li><li>二</li></ol><ol start="2"><li>又二</li></ol>');
  });
});

describe("buildChapters figures", () => {
  const picture = (png: Uint8Array): ParaSpec => ({ runs: "", image: { png } });
  const IMG = (n: number, cap = " plate-cap"): string =>
    `<p class="align-center"><img class="fit${cap}" src="../Images/image_00${n}.png" alt=""/></p>`;
  const body = async (...paragraphs: ParaSpec[]): Promise<ChaptersResult> =>
    chapters({
      paragraphs: [{ runs: "第一章", style: "Heading1" }, ...paragraphs, { runs: "正文" }],
      styles: [{ id: "Caption", name: "caption" }],
    });

  it("knows the Caption style by the name LibreOffice gives it", async () => {
    const result = await chapters({
      paragraphs: [{ runs: "第一章", style: "Heading1" }, picture(PNG_A), { runs: "渡口", style: "caption1" }, { runs: "正文" }],
      styles: [{ id: "caption1", name: "caption1" }],
    });
    expect(flat(result)).toContain('<p class="caption">渡口</p></div>');
  });

  it.each([
    ["Word's Caption style", { runs: "渡口", style: "Caption" }],
    ["[cap]", { runs: "[cap] 渡口" }],
  ])("boxes a picture with its caption, by %s", async (_, caption) => {
    const result = await body(picture(PNG_A), caption);
    expect(flat(result)).toBe(
      `<h1>第一章</h1><div class="figure">${IMG(1)}<p class="caption">渡口</p></div><p>正文</p>`,
    );
    expect(codes(result)).not.toContain("possible-caption");
  });

  it("only reports a short plain line after a picture", async () => {
    const result = await body(picture(PNG_A), { runs: "圖三：渡口" }, { runs: "圖四" });
    expect(flat(result)).toContain(`${IMG(1, "")}<p>圖三：渡口</p><p>圖四</p>`);
    expect(result.review).toContainEqual(
      expect.objectContaining({ code: "possible-caption", paragraph: 2, detail: "圖三：渡口" }),
    );
  });

  describe("sharing a paragraph with text", () => {
    const LEAD = { png: PNG_A, first: true };
    const T = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
    const BR = "<w:r><w:br/></w:r>";
    /** Another picture of the book's first file, `cm` wide, for `raw`. */
    const again = (cm = 5, holder = "inline") =>
      `<w:r><w:drawing><wp:${holder}><wp:extent cx="${cm * 360000}" cy="9"/><wp:docPr id="9" name="x"/><a:graphic><a:graphicData uri="u"><a:blip r:embed="rIdImage1"/></a:graphicData></a:graphic></wp:${holder}></w:drawing></w:r>`;
    const withRaw = (raw: string) => body(picture(PNG_A), { runs: "前段。" }, { runs: "", raw });
    const LIST = ["caption-in-picture-paragraph", "picture-among-text", "small-picture-moved"];
    const listed = (result: Awaited<ReturnType<typeof body>>) => codes(result).filter((code) => LIST.includes(code));

    it.each(["渡口的早晨", "渡口的早晨。", `渡口${"晨".repeat(90)}。`, `渡口 https://example.com/${"a".repeat(90)}`])(
      "sets text after the picture as its caption, and says so",
      async (text) => {
        const result = await body({ runs: text, image: LEAD });
        expect(flat(result)).toMatch(/<div class="figure"><p class="align-center"><img [^>]*><\/p><p class="caption">渡口.*<\/p><\/div><p>正文/);
        expect(result.review).toContainEqual(
          expect.objectContaining({ level: "yellow", code: "caption-in-picture-paragraph", paragraph: 1, detail: text }),
        );
      },
    );

    it("keeps long text after the picture as body text, and asks", async () => {
      const result = await body({ runs: "長".repeat(101), image: LEAD });
      expect(flat(result)).toContain(`${IMG(1, "")}<p>${"長".repeat(101)}</p>`);
      expect(result.review).toContainEqual(expect.objectContaining({ code: "picture-among-text", detail: `${"長".repeat(40)}⋯⋯` }));
    });

    it("takes no caption for a small or floating picture, or from a table's title", async () => {
      for (const raw of [again(1) + T("小貼士"), again(5, "anchor") + T("渡口"), again() + T("表 2　船期")]) {
        const result = await withRaw(raw);
        expect(flat(result)).not.toContain("caption");
        expect(listed(result)).toEqual(["picture-among-text"]);
      }
    });

    it("keeps text before its picture, without asking", async () => {
      const result = await body({ runs: "段末附圖。", image: { png: PNG_A } });
      expect(flat(result)).toContain(`<p>段末附圖。</p>${IMG(1, "")}<p>正文</p>`);
      expect(listed(result)).toEqual([]);
    });

    it("puts a picture within a sentence after it, and asks", async () => {
      const result = await withRaw(T("船到") + again() + T("渡口。"));
      expect(flat(result)).toContain(`<p>船到渡口。</p>${IMG(1, "")}`);
      expect(listed(result)).toEqual(["picture-among-text"]);
    });

    it("says when a sentence loses the small picture within it", async () => {
      const result = await withRaw(T("按下") + again(0.5) + T("鍵即可。"));
      expect(flat(result)).toContain(`<p>按下鍵即可。</p>${IMG(1, "")}`);
      expect(listed(result)).toEqual(["small-picture-moved"]);
      expect(listed(await withRaw(T("按下") + again(0.5) + T("鍵，見") + again() + T("圖。")))).toEqual(["picture-among-text", "small-picture-moved"]);
      expect(listed(await withRaw(T("按下此鍵。") + again(0.5)))).toEqual([]);
    });

    it("parts the text at a line break beside the picture, and only there", async () => {
      const parted = `<p>甲<br/>乙</p>${IMG(1, "")}<p>丙<br/>丁</p>`;
      for (const beside of [BR + again() + BR, BR + again(), again() + BR]) {
        const raw = T("甲") + BR + T("乙") + beside + T("丙") + BR + T("丁");
        const result = await withRaw(raw);
        expect(flat(result)).toContain(parted);
        expect(listed(result)).toEqual([]);
      }
      expect(flat(await withRaw(T("甲") + BR + again() + again() + BR + T("乙")))).toContain(`<p>甲</p>${IMG(1, "")}${IMG(1, "")}<p>乙</p>`);
    });

    it("keeps no line break between a picture and its text", async () => {
      expect(flat(await withRaw(T("甲。") + BR + again()))).toContain(`<p>甲。</p>${IMG(1, "")}`);
      expect(flat(await withRaw(again() + BR + T("渡口")))).toContain('<p class="caption">渡口</p>');
    });

    it("keeps the line breaks at an end without a picture", async () => {
      expect(flat(await withRaw(BR + T("甲。") + BR + again()))).toContain(`<p><br/>甲。</p>${IMG(1, "")}`);
      expect(flat(await withRaw(T("船到") + again() + T("渡口。") + BR))).toContain(`<p>船到渡口。<br/></p>${IMG(1, "")}`);
    });

    it("reads the size of a VML picture", async () => {
      const vml = (width: string) =>
        `<w:r><w:pict><v:shape style="width:${width};height:12pt"><v:imagedata r:id="rIdImage1"/></v:shape></w:pict></w:r>${T("渡口")}`;
      for (const small of ["12pt", "0.5in", "40px", "10mm"]) expect(listed(await withRaw(vml(small)))).toEqual(["picture-among-text"]);
      for (const large of ["200pt", "3in", "5cm"]) expect(listed(await withRaw(vml(large)))).toEqual(["caption-in-picture-paragraph"]);
    });

    it("does not part ruby", async () => {
      const ruby = `<w:r><w:ruby><w:rt>${T("注")}</w:rt><w:rubyBase>${T("甲") + BR + again() + T("乙")}</w:rubyBase></w:ruby></w:r>`;
      const result = await withRaw(ruby);
      expect(flat(result)).toContain(`<p><ruby>甲<br/>乙<rt>注</rt></ruby></p>${IMG(1, "")}`);
      expect(listed(result)).toEqual(["picture-among-text"]);
    });

    it("does not part a link", async () => {
      const link = `<w:fldSimple w:instr='HYPERLINK "https://example.com/"'>${T("甲") + BR + again() + T("乙")}</w:fldSimple>`;
      const result = await withRaw(link);
      expect(flat(result)).toContain(`<p><a href="https://example.com/">甲<br/>乙</a></p>${IMG(1, "")}`);
      expect(listed(result)).toEqual(["picture-among-text"]);
    });
  });

  it("sets the chosen lines after pictures as captions, and no others", async () => {
    const paragraphs = [picture(PNG_A), { runs: "圖三：渡口" }, picture(PNG_B), { runs: "燈塔" }, { runs: "正文" }];
    const all = [{ runs: "第一章", style: "Heading1" }, ...paragraphs];
    const none = await chapters({ paragraphs: all }, { captions: [] });
    expect(codes(none)).not.toContain("possible-caption");
    expect(none.possibleCaptions).toEqual([{ paragraph: 2, text: "圖三：渡口", isTaken: false }, { paragraph: 4, text: "燈塔", isTaken: false }]);
    const chosen = await chapters({ paragraphs: all }, { captions: [2, 5] });
    expect(flat(chosen)).toContain('<p class="caption">圖三：渡口</p></div>');
    expect(flat(chosen)).toContain("<p>燈塔</p><p>正文</p>");
    expect(chosen.possibleCaptions).toHaveLength(2);
  });

  it("lists a longer credit in Latin letters, which take half the room", async () => {
    const credit = "Public domain, by A. Ferryman (1820\u20131914)";
    expect(codes(await body(picture(PNG_A), { runs: credit }))).toContain("possible-caption");
    expect(codes(await body(picture(PNG_A), { runs: "字".repeat(41) }))).not.toContain("possible-caption");
  });

  it("passes over a title page, but not a book without chapters", async () => {
    const paragraphs = [picture(PNG_A), { runs: "渡口" }];
    expect(codes(await chapters({ paragraphs: [...paragraphs, { runs: "第一章", style: "Heading1" }, { runs: "正文" }] }))).not.toContain("possible-caption");
    expect(codes(await chapters({ paragraphs }))).toContain("possible-caption");
    const sections = [{ runs: "上篇", style: "Heading2" }, ...paragraphs];
    expect(codes(await chapters({ paragraphs: sections }, { splitLevel: 2 }))).toContain("possible-caption");
    const contents = [{ runs: "目錄", style: "Heading1" }, { runs: "渡口\t3" }, { runs: "燈塔\t9" }, { runs: "歸舟\t12" }, { runs: "正文到了這裏便開始，雨也停了。" }];
    expect(codes(await chapters({ paragraphs: [...contents, ...paragraphs] }, { dropContentsPages: true }))).toContain("possible-caption");
  });

  it("leaves the text beside a picture as text where the author says so", async () => {
    const paragraphs = [{ runs: "第一章", style: "Heading1" }, { runs: "正文" }, { runs: "渡口的早晨", image: { png: PNG_A, first: true } }, { runs: "正文" }];
    const taken = await chapters({ paragraphs });
    expect(taken.possibleCaptions).toEqual([{ paragraph: 2, text: "渡口的早晨", isTaken: true }]);
    expect(taken.review.map(({ code }) => code)).toContain("caption-in-picture-paragraph");
    expect(flat(taken)).toContain('<p class="caption">渡口的早晨</p>');
    const plain = await chapters({ paragraphs }, { notCaptions: [2] });
    expect(plain.possibleCaptions).toEqual(taken.possibleCaptions);
    expect(flat(plain)).toContain("<p>渡口的早晨</p>");
    expect(plain.review.map(({ code }) => code)).not.toContain("caption-in-picture-paragraph");
  });

  it("offers the line after a picture whose alt text is shown", async () => {
    const paragraphs = [{ runs: "第一章", style: "Heading1" }, { runs: "正文" }, { runs: "", image: { png: PNG_A, alt: "渡口的早晨" } }, { runs: "攝於冬天" }];
    const result = await chapters({ paragraphs }, { altCaptions: true });
    expect(flat(result)).toContain("渡口的早晨");
    expect(result.possibleCaptions).toEqual([{ paragraph: 3, text: "攝於冬天", isTaken: false }]);
  });

  it("offers no line of a poem", async () => {
    const result = await body({ runs: "[poem]" }, picture(PNG_A), { runs: "渡口" }, { runs: "[/poem]" });
    expect(result.possibleCaptions).toEqual([]);
  });

  it("leaves a picture followed by ordinary text alone", async () => {
    const result = await body(picture(PNG_A), { runs: "圖書館在河邊。" });
    expect(codes(result)).not.toContain("possible-caption");
    expect(flat(result)).toBe(`<h1>第一章</h1>${IMG(1, "")}<p>圖書館在河邊。</p><p>正文</p>`);
  });

  it("pairs captions that name a position, and boxes others together", async () => {
    const pictures = [picture(PNG_A), picture(PNG_B)];
    const paired = flat(await body(...pictures, { runs: "[cap] 上｜渡口" }, { runs: "[cap] 下｜燈塔" }));
    expect(paired.match(/<div class="figure">/g)).toHaveLength(2);
    const shared = flat(await body(...pictures, { runs: "[cap] 渡口和燈塔" }));
    expect(shared).toContain(`<div class="figure">${IMG(1)}${IMG(2)}<p class="caption">渡口和燈塔</p></div>`);
  });

  it("binds a table title to the picture under it", async () => {
    const html = flat(await body({ runs: "表 1　船期", style: "Caption" }, picture(PNG_A)));
    expect(html).toContain(`<div class="figure"><p class="caption">表 1　船期</p>${IMG(1)}</div>`);
  });
});

describe("buildChapters captions at chapter ends", () => {
  const styles = [{ id: "Caption", name: "caption" }];
  const plate: ParaSpec = { runs: "", image: { png: PNG_A } };

  it("keeps the pictures of a table with the title above them, not in the next chapter", async () => {
    const { chapters: list } = await chapters({
      paragraphs: [
        { runs: "第一章", style: "Heading1" }, { runs: "正文" }, { runs: "表 1　船期", style: "Caption" }, plate, plate,
        { runs: "第二章", style: "Heading1" }, { runs: "正文" },
      ],
      styles,
    });
    expect(list[0]!.html.match(/<img/g)).toHaveLength(2);
    expect(list[0]!.html.replace(/\n/g, "")).toContain('<div class="figure"><p class="caption">表 1　船期</p>');
    expect(list[1]!.html).not.toContain("<img");
  });

  it("binds the caption on a page that holds only a picture", async () => {
    const { chapters: list } = await chapters({
      paragraphs: [
        { runs: "第一章", style: "Heading1" }, { runs: "正文" }, { runs: "[newpage]" }, plate, { runs: "渡口", style: "Caption" },
        { runs: "[newpage]" }, { runs: "正文" },
      ],
      styles,
    });
    const page = list.find(({ pageClass }) => pageClass === "photo")!;
    expect(page.html).toMatch(/<div class="figure">\n?<p[^>]*><img class="[^"]*plate-cap/);
  });
});

describe("buildChapters alt texts as captions", () => {
  const picture = (alt: string, png = PNG_A): ParaSpec => ({ runs: "", image: { png, alt } });
  const book = (...paragraphs: ParaSpec[]): DocSpec => ({
    paragraphs: [{ runs: "第一章", style: "Heading1" }, ...paragraphs, { runs: "正文" }],
    styles: [{ id: "Caption", name: "caption" }],
  });
  const reported = (result: ChaptersResult): ReportItem | undefined =>
    result.review.find(({ code }) => code === "alt-text-not-shown");

  it("asks once, with examples, and shows nothing by default", async () => {
    const alts = ["渡口的黃昏", "燈塔", "舊碼頭", "石階"];
    const result = await chapters(book(...alts.map((alt) => picture(alt))));
    expect(reported(result)).toMatchObject({
      message: "有 4 張圖片的替代文字沒有顯示；如果是圖說，可選擇顯示",
      detail: "渡口的黃昏\n燈塔\n舊碼頭",
    });
    expect(result.chapters[0]!.html).not.toContain("caption");
    expect(reported(await chapters(book(picture("燈塔")), { altCaptions: false }))).toBeUndefined();
  });

  it("leaves out an alt text that Word or a camera wrote", async () => {
    const alts = async (alt: string) =>
      /alt="([^"]*)"/.exec((await chapters(book(picture(alt)))).chapters.map(({ html }) => html).join(""))![1];
    for (const alt of ["一張含有 天空 的圖片\n\n自動產生的描述", "Sky\n\nAI-generated content may be incorrect.", "AI 产生的内容可能不正确。", "A picture containing sky, water", "IMG_0012.JPG", "photo (2).png", "圖片 3"]) {
      expect(await alts(alt)).toBe("");
    }
    for (const alt of ["渡口的早晨", "AI 生成的渡口", "自動產生的報表，顯示各月份的渡輪班次", "警告圖示，檔名 warning.png", "The dialog cannot open cover.jpg"]) expect(await alts(alt)).toBe(alt);
  });

  it("counts the pictures without an alt text, a caption of Word's style standing in for one", async () => {
    const count = async (...paragraphs: ParaSpec[]) =>
      (await chapters(book(...paragraphs))).review.find((item) => item.code === "alt-text-missing");
    expect(await count(picture(""), picture("IMG_0012.JPG", PNG_B), picture("渡口"))).toMatchObject({
      level: "yellow",
      message: expect.stringContaining("有 2 張"),
    });
    expect(await count(picture("渡口"), { runs: "燈塔", style: "Caption", image: { png: PNG_B } })).toBeUndefined();
  });

  it("binds each alt text to its picture when chosen", async () => {
    const result = await chapters(book(picture("渡口2號"), picture("燈塔", PNG_B)), { altCaptions: true });
    expect(reported(result)).toBeUndefined();
    const html = flat(result);
    expect(html.match(/<div class="figure">/g)).toHaveLength(2);
    expect(html).toContain('<p class="caption" data-source="alt">渡口2號</p></div><div class="figure">');
  });

  it("gives each picture of a paragraph its own caption, beside the paragraph's text", async () => {
    const blip = '<w:r><w:drawing><wp:inline><wp:docPr id="9" name="x" descr="燈塔"/><a:graphic><a:graphicData uri="u"><a:blip r:embed="RID"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
    const spec = book({ runs: "遊記正文。", image: { png: PNG_A, alt: "渡口" } });
    const pkg = await openDocx(await makeDocx(spec));
    const rel = [...pkg.rels].find(([, path]) => /media/.test(path))![0];
    spec.paragraphs[1] = { runs: "遊記正文。", image: { png: PNG_A, alt: "渡口" }, raw: blip.replace("RID", rel) };
    const html = flat(await chapters(spec, { altCaptions: true }));
    expect(html.match(/<img [^>]*alt="[^"]*"/g)!.map((img) => /alt="([^"]*)"/.exec(img)![1])).toEqual(["渡口", "燈塔"]);
    expect(html.match(/<div class="figure">/g)).toHaveLength(2);
    expect(html).toMatch(/<p>遊記正文。<\/p><div class="figure">.*渡口<\/p><\/div><div class="figure">.*燈塔<\/p><\/div>/);
  });

  it.each(["一張含有 天空 的圖片\n自動產生的描述", "A picture containing sky", "AI 产生的内容可能不正确。", "Description automatically generated", "IMG_0012.JPG", "DSC 0042", "圖片 3", "https://a.hk/x.png?y", ""])(
    "leaves out what no author wrote: %s",
    async (alt) => {
      const result = await chapters(book(picture(alt)), { altCaptions: true });
      expect(result.chapters[0]!.html).not.toContain("caption");
    },
  );

  it("leaves out an alt text the book already prints, and every one when it has captions", async () => {
    const printed = await chapters(book(picture("燈塔"), { runs: "燈塔" }));
    expect(reported(printed)).toBeUndefined();
    const styled = await chapters(book(picture("燈塔"), { runs: "渡口", style: "Caption" }), { altCaptions: true });
    expect(styled.chapters[0]!.html).not.toContain("data-source");
  });
});

describe("buildChapters places in the report", () => {
  it("does not bracket a title that has brackets, nor report a link's colour", async () => {
    const link = '<w:hyperlink><w:r><w:rPr><w:color w:val="1155CC"/></w:rPr><w:t>連結</w:t></w:r></w:hyperlink>';
    const result = await chapters([
      { runs: "〈渡口〉", style: "Heading1" },
      { runs: [{ text: "紅字", color: "FF0000" }], raw: link },
    ]);
    const item = result.review.find(({ code }) => code === "inline-colour-dropped");
    expect(item!.detail).toBe("FF0000（正文：〈渡口〉「紅字連結」）");
  });
});

describe("buildChapters frames", () => {
  const h1 = { runs: "第一章", style: "Heading1" };
  const long = { runs: "雨下了整夜，屋簷的水一直滴到天亮才停。" };
  const body = [long, long, long];

  it("sets a table of one cell as one box, with its notes, pictures and lists", async () => {
    const result = await chapters({
      paragraphs: [
        h1, ...body,
        {
          frame: [
            { runs: "", image: { png: PNG_A } }, { runs: [{ text: "框題。", bold: true }] },
            { runs: "框內。", footnotes: [{ afterRun: 0, text: "註文" }] }, { runs: "一項", list: { numId: 1, ilvl: 0 } },
            { runs: "", image: { png: PNG_B } },
          ],
        },
        { runs: "框外" }, ...body,
      ],
      numbering: [{ numId: 1, fmt: "bullet" }],
    });
    const box = /<div class="box long-box">(.*?)<\/div>/.exec(flat(result))![1]!;
    expect(box.match(/<img/g)).toHaveLength(2);
    expect(box).toContain("框題");
    expect(box).toContain("noteref");
    expect(box).toContain("<ul><li>一項</li></ul>");
    expect(box).not.toContain("框外");
    expect(result.footnoteCount).toBe(1);
    expect(result.review.map((item) => item.code)).toEqual(["alt-text-missing"]);
  });

  it("keeps two frames in a row apart, and an empty one out", async () => {
    const html = flat(await chapters({
      paragraphs: [h1, ...body, { frame: [{ runs: "甲" }] }, { frame: [{ runs: "" }] }, { frame: [{ runs: "乙" }], fill: "CFE2F3" }],
    }));
    expect(html).toContain('<div class="box"><p>甲</p></div><div class="bluesummary"><p>乙</p></div>');
  });

  it("lets only a long frame run over a page", async () => {
    const opened = async (...frame: ParaSpec[]) =>
      /<div class="([^"]*)">/.exec(flat(await chapters({ paragraphs: [h1, ...body, { frame }, ...body, ...body] })))![1];
    expect(await opened({ runs: "雨".repeat(180) })).toBe("box");
    expect(await opened({ runs: "雨".repeat(220) })).toBe("box long-box");
    expect(await opened(...Array.from({ length: 12 }, () => ({ runs: "一行" })))).toBe("box long-box");
    expect(await opened({ runs: Array(12).fill("一行").join("\n") })).toBe("box long-box");
  });

  it("keeps a section heading in its frame", async () => {
    const html = flat(await chapters({ paragraphs: [h1, ...body, { frame: [{ runs: "小題", style: "Heading2" }, { runs: "甲" }] }] }));
    expect(html).toMatch(/<div class="box"><h2[^>]*>小題<\/h2><p>甲<\/p><\/div>/);
  });

  it("keeps a lone note reference and a kicker line in their frame", async () => {
    const noted = { runs: "", footnotes: [{ afterRun: -1, text: "註文" }] };
    expect(flat(await chapters({ paragraphs: [h1, ...body, { frame: [noted, { runs: "甲" }] }] }))).toMatch(
      /<div class="box"><p>.*noteref.*<p>甲<\/p><\/div>/,
    );
    const { chapters: list } = await chapters({
      paragraphs: [h1, ...body, { frame: [{ runs: "[kicker]" }, { runs: "甲" }] }, { runs: "第二章", style: "Heading1" }],
    });
    expect(list[0]!.html).toMatch(/<div class="box">\s*<p[^>]*>甲<\/p>\s*<\/div>/);
  });

  it("lets a marker's block that opens in a frame run on to its closing marker", async () => {
    const result = await chapters({
      paragraphs: [h1, ...body, { frame: [{ runs: "[quote]" }, { runs: "甲" }] }, { runs: "乙" }, { runs: "[/quote]" }, { runs: "丙" }],
    });
    expect(flat(result)).toMatch(/<div class="quote"><p[^>]*>甲<\/p><p[^>]*>乙<\/p><\/div><p>丙<\/p>$/);
    expect(result.review.map((item) => item.code)).not.toContain("marker-unbalanced");
  });

  it("keeps a shaded paragraph before a frame in a box of its own", async () => {
    const html = flat(await chapters({ paragraphs: [h1, ...body, { runs: "灰底", shading: "grey" }, { frame: [{ runs: "甲" }] }] }));
    expect(html).toContain('<div class="box"><p>灰底</p></div><div class="box"><p>甲</p></div>');
  });

  it("reads a frame's fill from its table and its borders side by side from the table styles", async () => {
    const table = (tblPr: string): ParaSpec => ({
      raw: `<w:tbl><w:tblPr>${tblPr}</w:tblPr><w:tr><w:tc><w:p><w:r><w:t>甲</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`,
    }) as unknown as ParaSpec;
    const filled = await chapters({ paragraphs: [h1, ...body, table('<w:shd w:val="clear" w:fill="CFE2F3"/>')] });
    expect(flat(filled)).toContain('<div class="bluesummary"><p>甲</p></div>');
    const styled = async (id: string) =>
      flat(await chapters({
        styles: [
          { id: "Grid", name: "Grid", type: "table", borders: { top: "single", bottom: "single" } },
          { id: "Open", name: "Open", type: "table", basedOn: "Grid", borders: { top: "nil" } },
          { id: "Bare", name: "Bare", type: "table", basedOn: "Open", borders: { bottom: "nil" } },
        ],
        paragraphs: [h1, ...body, table(`<w:tblStyle w:val="${id}"/>`)],
      }));
    expect(await styled("Open")).toContain('<div class="box"><p>甲</p></div>');
    expect(await styled("Bare")).not.toContain("box");
  });

  it("makes no box of a frame that draws nothing or holds a chapter", async () => {
    const plain = await chapters({ paragraphs: [h1, ...body, { frame: [{ runs: "甲" }], borders: "nil" }] });
    expect(flat(plain)).toMatch(/<p>甲<\/p>$/);
    const { chapters: list } = await chapters({ paragraphs: [h1, ...body, { frame: [{ runs: "第二章", style: "Heading1" }, { runs: "甲" }] }] });
    expect(list.map(({ title }) => title)).toEqual(["第一章", "第二章"]);
    expect(list[1]!.html).not.toContain("box");
  });

  it("asks about a frame that holds most of a chapter", async () => {
    const result = await chapters({ paragraphs: [h1, { runs: "引子" }, { frame: body }] });
    expect(result.review).toMatchObject([{ level: "yellow", code: "frame-holds-chapter", paragraph: 2 }]);
  });
});

describe("buildChapters blank lines", () => {
  const blank = { runs: "" };
  const text = (n: number): ParaSpec[] => Array.from({ length: n }, (_, i) => ({ runs: `正文${i}` }));
  const found = async (...paragraphs: ParaSpec[]): Promise<ReportItem[]> =>
    (await chapters([{ runs: "第一章", style: "Heading1" }, ...paragraphs])).review.filter(
      ({ code }) => code === "blank-lines-dropped",
    );

  it("lists the odd blank line in text that has none", async () => {
    const [item] = await found(...text(8), blank, { runs: "天亮了。" }, ...text(3));
    expect(item).toMatchObject({ level: "yellow", detail: "〈第一章〉「天亮了。」之前空 1 行" });
  });

  it("lists only the wider gap where every paragraph has a blank line", async () => {
    const spaced = text(10).flatMap((p) => [p, blank]);
    expect(await found(...spaced)).toEqual([]);
    const [item] = await found(...spaced, blank, { runs: "天亮了。" });
    expect(item!.detail).toBe("〈第一章〉「天亮了。」之前空 2 行");
  });

  it("takes a manuscript without any chapter title as one chapter", async () => {
    const { review } = await chapters([...text(8), blank, { runs: "天亮了。" }, ...text(3)]);
    expect(review.find(({ code }) => code === "blank-lines-dropped")?.detail).toBe("「天亮了。」之前空 1 行");
  });

  it("goes by each chapter's own spacing", async () => {
    const spaced = text(8).flatMap((p) => [p, blank]);
    const [item] = await found(
      ...spaced, blank, { runs: "天亮了。" },
      { runs: "第二章", style: "Heading1" }, ...text(60), blank, { runs: "入夜了。" },
    );
    expect(item!.detail).toBe("〈第一章〉「天亮了。」之前空 2 行\n〈第二章〉「入夜了。」之前空 1 行");
  });

  it("does not list single blanks of a dense chapter in a book that often uses them", async () => {
    const spaced = text(20).flatMap((p) => [p, blank]);
    const items = await found(
      ...spaced, blank, { runs: "天亮了。" },
      { runs: "第二章", style: "Heading1" }, ...text(30), blank, { runs: "版權頁" },
    );
    expect(items[0]!.detail).toBe("〈第一章〉「天亮了。」之前空 2 行");
  });

  it("ignores blanks by headings and pictures, at the end, and before the first heading", async () => {
    const paragraphs = [
      ...text(8), blank, { runs: "第二節", style: "Heading2" }, blank, ...text(2),
      blank, { runs: "", image: { png: PNG_A } }, blank, ...text(2), blank,
    ];
    expect(await found(...paragraphs)).toEqual([]);
    const front = await chapters([{ runs: "書名" }, blank, { runs: "作者" }, { runs: "第一章", style: "Heading1" }, ...text(8)]);
    expect(codes(front)).not.toContain("blank-lines-dropped");
  });
});

describe("buildChapters review list", () => {
  it("reports a short body line wholly bold and underlined", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: [{ text: "像標題", bold: true, underline: true }, { text: "[必考]", bold: true, underline: true, color: "FF0000" }] },
      { runs: [{ text: "只是粗體", bold: true }] },
    ]);
    const items = result.review.filter((item) => item.code === "possible-missed-heading");
    expect(items).toEqual([expect.objectContaining({ level: "yellow", chapter: "第一章", paragraph: 1 })]);
    expect(items[0]!.message).toBe("待確認（疑似漏升小標題）");
    expect(items[0]!.detail).toContain("像標題");
    expect(result.chapters[0]!.html).toContain('<p><u><span class="bold">像標題</span>');
  });

  it("reports the same missed heading once, with how often it recurs", async () => {
    const line = { runs: [{ text: "重點", bold: true, underline: true }] };
    const result = await chapters([{ runs: "第一章", style: "Heading1" }, line, { runs: "正文" }, line, line]);
    const items = result.review.filter((item) => item.code === "possible-missed-heading");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ paragraph: 1, detail: "重點｜整段粗體＋底線，現為內文段落，共 3 處" });
  });

  it("reports an underlined chapter heading", async () => {
    const result = await chapters([
      { runs: [{ text: "第一章", underline: true }], style: "Heading1" },
      { runs: "正文" },
    ]);
    expect(result.review).toContainEqual(
      expect.objectContaining({
        level: "yellow",
        code: "underlined-chapter-heading",
        message: "待確認（章標題帶底線）",
        chapter: "第一章",
        detail: "第一章｜<h1> 內有 <u>",
      }),
    );
    expect(result.chapters[0]!.html).toContain("<h1><u>第一章</u></h1>");
  });
});

describe("buildChapters for the build pipeline", () => {
  it("unescapes a page title taken from markup, so the page escapes it once", async () => {
    const { chapters: list } = await chapters([
      { runs: "A & B <書>", style: "Title" },
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
    ]);
    expect(list[0]!.title).toBe("A & B <書>");
    expect(chapterXhtml(list[0]!, "zh-TW", "測試書")).toContain("<title>A &amp; B &lt;書&gt;</title>");
  });

  it("unescapes a title taken from a plate's alt text", async () => {
    const { chapters: list } = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "[newpage]" },
      { runs: "", image: { png: PNG_A, alt: "甲 & 乙" } },
    ]);
    expect(list.at(-1)!.title).toBe("甲 & 乙");
  });

  it("returns the dominant font class", async () => {
    const result = await chapters([
      { runs: [{ text: "第一章", font: "Microsoft JhengHei" }], style: "Heading1" },
      { runs: [{ text: "黑體寫成的正文段落", font: "Microsoft JhengHei" }] },
    ]);
    expect(result.dominantFont).toBe("g");
  });

  it("records where each picture first appears", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "", image: { png: PNG_A } },
    ]);
    expect(result.images).toMatchObject([{ paragraph: 2, relId: "rIdImage1" }]);
  });

  it("spaces CJK and Latin within and across runs, in titles and notes, when asked", async () => {
    const pkg = await openDocx(
      await makeDocx({
        paragraphs: [
          { runs: "第1章", style: "Heading1" },
          { runs: [{ text: "中文" }, { text: "ABC", italic: true }, { text: "之後" }], footnotes: [{ afterRun: 2, text: "註腳n次" }] },
          { runs: [{ text: "網址" }, { text: "https://a.hk/x1之後" }] },
        ],
      }),
    );
    const result = buildChapters(pkg, {
      bookTitle: "測試書",
      splitLevel: 1,
      navLevel: 1,
      pangu: { dash: "space", ellipsis: "space" },
    });
    const [chapter] = result.chapters;
    expect(chapter!.title).toBe("第 1 章");
    expect(chapter!.html).toContain("<h1>第 1 章</h1>");
    expect(chapter!.html).toContain('中文<span class="italic"> ABC</span> 之後');
    expect(chapter!.html).toContain("註腳 n 次");
    expect(chapter!.html).toContain("網址 https://a.hk/x1 之後");
  });

  it("leaves spacing alone without the option", async () => {
    const { chapters: list } = await chapters([
      { runs: "第1章", style: "Heading1" },
      { runs: [{ text: "中文" }, { text: "ABC" }] },
    ]);
    expect(list[0]!.title).toBe("第1章");
    expect(list[0]!.html).toContain("中文ABC");
  });
});

describe("buildChapters scene breaks", () => {
  const STAR = '<p class="star">＊　＊　＊</p>';
  const h1 = { runs: "第一章", style: "Heading1" };
  const T = (text: string): ParaSpec => ({ runs: text });
  const built = (paragraphs: ParaSpec[], opts: Opts = {}) => chapters({ paragraphs: [h1, ...paragraphs] }, opts);

  it.each(["***", "＊＊＊", "* * *", "﹡ ﹡ ﹡", "＊　＊　＊", "*****", "---", "===", "～～～"])("sets %s as the one scene break", async (line) => {
    expect(flat(await built([T("甲文。"), T(line), T("乙文。")]))).toBe(`<h1>第一章</h1><p>甲文。</p>${STAR}<p>乙文。</p>`);
  });

  it.each(["❖", "◆◆◆", "※　※　※", "✽"])("centres the ornament %s as it is", async (line) => {
    expect(flat(await built([T("甲文。"), T(line)]))).toContain(`<p class="star">${line}</p>`);
  });

  it.each(["…………", "……", "⋯⋯", "「……」", "——", "*", "**", "3", "______"])("leaves %s in the text", async (line) => {
    expect(flat(await built([T("甲文。"), T(line)]))).toContain(`<p>${line}</p>`);
  });

  it("asks about a number or a dash on its own line, not about a silence", async () => {
    const { review } = await built([T("一"), T("甲文。"), T("……"), T("１２"), T("乙文。"), T("——"), T("______"), T("3年")]);
    expect(review.filter((item) => item.code === "possible-scene-break")).toEqual([
      expect.objectContaining({ level: "yellow", paragraph: 1, detail: "一\n１２\n——\n______" }),
    ]);
  });

  it("keeps a note on a scene break's line", async () => {
    const result = await built([T("甲文。"), { runs: "***", footnotes: [{ afterRun: 0, text: "註文" }] }]);
    expect(flat(result)).toContain("<p>***<sup>");
  });

  describe("for blank lines", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => T(`第${i}段的文字。`));
    const manuscript = [...many(6), T(""), T("過了一夜。"), ...many(6), T(""), T(""), T("又過了一夜。"), ...many(3), T("")];

    it("lists them, and leaves them out until told", async () => {
      const result = await built(manuscript);
      expect(result.blankLines).toEqual([
        { paragraph: 8, blanks: 1, at: "〈第一章〉「過了一夜。」" },
        { paragraph: 17, blanks: 2, at: "〈第一章〉「又過了一夜。」" },
      ]);
      expect(result.review.map((item) => item.code)).toContain("blank-lines-dropped");
      expect(flat(result)).not.toContain("star");
    });

    it("sets a break before a list item too, between its lists", async () => {
      const item = (runs: string): ParaSpec => ({ runs, list: { numId: 1, ilvl: 0 } });
      const spec = { paragraphs: [h1, ...many(6), item("甲"), T(""), item("乙"), ...many(6)], numbering: [{ numId: 1, fmt: "decimal" as const }] };
      const [found] = (await chapters(spec)).blankLines;
      const html = flat(await chapters(spec, { sceneBreaks: [found!.paragraph] }));
      expect(html).toMatch(/<ol><li>甲<\/li><\/ol><p class="star"[^>]*>＊　＊　＊<\/p><ol start="2"><li>乙<\/li><\/ol>/);
    });

    it("sets a break where chosen only, and asks no more", async () => {
      const result = await built(manuscript, { sceneBreaks: [17, 3, 999] });
      expect(flat(result).match(/class="star"/g)).toHaveLength(1);
      expect(flat(result)).toContain('<p class="star" data-source="break">＊　＊　＊</p><p>又過了一夜。</p>');
      expect(result.blankLines).toHaveLength(2);
      expect(result.review.map((item) => item.code)).not.toContain("blank-lines-dropped");
      expect(flat(await built(manuscript, { sceneBreaks: [] }))).not.toContain("star");
    });
  });
});

describe("buildChapters titles in 《》", () => {
  const book = (...titles: string[]): ParaSpec[] =>
    titles.flatMap((title) => [{ runs: title, style: "Heading1" }, { runs: "《渡口》" }, { runs: "正文" }]);
  const MARKED = ["《渡口》", "第二章　《燈塔》", "〈第三〉", "後記"];
  const asks = (result: ChaptersResult) => result.review.find((item) => item.code === "titles-in-marks");

  it("keeps the marks and asks, naming the titles", async () => {
    const result = await chapters(book(...MARKED));
    expect(result.chapters.map(({ title }) => title)).toEqual(MARKED);
    expect(result.markedTitles).toEqual(MARKED.slice(0, 3));
    expect(asks(result)).toMatchObject({ level: "yellow", detail: MARKED.slice(0, 3).join("\n") });
  });

  it("takes them off the titles only, when told", async () => {
    const result = await chapters(book(...MARKED), { stripTitleMarks: true });
    expect(result.chapters.map(({ title }) => title)).toEqual(["渡口", "第二章　燈塔", "第三", "後記"]);
    expect(result.chapters[1]!.html).toMatch(/^<h1>第二章　燈塔<\/h1>\s*<p>《渡口》<\/p>/);
    expect(asks(result)).toBeUndefined();
    expect(asks(await chapters(book(...MARKED), { stripTitleMarks: false }))).toBeUndefined();
  });

  it("reads a chapter number set with spaces, and sets the title off from it", async () => {
    const { chapters: list } = await chapters(book("第 1 章《甲》", "第 2 章 〈乙〉", "第３章　《丙》"), { stripTitleMarks: true });
    expect(list.map(({ title }) => title)).toEqual(["第 1 章　甲", "第 2 章 乙", "第３章　丙"]);
    expect(list[0]!.html).toMatch(/^<h1>第 1 章　甲<\/h1>/);
  });

  it("trims the spaces that stood within the marks", async () => {
    const { chapters: list } = await chapters(book("〈 You can die 〉", "《乙　》", "《丙》"), { stripTitleMarks: true });
    expect(list.map(({ title }) => title)).toEqual(["You can die", "乙", "丙"]);
    expect(list[0]!.html).toMatch(/^<h1>You can die<\/h1>/);
  });

  it("takes them off a title broken over two lines, and leaves the marks of a reading", async () => {
    const titles = book("第一章\n《甲》", "《乙》", "《丙》");
    const ruby = "<w:r><w:ruby><w:rubyPr/><w:rt><w:r><w:t>〈yi〉</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>《乙》</w:t></w:r></w:rubyBase></w:ruby></w:r>";
    titles[3] = { runs: "", raw: ruby, style: "Heading1" };
    const { chapters: list } = await chapters(titles, { stripTitleMarks: true });
    expect(list[0]!.html).toMatch(/^<h1>第一章(?:<br\/>|\s)*甲<\/h1>/);
    expect(list[1]!.html).toMatch(/^<h1><ruby>乙<rt>〈yi〉<\/rt><\/ruby><\/h1>/);
  });

  it("keeps the markup and notes of a title it takes them off", async () => {
    const titles = book("《一》", "《二》", "《三》");
    titles[0] = { runs: [{ text: "《", bold: true }, { text: "一" }, { text: "》" }], style: "Heading1", footnotes: [{ afterRun: 2, text: "《註》" }] };
    const { chapters: list } = await chapters(titles, { stripTitleMarks: true });
    expect(list[0]!.title).toBe("一");
    expect(list[0]!.html).toMatch(/^<h1>.*一<sup>/);
    expect(list[0]!.html).toContain("《註》");
    expect(list[0]!.html).not.toMatch(/<h1>[^]*[《》][^]*<\/h1>/);
  });

  it("leaves titles that name a work within them, and a few marked ones", async () => {
    for (const titles of [["讀《甲》", "《乙》與《丙》", "談《丁》"], ["《甲》", "《乙》", "後記"], ["《甲》", "《乙》", "《丙》", "一", "二", "三"]]) {
      const result = await chapters(book(...titles), { stripTitleMarks: true });
      expect(result.chapters.map(({ title }) => title)).toEqual(titles);
      expect(result.markedTitles).toEqual([]);
    }
  });
});
