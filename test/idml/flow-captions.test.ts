import { describe, expect, it } from "vitest";
import { PARTED, pairCaptions } from "../../src/idml/figures.js";
import { flowCaptions, labelsOver } from "../../src/idml/flow-captions.js";
import { bookTitlesIn } from "../../src/idml/title-page.js";
import type { BookPara, IdmlBook } from "../../src/idml/read.js";
import type { Plate } from "../../src/idml/plates.js";
import type { Box, Graphic, Inline } from "../../src/idml/types.js";

type Spec = { text?: string; style?: string; size?: number; at?: [x: number, y: number]; page?: number; picture?: Box; isCaption?: boolean; isPlaced?: boolean };
const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 });

/** Pages whose letters stand 9 points apart from where each paragraph is. */
function bookOf(specs: Spec[]) {
  const pages = [0, 1].map((number) => ({ number: number + 1, letters: "", x: [] as number[], y: [] as number[] }));
  const pictures = new Map<string, Graphic>();
  const paragraphs = [...specs, { text: "村口的老榕樹下，孩子圍坐聽故事。", page: 1 }].map(({ text = "", style = "body", size = 9, at, page = 0, picture, isCaption, isPlaced = false }, i) => {
    const own = pages[page]!;
    const place = at ? { page, at: own.letters.length } : null;
    if (at) [...text].forEach((letter, n) => { own.letters += letter; own.x.push(at[0] + n * size); own.y.push(at[1]); });
    if (picture) pictures.set(`g${i}`, { id: `g${i}`, page, pages: [page], box: picture, file: "x.jpg" } as Graphic);
    const inlines: Inline[] = picture ? [{ kind: "graphic", id: `g${i}`, ornament: null } as Inline] : [{ kind: "text", text, marks: {} } as Inline];
    return { inlines, story: picture ? "p" : "s", page, place, size, styleName: style, isPicture: !!picture, isCaption: !!isCaption, isPlaced, table: null } as unknown as BookPara;
  });
  const book = { paragraphs, print: pages, match: { offset: 0 }, layout: { frames: [], pages: [] } } as unknown as IdmlBook;
  const bound = (plates: Plate[] = []) => {
    const { of, report } = flowCaptions(book, pictures, plates, () => false);
    return { of: [...of].map(([one, own]) => [paragraphs.includes(one as BookPara) ? paragraphs.indexOf(one as BookPara) : one, own]), codes: report.map(({ code }) => code) };
  };
  return { book, bound };
}
const KNOWN: Spec = { text: "清晨的木橋", style: "caption", page: 1, isCaption: true, isPlaced: true };

describe("captions in the running text", () => {
  it("are those in the style of one in a frame, of the picture they are beside or under", () => {
    const picture = { picture: box(40, 100, 240, 300) };
    expect(bookOf([KNOWN, picture, { text: "黃昏的榕樹", style: "caption", at: [60, 315] }]).bound()).toEqual({ of: [[1, [2]]], codes: ["captions-in-text"] });
    expect(bookOf([KNOWN, { text: "黃昏的榕樹", style: "caption", at: [250, 290] }, picture]).bound().of).toEqual([[2, [1]]]);
    // The next page has another.
    expect(bookOf([KNOWN, { text: "黃昏的榕樹", style: "caption", at: [60, 315] }, { ...picture, page: 1 }]).bound()).toEqual({ of: [], codes: [] });
  });

  it("are none in the style of the text, or where no caption has a style with a name", () => {
    const picture = { picture: box(40, 100, 240, 300) };
    expect(bookOf([KNOWN, picture, { text: "黃昏的榕樹", at: [60, 315] }]).bound().codes).toEqual([]);
    expect(bookOf([{ ...KNOWN, style: "" }, picture, { text: "黃昏的榕樹", style: "", at: [60, 315] }]).bound().codes).toEqual([]);
    // Nor where a caption is set as the text is.
    expect(bookOf([KNOWN, picture, { text: "黃昏的榕樹", style: "caption", at: [60, 315] }, { text: "晨霧籠罩山谷，牧人趕着羊群走過木橋。", style: "caption", page: 1 }]).bound().codes).toEqual([]);
  });

  it("stay in the text and are told of where they are as near to two pictures, or to none on their page", () => {
    const said = { text: "黃昏的榕樹", style: "caption", at: [150, 200] as [number, number] };
    expect(bookOf([KNOWN, { picture: box(40, 100, 145, 300) }, said, { picture: box(200, 100, 360, 300) }]).bound()).toEqual({ of: [], codes: ["captions-unsure"] });
    expect(bookOf([KNOWN, { picture: box(40, 100, 140, 130) }, { ...said, at: [40, 500] }]).bound()).toEqual({ of: [], codes: ["captions-unsure"] });
  });

  it("may be of a picture cut out of print that has none", () => {
    const plate = { page: 0, box: box(40, 100, 240, 300), caption: [], words: [], isFull: false } as unknown as Plate;
    const { bound } = bookOf([KNOWN, { text: "黃昏的榕樹", style: "caption", at: [60, 315] }]);
    expect(bound([plate]).of).toEqual([[plate, [1]]]);
    expect(bound([{ ...plate, isFull: true }]).codes).toEqual([]);
  });
});

