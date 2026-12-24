import { describe, expect, it } from "vitest";
import { buildBook } from "../helpers/book.js";
import type { DocSpec, ParaSpec } from "../helpers/make-docx.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const BREAK = '<w:r><w:br w:type="page"/></w:r>';
const h1 = (runs: string, more: Partial<ParaSpec> = {}): ParaSpec => ({ runs, style: "Heading1", ...more });
const picture = (raw = ""): ParaSpec => ({ runs: "", image: { png: PNG }, raw });
const section = (type?: string) => ({ raw: `<w:p><w:pPr><w:sectPr>${type ? `<w:type w:val="${type}"/>` : ""}</w:sectPr></w:pPr></w:p>` });

/** The first picture of the document again. */
const DRAWING = '<w:r><w:drawing><wp:inline><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rIdImage1"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
const CHANGED = `<w:p><w:pPr><w:sectPr><w:sectPrChange w:id="9" w:author="x"><w:sectPr><w:type w:val="continuous"/></w:sectPr></w:sectPrChange></w:sectPr></w:pPr>${DRAWING}</w:p>`;

/** Which chapters have a picture, and whether one was moved to the chapter after it. */
async function places(...between: DocSpec["paragraphs"]) {
  const { chapters, review } = await buildBook({
    styles: [
      { id: "Heading1", name: "heading 1", outlineLvl: 0 },
      { id: "Paged", name: "Paged", basedOn: "Heading1", outlineLvl: 0, pageBreakBefore: true },
    ],
    paragraphs: [h1("渡口"), { runs: "正文" }, ...between, { runs: "正文" }],
  });
  return [chapters.filter(({ html }) => html.includes("<img")).map(({ title }) => title).join(), review.some(({ code }) => code === "picture-before-title")];
}

describe("a picture at the end of a chapter", () => {
  it.each<[string, DocSpec["paragraphs"]]>([
    ["a break after it in its paragraph", [picture(BREAK), h1("燈塔")]],
    ["a break in a paragraph of its own", [picture(), { runs: "", raw: BREAK }, h1("燈塔")]],
    ["a break that opens the title", [picture(), h1("燈塔", { pageBreakBefore: true })]],
    ["a title set to start a page", [picture(), h1("燈塔", { breakBeforeProp: true })]],
    ["a title whose style starts a page", [picture(), { runs: "燈塔", style: "Paged" }]],
    ["a section that ends after it", [picture(), section(), h1("燈塔")]],
    ["a break after its marker", [{ runs: "[newpage]", image: { png: PNG }, raw: BREAK }, h1("燈塔")]],
    ["a section that was continuous before a tracked change", [picture(), { runs: "正文" }, { raw: CHANGED }, h1("燈塔")]],
    ["two pictures and a break", [picture(), picture(BREAK), h1("燈塔")]],
  ])("stays there, by %s", async (_, between) => expect(await places(...between)).toEqual(["渡口", false]));

  it("still opens the next chapter without a break, and says so", async () => {
    expect(await places(picture(), h1("燈塔"))).toEqual(["燈塔", true]);
    expect(await places(picture('<w:r><w:lastRenderedPageBreak/></w:r>'), h1("燈塔"))).toEqual(["燈塔", true]);
    expect(await places(picture(BREAK), picture(), h1("燈塔"))).toEqual(["渡口,燈塔", true]);
  });

  it("goes on alone when a break stands between two in a paragraph", async () => {
    expect(await places({ runs: "", image: { png: PNG, first: true }, raw: `${BREAK}${DRAWING}` }, h1("燈塔"))).toEqual(["渡口,燈塔", true]);
  });

  it("stays in a chapter split at Heading 2", async () => {
    const h2 = (runs: string): ParaSpec => ({ runs, style: "Heading2" });
    const { chapters } = await buildBook([h2("渡口"), { runs: "正文" }, picture(BREAK), h2("燈塔"), { runs: "正文" }], { splitLevel: 2 });
    expect(chapters.map(({ title, html }) => [title, html.includes("<img")])).toEqual([["渡口", true], ["燈塔", false]]);
  });

  it("goes with the first chapter when it opens the book, break or not", async () => {
    const { chapters, review } = await buildBook([picture(BREAK), h1("渡口"), { runs: "正文" }]);
    expect(chapters.find(({ html }) => html.includes("<img"))!.title).toBe("渡口");
    expect(review.map(({ code }) => code)).not.toContain("picture-before-title");
  });
});
