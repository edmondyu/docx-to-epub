import { describe, expect, it } from "vitest";
import type { PageCandidates } from "../../src/idml/candidates.js";
import type { BookPara } from "../../src/idml/read.js";
import type { Box } from "../../src/idml/types.js";
import { unplacedOn } from "../../src/idml/unplaced.js";
import { LINES, make, plain } from "../helpers/make-book.js";
import { para, type ItemSpec } from "../helpers/make-idml.js";

const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });
type Text = [text: string, box: Box, more?: Partial<BookPara>];

/** What stays of the pictures of a page with these words, `there` being the box of one that is in the book. */
function left(texts: Text[], { pictures = [box(100, 100, 300, 300)], there = [] as Box[], titles = [] as number[] } = {}) {
  const paragraphs = texts.map(([text, , more], i) => ({ story: `s${i}`, isPlaced: true, isCaption: false, table: null, inlines: [{ kind: "text", text }], ...more })) as unknown as BookPara[];
  const page = {
    number: 7, trim: box(0, 0, 400, 600),
    candidates: [
      ...pictures.map((own, i) => ({ id: `P${i}`, kind: "drawing", box: own, share: 0.1, text: "", paragraphs: [], isTaken: false })),
      ...texts.map(([text, own], i) => ({ id: `T${i}`, kind: "text", box: own, share: 0.01, text, paragraphs: [i], isTaken: false })),
    ],
  } as unknown as PageCandidates;
  return unplacedOn(page, paragraphs, there.map((own) => ({ number: 7, box: own })), new Set(titles), new Set(), 10);
}
const LABELS: Text[] = [["毒牙", box(120, 120, 150, 130)], ["毒腺", box(200, 150, 230, 160)], ["毒液管", box(150, 200, 190, 210)]];
const NAME: Text = ["毒蛇的身體構造", box(140, 315, 260, 330)];

describe("the words of a picture that is not in the book", () => {
  it("are the names of its parts, and what is under it", () => {
    expect(left([...LABELS, NAME])).toEqual([{ number: 7, labels: [0, 1, 2], caption: [3] }]);
  });

  it("are its caption alone where it has no names, but not a line that nothing says is one", () => {
    expect(left([["圖一　木橋", NAME[1], { isCaption: true }]])).toEqual([{ number: 7, labels: [], caption: [0] }]);
    expect(left([NAME])).toEqual([]);
  });

  it.each<[string, Partial<BookPara>, string]>([["small", { size: 8 }, "橋下的羊群"], ["numbered", { size: 10 }, "圖 3 橋下的羊群"], ["in the running text", { size: 8, isPlaced: false }, "橋下的羊群"]])("are a caption by how it looks: %s", (_, more, text) => {
    expect(left([[text, NAME[1], more]])).toEqual([{ number: 7, labels: [], caption: [0] }]);
    // Over it, or far under, it is of something else.
    expect(left([[text, box(140, 400, 260, 410), more]])).toEqual([]);
  });

  it("are no text of the book that begins with the number of the picture", () => {
    expect(left([...LABELS, ["圖 3 顯示了毒蛇的身體構造。牠的毒牙連着毒腺。", NAME[1], { size: 10, isPlaced: false }]])).toEqual([{ number: 7, labels: [0, 1, 2], caption: [] }]);
  });

  it("are none where the picture is in the book, or the caption is nearer to one that is", () => {
    expect(left([...LABELS, NAME], { there: [box(100, 100, 300, 300)] })).toEqual([]);
    const next = box(100, 332, 300, 500);
    expect(left([["圖一　木橋", box(140, 318, 260, 330), { isCaption: true }]], { pictures: [box(100, 100, 300, 300), next], there: [next] })).toEqual([]);
  });

  it.each<[string, Text[], number[]?]>([
    ["so few", LABELS.slice(0, 2)],
    ["of one story", LABELS.map(([text, own]) => [text, own, { story: "one" }])],
    ["of the running text", LABELS.map(([text, own]) => [text, own, { isPlaced: false }])],
    ["with sentences among them", [...LABELS, ["牧人趕着羊群走過木橋，村口的老榕樹下，孩子圍坐。", box(110, 220, 290, 290)]]],
    ["with a title", LABELS, [0]],
  ])("are not its labels when %s", (_, texts, titles) => expect(left(texts, { titles })).toEqual([]));
});

describe("a picture in a box that is not in the book", () => {
  const ruled = '<ParagraphStyleRange ParagraphBorderOn="true" ParagraphBorderLeftLineWeight="2" LeftIndent="10" ';
  const NAMES: [string, number, number][] = [["毒牙", 120, 320], ["毒腺", 200, 350], ["毒液管", 150, 390]];
  it("has its words after the box, its name last, and is told of", async () => {
    const boxed = [1, 2].map((i) => para(LINES[i]!).replace("<ParagraphStyleRange ", ruled)).join("");
    const { html, report } = await make([
      { story: para(LINES[0]) + boxed, print: [...[0, 1, 2].map((i): [number, number, string] => [40, 80 + i * 20, LINES[i]!]), ...NAMES.map(([text, x, y]): [number, number, string] => [x, y, text]), [140, 460, NAME[0]]] },
      { story: para(LINES[3]), print: [plain(LINES[3])] },
    ], {
      isThread: true,
      stories: { ...Object.fromEntries(NAMES.map(([text], i) => [`n${i}`, para(text, { size: i ? 7 : 14 })])), name: para(NAME[0], { size: 9 }) },
      items: [...NAMES.map(([, x, y], i): ItemSpec => ({ page: 0, story: `n${i}`, box: [x, y - 8, x + 40, y + 4] })), { page: 0, story: "name", box: [140, 450, 260, 465] }],
      images: { 1: [{ box: [100, 300, 300, 440], size: [800, 600] }] } as never,
    });
    const words = html.replace(/<[^>]*>/g, "|");
    const at = [LINES[2]!, ...NAMES.map(([text]) => text), NAME[0]].map((text) => words.lastIndexOf(text));
    expect(at.every((one) => one >= 0)).toBe(true);
    expect(Math.max(...at.slice(1, 4))).toBeLessThan(at[4]!);
    expect(/<div class="box box-left[^]*?<\/div>/.exec(html)![0]).not.toMatch(/毒/);
    expect(report.find(({ code }) => code === "picture-words-left")).toMatchObject({ level: "yellow", pages: [1], detail: "PDF 第 1 頁：圖內 3 段文字，圖說「毒蛇的身體構造」" });
  });
});
