import { describe, expect, it } from "vitest";
import { finishPictures } from "../../src/idml/figures.js";
import { printFont } from "../../src/idml/styles.js";
import { LINES, chapter, make, plain, type Print } from "../helpers/make-book.js";
import { para, type ItemSpec } from "../helpers/make-idml.js";

describe("a line under the text", () => {
  const underlined = (attributes: string): ReturnType<typeof make> =>
    make([{ story: para(LINES[0]) + para(LINES[1], { attributes: `Underline="true" ${attributes}` }) + para(LINES[2]), print: LINES.slice(0, 3).map(plain) }]);

  it("is thin unless it is thick and over the letters, as a highlighter is", async () => {
    const thin = await underlined("");
    expect(thin.html).toContain(`<u class="plain-underline">${LINES[1]}</u>`);
    expect(thin.css).toContain("u.plain-underline {");
    expect((await underlined('UnderlineWeight="0.5" UnderlineOffset="2"')).html).toContain("plain-underline");
    // Thick, but under the letters.
    expect((await underlined('UnderlineWeight="4" UnderlineOffset="6"')).html).toContain("plain-underline");
    const thick = await underlined('UnderlineWeight="9" UnderlineOffset="-3"');
    expect(thick.html).toContain(`<u>${LINES[1]}</u>`);
    expect(thick.css).not.toContain("plain-underline");
  });

  it("is one with another only where the two are alike", async () => {
    const run = (text: string, attributes = ""): string => `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" Underline="true" ${attributes}><Content>${text}</Content></CharacterStyleRange>`;
    const { html } = await make([{ story: `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body">${run("晨霧")}${run("籠罩", 'FillColor="Color/Black"')}${run("山谷", 'UnderlineWeight="9" UnderlineOffset="-3"')}</ParagraphStyleRange>`, print: [plain("晨霧籠罩山谷")] }]);
    expect(html).toContain('<u class="plain-underline">晨霧籠罩</u><u>山谷</u>');
  });

  it("is told of where its weight is between the two", async () => {
    const { html, report } = await underlined('UnderlineWeight="2.5" UnderlineOffset="-1"');
    expect(html).toContain("plain-underline");
    expect(report.find(({ code }) => code === "underline-unsure")).toMatchObject({ level: "yellow", pages: [1] });
    // Under the letters it is no highlighter, however thick.
    expect((await underlined('UnderlineWeight="2.5" UnderlineOffset="6"')).report.map(({ code }) => code)).not.toContain("underline-unsure");
    expect((await underlined("")).report.map(({ code }) => code)).not.toContain("underline-unsure");
  });
});

describe("the table of contents", () => {
  const listed = (name: string): { story: string; print: Print } => ({
    story: [name, "第一章 山谷 3", "第二章 鐘聲 4", "第三章 細雨 5"].map((line) => para(line)).join(""),
    print: [name, "第一章 山谷 3", "第二章 鐘聲 4", "第三章 細雨 5"].map(plain),
  });
  const rest = [chapter("第一章　山谷", LINES[0]), chapter("第二章　鐘聲", LINES[1]), chapter("第三章　細雨", LINES[2])];

  it("stands where print has it, by the name it has there", async () => {
    const preface = chapter("推薦序", LINES[3]);
    for (const [name, own] of [["目次", "目次"], ["目錄", "目錄"], ["目　錄", "目錄"]] as const) {
      const { order, files } = await make([preface, listed(name), ...rest]);
      expect(order.indexOf("nav.xhtml"), name).toBe(order.indexOf("chapter_001.xhtml") + 1);
      expect(files.get("nav.xhtml")).toContain(`<h1>${own}</h1>`);
    }
  });

  it("comes before a chapter that begins under it on its page", async () => {
    const list = listed("目錄");
    const [first, ...others] = rest;
    const { order } = await make([{ story: list.story + first!.story, print: [...list.print, ...first!.print.map(([x, y, line]): [number, number, string] => [x, y + 200, line])] }, ...others]);
    expect(order.indexOf("nav.xhtml")).toBeLessThan(order.indexOf("chapter_001.xhtml"));
  });

  it("comes before the first chapter where print has none", async () => {
    const { order, files } = await make(rest);
    expect(order.indexOf("nav.xhtml")).toBeLessThan(order.indexOf("chapter_001.xhtml"));
    expect(files.get("nav.xhtml")).toContain("<h1>目錄</h1>");
  });
});

