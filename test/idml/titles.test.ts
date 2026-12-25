import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith, type IdmlBuildResult } from "../../src/idml/build.js";
import { hasChapterSequence, titleOrnament } from "../../src/idml/headings.js";
import { readIdml } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para, run } from "../helpers/make-idml.js";

const LINE = "晨霧籠罩山谷，牧人趕着羊群走過木橋。";
const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const find = (built: IdmlBuildResult, code: string) => built.report.find((one) => one.code === code);

describe("the marks around a title", () => {
  it.each([["\\一\\", ["\\", "\\"]], ["／序章／", ["／", "／"]], ["\\二/", ["\\", "/"]], ["—— 春 ——", ["——", "——"]]])("are told from %s", (text, marks) => {
    expect(titleOrnament(text)).toEqual(marks);
  });
  it.each(["〈一〉", "「山谷」", "一", "1/2", "\\一", "—", "/是/非/", "《甲》／《乙》", "A—B"])("are none in %s", (text) => {
    expect(titleOrnament(text)).toBeNull();
  });

  it.each([["one run", "\\\\一\\\\"], ["marks alike to a scene break", "～～～一～～～"], ["several", `<Content>\\</Content>${run("\\一", 'FontStyle="Bold"')}${run("\\", "")}${run("\\", 'FontStyle="Bold"')}`]])("go from the title and the contents, and are told of, set in %s", async (_, title) => {
    const idml = await makeIdml({
      pages: 1, styles: `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`,
      stories: { body: para(title, { style: "title", size: 20 }) + para(LINE) }, items: [{ page: 0, story: "body", box: [40, 60, 360, 540] }],
    });
    const pdf = fakePdf([[[40, 80, title.startsWith("～") ? title : "\\\\一\\\\"], [40, 110, LINE]]]);
    const built = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta, structure: [{ index: 0, role: "h1" }] }, await nodeImageProcessor());
    expect(built.outline.map(({ title }) => title)).toEqual(["一"]);
    expect(find(built, "left-out-title-ornament")).toMatchObject({ level: "green" });
    const zip = await JSZip.loadAsync(built.epub);
    for (const path of Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one))) expect(await zip.file(path)!.async("string")).not.toContain("\\");
    expect(find(built, "conservation-failed")).toBeUndefined();
  });
});

describe("the chapters found", () => {
  const titles = (...own: [text: string, level: 0 | 1 | 2 | 3][]) => own.map(([text, headingLevel]) => ({ text, headingLevel, pageBreakBefore: !text.endsWith("。") }));
  it.each([
    ["numbers alone among other titles", titles(["序", 1], ["\\\\一\\\\", 1], ["對白。", 0], ["二", 1], ["1", 2], ["三", 1], ["後記", 1])],
    ["第 and a counter", titles(["第一章　山谷", 1], ["第二章　鐘聲", 1], ["第三章　細雨", 1])],
    ["numbers between other marks", titles(["～一～", 1], ["～二～", 1], ["～三～", 1])],
    ["Chapter", titles(["Chapter 1", 1], ["Chapter 2: Rain", 1], ["Chapter 3", 1])],
    ["chapters, whatever sections are in them", titles(["第一章", 1], ["第二章", 1], ["第三章", 1], ["第四節", 0])],
    ["numbers before their names", titles(["一、山谷", 2], ["二、鐘聲", 2], ["三、細雨", 2])],
  ])("are all there by %s", (_, own) => expect(hasChapterSequence(own)).toBe(true));
  it.each([
    ["none", titles(["山谷", 0])],
    ["names alone", titles(["山谷", 1], ["鐘聲", 1], ["細雨", 1])],
    ["one missing", titles(["一", 1], ["二", 1], ["四", 1])],
    ["the first missing", titles(["二", 1], ["三", 1], ["四", 1])],
    ["the next one not found", titles(["第一章", 1], ["第二章", 1], ["第三章", 1], ["第四章　細雨", 0])],
    ["the next one a number alone", titles(["一", 1], ["二", 1], ["三", 1], ["四", 0])],
    ["the next one before its name", titles(["一、山谷", 1], ["二、鐘聲", 1], ["三、細雨", 1], ["四、木橋", 0])],
    ["parts, which hold chapters", titles(["第一部", 1], ["第二部", 1], ["第三部", 1])],
    ["too few", titles(["一", 1], ["二", 1])],
    ["sections under chapters without numbers", titles(["山谷", 1], ["一", 2], ["二", 2], ["三", 2])],
    ["sections that begin again", titles(["一", 1], ["二", 1], ["三", 1], ["一", 1], ["二", 1])],
  ])("may lack some with %s", (_, own) => expect(hasChapterSequence(own)).toBe(false));
});
