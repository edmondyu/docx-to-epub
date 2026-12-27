import { describe, expect, it } from "vitest";
import { LINES, chapter, make, type Print } from "../helpers/make-book.js";
import { para, type ItemSpec } from "../helpers/make-idml.js";

type Name = [text: string, x: number, y: number];
const NAMES: Name[] = [["祖父", 180, 230], ["父親", 110, 300], ["叔父", 250, 300]];
const LAST = chapter("第二章　鐘聲", LINES[2], LINES[3]);
const IMAGE: ItemSpec["box"] = [80, 200, 320, 340];

/** A chapter with a picture in the middle of its page and names in frames of their own. */
async function page(names: Name[], { box = IMAGE, style = {}, more = [], structure }: { box?: ItemSpec["box"]; style?: Parameters<typeof para>[1]; more?: Print; structure?: Parameters<typeof make>[1]["structure"] } = {}) {
  const first = chapter("第一章　山谷", LINES[0]);
  first.story += para(LINES[1]);
  first.print.push([40, 400, LINES[1]], ...names.map(([text, x, y]): Print[number] => [x, y, text]), ...more);
  return make([first, LAST], {
    stories: Object.fromEntries(names.map(([text], i) => [`n${i}`, para(text, text.startsWith("一家") ? { size: 9 } : style)])),
    items: [{ page: 0, box, file: "tree.ai" }, ...names.map(([, x, y], i) => ({ page: 0, box: [x - 4, y - 12, x + 60, y + 6] as ItemSpec["box"], story: `n${i}` }))],
    images: { 1: [{ box, size: [900, 600] }] }, structure,
  });
}
const text = (html: string): string => html.replace(/<img[^>]*>/g, "［圖］").replace(/<[^>]+>/g, "");

describe("a picture with names on it", () => {
  it("stays apart from them where one calls for a note, which would be lost", async () => {
    const note = '</Content><Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange><Content>他是村長。</Content></CharacterStyleRange></ParagraphStyleRange></Footnote><Content>';
    const { html, report } = await page([NAMES[0]!, NAMES[1]!, [`叔父${note}`, 250, 300]]);
    expect(text(html)).toContain("叔父");
    expect(report.map(({ code }) => code)).not.toContain("labels-pictured");
  });

  it("goes in as one, between the paragraphs it stands between, and its names are not said again", async () => {
    const { html, report } = await page(NAMES);
    expect(text(html)).toContain(`${LINES[0]}［圖］${LINES[1]}`);
    expect(html.split("<img")).toHaveLength(2);
    for (const [name] of NAMES) expect(text(html)).not.toContain(name);
    expect(report.find(({ code }) => code === "labels-pictured")?.pages).toEqual([1]);
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
  });

  it("has none of them for a title, however they are set or called", async () => {
    const { files } = await page(NAMES, { style: { style: "title", size: 11 } });
    expect(files.get("nav.xhtml")).not.toContain("祖父");
    const said = await page(NAMES, { structure: [4, 5, 6].map((index) => ({ index, role: "h2" as const })) });
    expect(said.files.get("nav.xhtml")).not.toMatch(/祖父|父親|叔父/);
  });

  it("keeps the line under it as its caption", async () => {
    const { html } = await page([...NAMES, ["一家三代", 160, 352]]);
    expect(html).toMatch(/<img[^>]*alt="一家三代"/);
    expect(text(html)).toContain(`［圖］一家三代${LINES[1]}`);
    expect(text(html)).not.toContain("祖父");
  });

  it("takes in a name right outside it that is set as the others are", async () => {
    const { html } = await page([...NAMES, ["孫兒", 160, 352]]);
    expect(text(html)).toContain(`${LINES[0]}［圖］${LINES[1]}`);
    expect(text(html)).not.toContain("孫兒");
  });

  it("says which words went into it", async () => {
    expect((await page(NAMES)).report.find(({ code }) => code === "labels-pictured")?.detail).toBe("PDF 第 1 頁：祖父｜父親｜叔父");
  });

  it.each([
    ["a verse", ["山中有寺", "寺中有鐘", "鐘聲入夢"]], ["points", ["早睡早起", "多喝開水", "常到戶外走走"]],
    ["steps", ["1 洗淨雙手", "2 量度體溫", "3 記錄結果"]], ["blanks to fill in", ["姓名：", "日期：", "我的感想："]],
  ])("keeps the words of %s, which stand in a row under each other", async (_, lines) => {
    const { html, codes } = await page(lines.map((line, i): Name => [line, 110, 230 + 30 * i])).then((made) => ({ ...made, codes: made.report.map(({ code }) => code) }));
    for (const line of lines) expect(text(html)).toContain(line.replace(/^\d /, ""));
    expect(codes).not.toContain("labels-pictured");
  });

  it.each([["blanks to fill in", ["姓名：", "日期：", "班別：", "電話："]], ["steps", ["1 洗手", "2 量溫", "3 記錄", "4 交回"]]])("keeps the words of %s in rows and columns", async (_, all) => {
    const { html, report } = await page(all.map((one, i): Name => [one, i % 2 ? 230 : 110, i < 2 ? 230 : 300]));
    for (const one of all) expect(text(html)).toContain(one.replace(/^\d /, ""));
    expect(report.map(({ code }) => code)).not.toContain("labels-pictured");
  });

  it("takes in numbers and letters alone, which only point to its parts", async () => {
    const { html } = await page([["1", 110, 230], ["2", 230, 230], ["3", 110, 300], ["甲", 230, 300]]);
    expect(text(html)).toContain(`${LINES[0]}［圖］${LINES[1]}`);
  });

  it("stays as it was with fewer names, or with those of a list that is said elsewhere", async () => {
    expect(text((await page(NAMES.slice(0, 2))).html)).toContain("祖父");
    const listed = await page([["第二章　鐘聲", 180, 230], [LINES[2], 110, 260], ["叔父", 250, 300]]);
    expect(text(listed.html)).toContain("叔父");
  });

  it("stays as it was where the text runs through it", async () => {
    const { html } = await page(NAMES, { box: [30, 90, 340, 420] });
    expect(text(html)).toContain("祖父");
    expect(text(html)).toContain(LINES[1]);
  });
});
