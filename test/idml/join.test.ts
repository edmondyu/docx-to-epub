import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { comparePair, pagesOfFiles, type BookFile } from "../../src/idml/files.js";
import { pagesToJudge } from "../../src/idml/candidates.js";
import { joinIdml } from "../../src/idml/join.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, note, para } from "../helpers/make-idml.js";
import { FRAME, LINES, TITLE, type Print } from "../helpers/make-book.js";

const NAMES = ["山林", "木橋", "鐘聲", "細雨"];
const page = (at: number, own = LINES[at]!): Print => [[40, 80, NAMES[at]!], [40, 110, own]];
/** A file of one page, whose styles and stories have the same names as those of any other. */
const file = (at: number, { styles = TITLE, body = para(LINES[at]!), fonts, map }: { styles?: string; body?: string; fonts?: string; map?: string } = {}): Promise<Uint8Array> =>
  makeIdml({ pages: 1, styles, fonts, map, stories: { s: para(NAMES[at]!, { style: "title", size: 20 }) + body }, items: [{ page: 0, box: FRAME, story: "s", id: "f" }] });

async function build(book: IdmlBook, prints: Print[]): Promise<{ html: string; codes: string[] }> {
  const { epub, report } = await buildIdmlWith({ book, pdf: fakePdf(prints), meta: { title: "測試書", author: "作者" }, structure: NAMES.map((name) => ({ index: book.infos.findIndex(({ text }) => text === name), role: "h1" as const })).filter(({ index }) => index >= 0) } as Parameters<typeof buildIdmlWith>[0], await nodeImageProcessor());
  const zip = await JSZip.loadAsync(epub);
  const pages = Object.keys(zip.files).filter((path) => /chapter_\d+\.xhtml$/.test(path)).sort();
  return { html: (await Promise.all(pages.map((path) => zip.file(path)!.async("string")))).map((text) => /<body[^>]*>([^]*)<\/body>/.exec(text)![1]!).join(""), codes: report.map(({ code }) => code) };
}

