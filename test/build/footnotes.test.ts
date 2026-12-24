import { describe, expect, it } from "vitest";
import { buildChapters } from "../../src/build/chapters.js";
import { footnoteDiv } from "../../src/build/footnotes.js";
import { openDocx } from "../../src/docx/package.js";
import { checkConservation } from "../../src/index.js";
import { buildBook, epubOf } from "../helpers/book.js";
import { makeDocx, type ParaSpec } from "../helpers/make-docx.js";

const chapters = (paragraphs: ParaSpec[]) => buildBook(paragraphs);

const noteref = (n: number): string =>
  `<sup><small><a epub:type="noteref" class="noteref" href="#note_${n}" id="back_note_${n}" role="doc-noteref" title="${n}">${n}</a></small></sup>`;

describe("footnoteDiv", () => {
  it("puts the backlink number at the head of the first paragraph", () => {
    expect(footnoteDiv(3, ["甲", "乙"])).toBe(
      '<div class="footnote" epub:type="footnote" id="note_3">' +
        '<p class="word-wrap-break-word"><a href="#back_note_3" title="返回">3</a> 甲</p>' +
        '<p class="word-wrap-break-word">乙</p></div>',
    );
  });
});

describe("footnotes in chapters", () => {
  it("numbers notes across the book and lists each at the end of its chapter", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文一", footnotes: [{ afterRun: 0, text: "註一" }] },
      { runs: "第二章", style: "Heading1" },
      { runs: "正文二", footnotes: [{ afterRun: 0, text: "註二" }] },
    ]);
    expect(result.footnoteCount).toBe(2);
    const [one, two] = result.chapters;
    expect(one!.html).toBe(
      `<h1>第一章</h1>\n<p>正文一${noteref(1)}</p>\n` +
        '<div class="endnoteline"></div>\n<div class="endnote">\n' +
        '<div class="footnote" epub:type="footnote" id="note_1">' +
        '<p class="word-wrap-break-word"><a href="#back_note_1" title="返回">1</a> 註一</p></div>\n</div>',
    );
    expect(two!.html).toContain(`<p>正文二${noteref(2)}</p>`);
    expect(two!.html).toContain('id="note_2"');
    expect(two!.html).not.toContain('id="note_1"');
  });

  it("gives each reference to one note its own id, the note linking back to the first", async () => {
    const pkg = await openDocx(
      await makeDocx({
        paragraphs: [
          { runs: "第一章", style: "Heading1" },
          { runs: "正文", footnotes: [{ afterRun: 0, text: "註" }] },
        ],
      }),
    );
    // A second reference to note 1, as Word makes with a cross-reference.
    const body = pkg.document.getElementsByTagNameNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "p")[1]!;
    const runs = body.getElementsByTagNameNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "r");
    body.appendChild(runs[runs.length - 1]!.cloneNode(true));
    const result = buildChapters(pkg, { bookTitle: "測試書", splitLevel: 1, navLevel: 1 });
    const html = result.chapters[0]!.html;
    expect(result.footnoteCount).toBe(1);
    expect(html.match(/id="back_note_1"/g)).toHaveLength(1);
    expect(html.match(/id="back_note_1_2"/g)).toHaveLength(1);
    expect(html.match(/href="#note_1"/g)).toHaveLength(2);
    expect(html.match(/id="note_1"/g)).toHaveLength(1);
    expect(html).toContain('<a href="#back_note_1" title="返回">1</a>');
  });

  it("lists a note referenced from two chapters once, linking across files", async () => {
    // A second reference to note 1, as Word makes with a cross-reference.
    const again = '<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="1"/></w:r>';
    const docx = await makeDocx({
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: "正文一", footnotes: [{ afterRun: 0, text: "同一個註" }] },
        { runs: "第二章", style: "Heading1" },
        { runs: "正文二", raw: again },
      ],
    });
    const result = buildChapters(await openDocx(docx), { bookTitle: "測試書", splitLevel: 1, navLevel: 1 });
    const [one, two] = result.chapters;
    expect(one!.html).toContain('id="note_1"');
    expect(two!.html).not.toContain('id="note_1"');
    expect(two!.html).toContain('href="chapter_001.xhtml#note_1" id="back_note_1_2"');
    expect(two!.html).not.toContain("endnote");
    expect(await checkConservation(docx, await epubOf(docx))).toMatchObject({ ok: true });
  });

  it("keeps the emphasis of note text", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文", footnotes: [{ afterRun: 0, text: [{ text: "重點", bold: true }, { text: "在此" }] }] },
    ]);
    expect(result.chapters[0]!.html).toContain('</a> <span class="bold">重點</span>在此</p>');
  });

  it("keeps a paragraph holding only a note reference, and reports it", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "", footnotes: [{ afterRun: 0, text: "孤註" }] },
      { runs: "正文", footnotes: [{ afterRun: 0, text: "註" }] },
    ]);
    expect(result.footnoteCount).toBe(2);
    const html = result.chapters[0]!.html;
    expect(html).toContain(`<h1>第一章</h1>\n<p>${noteref(1)}</p>\n<p>正文${noteref(2)}</p>`);
    expect(html).toContain("孤註");
    expect(result.review).toContainEqual(
      expect.objectContaining({ level: "yellow", code: "footnote-only-paragraph", paragraph: 1 }),
    );
  });

  it("lists the note of an image caption with the chapter its plate rides onto", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "[cap] 圖說", image: { png: new Uint8Array([1, 2]) }, footnotes: [{ afterRun: 0, text: "圖註" }] },
      { runs: "第二章", style: "Heading1" },
    ]);
    const [one, two] = result.chapters;
    expect(one!.html).not.toContain("note_1");
    expect(two!.html).toContain(`<p class="caption">圖說${noteref(1)}</p>`);
    expect(two!.html).toContain('id="note_1"');
  });

  it("keeps the note of a picture whose paragraph has no text", async () => {
    const docx = await makeDocx({
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: "", image: { png: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) }, footnotes: [{ afterRun: 0, text: "圖片來源的註" }] },
        { runs: "正文" },
      ],
    });
    const result = buildChapters(await openDocx(docx), { bookTitle: "測試書", splitLevel: 1, navLevel: 1 });
    const html = result.chapters[0]!.html;
    expect(html).toContain(`<p>${noteref(1)}</p>`);
    expect(html).toContain("圖片來源的註");
    expect(await checkConservation(docx, await epubOf(docx))).toMatchObject({ ok: true });
  });

  it("keeps the note of a block marker line", async () => {
    const docx = await makeDocx({
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: "[quote]", footnotes: [{ afterRun: 0, text: "引文出處的註" }] },
        { runs: "引文" },
        { runs: "[/quote]" },
      ],
    });
    const result = buildChapters(await openDocx(docx), { bookTitle: "測試書", splitLevel: 1, navLevel: 1 });
    expect(result.chapters[0]!.html).toContain(`<div class="quote">\n<p>${noteref(1)}</p>\n<p>引文</p>`);
    expect(await checkConservation(docx, await epubOf(docx))).toMatchObject({ ok: true });
  });

  it("lists the note of a [kicker] line with the chapter it rides onto", async () => {
    const result = await chapters([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文" },
      { runs: "[kicker]" },
      { runs: "日期", footnotes: [{ afterRun: 0, text: "日期註" }] },
      { runs: "第二章", style: "Heading1" },
    ]);
    const [one, two] = result.chapters;
    expect(one!.html).not.toContain("note_1");
    expect(two!.html).toContain(noteref(1));
    expect(two!.html).toContain('id="note_1"');
  });
});
