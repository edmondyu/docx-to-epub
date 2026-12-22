import { describe, expect, it } from "vitest";
import { analyze } from "../../src/analyze.js";
import { buildChapters } from "../../src/build/chapters.js";
import { paragraphText, runsHtml } from "../../src/build/runs.js";
import { docxBlocks } from "../../src/conservation/blocks.js";
import { openDocx } from "../../src/docx/package.js";
import { writeEpub } from "../../src/epub/zip.js";
import { checkConservation } from "../../src/index.js";
import { load } from "../helpers/run-context.js";
import { makeDocx } from "../helpers/make-docx.js";

const ruby = (base: string, annotation: string): string =>
  "<w:r><w:ruby><w:rubyPr/>" +
  `<w:rt><w:r><w:t>${annotation}</w:t></w:r></w:rt>` +
  `<w:rubyBase><w:r><w:rPr><w:b/></w:rPr><w:t>${base}</w:t></w:r></w:rubyBase>` +
  "</w:ruby></w:r>";

describe("w:ruby", () => {
  it("emits ruby markup, the annotation after its base", async () => {
    const { ctx, paragraphs } = await load({ paragraphs: [{ runs: "甲", raw: ruby("字", "ㄗˋ") }] });
    expect(runsHtml(paragraphs[0]!, ctx)).toBe('甲<ruby><span class="bold">字</span><rt>ㄗˋ</rt></ruby>');
    expect(paragraphText(paragraphs[0]!)).toBe("甲字");
  });

  it("leaves the annotation out of analyze's paragraph text", async () => {
    const result = await analyze(await makeDocx({ paragraphs: [{ runs: "甲", raw: ruby("字", "ㄗˋ") }] }));
    expect(result.paragraphs[0]!.text).toBe("甲字");
  });

  it("leaves the annotation out of conservation on both sides", async () => {
    const docx = await makeDocx({
      paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "一段夠長的正文在這裡", raw: ruby("漢字", "かんじ") }],
    });
    expect((await docxBlocks(docx)).body.map((block) => block.n)).toEqual(["第一章", "一段夠長的正文在這裡漢字"]);
    const { chapters, images } = buildChapters(await openDocx(docx), { bookTitle: "書", splitLevel: 1, navLevel: 1 });
    const epub = await writeEpub({ meta: { title: "書", author: "某" }, chapters, images, houseAppendix: "" });
    const result = await checkConservation(docx, epub);
    expect(result.ledger).toEqual({ deleted: 0, added: 0 });
    expect(result.ok).toBe(true);
  });
});