describe("several InDesign files as one", () => {
  it("are read as one book in their order, though they name their parts alike", async () => {
    const prints = [0, 1, 2].map((at) => page(at));
    const book = await readIdml({ idml: await joinIdml(await Promise.all([0, 1, 2].map((at) => file(at)))), pdf: fakePdf(prints) });
    expect(book.paragraphs.map(textOf)).toEqual([0, 1, 2].flatMap((at) => [NAMES[at], LINES[at]]));
    expect(book.paragraphs.map((one) => one.page)).toEqual([0, 0, 1, 1, 2, 2]);
    const { html, codes } = await build(book, prints);
    expect(html.match(/<h1/g)).toHaveLength(3);
    expect(codes).not.toContain("conservation-failed");
  });

  it("each keep what they mean by a style, and are based on, by one name", async () => {
    const styled = (bold: string): string => `${TITLE}<ParagraphStyle Self="ParagraphStyle/$ID/base" Name="$ID/base" FontStyle="${bold}"/><ParagraphStyle Self="ParagraphStyle/said" Name="said" PointSize="10"><Properties><BasedOn type="string">$ID/base</BasedOn></Properties></ParagraphStyle>`;
    const book = await readIdml({ idml: await joinIdml([await file(0, { styles: styled("Regular"), body: para(LINES[0], { style: "said" }) }), await file(1, { styles: styled("Bold"), body: para(LINES[1], { style: "said" }) })]), pdf: fakePdf([page(0), page(1)]) });
    expect(book.paragraphs.map(({ styleName, bold }) => [styleName, bold])).toEqual([["title", false], ["said", false], ["title", false], ["said", true]]);
  });

  it("keep their notes, and words that are the name of a part", async () => {
    const own = (at: number): string => para(`<Content>${LINES[at]}</Content>${note(`${NAMES[at]}的註`)}`) + para("f");
    const prints = [0, 1].map((at): Print => [...page(at), [40, 140, "f"], [40, 500, `${NAMES[at]}的註`]]);
    const book = await readIdml({ idml: await joinIdml([await file(0, { body: own(0) }), await file(1, { body: own(1) })]), pdf: fakePdf(prints) });
    expect(book.paragraphs.map(textOf).filter((text) => text === "f")).toHaveLength(2);
    expect([...book.notes.values()].map((one) => one.map(textOf).join(""))).toEqual(["山林的註", "木橋的註"]);
    const { html, codes } = await build(book, prints);
    expect(html).toContain("木橋的註");
    expect(codes).not.toContain("conservation-failed");
  });

  it("keep what a variable says, though it is the name of a part", async () => {
    const body = para(`<TextVariableInstance Self="v" ResultText="f"/><Content>${LINES[1]}</Content>`);
    const book = await readIdml({ idml: await joinIdml([await file(0), await file(1, { body })]), pdf: fakePdf([page(0), [[40, 80, NAMES[1]!], [40, 110, `f${LINES[1]}`]]]) });
    expect(book.paragraphs.map(textOf).at(-1)).toBe(`f${LINES[1]}`);
  });

  it("keep fonts apart that were made of others by one name", async () => {
    const fonts = (name: string): string => `<Fonts><CompositeFont Self="CompositeFont/own" Name="own"><CompositeFontEntry><Properties><AppliedFont type="string">${name}</AppliedFont></Properties></CompositeFontEntry></CompositeFont></Fonts>`;
    const styles = TITLE + `<ParagraphStyle Self="ParagraphStyle/said" Name="said" PointSize="10"><Properties><AppliedFont type="string">own</AppliedFont></Properties></ParagraphStyle>`;
    const book = await readIdml({ idml: await joinIdml([await file(0, { styles, fonts: fonts("SimSun"), body: para(LINES[0], { style: "said" }) }), await file(1, { styles, fonts: fonts("BiauKai"), body: para(LINES[1], { style: "said" }) })]), pdf: fakePdf([page(0), page(1)]) });
    expect([1, 3].map((at) => book.paragraphs[at]!.inlines.flatMap((one) => (one.kind === "text" ? [one.marks.font] : [])))).toEqual([["m"], ["k"]]);
  });

  it("lose no words where a paragraph ends within them", async () => {
    const prints = [0, 1].map((at): Print => [...page(at), [40, 140, LINES[at + 2]!]]);
    const book = await readIdml({ idml: await joinIdml(await Promise.all([0, 1].map((at) => file(at, { body: para(`${LINES[at]}\u2029${LINES[at + 2]}`) })))), pdf: fakePdf(prints) });
    expect(book.paragraphs).toHaveLength(6);
    expect((await build(book, prints)).codes).not.toContain("conservation-failed");
  });

  it("is the file itself where there is only one", async () => {
    const one = await file(0);
    expect(await joinIdml([one])).toBe(one);
  });

  it("are told of where one may end within a paragraph", async () => {
    const [open, more] = ["晨霧籠罩山谷，牧人趕着羊群走過木橋，往村口的老榕樹走去的時候", "忽然聽見悠長的鐘聲。"];
    const prints: Print[] = [page(0, open), [[40, 80, more]]];
    const second = await makeIdml({ pages: 1, stories: { s: para(more) }, items: [{ page: 0, box: FRAME, story: "s", id: "f" }] });
    const read = async (files?: BookFile[]): Promise<IdmlBook["report"][number] | undefined> => (await readIdml({ idml: await joinIdml([await file(0, { body: para(open) }), second]), pdf: fakePdf(prints), files })).report.find(({ code }) => code === "file-end-open");
    expect(await read([{ name: "01", pages: 1 }, { name: "02", pages: 1 }])).toMatchObject({ level: "yellow", pages: [1], detail: `PDF 第 1 頁：${open}` });
    expect(await read()).toBeUndefined();
  });
});

describe("the files of a book", () => {
  const files = [["甲", 100], ["乙", 100], ["丙", 100]].map(([name, pages]): BookFile => ({ name: name as string, pages: pages as number }));

  it("share the most pages that AI may be shown", () => {
    const stray = [...Array.from({ length: 90 }, (_, i) => i + 1), 110, 120, 130, 250].map((number) => ({ number, kind: "image", box: { x0: 0, y0: 0, x1: 100, y1: 100 } }));
    const pages = Array.from({ length: 300 }, (_, i) => ({ number: i + 1 }));
    const book = { stray, skipped: [], paragraphs: [], pictures: new Map(), print: pages, layout: { pages }, match: { offset: 0 } } as unknown as IdmlBook;
    expect(pagesToJudge({ ...book, files }).slice(0, 80)).toEqual(expect.arrayContaining([110, 120, 130, 250]));
    expect(pagesToJudge({ ...book, files: [] }).slice(0, 80)).toEqual(Array.from({ length: 80 }, (_, i) => i + 1));
  });

  it("are told of by name, with the numbers printed on their pages", async () => {
    const own = [{ name: "甲", pages: 1 }, { name: "乙", pages: 1, likeness: 0.1 }];
    const book = await readIdml({ idml: await joinIdml([await file(0), await file(1)]), pdf: fakePdf([page(0), page(1)]), files: own });
    expect([...pagesOfFiles(book)]).toEqual([[1, { file: "甲", page: "1" }], [2, { file: "乙", page: "1" }]]);
    // A page the PDFs lack goes by these.
    expect(book.layout.pages.map(({ label }) => label)).toEqual(["1#1", "2#1"]);
    expect(book.report.find(({ code }) => code === "file-pair-differs")).toMatchObject({ level: "red", detail: "乙" });
  });
});

