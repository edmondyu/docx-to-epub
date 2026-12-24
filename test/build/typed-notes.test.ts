import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { build } from "../../src/node.js";
import { makeDocx, type DocSpec, type ParaSpec } from "../helpers/make-docx.js";
import type { BuildOptions } from "../../src/types.js";

const TEXT = "雨下了整夜，屋簷的水一直滴到天亮才停。";
const h1 = (runs: string): ParaSpec => ({ runs, style: "Heading1" });
const p = (runs: ParaSpec["runs"]): ParaSpec => ({ runs });
const sup = (text: string) => ({ text, vertAlign: "superscript" as const });

async function make(spec: DocSpec | ParaSpec[], options: BuildOptions = {}) {
  const docx = await makeDocx(Array.isArray(spec) ? { paragraphs: spec } : spec);
  const result = await build({ docx, meta: { title: "書", author: "某" }, options });
  const zip = await JSZip.loadAsync(result.epub);
  const names = Object.keys(zip.files).filter((name) => /Text\/chapter.*xhtml$/.test(name)).sort();
  const pages = await Promise.all(names.map((name) => zip.file(name)!.async("string")));
  const codes = result.report.map(({ code }) => code);
  return { ...result, pages, codes, text: pages.join("\n").replace(/<head>[^]*?<\/head>|<[^>]+>/g, "") };
}
/** Built once to list the notes, and again with all that can be made footnotes chosen. */
async function convert(spec: DocSpec | ParaSpec[], options: BuildOptions = {}) {
  const before = await make(spec, options);
  const after = await make(spec, { ...options, typedNotes: before.typedNotes.map(({ paragraph }) => paragraph) });
  return { before, after };
}
const chapter = (...texts: (string | ParaSpec)[]): ParaSpec[] => [h1("渡口"), ...texts.map((one) => (typeof one === "string" ? p(one) : one))];

