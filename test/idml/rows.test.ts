import { describe, expect, it } from "vitest";
import { withLabel, labelsIn } from "../../src/idml/rows.js";
import type { BookPara } from "../../src/idml/read.js";
import type { Inline, Marks } from "../../src/idml/types.js";

const marks = { bold: false } as Marks;
const line = (text: string, own: Partial<BookPara> = {}): BookPara => {
  const tab = text.indexOf("\t");
  return { inlines: [{ kind: "text", text: text.replace("\t", " "), marks }], look: { mark: null }, align: null, story: "a", ...(tab < 0 ? {} : { tab, columnsAt: [tab] }), ...own } as unknown as BookPara;
};
const kinds = (lines: string[]): (string | undefined)[] => {
  const run = lines.map((text) => line(text));
  const labels = labelsIn([run]);
  return run.map((para) => labels.get(para)?.kind);
};
const said = (inlines: Inline[]): string => inlines.map((one) => (one.kind === "text" ? (one.marks.bold ? `*${one.text}*` : one.text) : "|")).join("");

describe("lines that begin with whoever says them", () => {
  it("are told by two names there twice, with others between", () => {
    const run = ["記者：你好嗎？", "青年：很好。", "青年：真的。", "兩人坐下。", "記者：再見。"].map((text) => line(text));
    const labels = labelsIn([run]);
    expect(run.map((para) => labels.get(para)?.isOther)).toEqual([true, true, false, undefined, true]);
    expect(said(withLabel(run[0]!.inlines, labels.get(run[0]!)!))).toBe("*記者*：你好嗎？");
  });

  it("have nothing between the colon and what is said", () => {
    const run = ["甲：早晨。", "乙：\t黃昏。", "甲： 山谷。", "乙：木橋。"].map((text) => line(text));
    const labels = labelsIn([run]);
    expect(run.map((para) => said(withLabel(para.inlines, labels.get(para)!)))).toEqual(["*甲*：早晨。", "*乙*：黃昏。", "*甲*：山谷。", "*乙*：木橋。"]);
  });

  it("keep the space after a colon of Latin script", () => {
    const run = ["Q: What is there?", "A: A bridge.", "Q: Where?", "A: 山谷。"].map((text) => line(text));
    const labels = labelsIn([run]);
    expect(run.map((para) => said(withLabel(para.inlines, labels.get(para)!)))).toEqual(["*Q*: What is there?", "*A*: A bridge.", "*Q*: Where?", "*A*:山谷。"]);
  });

  it("have a tab for the colon in some", () => {
    expect(kinds(["甲\t早晨。", "乙\t黃昏。", "甲\t山谷。", "乙\t木橋。"])).toEqual(["name", "name", "name", "name"]);
  });

  it("are not the facts of places, the heads of columns or what a novel tells", () => {
    const none = (lines: string[]): void => expect(kinds(lines).every((kind) => kind === undefined)).toBe(true);
    none(["地址：山谷", "開放時間：早晨", "地址：木橋", "開放時間：黃昏"]);
    none(["作者：甲", "譯者：乙", "編輯：丙", "設計：丁"]);
    none(["小明說：「早晨。」", "小華說：「黃昏。」", "小明說：「山谷。」", "小華說：「木橋。」"]);
    none(["記者：早晨。", "青年：黃昏。", "記者：山谷。"]);
  });

  it("leave out a head of a column that is there once before them", () => {
    expect(kinds(["分享：山谷", "甲：早晨。", "乙：黃昏。", "甲：木橋。", "乙：鐘聲。"])[0]).toBeUndefined();
  });
});

describe("labels a tab apart from what is said of them", () => {
  const long = "晨霧籠罩山谷鐘聲在遠處響起細雨落在河邊木橋上走過一群旅人";

  it("stand beside it where most of it is short, and above it where not, all alike", () => {
    expect(kinds(["山谷類\t早晨", "木橋類\t黃昏", `其他\t${long}`])).toEqual(["beside", "beside", "beside"]);
    const run = [`山谷類\t${long}`, `木橋類\t${long}`, "其他\t黃昏"].map((text) => line(text));
    const labels = labelsIn([run]);
    expect(run.map((para) => labels.get(para)?.kind)).toEqual(["above", "above", "above"]);
    expect(said(withLabel(run[2]!.inlines, labels.get(run[2]!)!))).toBe("其他|黃昏");
  });

  it("are neither numbers, two of them, nor wide ones", () => {
    for (const lines of [["1.\t早晨", "2.\t黃昏", "3.\t山谷"], ["山谷類\t早晨", "木橋類\t黃昏"], [1, 2, 3].map((n) => `${long}${n}\t早晨`)]) expect(kinds(lines).every((kind) => kind === undefined)).toBe(true);
    expect(kinds(["1990年\t早晨", "1991年\t黃昏", "1992年\t山谷"])[0]).toBe("beside");
  });

  it("are always beside it in a list of words of two languages, however wide", () => {
    const run = ["The Morning Valley of the North \t《山谷》", "Bridge\t木橋", "Rain\t細雨"].map((text) => line(text));
    const labels = labelsIn([run]);
    expect(said(withLabel(run[0]!.inlines, labels.get(run[0]!)!))).toBe("The Morning Valley of the North\u3000《山谷》");
  });
});
