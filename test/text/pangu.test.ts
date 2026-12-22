import { describe, expect, it } from "vitest";
import { normalizeDashes, panguBoundary, panguSpace } from "../../src/text/pangu.js";

const space = { dash: "space", ellipsis: "space" } as const;
const tight = { dash: "tight", ellipsis: "tight" } as const;

describe("panguSpace", () => {
  it.each([
    ["中文English中文", "中文 English 中文"],
    ["2024年5月", "2024 年 5 月"],
    ["90%是T.S.艾略特在____生活", "90% 是 T.S. 艾略特在____ 生活"],
    ["想法——開著", "想法 —— 開著"],
    ["衣服……遑論", "衣服…… 遑論"],
    ["衣服⋯⋯遑論", "衣服⋯⋯遑論"],
    ["好……。", "好……。"],
    ["」——「", "」——「"],
    ["", ""],
  ])("%s", (input, want) => {
    expect(panguSpace(input, space)).toBe(want);
  });

  it("keeps dashes and ellipses tight on request", () => {
    expect(panguSpace("沼澤地——表面看", tight)).toBe("沼澤地——表面看");
    expect(panguSpace("改或不改……十萬個否則", tight)).toBe("改或不改……十萬個否則");
    expect(panguSpace("完Gap年", tight)).toBe("完 Gap 年");
  });

  it("closes up a Latin O typed for the numeral 〇", () => {
    expect(panguSpace("二O二六年", space)).toBe("二O二六年");
    expect(panguSpace("O二二七O八八", space)).toBe("O二二七O八八");
    expect(panguSpace("維他命C錠", space)).toBe("維他命 C 錠");
    expect(panguSpace("NO三", space)).toBe("NO 三");
  });
});

describe("panguBoundary", () => {
  it("finds a CJK to half-width boundary", () => {
    expect(panguBoundary("中", "A", space)).toBe(true);
    expect(panguBoundary("%", "是", space)).toBe(true);
    expect(panguBoundary("中", "—", space)).toBe(true);
    expect(panguBoundary("中", "—", tight)).toBe(false);
    expect(panguBoundary("中", "文", space)).toBe(false);
    expect(panguBoundary("", "A", space)).toBe(false);
  });
});

describe("normalizeDashes", () => {
  it("doubles, singles or keeps", () => {
    expect(normalizeDashes("甲—乙——丙", "double")).toBe("甲——乙——丙");
    expect(normalizeDashes("甲—乙———丙", "single")).toBe("甲—乙—丙");
    expect(normalizeDashes("甲—乙", "keep")).toBe("甲—乙");
  });
});
