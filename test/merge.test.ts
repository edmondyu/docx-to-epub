import JSZip from "jszip";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { analyze } from "../src/analyze.js";
import { mergeDocx } from "../src/merge.js";
import { planMerge } from "../src/merge-plan.js";
import { buildChapters } from "../src/build/chapters.js";
import { build } from "../src/node.js";
import { openDocx, readRels } from "../src/docx/package.js";
import { makeDocx, type DocSpec } from "./helpers/make-docx.js";
import type { MergeFile } from "../src/types.js";

let PNG_A: Uint8Array;
let PNG_B: Uint8Array;
let COVER: Uint8Array;
beforeAll(async () => {
  const create = async (width: number, height: number, background: string) =>
    new Uint8Array(await sharp({ create: { width, height, channels: 3, background } }).png().toBuffer());
  [PNG_A, PNG_B, COVER] = [await create(40, 30, "#3366cc"), await create(30, 40, "#66cc33"), await create(1600, 2400, "#cc6633")];
});

const file = async (name: string, spec: DocSpec | string[]): Promise<MergeFile> => ({
  name,
  data: await makeDocx(Array.isArray(spec) ? { paragraphs: spec.map((runs) => ({ runs })) } : spec),
});
const planned = async (...names: string[]) =>
  planMerge(await Promise.all(names.map((name, i) => file(name, [`篇名${"甲乙丙丁戊己庚辛"[i]}`, "正文。"]))));
/** The chapters the EPUB has of the joined files. */
const chaptersOf = async (...files: MergeFile[]) =>
  buildChapters(await openDocx(await mergeDocx(files)), { bookTitle: "試", splitLevel: 1, navLevel: 1 }).chapters;
/** The docx with one of its parts changed. */
const rewritten = async (data: Uint8Array | ArrayBuffer, edit: (zip: JSZip) => Promise<void>): Promise<Uint8Array> => {
  const zip = await JSZip.loadAsync(data);
  await edit(zip);
  return zip.generateAsync({ type: "uint8array" });
};
const merged = async (...files: MergeFile[]) => analyze(await mergeDocx(files));