describe("the source of a quotation", () => {
  const kept = async (line: string, align = "RightAlign"): Promise<boolean> => {
    const lines = [LINES[0], LINES[1], line, LINES[2], LINES[3]];
    const { html } = await make([{ story: lines.map((one, i) => (i === 2 ? para(one).replace("<ParagraphStyleRange ", `<ParagraphStyleRange Justification="${align}" `) : para(one))).join(""), print: lines.map(plain) }]);
    return new RegExp(`<p class="[^"]*with-next[^"]*">${LINES[1]}`).test(html);
  };

  it("stays on the page of its words, where it is on a line of its own at the side", async () => {
    expect(await kept("——林溪《山谷集》")).toBe(true);
    for (const own of [kept("——窗外下着雨。"), kept("林溪"), kept("——林溪", "LeftAlign")]) expect(await own).toBe(false);
  });

  it("stays with them beside the line of a quotation", async () => {
    const [ruled, right] = ['<ParagraphStyleRange ParagraphBorderOn="true" ParagraphBorderLeftLineWeight="2" LeftIndent="10" ', 'Justification="RightAlign" '];
    const quoted = [LINES[1], "——林溪《山谷集》"].map((one, i) => para(one).replace("<ParagraphStyleRange ", ruled + (i ? right : ""))).join("");
    const lines = [LINES[0], LINES[1], "——林溪《山谷集》", LINES[2]];
    const { html } = await make([{ story: para(LINES[0]) + quoted + para(LINES[2]), print: lines.map(plain) }]);
    expect(html).toMatch(new RegExp(`<div class="box box-left[^>]*>\\s*<p class="[^"]*with-next[^"]*">${LINES[1]}`));
  });
});

describe("a picture without words", () => {
  const PICTURE: [number, number, number, number] = [60, 200, 340, 400];
  const pictured = (caption: string, box = PICTURE, language = "zh-TW"): ReturnType<typeof make> => make(
    [
      { story: [0, 1, 2].map((i) => para(LINES[i]!.repeat(3))).join("") + para(LINES[3].repeat(3)), print: [...[0, 1, 2].map((i): [number, number, string] => [40, 80 + i * 20, LINES[i]!.repeat(3)]), [40, 460, LINES[3].repeat(3)]] as Print },
      ...[4, 5].map((n) => ({ story: para(LINES[0].repeat(n)) + para(LINES[1].repeat(n)), print: [plain(LINES[0].repeat(n)), plain(LINES[1].repeat(n), 1)] })),
    ],
    {
      isThread: true, items: [{ page: 0, box, file: "a.jpg" }, ...(caption ? [{ page: 0, box: [60, 405, 340, 425] as ItemSpec["box"], story: "note" }] : [])],
      ...(caption && { stories: { note: para(caption, { size: 8 }) } }), images: { 0: [], 1: [{ box, size: [800, 600] }] } as never, meta: { lang: language },
    },
  );
  const altOf = ({ html }: { html: string }): string | undefined => /<img[^>]*alt="([^"]*)"/.exec(html)?.[1];

  it("is described by the number its caption has, or else as a picture", async () => {
    expect(altOf(await pictured(""))).toBe("圖片");
    expect(altOf(await pictured("", PICTURE, "en"))).toBe("Picture");
  });

  it("is told of where nothing describes it", async () => {
    expect((await pictured("")).report.find(({ code }) => code === "pictures-unnamed")).toMatchObject({ level: "green", pages: [1] });
  });

  it("is described at the head of a new page too", () => {
    const page = { parts: ['<p class="align-center nextpage"><img class="fit" src="../Images/image_001.jpg" alt=""/></p>'] } as Parameters<typeof finishPictures>[0];
    finishPictures(page, new Map(), "圖片");
    expect(page.parts).toEqual(['<p class="align-center nextpage"><img class="fit" src="../Images/image_001.jpg" alt="圖片"/></p>']);
  });

  it("is as wide as in print where that is small, on the side it is on", async () => {
    const small = await pictured("", [40, 200, 100, 260]);
    expect(small.html).toMatch(/<p class="align-left"><img class="fit wide-6em"/);
    expect(small.css).toContain("img.fit.wide-6em { width: 6em; height: auto; }");
    expect((await pictured("", [170, 200, 230, 260])).html).toMatch(/<p class="align-center"><img class="fit wide-6em"/);
    expect((await pictured("")).html).not.toContain("wide-");
  });

  it("is not made small with a caption, nor beside another", async () => {
    const captioned = await pictured("圖 1 山谷的早晨", [170, 340, 230, 400]);
    expect(captioned.html).not.toContain("wide-");
    // Nor has the sheet a rule for it.
    expect(captioned.css).not.toContain("wide-");
  });
});

