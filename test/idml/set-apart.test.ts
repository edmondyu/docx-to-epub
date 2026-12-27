import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";

const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const LONG = ["山谷的早晨十分安靜，只有牧人和羊群經過木橋。", "黃昏的鐘聲由遠處傳來，孩子坐在樹下聽故事。"];
const line = 'StrokeColor="Color/Black" StrokeWeight="1"';
const drawn = (page: number, y0: number, y1: number): ItemSpec => ({ page, box: [30, y0, 370, y1], drawn: line });
const rule = (page: number, y: number): ItemSpec => ({ page, box: [40, y, 360, y], drawn: line, isLine: true });

/** The boxes of a book, each story of it in one frame, its paragraphs 20 points apart. The first of a story whose name begins with `t` is a title. */
async function boxesOf(stories: Record<string, [page: number, y: number, lines: string[]]>, items: ItemSpec[], unseen: number[] = []): Promise<string[]> {
  const own = Object.entries(stories);
  const pages = Math.max(...own.map(([, [page]]) => page)) + 1;
  const frames = own.map(([story, [page, y, lines]]): ItemSpec => ({ page, story, box: [40, y - 12, 360, y + 20 * lines.length - 10] }));
  const pdf = fakePdf(Array.from({ length: pages }, (_, at) => own.flatMap(([, [page, y, lines]]) => (page === at && !unseen.includes(at) ? lines.map((text, i): [number, number, string] => [40, y + 20 * i, text]) : []))));
  const texts = Object.fromEntries(own.map(([story, [, , lines]]) => [story, lines.map((text) => para(text)).join("")]));
  const book = await readIdml({ idml: await makeIdml({ pages, stories: texts, items: [...frames, ...items] }), pdf });
  const titles = own.filter(([story]) => story.startsWith("t")).map(([, [, , lines]]) => lines[0]!);
  const structure = book.paragraphs.flatMap((one, index) => (titles.includes(textOf(one)) ? [{ index, role: "h1" as const }] : []));
  const { epub } = await buildIdmlWith({ book, pdf, meta, structure }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(epub);
  const html = (await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).sort().map((one) => zip.file(one)!.async("string")))).join("");
  return [...html.matchAll(/<div class="box ?([^"]*)">([^]*?)<\/div>/g)].map(([, kind, words]) => `${kind!.replace(" long-box", "")} ${words!.replace(/<[^>]*>|\s/g, "")}`);
}

describe("the title of a chapter with lines all around it", () => {
  const book = (under: string[]): Parameters<typeof boxesOf>[0] => ({ a: [0, 100, LONG], t: [1, 100, ["木橋的故事", ...under]], z: [1, 300, LONG] });

  it("is in a box with whom it is by, and without the text after it", async () => {
    expect(await boxesOf(book(["林溪", "牧人"]), [drawn(1, 80, 170)])).toEqual(["box-lines 木橋的故事林溪牧人"]);
  });

  it("is in none where nothing else is, as the lines only adorn it", async () => {
    expect(await boxesOf(book([]), [drawn(1, 80, 130)])).toEqual([]);
  });

  it("is so where the PDF has the page as outlines, by its frame and with short lines only", async () => {
    // The text goes on in a second frame, which may begin with any of its lines.
    const more: ItemSpec = { page: 1, story: "t", box: [40, 400, 360, 500] };
    expect(await boxesOf(book(["林溪", LONG[0]!]), [drawn(1, 80, 170), more], [1])).toEqual(["box-lines 木橋的故事林溪"]);
    expect(await boxesOf(book(["林溪"]), [drawn(1, 280, 370)], [1])).not.toContainEqual(expect.stringContaining("木橋的故事"));
  });
});

describe("lines in an imprint", () => {
  const imprint = ["書名：測試書", "作者：林溪", "出版：北岸出版社", "印刷：北岸印刷", "版次：2020年1月初版", "ISBN 978-0-00-000000-2", "定價：一百元", "版權所有　翻印必究"];
  const record = ["測試書／林溪著", "北岸市：北岸出版社，2020年", "分類號：000.00"];
  const book = { t: [0, 100, ["木橋的故事", ...LONG]], i: [1, 60, imprint], r: [1, 300, record] } as Parameters<typeof boxesOf>[0];

  it("are around the record of the library alone", async () => {
    expect(await boxesOf(book, [drawn(1, 280, 370)])).toEqual([`box-lines ${record.join("")}`]);
    expect(await boxesOf(book, [rule(1, 280), rule(1, 370)])).toEqual([`box-rows ${record.join("")}`]);
  });

  it("are left out where they are around all of it", async () => {
    expect(await boxesOf(book, [drawn(1, 40, 370)])).toEqual([]);
  });
});
