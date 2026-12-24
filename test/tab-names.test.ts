import { describe, expect, it } from "vitest";
import { build } from "../src/node.js";
import { makeDocx, type DocSpec } from "./helpers/make-docx.js";

const BOOK: DocSpec["paragraphs"] = [{ runs: "渡口", style: "Heading1" }, { runs: "雨下了整夜。" }, { runs: "燈塔", style: "Heading1" }, { runs: "天亮了。" }];
const run = async (first: DocSpec["paragraphs"], dropTabName?: boolean, structure?: { index: number; role: "h1" }[]) => {
  const result = await build({ docx: await makeDocx({ paragraphs: [...first, ...BOOK] }), meta: { title: "書", author: "某" }, structure, options: { dropTabName } });
  return { ...result, codes: result.report.map(({ code }) => code), titles: result.outline.map(({ title }) => title) };
};

describe("the name of a Google Docs tab above the text", () => {
  it.each(["分頁 1", "标签页 2", "Tab 3"])("stays until the author lets it go: %s", async (name) => {
    const first = [{ runs: "" }, { runs: name, style: "Heading1" }];
    const asked = await run(first);
    expect([asked.tabName, asked.titles]).toEqual([name, [name, "渡口", "燈塔"]]);
    expect(asked.report).toContainEqual(expect.objectContaining({ level: "yellow", code: "tab-name-kept", paragraph: 1, detail: name }));

    const gone = await run(first, true);
    expect([gone.tabName, gone.titles, gone.conservation.ok]).toEqual([name, ["渡口", "燈塔"], true]);
    expect(gone.codes).toContain("tab-name-dropped");

    const kept = await run(first, false);
    expect(kept.titles).toHaveLength(3);
    expect(kept.codes.filter((code) => code.startsWith("tab-name"))).toEqual([]);
  });

  it("is asked about where a label makes it a chapter too", async () => {
    const labelled = await run([{ runs: "分頁 1", style: "Heading1" }], true, [{ index: 0, role: "h1" }]);
    expect([labelled.tabName, labelled.titles]).toEqual(["分頁 1", ["渡口", "燈塔"]]);
  });

  it.each<[string, DocSpec["paragraphs"]]>([
    ["body text", [{ runs: "分頁 1" }]],
    ["a longer title", [{ runs: "分頁 1 的故事", style: "Heading1" }]],
    ["below the first line", [{ runs: "獻詞" }, { runs: "分頁 1", style: "Heading1" }]],
    ["with a picture", [{ runs: "分頁 1", style: "Heading1", image: { png: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]) } }]],
  ])("is no %s", async (_, first) => {
    const { tabName, conservation } = await run(first, true);
    expect([tabName, conservation.ok]).toEqual([null, true]);
  });
});
