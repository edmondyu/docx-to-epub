import JSZip from "jszip";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import * as browserEntry from "../src/index.js";
import * as nodeEntry from "../src/node.js";
import { UnsupportedImageError } from "../src/image/processor.js";
import { mergeReport } from "../src/report.js";
import { epubcheckItems, validateEpub } from "../src/validate.js";
import { writeEpub } from "../src/epub/zip.js";
import type { BuildInput, BuildResult, ImageProcessor, ReportItem } from "../src/index.js";
import { chapter, unzip } from "./helpers/book.js";
import { makeDocx, type DocSpec, type ParaSpec } from "./helpers/make-docx.js";

const { build } = nodeEntry;
const META = { title: "測試書", author: "某作者" };

let PNG: Uint8Array;
let COVER: Uint8Array;
beforeAll(async () => {
  const create = (width: number, height: number, background: string) =>
    sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
  PNG = new Uint8Array(await create(40, 30, "#3366cc"));
  COVER = new Uint8Array(await create(1600, 2400, "#cc6633"));
});

/** A processor that passes everything through, with the cover measured at 1600×2400. */
const stub = (over: Partial<ImageProcessor> = {}): ImageProcessor => ({
  size: async () => ({ width: 1600, height: 2400 }),
  fit: async (data, mediaType) => ({ data, mediaType }),
  toSrgbJpeg: async (data) => ({ data, changed: false }),
  ...over,
});

const JPEG_STUB = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG_STUB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

const doc = (paragraphs: DocSpec["paragraphs"]): DocSpec => ({ paragraphs });
const h1 = (text: string): ParaSpec => ({ runs: text, style: "Heading1" });

async function run(spec: DocSpec, extra: Partial<BuildInput> = {}): Promise<BuildResult> {
  return build({
    docx: await makeDocx(spec),
    cover: { data: JPEG_STUB, mediaType: "image/jpeg" },
    meta: META,
    images: stub(),
    ...extra,
  });
}

const codes = (report: ReportItem[]): string[] => report.map((item) => item.code);
const reds = (report: ReportItem[]): ReportItem[] => report.filter((item) => item.level === "red");

describe("build end to end", () => {
  it("builds a clean book with a title page, notes, a picture, hidden text and a png cover", async () => {
    const docx = await makeDocx(
      doc([
        { runs: "測試 & 書名", style: "Title" },
        { runs: "作者：某作者" },
        h1("第一章"),
        {
          runs: [{ text: "第一章的正文，" }, { text: "這句隱藏不出。", vanish: true }, { text: "完。" }],
          footnotes: [{ afterRun: 2, text: "一個註腳的內容。" }],
        },
        { runs: "插圖說明", image: { png: PNG, alt: "插圖" } },
        { runs: "圖後的正文。" },
        h1("第二章"),
        { runs: "第二章的正文。" },
        { runs: "小節", style: "Heading2" },
        { runs: "小節的正文。" },
      ]),
    );
    const result = await build({
      docx,
      cover: { data: COVER, mediaType: "image/png" },
      meta: META,
      options: { splitLevel: 2 },
    });

    expect(reds(result.report)).toEqual([]);
    expect(codes(result.report)).toContain("hidden-text-removed");
    expect(codes(result.report)).not.toContain("epubcheck-error");
    expect(result.conservation.ok).toBe(true);
    expect(result.outline).toEqual([
      { file: "chapter_002.xhtml", level: 1, title: "第一章" },
      { file: "chapter_003.xhtml", level: 1, title: "第二章" },
      { file: "chapter_004.xhtml", level: 2, title: "小節" },
    ]);

    const read = await unzip(result.epub);
    const opf = await read("OEBPS/content.opf");
    expect(opf).toMatch(/properties="cover-image"/);
    expect(opf).toMatch(/href="Images\/cover\.(png|jpg)" media-type="image\/(png|jpeg)"/);
    expect(await read("OEBPS/Text/chapter_001.xhtml")).toContain("<title>測試 &amp; 書名</title>");
    const first = await read("OEBPS/Text/chapter_002.xhtml");
    expect(first).not.toContain("隱藏");
    expect(first).toContain("一個註腳的內容。");
    expect(first).toContain('src="../Images/image_001.');
  });
});

