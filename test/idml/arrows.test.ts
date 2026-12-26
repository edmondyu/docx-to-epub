import { describe, expect, it } from "vitest";
import { para } from "../helpers/make-idml.js";
import { LINES, make, plain } from "../helpers/make-book.js";

type Point = [number, number];
const path = (points: Point[]): string => `<GeometryPathType PathOpen="false"><PathPointArray>${points.map(([x, y]) => `<PathPointType Anchor="${x} ${y}"/>`).join("")}</PathPointArray></GeometryPathType>`;
const shape = (paths: Point[][], { name = "Polygon", more = "" } = {}): string => `<${name} Self="drawn" ${more}><Properties><PathGeometry>${paths.map(path).join("")}</PathGeometry></Properties></${name}>`;
/** The upper half of an arrow to the right, and the same turned half around under it. */
const UPPER: Point[] = [[0, 3], [10, 3], [10, 2.5], [6.8, 0], [6.6, 0.4], [8.4, 2.5], [0, 2.5]];
const LOWER = UPPER.map(([x, y]): Point => [10 - x, 7.5 - y]);
const FULL: Point[] = [[0, 2], [7, 2], [7, 0], [10, 2.5], [7, 5], [7, 3], [0, 3]];
const flipped = (points: Point[]): Point[] => points.map(([x, y]) => [10 - x, y]);
const below = (points: Point[]): Point[] => points.map(([x, y]) => [x, y + 6]);

const read = async (drawn: string) => {
  const made = await make([{ story: para("山谷", { style: "title", size: 20 }) + para(LINES[1]) + para(`<Content>A + B </Content>${drawn}<Content> C</Content>`), print: [[40, 80, "山谷"], plain(LINES[1]), plain("A + B  C", 1)] }]);
  return { ...made, codes: made.report.map(({ code }) => code), item: (code: string) => made.report.find((one) => one.code === code) };
};

describe("an arrow drawn among words", () => {
  it.each([
    ["of a reaction that goes both ways", [UPPER, LOWER], "⇌"],
    ["the same the other way up", [flipped(UPPER), flipped(LOWER)], "⇋"],
    ["to the right", [FULL], "→"],
    ["to the left", [flipped(FULL)], "←"],
    ["two whole ones", [FULL, below(flipped(FULL))], "⇄"],
  ])("is its sign: %s", async (_, paths, sign) => {
    const { html, item, codes } = await read(shape(paths));
    expect(html.replace(/<[^>]+>/g, "")).toContain(`A + B ${sign} C`);
    expect(item("drawn-arrows")).toMatchObject({ level: "yellow", pages: [1], detail: expect.stringContaining(`A + B ${sign} C`) });
    expect(item("picture-in-text")).toBeUndefined();
    expect(codes).not.toContain("conservation-failed");
  });

  it("is none where it is set elsewhere on the page", async () => {
    const { html } = await read(shape([FULL]).replace("</Polygon>", '<AnchoredObjectSetting AnchoredPosition="Anchored"/></Polygon>'));
    expect(html).not.toContain("→");
  });

  it("parts scenes where it does so again and again, alone on its line", async () => {
    const story = para("山谷", { style: "title", size: 20 }) + [0, 1, 2, 3].map((i) => para(LINES[i]!) + (i < 3 ? para(shape([FULL])) : "")).join("");
    const { html, report } = await make([{ story, print: [[40, 80, "山谷"], ...LINES.map((line, i) => plain(line, i))] }]);
    expect(html).not.toContain("→");
    expect(report.map(({ code }) => code)).not.toContain("drawn-arrows");
  });

  it("is its sign where it is a line that ends in a head", async () => {
    const line = (more: string): string => shape([[[0, 0], [14, 0]]], { name: "GraphicLine", more });
    expect((await read(line('RightLineEnd="SimpleArrowHead"'))).html).toContain("→");
    expect((await read(line('LeftLineEnd="TriangleArrowHead"'))).html).toContain("←");
    expect((await read(line(""))).html).not.toMatch(/[→←]/);
  });

  it.each([
    ["a box", [[[0, 0], [10, 0], [10, 4], [5, 4], [0, 4]]]],
    ["a wedge", [[[0, 0], [10, 2], [0, 4], [0, 3], [0, 1]]]],
    ["half an arrow", [UPPER]],
    ["two that point one way", [UPPER, below(UPPER)]],
    ["one far larger than the words", [FULL.map(([x, y]): Point => [x * 12, y * 12])]],
  ] as [string, Point[][]][])("is none: %s", async (_, paths) => {
    const { html, item } = await read(shape(paths));
    expect(html).not.toMatch(/[→←⇌⇋⇄⇆]/);
    expect(item("picture-in-text")).toBeDefined();
  });
});
