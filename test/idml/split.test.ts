import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const LINE = "晨霧籠罩山谷，牧人趕着羊群走過木橋。";
const meta = { title: "山谷之書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
type Level = 1 | 2 | 3;

/**
 * Builds a book from its lines, each on a page of print of its own by "/" before it and a title by "# " as in Markdown,
 * and gives what each page of the EPUB has: its titles by their level, and "-" for text.
 */
async function make(lines: string[], splitLevels?: Level[], navLevel?: Level) {
  const pages: string[][] = [[]];
  const parsed = lines.map((line) => {
    const [, slash, marks, text] = /^(\/?)(#* ?)(.*)$/.exec(line)!;
    if (slash && pages.at(-1)!.length) pages.push([]);
    pages.at(-1)!.push(text!);
    return { text: text!, level: marks!.trim().length, page: pages.length - 1 };
  });
  const idml = await makeIdml({
    pages: pages.length,
    stories: Object.fromEntries(pages.map((_, page) => [`s${page}`, parsed.filter((one) => one.page === page).map(({ text, level }) => para(text, { size: level ? 24 - level * 4 : 10 })).join("")])),
    items: pages.map((_, page) => ({ page, story: `s${page}`, box: [40, 60, 360, 540] as [number, number, number, number] })),
  });
  const pdf = fakePdf(pages.map((own) => own.map((text, i): [number, number, string] => [40, 80 + i * 30, text])));
  const structure = parsed.flatMap(({ level }, index) => (level ? [{ index, role: `h${level}` as "h1" }] : []));
  const built = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta, structure, options: { splitLevels, navLevel } }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const names = Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).sort();
  const html = await Promise.all(names.map((one) => zip.file(one)!.async("string")));
  return {
    /** The same, as it is told of the file. */
    told: built.contents.map(({ level, title }) => `${" ".repeat(level - 1)}${title}`),
    chapters: built.outline.length,
    pages: html.map((page) => [...page.matchAll(/<h([1-4])[^>]*>(.*?)<\/h\1>|<p[ >]/g)].map(([, level, title]) => (level ? `${level} ${title!.replace(/<[^>]*>/g, "")}` : "-")).join(" | ").replace(/-( \| -)+/g, "-")),
    /** The titles in the file's own table of contents, each set in by how far under the others it is. */
    toc: contentsOf(await zip.file(Object.keys(zip.files).find((one) => /nav\.xhtml$/.test(one))!)!.async("string")),
  };
}

function contentsOf(nav: string): string[] {
  const own = /<nav[^>]*epub:type="toc"[^>]*>(.*?)<\/nav>/s.exec(nav)![1]!;
  let depth = 0;
  return [...own.matchAll(/<(\/?)ol[^>]*>|<a [^>]*>(.*?)<\/a>/gs)].flatMap(([, close, title]) => {
    if (title !== undefined) return [`${" ".repeat(depth - 1)}${title}`];
    depth += close ? -1 : 1;
    return [];
  });
}

const TITLE = "# 山谷之書";
const PARTS = ["/# 春之部", LINE, "/## 木橋", LINE, "### 橋上", LINE, "### 橋下", LINE, "/## 燈塔", LINE, "/# 秋之部", "/## 渡口", LINE];

