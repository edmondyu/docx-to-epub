import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { comparePair } from "../../src/idml/files.js";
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

  it("keep fonts apart that were made of others by one name", async () => {
    const fonts = (name: string): string => `<Fonts><CompositeFont Self="CompositeFont/own" Name="own"><CompositeFontEntry><Properties><AppliedFont type="string">${name}</AppliedFont></Properties></CompositeFontEntry></CompositeFont></Fonts>`;
    const styles = TITLE + `<ParagraphStyle Self="ParagraphStyle/said" Name="said" PointSize="10"><Properties><AppliedFont type="string">own</AppliedFont></Properties></ParagraphStyle>`;
    const book = await readIdml({ idml: await joinIdml([await file(0, { styles, fonts: fonts("SimSun"), body: para(LINES[0], { style: "said" }) }), await file(1, { styles, fonts: fonts("BiauKai"), body: para(LINES[1], { style: "said" }) })]), pdf: fakePdf([page(0), page(1)]) });
    expect([1, 3].map((at) => book.paragraphs[at]!.inlines.flatMap((one) => (one.kind === "text" ? [one.marks.font] : [])))).toEqual([["m"], ["k"]]);
  });

  it("is the file itself where there is only one", async () => {
    const one = await file(0);
    expect(await joinIdml([one])).toBe(one);
  });

  it("are told of where one may end within a paragraph", async () => {
    const [open, more] = ["晨霧籠罩山谷，牧人趕着羊群走過木橋，往村口的老榕樹走去的時候", "忽然聽見悠長的鐘聲。"];
    const prints: Print[] = [page(0, open), [[40, 80, more]]];
    const second = await makeIdml({ pages: 1, stories: { s: para(more) }, items: [{ page: 0, box: FRAME, story: "s", id: "f" }] });
    const read = async (files?: number[]): Promise<IdmlBook["report"][number] | undefined> => (await readIdml({ idml: await joinIdml([await file(0, { body: para(open) }), second]), pdf: fakePdf(prints), files })).report.find(({ code }) => code === "file-end-open");
    expect(await read([1, 1])).toMatchObject({ level: "yellow", pages: [1], detail: `PDF 第 1 頁：${open}` });
    expect(await read()).toBeUndefined();
  });
});

describe("an InDesign file and the PDF it is taken to be of", () => {
  const text = LINES.join("").repeat(3);
  const own = (print: Print): ReturnType<typeof comparePair> => file(0, { body: para(text) }).then((idml) => comparePair({ idml, pdf: fakePdf([print]) }));

  it("are told by their pages and how much of the text is in both", async () => {
    expect(await own([[40, 80, text]])).toEqual({ pages: ["1"], likeness: 1 });
    expect((await own([[40, 80, "山谷來信".repeat(40)]])).likeness).toBe(0);
  });

  it("tell nothing where the PDF has no text", async () => {
    expect((await own([])).likeness).toBeNull();
  });
});
