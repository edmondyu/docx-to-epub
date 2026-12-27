import { describe, expect, it } from "vitest";
import { ANSWER_SPACE, answered } from "../../src/idml/answers.js";
import type { BookPara } from "../../src/idml/read.js";
import { settingsOf, usualCss, type Setting, type Usual } from "../../src/idml/setting.js";

const USUAL: Usual = { size: 10, left: 0, right: 0, first: 0, gap: 0, pitch: 1.7, colour: "", extra: new Map(), ends: new Set(), hangs: new Map(), alone: new Set() };
/** Paragraphs with how many blank lines are before each. */
const run = (...own: [text: string, blanks: number, bold?: boolean][]): BookPara[] => own.map(([text, blanks, bold = false]) => ({ inlines: [{ kind: "text", text, marks: { bold } }], blanks, story: "s", page: 0, size: 10, align: null, look: { before: 0, after: 0, mark: null, colour: "", rules: { left: false }, left: 0, right: 0, first: 0 } }) as unknown as BookPara);
const after = (own: BookPara[]): number[] => own.flatMap((para, i) => (answered([own]).has(para) ? [i] : []));

describe("the room for an answer", () => {
  it("is after a question with a number, one that asks, and a line to fill in", () => {
    expect(after(run(["1. 你見過羊群嗎？", 0], ["2. 請分享。", 3], ["（三）試舉一例。", 1], ["姓名：＿＿＿", 2], ["山谷的早晨。", 1]))).toEqual([1, 2, 3, 4]);
  });

  it("is after a question without one only where the book often has it", () => {
    expect(after(run(["他去了哪裏？", 0], ["第二天。", 2], ["下雨了。", 0], ["雨停了。", 2]))).toEqual([]);
    expect(after(run(["你見過羊群嗎？", 0], ["在哪裏？", 2], ["何時？", 1], ["跟誰？", 5], ["為甚麼？", 2], ["完。", 2]))).toEqual([1, 2, 3, 4, 5]);
  });

  it("is none where no line is blank, or nothing is asked", () => {
    expect(after(run(["1. 你見過羊群嗎？", 0], ["2. 在哪裏？", 0], ["3. 山谷。", 0], ["4. 木橋。", 2]))).toEqual([]);
  });

  it("is after a question with a number that says more after it", () => {
    expect(after(run(["1. 你見過羊群嗎？若有，請分享。", 0], ["2. 牧人怎樣稱呼「木橋」？（留意第 2 節。）", 3], ["完。", 1]))).toEqual([1, 2]);
  });

  it("is none after one with a number that only quotes a question", () => {
    expect(after(run(["一、他問：「去哪裏？」然後走了。", 0], ["第二天。", 2]))).toEqual([]);
  });

  it("is none before a line in bold, which begins something new", () => {
    expect(after(run(["1. 你見過羊群嗎？", 0], ["個案二", 3, true], ["2. 在哪裏？", 0], ["完。", 2]))).toEqual([3]);
  });

  it("is as high however many lines it has", () => {
    const own = run(["1. 你見過羊群嗎？", 0], ["2. 在哪裏？", 1], ["3. 何時？", 5]);
    const settings = settingsOf([own], USUAL);
    for (const para of own.slice(1)) expect(settings.get(para)!.classes.filter((name) => /^m-(?:top|bottom)/.test(name))).toEqual([ANSWER_SPACE]);
  });

  it("is under the question where a list follows it, which has no space of its own above", () => {
    const own = run(["1. 你見過羊群嗎？", 0], ["山谷", 2]);
    own[1]!.look = { ...own[1]!.look, mark: { kind: "bullet", text: "•" } } as BookPara["look"];
    const settings = settingsOf([own], USUAL);
    expect(own.map((para) => settings.get(para)!.classes.filter((name) => /^m-(?:top|bottom)/.test(name)))).toEqual([["m-bottom-1em50"], []]);
  });

  it("is no other than what is between all paragraphs of the book", () => {
    const own = run(["1. 你見過羊群嗎？", 0], ["2. 在哪裏？", 1]);
    expect(settingsOf([own], { ...USUAL, gap: 1.7 }).get(own[1]!)!.classes).toEqual([]);
  });
});

describe("the lines of a poem in a box", () => {
  it("are set in as they are out of one", () => {
    expect(usualCss(USUAL, [], [{ classes: ["m-left-2em", "indent-0"] } as Setting])).toContain("div.box > p.m-left-2em { margin-left: 2em; }");
  });
});
