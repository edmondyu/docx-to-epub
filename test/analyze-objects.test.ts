import { describe, expect, it } from "vitest";
import { analyze } from "../src/analyze.js";
import { makeDocx, type DocSpec } from "./helpers/make-docx.js";

const run = async (spec: DocSpec) => analyze(await makeDocx(spec));
const items = async (spec: DocSpec, code: string) =>
  (await run(spec)).report.filter((item) => item.code === code);

const PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture";
const drawing = (uri: string, inner: string): string =>
  '<w:r><w:drawing><wp:inline><wp:extent cx="1" cy="1"/><wp:docPr id="9" name="x"/>' +
  `<a:graphic><a:graphicData uri="${uri}">${inner}</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
const chart = drawing(
  "http://schemas.openxmlformats.org/drawingml/2006/chart",
  '<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart"/>',
);
const smartArt = drawing("http://schemas.openxmlformats.org/drawingml/2006/diagram", "");
const picture = (blip: string): string =>
  drawing(PIC, `<pic:pic><pic:blipFill>${blip}</pic:blipFill></pic:pic>`);
const footnoteRef = '<w:p><w:r><w:footnoteRef/></w:r><w:r><w:t>註文</w:t></w:r></w:p>';

describe("analyze: objects the build cannot convert", () => {
  it("reports a chart and a SmartArt red, at their paragraphs", async () => {
    const found = await items(
      { paragraphs: [{ runs: "前文" }, { runs: "", raw: chart }, { runs: "", raw: smartArt }] },
      "object-unsupported",
    );
    expect(found).toEqual([
      expect.objectContaining({ level: "red", paragraph: 1, detail: "chart" }),
      expect.objectContaining({ level: "red", paragraph: 2, detail: "SmartArt" }),
    ]);
  });

  it("leaves an embedded picture alone", async () => {
    const found = await items({ paragraphs: [{ runs: "", raw: picture('<a:blip r:embed="rId1"/>') }] }, "object-unsupported");
    expect(found).toEqual([]);
  });

  it("reports linked pictures, DrawingML and VML", async () => {
    const found = await items(
      {
        paragraphs: [
          { runs: "", raw: picture('<a:blip r:link="rIdLink"/>') },
          { runs: "", raw: '<w:r><w:pict><v:shape><v:imagedata o:relid="rId9"/></v:shape></w:pict></w:r>' },
        ],
      },
      "object-unsupported",
    );
    expect(found.map((item) => [item.paragraph, item.detail])).toEqual([
      [0, "linked-picture"],
      [1, "linked-picture"],
    ]);
  });

  it("reports an altChunk at the paragraph after it", async () => {
    const found = await items(
      { paragraphs: [{ runs: "甲" }, { raw: '<w:altChunk r:id="rIdAlt"/>' }, { runs: "乙" }] },
      "object-unsupported",
    );
    expect(found).toEqual([expect.objectContaining({ level: "red", paragraph: 1, detail: "altChunk" })]);
  });

  it("skips the fallback copy of alternate content", async () => {
    const raw =
      "<w:r><mc:AlternateContent>" +
      `<mc:Choice Requires="wps">${picture('<a:blip r:embed="rId1"/>').slice(5, -6)}</mc:Choice>` +
      `<mc:Fallback>${chart.slice(5, -6)}</mc:Fallback>` +
      "</mc:AlternateContent></w:r>";
    expect(await items({ paragraphs: [{ runs: "", raw }] }, "object-unsupported")).toEqual([]);
  });

  it("reports a table and a picture inside a footnote, at the referencing paragraph", async () => {
    const table = '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>格</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
    const found = await items(
      {
        paragraphs: [
          { runs: "前文" },
          { runs: [{ text: "甲" }], footnotes: [{ afterRun: 0, text: { raw: footnoteRef + table } }] },
          {
            runs: [{ text: "乙" }],
            footnotes: [{ afterRun: 0, text: { raw: `<w:p>${picture('<a:blip r:embed="rId1"/>')}</w:p>` } }],
          },
        ],
      },
      "object-unsupported",
    );
    expect(found.map((item) => [item.level, item.paragraph, item.detail])).toEqual([
      ["red", 1, "footnote-table"],
      ["red", 2, "footnote-picture"],
    ]);
  });
});

describe("analyze: legacy WordArt and tracked deletions", () => {
  it("reports VML WordArt, whose text sits in an attribute", async () => {
    const raw =
      '<w:r><w:pict><v:shape><v:textpath string="藝術字"/></v:shape></w:pict></w:r>';
    const found = await items({ paragraphs: [{ runs: "", raw }] }, "object-unsupported");
    expect(found).toEqual([expect.objectContaining({ level: "red", paragraph: 0, detail: "WordArt" })]);
  });

  it("leaves a VML horizontal rule alone", async () => {
    const raw = '<w:r><w:pict><v:rect o:hr="t" o:hrstd="t"/></w:pict></w:r>';
    expect(await items({ paragraphs: [{ runs: "", raw }] }, "object-unsupported")).toEqual([]);
  });

  it("ignores an equation, symbol, chart or endnote reference in a tracked deletion", async () => {
    const deleted = (inner: string): string => `<w:del w:id="1" w:author="a">${inner}</w:del>`;
    const result = await run({
      endnotes: ["尾註"],
      paragraphs: [
        { runs: "甲", raw: deleted("<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>") },
        { runs: "乙", raw: deleted('<w:r><w:sym w:font="Wingdings" w:char="F04A"/></w:r>') },
        { runs: "丙", raw: `<w:moveFrom w:id="2" w:author="a">${chart}</w:moveFrom>` },
        { runs: "丁", raw: deleted('<w:r><w:endnoteReference w:id="1"/></w:r>') },
      ],
    });
    const codes = result.report.map((item) => item.code);
    for (const code of ["equation-present", "symbol-font-char", "object-unsupported", "endnotes-present"]) {
      expect(codes).not.toContain(code);
    }
  });
});

describe("analyze: endnotes, equations and symbols", () => {
  const endnoteRef = (id: number): string => `<w:r><w:endnoteReference w:id="${id}"/></w:r>`;

  it("reports referenced endnotes red", async () => {
    const found = await items(
      { paragraphs: [{ runs: "甲" }, { runs: "乙", raw: endnoteRef(1) }], endnotes: ["尾註"] },
      "endnotes-present",
    );
    expect(found).toEqual([expect.objectContaining({ level: "red", paragraph: 1 })]);
  });

  it("ignores the separator endnotes Word always writes", async () => {
    const found = await items({ paragraphs: [{ runs: "甲", raw: endnoteRef(0) }], endnotes: [] }, "endnotes-present");
    expect(found).toEqual([]);
  });

  it("reports an equation red", async () => {
    const raw = "<m:oMathPara><m:oMath><m:r><m:t>x</m:t></m:r></m:oMath></m:oMathPara>";
    const found = await items({ paragraphs: [{ runs: "甲" }, { runs: "公式", raw }] }, "equation-present");
    expect(found).toEqual([expect.objectContaining({ level: "red", paragraph: 1 })]);
  });

  it("reports a symbol-font character that is not output yellow, naming font and code", async () => {
    const raw = '<w:r><w:sym w:font="Wingdings" w:char="F04A"/></w:r>';
    const found = await items({ paragraphs: [{ runs: "甲", raw }] }, "symbol-dropped");
    expect(found).toEqual([expect.objectContaining({ level: "yellow", paragraph: 0, detail: "Wingdings F04A" })]);
    expect(found[0]!.message).toContain("不會輸出");
  });

  it("tells a symbol that is output from one that is not", async () => {
    const sym = (char: string) => `<w:r><w:sym w:font="Segoe UI Symbol" w:char="${char}"/></w:r>`;
    const spec = { paragraphs: [{ runs: "甲", raw: sym("2605") + sym("F04A") }] };
    // Codes of their own, as a report keeps one item of a code for each paragraph.
    expect((await items(spec, "symbol-dropped")).map(({ detail }) => detail)).toEqual(["Segoe UI Symbol F04A"]);
    expect((await items(spec, "symbol-font-char")).map(({ detail }) => detail)).toEqual(["Segoe UI Symbol 2605"]);
  });
});