describe("planMerge", () => {
  it("orders files by the numbers of their names, front matter first and back matter last", async () => {
    const { parts } = await planned("10.docx", "後記.docx", "1.10 a.docx", "2.docx", "1.9 b.docx", "代序.docx", "雜記.docx");
    expect(parts.map((part) => part.name)).toEqual([
      "代序.docx", "1.9 b.docx", "1.10 a.docx", "2.docx", "10.docx", "雜記.docx", "後記.docx",
    ]);
    expect(parts.filter((part) => part.isUnplaced).map((part) => part.name)).toEqual(["雜記.docx"]);
  });

  it("tells which numbers are skipped or used twice", async () => {
    const { missing, duplicates } = await planned("7_X.docx", "9_X.docx", "9_Y.docx", "11_X.docx");
    expect(missing).toEqual(["8", "10"]);
    expect(duplicates).toEqual(["9"]);
    expect((await planned("0.3 a.docx", "1.1 b.docx", "1.2 c.docx", "1.4 d.docx", "2.1 e.docx")).missing).toEqual(["1.3"]);
  });

  it("leaves out Word's temporary files, even unreadable ones", async () => {
    const { parts } = await planMerge([
      { name: "~$1.docx", data: new Uint8Array([1, 2]) },
      { name: ".DS_Store", data: new Uint8Array([1]) },
      await file("1.docx", ["渡口", "正文。"]),
    ]);
    expect(parts).toEqual([
      { index: 2, name: "1.docx", title: "渡口", titleFrom: "text", tabNames: [], isOutline: false, isUnplaced: false },
    ]);
  });

  it("names the file it cannot read", async () => {
    await expect(planMerge([{ name: "壞檔.docx", data: new Uint8Array([1, 2]) }])).rejects.toThrow("壞檔.docx: ");
  });

  it("takes the title from the first paragraph, or else the file name", async () => {
    const { parts } = await planMerge([
      await file("1.docx", { paragraphs: [{ runs: "分頁 1", style: "Heading1" }, { runs: "舊城", style: "Title" }, { runs: "正文" }] }),
      await file("2.docx", { paragraphs: [{ runs: "" }, { runs: [{ text: "刪", vanish: true }, { text: "１．晨霧" }] }] }),
      await file("3 夜航.docx", ["船在午夜離開碼頭。", "正文"]),
      await file("4.docx", { paragraphs: [{ table: [["格一", "格二"]] }, { runs: "正文" }] }),
    ]);
    expect(parts.map(({ title, titleFrom }) => [title, titleFrom])).toEqual([
      ["舊城", "heading"], ["１．晨霧", "text"], ["夜航", "name"], ["4", "name"],
    ]);
  });

  it("lists the names of Google Docs' tabs above a title, which go unless kept, and only where they are headings", async () => {
    const tabbed = await file("1.docx", { paragraphs: [{ runs: "分頁 1", style: "Heading1" }, { runs: "舊城", style: "Heading1" }, { runs: "正文。" }] });
    const plain = await file("2.docx", ["Tab 3", "鋼琴譜的說明。"]);
    const files = [tabbed, plain];
    expect((await planMerge(files)).parts.map(({ title, tabNames }) => [title, tabNames])).toEqual([["舊城", ["分頁 1"]], ["Tab 3", []]]);
    expect((await chaptersOf(...files)).map(({ title }) => title)).toEqual(["舊城", "Tab 3"]);

    const kept = [{ ...tabbed, keepTabNames: true }, plain];
    expect((await planMerge(kept)).parts.map(({ title, tabNames }) => [title, tabNames])).toEqual([["分頁 1", ["分頁 1"]], ["Tab 3", []]]);
    const merged = await build({ docx: await mergeDocx(kept), meta: { title: "書", author: "某" } });
    expect(merged.outline.map(({ title }) => title)).toEqual(["分頁 1", "舊城", "Tab 3"]);
    expect(merged.tabName).toBeNull();
  });

  it("does not ask again about a tab name kept below a picture", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const pictured = await file("1.docx", { paragraphs: [{ runs: "", image: { png } }, { runs: "分頁 1", style: "Heading1" }, { runs: "正文。" }] });
    const docx = await mergeDocx([{ ...pictured, keepTabNames: true }, await file("2.docx", ["山路", "正文。"])]);
    const merged = await build({ docx, meta: { title: "書", author: "某" }, options: { dropTabName: true } });
    expect(merged.tabName).toBeNull();
    expect(merged.outline.map(({ title }) => title)).toEqual(["分頁 1", "山路"]);
  });

  it("reads a title as the builder will, without web-hidden text or ruby annotations", async () => {
    const ruby = "<w:r><w:ruby><w:rubyPr/><w:rt><w:r><w:t>かんじ</w:t></w:r></w:rt><w:rubyBase><w:r><w:t>漢字</w:t></w:r></w:rubyBase></w:ruby></w:r>";
    const files = [
      await file("1.docx", { paragraphs: [{ runs: [{ text: "網頁不顯示", webHidden: true }] }, { runs: "晨霧" }, { runs: "正文。" }] }),
      await file("2.docx", { paragraphs: [{ runs: "", raw: ruby }, { runs: "正文。" }] }),
    ];
    expect((await planMerge(files)).parts.map((part) => part.title)).toEqual(["晨霧", "漢字"]);
    expect((await chaptersOf(...files)).map((chapter) => chapter.title)).toEqual(["晨霧", "漢字"]);
  });

  it("takes a heading out of a single-cell table, but not the first words of a box", async () => {
    const files = [
      await file("1 甲.docx", { paragraphs: [{ frame: [{ runs: "渡口", style: "Heading1" }], borders: "nil" }, { runs: "正文。" }] }),
      await file("2 乙.docx", { paragraphs: [{ frame: [{ runs: "山不來就我" }] }, { runs: "正文。" }] }),
      await file("3 丙.docx", { paragraphs: [{ frame: [{ runs: "舊城" }], borders: "nil" }, { runs: "正文。" }] }),
    ];
    const titles = ["渡口", "乙", "舊城"];
    expect((await planMerge(files)).parts.map((part) => part.title)).toEqual(titles);
    expect((await chaptersOf(...files)).map((chapter) => chapter.title)).toEqual(titles);
  });

  it("knows an outline, whose lines name the other files", async () => {
    const { parts } = await planMerge([
      await file("0 大綱.docx", ["大綱", "1.1 渡口的燈：某甲", "1.2 山中來信：某乙"]),
      await file("1.1.docx", ["渡口的燈", "正文。"]),
      await file("1.2.docx", ["山中來信", "想起渡口的燈，也想起一條路。", "又一段。", "再一段。"]),
    ]);
    expect(parts.map((part) => part.isOutline)).toEqual([true, false, false]);
    const named = await planMerge([await file("0 大綱.docx", ["內容", "一", "二"]), await file("1.docx", ["目錄", "甲"]), await file("2.docx", ["大綱之外", "正文"])]);
    expect(named.parts.map((part) => part.isOutline)).toEqual([true, true, false]);
  });

  it("takes in a file that opens with a list of contents and goes on with the text", async () => {
    const { parts } = await planMerge([
      await file("1.docx", ["目錄", "渡口\t1", "燈塔\t9", "渡口", "雨下了整夜。", "燈塔", "天亮才停。"]),
      await file("2.docx", ["後記", "寫於雨後。"]),
    ]);
    expect(parts.map((part) => [part.name, part.isOutline])).toEqual([["1.docx", false], ["2.docx", false]]);
    for (const said of ["It rained all night.", "雨下了整夜。16", "雨下了整夜。¹", "雨下了整夜。16、17", "雨下了整夜．16", "雨下了整夜。", "雨還在下……", "「雨還在下⋯⋯」", "It rained all night..."]) {
      const lines = ["目錄", "渡口故事 1", "燈塔故事 9", "後記故事 10", "渡口故事", said];
      const names = await planMerge([await file("甲.docx", ["渡口故事"]), await file("乙.docx", ["燈塔故事"]), await file("丙.docx", ["後記故事"]), await file("丁.docx", lines)]);
      expect(names.parts[0]).toMatchObject({ name: "丁.docx", isOutline: false });
    }
    for (const title of ["目　錄", "【目錄】", "Contents"]) {
      const spaced = await planMerge([await file("甲.docx", ["渡口故事"]), await file("乙.docx", ["燈塔故事"]), await file("丁.docx", [title, "渡口故事 1", "燈塔故事 9", "渡口故事", "雨下了整夜。"])]);
      expect(spaced.parts[0]).toMatchObject({ name: "丁.docx", isOutline: false });
    }
    const led = await planMerge([await file("甲.docx", ["渡口故事"]), await file("丁.docx", ["目錄", "渡口故事………", "渡口故事........"])]);
    expect(led.parts[0]).toMatchObject({ name: "丁.docx", isOutline: true });
    const dotted = await planMerge([await file("甲.docx", ["渡口故事"]), await file("丁.docx", ["目錄", "渡口故事．．．．．．．．", "渡口故事有人聽嗎？........"])]);
    expect(dotted.parts[0]).toMatchObject({ name: "丁.docx", isOutline: true });
    const only = await planMerge([await file("甲.docx", ["渡口故事"]), await file("丁.docx", ["目錄", "渡口故事 1", "走吧！16"])]);
    expect(only.parts[0]).toMatchObject({ name: "丁.docx", isOutline: true });
  });
});

