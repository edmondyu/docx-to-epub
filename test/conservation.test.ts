import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { BLOCK_CLASS } from "../src/build/markers.js";
import { norm } from "../src/conservation/blocks.js";
import { SequenceMatcher, compare } from "../src/conservation/compare.js";
import { checkConservation } from "../src/index.js";
import { build } from "../src/node.js";
import { autolink } from "../src/text/autolink.js";
import { normalizeDashes, panguSpace } from "../src/text/pangu.js";
import { applyHouseTypo } from "../src/text/typo.js";
import type { Chapter, ConservationOptions, ConservationResult } from "../src/types.js";
import { epubOf } from "./helpers/book.js";
import { makeDocx, type DocSpec, type ParaSpec } from "./helpers/make-docx.js";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

type Mutate = (chapters: Chapter[]) => void;

async function check(
  spec: DocSpec | ParaSpec[],
  mutate?: Mutate,
  opts?: ConservationOptions,
): Promise<ConservationResult> {
  const docx = await makeDocx(Array.isArray(spec) ? { paragraphs: spec } : spec);
  return checkConservation(docx, await epubOf(docx, { mutate }), opts);
}

const BOOK: ParaSpec[] = [
  { runs: "第一章　起點", style: "Heading1" },
  { runs: "清晨的碼頭上只有賣魚的老伯在收拾攤檔。" },
  { runs: "海風吹過，帶來一陣陣咸濕的氣味和遠處渡輪的汽笛聲。" },
  { runs: "她提著行李箱，沿著石級慢慢走到候船室門前。" },
  { runs: "第二章　渡海", style: "Heading1" },
  { runs: "船艙裡坐滿了趕早班的上班族，人人低頭看著手機。" },
  { runs: "窗外的海面泛著銀光，對岸的高樓漸漸清晰起來。" },
  { runs: "抵岸時，天色已經完全亮了。" },
];

const edit = (i: number, from: string | RegExp, to: string): Mutate => (chapters) => {
  chapters[i]!.html = chapters[i]!.html.replace(from, to);
};

