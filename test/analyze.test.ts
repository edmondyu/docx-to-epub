import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { analyze } from "../src/analyze.js";
import { bodyParagraphs } from "../src/docx/body.js";
import { stripHidden } from "../src/docx/hidden.js";
import { openDocx } from "../src/docx/package.js";
import { unwrapSdt } from "../src/docx/sdt.js";
import { StyleResolver } from "../src/docx/styles.js";
import { wChild } from "../src/docx/xml.js";
import { hasRed } from "../src/report.js";
import { makeDocx, type DocSpec, type ParaSpec } from "./helpers/make-docx.js";

const run = async (spec: DocSpec) => analyze(await makeDocx(spec));
const heading = (text: string): ParaSpec => ({ runs: text, style: "Heading1" });
const fakeTitle = (text: string): ParaSpec => ({
  runs: [{ text, bold: true }],
  align: "center",
  pageBreakBefore: true,
});
const codes = (result: Awaited<ReturnType<typeof analyze>>) => result.report.map((item) => item.code);

describe("analyze", () => {
  it("lists paragraphs and outlines headings", async () => {
    const result = await run({
      paragraphs: [heading("第一章"), { runs: "內文" }, heading("第二章")],
    });
    expect(result.outline).toEqual([
      { index: 0, level: 1, text: "第一章" },
      { index: 2, level: 1, text: "第二章" },
    ]);
    expect(result.paragraphs[1]).toEqual({
      index: 1,
      text: "內文",
      styleId: "",
      styleName: "Normal",
      headingLevel: 0,
      fontSizePt: null,
      bold: false,
      centered: false,
      pageBreakBefore: false,
      inTable: false,
      hasImage: false,
    });
    expect(result.headingsConsistent).toBe(true);
    expect(result.report).toEqual([]);
    expect(hasRed(result.report)).toBe(false);
  });

  it("reads tabs and line breaks, but not page breaks", async () => {
    const result = await run({ paragraphs: [{ runs: "甲\t乙\n丙", pageBreakBefore: true }] });
    expect(result.paragraphs[0]).toMatchObject({ text: "甲\t乙\n丙", pageBreakBefore: true });
  });

  it("resolves size, bold, centring and page break through styles", async () => {
    const result = await run({
      docDefaultsSizePt: 11,
      styles: [
        { id: "Big", name: "Big", align: "center", pageBreakBefore: true, bold: true, sizePt: 20 },
        { id: "Child", name: "Child", basedOn: "Big" },
        { id: "Small", name: "Small", type: "character", sizePt: 8 },
      ],
      paragraphs: [
        { runs: [{ text: " " }, { text: "大" }], style: "Child" },
        { runs: [{ text: "小", style: "Small" }, { text: "粗", bold: true }] },
        { runs: [{ text: "大", sizePt: 14 }], style: "Child", breakBeforeProp: false },
        { runs: "" },
      ],
    });
    expect(result.paragraphs).toMatchObject([
      { styleName: "Child", fontSizePt: 20, bold: true, centered: true, pageBreakBefore: true },
      { fontSizePt: 8, bold: false, centered: false, pageBreakBefore: false },
      { fontSizePt: 14, pageBreakBefore: false },
      { fontSizePt: null, bold: false },
    ]);
  });

  it("flags images", async () => {
    const result = await run({ paragraphs: [{ runs: "", image: { png: new Uint8Array([1]) } }] });
    expect(result.paragraphs[0]?.hasImage).toBe(true);
  });

  it("flags bold centred page titles that miss a heading style", async () => {
    const result = await run({
      paragraphs: [heading("序"), { runs: "內文" }, fakeTitle("第一章"), { runs: "內文" }],
    });
    expect(result.headingsConsistent).toBe(false);
    expect(result.report).toMatchObject([
      { level: "yellow", code: "headings-inconsistent", paragraph: 2 },
    ]);
  });

  it("is inconsistent without any Heading 1", async () => {
    const result = await run({ paragraphs: [fakeTitle("第一章"), fakeTitle("第二章")] });
    expect(result.headingsConsistent).toBe(false);
    expect(codes(result)).toEqual(["headings-inconsistent"]);
  });

  it("takes several Heading 2s without a Heading 1 as chapters, but not one", async () => {
    const section = { runs: "渡口", style: "Heading2" };
    const styles = [{ id: "Heading2", name: "heading 2" }];
    const blank = { runs: "", style: "Heading2" };
    expect((await run({ paragraphs: [section, { runs: "內文" }, section], styles })).headingsConsistent).toBe(true);
    expect((await run({ paragraphs: [section, { runs: "內文" }, blank], styles })).headingsConsistent).toBe(false);
  });

  it("is inconsistent when a lone Heading 1 leaves the numbered chapters unstyled", async () => {
    const chapters = Array.from({ length: 5 }, (_, i) => [{ runs: `渡口紀事──第${i + 1}章──題${i + 1}` }, { runs: "內文" }]);
    const result = await run({ paragraphs: [{ runs: "第一集", style: "Heading1" }, ...chapters.flat()] });
    expect(result.headingsConsistent).toBe(false);
    const item = result.report.find(({ code }) => code === "headings-inconsistent");
    expect(item).toMatchObject({ paragraph: 1, detail: expect.stringMatching(/^有 5 段寫法像章名，但沒有標題樣式：\n〈第一集〉「渡口紀事──第1章──題1」\n/) as string });
  });

  it("is inconsistent when chapters under styled volumes are unstyled", async () => {
    const chapters = [1, 2, 3, 4].flatMap((n) => [{ runs: `第${n}章 題${n}` }, { runs: "內文" }]);
    const volume = (runs: string) => ({ runs, style: "Heading1" });
    const result = await run({ paragraphs: [volume("第一部"), ...chapters.slice(0, 4), volume("第二部"), ...chapters.slice(4)] });
    expect(result.headingsConsistent).toBe(false);
  });

  it("is inconsistent when a long text has almost no heading", async () => {
    const long = Array.from({ length: 40 }, () => ({ runs: "雨下了整夜。".repeat(150) }));
    const title = { runs: "渡口", style: "Heading1" };
    expect((await run({ paragraphs: [title, ...long] })).headingsConsistent).toBe(false);
    expect((await run({ paragraphs: [title, ...long, title, title] })).headingsConsistent).toBe(true);
  });

  it("counts a title after a break-only paragraph as starting a page", async () => {
    const title = { ...fakeTitle("第一章"), pageBreakBefore: false };
    const result = await run({
      paragraphs: [heading("序"), { runs: "", pageBreakBefore: true }, title],
    });
    expect(result.headingsConsistent).toBe(false);
  });

  it("ignores bold centred lines that are long or start no page", async () => {
    const result = await run({
      paragraphs: [
        heading("序"),
        { ...fakeTitle("第一章"), pageBreakBefore: false },
        fakeTitle("長".repeat(41)),
      ],
    });
    expect(result.headingsConsistent).toBe(true);
  });

  it("reports hidden text against the surviving paragraphs", async () => {
    const result = await run({
      paragraphs: [
        heading("序"),
        { runs: [{ text: "整段隱藏", vanish: true }], markVanish: true },
        { runs: [{ text: "看得見" }, { text: "秘密", vanish: true }] },
        { runs: [{ text: "尾段隱藏", vanish: true }], markVanish: true },
      ],
    });
    expect(result.paragraphs.map((p) => p.text)).toEqual(["序", "看得見"]);
    expect(result.report).toMatchObject([
      { level: "yellow", code: "hidden-text-removed", paragraph: 1, detail: "4 字：整段隱藏" },
      { level: "yellow", code: "hidden-text-removed", paragraph: 1, detail: "2 字：秘密" },
      { level: "yellow", code: "hidden-text-removed", paragraph: 1, detail: "4 字：尾段隱藏" },
    ]);
  });

  it("sums up web-hidden text, as left by a table of contents, in one item", async () => {
    const page = (text: string): ParaSpec => ({ runs: [{ text: "目" }, { text, webHidden: true }] });
    const result = await run({
      paragraphs: [
        heading("序"),
        page("1"),
        page("12"),
        { runs: "內文", footnotes: [{ afterRun: 0, text: [{ text: "123", webHidden: true }] }] },
      ],
    });
    expect(result.report).toEqual([
      {
        level: "yellow",
        code: "hidden-toc-page-numbers-removed",
        message: expect.any(String),
        detail: "3 處，共 6 字",
      },
    ]);
  });

  it("reports hidden footnote text against the referring paragraph", async () => {
    const result = await run({
      paragraphs: [
        heading("序"),
        {
          runs: "內文",
          footnotes: [{ afterRun: 0, text: [{ text: "註" }, { text: "秘密", vanish: true }] }],
        },
      ],
    });
    expect(result.report).toMatchObject([
      { code: "hidden-text-removed", paragraph: 1, detail: "腳註 2 字：秘密" },
    ]);
  });

  it("keeps and reports a visible paragraph with a hidden mark", async () => {
    const result = await run({ paragraphs: [heading("序"), { runs: "保留", markVanish: true }] });
    expect(result.paragraphs[1]?.text).toBe("保留");
    expect(result.report).toMatchObject([
      { level: "yellow", code: "hidden-paragraph-mark-kept", paragraph: 1 },
    ]);
  });

  it("exports the enumeration behind ParaInfo.index", async () => {
    const data = await makeDocx({
      paragraphs: [heading("序"), { table: [["甲", "乙"]], sdt: true }, { runs: "尾" }],
    });
    const pkg = await openDocx(data);
    const body = wChild(pkg.document.documentElement, "body")!;
    unwrapSdt(body);
    stripHidden(body, new StyleResolver(pkg.styles));
    expect(bodyParagraphs(body)).toHaveLength((await analyze(data)).paragraphs.length);
  });

  it("reports each table once and counts its paragraphs", async () => {
    const result = await run({
      paragraphs: [heading("序"), { table: [["甲", "乙"]], sdt: true }, { runs: "尾" }],
    });
    expect(result.paragraphs.map((p) => [p.index, p.text, p.inTable])).toEqual([
      [0, "序", false],
      [1, "甲", true],
      [2, "乙", true],
      [3, "尾", false],
    ]);
    expect(result.report).toMatchObject([{ level: "red", code: "table-present", paragraph: 1 }]);
    expect(hasRed(result.report)).toBe(true);
  });
  it("does not report a text box a tracked change removed", async () => {
    const box = "<w:pict><v:textbox><w:txbxContent><w:p><w:r><w:t>框</w:t></w:r></w:p></w:txbxContent></v:textbox></w:pict>";
    const result = await run({
      paragraphs: [
        heading("第一章"),
        { runs: "段落。", raw: `<w:del w:id="1" w:author="a"><w:r>${box}</w:r></w:del>` },
        { runs: "段落。", raw: `<w:moveFrom w:id="2" w:author="a"><w:r>${box}</w:r></w:moveFrom>` },
      ],
    });
    expect(codes(result)).not.toContain("textbox-present");
  });

  it("reports each text box once, against its anchoring paragraph", async () => {
    const docx = await makeDocx({
      paragraphs: [heading("第一章"), { runs: "前一段。" }, { runs: "錨定兩個文字框的段落。" }],
    });
    const zip = await JSZip.loadAsync(docx);
    const box = (text: string) =>
      `<w:txbxContent><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:txbxContent>`;
    // One box as Word writes it, its VML fallback a copy of the same box, and a second plain VML box.
    const boxes =
      '<w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
      `<mc:Choice Requires="wps"><w:drawing><wps:txbx xmlns:wps="urn:wps">${box("框一")}</wps:txbx></w:drawing></mc:Choice>` +
      `<mc:Fallback><w:pict><v:textbox xmlns:v="urn:schemas-microsoft-com:vml">${box("框一")}</v:textbox></w:pict></mc:Fallback>` +
      "</mc:AlternateContent></w:r>" +
      `<w:r><w:pict><v:textbox xmlns:v="urn:schemas-microsoft-com:vml">${box("框二")}</v:textbox></w:pict></w:r>`;
    const xml = (await zip.file("word/document.xml")!.async("string")).replace(
      "錨定兩個文字框的段落。</w:t></w:r>",
      `錨定兩個文字框的段落。</w:t></w:r>${boxes}`,
    );
    zip.file("word/document.xml", xml);
    const result = await analyze(await zip.generateAsync({ type: "uint8array" }));
    const items = result.report.filter((item) => item.code === "textbox-present");
    expect(items).toEqual([
      expect.objectContaining({ level: "red", paragraph: 2 }),
      expect.objectContaining({ level: "red", paragraph: 2 }),
    ]);
    expect(items[0]!.message).toBe("Word 內有文字方塊，第一版不支援，請改用代製服務");
  });
});