describe("mergeDocx", () => {
  it("makes each file a chapter, in the order given", async () => {
    const { paragraphs } = await merged(
      await file("b.docx", ["乙篇", "乙文。"]),
      await file("a.docx", { paragraphs: [{ runs: "分頁 1", style: "Heading1" }, { runs: "甲篇", style: "Heading1" }, { runs: "甲文。" }] }),
      await file("丙篇.docx", ["一開始就是很長的正文。"]),
    );
    expect(paragraphs.map((p) => [p.text, p.headingLevel])).toEqual([
      ["乙篇", 1], ["乙文。", 0], ["甲篇", 1], ["甲文。", 0], ["丙篇", 1], ["一開始就是很長的正文。", 0],
    ]);
  });

  it("keeps each file's own styles where they share an id", async () => {
    const spec = (sizePt: number, defaultPt: number): DocSpec => ({
      docDefaultsSizePt: defaultPt,
      styles: [{ id: "Note", name: "Note", basedOn: "Normal", sizePt }],
      paragraphs: [{ runs: "篇名" }, { runs: "正文。" }, { runs: "按語。", style: "Note" }],
    });
    const { paragraphs } = await merged(await file("1.docx", spec(9, 12)), await file("2.docx", spec(10, 14)), await file("3.docx", spec(9, 12)));
    const at = (index: number) => [paragraphs[index]!.fontSizePt, paragraphs[index]!.styleId];
    expect([at(1), at(4), at(7)].map(([size]) => size)).toEqual([12, 14, 12]);
    expect([at(2)[0], at(5)[0], at(8)[0]]).toEqual([9, 10, 9]);
    expect(at(8)[1]).toBe(at(2)[1]);
  });

  it("keeps notes, pictures and lists with their own file", async () => {
    const spec = (word: string, png: Uint8Array): DocSpec => ({
      numbering: [{ numId: 1, fmt: "decimal" }],
      paragraphs: [
        { runs: `${word}篇` },
        { runs: `${word}文。`, footnotes: [{ afterRun: 0, text: `${word}註。` }] },
        { runs: "", image: { png } },
        { runs: `${word}項一`, list: { numId: 1, ilvl: 0 } },
        { runs: `${word}項二`, list: { numId: 1, ilvl: 0 } },
      ],
    });
    const docx = await mergeDocx([await file("1.docx", spec("甲", PNG_A)), await file("2.docx", spec("乙", PNG_B))]);
    expect([...(await openDocx(docx)).media.values()]).toEqual([PNG_A, PNG_B]);
    const { conservation, report, outline } = await build({ docx, cover: { data: COVER, mediaType: "image/png" }, meta: { title: "試", author: "員" } });
    expect(conservation.ok).toBe(true);
    expect(report.filter((item) => item.level === "red")).toEqual([]);
    expect(outline.map((entry) => entry.title)).toEqual(["甲篇", "乙篇"]);
    const { footnotes, document } = await openDocx(docx);
    expect(footnotes!.documentElement!.textContent).toBe("甲註。乙註。");
    const lists = Array.from(document.getElementsByTagName("w:numId"), (element) => element.getAttribute("w:val"));
    expect(lists[0]).toBe(lists[1]);
    expect(lists[2]).not.toBe(lists[0]);
  });

  it("keeps the notes above a title and the pictures at the end with their own file", async () => {
    const [first, second] = await chaptersOf(
      await file("1.docx", { paragraphs: [{ runs: "甲篇" }, { runs: "甲文。" }, { runs: "", image: { png: PNG_A } }] }),
      await file("2.docx", {
        paragraphs: [
          { runs: "", footnotes: [{ afterRun: 0, text: "乙註。" }] }, { runs: "", image: { png: PNG_B } }, { runs: "乙篇" }, { runs: "乙文。" },
        ],
      }),
    );
    expect(first!.html).toContain("image_001");
    expect(first!.html).not.toMatch(/乙註|image_002/);
    expect(second!.html).toContain("乙註");
    expect(second!.html.indexOf("image_002")).toBeGreaterThan(-1);
    expect(second!.html.indexOf("image_002")).toBeLessThan(second!.html.indexOf("<h1"));
  });

  it("keeps a picture above a title with it across an empty line", async () => {
    const [first, second] = await chaptersOf(
      await file("1.docx", ["甲篇", "甲文。"]),
      await file("2.docx", { paragraphs: [{ runs: "", image: { png: PNG_B } }, { runs: "" }, { runs: "乙篇" }, { runs: "乙文。" }] }),
    );
    expect(first!.html).not.toContain("<img");
    expect(second!.html).toMatch(/<img[^>]*>.*<h1>乙篇/s);
  });

  it("keeps a symbol above a title, to be reported, in its own chapter", async () => {
    const symbol = '<w:r><w:sym w:font="Wingdings" w:char="F04A"/></w:r>';
    const docx = await mergeDocx([
      await file("1.docx", ["甲篇", "甲文。"]),
      await file("2.docx", { paragraphs: [{ runs: "", image: { png: PNG_B } }, { runs: "", raw: symbol }, { runs: "乙篇" }, { runs: "乙文。" }] }),
    ]);
    expect((await analyze(docx)).report.map((item) => item.code)).toContain("symbol-dropped");
    const { chapters } = buildChapters(await openDocx(docx), { bookTitle: "試", splitLevel: 1, navLevel: 1 });
    expect(chapters.map((chapter) => chapter.html.includes("<img"))).toEqual([false, true]);
  });

  it("keeps each file's bookmarks apart, with the links and fields that lead to them", async () => {
    const char = (type: string) => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
    const field = (...parts: string[]) =>
      char("begin") + parts.map((part) => `<w:r><w:instrText xml:space="preserve">${part}</w:instrText></w:r>`).join("") + char("separate") + char("end");
    const raw =
      '<w:bookmarkStart w:id="0" w:name="PAGE"/><w:r><w:t>文</w:t></w:r><w:bookmarkEnd w:id="0"/>' +
      '<w:hyperlink w:anchor="PAGE"><w:r><w:t>見</w:t></w:r></w:hyperlink><w:fldSimple w:instr=" PAGEREF PAGE \\h "/>' +
      field(" REF PA", "GE \\h ") + field('HYPERLINK \\l "PAGE"') + field("PAGE \\* MERGEFORMAT") + field('HYPERLINK "https://example.com/" \\l "PAGE"');
    const one = (name: string, title: string) => file(name, { paragraphs: [{ runs: title }, { runs: "", raw }] });
    const { document } = await openDocx(await mergeDocx([await one("1.docx", "甲篇"), await one("2.docx", "乙篇")]));
    const values = (element: string, attribute: string) =>
      Array.from(document.getElementsByTagName(`w:${element}`), (found) => found.getAttribute(`w:${attribute}`)!);
    const ids = values("bookmarkStart", "id");
    expect(new Set(ids).size).toBe(ids.length);
    expect(values("bookmarkEnd", "id").sort()).toEqual([...ids].sort());
    const own = values("bookmarkStart", "name").filter((name) => !name.startsWith("_MergedFile"));
    expect(own[0]).toBe("PAGE");
    expect(own[1]).toMatch(/^_Merged\d+$/);
    expect(values("hyperlink", "anchor")).toEqual(own);
    expect(values("fldSimple", "instr")).toEqual(own.map((name) => ` PAGEREF ${name} \\h `));
    const texts = Array.from(document.getElementsByTagName("w:instrText"), (found) => found.textContent).join("|");
    const rest = '|PAGE \\* MERGEFORMAT|HYPERLINK "https://example.com/" \\l "PAGE"';
    expect(texts).toBe(` REF PA|GE \\h |HYPERLINK \\l "PAGE"${rest}| REF ${own[1]} \\h ||HYPERLINK \\l "${own[1]}"${rest}`);
  });

  it("gives a renamed bookmark a name no file has", async () => {
    const one = (name: string, ...names: string[]) =>
      file(name, {
        paragraphs: [{ runs: "篇名" }, { runs: "文", raw: names.map((own, i) => `<w:bookmarkStart w:id="${i}" w:name="${own}"/><w:bookmarkEnd w:id="${i}"/>`).join("") }],
      });
    const taken = Array.from({ length: 9 }, (_, i) => `_Merged${i}`);
    const { document } = await openDocx(await mergeDocx([await one("1.docx", "target"), await one("2.docx", "target", ...taken)]));
    const names = Array.from(document.getElementsByTagName("w:bookmarkStart"), (start) => start.getAttribute("w:name"));
    expect(new Set(names).size).toBe(names.length);
  });

  it("drops the section settings within a file, whose headers are not carried over", async () => {
    const section = '<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rId_styles"/></w:sectPr></w:pPr><w:r><w:t>甲文。</w:t></w:r></w:p>';
    const docx = await mergeDocx([await file("1.docx", { paragraphs: [{ runs: "甲篇" }, { raw: section }] })]);
    const xml = await (await JSZip.loadAsync(docx)).file("word/document.xml")!.async("string");
    expect(xml).toContain("甲文。");
    expect(xml).not.toMatch(/sectPr|headerReference/);
  });

  it("opens a chapter for a file that starts with a marker or a Title of outline level 1", async () => {
    const chapters = await chaptersOf(
      await file("1 甲.docx", ["甲篇", "甲文。"]),
      await file("2 乙.docx", ["[box]", "題", "乙文。", "[/box]"]),
      await file("3 丙.docx", { styles: [{ id: "Title", name: "Title", outlineLvl: 0 }], paragraphs: [{ runs: "丙篇", style: "Title" }, { runs: "丙文。" }] }),
    );
    expect(chapters.map((chapter) => chapter.title)).toEqual(["甲篇", "乙", "丙篇"]);
    expect(chapters[1]!.html).toMatch(/<div class="box">.*題.*乙文。/s);
  });

  it("keeps hidden what the style of a title hides", async () => {
    const [, second] = await chaptersOf(
      await file("1.docx", ["甲篇", "甲文。"]),
      await file("2.docx", {
        styles: [{ id: "Secret", name: "Secret", vanish: true }],
        paragraphs: [{ runs: [{ text: "藏" }, { text: "乙篇", vanish: false }], style: "Secret" }, { runs: "乙文。" }],
      }),
    );
    expect(second!.title).toBe("乙篇");
  });

  it("names the media type of an SVG picture", async () => {
    const one = await file("1.docx", { paragraphs: [{ runs: "甲篇" }, { runs: "", image: { png: PNG_A } }] });
    const data = await rewritten(one.data, async (zip) => {
      const path = "word/_rels/document.xml.rels";
      zip.file(path, (await zip.file(path)!.async("string")).replace("image1.png", "image1.svg"));
      zip.file("word/media/image1.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
    });
    const types = (await JSZip.loadAsync(await mergeDocx([{ name: "1.docx", data }]))).file("[Content_Types].xml")!;
    expect(await types.async("string")).toContain('Extension="svg" ContentType="image/svg+xml"');
  });

  it("keeps apart pictures whose relationship ids differ only by a sign", async () => {
    const one = await file("1.docx", { paragraphs: [{ runs: "甲篇" }, { runs: "", image: { png: PNG_A } }, { runs: "", image: { png: PNG_B } }] });
    const data = await rewritten(one.data, async (zip) => {
      for (const path of ["word/document.xml", "word/_rels/document.xml.rels"]) {
        zip.file(path, (await zip.file(path)!.async("string")).replaceAll("rIdImage2", "rIdImage-1"));
      }
    });
    expect([...(await openDocx(await mergeDocx([{ name: "1.docx", data }]))).media.values()]).toEqual([PNG_A, PNG_B]);
  });

  it("carries the links and pictures of the notes", async () => {
    const one = async (name: string, png: Uint8Array): Promise<MergeFile> => {
      const { data } = await file(name, {
        paragraphs: [
          { runs: "篇名" },
          { runs: "文。", footnotes: [{ afterRun: 0, text: { raw: '<w:p><w:hyperlink r:id="rId1"><w:r><w:t>連結</w:t></w:r></w:hyperlink><w:r><w:drawing><a:blip r:embed="rId2"/></w:drawing></w:r></w:p>' } }] },
        ],
      });
      const rel = (id: string, type: string, target: string) =>
        `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"`;
      return {
        name,
        data: await rewritten(data, async (zip) => {
          zip.file("word/media/note.png", png);
          zip.file(
            "word/_rels/footnotes.xml.rels",
            `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "hyperlink", `https://example.com/${name}`)} TargetMode="External"/>${rel("rId2", "image", "media/note.png")}/></Relationships>`,
          );
        }),
      };
    };
    const zip = await JSZip.loadAsync(await mergeDocx([await one("1.docx", PNG_A), await one("2.docx", PNG_B)]));
    const notes = await zip.file("word/footnotes.xml")!.async("string");
    const rels = new Map((await readRels(zip, "word/footnotes.xml")).map((rel) => [rel.id, rel.target]));
    const used = (name: string) => [...notes.matchAll(new RegExp(`r:${name}="([^"]+)"`, "g"))].map(([, id]) => rels.get(id!)!);
    expect(used("id")).toEqual(["https://example.com/1.docx", "https://example.com/2.docx"]);
    expect(await Promise.all(used("embed").map((path) => zip.file(path)!.async("uint8array")))).toEqual([PNG_A, PNG_B]);
  });

  it("still reports what a file holds that the EPUB cannot", async () => {
    const { report } = await merged(
      await file("1.docx", ["甲篇", "甲文。"]),
      await file("2.docx", {
        endnotes: ["尾註。"],
        paragraphs: [{ runs: "乙篇" }, { table: [["一", "二"]] }, { runs: "文", raw: '<w:r><w:endnoteReference w:id="1"/></w:r>' }],
      }),
    );
    expect(report.filter((item) => item.level === "red").map((item) => item.code).sort()).toEqual(["endnotes-present", "table-present"]);
  });
});
