import { describe, expect, it } from "vitest";
import { addressIn, jacketChapters, jacketItems, jacketTexts, isPreface, namesIn, withoutJacket, type JacketStory } from "../../src/idml/jacket.js";
import { textOf } from "../../src/idml/stories.js";
import type { LeftOut, StoryPara } from "../../src/idml/types.js";
import { LINES as SHORT } from "../helpers/make-book.js";

const LINES = SHORT.map((line) => `${line}${line.split("").reverse().join("")}`);

const paras = (...lines: string[]): StoryPara[] => lines.map((text) => ({ inlines: [{ kind: "text", text }], size: 8 }) as unknown as StoryPara);
const story = (id: string, y0: number, y1: number, lines: string[], more: Partial<JacketStory> = {}): JacketStory => ({ id, page: 0, box: { x0: 20, y0, x1: 200, y1 }, paragraphs: paras(...lines), ...more });
const layout = { pages: [{ label: "i" }, { label: "ii" }] } as unknown as Parameters<typeof jacketTexts>[1];
const texts = (stories: JacketStory[], print: string[] = []) => jacketTexts(stories, layout, print);

describe("the texts of a jacket", () => {
  it("are those of some length that the pages do not have, each frame one", () => {
    const found = texts([
      story("title", 0, 10, ["山谷晨霧"]), story("isbn", 20, 40, ["ISBN 978-0-00-000000-0", "定價：港幣一百二十元正，全球發行，歡迎訂購"]),
      story("by", 50, 60, ["Design by Somebody of the North Bank"]), story("rights", 62, 68, ["2026 Valley Paper Culture.", "All Rights Reserved."]), story("web", 70, 80, ["www.example-of-a-valley.com/the/book"]),
      story("known", 90, 120, [LINES[0]!]), story("author", 200, 240, ["林溪", LINES[1]!]),
    ], [LINES[0]!]);
    expect(found.map(({ id, page, text }) => [id, page, text])).toEqual([["author", "i", `林溪\n${LINES[1]}`]]);
  });

  it("are read down a column whose frames begin a little apart, and are no one text where they are far from another", () => {
    const at = (x0: number, y0: number, y1: number) => ({ box: { x0, y0, x1: 200, y1 } });
    expect(texts([story("low", 0, 0, [LINES[1]!], at(20, 200, 240)), story("high", 0, 0, [LINES[2]!], at(20.5, 0, 20))]).map(({ id }) => id)).toEqual(["high", "low"]);
    expect(texts([story("low", 0, 0, [LINES[1]!], at(20, 22, 40)), story("high", 0, 0, [LINES[2]!], at(20.5, 0, 20))])[0]!.text).toBe(`${LINES[2]}\n${LINES[1]}`);
  });

  it("are offered without what a shop needs beside them", () => {
    expect(texts([story("back", 0, 40, [LINES[1]!, "周岸", "定價：港幣 120 元"])])[0]!.text).toBe(`${LINES[1]}\n周岸`);
  });

  it("have the address under them that they send readers to", () => {
    const web = story("web", 90, 100, ["www.example-of-a-valley.com"]);
    expect(texts([story("a", 0, 20, [`${LINES[1]}請掃描二維碼。`]), web])[0]!.text).toMatch(/\nwww\.example-of-a-valley\.com$/);
    expect(texts([story("a", 0, 20, [LINES[1]!]), web])[0]!.text).not.toMatch(/www/);
  });

  it("go on in the next frame when it is right under, and are told once where the file has them twice", () => {
    const found = texts([story("a", 0, 20, [LINES[1]!]), story("b", 25, 40, [LINES[2]!]), story("c", 90, 99, [LINES[3]!]), story("again", 0, 20, [LINES[2]!], { page: 1 })]);
    expect(found.map(({ id, paragraphs }) => [id, paragraphs.length])).toEqual([["a", 2], ["c", 1]]);
  });
});

