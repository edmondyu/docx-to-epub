import { describe, expect, it } from "vitest";
import type { Element } from "@xmldom/xmldom";
import { ListBuilder, itemLabels, paraListInfo } from "../../src/build/lists.js";
import { listFormats } from "../../src/docx/numbering.js";
import { runsHtml } from "../../src/build/runs.js";
import { StyleResolver } from "../../src/docx/styles.js";
import { parseXml } from "../../src/docx/xml.js";
import { load } from "../helpers/run-context.js";
import type { ParaSpec, StyleSpec } from "../helpers/make-docx.js";

async function build(paragraphs: ParaSpec[], styles?: StyleSpec[]): Promise<string> {
  const { pkg, ctx, paragraphs: elements } = await load({
    paragraphs,
    styles,
    numbering: [
      { numId: 1, fmt: "bullet" },
      { numId: 2, fmt: "decimal" },
      { numId: 3, fmt: "decimal" },
      { numId: 4, fmt: "none", lvlText: "" },
    ],
  });
  const formats = listFormats(pkg.numbering);
  const lists = new ListBuilder();
  const parts = elements.map((p) => {
    const info = paraListInfo(p, formats, ctx.styles);
    return info
      ? lists.push(info, runsHtml(p, ctx))
      : `${lists.close()}<p>${runsHtml(p, ctx)}</p>`;
  });
  return [...parts, lists.close()].join("");
}

const item = (runs: string, ilvl: number, numId = 1): ParaSpec => ({ runs, list: { numId, ilvl } });

/** Parses the body, which throws on malformed markup, and returns what each list holds. */
function listChildren(body: string): string[] {
  const root = parseXml(`<body>${body}</body>`);
  return ["ul", "ol"].flatMap((tag) =>
    Array.from(root.getElementsByTagName(tag)).flatMap((list) =>
      Array.from(list.childNodes)
        .filter((node) => node.nodeType === 1)
        .map((node) => (node as Element).tagName),
    ),
  );
}

/** Levels as `<w:lvl>` markup, and lists as [numId, startOverride by level]. */
function labelsOf(levels: string[], nums: [number, Record<number, number>?][], items: [level: number, numId: number][]): (string | null)[] {
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const numbering = parseXml(
    `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0">${levels.join("")}</w:abstractNum>` +
      nums.map(([id, starts = {}]) => `<w:num w:numId="${id}"><w:abstractNumId w:val="0"/>${Object.entries(starts).map(([level, n]) => `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="${n}"/></w:lvlOverride>`).join("")}</w:num>`).join("") +
      "</w:numbering>",
  ).ownerDocument!;
  const body = parseXml(`<w:body xmlns:w="${W}">${items.map(([level, id]) => `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr></w:pPr></w:p>`).join("")}</w:body>`);
  const elements = Array.from(body.getElementsByTagNameNS(W, "p"));
  const labels = itemLabels(elements, listFormats(numbering), new StyleResolver(null));
  return elements.map((p) => labels.get(p)!);
}

const lvl = (level: number, fmt: string, text: string): string => `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl>`;

describe("itemLabels", () => {
  it("starts a level over after a bulleted item above it", () => {
    const levels = [lvl(0, "bullet", "•"), lvl(1, "decimal", "%2.")];
    expect(labelsOf(levels, [[1]], [[0, 1], [1, 1], [1, 1], [0, 1], [1, 1]])).toEqual(["•", "1.", "2.", "•", "1."]);
  });

  it("names the parent's number where only the level below restarts", () => {
    const levels = [lvl(0, "decimal", "%1."), lvl(1, "decimal", "%1.%2.")];
    expect(labelsOf(levels, [[1, { 1: 1 }]], [[0, 1], [1, 1], [0, 1], [1, 1]])).toEqual(["1.", "1.1.", "2.", "2.1."]);
    // The parent of the second list's item is one of the first list's.
    expect(labelsOf(levels, [[1], [2, { 1: 1 }]], [[0, 1], [0, 1], [1, 2]])).toEqual(["1.", "2.", "2.1."]);
  });
});

describe("ListBuilder", () => {
  it("nests two levels and reads decimal as ordered", async () => {
    const body = await build([item("甲", 0), item("子", 1), item("乙", 0), item("一", 0, 2)]);
    expect(body.replace(/\n/g, "")).toBe(
      "<ul><li>甲<ul><li>子</li></ul></li><li>乙</li></ul><ol><li>一</li></ol>",
    );
  });

  it("keeps items of one skipped level siblings", async () => {
    const body = await build([item("甲", 0), item("乙", 2), item("丙", 2), item("丁", 1)]);
    expect(body.replace(/\n/g, "")).toBe("<ul><li>甲<ul><li>乙</li><li>丙</li></ul><ul><li>丁</li></ul></li></ul>");
  });

  it("starts a new list where Word starts another list", async () => {
    const body = await build([item("甲", 0, 2), item("乙", 0, 3)]);
    expect(body.replace(/\n/g, "")).toBe("<ol><li>甲</li></ol><ol><li>乙</li></ol>");
  });

  it("shows no markers for a level whose format is none", async () => {
    const body = await build([item("甲", 0, 4), item("乙", 0, 4)]);
    expect(body.replace(/\n/g, "")).toBe('<ul class="unmarked"><li>甲</li><li>乙</li></ul>');
  });

  it("closes the list at a non-list paragraph", async () => {
    const body = await build([item("甲", 0, 2), { runs: "段" }, item("乙", 0, 2)]);
    expect(body.replace(/\n/g, "")).toBe("<ol><li>甲</li></ol><p>段</p><ol start=\"2\"><li>乙</li></ol>");
  });

  it("reads a list the paragraph style applies, as a direct one", async () => {
    const body = await build([{ runs: "甲", style: "Numbered" }], [{ id: "Numbered", name: "Numbered", numId: 2 }]);
    expect(body.replace(/\n/g, "")).toBe("<ol><li>甲</li></ol>");
  });

  it("treats numId 0 as no list", async () => {
    expect(await build([item("文", 0, 0)])).toBe("<p>文</p>");
  });

  // Port of test_list_levels.py, without its render_gate check.
  it("builds valid XHTML for nested-first and jumping lists, keeping every item", async () => {
    const items: [string, number][] = [
      ["甲：第一項就在第二層", 1],
      ["甲：回到第一層", 0],
      ["乙：第一層", 0],
      ["乙：一下跳到第三層", 2],
      ["乙：第二層", 1],
    ];
    const [a, b, c, d, e] = items.map(([text, ilvl]) => item(text, ilvl));
    const body = await build([{ runs: "前文。" }, a!, b!, { runs: "中段。" }, c!, d!, e!, { runs: "後文。" }]);
    expect(new Set(listChildren(body))).toEqual(new Set(["li"]));
    for (const [text] of items) expect(body.split(text)).toHaveLength(2);
  });
});