describe("typed notes that pair off", () => {
  it.each([
    ["bare digits", "水塔1，塔下是舊碼頭2。那是1868年的事。", "1水塔：儲水的高塔。", "2碼頭：泊船的地方。", false],
    ["[1]", "水塔[1]，塔下是舊碼頭[2]。那是1868年的事。", "[1] 水塔：儲水的高塔。", "[2] 碼頭：泊船的地方。", true],
    ["（註一）", "水塔（註一），塔下是舊碼頭（註二）。那是1868年的事。", "註一：水塔：儲水的高塔。", "註二：碼頭：泊船的地方。", true],
    ["①", "水塔①，塔下是舊碼頭②。那是1868年的事。", "①水塔：儲水的高塔。", "②碼頭：泊船的地方。", false],
    ["superscript characters", "水塔¹，塔下是舊碼頭²。那是1868年的事。", "1. 水塔：儲水的高塔。", "2. 碼頭：泊船的地方。", true],
    ["（1）", "水塔（1），塔下是舊碼頭（2）。那是1868年的事。", "（1）水塔：儲水的高塔。", "（2）碼頭：泊船的地方。", false],
  ])("are made footnotes only when chosen, by %s", async (_, line, one, two, isSure) => {
    const { before, after } = await convert(chapter(line, "【註釋】", one, two));
    expect(before.typedNotes).toMatchObject([{ chapter: "渡口", isSure, problems: [], notes: [{ n: 1 }, { n: 2 }] }]);
    expect(before.codes).toContain("typed-notes");
    expect(before.text).toContain("【註釋】");
    expect(before.conservation).toMatchObject({ ok: true });

    expect(after.codes).toContain("typed-notes-converted");
    expect(after.codes).not.toContain("typed-notes");
    expect(after.conservation).toMatchObject({ ok: true });
    expect(after.pages[0]!.match(/epub:type="noteref"/g)).toHaveLength(2);
    expect(after.pages[0]).toMatch(/水塔\s*<sup>.*?>1<\/a><\/small><\/sup>，塔下是舊碼頭\s*<sup>.*?>2<\/a><\/small><\/sup>。那是 ?1868 ?年的事。/);
    expect(after.pages[0]).toMatch(/id="note_1"><p[^>]*><a[^>]*>1<\/a> 水塔：儲水的高塔。/);
    expect(after.text).not.toContain("註釋");
  });

  it("know superscript runs, runs that part a mark, and the words on either side", async () => {
    const { before, after } = await convert(chapter(
      p([{ text: "河邊有一座水塔" }, sup("1"), { text: "，水是H" }, { text: "2", vertAlign: "subscript" }, { text: "O，塔下是碼頭" }, sup("["), sup("2]"), { text: "。" }]),
      "註釋", "1 儲水的高塔。", "2 泊船的地方。",
    ));
    expect(before.typedNotes[0]).toMatchObject({ isSure: true, problems: [], marks: [{ before: "河邊有一座水塔", after: "，水是H2O，塔下是碼頭[2]" }, { mark: "[2]" }] });
    expect(after.conservation).toMatchObject({ ok: true });
    expect(after.pages[0]).toContain("<sub>2</sub>");
    expect(after.pages[0]).not.toContain("<sup>[");
  });

  it("keep their bold words, a second paragraph and Word's own numbers", async () => {
    const item = (runs: ParaSpec["runs"]): ParaSpec => ({ runs, list: { numId: 1, ilvl: 0 } });
    const spec: DocSpec = {
      numbering: [{ numId: 1, fmt: "decimal", lvlText: "%1." }],
      paragraphs: chapter("水塔[1]，碼頭[2]。", "註釋", item([{ text: "儲水的" }, { text: "高塔", bold: true }]), "建於渡口之前。", item("泊船的地方。")),
    };
    const { after } = await convert(spec);
    expect(after.conservation).toMatchObject({ ok: true });
    expect(after.pages[0]).toMatch(/1<\/a> 儲水的<span class="bold">高塔<\/span><\/p><p[^>]*>建於渡口之前。<\/p>/);
    expect(after.pages[0]).not.toContain("<ol");
  });

  it("leave a list after them the number Word shows", async () => {
    const item = (runs: string): ParaSpec => ({ runs, list: { numId: 1, ilvl: 0 } });
    const spec: DocSpec = {
      numbering: [{ numId: 1, fmt: "decimal", lvlText: "%1." }],
      paragraphs: [...chapter("水塔[1]，碼頭[2]。", "註釋", item("高塔。"), item("泊船。")), h1("燈塔"), item("石階")],
    };
    const { before, after } = await convert(spec);
    expect(before.pages[1]).toContain('<ol start="3">');
    expect(after.codes).toContain("typed-notes-converted");
    expect(after.pages[1]).toContain('<ol start="3">');
  });

  it("are told apart in the report where only some are chosen", async () => {
    const paragraphs = ["渡口", "燈塔"].flatMap((title) => [h1(title), p("水塔[1]，碼頭[2]。"), p("註釋"), p("[1] 高塔。"), p("[2] 泊船。")]);
    const docx = await makeDocx({ paragraphs });
    const reportOf = async (typedNotes: number[]) => (await build({ docx, meta: { title: "書", author: "某" }, options: { typedNotes } })).report;
    const converted = async (typedNotes: number[]) => (await reportOf(typedNotes)).find(({ code }) => code === "typed-notes-converted");
    expect(await converted([2])).toMatchObject({ message: "已按選擇把手打的註釋轉成註腳，共 2 條；另有 1 章沒有選擇，仍是手打", detail: "渡口：2 條\n仍是手打：\n燈塔：2 條" });
    expect(await converted([2, 7])).toMatchObject({ message: "已按選擇把手打的註釋轉成註腳，共 4 條", detail: "渡口：2 條\n燈塔：2 條" });
  });

  it("start again in each chapter, or go on through the book, but not both", async () => {
    const part = (title: string, n: number): ParaSpec[] => [h1(title), p(`水塔[${n}]，碼頭[${n + 1}]。`), p("註釋"), p(`[${n}] 高塔。`), p(`[${n + 1}] 泊船。`)];
    const again = await convert([...part("渡口", 1), ...part("燈塔", 1)]);
    expect(again.after.pages.join("").match(/epub:type="footnote"/g)).toHaveLength(4);
    expect(again.after.pages[1]).toContain('id="note_3"');
    expect(again.after.conservation).toMatchObject({ ok: true });
    const on = await convert([...part("渡口", 1), ...part("燈塔", 3)]);
    expect(on.before.typedNotes.map(({ problems }) => problems)).toEqual([[], []]);
    const both = await convert([...part("渡口", 1), ...part("燈塔", 1), ...part("歸舟", 3)]);
    expect(both.before.typedNotes.every(({ problems }) => problems.length === 1)).toBe(true);
    expect(both.after.text).toBe(both.before.text);
  });

  it("change only the chapters chosen, and only text the author chose", async () => {
    const part = (title: string): ParaSpec[] => [h1(title), p("水塔[1]。"), p("註釋"), p("[1] 高塔。")];
    const spec = [...part("渡口"), ...part("燈塔")];
    const { typedNotes } = await make(spec);
    const { pages, conservation } = await make(spec, { typedNotes: [typedNotes[1]!.paragraph] });
    expect(pages[0]).toContain("水塔[1]。");
    expect(pages[1]).not.toContain("[1]");
    expect(conservation).toMatchObject({ ok: true });
  });
});

