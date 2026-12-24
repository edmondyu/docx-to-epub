import { describe, expect, it } from "vitest";
import { numberText } from "../../src/docx/numbering.js";

describe("numberText", () => {
  it("writes numbers as Word does", () => {
    const said = (format: string, ...numbers: number[]) => numbers.map((n) => numberText(n, format));
    expect(said("decimalZero", 3, 12)).toEqual(["03", "12"]);
    expect(said("upperLetter", 1, 26, 27, 28)).toEqual(["A", "Z", "AA", "BB"]);
    expect(said("lowerRoman", 4, 9, 14, 40)).toEqual(["iv", "ix", "xiv", "xl"]);
    expect(said("taiwaneseCountingThousand", 1, 10, 12, 20, 35)).toEqual(["一", "十", "十二", "二十", "三十五"]);
    expect(said("ideographTraditional", 2, 11)).toEqual(["乙", null]);
    expect(said("thaiLetters", 1)).toEqual([null]);
  });
});