describe("checkConservation", () => {
  it("passes an EPUB built from the same docx", async () => {
    const result = await check(BOOK);
    expect(result).toEqual({ ok: true, ledger: { deleted: 0, added: 0 }, findings: [] });
  });

  it("reports a paragraph the EPUB added", async () => {
    const result = await check(BOOK, edit(0, "<p>海風", "<p>這是原稿沒有的一整段多出來的文字。</p>\n<p>海風"));
    expect(result.ok).toBe(false);
    expect(result.ledger.added).toBeGreaterThan(0);
    expect(result.ledger.deleted).toBe(0);
    const added = result.findings.filter((f) => f.kind === "text-added");
    expect(added.map((f) => f.text)).toEqual(["這是原稿沒有的一整段多出來的文字。"]);
    expect(added[0]!.where).toContain("chapter_001.xhtml");
  });

  it("reports a paragraph the EPUB deleted", async () => {
    const result = await check(BOOK, edit(1, /<p>窗外[^<]*<\/p>\n/, ""));
    expect(result.ok).toBe(false);
    expect(result.ledger).toEqual({ deleted: Array.from("窗外的海面泛著銀光，對岸的高樓漸漸清晰起來。").length, added: 0 });
    expect(result.findings).toEqual([
      expect.objectContaining({ kind: "text-deleted", text: "窗外的海面泛著銀光,對岸的高樓漸漸清晰起來。" }),
    ]);
    expect(result.findings[0]!.where).toContain("chapter_002.xhtml");
  });

  it("reports a paragraph the EPUB holds twice as a count mismatch", async () => {
    const line = "<p>她提著行李箱，沿著石級慢慢走到候船室門前。</p>";
    const result = await check(BOOK, edit(0, line, `${line}\n${line}`));
    expect(result.ok).toBe(false);
    expect(result.findings).toContainEqual(
      expect.objectContaining({ kind: "count-mismatch", text: "她提著行李箱,沿著石級慢慢走到候船室門前。" }),
    );
  });

  it("finds nothing when the text is the same but split into other blocks", () => {
    const blocks = (...texts: string[]) => texts.map((n) => ({ where: "", tag: "p", text: n, n }));
    expect(compare(blocks("甲乙丙丁戊己庚辛", "甲乙丙丁戊己庚辛"), blocks("甲乙丙丁戊己庚辛", "甲乙丙丁", "戊己庚辛"), 8)).toEqual([]);
  });

  it("keeps a short where: a chapter file and at most 20 characters of text", async () => {
    const long = "這是一段很長很長的多出來的文字，長度遠遠超過二十個字，不應該整段印在位置裡。";
    const result = await check(BOOK, edit(0, "<p>海風", `<p>${long}</p>\n<p>海風`));
    const where = result.findings[0]!.where;
    expect(where).toMatch(/^chapter_001\.xhtml/);
    expect(where.length).toBeLessThanOrEqual("chapter_001.xhtml".length + 24);
    expect(where).not.toContain(long);
  });

  it("reports a moved paragraph as text-moved, which does not fail the check", async () => {
    const line = /<p>清晨[^<]*<\/p>\n/;
    const result = await check(BOOK, (chapters) => {
      const moved = line.exec(chapters[0]!.html)![0];
      chapters[0]!.html = chapters[0]!.html.replace(line, "");
      chapters[1]!.html = chapters[1]!.html.replace("<p>抵岸", `${moved}<p>抵岸`);
    });
    expect(result.ok).toBe(true);
    expect(result.ledger).toEqual({ deleted: 0, added: 0 });
    expect(result.findings).toEqual([expect.objectContaining({ kind: "text-moved" })]);
    expect(result.findings[0]!.where).toContain("chapter_002.xhtml");
  });

  it("fails on scrambled text, which deletes and adds nothing in the ledger", async () => {
    const line = "海風吹過，帶來一陣陣咸濕的氣味和遠處渡輪的汽笛聲。";
    const scrambled = Array.from(line).reverse().join("");
    const result = await check(BOOK, edit(0, line, scrambled));
    expect(result.ledger).toEqual({ deleted: 0, added: 0 });
    expect(result.findings.map((finding) => finding.kind)).toContain("text-deleted");
    expect(result.ok).toBe(false);
  });

  it("counts a short change in the ledger even below minRun", async () => {
    const result = await check(BOOK, edit(0, "老伯", "老伯伯伯"));
    expect(result.ok).toBe(false);
    expect(result.ledger).toEqual({ deleted: 0, added: 2 });
    expect(result.findings).toEqual([]);
    const fine = await check(BOOK, edit(0, "老伯", "老伯伯伯"), { minRun: 1 });
    expect(fine.findings).toEqual([expect.objectContaining({ kind: "text-added", text: "伯伯" })]);
  });

  it("does not count a note number joined onto its note text", async () => {
    const result = await check([
      { runs: "第一章", style: "Heading1" },
      { runs: "正文第一段有一個註腳。", footnotes: [{ afterRun: 0, text: "註腳的內容寫在這裡。" }] },
      { runs: "第二段也有註腳123。", footnotes: [{ afterRun: 0, text: "1999年的第二個註腳。" }] },
      { runs: "第二章", style: "Heading1" },
      { runs: "第二章的正文。", footnotes: [{ afterRun: 0, text: "第三個註腳。" }] },
    ]);
    expect(result).toEqual({ ok: true, ledger: { deleted: 0, added: 0 }, findings: [] });
  });

  it("reports a footnote the EPUB lost", async () => {
    const result = await check(
      [
        { runs: "第一章", style: "Heading1" },
        { runs: "正文第一段有一個註腳。", footnotes: [{ afterRun: 0, text: "註腳的內容寫在這裡，不可遺失。" }] },
      ],
      edit(0, "註腳的內容寫在這裡，不可遺失。", ""),
    );
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([
      expect.objectContaining({ kind: "text-deleted", text: "註腳的內容寫在這裡,不可遺失。" }),
    ]);
  });

  it("excludes Word hidden text, as the Python regression test does", async () => {
    const HID = "尸人竹女﷽﷽﷽";
    const spec: DocSpec = {
      styles: [{ id: "HiddenChar", name: "HiddenChar", type: "character", vanish: true }],
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        { runs: [{ text: "藥物「花勿狂」（Pharmakon）" }, { text: HID, vanish: true }, { text: "。每人服用的配方都不同。" }] },
        { runs: [{ text: "整段隱藏的編者備註", vanish: true }], markVanish: true },
        {
          runs: [
            { text: "樂園" },
            { text: "果尸人竹女", style: "HiddenChar" },
            { text: "就在這裡。" },
            { text: "仍然可見", style: "HiddenChar", vanish: false },
          ],
        },
        { runs: [{ text: "目錄條目" }, { text: "123", webHidden: true }] },
        {
          runs: "尾段。",
          footnotes: [{ afterRun: 0, text: [{ text: "注文可見" }, { text: "注文隱藏", vanish: true }] }],
        },
      ],
    };
    expect(await check(spec, undefined, { minRun: 1 })).toEqual({
      ok: true,
      ledger: { deleted: 0, added: 0 },
      findings: [],
    });
  });

  it("reports hidden text that leaked into the EPUB as added", async () => {
    const result = await check(
      [
        { runs: "第一章", style: "Heading1" },
        { runs: [{ text: "看得見的句子。" }, { text: "編者的隱藏備註文字", vanish: true }] },
      ],
      edit(0, "看得見的句子。", "看得見的句子。編者的隱藏備註文字"),
    );
    expect(result.ok).toBe(false);
    expect(result.findings).toEqual([expect.objectContaining({ kind: "text-added", text: "編者的隱藏備註文字" })]);
  });

  it("excludes deleted and moved-from tracked changes", async () => {
    const result = await check([
      { runs: "第一章", style: "Heading1" },
      {
        runs: [
          { text: "保留的文字，" },
          { text: "刪除了的修訂文字", revision: "del" },
          { text: "搬走了的修訂文字", revision: "moveFrom" },
          { text: "插入的修訂文字。", revision: "ins" },
        ],
      },
      { runs: [{ text: "搬到這裡的文字。", revision: "moveTo" }] },
    ]);
    expect(result).toEqual({ ok: true, ledger: { deleted: 0, added: 0 }, findings: [] });
  });

  it("reads text-bearing alternate content once on both sides", async () => {
    const result = await check([
      { runs: "第一章", style: "Heading1" },
      {
        runs: "前面的文字，",
        raw:
          '<mc:AlternateContent><mc:Choice Requires="w14"><w:r><w:t>選擇裡的文字。</w:t></w:r></mc:Choice>' +
          "<mc:Fallback><w:r><w:t>選擇裡的文字。</w:t></w:r></mc:Fallback></mc:AlternateContent>",
      },
    ]);
    expect(result).toEqual({ ok: true, ledger: { deleted: 0, added: 0 }, findings: [] });
  });

  it("counts table text, so a table v1 drops is reported deleted", async () => {
    const result = await check([
      { runs: "第一章", style: "Heading1" },
      { runs: "表格之前的段落。" },
      { table: [["第一格的文字內容", "第二格的文字內容"]] },
      { runs: "表格之後的段落。" },
    ]);
    expect(result.ok).toBe(false);
    expect(result.ledger.deleted).toBe(Array.from("第一格的文字內容第二格的文字內容").length);
    expect(result.findings.map((f) => f.kind)).toEqual(["text-deleted"]);
    expect(result.findings[0]!.text).toBe("第一格的文字內容第二格的文字內容");
  });

  it("counts text-box text once, so a text box v1 drops is reported deleted", async () => {
    const docx = await makeDocx({
      paragraphs: [{ runs: "第一章", style: "Heading1" }, { runs: "錨定文字框的段落。" }],
    });
    const zip = await JSZip.loadAsync(docx);
    const box =
      '<w:txbxContent><w:p><w:r><w:t>文字框裡面的一句話。</w:t></w:r></w:p></w:txbxContent>';
    const xml = (await zip.file("word/document.xml")!.async("string")).replace(
      "錨定文字框的段落。</w:t></w:r>",
      "錨定文字框的段落。</w:t></w:r>" +
        '<w:r><mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
        `<mc:Choice Requires="wps"><w:drawing><wps:txbx xmlns:wps="urn:wps">${box}</wps:txbx></w:drawing></mc:Choice>` +
        `<mc:Fallback><w:pict><v:textbox xmlns:v="urn:schemas-microsoft-com:vml">${box}</v:textbox></w:pict></mc:Fallback>` +
        "</mc:AlternateContent></w:r>",
    );
    zip.file("word/document.xml", xml);
    const withBox = await zip.generateAsync({ type: "uint8array" });
    const result = await checkConservation(withBox, await epubOf(withBox));
    expect(result.ok).toBe(false);
    expect(result.ledger).toEqual({ deleted: Array.from("文字框裡面的一句話。").length, added: 0 });
  });

  it("drops author markers on the source side", async () => {
    const result = await check([
      { runs: "第一章", style: "Heading1" },
      { runs: "[kicker]" },
      { runs: "章前的引言一句。" },
      { runs: "[poem]" },
      { runs: "床前明月光" },
      { runs: "疑是地上霜" },
      { runs: "[/poem]" },
      { runs: "[gap]" },
      { runs: "[gap:height-3em]" },
      { runs: "[gap] 這段文字跟在 gap 後面" },
      { runs: "[tight]緊貼下一段的文字。" },
      { runs: "[u:text-center]置中的一行字。" },
      { runs: "[cap] [u:text-center] 圖說文字。" },
      { runs: "[box]" },
      { runs: "方框裡的文字。" },
      { runs: "[/box]" },
      { runs: "[tip]" },
      { runs: "提示裡的文字。" },
      { runs: "[/tip]" },
      { runs: "[newpage]" },
      { runs: "新一頁的文字。" },
      { runs: "第二章", style: "Heading1" },
      { runs: "[hide-title]" },
      { runs: "[keepimg]" },
      { runs: "第二章的正文。", image: { png: PNG } },
      { runs: "[colophon]" },
      { runs: "版權頁的文字。" },
      { runs: "[/colophon]" },
    ]);
    expect(result).toEqual({ ok: true, ledger: { deleted: 0, added: 0 }, findings: [] });
  });

  it("counts image-paragraph text from the body, not the alt", async () => {
    const result = await check([
      { runs: "第一章", style: "Heading1" },
      { runs: "相片下的說明文字。", image: { png: PNG } },
      { runs: "", image: { png: PNG, alt: "只在替代文字裡的描述" } },
    ]);
    expect(result).toEqual({ ok: true, ledger: { deleted: 0, added: 0 }, findings: [] });
  });

  it("passes a chapter run through the house passes", async () => {
    const result = await check(
      [
        { runs: "第一章", style: "Heading1" },
        { runs: "他在2024年讀了T.S.艾略特的詩，覺得90%是天書。" },
        { runs: "Tom’s book 和 rock’n’roll 都是英文。" },
        { runs: "他停了一下⋯⋯然後說——好吧。" },
        { runs: "電話號碼是O二二七O八八。" },
        { runs: "詳見https://example.com/path一文。", footnotes: [{ afterRun: 0, text: "註文English混排。" }] },
      ],
      (chapters) => {
        for (const chapter of chapters) {
          const spaced = chapter.html.replace(/>([^<]+)</g, (_, text: string) =>
            `>${normalizeDashes(panguSpace(text, { dash: "space", ellipsis: "space" }), "double")}<`,
          );
          chapter.html = applyHouseTypo(autolink(spaced).html).xhtml;
        }
      },
      { minRun: 1 },
    );
    expect(result).toEqual({ ok: true, ledger: { deleted: 0, added: 0 }, findings: [] });
  });

  it("ignores the nav document and page titles", async () => {
    const result = await check(BOOK, (chapters) => {
      chapters[0]!.title = "一個不同的標題文字";
    });
    expect(result.ok).toBe(true);
  });
});

