import { describe, expect, it } from "vitest";
import type { Element } from "@xmldom/xmldom";
import { buildChapters } from "../../src/build/chapters.js";
import { docxBlocks } from "../../src/conservation/blocks.js";
import { stripHidden } from "../../src/docx/hidden.js";
import { openDocx } from "../../src/docx/package.js";
import { StyleResolver } from "../../src/docx/styles.js";
import { W, wText } from "../../src/docx/xml.js";
import { makeDocx, type DocSpec } from "../helpers/make-docx.js";

const HIDDEN = "尸人竹女﷽﷽﷽";

const paragraphTexts = (root: Element): string[] =>
  Array.from(root.getElementsByTagNameNS(W, "p"), wText);

async function strip(spec: DocSpec) {
  const pkg = await openDocx(await makeDocx(spec));
  const styles = new StyleResolver(pkg.styles);
  const root = pkg.document.documentElement!;
  const result = stripHidden(root, styles);
  return { pkg, styles, result, texts: paragraphTexts(root) };
}

const HIDDEN_CHAR = { id: "HiddenChar", name: "HiddenChar", type: "character", vanish: true } as const;

// The document of test_hidden_text.py.
const SOURCE: DocSpec = {
  styles: [HIDDEN_CHAR],
  paragraphs: [
    { runs: "第一章", style: "Heading1" },
    {
      runs: [
        { text: "藥物「花勿狂」（Pharmakon）" },
        { text: HIDDEN, vanish: true },
        { text: "。每人服用的配方都不同。" },
      ],
    },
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

describe("stripHidden", () => {
  it("removes a hidden run mid-sentence", async () => {
    const { texts } = await strip(SOURCE);
    expect(texts).toContain("藥物「花勿狂」（Pharmakon）。每人服用的配方都不同。");
  });

  it("removes a wholly hidden paragraph", async () => {
    const { texts, result } = await strip(SOURCE);
    expect(texts).toHaveLength(5);
    expect(texts.join("")).not.toContain("整段隱藏的編者備註");
    expect(result.keptHiddenMarks).toEqual([]);
  });

  it("removes character-style hidden text, keeping a run that overrides it with val=0", async () => {
    const { texts } = await strip(SOURCE);
    expect(texts).toContain("樂園就在這裡。仍然可見");
  });

  it("removes webHidden text", async () => {
    const { texts, result } = await strip(SOURCE);
    expect(texts).toContain("目錄條目");
    expect(result.removals.filter((r) => r.kind === "webHidden")).toEqual([
      { kind: "webHidden", paragraph: 4, chars: 3, preview: "123" },
    ]);
  });

  it("lists every vanish removal by paragraph", async () => {
    const { texts, result } = await strip(SOURCE);
    expect(texts).toContain("尾段。");
    expect(result.removals.filter((r) => r.kind === "vanish")).toEqual([
      { kind: "vanish", paragraph: 1, chars: 7, preview: HIDDEN },
      { kind: "vanish", paragraph: 2, chars: 9, preview: "整段隱藏的編者備註" },
      { kind: "vanish", paragraph: 3, chars: 5, preview: "果尸人竹女" },
    ]);
  });

  it("removes hidden text in footnotes", async () => {
    const { pkg, styles } = await strip(SOURCE);
    const root = pkg.footnotes!.documentElement!;
    const result = stripHidden(root, styles);
    expect(paragraphTexts(root)).toContain("注文可見");
    expect(paragraphTexts(root).join("")).not.toContain("注文隱藏");
    expect(result.removals).toEqual([{ kind: "vanish", paragraph: 2, chars: 4, preview: "注文隱藏" }]);
  });

  it("inherits vanish through the paragraph style chain", async () => {
    const { texts } = await strip({
      styles: [
        { id: "Note", name: "Note", vanish: true },
        { id: "SubNote", name: "Sub Note", basedOn: "Note" },
      ],
      paragraphs: [{ runs: "備註", style: "SubNote" }, { runs: "正文" }],
    });
    expect(texts).toEqual(["", "正文"]);
  });

  it("applies the default paragraph style to a paragraph without one", async () => {
    const { texts } = await strip({
      styles: [{ id: "Normal", name: "Normal", vanish: true }],
      paragraphs: [{ runs: "備註" }],
    });
    expect(texts).toEqual([""]);
  });

  it("lets the character style win over the paragraph style", async () => {
    const { texts } = await strip({
      styles: [
        { id: "Note", name: "Note", vanish: true },
        { id: "Shown", name: "Shown", type: "character", vanish: false },
      ],
      paragraphs: [{ runs: [{ text: "可見", style: "Shown" }, { text: "隱藏" }], style: "Note" }],
    });
    expect(texts).toEqual(["可見"]);
  });

  it("does not take an unknown character style for the default paragraph style", async () => {
    const { texts } = await strip({
      styles: [
        { id: "Normal", name: "Normal", vanish: true },
        { id: "Shown", name: "Shown", vanish: false },
      ],
      paragraphs: [{ runs: [{ text: "可見", style: "Missing" }], style: "Shown" }],
    });
    expect(texts).toEqual(["可見"]);
  });

  it("falls back to docDefaults, which val=0 on a run overrides", async () => {
    const { texts } = await strip({
      docDefaultsVanish: true,
      paragraphs: [{ runs: [{ text: "隱藏" }, { text: "可見", vanish: false }] }],
    });
    expect(texts).toEqual(["可見"]);
  });

  it.each([true, "spec"] as const)("keeps visible text under a hidden mark (%s)", async (markVanish) => {
    const { texts, result } = await strip({
      paragraphs: [{ runs: "前段" }, { runs: "可見文字", markVanish }],
    });
    expect(texts).toEqual(["前段", "可見文字"]);
    expect(result).toEqual({ removals: [], keptHiddenMarks: [1] });
  });

  it("keeps a picture under a hidden mark", async () => {
    const { result } = await strip({
      paragraphs: [{ runs: [], image: { png: new Uint8Array([1]) }, markVanish: true }],
    });
    expect(result.keptHiddenMarks).toEqual([0]);
  });

  // Unlike the Python, which removes these paragraphs and so loses their notes and symbols.
  it.each([
    ["an endnote reference", '<w:r><w:endnoteReference w:id="1"/></w:r>'],
    ["a symbol", '<w:r><w:sym w:font="Wingdings" w:char="F04A"/></w:r>'],
    ["an equation", "<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>"],
  ])("keeps %s under a hidden mark", async (_name, raw) => {
    const { result } = await strip({ paragraphs: [{ runs: [], raw, markVanish: true }] });
    expect(result.keptHiddenMarks).toEqual([0]);
  });

  it("keeps a footnote reference under a hidden mark, so its note is built and counted", async () => {
    const spec: DocSpec = {
      paragraphs: [
        { runs: "第一章", style: "Heading1" },
        {
          runs: [{ text: "隱藏說明", vanish: true }],
          markVanish: true,
          footnotes: [{ afterRun: 0, text: "這個註腳的內容不可遺失" }],
        },
      ],
    };
    expect((await strip(spec)).result.keptHiddenMarks).toEqual([1]);
    const docx = await makeDocx(spec);
    const { chapters } = buildChapters(await openDocx(docx), { bookTitle: "書", splitLevel: 1, navLevel: 1 });
    expect(chapters.map((chapter) => chapter.html).join("")).toContain("這個註腳的內容不可遺失");
    expect((await docxBlocks(docx)).notes.map((note) => note.text)).toEqual(["這個註腳的內容不可遺失"]);
  });

  it("previews the first 20 characters", async () => {
    const text = "一二三四五六七八九十".repeat(3);
    const { result } = await strip({ paragraphs: [{ runs: [{ text, vanish: true }] }] });
    expect(result.removals).toEqual([
      { kind: "vanish", paragraph: 0, chars: 30, preview: text.slice(0, 20) },
    ]);
  });

  it("does not list removed whitespace", async () => {
    const { texts, result } = await strip({
      paragraphs: [{ runs: [{ text: "甲" }, { text: "  ", vanish: true }] }],
    });
    expect(texts).toEqual(["甲"]);
    expect(result.removals).toEqual([]);
  });
});
