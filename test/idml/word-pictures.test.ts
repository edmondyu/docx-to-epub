import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { capturePictures } from "../../src/idml/capture.js";
import { readIdml } from "../../src/idml/read.js";
import { wordPicture, wordsCss } from "../../src/idml/word-pictures.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import { fakePdf, makeIdml, paintedRender, PAGE, para, type BookSpec } from "../helpers/make-idml.js";
import { unzip } from "../helpers/book.js";
import { FRAME, LINES, TITLE } from "../helpers/make-book.js";

type Corner = [number, number];
const corners = (points: Corner[], curve = 0): string =>
  `<Properties><PathGeometry><GeometryPathType><PathPointArray>${points.map(([x, y]) => `<PathPointType Anchor="${x} ${y}" LeftDirection="${x} ${y - curve}" RightDirection="${x} ${y + curve}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties>`;
const box = (width: number, height: number): Corner[] => [[0, 0], [0, height], [width, height], [width, 0]];
const shape = (id: string, points: Corner[], curve = 0): string => `<Polygon Self="${id}" FillColor="Color/Black" ItemTransform="1 0 0 1 0 0">${corners(points, curve)}</Polygon>`;
const word = (before: string, shapes: string, after: string): string => `<Content>${before}</Content><Group Self="g" ItemTransform="1 0 0 1 0 0">${shapes}</Group><Content>${after}</Content>`;

/** A page whose drawings stand at these places, as [left, top, right, bottom]. */
function withDrawings(pdf: PdfSource, drawings: number[][], rules: number[][] = []): PdfSource {
  const up = ([x0, y0, x1, y1]: number[]): number[] => [x0!, PAGE.height - y1!, x1!, PAGE.height - y0!];
  return { ...pdf, pictures: async (number) => ({ images: [], drawings: number === 1 ? drawings.map(up) : [], rules: number === 1 ? rules.map(up) : [] }) };
}

async function make(stories: string, print: Parameters<typeof fakePdf>[0], drawings: number[][], rules?: number[][]): Promise<{ html: string; css: string; codes: string[]; item(code: string): { detail?: string; pages?: number[] } | undefined }> {
  const spec: BookSpec = { pages: print.length, stories: { body: stories }, styles: TITLE, items: print.map((_, page) => ({ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < print.length - 1 ? `f${page + 1}` : "n", story: "body", box: FRAME })) };
  const pdf = { ...withDrawings(fakePdf(print), drawings, rules), render: paintedRender((x, y) => (Math.floor(x) + Math.floor(y)) % 4 < 2 ? [0, 0, 0] : [255, 255, 255]) };
  const book = await readIdml({ idml: await makeIdml(spec), pdf });
  const { epub, report } = await buildIdmlWith({ book, pdf, meta: { title: "山谷晨霧", author: "林溪" } as never }, await nodeImageProcessor());
  const zip = await unzip(epub);
  const pages = await Promise.all([1, 2, 3].map((n) => zip(`OEBPS/Text/chapter_00${n}.xhtml`).catch(() => "")));
  return { html: pages.join("\n"), css: await zip("OEBPS/Styles/3ook-extra.css").catch(() => ""), codes: report.map(({ code }) => code), item: (code) => report.find((one) => one.code === code) };
}