describe("the sizes of the titles", () => {
  const sized = (size: number): ReturnType<typeof make> => make(
    ["第一章　山谷", "第二章　鐘聲", "第三章　細雨"].map((title, i) => ({ story: para(title, { style: "title", size }) + para(LINES[i]!.repeat(3)), print: [[40, 80, title], plain(LINES[i]!.repeat(3))] as Print })),
  );
  it("are those of print to its text, within what a phone has room for", async () => {
    expect((await sized(14.6)).css).toContain(".hltr h1, .vrtl h1 { font-size: 1.45em; }");
    expect((await sized(30)).css).toContain(".hltr h1, .vrtl h1 { font-size: 1.8em; }");
    expect((await sized(16)).css).not.toContain(".hltr h1, .vrtl h1 {");
  });

  it("are those of the name where a small number stands over it", async () => {
    const { html, css } = await make(["山谷", "鐘聲", "細雨"].map((name, i) => ({ story: para(`第${"一二三"[i]}章`, { style: "title", size: 12 }) + para(name, { style: "title", size: 30 }) + para(LINES[i]!.repeat(3)), print: [[40, 70, `第${"一二三"[i]}章`], [40, 90, name], plain(LINES[i]!.repeat(3))] as Print })));
    expect(html).toMatch(/<h1>第一章[^<]*山谷<\/h1>/);
    expect(css).toContain(".hltr h1, .vrtl h1 { font-size: 1.8em; }");
  });

  it("are apart for the titles of a level that print has in another size", async () => {
    const { html, css } = await make(([["第一章　山谷", 30], ["第二章　鐘聲", 30], ["第三章　細雨", 30], ["後記", 12]] as const).map(([title, size], i) => ({ story: para(title, { style: "title", size }) + para(LINES[i]!.repeat(3)), print: [[40, 80, title], plain(LINES[i]!.repeat(3))] as Print })));
    expect(html).toContain("<h1>第一章　山谷</h1>");
    expect(html).toContain('<h1 class="title-size-1em20">後記</h1>');
    expect(css).toContain(".hltr h1.title-size-1em20, .vrtl h1.title-size-1em20");
  });
});

describe("the fonts of print", () => {
  it("have Japanese 明體 as such", () => {
    expect(["Kaisei Tokumin", "DFKai-SB", "BiauKai", "Kaiti TC"].map(printFont)).toEqual(["m", "k", "k", "k"]);
  });

  it("are those of the Chinese letters where a font is made of others", async () => {
    const entry = (font: string): string => `<CompositeFontEntry><Properties><AppliedFont type="string">${font}</AppliedFont></Properties></CompositeFontEntry>`;
    const fonts = `<Fonts><CompositeFont Self="CompositeFont/body" Name="body">${entry("Noto Sans CJK TC")}${entry("Georgia")}</CompositeFont></Fonts>`;
    const { html, report } = await make([{ story: para(LINES[0].repeat(3)) + para(LINES[1], { attributes: 'AppliedFont="CompositeFont/body"' }), print: [plain(LINES[0].repeat(3)), plain(LINES[1], 1)] }], { fonts });
    expect(html).toContain(`<span class="gfont">${LINES[1]}</span>`);
    expect(report.map(({ code }) => code)).not.toContain("format-not-kept");
  });

  it("are told of where the book shows another, unless all of it is in that", async () => {
    const font = (name: string): string => `AppliedFont="${name}"`;
    const told = async (body: string, other: string): Promise<string | undefined> =>
      (await make([{ story: para(LINES[0].repeat(3), { attributes: font(body) }) + para(LINES[1], { attributes: font(other) }), print: [plain(LINES[0].repeat(3)), plain(LINES[1], 1)] }])).report.find(({ code }) => code === "format-not-kept")?.detail;
    expect(await told("Songti TC", "淚體")).toBe("字體「淚體」（EPUB 用一般字體）：PDF 第 1 頁");
    expect(await told("Songti TC", "Kaiti TC")).toBeUndefined();
    expect(await told("淚體", "淚體")).toBeUndefined();
  });
});

describe("the apostrophes of a title", () => {
  it("are as those of the text", async () => {
    const { files } = await make([chapter("第一章　Tom’s bridge", LINES[0].repeat(3)), chapter("第二章　鐘聲", LINES[1].repeat(3)), chapter("第三章　細雨", LINES[2].repeat(3))]);
    const titles = [...files].filter(([name]) => /nav|chapter_001/.test(name)).map(([, text]) => text).join("").replaceAll("&apos;", "'");
    expect(new Set([...titles.matchAll(/Tom(.{1,6}?)s bridge/g)].map(([, sign]) => sign))).toEqual(new Set(["'"]));
  });
});