describe("build report", () => {
  it("is red without a cover, and still writes the book, from an ArrayBuffer", async () => {
    const docx = (await makeDocx(doc([h1("第一章"), { runs: "正文。" }]))).buffer as ArrayBuffer;
    const result = await build({ docx, meta: META, images: stub() });
    expect(reds(result.report)).toMatchObject([{ code: "cover-missing" }]);
    expect(result.epub.length).toBeGreaterThan(0);
  });

  it("reports a re-encoded cover and a low-resolution one", async () => {
    const result = await run(doc([h1("第一章"), { runs: "正文。" }]), {
      images: stub({
        size: async () => ({ width: 1200, height: 1800 }),
        toSrgbJpeg: async (data) => ({ data, changed: true }),
      }),
    });
    expect(reds(result.report)).toEqual([]);
    expect(result.report).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ level: "yellow", code: "cover-reencoded" }),
        expect.objectContaining({ level: "yellow", code: "cover-low-resolution", detail: "1200 × 1800" }),
      ]),
    );
  });

  it("stores a cover of another type as a jpeg", async () => {
    const result = await run(doc([h1("第一章"), { runs: "正文。" }]), {
      cover: { data: PNG_STUB, mediaType: "image/png" },
      images: stub({
        fit: async (data) => ({ data, mediaType: "image/webp" }),
        toSrgbJpeg: async () => ({ data: JPEG_STUB, changed: true }),
      }),
    });
    const opf = await (await unzip(result.epub))("OEBPS/content.opf");
    expect(opf).toContain('href="Images/cover.jpg" media-type="image/jpeg"');
  });

  it("is red for an undecodable cover, left out of the book", async () => {
    const result = await run(doc([h1("第一章"), { runs: "正文。" }]), {
      images: stub({
        size: async () => {
          throw new UnsupportedImageError();
        },
      }),
    });
    expect(reds(result.report)).toMatchObject([{ code: "cover-unsupported" }]);
    expect(await (await unzip(result.epub))("OEBPS/content.opf")).not.toContain("cover-image");
  });

  it("is red for a cover that is neither JPEG nor PNG, whatever type it is given as", async () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 2, 3]);
    const result = await run(doc([h1("第一章"), { runs: "正文。" }]), { cover: { data: gif, mediaType: "image/png" } });
    expect(reds(result.report)).toMatchObject([{ code: "cover-unsupported" }]);
  });

  it("is red for a table, with the merged analyze report", async () => {
    const result = await run(doc([h1("第一章"), { table: [["甲格的文字內容", "乙格的文字內容"]] }, { runs: "尾段。" }]));
    expect(reds(result.report)).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "table-present", paragraph: 1 })]),
    );
  });

  it("is red when conservation fails, listing where without whole paragraphs", async () => {
    const result = await run(doc([h1("第一章"), { table: [["甲格的文字內容很長很長", "乙格"]] }, { runs: "尾段。" }]));
    expect(result.conservation.ok).toBe(false);
    const item = result.report.find((entry) => entry.code === "conservation-failed")!;
    expect(item.level).toBe("red");
    expect(item.detail).toContain("text-deleted");
  });

  it("merges inline colour and review items from the chapters", async () => {
    const result = await run(doc([h1("第一章"), { runs: [{ text: "紅色的字", color: "FF0000" }] }]));
    expect(result.report).toEqual(
      expect.arrayContaining([expect.objectContaining({ level: "yellow", code: "inline-colour-dropped" })]),
    );
  });

  it("reports a word-initial ‘ for a person to check", async () => {
    const result = await run(doc([h1("第一章"), { runs: "他說 ‘tis the season 吧。" }]));
    expect(result.report).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ level: "yellow", code: "check-opening-quote", chapter: "第一章" }),
      ]),
    );
    const item = result.report.find((entry) => entry.code === "check-opening-quote")!;
    expect(item.message).not.toContain("tis");
    expect(item.detail).toContain("tis");
  });
});

describe("build images", () => {
  const withPicture = doc([h1("第一章"), { runs: "圖下的說明文字", image: { png: PNG_STUB, alt: "圖" } }]);

  it("stores each picture as fit returns it, under the matching extension", async () => {
    const result = await run(withPicture, {
      images: stub({ fit: async () => ({ data: JPEG_STUB, mediaType: "image/jpeg" }) }),
    });
    const read = await unzip(result.epub);
    expect(await read("OEBPS/content.opf")).toContain('href="Images/image_001.jpg" media-type="image/jpeg"');
    expect(await read("OEBPS/Text/chapter_001.xhtml")).toContain('src="../Images/image_001.jpg"');
    expect(codes(result.report)).not.toContain("epubcheck-error");
  });

  it("fits illustrations to the Python's default box", async () => {
    const boxes: unknown[] = [];
    await run(withPicture, {
      images: stub({
        fit: async (data, mediaType, box) => {
          boxes.push(box);
          return { data, mediaType };
        },
      }),
    });
    expect(boxes[0]).toEqual({ maxWidth: 1200, maxHeight: 1600 });
  });

  it("leaves out an undecodable picture but keeps its paragraph text", async () => {
    const result = await run(withPicture, {
      images: stub({
        // Only the picture: the cover is a JPEG.
        fit: async (data, mediaType) => {
          if (mediaType === "image/png") throw new UnsupportedImageError();
          return { data, mediaType };
        },
      }),
    });
    expect(reds(result.report)).toMatchObject([{ code: "image-unsupported", paragraph: 1, detail: "rIdImage1" }]);
    const zip = await JSZip.loadAsync(result.epub);
    expect(Object.keys(zip.files).filter((name) => name.includes("image_001"))).toEqual([]);
    const page = await zip.file("OEBPS/Text/chapter_001.xhtml")!.async("string");
    expect(page).not.toContain("<img");
    expect(page).toContain("圖下的說明文字");
    expect(codes(result.report)).not.toContain("epubcheck-error");
  });
});

