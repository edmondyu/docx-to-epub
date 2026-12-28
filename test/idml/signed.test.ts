import { describe, expect, it } from "vitest";
import { boxesOf } from "../../src/idml/boxes.js";
import { readIdml, type BookPara } from "../../src/idml/read.js";
import { settingsOf, usualOf, type Usual } from "../../src/idml/setting.js";
import { textOf } from "../../src/idml/stories.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const USUAL: Usual = { size: 10, left: 0, right: 0, first: 0, gap: 0, pitch: 1.7, colour: "", extra: new Map(), ends: new Set(), hangs: new Map(), alone: new Set() };
const LETTER = "山谷裡的人每天清早起來點燈，把山路照亮了才回家去。";

type Line = [text: string, own?: Partial<BookPara>, left?: number];
/** The classes of the lines of a letter, each with what sets it otherwise than its text, in a book with these others. */
function classesOf(lines: Line[], ...others: Line[][]): string[] {
  const [run = [], ...more] = [lines, ...others].map((one) => one.map(([text, own, left = 0]) => ({
    story: "s", page: 1, inlines: [{ kind: "text", text, marks: {} }], size: 10, align: null, blanks: 0, place: null, ...own,
    look: { left, right: 0, first: 0, before: 0, after: 0, mark: null, colour: "", rules: { left: false }, ...own?.look },
  }) as unknown as BookPara));
  const settings = settingsOf([run, ...more], USUAL);
  return run.map((one) => settings.get(one)!.classes.join(" "));
}
const RIGHT = { align: "align-right" } as const;

describe("the names and dates that end a letter", () => {
  it("are set alike as one block, though the file sets one of them only far in", () => {
    expect(classesOf([[LETTER], ["林溪", { blanks: 1 }, 80], ["二〇二六年十月", RIGHT]])).toEqual(["", "align-right m-top-1em75 with-next", "align-right"]);
  });
  it("have room above them where the file does not tell how much, but not those of the next page", () => {
    expect(classesOf([[LETTER], ["林溪", { ...RIGHT, story: "t" }]])[1]).toBe("align-right m-top-1em50");
    expect(classesOf([[LETTER], ["-渡口-", { ...RIGHT, story: "t", page: 2 }]])[1]).toBe("align-right");
  });
  it("are at the end of their lines where only set far in, if the others of the book are", () => {
    const far: Line[] = [[LETTER], ["林溪", {}, 80], ["渡口小學教師", { size: 9 }, 80]];
    const sure: Line[] = [[LETTER], ["周岸", RIGHT], ["石塔守門人", { ...RIGHT, size: 9 }]];
    const poem: Line[] = [[LETTER], ["山谷的燈", {}, 80], ["照著小路", {}, 80]];
    expect(classesOf(far, sure).join(" ")).not.toContain("align-right");
    expect(classesOf(far, sure, sure)[1]).toBe("align-right with-next");
    expect(classesOf(far, sure, sure)[2]).toContain("align-right");
    for (const size of [10, 9]) expect(classesOf(poem.map(([text, own, left], i): Line => [text, i ? { ...own, size } : own, left]), sure, sure).join(" ")).not.toContain("align-right");
  });
  it("are no lines of a poem set far in, and none before more text", () => {
    expect(classesOf([[LETTER], ["山谷的燈", {}, 80], ["照著小路", {}, 80]]).join(" ")).not.toContain("align-right");
    expect(classesOf([[LETTER], ["林溪", RIGHT], ["二〇二六年十月", RIGHT], [LETTER]]).join(" ")).not.toContain("with-next");
  });
  it("are no lines of a poem with whoever wrote it under them", () => {
    for (const source of ["——林溪", "林溪"]) expect(classesOf([[LETTER], ["山谷的燈", {}, 80], ["照著小路", {}, 80], [source, RIGHT]])[1]).toContain("m-left-");
  });
  it("are none where a line of dashes ends them", () => {
    const lines: Line[] = [[LETTER], ["林溪", RIGHT], ["———", {}, 80]];
    expect(classesOf(lines).join(" ")).not.toContain("with-next");
  });
  it("are found in print by what is beside them, though of one letter, and stay in the box of their letter", async () => {
    const pages = [[LETTER, "父"], ["他把信放下。山谷很靜，沒有人說話。"], ["第二天的早晨，路上的燈還亮著。"]];
    const right = `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/$ID/NormalParagraphStyle" Justification="RightAlign"><CharacterStyleRange><Content>父</Content></CharacterStyleRange></ParagraphStyleRange>`;
    const items = ["a", "b", "c"].map((id, page, all) => ({ id, page, story: "s", box: [40, 40, 360, 560] as [number, number, number, number], next: all[page + 1], previous: all[page - 1] }));
    const idml = await makeIdml({ pages: 3, stories: { s: para(LETTER) + right.replace("</CharacterStyleRange>", "<Br/></CharacterStyleRange>") + pages.slice(1).map(([text]) => para(text!)).join("") }, items });
    const book = await readIdml({ idml, pdf: fakePdf(pages.map((lines) => lines.map((text, i): [number, number, string] => [40, 80 + i * 30, text]))) });
    const at = book.paragraphs.findIndex((one) => textOf(one) === "父");
    expect([book.paragraphs[at]!.page, book.paragraphs[at]!.place]).toEqual([0, { page: 0, at: expect.any(Number) as number }]);
    const grounds = [{ page: 0, box: { x0: 30, y0: 30, x1: 370, y1: 570 } }];
    const { made } = boxesOf({ ...book, grounds: grounds as unknown as typeof book.grounds }, [{ title: null, own: book.paragraphs }], () => false);
    expect(made.map((own) => own.map(textOf))).toEqual([[LETTER, "父"]]);
  });
});