describe("an InDesign file and the PDF it is taken to be of", () => {
  const text = LINES.join("").repeat(3);
  const own = (print: Print): ReturnType<typeof comparePair> => file(0, { body: para(text) }).then((idml) => comparePair({ idml, pdf: fakePdf([print]) }));

  it("are told by their pages and how much of the text is in both", async () => {
    expect(await own([[40, 80, text]])).toEqual({ pages: ["1"], likeness: 1 });
    expect((await own([[40, 80, "山谷來信".repeat(40)]])).likeness).toBe(0);
  });

  it("are told by all their words, whatever the file writes them with", async () => {
    const idml = await file(0, { body: para(`<Content><?ACE 7?>${text}</Content>`) + para(`<Content><![CDATA[${text}]]></Content>`) });
    expect((await comparePair({ idml, pdf: fakePdf([[[40, 80, "山谷來信".repeat(40)]]]) })).likeness).toBe(0);
    const signs = await file(0, { body: para(`<Content>${"R&amp;D".repeat(60)}</Content>`) });
    expect((await comparePair({ idml: signs, pdf: fakePdf([[[40, 80, "R&D".repeat(60)]]]) })).likeness).toBe(1);
  });

  it("tell nothing where the PDF has no text", async () => {
    expect((await own([])).likeness).toBeNull();
  });
});

describe("several files of which one is not as its PDF", () => {
  it("keep words hidden that are under several conditions", async () => {
    const map = `<Condition Self="Condition/a" Name="a" Visible="true"/><Condition Self="Condition/b" Name="b" Visible="false"/>`;
    const hidden = para("藏起的話").replace("<CharacterStyleRange ", '<CharacterStyleRange AppliedConditions="Condition/a Condition/b" ');
    expect(hidden).toContain("AppliedConditions");
    const book = await readIdml({ idml: await joinIdml([await file(0, { map, body: para(LINES[0]) + hidden }), await file(1, { map, body: para(LINES[1]) + hidden })]), pdf: fakePdf([page(0), page(1)]) });
    expect(book.paragraphs.map(textOf).join("")).not.toContain("藏起");
  });

  const joined = async (prints: Print[], counts: number[]): Promise<{ book: IdmlBook; files: BookFile[] }> => {
    const files = counts.map((pages, at) => ({ name: `f${at + 1}`, pages }));
    return { files, book: await readIdml({ idml: await joinIdml(await Promise.all(counts.map((_, at) => file(at)))), pdf: fakePdf(prints), files } as Parameters<typeof readIdml>[0]) };
  };

  it("have those after it at their own pages where its PDF has one more", async () => {
    const { book } = await joined([page(0), page(1), [[40, 80, "完"]], page(2), page(3)], [1, 2, 1, 1]);
    expect(book.match.offset).toBe(0);
    expect(book.paragraphs.filter((one) => textOf(one) === NAMES[2] || textOf(one) === NAMES[3]).map((one) => one.page)).toEqual([3, 4]);
    expect([...pagesOfFiles(book)].map(([number, one]) => [number, one.file, one.page])).toEqual([[1, "f1", "1"], [2, "f2", "1"], [3, "f2", null], [4, "f3", "1"], [5, "f4", "1"]]);
    expect(book.report.find(({ code }) => code === "versions-differ")?.message).toContain("已按各章的文字重新對位");
  });

  it("are told to be out of place where its PDF has one fewer", async () => {
    const two = await makeIdml({ pages: 2, styles: TITLE, stories: { s: para(NAMES[1], { style: "title", size: 20 }) + para(LINES[1]) }, items: [{ page: 0, box: FRAME, story: "s", id: "f" }] });
    const files = [1, 1, 1].map((pages, at) => ({ name: `f${at + 1}`, pages }));
    const book = await readIdml({ idml: await joinIdml([await file(0), two, await file(2)]), pdf: fakePdf([page(0), page(1), page(2)]), files } as Parameters<typeof readIdml>[0]);
    expect(book.report.find(({ code }) => code === "versions-differ")?.message).toContain("未能重新對位");
  });

  it("have a part and its first chapter apart though both are on a page 1", async () => {
    const list = await makeIdml({ pages: 1, styles: TITLE, stories: { s: ["目錄", "山林 木橋 1", "鐘聲 2", "細雨 3"].map((line) => para(line)).join("") }, items: [{ page: 0, box: FRAME, story: "s", id: "f" }] });
    const prints: Print[] = [["目錄", "山林 木橋 1", "鐘聲 2", "細雨 3"].map((line, i): [number, number, string] => [40, 80 + 24 * i, line]), [[40, 80, "山林"]], page(1), page(2), page(3)];
    const book = await readIdml({ idml: await joinIdml([list, await file(0, { body: "" }), await file(1), await file(2), await file(3)]), pdf: fakePdf(prints) });
    expect(NAMES.map((name) => book.infos.find(({ text }) => text === name)?.headingLevel)).toEqual([1, 2, 2, 2]);
  });
});
