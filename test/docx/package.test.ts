import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { openDocx } from "../../src/docx/package.js";
import { W } from "../../src/docx/xml.js";
import type { Document } from "@xmldom/xmldom";
import { makeDocx } from "../helpers/make-docx.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

const count = (doc: Document | null, tag: string): number =>
  doc?.getElementsByTagNameNS(W, tag).length ?? 0;

const texts = (doc: Document | null): string[] =>
  Array.from(doc?.getElementsByTagNameNS(W, "t") ?? [], (t) => t.textContent ?? "");

describe("openDocx", () => {
  it("reads document, footnotes and media back", async () => {
    const data = await makeDocx({
      paragraphs: [
        { runs: "甲 & <乙>", footnotes: [{ afterRun: 0, text: "注文" }] },
        { runs: [], image: { png: PNG, alt: "插圖" } },
      ],
    });
    const pkg = await openDocx(data);

    expect(texts(pkg.document)).toEqual(["甲 & <乙>"]);
    expect(count(pkg.document, "footnoteReference")).toBe(1);
    expect(texts(pkg.footnotes)).toEqual(["注文"]);
    expect(count(pkg.styles, "style")).toBeGreaterThan(0);

    const blip = pkg.document.getElementsByTagName("a:blip")[0];
    const path = pkg.rels.get(blip?.getAttribute("r:embed") ?? "");
    expect(path).toBe("word/media/image1.png");
    expect(pkg.media.get(path ?? "")).toEqual(PNG);
  });

  it("accepts an ArrayBuffer and leaves absent parts null", async () => {
    const data = await makeDocx({ paragraphs: [{ runs: "甲" }] });
    const pkg = await openDocx(data.slice().buffer);

    expect(pkg.numbering).toBeNull();
    expect(pkg.footnotes).toBeNull();
    expect(pkg.media.size).toBe(0);
  });

  it("follows relationships and keeps external targets as written", async () => {
    const zip = await JSZip.loadAsync(await makeDocx({ paragraphs: [{ runs: "甲" }] }));
    const relsPath = "word/_rels/document.xml.rels";
    const rels = await zip.file(relsPath)!.async("string");
    const type = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    zip.file(
      relsPath,
      rels.replace(
        "</Relationships>",
        `<Relationship Id="rIdLink" Type="${type}/hyperlink" Target="https://example.com/a%20b" TargetMode="External"/>` +
          `<Relationship Id="rIdAbs" Type="${type}/image" Target="/media/root.png"/></Relationships>`,
      ),
    );
    zip.file("media/root.png", PNG);
    const pkg = await openDocx(await zip.generateAsync({ type: "uint8array" }));

    expect(pkg.rels.get("rIdLink")).toBe("https://example.com/a%20b");
    expect(pkg.media.get(pkg.rels.get("rIdAbs") ?? "")).toEqual(PNG);
  });

  it("rejects a zip without a Word document", async () => {
    const data = await new JSZip().file("a.txt", "a").generateAsync({ type: "uint8array" });
    await expect(openDocx(data)).rejects.toThrow("word/document.xml");
  });

  it("rejects malformed XML", async () => {
    const zip = await JSZip.loadAsync(await makeDocx({ paragraphs: [] }));
    zip.file("word/document.xml", "<a><b></a>");
    await expect(openDocx(await zip.generateAsync({ type: "uint8array" }))).rejects.toThrow();
  });
});

describe("makeDocx", () => {
  it("writes every paragraph option as parseable OOXML", async () => {
    const pkg = await openDocx(
      await makeDocx({
        numbering: [{ numId: 1, fmt: "decimal" }],
        docDefaultsVanish: true,
        paragraphs: [
          {
            style: "Heading1",
            align: "center",
            pageBreakBefore: true,
            markVanish: true,
            shading: "blue",
            list: { numId: 1, ilvl: 1 },
            sdt: true,
            footnotes: [
              { afterRun: 1, text: "二" },
              { afterRun: 0, text: "一" },
            ],
            runs: [
              {
                text: "甲\n乙\t丙",
                bold: true,
                italic: true,
                underline: true,
                strike: true,
                vanish: true,
                webHidden: true,
                vertAlign: "subscript",
                font: "標楷體",
                color: "FF0000",
                sizePt: 14,
              },
              { text: "丁" },
            ],
          },
          { table: [["a", "b"], ["c", "d"]] },
        ],
      }),
    );
    const body = pkg.document.getElementsByTagNameNS(W, "body")[0]!;
    const tags = Array.from(body.getElementsByTagNameNS(W, "*"), (e) => e.localName);
    for (const tag of [
      "sdtContent", "pStyle", "jc", "pBdr", "shd", "numPr", "br", "tab", "b", "i", "u",
      "strike", "vanish", "webHidden", "vertAlign", "rFonts", "color", "sz", "tbl",
    ]) {
      expect(tags).toContain(tag);
    }
    const order = tags.filter((t) => t === "t" || t === "footnoteReference");
    expect(order.slice(0, 7)).toEqual(
      ["t", "t", "t", "footnoteReference", "t", "footnoteReference", "t"],
    );
    expect(count(pkg.numbering, "lvl")).toBe(9);
    expect(count(pkg.styles, "docDefaults")).toBe(1);
  });
});
