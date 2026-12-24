import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { analyze, build } from "../src/node.js";
import { makeDocx, type ParaSpec } from "./helpers/make-docx.js";

const TEXT = "雨下了整夜，屋簷的水一直滴到天亮才停。";
const char = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const code = (text: string) => `<w:r><w:instrText xml:space="preserve">${text}</w:instrText></w:r>`;
const entry = (text: string, page: number) =>
  `<w:hyperlink w:anchor="_a"><w:r><w:t>${text}</w:t></w:r><w:r><w:tab/></w:r>${char("begin")}${code("PAGEREF _a \\h")}${char("separate")}<w:r><w:t>${page}</w:t></w:r>${char("end")}</w:hyperlink>`;
const raw = (xml: string, more: Partial<ParaSpec> = {}): ParaSpec => ({ runs: "", raw: xml, ...more });
const toc = (instruction = "TOC \\o &quot;1-3&quot; \\h"): ParaSpec[] => [
  raw(char("begin") + code(instruction) + char("separate") + entry("渡口", 3)),
  raw(entry("燈塔", 12)),
  raw(char("end")),
];
const h1 = (runs: string): ParaSpec => ({ runs, style: "Heading1" });
const BOOK: ParaSpec[] = [h1("渡口"), { runs: TEXT }, h1("燈塔"), { runs: TEXT }];

/** The document with its paragraphs from `from` to `to` in the content control Word keeps a table of contents in. */
async function inControl(paragraphs: ParaSpec[], from: number, to: number): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(await makeDocx({ paragraphs }));
  const xml = await zip.file("word/document.xml")!.async("string");
  const parts = xml.split(/(?=<w:p[ >])/);
  parts[from + 1] = `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent>${parts[from + 1]}`;
  parts[to + 1] = parts[to + 1]!.replace("</w:p>", "</w:p></w:sdtContent></w:sdt>");
  zip.file("word/document.xml", parts.join(""));
  return zip.generateAsync({ type: "uint8array" });
}

async function check(docx: Uint8Array) {
  const result = await build({ docx, meta: { title: "書", author: "某" } });
  const epub = await JSZip.loadAsync(result.epub);
  const pages = await Promise.all(Object.keys(epub.files).filter((name) => /Text\/.*xhtml$/.test(name)).map((name) => epub.file(name)!.async("string")));
  return { ...result, text: pages.join("").replace(/<head>[^]*?<\/head>|<nav[^]*?<\/nav>|<[^>]+>/g, ""), item: result.report.find((i) => i.code === "word-contents-removed") };
}

describe("a table of contents Word made", () => {
  it("goes, with the line above it and nothing after it, and is reported", async () => {
    const { conservation, text, item, outline } = await check(await makeDocx({ paragraphs: [{ runs: "獻給渡口" }, { runs: "目錄" }, ...toc(), { runs: "序中的話" }, ...BOOK] }));
    expect(conservation).toMatchObject({ ok: true });
    expect(text).toContain("獻給渡口");
    expect(text).toContain("序中的話");
    expect(text).not.toMatch(/目錄|渡口\s*3|燈塔\s*12/);
    expect(outline.map(({ title }) => title)).toEqual(["渡口", "燈塔"]);
    expect(item).toMatchObject({ level: "green", detail: "目錄\n渡口 3\n燈塔 12" });
  });

  it("goes with its content control, whose lines may no longer be a field", async () => {
    const lines = [{ runs: "書中各章" }, { runs: "渡口 3" }, { runs: "燈塔 12" }];
    const { conservation, text, item } = await check(await inControl([{ runs: "獻詞" }, ...lines, ...BOOK], 1, 3));
    expect(conservation).toMatchObject({ ok: true });
    expect(text).toContain("獻詞");
    expect(text).not.toMatch(/書中各章|渡口 3/);
    expect(item!.detail).toBe("書中各章\n渡口 3\n燈塔 12");
  });

  it("keeps what shares a paragraph with it, and the page break in it", async () => {
    const lines = toc();
    lines[2] = raw(char("end") + "<w:r><w:t>同段的話</w:t></w:r>");
    lines[1] = { ...lines[1]!, pageBreakBefore: true };
    const docx = await makeDocx({ paragraphs: [...lines, ...BOOK] });
    const { paragraphs } = await analyze(docx);
    expect(paragraphs.slice(0, 2).map(({ text, pageBreakBefore }) => [text.trim(), pageBreakBefore])).toEqual([["", true], ["同段的話", false]]);
    expect((await check(docx)).text).toContain("同段的話");
  });

  it("goes with its title each time in a book of several, and leaves a break its style makes", async () => {
    const twice = await check(await makeDocx({ paragraphs: [h1("目錄"), ...toc(), ...BOOK, h1("Contents"), ...toc(), h1("歸舟"), { runs: TEXT }] }));
    expect(twice.outline.map(({ title }) => title)).toEqual(["渡口", "燈塔", "歸舟"]);
    expect(twice.conservation).toMatchObject({ ok: true });
    const [first, ...rest] = toc();
    const styled = await analyze(await makeDocx({
      styles: [{ id: "TocPage", name: "TocPage", pageBreakBefore: true }],
      paragraphs: [{ runs: "獻詞" }, { ...first!, style: "TocPage" }, ...rest, ...BOOK],
    }));
    expect(styled.paragraphs.slice(0, 2).map(({ text, pageBreakBefore }) => [text, pageBreakBefore])).toEqual([["獻詞", false], ["", true]]);
  });

  it("leaves a list of figures, an unfinished field, and other fields", async () => {
    const figures = await check(await makeDocx({ paragraphs: [...toc("TOC \\h \\c &quot;圖&quot;"), ...BOOK] }));
    expect(figures.item).toBeUndefined();
    expect(figures.text).toMatch(/燈塔\s*12/);
    const open = await check(await makeDocx({ paragraphs: [...toc().slice(0, 2), ...BOOK] }));
    expect(open.item).toBeUndefined();
    expect(open.text).toContain(TEXT);
  });
});

