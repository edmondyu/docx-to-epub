import { describe, expect, it } from "vitest";
import { FRAME, LINES, TITLE } from "../helpers/make-book.js";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";
import JSZip from "jszip";

const NOTICE = ["山谷的故事", "甲乙著", "一本關於牧人和鐘聲的書，寫村口老榕樹下的日子。"];
const IMPRINT = ["作者：甲乙", "出版：山谷出版社", "版次：二〇二六年初版", "ISBN 978-988-00000-0-2", "版權所有　翻印必究"];
type Print = [number, number, string][];

/** Two chapters in one thread, and pages of their own after them. */
async function files(after: { texts: string[]; picture?: ItemSpec["box"] }[], { isLooseBook = false }: { isLooseBook?: boolean } = {}): Promise<string[]> {
  const chapters = [["第一章　山谷", LINES[0]], ["第二章　鐘聲", LINES[1]], [LINES[2]]] as string[][];
  const set = (lines: string[]): string => lines.map((line) => para(line, line.startsWith("第") ? { style: "title", size: 20 } : {})).join("");
  const count = chapters.length;
  const pdf = fakePdf([
    ...chapters.map((lines): Print => lines.map((line, i) => [40, 80 + 40 * i, line])),
    ...after.map(({ texts }): Print => texts.map((line, i) => [40, 260 + 20 * i, line])),
  ], { images: Object.fromEntries(after.flatMap(({ picture }, i) => (picture ? [[count + i + 1, [{ box: picture, size: [900, 1200] }]]] : []))) });
  const idml = await makeIdml({
    pages: count + after.length, styles: TITLE,
    stories: { ...(isLooseBook ? Object.fromEntries(chapters.map((lines, i) => [`c${i}`, set(lines)])) : { s: chapters.map(set).join("") }), ...Object.fromEntries(after.map(({ texts }, i) => [`a${i}`, set(texts)])) },
    items: [
      ...chapters.map((_, page): ItemSpec => ({ page, box: FRAME, ...(isLooseBook ? { story: `c${page}` } : { story: "s", id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < count - 1 ? `f${page + 1}` : "n" }) })),
      ...after.flatMap(({ picture }, i): ItemSpec[] => [{ page: count + i, box: [40, 240, 360, 500], story: `a${i}` }, ...(picture ? [{ page: count + i, box: picture, file: "c.jpg" }] : [])]),
    ],
  });
  const book = await readIdml({ idml, pdf });
  const structure = book.paragraphs.flatMap(({ size }, index) => (size === 20 ? [{ index, role: "h1" as const }] : []));
  const { epub } = await buildIdmlWith({ book, pdf, meta: { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"], structure }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(epub);
  const names = Object.keys(zip.files).filter((name) => /chapter_\d+\.xhtml$/.test(name)).sort();
  return Promise.all(names.map(async (name) => (await zip.file(name)!.async("string")).replace(/^[^]*<body[^>]*>/, "").replace(/<img[^>]*>/g, "［圖］").replace(/<[^>]+>/g, "")));
}
const fileOf = (all: string[], text: string): number => all.findIndex((one) => one.includes(text));

describe("a page of its own after the last chapter", () => {
  it("is a file of its own, and no part of that chapter", async () => {
    const all = await files([{ texts: NOTICE }]);
    expect(all).toHaveLength(3);
    expect(all[1]).toContain(LINES[2]);
    expect(all[2]).toContain(NOTICE[2]);
  });

  it("is so with its picture, and before or after the imprint", async () => {
    for (const pages of [[{ texts: NOTICE, picture: [100, 60, 200, 200] as ItemSpec["box"] }, { texts: IMPRINT }], [{ texts: IMPRINT }, { texts: NOTICE, picture: [100, 60, 200, 200] as ItemSpec["box"] }]]) {
      const all = await files(pages);
      const at = fileOf(all, NOTICE[2]!);
      expect(all[at]).toContain("［圖］");
      expect(all[at]).not.toContain(LINES[2]);
      expect(all[at]).not.toContain("山谷出版社");
      expect(all[fileOf(all, LINES[2])]).not.toContain("［圖］");
    }
  });

  it("is one for each of several", async () => {
    expect(await files([{ texts: NOTICE }, { texts: NOTICE.map((line) => line.replace("山谷", "河谷").replace("牧人", "船家")) }])).toHaveLength(4);
  });

  it("stays with the chapter where it is no more than a name, or where the whole book is in frames of their own", async () => {
    expect(await files([{ texts: ["甲乙", "二〇二六年冬"] }])).toHaveLength(2);
    expect(await files([{ texts: NOTICE }], { isLooseBook: true })).toHaveLength(2);
  });
});
