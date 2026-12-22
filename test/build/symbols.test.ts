import { describe, expect, it } from "vitest";
import { buildChapters } from "../../src/build/chapters.js";
import { paragraphText, runsHtml } from "../../src/build/runs.js";
import { openDocx } from "../../src/docx/package.js";
import { writeEpub } from "../../src/epub/zip.js";
import { checkConservation } from "../../src/index.js";
import { load } from "../helpers/run-context.js";
import { makeDocx } from "../helpers/make-docx.js";

const sym = (font: string, char: string): string => `<w:r><w:sym w:font="${font}" w:char="${char}"/></w:r>`;

async function paragraph(raw: string) {
  const { ctx, paragraphs } = await load({ paragraphs: [{ runs: "甲", raw }] });
  return { html: runsHtml(paragraphs[0]!, ctx), text: paragraphText(paragraphs[0]!) };
}

async function conservation(raw: string) {
  const docx = await makeDocx({ paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "一段夠長的正文在這裡", raw }] });
  const { chapters, images } = buildChapters(await openDocx(docx), { bookTitle: "書", splitLevel: 1, navLevel: 1 });
  const epub = await writeEpub({ meta: { title: "書", author: "某" }, chapters, images, houseAppendix: "" });
  return checkConservation(docx, epub);
}

describe("w:sym", () => {
  it("renders a symbol whose code is a real character", async () => {
    expect(await paragraph(sym("Segoe UI Symbol", "2605"))).toEqual({ html: "甲★", text: "甲★" });
  });

  it("leaves out a symbol font's private-use glyph", async () => {
    expect(await paragraph(sym("Wingdings", "F04A"))).toEqual({ html: "甲", text: "甲" });
  });

  it("is counted the same on both sides of conservation", async () => {
    for (const raw of [sym("Segoe UI Symbol", "2605"), sym("Wingdings", "F04A")]) {
      const result = await conservation(raw);
      expect(result.ledger).toEqual({ deleted: 0, added: 0 });
      expect(result.ok).toBe(true);
    }
  });
});
