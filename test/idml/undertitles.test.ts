import { describe, expect, it } from "vitest";
import type { BookPara } from "../../src/idml/read.js";
import { settleLooseTitles } from "../../src/idml/title-groups.js";
import type { ParaInfo } from "../../src/types.js";

const LONG = "山谷的早上很安靜。".repeat(6);

describe("what is under the title of a chapter on a page of their own", () => {
  const levels = (style: string): number[] => {
    const rows: [string, number, number, string, number][] = [["第一章", 0, 24, "", 1], ["林溪", 0, 14, style, 2], [LONG, 1, 10, "", 0], ["木橋", 1, 14, style, 2], [LONG, 1, 10, "", 0]];
    const paragraphs = rows.map(([text, page, size, styleName]) => ({ inlines: [{ kind: "text", text, marks: {} }], page, size, styleName, look: {}, bold: false, align: null, table: null, isPicture: false, isCaption: false }) as unknown as BookPara);
    const infos = rows.map(([text, , fontSizePt, styleName, headingLevel], index) => ({ index, text, fontSizePt, styleName, headingLevel, bold: false }) as unknown as ParaInfo);
    settleLooseTitles(infos, paragraphs, new Map(), new Set(), new Set([0]));
    return infos.map(({ headingLevel }) => headingLevel);
  };

  it("says more of it, but is a title in the style that others have", () => {
    expect(levels("")).toEqual([1, 0, 0, 2, 0]);
    expect(levels("小標")).toEqual([1, 2, 0, 2, 0]);
  });
});
