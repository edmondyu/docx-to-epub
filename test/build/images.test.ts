import { describe, expect, it } from "vitest";
import { hasPageBreak } from "../../src/build/chapters.js";
import { paragraphImages } from "../../src/build/images.js";
import { parseXml } from "../../src/docx/xml.js";
import type { DocxPackage } from "../../src/types.js";

const NS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
].join(" ");

const paragraph = (inner: string) => parseXml(`<w:p ${NS}>${inner}</w:p>`).documentElement!;

const pkg = {
  rels: new Map([["rId1", "word/media/image1.png"]]),
  media: new Map([["word/media/image1.png", new Uint8Array([1])]]),
} as unknown as DocxPackage;

const drawing = '<w:drawing><wp:inline><wp:docPr id="1" name="p" descr="圖"/><a:blip r:embed="rId1"/></wp:inline></w:drawing>';
const pict = '<w:pict><v:shape alt="圖"><v:imagedata r:id="rId1"/></v:shape></w:pict>';
const textBox = (content: string) =>
  `<w:r><w:pict><v:shape><v:textbox><w:txbxContent><w:p><w:r>${content}</w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r>`;

describe("paragraphImages", () => {
  it("reads a DrawingML and a VML picture with their alt text", () => {
    const images = paragraphImages(paragraph(`<w:r>${drawing}</w:r><w:r>${pict}</w:r>`), pkg);
    expect(images.map((image) => [image.relId, image.description])).toEqual([
      ["rId1", "圖"],
      ["rId1", "圖"],
    ]);
  });

  it("reads alternate content once, from its choice", () => {
    const p = paragraph(
      `<w:r><mc:AlternateContent><mc:Choice Requires="wps">${drawing}</mc:Choice>` +
        `<mc:Fallback>${pict}</mc:Fallback></mc:AlternateContent></w:r>`,
    );
    expect(paragraphImages(p, pkg)).toHaveLength(1);
  });

  it("reads only the first of several choices", () => {
    const p = paragraph(
      `<w:r><mc:AlternateContent><mc:Choice Requires="wps">${drawing}</mc:Choice>` +
        `<mc:Choice Requires="v">${pict}</mc:Choice><mc:Fallback>${pict}</mc:Fallback></mc:AlternateContent></w:r>`,
    );
    expect(paragraphImages(p, pkg)).toHaveLength(1);
  });

  it("leaves out a picture inside a text box", () => {
    expect(paragraphImages(paragraph(textBox(drawing)), pkg)).toEqual([]);
  });

  it("leaves out a picture a tracked change removed", () => {
    const p = paragraph(`<w:del><w:r>${drawing}</w:r></w:del><w:moveFrom><w:r>${pict}</w:r></w:moveFrom>`);
    expect(paragraphImages(p, pkg)).toEqual([]);
  });
});

describe("hasPageBreak", () => {
  it("finds a page break of the paragraph itself", () => {
    expect(hasPageBreak(paragraph('<w:r><w:br w:type="page"/></w:r>'))).toBe(true);
  });

  it("ignores one inside a text box", () => {
    expect(hasPageBreak(paragraph(textBox('<w:br w:type="page"/>')))).toBe(false);
  });

  it("ignores one a tracked change removed", () => {
    expect(hasPageBreak(paragraph('<w:del><w:r><w:br w:type="page"/></w:r></w:del>'))).toBe(false);
  });
});
