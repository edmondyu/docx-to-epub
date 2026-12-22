import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { compareEpubs } from "./compare.js";

async function epub(spine: string, page: string): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    "META-INF/container.xml",
    '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
  );
  zip.file(
    "OEBPS/content.opf",
    '<package><manifest><item id="p1" href="p1.xhtml" media-type="application/xhtml+xml"/></manifest>' +
      `<spine>${spine}</spine></package>`,
  );
  zip.file("OEBPS/p1.xhtml", page);
  return zip.generateAsync({ type: "uint8array" });
}

const PAGE = '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body><p>甲</p></body></html>';

describe("compareEpubs", () => {
  it("compares two readable books", async () => {
    const book = await epub('<itemref idref="p1"/>', PAGE);
    expect((await compareEpubs(book, book)).diffs).toEqual([]);
  });

  // An unreadable book would otherwise compare equal to another, with nothing to compare.
  it("throws on a book with no spine", async () => {
    const empty = await epub("", PAGE);
    await expect(compareEpubs(empty, empty)).rejects.toThrow(/spine/);
  });

  it("throws on a spine page with no body", async () => {
    const bodiless = await epub('<itemref idref="p1"/>', '<html xmlns="http://www.w3.org/1999/xhtml"><head/></html>');
    await expect(compareEpubs(bodiless, bodiless)).rejects.toThrow(/body/);
  });
});
