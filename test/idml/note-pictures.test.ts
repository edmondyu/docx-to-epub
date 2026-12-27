import { describe, expect, it } from "vitest";
import { notePictureItems, notesOfPictures, type NotePicture } from "../../src/idml/note-pictures.js";
import { lettersOf } from "../../src/idml/print.js";
import { note, para, type ItemSpec } from "../helpers/make-idml.js";
import { LINES, chapter, make, type Print } from "../helpers/make-book.js";

/** Paragraphs of some lines each, as those of a real page. */
const PARAS = LINES.map((line, i) => ["一二三四"[i]!, line, line, line].join(""));
const lines = (i: number, from: number): Print => [0, 1, 2, 3].map((row) => [40, from + row * 15, PARAS[i]!.slice(row * 17, (row + 1) * 17)]).filter(([, , text]) => text) as Print;
const NEXT = PARAS.slice(0, 3).map((text) => chapter("河邊", text));

const ALL: [string, string, number][] = [["n1", "甲園的資料見 https://example.com/first/", 480], ["n2", "乙園的資料見 https://example.com/\nsecond.html。", 520]];
const picture = (y0: number, address?: string): NotePicture => ({ page: 0, box: { x0: 300, y0, x1: 340, y1: y0 + 30 }, ...(address && { address }) });
/** Which note each picture is of, on a page with two and with text at some height. */
const of = (pictures: NotePicture[], { text = 100, isVertical = false, NOTES = ALL } = {}) => {
  const lines: [string, number][] = [["正文一段", text], ...NOTES.map(([, said, y]): [string, number] => [said, y])];
  const y = lines.flatMap(([said, at]) => [...lettersOf(said)].map(() => at));
  const book = {
    isVertical, match: { offset: 0 },
    paragraphs: [{ page: 0, isPlaced: false, place: { page: 0, at: 0 }, inlines: [{ kind: "text", text: "正文一段" }, ...NOTES.map(([id]) => ({ kind: "note", id }))] }],
    notes: new Map(NOTES.map(([id, said]) => [id, [{ size: 8, inlines: [{ kind: "text", text: said }] }]])),
    print: [{ letters: lines.map(([said]) => lettersOf(said)).join(""), x: y.map(() => 40), y, number: 7 }],
  } as unknown as Parameters<typeof notesOfPictures>[0] & Parameters<typeof notePictureItems>[0];
  const { notes, unsure } = notesOfPictures(book, pictures);
  return { ids: pictures.map((one) => notes.get(one)), unsure: unsure.length, items: notePictureItems(book, unsure) };
};

describe("a picture beside the notes of its page", () => {
  it("is of the note that has the address of its code, wherever it stands", () => {
    expect(of([picture(505, "http://www.example.com/first"), picture(470, "https://example.com/second.html")])).toMatchObject({ ids: ["n1", "n2"], unsure: 0 });
  });

  it("is else of the note on its lines", () => {
    expect(of([picture(460), picture(505, "https://example.com/other")])).toMatchObject({ ids: ["n1", "n2"], unsure: 0, items: [] });
  });

  it("is of the one on its lines where two begin alike", () => {
    const alike: typeof ALL = [["n1", "見 https://www.example.com/first", 480], ["n2", "見 https://www.example.com/second", 520]];
    expect(of([picture(460), picture(512)], { NOTES: alike })).toMatchObject({ ids: ["n1", "n2"], unsure: 0 });
  });

  it("is of the last note, and told of, where nothing tells", () => {
    expect(of([picture(550)])).toMatchObject({ ids: ["n2"], unsure: 1, items: [{ level: "yellow", code: "note-picture-unsure", pages: [7] }] });
  });

  it("is of none above the notes, where the text goes on under them, or in a book set downwards", () => {
    expect(of([picture(200)]).ids).toEqual([undefined]);
    expect(of([picture(505)], { text: 560 }).ids).toEqual([undefined]);
    expect(of([picture(505)], { isVertical: true }).ids).toEqual([undefined]);
  });

  it("goes into the note, and leaves no paragraph behind in the text", async () => {
    const box: ItemSpec["box"] = [300, 480, 340, 520];
    const story = para("山谷", { style: "title", size: 20 }) + para(PARAS[0]!) + para(PARAS[1]!) + para(`<Content>${PARAS[2]}</Content>${note("甲園的資料見於園內碑文")}`);
    const { html } = await make([{ story, print: [[40, 80, "山谷"], ...lines(0, 110), ...lines(1, 170), ...lines(2, 230), [40, 500, "甲園的資料見於園內碑文"]] }, ...NEXT], { isThread: true, items: [{ page: 0, box, file: "a.jpg" }], images: { 1: [{ box, size: [400, 400] }] } });
    expect(html.split("<img")).toHaveLength(2);
    expect(html).toMatch(/甲園的資料見於園內碑文.*<img/);
    expect(html).not.toMatch(/<p[^>]*>\s*<\/p>/);
  });
});

describe("a picture the text runs around", () => {
  const at = async (print: Print, story: string, box: ItemSpec["box"] = [250, 160, 350, 260]): Promise<string> => {
    const { html } = await make([{ story, print }, ...NEXT], { isThread: true, items: [{ page: 0, box, file: "a.jpg" }], images: { 1: [{ box, size: [900, 1200] }] } });
    return html.replace(/<img[^>]*>/, "［圖］").replace(/<[^>]+>/g, "");
  };
  const title = para("山谷", { style: "title", size: 20 });
  const whole = [0, 1, 2, 3].flatMap((i) => lines(i, 110 + 60 * i));
  const body = PARAS.map((text) => para(text)).join("");

  it("stands after the paragraph beside its top, not at the end of the page", async () => {
    expect(await at([[40, 80, "山谷"], ...whole], title + body, [250, 150, 350, 260])).toContain(`${PARAS[0]}［圖］${PARAS[1]}`);
  });

  it("does not part a title from its text", async () => {
    const small = para("木橋", { style: "title", size: 14 });
    const print: Print = [[40, 80, "山谷"], ...lines(0, 95), [40, 165, "木橋"], ...lines(1, 185), ...lines(2, 245), ...lines(3, 305)];
    expect(await at(print, title + para(PARAS[0]!) + small + PARAS.slice(1).map((text) => para(text)).join(""))).toContain(`木橋${PARAS[1]}［圖］${PARAS[2]}`);
  });

  it("stays at the end where it is in the next column, whose lines are not beside it", async () => {
    const story = title + PARAS.map((text) => para(text)).join("");
    const { html } = await make([{ story, print: [[40, 80, "山谷"], ...whole] }, ...NEXT], { isThread: true, items: [{ page: 0, box: [365, 150, 398, 260], file: "a.jpg" }], images: { 1: [{ box: [365, 150, 398, 260], size: [900, 1200] }] } });
    expect(html.replace(/<img[^>]*>/, "［圖］").replace(/<[^>]+>/g, "")).toContain(`${PARAS[3]}［圖］`);
  });

  it("stays at the end where no lines are beside it", async () => {
    expect(await at([[40, 80, "山谷"], ...whole], title + body, [100, 360, 300, 500])).toContain(`${PARAS[3]}［圖］`);
  });
});