describe("typed notes that do not", () => {
  const notes = (...ns: number[]): string[] => ["註釋", ...ns.map((n) => `${n}. 這是一條註文。`)];
  it.each<[string, (string | ParaSpec)[], string]>([
    ["a note without a mark", ["甲1，乙2，丁4。", ...notes(1, 2, 3, 4)], "有註文沒有註號：3"],
    ["a mark without a note", ["甲[1]，乙[2]，丁[3]。", ...notes(1, 2)], "有註號沒有註文：3"],
    ["a mark twice", ["甲1，乙2，丙1。", ...notes(1, 2)], "註號重複：1"],
    ["marks out of order", ["甲1，丙3，乙2。", ...notes(1, 2, 3)], "註號次序不對"],
    ["notes that skip a number", ["甲1，丙3。", ...notes(1, 3)], "註文編號不連續"],
    ["a line after the last note", ["甲1，乙2。", ...notes(1, 2), "寫於渡口"], "最後一條註文之後還有沒有編號的段落"],
    ["Word's own footnotes beside them", [{ runs: "甲1，乙2。", footnotes: [{ afterRun: 0, text: "原生" }] }, ...notes(1, 2)], "該章已有 Word 註腳"],
    ["two ways to write a number", ["甲1，乙2，見書目[1]。", ...notes(1, 2)], "正文有兩種寫法的號碼，未能確定哪一種是註號"],
  ])("are only reported, for %s", async (_, lines, problem) => {
    const { before, after } = await convert(chapter(...lines));
    expect(before.typedNotes[0]!.problems).toContain(problem);
    expect(before.report.find(({ code }) => code === "typed-notes-unmatched")).toMatchObject({ level: "yellow", detail: expect.stringContaining(`渡口：`) });
    expect(after.text).toBe(before.text);
    expect(after.codes).not.toContain("typed-notes-converted");
    expect(after.conservation).toMatchObject({ ok: true });
  });

  it.each<[string, ParaSpec[], string]>([
    ["a Word footnote on their title", [h1("渡口"), p("甲[1]。"), { runs: "註釋", footnotes: [{ afterRun: 0, text: "原生" }] }, p("[1] 高塔。")], "該章已有 Word 註腳"],
    ["a Word footnote on the chapter's title", [{ ...h1("渡口"), footnotes: [{ afterRun: 0, text: "原生" }] }, p("甲[1]。"), p("註釋"), p("[1] 高塔。")], "該章已有 Word 註腳"],
    ["a number that is a symbol", [h1("渡口"), p("甲①。"), p("註釋"), { runs: "", raw: '<w:r><w:sym w:font="Arial Unicode MS" w:char="2460"/></w:r><w:r><w:t>高塔。</w:t></w:r>' }], "註號內有符號，不能轉換"],
  ])("are only reported, for %s", async (_, spec, problem) => {
    const { before, after } = await convert(spec);
    expect(before.typedNotes[0]!.problems).toContain(problem);
    expect(after.text).toBe(before.text);
    expect(after.conservation).toMatchObject({ ok: true });
  });

  it("are only reported at the end of the book", async () => {
    const { before, after } = await convert([...chapter("水塔[1]。"), h1("註釋"), p("[1] 高塔。")]);
    expect(before.typedNotes[0]!.problems).toEqual(["註文集中在書末"]);
    expect(after.text).toBe(before.text);
  });
});

