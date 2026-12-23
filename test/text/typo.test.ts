import { describe, expect, it } from "vitest";
import { applyHouseTypo, auditHouseTypo, fixEllipsis } from "../../src/text/typo.js";

const M = '<sup><small><a epub:type="noteref" class="noteref" href="#n1">1</a></small></sup>';

// test_house_typo.py, case for case.
const cases: [string, string, string][] = [
  ["space after marker beside punctuation", `<p>園中。${M}牠們</p>`, `<p>園中。${M} 牠們</p>`],
  ["space before marker at block end", `<p><span>瘟疫</span>${M}</p>`, `<p><span>瘟疫</span> ${M}</p>`],
  ["punctuation on both sides", `<p>誰？」${M}「我是</p>`, `<p>誰？」${M}「我是</p>`],
  ["space removed on punctuation side", `<p>）。 ${M} 然而</p>`, `<p>）。${M} 然而</p>`],
  ["existing space kept", `<p>巴特 ${M}</p>`, `<p>巴特 ${M}</p>`],
  ["adjacent markers", `<p>a${M}${M}b</p>`, `<p>a ${M}${M} b</p>`],
  ["ASCII comma", `<p>word, ${M} next</p>`, `<p>word,${M} next</p>`],
  ["line break is a boundary", `<p>x${M}<br/>y</p>`, `<p>x ${M}<br/>y</p>`],
  [
    "Latin apostrophes",
    "<p>The Apostles’ Creed, don’t, ma‘alele, pil’ekah, ’attah, ‘alilothikah ga’al</p>",
    "<p>The Apostles' Creed, don't, ma'alele, pil'ekah, 'attah, ‘alilothikah ga'al</p>",
  ],
  ["quotation marks untouched", "<p>他說「‘好’」，‘the apostles’ said</p>", "<p>他說「‘好’」，‘the apostles’ said</p>"],
  ["attributes keep apostrophes", '<p title="don’t">x</p>', '<p title="don’t">x</p>'],
  ["midline ellipsis", "<p>改或不改⋯⋯十萬個否則，以及⋯</p>", "<p>改或不改……十萬個否則，以及…</p>"],
  [
    "ellipsis in attributes",
    '<p><img alt="圖⋯⋯說" src="a.jpg"/>衣服⋯⋯ 遑論</p>',
    '<p><img alt="圖……說" src="a.jpg"/>衣服…… 遑論</p>',
  ],
];

describe("applyHouseTypo", () => {
  it.each(cases)("%s", (_name, input, want) => {
    const { xhtml } = applyHouseTypo(input);
    expect(xhtml).toBe(want);
    expect(auditHouseTypo(xhtml).filter(([kind]) => kind !== "check-opening-quote")).toEqual([]);
  });

  it("fixes the ellipsis of non-page files", () => {
    expect(fixEllipsis("<text>第一章⋯⋯</text>")).toBe("<text>第一章……</text>");
  });

  it("audits a midline ellipsis", () => {
    expect(auditHouseTypo("<p>好⋯⋯</p>").map(([kind]) => kind)).toEqual(["midline-ellipsis"]);
  });

  it("audits note spacing and curly apostrophes without changing the page", () => {
    expect(auditHouseTypo(`<p>園${M}中 don’t</p>`).map(([kind]) => kind)).toEqual(["note-spacing", "curly-apostrophe"]);
  });

  it("counts changes and lists quotes to check by hand", () => {
    const result = applyHouseTypo(`<p>甲${M}，don’t ⋯⋯ ‘alilothikah</p>`);
    expect(result.changes).toEqual({ noteSpaces: 1, apostrophes: 1, ellipses: 2 });
    expect(result.review).toHaveLength(1);
    expect(result.review[0]).toContain("‘alilothikah");
  });

  it("reads a character outside the BMP as one neighbour", () => {
    expect(applyHouseTypo(`<p>𠮷${M}𝄔</p>`).xhtml).toBe(`<p>𠮷 ${M} 𝄔</p>`);
  });
});
