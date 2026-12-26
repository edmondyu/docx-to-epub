import { describe, expect, it } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import { navXhtml } from "../../src/epub/nav.js";
import { urnFor, writeEpub } from "../../src/epub/zip.js";
import type { BookMeta } from "../../src/types.js";
import { chapter, image, unzip } from "../helpers/book.js";

const UUID_V4 = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Ported from the Python builder's test_urn.py.
describe("urnFor", () => {
  it("keeps a uuid whose digits number 13 as a uuid", () => {
    const id = "87169481-4812-1abc-8def-0123456789ab";
    expect(urnFor(id)).toBe(`urn:uuid:${id}`);
  });

  it("never turns a uuid4 into an isbn", () => {
    for (let i = 0; i < 20000; i++) {
      const id = crypto.randomUUID();
      expect(urnFor(id)).toBe(`urn:uuid:${id}`);
    }
  });

  it("strips hyphens and spaces from an isbn", () => {
    expect(urnFor("9780000000002")).toBe("urn:isbn:9780000000002");
    expect(urnFor("978-0-00-000000-2")).toBe("urn:isbn:9780000000002");
    expect(urnFor("978 0 00 000000 2")).toBe("urn:isbn:9780000000002");
    expect(urnFor("962-04-1234-X")).toBe("urn:isbn:962041234X");
  });

  it("makes a random uuid without a usable isbn", () => {
    for (const isbn of [undefined, "", "  ", "123", "not an isbn"]) expect(urnFor(isbn)).toMatch(UUID_V4);
    expect(urnFor(undefined)).not.toBe(urnFor(undefined));
  });
});

const meta: BookMeta = { title: "測試書", author: "某人" };
const cover = { data: new Uint8Array([0xff, 0xd8, 1]), mediaType: "image/jpeg", width: 1200, height: 1600 };
const book = [
  chapter("書名", { nav: false, isFrontMatter: true }),
  chapter("第一章", { subnav: [{ id: "nav1", title: "小節", level: 2 }] }),
  chapter("第二章", { pageClass: "photo" }),
];

async function build(extra: Partial<Parameters<typeof writeEpub>[0]> = {}) {
  return unzip(await writeEpub({ meta, chapters: book, images: [], cover, houseAppendix: "", ...extra }));
}

const idrefs = (opf: string): string[] => Array.from(opf.matchAll(/<itemref idref="([^"]+)"/g), (m) => m[1]!);
const titles = (xml: string): string[] => Array.from(xml.matchAll(/<title>(.*?)<\/title>/g), (m) => m[1]!);
const links = (xml: string): string[] => Array.from(xml.matchAll(/<link [^>]*href="([^"]+)"/g), (m) => m[1]!);

describe("content.opf", () => {
  it("declares the cover both ways and puts front matter before the nav", async () => {
    const opf = await (await build())("OEBPS/content.opf");
    expect(opf).toContain(
      '<item id="cover-image" href="Images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>',
    );
    expect(opf).toContain('<meta name="cover" content="cover-image"/>');
    expect(idrefs(opf)).toEqual(["cover", "chapter1", "nav", "chapter2", "chapter3"]);
  });

  it("leaves out everything of the cover when there is none", async () => {
    const read = await build({ cover: undefined });
    const opf = await read("OEBPS/content.opf");
    expect(opf).not.toContain("cover");
    expect(idrefs(opf)).toEqual(["chapter1", "nav", "chapter2", "chapter3"]);
    await expect(read("OEBPS/Text/cover.xhtml")).rejects.toThrow();
  });

  it("lists every image and style sheet with its media type", async () => {
    const opf = await (await build({ images: [image(new Uint8Array([1]))] }))("OEBPS/content.opf");
    expect(opf).toContain('<item id="image_001" href="Images/image_001.png" media-type="image/png"/>');
    expect(opf).toContain('<item id="css-3ook-extra.css" href="Styles/3ook-extra.css" media-type="text/css"/>');
    expect(opf).not.toContain("font.css");
  });

  it("writes the metadata, escaped, and shares the identifier with the ncx", async () => {
    const read = await build({
      meta: {
        title: "A & B",
        author: "<某人>",
        publisher: "出版社",
        isbn: "978-0-00-000000-2",
        date: "2026-12-23",
        lang: "en",
        description: "簡介",
        tags: ["小說", ""],
      },
    });
    const opf = await read("OEBPS/content.opf");
    expect(opf).toContain('<dc:title id="main-title">A &amp; B</dc:title>');
    expect(opf).toContain("<dc:creator>&lt;某人&gt;</dc:creator>");
    expect(opf).toContain("<dc:publisher>出版社</dc:publisher>");
    expect(opf).toContain("<dc:date>2026-12-23</dc:date>");
    expect(opf).toContain("<dc:description>簡介</dc:description>");
    expect(opf.match(/<dc:subject>/g)).toHaveLength(1);
    expect(opf).toContain("<dc:language>en</dc:language>");
    expect(opf).toContain('<dc:identifier id="BookId">urn:isbn:9780000000002</dc:identifier>');
    expect(opf).toMatch(/<meta property="dcterms:modified">\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ<\/meta>/);
    expect(await read("OEBPS/ncx/toc.ncx")).toContain('content="urn:isbn:9780000000002"');
    expect(await read("OEBPS/Text/nav.xhtml")).toContain("<h1>Table of Contents</h1>");
  });
});