describe("the lines of a poem in a frame of its own", () => {
  const LINES = ["山谷的燈照著小路，", "渡口的船載著細雨。"];
  /** The classes of the lines and what is under them, the frame beginning so far in and print having these for its letters. */
  const setIn = async (x: number, signed = true, lines = LINES, indent = 0): Promise<string[]> => {
    const last = signed ? `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/$ID/NormalParagraphStyle" Justification="RightAlign"><CharacterStyleRange><Content>〈山谷〉林溪</Content></CharacterStyleRange></ParagraphStyleRange>` : "";
    const stories = { s: para(LETTER.repeat(3)), t: lines.map((text) => para(text)).join("") + last };
    const items = [{ id: "a", page: 0, story: "s", box: [40, 40, 360, 200] as [number, number, number, number] }, { id: "b", page: 0, story: "t", box: [x, 240, 360, 400] as [number, number, number, number] }];
    const text = LETTER.repeat(3).match(/.{1,30}/g)!.map((line, i): [number, number, string] => [40 + (i ? 0 : indent), 60 + i * 17, line]);
    const poem = lines.flatMap((line) => line.match(/.{1,25}/g)!).map((line, i): [number, number, string] => [x, 260 + i * 17, line]);
    const book = await readIdml({ idml: await makeIdml({ pages: 1, stories, items }), pdf: fakePdf([[...text, ...poem, ...(signed ? [[280, 340, "〈山谷〉林溪"] as [number, number, string]] : [])]]) });
    const settings = settingsOf([book.paragraphs], usualOf(book.paragraphs, book));
    return book.paragraphs.slice(1).map((one) => settings.get(one)!.classes.join(" "));
  };

  it("are set in as the frame is, with whoever wrote it right under them", async () => {
    expect(await setIn(60)).toEqual([expect.stringMatching(/^m-left-2em.* m-top-1em$/), expect.stringMatching(/^m-left-2em.* with-next$/), expect.stringContaining("align-right")]);
  });
  it("are set in from where the lines of the text begin, not from its first", async () => {
    expect((await setIn(60, true, LINES, 20)).join(" ")).toContain("m-left-2em");
  });
  it("are none where the text is, far from it, of more than a line or with nobody under them", async () => {
    for (const all of [await setIn(40), await setIn(140), await setIn(60, false), await setIn(60, true, [LINES[0]!, LETTER.repeat(2)])]) expect(all.join(" ")).not.toContain("m-left-");
  });
});