describe("norm", () => {
  it("folds width, drops whitespace and zero-width marks", () => {
    expect(norm(" Ａ\u3000B\u200bC\u00ad\ufeff\u2028D\n")).toBe("ABCD");
  });

  it("drops every marker of the build vocabulary", () => {
    for (const block of Object.keys(BLOCK_CLASS)) {
      expect(norm(`[${block}]`)).toBe("");
      expect(norm(`[/${block}]`)).toBe("");
    }
    for (const line of ["[newpage]", "[kicker]", "[keepimg]", "[hide-title]", "[plate-title]", "[gap]", "[gap:a b]"]) {
      expect(norm(line)).toBe("");
    }
    expect(norm("[cap] [u:text-center x] 字 [tight]")).toBe("字");
    expect(norm("[pic-12]")).toBe("");
    expect(norm("[gap] 字")).toBe("字");
    expect(norm("[unknown]")).toBe("[unknown]");
  });

  it("folds the glyph rewrites of the house passes", () => {
    expect(norm("Tom’s")).toBe(norm("Tom's"));
    expect(norm("‘a")).toBe(norm("'a"));
    expect(norm("⋯⋯")).toBe(norm("……"));
    expect(norm("—")).toBe(norm("——"));
  });
});

describe("SequenceMatcher", () => {
  // Expected values are Python difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes().
  it("matches difflib opcodes", () => {
    expect(new SequenceMatcher(Array.from("qabxcd"), Array.from("abycdf")).getOpcodes()).toEqual([
      ["delete", 0, 1, 0, 0],
      ["equal", 1, 3, 0, 2],
      ["replace", 3, 4, 2, 3],
      ["equal", 4, 6, 3, 5],
      ["insert", 6, 6, 5, 6],
    ]);
    expect(new SequenceMatcher(["a", "b", "c", "d"], ["a", "x", "c", "d", "b"]).getOpcodes()).toEqual([
      ["equal", 0, 1, 0, 1],
      ["replace", 1, 2, 1, 2],
      ["equal", 2, 4, 2, 4],
      ["insert", 4, 4, 4, 5],
    ]);
  });
});

