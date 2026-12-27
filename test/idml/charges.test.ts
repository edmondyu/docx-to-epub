import { expect, it } from "vitest";
import { writeCharges } from "../../src/idml/marks.js";
import type { Inline, Marks } from "../../src/idml/types.js";

const run = (text: string, position: Marks["position"] = null): Inline => ({ kind: "text", text, marks: { position, underline: "line" } as Marks });
const written = (...inlines: Inline[]): string => {
  writeCharges([{ inlines }]);
  return inlines.map((one) => (one.kind === "text" ? one.text : "")).join("");
};

it("has a minus sign for a low line raised after the formula of an ion, with no line under it", () => {
  expect(written(run("SCN"), run("_", "super"))).toBe("SCN\u2212");
  expect(written(run("S₂O₃"), run("2", "super"), run("_", "super"), run(" + CN"), run("_", "super"))).toBe("S₂O₃2\u2212 + CN\u2212");
  const both = [run("SO₃"), run("2_", "super")];
  writeCharges([{ inlines: both }]);
  expect(both[1]).toMatchObject({ marks: { underline: null } });
});

it("leaves the low lines of names, of blanks and after words", () => {
  expect(written(run("a_b"))).toBe("a_b");
  expect(written(run("CN"), run("_"))).toBe("CN_");
  expect(written(run("山谷"), run("_", "super"))).toBe("山谷_");
  expect(written(run("CN"), run("__", "super"))).toBe("CN__");
});
