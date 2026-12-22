import { describe, expect, it } from "vitest";
import { XMLSerializer, type Element } from "@xmldom/xmldom";
import { openDocx } from "../../src/docx/package.js";
import { unwrapSdt } from "../../src/docx/sdt.js";
import { W, wChild, wText } from "../../src/docx/xml.js";
import { makeDocx, type DocSpec } from "../helpers/make-docx.js";

const BODY_SDT = "（整段放在 body 層 sdt 的說明文字）";
const RUN_SDT = "播放平台｜《測試劇》：BBC iPlayer（英國）";
const MIXED_A = "前半在段內";
const MIXED_B = "後半在 run 層 sdt 內";
const TABLE_SDT = "表格在 sdt 內";

// The document of test_sdt_unwrap.py.
const SOURCE: DocSpec = {
  paragraphs: [
    { runs: "第一章", style: "Heading1" },
    { runs: "普通段落一。" },
    { runs: BODY_SDT, sdt: true },
    { runs: [{ text: RUN_SDT, sdt: true }] },
    { runs: [{ text: MIXED_A }, { text: MIXED_B, sdt: true }] },
    { table: [[TABLE_SDT]], sdt: true },
    { runs: "普通段落二。" },
  ],
};

async function body(spec: DocSpec): Promise<Element> {
  const { document } = await openDocx(await makeDocx(spec));
  return wChild(document.documentElement, "body")!;
}

const children = (element: Element): Element[] =>
  Array.from(element.childNodes).filter((node): node is Element => node.nodeType === 1);

describe("unwrapSdt", () => {
  it("leaves a document without content controls untouched", async () => {
    const root = await body({ paragraphs: [{ runs: "沒有內容控制項。" }] });
    const before = new XMLSerializer().serializeToString(root);
    expect(unwrapSdt(root)).toBe(0);
    expect(new XMLSerializer().serializeToString(root)).toBe(before);
  });

  it("dissolves body, run and table controls, keeping each text once and in order", async () => {
    const root = await body(SOURCE);
    expect(unwrapSdt(root)).toBe(4);
    expect(root.getElementsByTagNameNS(W, "sdt")).toHaveLength(0);
    const blocks = children(root).filter((child) => child.localName !== "sectPr");
    expect(blocks.map((child) => child.localName)).toEqual(["p", "p", "p", "p", "p", "tbl", "p"]);
    expect(blocks.map(wText)).toEqual([
      "第一章",
      "普通段落一。",
      BODY_SDT,
      RUN_SDT,
      MIXED_A + MIXED_B,
      TABLE_SDT,
      "普通段落二。",
    ]);
    const runParents = Array.from(root.getElementsByTagNameNS(W, "r"), (r) => r.parentNode?.nodeName);
    expect(runParents.every((name) => name === "w:p")).toBe(true);
  });

  it("dissolves nested controls", async () => {
    const root = await body({ paragraphs: [{ runs: [{ text: "內層", sdt: true }], sdt: true }] });
    expect(unwrapSdt(root)).toBe(2);
    expect(children(root).map((child) => child.localName)).toEqual(["p", "sectPr"]);
    expect(wText(root)).toBe("內層");
  });
});