describe("pages", () => {
  it("gives the cover no viewport and sizes its svg", async () => {
    const xhtml = await (await build())("OEBPS/Text/cover.xhtml");
    expect(xhtml).not.toContain("viewport");
    expect(xhtml).toContain('viewBox="0 0 1200 1600"');
    expect(xhtml).toContain('xlink:href="../Images/cover.jpg"');
  });

  it("links the sheets in order, the nav only its own", async () => {
    const read = await build();
    const xhtml = await read("OEBPS/Text/chapter_001.xhtml");
    expect(links(xhtml)).toEqual(["../Styles/book-style.css", "../Styles/3ook-extra.css"]);
    expect(links(await read("OEBPS/Text/nav.xhtml"))).toEqual(["../Styles/style-nav.css"]);
    expect(xhtml).toContain('<div class="main">\n<h1>書名</h1>');
    expect(await read("OEBPS/Text/chapter_003.xhtml")).toContain('<div class="photo">');
  });

  it("never titles a page Introduction", async () => {
    const read = await build({ chapters: [chapter("Introduction"), chapter("")] });
    for (const file of ["chapter_001", "chapter_002"]) {
      expect(titles(await read(`OEBPS/Text/${file}.xhtml`))).toEqual(["測試書"]);
    }
  });

  it("nests the sub-headings in the nav and ncx, leaving out pages off the TOC", async () => {
    const read = await build();
    const nav = await read("OEBPS/Text/nav.xhtml");
    expect(nav).toContain("<h1>目錄</h1>");
    expect(nav).not.toContain("chapter_001.xhtml");
    expect(nav.replace(/>\s+</g, "><")).toContain(
      '<ol><li><a href="chapter_002.xhtml">第一章</a><ol><li><a href="chapter_002.xhtml#nav1">小節</a></li></ol></li>' +
        '<li><a href="chapter_003.xhtml">第二章</a></li></ol>',
    );
    const ncx = await read("OEBPS/ncx/toc.ncx");
    expect(ncx).toContain('<meta name="dtb:depth" content="2"/>');
    expect(ncx.match(/<navPoint /g)).toHaveLength(3);
    expect(ncx).toContain('<content src="../Text/chapter_002.xhtml#nav1"/>');
  });

  it("may have a name with signs that markup has a use for", async () => {
    expect(navXhtml([{ title: "一", href: "a.xhtml", depth: 1 }], "zh-HK", "目錄 & 索引")).toContain("<h1>目錄 &amp; 索引</h1>");
  });

  it("keeps siblings level when a heading level is skipped", async () => {
    const subnav = [
      { id: "nav1", title: "一", level: 3 },
      { id: "nav2", title: "二", level: 3 },
    ];
    const nav = await (await build({ chapters: [chapter("後記", { subnav })] }))("OEBPS/Text/nav.xhtml");
    expect(nav.match(/<ol>/g)).toHaveLength(2);
  });

  it.each([
    ["as built", {}],
    [
      "with an ampersand in a sub-heading id and an image path",
      {
        chapters: [chapter("第一章", { subnav: [{ id: "a&b", title: "小節", level: 2 }] })],
        images: [{ ...image(new Uint8Array([1])), id: "image&1", href: "Images/a&b.png" }],
      },
    ],
  ])("is well-formed XML throughout, %s", async (_name, extra) => {
    const read = await build(extra);
    const files = ["content.opf", "ncx/toc.ncx", "Text/nav.xhtml", "Text/cover.xhtml", "Text/chapter_001.xhtml"];
    const errors: string[] = [];
    for (const file of files) {
      const xml = await read(`OEBPS/${file}`);
      new DOMParser({ onError: (_level, message) => errors.push(message) }).parseFromString(xml, "text/xml");
    }
    expect(errors).toEqual([]);
  });
});
