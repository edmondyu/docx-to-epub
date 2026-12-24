import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { build } from "../../src/node.js";
import { numberedLineBreaks } from "../../src/text/numbered-lines.js";
import { makeDocx, type ParaSpec } from "../helpers/make-docx.js";

describe("numberedLineBreaks", () => {
  it.each([
    ["1、甲\n2、乙\n3、丙", [0, 1]],
    ["要帶的東西：\n第二行\n1. 傘\n2. 船票", [1, 2]],
    ["（1）甲\n（2）乙", [0]],
    ["一、甲\n二、乙", [0]],
    ["①甲\n②乙", [0]],
    ["１、甲\n２、乙\n", [0]],
  ])("parts %j", (text, breaks) => expect(numberedLineBreaks(text)).toEqual(breaks));

  it.each([
    "1、甲", "1、甲\n3、乙", "2、甲\n3、乙", "1、甲\n2. 乙", "1、甲\n續甲\n2、乙", "1、甲\n2、乙\n完", "甲\n乙", "1.5 公斤\n2.5 公斤", "2019\n2020",
  ])("leaves %j", (text) => expect(numberedLineBreaks(text)).toBeNull());
});

describe("a paragraph of numbered lines", () => {
  const html = async (...paragraphs: ParaSpec[]) => {
    const result = await build({ docx: await makeDocx({ paragraphs: [{ runs: "渡口", style: "Heading1" }, ...paragraphs] }), meta: { title: "書", author: "某" } });
    const zip = await JSZip.loadAsync(result.epub);
    const pages = await Promise.all(Object.keys(zip.files).filter((name) => /Text\/.*xhtml$/.test(name)).map((name) => zip.file(name)!.async("string")));
    return { ...result, html: pages.join(""), item: result.report.find(({ code }) => code === "numbered-lines-split") };
  };

  it("becomes a paragraph for each, with its notes, and is reported", async () => {
    const { html: out, item, conservation } = await html({
      runs: [{ text: "要帶：\n1、傘\n2、" }, { text: "船票", bold: true }, { text: "\n3、書" }],
      footnotes: [{ afterRun: 1, text: "單程" }],
    });
    expect(out).toMatch(/<p>要帶：<\/p>\s*<p>1、傘<\/p>\s*<p>2、.*船票.*<sup>.*<\/p>\s*<p>3、書<\/p>/);
    expect(out).not.toContain("<br/>");
    expect(item).toMatchObject({ level: "yellow", paragraph: 1, detail: "要帶： 1、傘 2、船票 3、書" });
    expect(conservation).toMatchObject({ ok: true });
  });

  it("stays one in a poem, a caption or a heading", async () => {
    const lines = "1、甲\n2、乙";
    for (const paragraphs of [[{ runs: "[poem]" }, { runs: lines }, { runs: "[/poem]" }], [{ runs: `[cap] ${lines}` }], [{ runs: lines, style: "Heading2" }]]) {
      expect((await html(...paragraphs)).item).toBeUndefined();
    }
  });
});