describe("typed notes under other lines", () => {
  const h2 = (runs: string): ParaSpec => ({ runs, style: "Heading2" });
  const text = [h1("渡口"), p("水塔1，碼頭2。"), h1("燈塔"), p("石階1，舊鐘2。")];
  const notes = [p("1. 高塔。"), p("2. 泊船。")];
  it.each<[string, ParaSpec[], 1 | 2]>([
    ["plain names", [h1("註釋"), p("渡口"), ...notes, p("燈塔"), ...notes], 1],
    ["names set as headings", [h1("註釋"), h2("渡口"), ...notes, h2("燈塔"), ...notes], 1],
    ["names that are chapters too", [h1("註釋"), h2("渡口"), ...notes, h2("燈塔"), ...notes], 2],
  ])("are reported when sorted by chapter at the end of the book, under %s", async (_, end, splitLevel) => {
    const { before, after } = await convert([...text, ...end], { splitLevel });
    expect(before.typedNotes.map(({ problems }) => problems)).toEqual([["註文按章分組", "註文集中在書末"]]);
    expect(before.codes).toContain("typed-notes-unmatched");
    expect(after.text).toBe(before.text);
    expect(after.conservation).toMatchObject({ ok: true });
  });

  it("are reported after a remark, but plain text under the title is not", async () => {
    const { before, after } = await convert(chapter("水塔1，碼頭2。", "註釋", "以下由編者所加。", "1. 高塔。", "2. 泊船。"));
    expect(before.typedNotes[0]!.problems).toEqual(["標題和第一條註文之間有其他文字"]);
    expect(after.text).toBe(before.text);
    const plain = await make(chapter("甲1，乙2。", "註釋", TEXT, TEXT, TEXT, TEXT, "1. 高塔。"));
    expect(plain.typedNotes).toEqual([]);
  });
});

describe("what is no typed note", () => {
  it.each<[string, (string | ParaSpec)[]]>([
    ["counts and years", ["全書共2冊，第1章講1868年的3人。", "註釋", "1. 這是一條註文。"]],
    ["names with digits", ["COVID19、Web3、U2、H2O和A4紙。", "註釋", "1. 甲", "2. 乙", "3. 丙"]],
    ["steps without notes", ["步驟：①洗米②加水③煮飯④關火", TEXT]],
    ["formulas", [p([{ text: "Fe" }, sup("3+"), { text: "和10" }, sup("2"), { text: "，面積5m" }, sup("2")]), TEXT]],
    ["a heading over plain text", ["甲1，乙2。", "註釋", TEXT]],
    ["a remark with no number", ["甲1。", "註：", "資料來自渡口。"]],
    ["a remark numbered under a table", ["甲1。", "註", "1. 資料來自渡口。"]],
    ["decimals, times and scores", ["氣溫3.1度，10:1開始，2比1，1.1節。", "註釋", "1. 這是一條註文。"]],
  ])("passes over %s", async (_, lines) => {
    const { typedNotes, codes } = await make(chapter(...lines));
    expect(typedNotes).toEqual([]);
    expect(codes.filter((code) => code.startsWith("typed-notes"))).toEqual([]);
  });

  it("takes no mark from within the notes", async () => {
    const { before, after } = await convert(chapter("甲1，乙2。", "註釋", "1. 這是一條註文。", "2. 見註1。"));
    expect(before.typedNotes[0]!.problems).toEqual([]);
    expect(after.text).toContain("見註 1。");
    expect(after.conservation).toMatchObject({ ok: true });
  });
});
