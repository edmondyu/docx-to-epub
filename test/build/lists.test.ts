import { describe, expect, it } from "vitest";
import type { Element } from "@xmldom/xmldom";
import { ListBuilder, paraListInfo } from "../../src/build/lists.js";
import { listFormats } from "../../src/docx/numbering.js";
import { runsHtml } from "../../src/build/runs.js";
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