describe("names over pictures side by side", () => {
  const text = (said: string): Inline => ({ kind: "text", text: said, marks: {} }) as Inline;
  const graphic = (id: string): Inline => ({ kind: "graphic", id, ornament: null }) as Inline;
  const gap = { kind: "gap" } as Inline;
  const rows = (first: Inline[], second: Inline[]): Pick<IdmlBook, "paragraphs"> => ({ paragraphs: [first, second].map((inlines) => ({ inlines, story: "s", table: 1 })) as unknown as BookPara[] });

  it("are each of its own", () => {
    const { of, rows: own } = labelsOver(rows([text("木橋"), gap, text("榕樹")], [graphic("a"), gap, graphic("b")]), () => true);
    expect([...of]).toEqual([["a", [text("木橋")]], ["b", [text("榕樹")]]]);
    expect([...own]).toEqual([0]);
  });

  it("are left where a picture is not in the book, their numbers differ or they are sentences", () => {
    const pictures = [graphic("a"), gap, graphic("b")];
    expect(labelsOver(rows([text("木橋"), gap, text("榕樹")], pictures), (id) => id === "a").of.size).toBe(0);
    expect(labelsOver(rows([text("木橋"), { kind: "gap", isWithin: true }, text("Bridge")], pictures), () => true).of.size).toBe(0);
    expect(labelsOver(rows([text("木橋")], pictures), () => true).of.size).toBe(0);
    expect(labelsOver(rows([text("木橋"), gap, text("晨霧籠罩山谷，牧人趕着羊群走過木橋。")], pictures), () => true).of.size).toBe(0);
  });
});

describe("a caption for each of several pictures", () => {
  const [one, two] = [1, 2].map((n) => `<p class="align-center"><img class="fit" src="../Images/image_00${n}.jpg" alt=""/></p>`) as [string, string];
  const caption = (text: string): string => `<p class="caption">${text}</p>`;
  const paired = (...parts: string[]): string[] => { pairCaptions([{ parts }]); return parts; };

  it("goes under its own where each names a place, with the credit after it", () => {
    expect(paired(one, two, caption("上｜木橋"), caption("下｜榕樹"), caption("林溪攝"), "<p>正文</p>")).toEqual([one, caption("上｜木橋"), two, caption("下｜榕樹"), caption("林溪攝"), "<p>正文</p>"]);
  });

  it("stays under them all where the places are not as many, or something parts them", () => {
    for (const parts of [[one, two, caption("上｜木橋")], [one, two, caption("木橋和榕樹"), caption("下｜榕樹")], [one, PARTED, two, caption("上｜木橋"), caption("下｜榕樹")], [one, two, caption("下｜榕樹"), caption("上｜木橋")]]) expect(paired(...parts)).toEqual(parts);
  });
});

describe("the title of the book itself", () => {
  const find = (lines: [text: string, level: number, page: number, story?: string][], contents: number[]): number[] =>
    bookTitlesIn({ paragraphs: lines.map(([text, , page, story = "s"]) => ({ inlines: [{ kind: "text", text }], page, story })) as unknown as BookPara[], contents: new Set(contents) } as never, lines.map(([, level]) => level), { title: "山谷來信", subtitle: "晨霧之書", fullTitle: "山谷來信──晨霧之書" });

  it("is no chapter, even where it adorns the list of contents", () => {
    expect(find([["山谷來信", 1, 0], ["木橋 5", 0, 1], ["山谷來信", 0, 1, "t"], ["木橋", 1, 2]], [1, 2])).toEqual([0]);
  });

  it("is one that the list has, that comes after another or that text follows on its page", () => {
    for (const entry of ["山谷來信 5", "第一章　山谷來信 5", "山谷來信／林溪 5"]) expect(find([["山谷來信", 1, 0], [entry, 0, 1], ["木橋 9", 0, 1], ["木橋", 1, 2]], [1, 2])).toEqual([]);
    // Its page numbers may be a text of their own.
    expect(find([["山谷來信", 1, 0], ["山谷來信", 0, 1], ["5", 0, 1, "t"], ["木橋", 1, 2]], [1, 2])).toEqual([]);
    expect(find([["木橋", 1, 0], ["山谷來信", 1, 1]], [])).toEqual([]);
    expect(find([["山谷來信", 1, 0], ["晨霧籠罩山谷。".repeat(40), 0, 0], ["木橋", 1, 1]], [])).toEqual([]);
  });

  it("goes with its subtitle, and stays where the contents would have nothing without it", () => {
    expect(find([["山谷來信", 1, 0], ["晨霧之書", 1, 0], ["木橋", 1, 1]], [])).toEqual([0, 1]);
    expect(find([["山谷來信", 1, 0], ["晨霧之書", 1, 1], ["木橋", 1, 2]], [])).toEqual([0]);
    expect(find([["山谷來信", 1, 0], ["晨霧籠罩山谷。", 0, 1]], [])).toEqual([]);
  });
});