describe("build text passes", () => {
  it("applies pangu by default, and not when switched off", async () => {
    const spec = doc([h1("第1章"), { runs: [{ text: "中文" }, { text: "ABC" }] }]);
    const on = await run(spec);
    const onPage = await (await unzip(on.epub))("OEBPS/Text/chapter_001.xhtml");
    expect(onPage).toContain("中文 ABC");
    expect(on.outline[0]!.title).toBe("第 1 章");
    expect(on.conservation.ok).toBe(true);

    const off = await run(spec, { options: { pangu: false } });
    expect(await (await unzip(off.epub))("OEBPS/Text/chapter_001.xhtml")).toContain("中文ABC");
  });

  it("carries a frame's text through the checks, while a table inside one is a table still", async () => {
    const text = { runs: "雨下了整夜，屋簷的水一直滴到天亮才停。" };
    const frame = { frame: [{ runs: "框內的文字內容" }, text] };
    const result = await run(doc([h1("第一章"), text, text, text, frame, text]));
    expect(result.report).toEqual([]);
    expect(result.conservation.ok).toBe(true);
    const cell = (inner: string): string => `<w:tc><w:tcPr/>${inner}</w:tc>`;
    const p = "<w:p><w:r><w:t>格</w:t></w:r></w:p>";
    const inner = `<w:tbl><w:tblPr/><w:tr>${cell(p)}${cell(p)}</w:tr></w:tbl>`;
    const nested = await run(doc([h1("第一章"), text, { raw: `<w:tbl><w:tblPr/><w:tr>${cell(p + inner + p)}</w:tr></w:tbl>` }]));
    expect(codes(nested.report).filter((code) => code === "table-present")).toHaveLength(1);
    const rows = await run(doc([h1("第一章"), { table: [["甲"], ["乙"]] }]));
    expect(codes(rows.report)).toContain("table-present");
  });

  it("shows alt texts as captions without upsetting the checks", async () => {
    const spec = doc([h1("第一章"), { runs: "", image: { png: PNG, alt: "渡口的黃昏" } }, { runs: "正文" }]);
    const result = await run(spec, { options: { altCaptions: true } });
    expect(result.conservation.ok).toBe(true);
    expect(codes(result.report)).not.toContain("epubcheck-error");
    const page = await (await unzip(result.epub))("OEBPS/Text/chapter_001.xhtml");
    expect(page).toContain('data-source="alt">渡口的黃昏</p>');
  });

  it("takes the marks off titles without upsetting the checks", async () => {
    const spec = doc(["《甲》", "第二章《乙》", "《丙》"].flatMap((title) => [h1(title), { runs: "《丁》" }, { runs: "正文的一段。" }]));
    const result = await run(spec, { options: { stripTitleMarks: true } });
    expect(result.outline.map(({ title }) => title)).toEqual(["甲", "第二章　乙", "丙"]);
    expect(result.markedTitles).toHaveLength(3);
    expect(result.conservation.ok).toBe(true);
    expect(codes(result.report)).not.toContain("titles-in-marks");
  });

  it("sets scene breaks, typed and added, without upsetting the checks", async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ runs: `第${i}段的文字。` }));
    const spec = doc([h1("第一章"), ...many, { runs: "* * *" }, ...many, { runs: "-----" }, ...many, { runs: "" }, { runs: "過了一夜。" }]);
    const { blankLines } = await run(spec);
    expect(blankLines).toHaveLength(1);
    const result = await run(spec, { options: { sceneBreaks: blankLines.map(({ paragraph }) => paragraph) } });
    expect(result.conservation.ok).toBe(true);
    expect(result.conservation.ledger).toEqual({ deleted: 0, added: 0 });
    expect(codes(result.report)).not.toContain("epubcheck-error");
    expect((await (await unzip(result.epub))("OEBPS/Text/chapter_001.xhtml")).match(/＊\u3000＊\u3000＊/g)).toHaveLength(3);
  });

  it("puts no space at a 破折號 or after an ellipsis unless asked", async () => {
    const spec = doc([h1("第1章"), { runs: "天氣——忽晴……誰知道。" }]);
    const page = async (pangu?: { dash: "space"; ellipsis: "space" }): Promise<string> =>
      (await unzip((await run(spec, { options: { pangu } })).epub))("OEBPS/Text/chapter_001.xhtml");
    expect(await page()).toContain("天氣——忽晴……誰知道。");
    expect(await page({ dash: "space", ellipsis: "space" })).toContain("天氣 —— 忽晴…… 誰知道。");
  });

  it("links bare URLs in the body only, never in the head", async () => {
    const spec = doc([h1("https://a.hk/x 章"), { runs: "請看https://example.com/path之後。" }]);
    const page = await (await unzip((await run(spec)).epub))("OEBPS/Text/chapter_001.xhtml");
    expect(page).toContain('<a href="https://example.com/path">https://example.com/path</a> 之後');
    expect(page).toContain("<title>https://a.hk/x 章</title>");
    expect(page).not.toMatch(/<h1><a /);

    const off = await run(spec, { options: { autolink: false } });
    expect(await (await unzip(off.epub))("OEBPS/Text/chapter_001.xhtml")).not.toContain("<a href");
  });

  it("fixes the ellipsis in the body, the titles, the nav and the metadata", async () => {
    const result = await run(doc([h1("等待⋯⋯"), { runs: "正文⋯⋯完。" }]), {
      meta: { ...META, title: "書名⋯⋯", description: "簡介⋯⋯" },
    });
    const read = await unzip(result.epub);
    for (const path of ["OEBPS/Text/chapter_001.xhtml", "OEBPS/Text/nav.xhtml", "OEBPS/content.opf", "OEBPS/ncx/toc.ncx"]) {
      expect(await read(path)).not.toContain("⋯");
    }
    expect(await read("OEBPS/Text/chapter_001.xhtml")).toContain("正文……完");
    expect(result.outline[0]!.title).toBe("等待……");
  });

  it("sets the body font from the dominant run font", async () => {
    const font = "Microsoft JhengHei";
    const result = await run(doc([h1("第一章"), { runs: [{ text: "整本書都用黑體寫成。", font }] }]));
    const css = await (await unzip(result.epub))("OEBPS/Styles/3ook-extra.css");
    expect(css).toContain('p { font-family: "Microsoft JhengHei",');
  });
});

