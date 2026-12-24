import { describe, expect, it } from "vitest";
import { analyze } from "../src/analyze.js";
import { makeDocx, type DocSpec } from "./helpers/make-docx.js";

const dropped = async (spec: DocSpec) =>
  (await analyze(await makeDocx(spec))).report.filter((item) => item.code === "numbering-label-dropped");

describe("analyze: automatic numbering the EPUB does not show", () => {
  it("reports a heading numbered directly", async () => {
    const found = await dropped({
      numbering: [{ numId: 1, fmt: "decimal" }],
      paragraphs: [{ runs: "前言" }, { runs: "開始", style: "Heading1", list: { numId: 1, ilvl: 0 } }],
    });
    expect(found).toEqual([expect.objectContaining({ level: "yellow", paragraph: 1 })]);
  });

  it("leaves out a heading whose numbering shows nothing, as LibreOffice writes", async () => {
    const found = await dropped({
      numbering: [{ numId: 1, fmt: "none", lvlText: "" }],
      styles: [{ id: "Heading1", name: "heading 1", numId: 1 }],
      paragraphs: [{ runs: "開始", style: "Heading1" }],
    });
    expect(found).toEqual([]);
  });

  it("reports a heading numbered through its style chain", async () => {
    const found = await dropped({
      numbering: [{ numId: 3, fmt: "chineseCounting", lvlText: "第%1章" }],
      styles: [
        { id: "NumberedBase", name: "Numbered Base", numId: 3 },
        { id: "ChapterTitle", name: "Chapter Title", basedOn: "NumberedBase", outlineLvl: 0 },
      ],
      paragraphs: [{ runs: "開始", style: "ChapterTitle" }],
    });
    expect(found).toEqual([expect.objectContaining({ paragraph: 0 })]);
    expect(found[0]!.detail).not.toContain("第");
  });

  it.each([
    ["lowerRoman", "%1."],
    ["decimal", "(%1)"],
    ["decimal", "%1.%2."],
  ])("reports a list level of %s %s", async (fmt, lvlText) => {
    const found = await dropped({
      numbering: [{ numId: 2, fmt, lvlText }],
      paragraphs: [
        { runs: "甲", list: { numId: 2, ilvl: 0 } },
        { runs: "乙", list: { numId: 2, ilvl: 0 } },
      ],
    });
    expect(found).toEqual([expect.objectContaining({ level: "yellow", paragraph: 0 })]);
    expect(found[0]!.detail).toContain(fmt);
  });

  it.each([
    ["decimal", "%1."],
    ["bullet", "•"],
  ])("leaves a %s %s list alone", async (fmt, lvlText) => {
    const found = await dropped({
      numbering: [{ numId: 2, fmt, lvlText }],
      paragraphs: [{ runs: "甲", list: { numId: 2, ilvl: 0 } }],
    });
    expect(found).toEqual([]);
  });

  it("reports a list numbered through its paragraph style", async () => {
    const found = await dropped({
      numbering: [{ numId: 4, fmt: "upperLetter" }],
      styles: [{ id: "Lettered", name: "Lettered", numId: 4 }],
      paragraphs: [{ runs: "甲", style: "Lettered" }],
    });
    expect(found).toEqual([expect.objectContaining({ paragraph: 0 })]);
  });
});
