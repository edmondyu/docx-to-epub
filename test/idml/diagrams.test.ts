import { describe, expect, it } from "vitest";
import { LINES, chapter, make, type Print } from "../helpers/make-book.js";
import { para, type ItemSpec } from "../helpers/make-idml.js";

type Name = [text: string, x: number, y: number];
const NAMES: Name[] = [["祖父", 180, 230], ["父親", 110, 300], ["叔父", 250, 300]];
const LAST = chapter("第二章　鐘聲", LINES[2], LINES[3]);
const IMAGE: ItemSpec["box"] = [80, 200, 320, 340];

/** A chapter with a picture in the middle of its page and names in frames of their own. */
async function page(names: Name[], { box = IMAGE, style = {}, more = [], structure, rules }: { box?: ItemSpec["box"]; rules?: number[][]; style?: Parameters<typeof para>[1]; more?: Print; structure?: Parameters<typeof make>[1]["structure"] } = {}) {
  const first = chapter("第一章　山谷", LINES[0]);
  first.story += para(LINES[1]);
  first.print.push([40, 400, LINES[1]], ...names.map(([text, x, y]): Print[number] => [x, y, text]), ...more);
  return make([first, LAST], {
    stories: Object.fromEntries(names.map(([text], i) => [`n${i}`, para(text, text.startsWith("一家") ? { size: 9 } : style)])),
    items: [{ page: 0, box, file: "tree.ai" }, ...names.map(([, x, y], i) => ({ page: 0, box: [x - 4, y - 12, x + 60, y + 6] as ItemSpec["box"], story: `n${i}` }))],
    images: { 1: [{ box, size: [900, 600] }] }, structure, ...(rules && { rules: { 1: rules } }),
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
    // The file placed there is in the book with them.
    for (const code of ["conservation-failed", "pictures-skipped"]) expect(report.map((one) => one.code)).not.toContain(code);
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

  it("stays as it was where a line of the page's design runs through it, but not for a shorter one", async () => {
    const [names, box]: [Name[], ItemSpec["box"]] = [[["祖父", 260, 230], ["父親", 255, 300], ["叔父", 290, 330]], [250, 200, 320, 340]];
    expect(text((await page(names, { box, rules: [[310, 0, 311, 600]] })).html)).toContain("祖父");
    expect(text((await page(names, { box, rules: [[310, 270, 311, 390]] })).html)).not.toContain("祖父");
  });

  it("stays as it was where the text runs through it", async () => {
    const { html } = await page(NAMES, { box: [30, 90, 340, 420] });
    expect(text(html)).toContain("祖父");
    expect(text(html)).toContain(LINES[1]);
  });
});

describe("a picture of the text in a table with its caption", () => {
  const placed = (id: string, width = 180, height = 100): string => `<Rectangle Self="${id}" ItemTransform="1 0 0 1 20 -20"><Properties><PathGeometry><GeometryPathType PathOpen="false"><PathPointArray>${[[0, 0], [0, height], [width, height], [width, 0]].map(([x, y]) => `<PathPointType Anchor="${x} ${y}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties><Image><Link LinkResourceURI="file:/${id}.psd"/></Image></Rectangle>`;
  const cell = (row: number, own: string): string => `<Cell Name="0:${row}"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange>${own}</CharacterStyleRange></ParagraphStyleRange></Cell>`;
  const figure = (id: string, said: string, height?: number): string => para(`<Table>${cell(0, placed(id, 180, height))}${cell(1, `<Content>${said}</Content>`)}</Table>`);
  type Page = { figures: [id: string, said: string, y: number, height?: number][]; names: Name[] };
  /** Two pages, each with its figures under a line of the text. */
  async function pages(all: Page[], of: Record<string, string> = {}) {
    const names = all.flatMap(({ names: own }, page) => own.map(([text, x, y], i) => ({ page, text, x, y, id: `n${page}${i}` })));
    return make(all.map(({ figures, names: own }, page) => ({
      story: (page ? "" : para("山谷", { style: "title", size: 20 })) + para(LINES[page]!) + figures.map(([id, said, , height]) => figure(id, said, height)).join("") + para(LINES[page + 2]!),
      print: [...(page ? [] : [[40, 70, "山谷"] as Print[number]]), [40, 90, LINES[page]!], ...figures.map(([, said, y]): Print[number] => [120, y + 116, said]), ...own.flatMap(([said, x, y]) => said.split("</Content><Br/><Content>").map((line, i): Print[number] => [x, y + 12 * i, line])), [40, 500, LINES[page + 2]!]],
    })), {
      isThread: true, styles: `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/><ParagraphStyle Self="ParagraphStyle/mark" Name="mark" PointSize="10"/>`,
      stories: Object.fromEntries(names.map(({ id, text }) => [id, para(text, { style: of[text] ?? "mark" })])),
      items: names.map(({ page, id, x, y }) => ({ page, box: [x - 4, y - 12, x + 50, y + 6] as ItemSpec["box"], story: id })),
      images: Object.fromEntries(all.map(({ figures }, page) => [page + 1, figures.map(([, , y, height = 100]) => ({ box: [80, y, 260, y + height] as ItemSpec["box"], size: [900, 500] as [number, number] }))])),
    });
  }
  const pairs: Page[] = [{ figures: [["one", "圖一", 120]], names: [["祖父", 90, 150], ["父親", 200, 200]] }, { figures: [["two", "圖二", 120]], names: [["祖父", 200, 150], ["父親", 90, 200]] }];
  const codes = ({ report }: Awaited<ReturnType<typeof pages>>): string[] => report.map(({ code }) => code);

  it("is one with its names, however often these are said, and has the line under it for its caption", async () => {
    const made = await pages(pairs);
    expect(made.html.match(/alt="[^"]*"/g)).toEqual(['alt="圖一"', 'alt="圖二"']);
    expect(text(made.html)).not.toMatch(/祖父|父親/);
    expect(made.report.find(({ code }) => code === "labels-pictured")?.pages).toEqual([1, 2]);
    expect(codes(made)).not.toContain("tables-as-text");
    expect(codes(made)).not.toContain("conservation-failed");
  });

  it("takes in one name alone where it is set as those on the others are, and not where it may be a caption", async () => {
    const one: Page[] = [pairs[0]!, { figures: [["two", "圖二", 120]], names: [["叔父", 200, 150]] }];
    expect(text((await pages(one)).html)).not.toContain("叔父");
    expect(text((await pages(one, { 叔父: "body" })).html)).toContain("叔父");
  });

  it("takes in a key of several short lines, and stays apart from a sentence set over it", async () => {
    const key = "疏離的關係</Content><Br/><Content>非常緊密的關係</Content><Br/><Content>切斷了的關係</Content><Br/><Content>死亡";
    const withKey = await pages([{ ...pairs[0]!, names: [...pairs[0]!.names, [key, 100, 170]] }, pairs[1]!]);
    expect(withKey.report.find(({ code }) => code === "labels-pictured")?.pages).toContain(1);
    const said = await pages([{ ...pairs[0]!, names: [...pairs[0]!.names, ["這一天，村裡的人都到橋上來了。", 100, 170]] }, pairs[1]!]);
    expect(text(said.html)).toContain("村裡的人都到橋上來了。");
  });

  it("keeps with it what is said over it in the same table, set as it is there", async () => {
    const over = cell(0, "<Content>安靜的山谷</Content>").replace("<ParagraphStyleRange ", '<ParagraphStyleRange Justification="CenterAlign" ').replace("<CharacterStyleRange>", '<CharacterStyleRange FontStyle="Bold">');
    const made = await make([{
      story: para("山谷", { style: "title", size: 20 }) + para(LINES[0]) + para(`<Table>${over}${cell(1, placed("one"))}${cell(2, "<Content>圖一</Content>")}</Table>`) + para(LINES[1]),
      print: [[40, 70, "山谷"], [40, 90, LINES[0]], [140, 112, "安靜的山谷"], [120, 236, "圖一"], [40, 500, LINES[1]]],
    }], { isThread: true, styles: '<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>', images: { 1: [{ box: [80, 120, 260, 220], size: [900, 500] }] } });
    expect(made.html).toMatch(/<p class="align-center[^"]*with-next"><span class="bold">安靜的山谷<\/span><\/p><div class="figure">/);
    expect(made.html).toMatch(/<p class="caption">圖一</);
    expect(made.html).not.toMatch(/<h\d[^>]*>安靜的山谷/);
  });

  it("is told from others of its size by its caption, and found where print shows a little less of it", async () => {
    const [a, b] = [["three", "圖三", 120], ["four", "圖四", 300]] as Page["figures"];
    const made = await pages([pairs[0]!, { figures: [a!, b!], names: [] }]);
    expect(made.html.match(/alt="[^"]*"/g)).toEqual(['alt="圖一"', 'alt="圖三"', 'alt="圖四"']);
  });
});
