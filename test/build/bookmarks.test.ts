import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { build } from "../../src/node.js";
import { validateEpub } from "../../src/validate.js";
import { buildBook } from "../helpers/book.js";
import { makeDocx, type DocSpec, type ParaSpec } from "../helpers/make-docx.js";
import { mergeDocx } from "../../src/merge.js";

/** A valid PNG file's first bytes suffice here, as nothing decodes it. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
const OTHER_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2]);

const mark = (name: string): string => `<w:bookmarkStart w:id="1" w:name="${name}"/><w:bookmarkEnd w:id="1"/>`;
const run = (text: string): string => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
const to = (name: string, text: string): string => `<w:hyperlink w:anchor="${name}">${run(text)}</w:hyperlink>`;
const char = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const field = (code: string, text: string): string =>
  `${char("begin")}<w:r><w:instrText xml:space="preserve">${code}</w:instrText></w:r>${char("separate")}${run(text)}${char("end")}`;
const h1 = (runs: string, raw?: string): ParaSpec => ({ runs, style: "Heading1", raw });
const lost = (review: { code: string; detail?: string }[]) => review.find(({ code }) => code === "internal-link-dropped")?.detail;

describe("links within the book", () => {
  it("leads from an index to the text, in another file or its own", async () => {
    const { chapters, review } = await buildBook([
      h1("索引"),
      { runs: "", raw: to("one", "渡口") },
      { runs: "", raw: field(' HYPERLINK \\l "two" ', "燈塔") + run("\u3000") + field(" PAGEREF two \\h ", "12") },
      { runs: "", raw: field(" PAGEREF two ", "13") },
      h1("第一章", mark("one")),
      { runs: "船來了。" },
      { runs: "燈亮了。", raw: mark("two") + to("ONE", "回到章首") },
    ]);
    expect(chapters[0]!.html).toBe(
      '<h1>索引</h1>\n<p><a href="chapter_002.xhtml#bookmark_1">渡口</a></p>\n' +
        '<p><a href="chapter_002.xhtml#bookmark_2">燈塔</a>\u3000<a href="chapter_002.xhtml#bookmark_2">12</a></p>\n<p>13</p>',
    );
    expect(chapters[1]!.html).toBe(
      '<h1><span id="bookmark_1"></span>第一章</h1>\n<p>船來了。</p>\n' +
        '<p><span id="bookmark_2"></span>燈亮了。<a href="#bookmark_1">回到章首</a></p>',
    );
    expect(chapters[1]!.title).toBe("第一章");
    expect(lost(review)).toBeUndefined();
  });

  it("tells a list of contents whose entries lead to the chapters from one whose entries lead nowhere", async () => {
    const titles = ["渡口", "燈塔", "歸航"];
    const run = async (count: number, prefix = "part") => {
      const lines = titles.map((title, i) => ({ runs: "", raw: i < count ? to(`${prefix}${i}`, `${title}\t${i + 3}`) : field(' HYPERLINK "https://example.com" ', `${title}\t${i + 3}`) }));
      const docx = await makeDocx({ paragraphs: [{ runs: "目錄" }, ...lines, ...titles.flatMap((title, i) => [h1(title, mark(`part${i}`)), { runs: "船來了。" }])] });
      const { report, contentsPages } = await build({ docx, meta: { title: "書", author: "某" }, options: {} });
      return [contentsPages.map(({ hasLinks }) => hasLinks), report.find(({ code }) => code === "contents-page-kept")?.message.includes("可以點按")];
    };
    expect(await run(3)).toEqual([[true], true]);
    expect(await run(2)).toEqual([[true], true]);
    expect(await run(1)).toEqual([[false], false]);
    expect(await run(3, "gone")).toEqual([[false], false]);
  });

  it("marks nothing that no link leads to", async () => {
    const { chapters } = await buildBook([h1("第一章", mark("a")), { runs: "正文", raw: mark("b") }]);
    expect(chapters[0]!.html).toBe("<h1>第一章</h1>\n<p>正文</p>");
  });

  it("goes on to the next text from a bookmark on nothing, between paragraphs or on what is left out", async () => {
    const { chapters, review } = await buildBook({
      paragraphs: [
        h1("第一章"),
        { runs: "", raw: to("empty", "甲") + to("between", "乙") + to("cell", "丙") + to("end", "丁") + to("_top", "首") },
        { runs: "", raw: mark("empty") },
        { runs: "一" },
        { raw: mark("between") },
        { runs: "二" },
        { raw: `<w:tbl><w:tr><w:tc><w:p>${mark("cell")}${run("格一")}</w:p></w:tc><w:tc><w:p>${run("格二")}</w:p></w:tc></w:tr></w:tbl>` },
        { runs: "三", raw: "" },
        { raw: mark("end") },
      ],
    });
    const html = chapters[0]!.html;
    const [, a, b, c, d, top] = /#(\w+)">甲.*#(\w+)">乙.*#(\w+)">丙.*#(\w+)">丁.*#(\w+)">首/.exec(html)!;
    expect(html).toContain(`<p><span id="${a}"></span>一</p>`);
    expect(html).toContain(`<p><span id="${b}"></span>二</p>`);
    expect(html).toContain(`<p><span id="${c}"></span>三</p>`);
    expect(d).toBe(c);
    expect(html).toContain(`<h1><span id="${top}"></span>第一章</h1>`);
    expect(lost(review)).toBeUndefined();
  });

  it("leads to a picture, to the end of the book, and to a [gap]", async () => {
    const { chapters, review } = await buildBook([
      h1("第一章"),
      { runs: "", raw: to("map", "見地圖") + to("spot", "見此") + to("end", "見末頁") + to("next", "見下章圖") },
      { runs: "", raw: mark("spot") },
      { runs: "[gap]" },
      { runs: "到了。" },
      { runs: "", image: { png: PNG }, raw: mark("map") },
      { runs: "船來了。" },
      { runs: "", image: { png: OTHER_PNG }, raw: mark("next") },
      h1("第二章"),
      { runs: "完結。" },
      { runs: "", raw: mark("end") },
    ]);
    const [first, second] = chapters.map(({ html }) => html);
    const [, map, spot, end, next] = /#(\w+)">見地圖.*#(\w+)">見此.*#(\w+)">見末頁.*chapter_002.xhtml#(\w+)">見下章圖/.exec(first!)!;
    expect(first).toMatch(new RegExp(`<img id="${map}" `));
    expect(first).toContain(`<p class="height-2em"><span id="${spot}"></span>&#160;</p>`);
    expect(second).toMatch(new RegExp(`<div id="${end}"></div>$`));
    // A picture right before a chapter moves to that chapter's page.
    expect(second).toMatch(new RegExp(`<img id="${next}" `));
    expect(lost(review)).toBeUndefined();
  });

  it("keeps the words where there is no target, and counts them", async () => {
    const spec = [h1("第一章"), { runs: "見", raw: to("gone", "附表&amp;圖") + to("gone2", "後文") }];
    const { chapters, review } = await buildBook(spec);
    expect(chapters[0]!.html).toBe("<h1>第一章</h1>\n<p>見附表&amp;圖後文</p>");
    expect(review.find(({ code }) => code === "internal-link-dropped")).toMatchObject({
      level: "yellow", message: expect.stringContaining("有 2 個書內連結") as string, detail: "〈第一章〉附表&圖\n〈第一章〉後文",
    });
  });

  it("works from a note, in a list, and in rows of a table, with one mark each", async () => {
    const table = `<w:tbl>${[["甲", "乙"], ["丙", "丁"], ["戊", "己"]].map(([x, y], i) => `<w:tr><w:tc><w:p>${i === 1 ? mark("row") : ""}${run(x!)}</w:p></w:tc><w:tc><w:p>${run(y!)}</w:p></w:tc></w:tr>`).join("")}</w:tbl>`;
    const spec: DocSpec = {
      numbering: [{ numId: 1, fmt: "decimal" }],
      paragraphs: [
        h1("第一章"),
        { runs: "文", footnotes: [{ afterRun: 0, text: { raw: `<w:p>${to("item", "見清單")}</w:p>` } }], raw: to("row", "見表") },
        { runs: "項目", list: { numId: 1, ilvl: 0 }, raw: mark("item") },
        { raw: table },
      ],
    };
    const first = await buildBook(spec);
    const { chapters, review } = await buildBook(spec, { tablesAsRows: [first.tables[0]!.paragraph] });
    const html = chapters[0]!.html;
    for (const words of ["見清單", "見表"]) {
      const id = new RegExp(`href="#(\\w+)">${words}`).exec(html)![1]!;
      expect(html.split(`id="${id}"`)).toHaveLength(2);
    }
    expect(lost(review)).toBeUndefined();
  });

  it("keeps the links of each file joined within it, whatever the case, and none to another's", async () => {
    const one = await makeDocx({ paragraphs: [h1("第一章"), { runs: "甲", raw: mark("Map") }, { runs: "乙", raw: mark("Old") }] });
    const two = await makeDocx({ paragraphs: [h1("第二章"), { runs: "", raw: to("map", "見圖") + to("old", "見舊") + to("_top", "見首") + field(" REF Old \\h ", "見欄") }, { runs: "丙", raw: mark("map") }] });
    const { epub, report } = await build({ docx: await mergeDocx([{ name: "1.docx", data: one }, { name: "2.docx", data: two }]), meta: { title: "書", author: "某" } });
    const html = await (await JSZip.loadAsync(epub)).file("OEBPS/Text/chapter_002.xhtml")!.async("string");
    const [, map, top] = /<a href="#(\w+)">見圖<\/a>見舊<a href="#(\w+)">見首<\/a>見欄/.exec(html)!;
    expect(html).toContain(`<span id="${map}"></span>丙`);
    expect(html).toContain(`<span id="${top}"></span>第二章`);
    expect(lost(report)).toBe("〈第二章〉見舊\n〈第二章〉見欄");
  });

  it("joins files whose names hold a space, differ in case within one file, or start with a contents", async () => {
    const one = await makeDocx({ paragraphs: [h1("第一章"), { runs: "甲", raw: mark("Fig") }, { runs: "乙", raw: mark("fig") }, { runs: "", raw: to("Fig", "見甲") }] });
    const two = await makeDocx({
      styles: [{ id: "TOC1", name: "toc 1" }],
      paragraphs: [
        { runs: "", style: "TOC1", raw: field(' TOC \\o "1-3" ', "第二章\t1") },
        h1("第二章"),
        { runs: "丙", raw: mark("Part One") },
        { runs: "", raw: field(' HYPERLINK \\l "Part One" ', "見丙") + to("_top", "見首") + to("FIG", "見無") },
      ],
    });
    const { epub, report } = await build({ docx: await mergeDocx([{ name: "1.docx", data: one }, { name: "2.docx", data: two }]), meta: { title: "書", author: "某" } });
    const zip = await JSZip.loadAsync(epub);
    const [first, second] = await Promise.all(["1", "2"].map((n) => zip.file(`OEBPS/Text/chapter_00${n}.xhtml`)!.async("string")));
    expect(first).toContain(`<span id="${/#(\w+)">見甲/.exec(first!)![1]!}"></span>甲`);
    expect(second).toContain(`<span id="${/#(\w+)">見丙/.exec(second!)![1]!}"></span>丙`);
    expect(second).toContain(`<span id="${/#(\w+)">見首/.exec(second!)![1]!}"></span>第二章`);
    expect(lost(report)).toBe("〈第二章〉見無");
  });

  it("keeps the place of a picture that cannot be read, and the note of a [gap]", async () => {
    const paragraphs: ParaSpec[] = [
      h1("第一章"),
      { runs: "", raw: to("map", "見地圖") },
      { runs: "", image: { png: new Uint8Array([1, 2, 3]) }, raw: mark("map") },
      { runs: "[gap]", footnotes: [{ afterRun: 0, text: "渡口的註" }] },
      { runs: "到了。" },
    ];
    const { epub } = await build({ docx: await makeDocx({ paragraphs }), meta: { title: "書", author: "某" } });
    const html = await (await JSZip.loadAsync(epub)).file("OEBPS/Text/chapter_001.xhtml")!.async("string");
    expect(html).toContain(`<div id="${/#(\w+)">見地圖/.exec(html)![1]!}"></div>`);
    expect(html).toContain("渡口的註");
    expect((await validateEpub(epub)).filter(({ level }) => level === "red")).toEqual([]);
  });

  it("leaves the bookmark of another document as it is when files are joined", async () => {
    const codes = [' HYPERLINK \\l "Map" "other.docx" ', ' HYPERLINK "other.docx" \\l "Map" '];
    const docx = await makeDocx({ paragraphs: [h1("第一章"), { runs: "", raw: codes.map((code) => field(code, "見別冊")).join("") + field(' HYPERLINK \\h \\l "Gone" ', "見無") }] });
    const xml = await (await JSZip.loadAsync(await mergeDocx([{ name: "1.docx", data: docx }]))).file("word/document.xml")!.async("string");
    const written = [...xml.matchAll(/<w:instrText[^>]*>([^<]*)/g)].map(([, code]) => code!.replaceAll("&quot;", '"'));
    expect(written.slice(0, 2)).toEqual(codes);
    expect(written[2]).toMatch(/^ HYPERLINK \\h \\l "_Merged\d+" $/);
  });

  it("leads into a note, and to a paragraph of note references alone", async () => {
    const paragraphs: ParaSpec[] = [
      h1("第一章"),
      { runs: "", raw: to("inside", "見註") + to("trailing", "見註末") + to("alone", "見註號") },
      { runs: "文", footnotes: [{ afterRun: 0, text: { raw: `<w:p>${run("序")}</w:p><w:p>${mark("inside")}</w:p><w:p>${run("渡口的註")}</w:p><w:p>${mark("trailing")}</w:p>` } }] },
      { runs: "", footnotes: [{ afterRun: 0, text: "燈塔的註" }], raw: mark("alone") },
      { runs: "到了。" },
    ];
    const { epub, report } = await build({ docx: await makeDocx({ paragraphs }), meta: { title: "書", author: "某" } });
    const html = await (await JSZip.loadAsync(epub)).file("OEBPS/Text/chapter_001.xhtml")!.async("string");
    expect(html).toContain(`<span id="${/#(\w+)">見註</.exec(html)![1]!}"></span>渡口的註`);
    expect(/#(\w+)">見註末/.exec(html)![1]).toBe(/#(\w+)">見註</.exec(html)![1]);
    expect(html).toMatch(new RegExp(`<p><span id="${/#(\w+)">見註號/.exec(html)![1]!}"></span><sup><small><a [^>]*id="back_note_2"`));
    expect(lost(report)).toBeUndefined();
    expect((await validateEpub(epub)).filter(({ level }) => level === "red")).toEqual([]);
  });

  it("leads each of several files joined to its own bookmarks, in a valid EPUB", async () => {
    const file = (n: string) => makeDocx({ paragraphs: [h1(`第${n}章`), { runs: "", raw: to("same", `往${n}`) }, { runs: `終點${n}`, raw: mark("same") }] });
    const docx = await mergeDocx([{ name: "1.docx", data: await file("一") }, { name: "2.docx", data: await file("二") }]);
    const { epub, conservation, report } = await build({ docx, meta: { title: "書", author: "某" } });
    const zip = await JSZip.loadAsync(epub);
    for (const [name, n] of [["chapter_001", "一"], ["chapter_002", "二"]]) {
      const html = await zip.file(`OEBPS/Text/${name}.xhtml`)!.async("string");
      const id = new RegExp(`href="#(\\w+)">往${n}`).exec(html)![1]!;
      expect(html).toContain(`<span id="${id}"></span>終點${n}`);
    }
    expect(conservation.ok).toBe(true);
    expect((await validateEpub(epub)).filter(({ level }) => level === "red")).toEqual([]);
    expect(lost(report)).toBeUndefined();
  });
});