describe("small drawings among words", () => {
  const LETTERS = shape("a", box(6, 7)) + shape("b", box(4, 9)) + shape("c", box(2, 2));
  const text = para(word("山谷的名字是", LETTERS, "，沒有人記得。")) + para(LINES[1]);
  const print: Parameters<typeof fakePdf>[0] = [[[40, 80, "山谷的名字是"], [130, 80, "，沒有人記得。"], [40, 110, LINES[1]]]];
  const drawn = [[101, 72, 107, 79], [108, 71, 112, 80]];

  it("stand in the line as print has them, as high beside its letters", async () => {
    const { html, css, codes, item } = await make(text, print, [...drawn, [113, 78, 115, 80]]);
    expect(html).toMatch(/山谷的名字是<img class="word-\d+-\d+" src="[^"]+" alt="圖片"\/>，沒有人記得。/);
    expect(css).toMatch(/img\.word-\d+-\d+ \{ display: inline;[^}]*height: 1[^}]*em;/);
    expect(item("word-pictures")).toMatchObject({ detail: "PDF 第 1 頁「山谷的名字是〔圖〕，沒有人記得。」", pages: [1] });
    expect(codes).not.toContain("picture-in-text");
    expect(codes).not.toContain("conservation-failed");
  });

  it("stand in a note too, which is told of by its words, and by its page where print has none", async () => {
    const own = `<Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange PointSize="10">${word("山谷的名字是", LETTERS, "，沒有人記得。")}</CharacterStyleRange></ParagraphStyleRange></Footnote>`;
    const body = para(`<Content>${LINES[1].slice(0, 6)}</Content>${own}<Content>${LINES[1].slice(6)}</Content>`);
    const lines: typeof print = [[[40, 40, LINES[1]], [40, 80, "山谷的名字是"], [130, 80, "，沒有人記得。"]]];
    const { html, css, item, codes } = await make(body, lines, [...drawn, [113, 78, 115, 80]]);
    expect(html).toMatch(/山谷的名字是<img class="word-\d+-\d+" src="[^"]+" alt="圖片"\/>，沒有人記得。/);
    expect(css).toMatch(/img\.word-\d+-\d+ /);
    expect(item("word-pictures")).toMatchObject({ detail: "PDF 第 1 頁註文「山谷的名字是〔圖〕，沒有人記得。」", pages: [1] });
    expect(codes).not.toContain("conservation-failed");
    const lost = await make(body, lines, []);
    expect(lost.html).not.toContain("<img");
    expect(lost.item("picture-in-text")).toMatchObject({ detail: "PDF 第 1 頁註文「山谷的名字是〔圖〕，沒有人記得。」", pages: [1] });
  });

  it("have a rule where they stand above the foot of the letters", () => {
    const html = wordPicture("Images/a.png", "圖片", { high: 56, under: -8 }) + wordPicture("Images/b.png", "圖片", { high: 100, under: 14 });
    const names = [...html.matchAll(/class="([^"]+)"/g)].map(([, name]) => name);
    const css = wordsCss(html);
    for (const name of names) expect(css).toContain(`img.${name} {`);
    expect(css).toMatch(/height: 0\.56em;[^}]*vertical-align: 0\.08em/);
    expect(css).toMatch(/height: 1em;[^}]*vertical-align: -0\.14em/);
  });

  it("may have a plain box among them", async () => {
    expect((await make(text, print, drawn, [[113, 78, 115, 80]])).codes).toContain("word-pictures");
  });

  it.each([["are not drawn", []], ["are drawn in two places", [...drawn, [113, 78, 115, 80], [201, 72, 207, 79], [208, 71, 212, 80], [213, 78, 215, 80]]]])("are told of where they %s", async (_, drawings) => {
    const { html, codes } = await make(text, print, drawings);
    expect(html).not.toContain("<img");
    expect(codes).toContain("picture-in-text");
  });

  it("stand between the letters of a column, in the middle of a line across, where text runs down", async () => {
    const upright = text.replace("<ParagraphStyleRange", '<StoryPreference StoryOrientation="Vertical"/><ParagraphStyleRange');
    const down = (x: number, y: number, said: string): [number, number, string][] => [...said].map((letter, i) => [x, y + i * 10, letter]);
    const { html, css, codes } = await make(upright, [[...down(300, 80, "山谷的名字是"), ...down(300, 152, "，沒有人記得。"), ...down(270, 80, LINES[1])]], [[293, 134, 299, 141], [300, 133, 304, 142], [305, 140, 307, 142]]);
    expect(html).toMatch(/山谷的名字是<img class="word-\d+-\d+" src="[^"]+" alt="圖片"\/>，沒有人記得。/);
    expect(css).toMatch(/img\.word-\d+-\d+ \{[^}]*height: (?:0\.9|1)[^}]*em;[^}]*vertical-align: -0\.[01]/);
    expect(codes).not.toContain("picture-in-text");
  });

  it("are cut out as large as their box, whatever paper is in it, as the line gives them that height", async () => {
    const seen = withDrawings(fakePdf(print), [...drawn, [113, 78, 115, 80]]);
    const pdf = { ...seen, pictures: async (number: number) => ({ ...(await seen.pictures!(number)), sizes: [] }), render: paintedRender((x, y) => (Math.floor(x / 8) + Math.floor(y / 8)) % 3 ? [255, 255, 255] : [0, 0, 0]) };
    const book = await readIdml({ idml: await makeIdml({ pages: 1, stories: { body: text }, styles: TITLE, items: [{ page: 0, box: FRAME, story: "body" }] }), pdf });
    const [[id, { box }]] = [...book.pictures] as [[string, { box: { x0: number; y0: number; x1: number; y1: number } }]];
    const { width, height } = await sharp((await capturePictures(book, pdf, await nodeImageProcessor())).images.get(id)!.data).metadata();
    expect(width! / height!).toBeCloseTo((box.x1 - box.x0) / (box.y1 - box.y0), 1);
  });

  const placed = (width: number): string => `<Content>山谷的名字是</Content><Rectangle Self="r" ItemTransform="1 0 0 1 0 0">${corners(box(width, width))}<Image><Link LinkResourceURI="file:/x/sign.ai"/></Image></Rectangle><Content>，沒有人記得。</Content>`;
  it("may be a file as large as a letter, whatever it is drawn of", async () => {
    const parts = [[101, 70, 112, 76], [103, 76, 108, 81], [102, 72, 104, 74]];
    const { html, codes } = await make(para(placed(11)) + para(LINES[1]), print, parts);
    expect(html).toMatch(/山谷的名字是<img class="word-[^>]+>，沒有人記得。/);
    expect(codes).not.toContain("picture-in-text");
    // Not where print has something smaller there.
    expect((await make(para(placed(11)) + para(LINES[1]), print, parts.slice(2))).codes).toContain("picture-in-text");
  });

  it.each([["a speck", '<Rectangle Self="r" FillColor="Color/Black" ItemTransform="1 0 0 1 0 0">', 2, false], ["as large as a letter", '<Oval Self="r" FillColor="Color/Black" ItemTransform="1 0 0 1 0 0">', 9, true]] as const)("are told of but for %s that a paragraph only draws", async (_, open, size, isTold) => {
    const drawn = `${open}${corners(box(size, size))}</${/\w+/.exec(open)![0]}><Content>${LINES[0]}</Content>`;
    expect((await make(para(drawn) + para(LINES[1]), [[[40, 80, LINES[0]], [40, 110, LINES[1]]]], [])).codes.includes("picture-in-text")).toBe(isTold);
  });

  it("are the letters that the list of contents has in a title", async () => {
    const contents = para("目錄", { style: "title", size: 20 }) + ["一 河邊的小村 2", "二 沉睡的木橋 3", "三 遠方的鐘聲 4"].map((line) => para(line)).join("");
    const body = para("一 河邊的小村", { style: "title", size: 20 }) + para(LINES[0]) + para(word("二 ", shape("a", box(15, 15)), "睡的木橋"), { style: "title", size: 20 }) + para(LINES[2]) + para("三 遠方的鐘聲", { style: "title", size: 20 }) + para(LINES[3]);
    const { html, item } = await make(contents + body, [
      [[40, 80, "目錄"], [40, 110, "一 河邊的小村 2"], [40, 140, "二 沉睡的木橋 3"], [40, 170, "三 遠方的鐘聲 4"]],
      [[40, 80, "一 河邊的小村"], [40, 110, LINES[0]]],
      [[40, 80, "二 "], [100, 80, "睡的木橋"], [40, 110, LINES[2]]],
      [[40, 80, "三 遠方的鐘聲"], [40, 110, LINES[3]]],
    ], []);
    expect(html.replace(/<[^>]*>/g, "")).toMatch(/二\s*沉睡的木橋/);
    expect(item("title-letters-restored")).toMatchObject({ pages: [3] });
  });

  it("are no letters of another entry that begins or ends as the title does", async () => {
    const contents = para("目錄", { style: "title", size: 20 }) + ["山谷的故事 2", "山谷的故事續篇 3", "遠方的鐘聲 4"].map((line) => para(line)).join("");
    const body = para(word("山谷的故事", shape("a", box(15, 15)), ""), { style: "title", size: 20 }) + para(LINES[0]) + para("山谷的故事續篇", { style: "title", size: 20 }) + para(LINES[2]) + para("遠方的鐘聲", { style: "title", size: 20 }) + para(LINES[3]);
    const { html, codes } = await make(contents + body, [
      [[40, 80, "目錄"], [40, 110, "山谷的故事 2"], [40, 140, "山谷的故事續篇 3"], [40, 170, "遠方的鐘聲 4"]],
      [[40, 80, "山谷的故事"], [40, 110, LINES[0]]], [[40, 80, "山谷的故事續篇"], [40, 110, LINES[2]]], [[40, 80, "遠方的鐘聲"], [40, 110, LINES[3]]],
    ], []);
    expect(codes).not.toContain("title-letters-restored");
    expect(html.match(/<h1[^>]*>[^]*?續篇/g)).toHaveLength(1);
  });

  it("are no signs of a list where they are empty, to be ticked", async () => {
    const empty = shape("a", box(3, 3)).replace('FillColor="Color/Black"', 'FillColor="Swatch/None" StrokeColor="Color/Black" StrokeWeight="1"');
    expect((await make(para(LINES[0]) + para(`${empty}<Content> ${LINES[1]}</Content>`), [[[40, 80, LINES[0]], [50, 110, LINES[1]]]], [])).codes).not.toContain("drawn-dots");
  });

  const round: Corner[] = [[0, 1.5], [1.5, 0], [3, 1.5], [1.5, 3]];
  it.each([["round", round, 0.8, "•"], ["square", box(3, 3), 0, "■"], ["on its corner", round, 0, "◆"]] as const)("make a list where they are dots before its lines: %s", async (_, points, curve, sign) => {
    const line = (id: string, said: string): string => para(`${shape(id, [...points], curve)}<Content> ${said}</Content>`);
    const { html, codes } = await make(para(LINES[0]) + line("a", LINES[1]) + line("b", LINES[2]) + para(LINES[3]), [[[40, 80, LINES[0]], [50, 110, LINES[1]], [50, 140, LINES[2]], [40, 170, LINES[3]]]], []);
    expect(codes).toContain("drawn-dots");
    expect(codes).not.toContain("conservation-failed");
    expect(html).toMatch(sign === "•" ? /<ul>\s*<li>/ : /<ul|■|◆/);
  });

  it("make no list of a line in a note", async () => {
    const own = `<Content>${LINES[0]}</Content><Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange PointSize="10">${shape("a", box(3, 3))}<Content> ${LINES[1]}</Content></CharacterStyleRange></ParagraphStyleRange></Footnote>`;
    const { html, codes } = await make(para(own), [[[40, 80, LINES[0]], [50, 410, LINES[1]]]], []);
    expect(codes).not.toContain("drawn-dots");
    expect(codes).toContain("picture-in-text");
    expect(html).toContain(LINES[1]);
  });
});