describe("mergeReport", () => {
  it("drops a repeated code at the same paragraph, keeping distinct items", () => {
    const table: ReportItem = { level: "red", code: "table-present", message: "表格", paragraph: 3 };
    const merged = mergeReport(
      [table, { level: "yellow", code: "a", message: "一", chapter: "甲" }],
      [{ ...table, message: "again" }, { level: "yellow", code: "a", message: "一", chapter: "乙" }],
    );
    expect(merged).toEqual([
      table,
      { level: "yellow", code: "a", message: "一", chapter: "甲" },
      { level: "yellow", code: "a", message: "一", chapter: "乙" },
    ]);
  });
});

describe("validate", () => {
  it("maps errors and fatals to red, warnings to yellow, and drops the rest", () => {
    const items = epubcheckItems([
      { id: "RSC-005", severity: "error", message: "bad", location: { path: "OEBPS/Text/a.xhtml", line: 3 } },
      { id: "PKG-008", severity: "fatal", message: "broken" },
      { id: "OPF-085", severity: "warning", message: "meh" },
      { id: "HTM-010", severity: "usage", message: "fyi" },
    ]);
    expect(items).toEqual([
      expect.objectContaining({ level: "red", code: "epubcheck-error", detail: "RSC-005 bad（OEBPS/Text/a.xhtml:3）" }),
      expect.objectContaining({ level: "red", code: "epubcheck-error", detail: "PKG-008 broken" }),
      expect.objectContaining({ level: "yellow", code: "epubcheck-warning", detail: "OPF-085 meh" }),
    ]);
  });

  it("finds an error in a broken book", async () => {
    const epub = await writeEpub({
      meta: META,
      chapters: [chapter("第一章", { html: "<h1>第一章</h1>\n<p>未閉合" })],
      images: [],
      houseAppendix: "",
    });
    expect(codes(await validateEpub(epub))).toContain("epubcheck-error");
  });
});

describe("entries", () => {
  it("export build from both entries", () => {
    expect(browserEntry.build).toBeTypeOf("function");
    expect(nodeEntry.build).toBeTypeOf("function");
    expect(nodeEntry.build).not.toBe(browserEntry.build);
  });
});
