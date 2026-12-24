import { describe, expect, it } from "vitest";
import type { ChaptersResult, StructureLabel } from "../../src/types.js";
import { buildBook } from "../helpers/book.js";
import type { DocSpec } from "../helpers/make-docx.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7, 8, 9]);

const chapters = (spec: DocSpec, structure?: StructureLabel[]): Promise<ChaptersResult> =>
  buildBook(spec, { navLevel: 2, structure });

describe("a heading paragraph holding a picture", () => {
  // Unlike the Python, which takes the heading for the picture's alt and starts no chapter.
  it("starts its chapter, with the picture after the heading", async () => {
    const { chapters: list } = await chapters({
      paragraphs: [
        { runs: "前文" },
        { runs: "第一章", style: "Heading1", image: { png: PNG, alt: "章首圖" } },
        { runs: "正文" },
      ],
    });
    expect(list.map((chapter) => chapter.nav)).toEqual([false, true]);
    expect(list[1]!.title).toBe("第一章");
    expect(list[1]!.html).toBe(
      '<h1>第一章</h1>\n<p class="align-center"><img class="fit" src="../Images/image_001.png" alt="章首圖"/></p>\n<p>正文</p>',
    );
  });

  it("keeps an inline heading, with the picture after it", async () => {
    const { chapters: list } = await chapters({
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: "小節", style: "Heading2", image: { png: PNG } },
      ],
    });
    expect(list).toHaveLength(1);
    expect(list[0]!.html).toMatch(/^<h1>第一章<\/h1>\n<h2 id="nav1">小節<\/h2>\n<p class="align-center"><img /);
    expect(list[0]!.subnav).toEqual([{ id: "nav1", title: "小節", level: 2 }]);
  });
});

describe("a heading paragraph whose text is a marker, holding a picture", () => {
  it.each(["[keepimg]", "[kicker]", "[newpage]"])("still outputs the picture after %s", async (marker) => {
    const { chapters: list } = await chapters({
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: marker, style: "Heading2", image: { png: PNG, alt: "插圖" } },
        { runs: "正文" },
      ],
    });
    expect(list.map((chapter) => chapter.html).join("\n")).toContain('<img class="fit" src="../Images/image_001.png"');
  });
});

describe("structure labels", () => {
  const spec: DocSpec = {
    paragraphs: [
      { runs: "第一章", style: "Heading1" },
      { runs: "標成小節" },
      { table: [["格", "格"]] },
      { runs: [], image: { png: PNG } },
      { runs: "正文" },
    ],
  };
  const ignored = (result: ChaptersResult) =>
    result.review.filter((item) => item.code === "structure-label-ignored");

  it("applies a label on a body paragraph", async () => {
    const result = await chapters(spec, [{ index: 1, role: "h2" }]);
    expect(result.chapters[0]!.html).toContain('<h2 id="nav1">標成小節</h2>');
    expect(ignored(result)).toEqual([]);
  });

  it("says nothing of a body label on a table or picture", async () => {
    expect(ignored(await chapters(spec, [{ index: 2, role: "body" }, { index: 3, role: "body" }]))).toEqual([]);
  });

  it.each<[string, StructureLabel, number | undefined]>([
    ["an unknown role", { index: 1, role: "h4" as StructureLabel["role"] }, 1],
    ["a table paragraph", { index: 2, role: "h1" }, 2],
    ["an image-only paragraph", { index: 3, role: "h1" }, 3],
    ["an index past the end", { index: 99, role: "h1" }, undefined],
    ["a fractional index", { index: 1.5, role: "h1" }, undefined],
  ])("ignores a label on %s, reporting it", async (_name, label, paragraph) => {
    const result = await chapters(spec, [label]);
    const html = result.chapters.map((chapter) => chapter.html).join("\n");
    expect(html).not.toMatch(/<h\D/);
    expect(result.chapters).toHaveLength(1);
    expect(ignored(result)).toEqual([expect.objectContaining({ level: "yellow", paragraph })]);
    expect(ignored(result)[0]!.detail).toContain(String(label.index));
  });
});