describe("checkConservation with changes the build makes", () => {
  it("takes a separator after a marker as the one it is", async () => {
    for (const line of ["[tight]*****", "[tight]-----"]) expect(await check([...BOOK, { runs: line }])).toMatchObject({ ok: true });
  });

  it("allows the marks of the titles given to go, and no others", async () => {
    const book: ParaSpec[] = [{ runs: "《渡口》", style: "Heading1" }, { runs: "《渡口》" }, { runs: "正文" }];
    const without = (tag: string): Mutate => (chapters) => {
      for (const chapter of chapters) chapter.html = chapter.html.replace(`<${tag}>《渡口》</${tag}>`, `<${tag}>渡口</${tag}>`);
    };
    const opts = { strippedTitles: ["《渡口》"] };
    expect(await check(book, without("h1"), opts)).toMatchObject({ ok: true });
    expect(await check(book, without("h1"))).toMatchObject({ ok: false });
    expect(await check(book, (chapters) => { without("h1")(chapters); without("p")(chapters); }, opts)).toMatchObject({ ok: false });
  });
});

describe("lines left out as the author chose", () => {
  const LINES = ["目錄", "渡口的早晨", "夜航船", "燈塔下"];
  const spec = (more: Partial<ParaSpec>): ParaSpec[] => [...LINES.map((runs, i) => ({ runs, ...(i === 1 ? more : {}) })), ...BOOK];
  // Whatever the builder took the lines for, all of what they hold is gone.
  const cut: Mutate = (chapters) => {
    for (const chapter of chapters) for (const line of LINES) chapter.html = chapter.html.replace(new RegExp(`<p[^>]*>${line}.*?</p>`), "");
  };

  it("take only their own words", async () => {
    expect(await check(spec({}), cut, { droppedPages: [{ lines: LINES }] })).toMatchObject({ ok: true, findings: [] });
  });

  it.each<[string, Partial<ParaSpec>]>([
    ["a picture", { image: { png: PNG } }],
    ["an object", { raw: "<w:r><w:object/></w:r>" }],
    ["an equation", { raw: "<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>" }],
    ["a note", { footnotes: [{ afterRun: 0, text: "" }] }],
  ])("fail the check where %s goes with them", async (_, more) => {
    const result = await check(spec(more), cut, { droppedPages: [{ lines: LINES }] });
    expect(result.ok).toBe(false);
    expect(result.findings).toContainEqual({ kind: "object-deleted", text: "渡口的早晨", where: "渡口的早晨" });
  });

  it("are red in the report, by what was lost rather than the text", async () => {
    const lines = ["目錄", "起點 11", "渡海 25", "夜航 39"].map((runs, i): ParaSpec => ({ runs, ...(i === 2 ? { raw: "<w:r><w:object/></w:r>" } : {}) }));
    const docx = await makeDocx({ paragraphs: [...lines, ...BOOK] });
    const run = async (dropContentsPages: boolean) => (await build({ docx, meta: { title: "書", author: "某" }, options: { dropContentsPages } })).report;
    expect(await run(true)).toContainEqual(expect.objectContaining({ level: "red", code: "content-dropped", detail: "渡海 25" }));
    expect((await run(true)).map(({ code }) => code)).not.toContain("conservation-failed");
    expect((await run(false)).map(({ code }) => code)).not.toContain("content-dropped");
  });

  it("count what stands in a paragraph without words", async () => {
    const paragraphs = [{ runs: "", image: { png: PNG } }, ...BOOK];
    const cutPicture: Mutate = (chapters) => {
      for (const chapter of chapters) chapter.html = chapter.html.replace(/<img[^>]*>/, "");
    };
    expect(await check(paragraphs, cutPicture, { droppedPages: [{ lines: [""], paragraphs: [0] }] })).toMatchObject({ ok: false, findings: [{ kind: "object-deleted" }] });
  });

  it("name the line whose text box went with it", async () => {
    const boxed = "<w:r><w:pict><v:shape xmlns:v=\"urn:schemas-microsoft-com:vml\"><v:textbox><w:txbxContent><w:p><w:r><w:t>框內的字</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r>";
    const lines = ["目錄", "起點 11", "渡海 25", "夜航 39"].map((runs, i): ParaSpec => ({ runs, ...(i === 2 ? { raw: boxed } : {}) }));
    const docx = await makeDocx({ paragraphs: [...lines, ...BOOK] });
    const { report, contentsPages } = await build({ docx, meta: { title: "書", author: "某" }, options: { dropContentsPages: true } });
    expect(contentsPages[0]!.lines).toHaveLength(4);
    expect(report).toContainEqual(expect.objectContaining({ level: "red", code: "content-dropped" }));
  });

  it("are told from an earlier copy that stays, picture and all", async () => {
    const list = (more: Partial<ParaSpec>): ParaSpec[] => ["目錄", "起點 11", "渡海 25", "夜航 39"].map((runs, i) => ({ runs, ...(i ? {} : more) }));
    const run = async (first: Partial<ParaSpec>, second: Partial<ParaSpec>) => {
      const docx = await makeDocx({ paragraphs: [...list(first), { runs: "以下再列一次。" }, ...list(second), ...BOOK] });
      return build({ docx, meta: { title: "書", author: "某" }, options: { dropContentsPages: true } });
    };
    for (const [first, second] of [[{ image: { png: PNG } }, {}], [{}, { image: { png: PNG } }]] as const) {
      const { contentsPages, conservation } = await run(first, second);
      expect(contentsPages).toHaveLength(1);
      expect(conservation).toMatchObject({ ok: true, findings: [] });
    }
  });
});