describe("the pages of a book by the levels chosen", () => {
  it("are of its chapters where only the title page is above them", async () => {
    const book = [TITLE, "作者", "/## 木橋", LINE, "/## 燈塔", LINE];
    const { pages, toc } = await make(book, [2]);
    expect(pages.slice(-2)).toEqual(["2 木橋 | -", "2 燈塔 | -"]);
    // The book's own title is no chapter of it.
    expect(pages[0]).toBe("-");
    expect(toc).toEqual(["木橋", "燈塔"]);
    expect((await make(book, [1])).toc).toEqual(toc);
    expect((await make(book, [1])).pages).toEqual(["- | 2 木橋 | - | 2 燈塔 | -"]);
  });
  it("keep the lowest titles within, which the table of contents has where it goes that deep", async () => {
    const { pages, toc } = await make([TITLE, "/## 木橋", LINE, "### 橋上", LINE, "### 橋下", LINE, "/## 燈塔", LINE], [2], 3);
    expect(pages).toEqual(["-", "2 木橋 | - | 3 橋上 | - | 3 橋下 | -", "2 燈塔 | -"]);
    expect(toc).toEqual(["木橋", " 橋上", " 橋下", "燈塔"]);
  });
  it("are of the third level where all titles are as deep, but not where one is higher", async () => {
    expect((await make(["### 木橋", LINE, "/### 燈塔", LINE], [3])).pages).toEqual(["3 木橋 | -", "3 燈塔 | -"]);
    expect((await make(["## 山谷", LINE, "### 木橋", LINE, "/### 燈塔", LINE], [2, 3])).pages).toEqual(["2 山谷 | - | 3 木橋 | - | 3 燈塔 | -"]);
  });
  it("are of the second level where there is no other", async () => {
    expect((await make(["## 木橋", LINE, "/## 燈塔", LINE], [2])).pages).toEqual(["2 木橋 | -", "2 燈塔 | -"]);
    expect((await make(["# 木橋", LINE, "/# 燈塔", LINE])).pages).toEqual(["1 木橋 | -", "1 燈塔 | -"]);
  });
  it("are of parts and chapters alike", async () => {
    const { pages, toc } = await make(PARTS, [1, 2]);
    expect(pages).toEqual(["1 春之部 | -", "2 木橋 | - | 3 橋上 | - | 3 橋下 | -", "2 燈塔 | -", "1 秋之部", "2 渡口 | -"]);
    expect(toc).toEqual(["春之部", " 木橋", " 燈塔", "秋之部", " 渡口"]);
  });
  it("have a part that starts none with the first of its chapters, never at the end of the one before", async () => {
    const { pages, toc } = await make(PARTS, [2]);
    expect(pages).toEqual(["1 春之部 | -", "2 木橋 | - | 3 橋上 | - | 3 橋下 | -", "2 燈塔 | -", "1 秋之部 | 2 渡口 | -"]);
    expect(toc).toEqual((await make(PARTS, [1, 2])).toc);
  });
  it("take a part along with what stands under it before its first chapter", async () => {
    expect((await make(["/## 木橋", LINE, "/# 第二部", "### 引言", LINE, "/## 渡口", LINE], [2])).pages).toEqual(["2 木橋 | -", "1 第二部 | 3 引言 | -", "2 渡口 | -"]);
  });
  it.each<[Level[], number]>([[[1], 2], [[1, 2], 5]])("at %j tell of all the contents of the file, and how many start a page", async (levels, chapters) => {
    const made = await make(PARTS, levels, 3);
    expect(made.told).toEqual(made.toc);
    expect(made.told).toEqual(["春之部", " 木橋", "  橋上", "  橋下", " 燈塔", "秋之部", " 渡口"]);
    expect(made.chapters).toBe(chapters);
  });
  it("are of none below the second, and go in the table of contents as deep as is said", async () => {
    const book = [...PARTS.slice(0, 6), "#### 橋的故事", LINE, "/# 秋之部", LINE];
    const { pages, toc } = await make(book, [1, 2, 3, 4]);
    expect(pages).toEqual(["1 春之部 | -", "2 木橋 | - | 3 橋上 | - | 4 橋的故事 | -", "1 秋之部 | -"]);
    expect(toc).toEqual(["春之部", " 木橋", "秋之部"]);
    expect((await make(book, [1, 2], 4)).toc).toEqual(["春之部", " 木橋", "  橋上", "   橋的故事", "秋之部"]);
    // A file may start at a title that is not in it.
    const top = await make(book, [1, 2], 1);
    expect(top.pages).toEqual(pages);
    expect(top.toc).toEqual(["春之部", "秋之部"]);
  });
  it("have no title alone whose subtitle is printed under it", async () => {
    const { pages, toc } = await make(["# 木橋", "## 一個牧人的故事", LINE, "/# 燈塔", "## 一個水手的故事", LINE], [1, 2]);
    expect(pages).toEqual(["1 木橋 | 2 一個牧人的故事 | -", "1 燈塔 | 2 一個水手的故事 | -"]);
    expect(toc).toHaveLength(4);
  });
  it("are one where no level starts any", async () => {
    const { pages, toc } = await make(["# 木橋", LINE, "/# 燈塔", LINE], []);
    expect(pages).toEqual(["1 木橋 | - | 1 燈塔 | -"]);
    expect(toc).toEqual(["木橋", "燈塔"]);
  });
});
