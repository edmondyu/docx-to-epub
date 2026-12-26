import { describe, expect, it } from "vitest";
import { nameAfterNumber, suggestTitles } from "../../src/idml/headings.js";
import { LINES, chapter, make, plain, type Print } from "../helpers/make-book.js";
import { para, type ItemSpec } from "../helpers/make-idml.js";

const STYLES = ["title", "sub", "name"].map((name, i) => `<ParagraphStyle Self="ParagraphStyle/${name}" Name="${name}" PointSize="${[20, 14, 18][i]}"/>`).join("");
const contents = (...lines: string[]): { story: string; print: Print } => ({ story: ["目錄", ...lines].map((line) => para(line)).join(""), print: ["目錄", ...lines].map(plain) });
/** Each chapter of the text begins with the same small title, and has its number and name in a frame of their own over it. */
const framed = (names: string[][]): Parameters<typeof make> => [
  [
    contents(...names.map((name, i) => `${i + 1} ${name.join("")} ${i + 2}`)),
    ...names.map((name, i): { story: string; print: Print } => ({
      story: para("引子", { style: "sub", size: 14 }) + para(LINES[i % 4]!),
      print: [[40, 40, String(i + 1)], ...name.map((line, n): [number, number, string] => [60 + 20 * n, 40, line]), [40, 200, "引子"], [40, 230, LINES[i % 4]!]],
    })),
  ],
  {
    styles: STYLES,
    items: names.map((_, i): ItemSpec => ({ page: i + 1, box: [40, 20, 200, 60], story: `n${i}` })),
    stories: Object.fromEntries(names.map((name, i) => [`n${i}`, para(String(i + 1), { style: "number", size: 16 }) + name.map((line) => para(line, { style: "name", size: 18 })).join("")])),
  },
];

describe("a chapter whose number and name stand in a frame over its text", () => {
  it("has them before the small title that every chapter begins with", async () => {
    const [pages, options] = framed([["山谷"], ["鐘聲"], ["細雨"]]);
    const { html, report } = await make(pages, { ...options, isThread: true });
    expect([...html.matchAll(/<h\d[^>]*>(.*?)<\/h\d>/g)].map(([, title]) => title)).toEqual(["1　山谷", "引子", "2　鐘聲", "引子", "3　細雨", "引子"]);
    expect(report.map(({ code }) => code)).not.toContain("chapter-tail");
  });

  it("is one title however many lines its name is on", async () => {
    const { html, report } = await make(...framed([["山谷"], ["晨霧裡", "的", "鐘聲"], ["細雨", "之夜"]]));
    expect(html).toContain("2　晨霧裡的鐘聲</h1>");
    expect(html).toContain("3　細雨之夜</h1>");
    expect(report.map(({ code }) => code)).not.toContain("contents-unmatched");
  });
});

describe("what the list of contents says", () => {
  it("goes with the name of a part at the foot of its page", async () => {
    const list = (...lines: string[]): { story: string; print: Print } => ({ story: lines.map((line) => para(line)).join(""), print: lines.map(plain) });
    const { html } = await make([list("目錄", "1 山谷 3", "2 鐘聲 4", "～II～"), list("3 細雨 5", "4 榕樹 6"), ...["1 山谷", "2 鐘聲", "3 細雨", "4 榕樹"].map((name, i) => chapter(name, LINES[i]!))]);
    expect(html).not.toContain("II");
  });

  it("is told of where no title is a chapter it numbers", async () => {
    const pages = [contents("1 山谷 2", "2 鐘聲 3", "3 細雨 4"), chapter("1 山谷", LINES[0]), { story: para(LINES[1]), print: [plain(LINES[1])] }, chapter("3 細雨", LINES[2])];
    const { report } = await make(pages);
    expect(report.find(({ code }) => code === "contents-unmatched")).toMatchObject({ level: "yellow", detail: "PDF 第 1 頁「2 鐘聲」", pages: [1] });
    expect(report.map(({ code }) => code)).not.toContain("contents-differs");
  });

  it("is told of where the book has the name another way", async () => {
    const { report } = await make([contents("1 山谷 2", "2 沉睡的鐘聲 3", "3 細雨 4"), chapter("1 山谷", LINES[0]), chapter("2 睡的鐘聲", LINES[1]), chapter("3 細雨", LINES[2])]);
    expect(report.find(({ code }) => code === "contents-differs")).toMatchObject({ level: "yellow", detail: "PDF 第 1 頁「2 沉睡的鐘聲」，正文是「2 睡的鐘聲」" });
    expect(report.map(({ code }) => code)).not.toContain("contents-unmatched");
  });
});