describe("the chapters of a jacket", () => {
  const all = texts([story("say", 0, 20, ["說明", LINES[0]!]), story("li", 100, 120, ["周岸", LINES[1]!]), story("lin", 200, 220, ["林溪", LINES[2]!]), story("ad", 300, 320, [LINES[3]!])]);

  it("are by what each was said to be, with the title of print or one that is added", () => {
    const made = jacketChapters(all, { ad: "other", li: "endorsement", lin: "endorsement", say: "reading" });
    expect(made.map(({ kind, title, isPrinted, parts }) => [kind, title, isPrinted, parts.map(({ length }) => length)])).toEqual([["endorsement", "推薦語", false, [2, 2]], ["other", "書衣文字", false, [1]], ["reading", "說明", true, [1]]]);
    expect(jacketChapters(all, {})).toEqual([]);
  });

  it("tell of one person after another, by their names", () => {
    const [text] = texts([story("both", 0, 40, ["林溪", "Lin Xi", `${LINES[0]}。`, "周岸", LINES[1]!])]);
    expect(jacketChapters([text!], { both: "translator" })[0]!.parts.map(({ length }) => length)).toEqual([3, 2]);
    expect(jacketChapters([text!], { both: "endorsement" })[0]!.parts.map(({ length }) => length)).toEqual([5]);
  });

  it("have the lines of a full column joined, but for those in the middle of the page", () => {
    const broken = (align: string | null): StoryPara => ({ inlines: ["山谷裡的人每天清早起來點", "燈，把山路照亮了才回家去。", "晚安"].flatMap((text, i) => [...(i ? [{ kind: "break" }] : []), { kind: "text", text }]), size: 8, align }) as unknown as StoryPara;
    const said = (align: string | null): string => textOf(jacketChapters([{ id: "a", page: "i", text: "", paragraphs: [broken(align)] }], { a: "endorsement" })[0]!.parts[0]![0]!);
    expect(said(null)).toBe("山谷裡的人每天清早起來點燈，把山路照亮了才回家去。\n晚安");
    expect(said("align-center")).toBe("山谷裡的人每天清早起來點\n燈，把山路照亮了才回家去。\n晚安");
  });

  it("begin with the names of whom they tell of", () => {
    expect(namesIn(paras("林溪", "Lin Xi", `${LINES[0]}。`))).toBe(2);
    expect(namesIn(paras("林溪是作家。", LINES[0]!))).toBe(0);
    expect(namesIn(paras("林溪"))).toBe(0);
  });

  it("are told of where they send readers to a code that is not in the book", () => {
    const codes = (...lines: string[]) => { const own = [{ id: "a", page: "i", text: "", paragraphs: paras(...lines) }]; return jacketItems(jacketChapters(own, { a: "reading" }), own).map(({ code }) => code); };
    expect(codes("請掃描二維碼查閱。")).toEqual(["jacket-added", "jacket-code-lost"]);
    expect(codes("請掃描二維碼查閱。", "example.com/@valley")).toEqual(["jacket-added"]);
    expect(codes("山谷的書。")).toEqual(["jacket-added"]);
  });

  it("are no longer left out, but for a second copy", () => {
    const left = ["周岸", LINES[1]!, "周岸"].map((text): LeftOut => ({ reason: "not-in-pdf", text, page: "i" }));
    expect(withoutJacket(left, all.filter(({ id }) => id === "li"))).toEqual([{ reason: "not-in-pdf", text: "周岸", page: "i" }]);
  });

  it("come before the first chapter and after the prefaces", () => {
    expect(["作者序　林溪", "自序", "推薦序 周岸", "前言"].map(isPreface)).toEqual([true, true, true, true]);
    expect(["第一章　山谷", "山谷的早晨", "上冊"].map(isPreface)).toEqual([false, false, false]);
  });

  it("are linked only where a line is an address, not a name with dots or a date", () => {
    const line = (text: string) => addressIn({ inlines: [{ kind: "text", text, marks: {} }] } as unknown as Parameters<typeof addressIn>[0]);
    expect(["www.example.com/a", "example.org", "https://example.test/b", "example.town/@valley"].map(line)).toEqual(["https://www.example.com/a", "https://example.org", "https://example.test/b", "https://example.town/@valley"]);
    expect(["J.K.Rowe", "2026.12", "C.S.Lee", "2026.12/13"].map(line)).toEqual([null, null, null, null]);
  });
});
