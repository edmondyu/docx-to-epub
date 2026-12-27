import { describe, expect, it } from "vitest";
import { saidInRows } from "../../src/idml/said.js";

describe("cells in rows", () => {
  it.each([
    [[["甲", "乙"], ["丙"]], "甲、乙；丙"],
    [[["甲、乙", "丙"], ["丁"]], "甲、乙；丙。丁"],
    [[["甲。", "乙。"], ["丙。"]], "甲、乙；丙。"],
    [[["甲\n乙", "丙\t丁"]], "甲 乙、丙 丁"],
    [[["", "甲"], []], "甲"],
  ])("%j are said as %s", (rows, expected) => expect(saidInRows(rows)).toBe(expected));
});