describe("a chapter that ends in a title or a number", () => {
  const labels = (...indexes: number[]): NonNullable<Parameters<typeof make>[1]> => ({ structure: indexes.map((index) => ({ index, role: "h1" as const })) });

  it("is told of", async () => {
    const pages = [chapter("山谷", LINES[0], LINES[1], "二"), chapter("鐘聲", LINES[2])];
    const { report } = await make(pages, labels(0, 4));
    expect(report.find(({ code }) => code === "chapter-tail")).toMatchObject({ level: "yellow", detail: "PDF 第 1 頁「二」", pages: [1] });
  });

  it("is a part where it has nothing else, and is none where it ends in text", async () => {
    const { report } = await make([chapter("上部"), chapter("山谷", LINES[0]), chapter("鐘聲", LINES[1])], labels(0, 1, 3));
    expect(report.map(({ code }) => code)).not.toContain("chapter-tail");
  });
});

describe("a line drawn within the text", () => {
  const line = (width: number, height = 0): string => `<GraphicLine Self="l${width}" StrokeWeight="0.5" StrokeColor="Color/Black" ItemTransform="1 0 0 1 0 0"><Properties><PathGeometry><GeometryPathType PathOpen="true"><PathPointArray><PathPointType Anchor="0 0"/><PathPointType Anchor="${width} ${height}"/></PathPointArray></GeometryPathType></PathGeometry></Properties></GraphicLine>`;
  const written = (item: string): ReturnType<typeof make> => make([{ story: para(`<Content>心中有</Content>${item}<Content>。</Content>`) + para(LINES[0]), print: [plain("心中有。"), plain(LINES[0], 1)] }]);

  it("is a blank as long as it, up to what a small screen holds", async () => {
    expect((await written(line(40))).html).toContain("心中有＿＿＿＿。");
    expect((await written(line(400))).html).toContain(`心中有${"＿".repeat(15)}。`);
  });

  it("is no blank where it is all there is of its paragraph", async () => {
    const { html } = await make([{ story: para(LINES[0]) + para(line(40)) + para(LINES[1]), print: LINES.slice(0, 2).map(plain) }]);
    expect(html).not.toContain("＿");
  });

  it("is told of where it is no blank", async () => {
    const { html, report } = await written(line(30, 30));
    expect(html).toContain("心中有。");
    expect(report.find(({ code }) => code === "picture-in-text")).toMatchObject({ detail: "PDF 第 1 頁「心中有〔圖〕。」" });
  });
});

describe("a title set as a preface is", () => {
  // Those of the first kind are chapters, and those of the second under them.
  const levels = (contents: string[]): number[] => {
    const titles = ["推薦序", "蘇序", "一 山谷", "晨霧", "二 鐘聲", "三 細雨"];
    const lines = [...contents, ...titles.flatMap((title) => [title, LINES.join("").repeat(2)])];
    const infos = lines.map((text, index) => ({ index, text, styleName: "body", headingLevel: 0, fontSizePt: 10, bold: false, centered: false, inTable: false, pageBreakBefore: false, ...(index >= contents.length && titles.includes(text) && { pageBreakBefore: true, fontSizePt: /^[一二三]/.test(text) ? 20 : 14, styleName: /^[一二三]/.test(text) ? "Heading 1" : "Heading 2" }) })) as unknown as Parameters<typeof suggestTitles>[0];
    suggestTitles(infos, infos.map((_, index) => String(index + 1)));
    return titles.map((title) => infos.findLast(({ text }) => text === title)!.headingLevel);
  };

  it("is of the front matter too, before the first that is listed", () => {
    expect(levels(["目錄", "一 山谷 9", "二 鐘聲 13", "三 細雨 15"])).toEqual([1, 1, 1, 2, 1, 1]);
  });

  it("stays as it is where nothing tells where the front matter ends", () => {
    expect(levels([]).slice(1)).toEqual([2, 1, 2, 1, 1]);
  });
});

describe("nameAfterNumber", () => {
  it("gives what follows the number of a chapter, and nothing for a line that only has a number in it", () => {
    expect(["第三章 山谷", "3 山谷", "三、山谷", "第三章山谷", "Chapter", "1.2 山谷", "第三章", "3", "30歲那年", "山谷"].map(nameAfterNumber)).toEqual(["山谷", "山谷", "山谷", "山谷", "", "", "", "", "", ""]);
  });
});
