import { describe, expect, it } from "vitest";
import { analyze } from "../src/analyze.js";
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
        { runs: [{ text: "尾段隱藏", webHidden: true }], markVanish: true },
      ],
    });
    expect(result.paragraphs.map((p) => p.text)).toEqual(["序", "看得見"]);
    expect(result.report).toMatchObject([
      { level: "yellow", code: "hidden-text-removed", paragraph: 1, detail: "4 字：整段隱藏" },
      { level: "yellow", code: "hidden-text-removed", paragraph: 1, detail: "2 字：秘密" },
      { level: "yellow", code: "hidden-text-removed", paragraph: 1, detail: "4 字：尾段隱藏" },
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
});