it("leaves out marks of direction, but in text that needs them", async () => {
  const { text, conservation, outline } = await check(await makeDocx({ paragraphs: [h1("\u200e渡口"), { runs: "\u200eJames 到了" }, { runs: "\u200fשלום\u200e" }, { runs: [{ text: "見 " }, { text: "\u200e12-3" }, { text: " שלום" }] }, { runs: "\u200e45 \u{1e900}" }] }));
  expect(outline[0]!.title).toBe("渡口");
  expect(text).toContain("James 到了");
  expect(text).not.toContain("\u200eJames");
  expect(text).toContain("\u200fשלום\u200e");
  expect(text).toContain("\u200e12-3");
  expect(text).toContain("\u200e45 \u{1e900}");
  expect(conservation).toMatchObject({ ok: true });
});

it("keeps a line 目錄 above a table of contents that only an unread branch has", async () => {
  const unread = `<w:r><mc:AlternateContent><mc:Choice Requires="wps"/><mc:Fallback><w:p><w:fldSimple w:instr="TOC \\o"><w:r><w:t>舊目錄</w:t></w:r></w:fldSimple></w:p></mc:Fallback></mc:AlternateContent></w:r>`;
  const { epub } = await build({ docx: await makeDocx({ paragraphs: [{ runs: "目錄" }, raw(unread), ...BOOK] }), meta: { title: "書", author: "某" } });
  const zip = await JSZip.loadAsync(epub);
  const pages = await Promise.all(Object.keys(zip.files).filter((name) => /Text\/chapter.*xhtml$/.test(name)).map((name) => zip.file(name)!.async("string")));
  expect(pages.join("")).toMatch(/<p[^>]*>目錄<\/p>/);
});

describe("a short line above that table, on a page of its own", () => {
  const BREAK = { runs: "", raw: '<w:r><w:br w:type="page"/></w:r>' };
  const run = async (paragraphs: ParaSpec[], dropContentsPages?: boolean) => {
    const result = await build({ docx: await makeDocx({ paragraphs }), meta: { title: "書", author: "某" }, options: { dropContentsPages } });
    const epub = await JSZip.loadAsync(result.epub);
    const names = Object.keys(epub.files).filter((name) => /Text\/chapter.*xhtml$/.test(name)).sort();
    const pages = await Promise.all(names.map(async (name) => (await epub.file(name)!.async("string")).replace(/<head>[^]*?<\/head>|<[^>]+>/g, "").trim()));
    return { ...result, pages, codes: result.report.map(({ code }) => code) };
  };
  const front = (...between: ParaSpec[]): ParaSpec[] => [{ runs: "書名" }, BREAK, { runs: "沿途各站" }, ...between, ...toc(), BREAK, ...BOOK];

  it.each<[string, ParaSpec[]]>([
    ["with the table", []],
    ["before the table's page", [BREAK]],
  ])("stays without a page of its own until the author lets it go, %s", async (_, between) => {
    const asked = await run(front(...between));
    expect(asked.pages[0]).toMatch(/^書名\s+沿途各站$/);
    expect(asked.pages).toHaveLength(3);
    expect(asked.contentsPages).toMatchObject([{ lines: ["沿途各站"], isTitleOnly: true }]);
    expect(asked.codes).toContain("contents-title-left");
    expect(asked.codes).not.toContain("contents-page-kept");
    expect(asked.conservation).toMatchObject({ ok: true });

    const gone = await run(front(...between), true);
    expect(gone.pages[0]).toBe("書名");
    expect(gone.pages).toHaveLength(3);
    expect(gone.pages.join("")).not.toContain("沿途各站");
    expect(gone.codes).toContain("contents-page-dropped");
    expect(gone.conservation).toMatchObject({ ok: true });
    expect((await run(front(...between), false)).codes).not.toContain("contents-title-left");
  });

  it.each<[string, ParaSpec[]]>([
    ["the first line of the book", [{ runs: "沿途各站" }, ...toc(), ...BOOK]],
    ["one of several lines", [{ runs: "書名" }, BREAK, { runs: "獻給渡口" }, { runs: "沿途各站" }, ...toc(), ...BOOK]],
    ["a sentence", [{ runs: "書名" }, BREAK, { runs: "獻給渡口的人。" }, ...toc(), ...BOOK]],
    ["the caption of a picture beside it", [{ runs: "書名" }, BREAK, { runs: "沿途各站", image: { png: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) } }, ...toc(), ...BOOK]],
    ["a line with a note", [{ runs: "書名" }, BREAK, { runs: "沿途各站", footnotes: [{ afterRun: 0, text: "按船期。" }] }, ...toc(), ...BOOK]],
    ["a chapter's title", [{ runs: "書名" }, BREAK, h1("沿途各站"), ...toc(), ...BOOK]],
  ])("is not %s", async (_, paragraphs) => {
    expect((await run(paragraphs)).contentsPages).toEqual([]);
  });
});
