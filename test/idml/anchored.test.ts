import { describe, expect, it } from "vitest";
import { para, run } from "../helpers/make-idml.js";
import { LINES, make, plain } from "../helpers/make-book.js";

const placed = (id: string, width: number, height: number, file = `${id}.png`): string =>
  `<Rectangle Self="${id}" ItemTransform="1 0 0 1 20 -20"><Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>${[[0, 0], [0, height], [width, height], [width, 0]].map(([x, y]) => `<PathPointType Anchor="${x} ${y}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties><Image Self="${id}i"><Link Self="${id}l" LinkResourceURI="file:/${file}"/></Image></Rectangle>`;
const noteWith = (text: string, drawn: string): string => `<Footnote>${para(`<Content>${text}</Content>${drawn}`)}</Footnote>`;
const noted = (own: string): string => para(`<Content>${LINES[1]}</Content>${own}${run("")}`);
const image = (x: number, y: number, width: number, height: number) => ({ box: [x, y, x + width, y + height], size: [600, 600] });

const NOTE = "見木橋的網頁。";
const read = (own: string, images: ReturnType<typeof image>[], ...more: string[]) =>
  make([{ story: para("山谷", { style: "title", size: 20 }) + noted(own) + more.join("") + para(LINES[2]), print: [[40, 80, "山谷"], plain(LINES[1]), plain(LINES[2], 1), [40, 480, NOTE]] }], { images: { 1: images } });
const withoutPictures = (report: { code: string }[]): string[] => report.map(({ code }) => code).filter((code) => /picture/.test(code));

describe("a picture that stands in a note", () => {
  it("comes after the words of its note, as small as in print, and is told of nowhere as missing", async () => {
    const { html, report, css } = await read(noteWith(NOTE, placed("code", 57, 57)), [image(300, 470, 57, 57)]);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toMatch(/<div class="footnote"[^>]*>.*見木橋的網頁。<\/p><p class="word-wrap-break-word"><img class="fit wide-[^"]+" src="[^"]+" alt="[^"]+"\/><\/p><\/div>/);
    expect(css).toMatch(/img\.fit\.wide-\S+ \{ width: 5\.5em/);
    expect(withoutPictures(report)).toEqual([]);
  });

  it("is left to be told of where print has nothing of its size, or more than it can be", async () => {
    for (const images of [[image(300, 440, 90, 90)], [image(300, 470, 57, 57), image(200, 470, 57, 57)]]) {
      const { html, report } = await read(noteWith(NOTE, placed("code", 57, 57)), images);
      expect(html).not.toContain("<img ");
      expect(withoutPictures(report)).toContain("pdf-only-picture");
    }
  });
});

describe("a picture that stands in the text", () => {
  it("is put before its paragraph, those of one size in the order of print", async () => {
    const own = [placed("first", 90, 60), placed("second", 90, 60)].map((one) => para(one)).join("");
    const { html, report } = await read("", [image(60, 260, 90, 60), image(60, 180, 90, 60)], own);
    expect(html.match(/<img /g)).toHaveLength(2);
    expect(html.indexOf("<img ")).toBeGreaterThan(html.indexOf(LINES[1]!));
    expect(html.lastIndexOf("<img ")).toBeLessThan(html.indexOf(LINES[2]!));
    expect(withoutPictures(report)).toEqual([]);
  });
});

describe("a paragraph that is a picture alone", () => {
  it("has it from the next page, where print has it there", async () => {
    const { html, report } = await make([
      { story: para("山谷", { style: "title", size: 20 }) + para(LINES[1]) + para(placed("next", 90, 60)) + para(LINES[2]), print: [[40, 80, "山谷"], plain(LINES[1])] },
      { story: "", print: [[40, 330, LINES[2]]] },
    ], { images: { 2: [image(60, 180, 90, 60)] } });
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(withoutPictures(report)).toEqual([]);
  });
});

describe("a line too short to be looked for", () => {
  it("stands on the page where print has it, after the picture it is under", async () => {
    const { html } = await make([
      { story: para("山谷", { style: "title", size: 20 }) + para(LINES[1]), print: [[40, 80, "山谷"], plain(LINES[1])] },
      { story: para("蓖麻籽") + para(LINES[2]), print: [[40, 300, "蓖麻籽"], [40, 330, LINES[2]]] },
      { story: para(LINES[3]), print: [plain(LINES[3])] },
    ], { isThread: true, items: [{ page: 0, box: [60, 300, 300, 500], file: "a.png" }], images: { 1: [image(60, 300, 240, 200)] } });
    expect(html.indexOf("<img ")).toBeGreaterThan(html.indexOf(LINES[1]!));
    expect(html.indexOf("<img ")).toBeLessThan(html.indexOf("蓖麻籽"));
  });
});
