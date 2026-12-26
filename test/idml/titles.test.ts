import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith, type IdmlBuildResult } from "../../src/idml/build.js";
import { hasChapterSequence, suggestTitles, titleInfos, titleOrnament } from "../../src/idml/headings.js";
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

  it.each([["one run", "\\\\一\\\\"], ["marks alike to a scene break", "～～～一～～～"], ["several", `<Content>\\</Content>${run("\\一", 'FontStyle="Bold"')}${run("\\", "")}${run("\\", 'FontStyle="Bold"')}`]])("stay with the title, and go from the contents, set in %s", async (_, title) => {
    const idml = await makeIdml({
      pages: 1, styles: `<ParagraphStyle Self="ParagraphStyle/title" Name="title" PointSize="20"/>`,
      stories: { body: para(title, { style: "title", size: 20 }) + para(LINE) }, items: [{ page: 0, story: "body", box: [40, 60, 360, 540] }],
    });
    const pdf = fakePdf([[[40, 80, title.startsWith("～") ? title : "\\\\一\\\\"], [40, 110, LINE]]]);
    const built = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta, structure: [{ index: 0, role: "h1" }] }, await nodeImageProcessor());
    expect(built.outline.map(({ title }) => title)).toEqual(["一"]);
    const zip = await JSZip.loadAsync(built.epub);
    for (const path of Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one))) expect((await zip.file(path)!.async("string")).replace(/<[^>]*>/g, "")).toContain(title.startsWith("～") ? title : "\\\\一\\\\");
    expect(find(built, "conservation-failed")).toBeUndefined();
  });
});

describe("titles of the same letters in the printed contents", () => {
  const levels = (lines: string[]): number[] => {
    const infos = lines.map((text, index) => ({ index, text, styleName: "body", headingLevel: 0, fontSizePt: 10, bold: false, centered: false, inTable: false, pageBreakBefore: false }) as unknown as Parameters<typeof suggestTitles>[0][number]);
    suggestTitles(infos, infos.map((_, index) => String(index + 1)));
    return infos.map(({ headingLevel }) => headingLevel);
  };
  it("are each a chapter", () => {
    const got = levels(["目錄", "山林 5", "林山 7", "鐘聲 9", LINE.repeat(3), "山林", LINE.repeat(3), "林山", LINE.repeat(3), "鐘聲", LINE.repeat(3)]);
    expect([got[5], got[7], got[9]]).toEqual([1, 1, 1]);
  });
});

describe("a style named for titles", () => {
  const levels = (styleName: string, lines: string[]): number[] => {
    const infos = [...lines, LINE.repeat(9)].map((text, index) => ({ index, text, styleName: index < lines.length ? styleName : "body", headingLevel: 0, fontSizePt: 10, bold: false, centered: false, inTable: false, pageBreakBefore: false }) as unknown as Parameters<typeof suggestTitles>[0][number]);
    suggestTitles(infos, infos.map(() => "1"));
    return infos.map(({ headingLevel }) => headingLevel);
  };
  const ASKING = ["誰在敲鐘？", "為甚麼下雨？", "橋在哪裏？"];
  it("tells titles that ask something", () => expect(levels("Heading 1", ASKING)).toEqual([1, 1, 1, 0]));
  it("tells none of whole paragraphs, nor does another style", () => {
    expect(levels("Heading 1", ASKING.map((text) => text + LINE.repeat(3)))).toEqual([0, 0, 0, 0]);
    expect(levels("dialogue", ASKING)).toEqual([0, 0, 0, 0]);
  });
});

describe("a style named for small titles", () => {
  it.each([["信件_小標", 2], ["引文小標楷", 0]])("has titles under those the contents lists, and none in a text or a letter set in it: %s", (styleName, level) => {
    const small = ["・漁網・", "・燈塔在哪？・", "致牧人：", LINE, "父", LINE.repeat(3)];
    const lines = ["目錄", "山林 5", "鐘聲 9", LINE.repeat(3), "山林", ...small, LINE.repeat(3), "鐘聲", LINE.repeat(9)];
    const infos = lines.map((text, index) => ({ index, text, styleName: small.includes(text) ? styleName : "body", headingLevel: 0, fontSizePt: small.includes(text) ? 11 : 10, bold: false, centered: false, inTable: false, pageBreakBefore: false }) as unknown as Parameters<typeof suggestTitles>[0][number]);
    suggestTitles(infos, infos.map((_, index) => String(index + 1)));
    expect(infos.slice(4, 11).map(({ headingLevel }) => headingLevel)).toEqual([1, level, level, 0, 0, 0, 0]);
  });
});

describe("the titles of a style named for them", () => {
  it("are those that read like one, and no paragraph set in it", () => {
    const lines = ["山谷", "鐘聲", "細雨", "木橋", LINE.repeat(9)];
    const infos = lines.map((text, index) => ({ index, text, styleName: "Heading 1", headingLevel: 0, fontSizePt: 10, bold: false, centered: false, inTable: false, pageBreakBefore: false }) as unknown as Parameters<typeof suggestTitles>[0][number]);
    suggestTitles(infos, infos.map((_, index) => String(index + 1)));
    expect(infos.map(({ headingLevel }) => headingLevel)).toEqual([1, 1, 1, 1, 0]);
  });

  it("may be long in English, and ask something in a style of any name", () => {
    const levels = (styleName: string, lines: string[]) => {
      const infos = [...lines, LINE.repeat(9)].map((text, index) => ({ index, text, styleName: index < lines.length ? styleName : "body", headingLevel: 0, fontSizePt: index < lines.length ? 20 : 10, bold: false, centered: false, inTable: false, pageBreakBefore: false }) as unknown as Parameters<typeof suggestTitles>[0][number]);
      suggestTitles(infos, infos.map((_, index) => String(index + 1)));
      return infos.map(({ headingLevel }) => headingLevel);
    };
    expect(levels("Heading 1", ["Rain", "Bells", "Bridge", "Forest", "The Political Economy of a Valley in the Late Nineteenth Century"])).toEqual([1, 1, 1, 1, 1, 0]);
    expect(levels("章名", ["山谷", "鐘聲", "細雨", "木橋", "誰在敲鐘？"])).toEqual([1, 1, 1, 1, 1, 0]);
    expect(levels("章名", ["山谷", "鐘聲", "細雨", "木橋", "這一點非常重要。"])).toEqual([1, 1, 1, 1, 0, 0]);
  });
});

describe("titleInfos", () => {
  it("shows a title without the marks around it, and other lines as they are", () => {
    const infos = [["\\一\\", 1], ["～鐘聲～", 0]].map(([text, headingLevel], index) => ({ index, text, headingLevel })) as unknown as Parameters<typeof titleInfos>[0]["infos"];
    expect(titleInfos({ infos, contents: new Set(), joined: new Map(), subtitles: new Set() }).map(({ text }) => text)).toEqual(["一", "～鐘聲～"]);
  });
});

describe("the chapters found", () => {
  const titles = (...own: [text: string, level: 0 | 1 | 2 | 3][]) => own.map(([text, headingLevel]) => ({ text, headingLevel, pageBreakBefore: !/[。~]$/.test(text) })).map((one) => ({ ...one, text: one.text.replace("~", "") }));
  it.each([
    ["numbers alone among other titles", titles(["序", 1], ["\\\\一\\\\", 1], ["對白。", 0], ["二", 1], ["1", 2], ["三", 1], ["後記", 1])],
    ["第 and a counter", titles(["第一章　山谷", 1], ["第二章　鐘聲", 1], ["第三章　細雨", 1])],
    ["numbers between other marks", titles(["～一～", 1], ["～二～", 1], ["～三～", 1])],
    ["Chapter", titles(["Chapter 1", 1], ["Chapter 2: Rain", 1], ["Chapter 3", 1])],
    ["chapters, whatever sections are in them", titles(["第一章", 1], ["第二章", 1], ["第三章", 1], ["第四節", 0])],
    ["numbers set apart", titles(["一", 1], ["二", 1], ["三", 1], ["四", 1], ["五", 1], ["六", 1], ["七", 1], ["八", 1], ["九", 1], ["十", 1], ["十\u3000一", 1], ["十\u3000二", 1])],
    ["numbers, whatever text opens a page with the next", titles(["1", 1], ["2", 1], ["3", 1], ["4 people came to the door that night.", 0], ["四、把水煮開。", 0])],
    ["numbers, whatever the text says within a page", titles(["一", 1], ["二", 1], ["三", 1], ["第四回見面~", 0], ["四、木橋~", 0])],
    ["numbers before their names", titles(["一、山谷", 2], ["二、鐘聲", 2], ["三、細雨", 2])],
  ])("are all there by %s", (_, own) => expect(hasChapterSequence(own)).toBe(true));
  it.each([
    ["none", titles(["山谷", 0])],
    ["names alone", titles(["山谷", 1], ["鐘聲", 1], ["細雨", 1])],
    ["one missing", titles(["一", 1], ["二", 1], ["四", 1])],
    ["the first missing", titles(["二", 1], ["三", 1], ["四", 1])],
    ["a long next one not found", titles(["Chapter 1 Rain", 1], ["Chapter 2 Bells", 1], ["Chapter 3 Sheep", 1], ["Chapter 4: The Political Economy of a Valley in the Late Nineteenth Century", 0])],
    ["the next one not found", titles(["第一章", 1], ["第二章", 1], ["第三章", 1], ["第四章　細雨", 0])],
    ["the next one a number alone", titles(["一", 1], ["二", 1], ["三", 1], ["四", 0])],
    ["the next one before its name", titles(["一、山谷", 1], ["二、鐘聲", 1], ["三、細雨", 1], ["四、木橋", 0])],
    ["parts, which hold chapters", titles(["第一部", 1], ["第二部", 1], ["第三部", 1])],
    ["the next one with a counter of its own", titles(["一", 1], ["二", 1], ["三", 1], ["第四章~", 0])],
    ["the next one in English within a page", titles(["Chapter 1", 1], ["Chapter 2", 1], ["Chapter 3", 1], ["Chapter 4~", 0])],
    ["too few", titles(["一", 1], ["二", 1])],
    ["sections under chapters without numbers", titles(["山谷", 1], ["一", 2], ["二", 2], ["三", 2])],
    ["sections that begin again", titles(["一", 1], ["二", 1], ["三", 1], ["一", 1], ["二", 1])],
  ])("may lack some with %s", (_, own) => expect(hasChapterSequence(own)).toBe(false));
});

describe("a title known by the character style of its words", () => {
  const TITLES = ["・山谷・", "・木橋・", "・細雨・", "・晨霧・", "・鐘聲・"];
  const levelsOf = (more: string[], isStyled = true, titles = TITLES): number[] => {
    const lines = [...titles, ...more];
    const infos = [...lines, "山谷在北方的盡頭。".repeat(9)].map((text, index) => ({ index, text, styleName: index < 4 ? "Heading 2" : "body", headingLevel: 0, fontSizePt: 11, bold: false, centered: false, inTable: false, pageBreakBefore: false }) as unknown as Parameters<typeof suggestTitles>[0][number]);
    suggestTitles(infos, infos.map(() => "1"), null, new Set(), lines.map((_, index) => (isStyled || index < 4 ? "name" : undefined)));
    return infos.map(({ headingLevel }) => headingLevel);
  };

  it("is of the level of the others in it, whatever the style of its paragraph", () => {
    expect(levelsOf([])).toEqual([2, 2, 2, 2, 2, 0]);
    expect(levelsOf(["老師：", "老師："])).toEqual([2, 2, 2, 2, 2, 0, 0, 0]);
    expect(levelsOf([], false)).toEqual([2, 2, 2, 2, 0, 0]);
    expect(levelsOf([], true, TITLES.map((title) => title.replace("・", "◆")))).toEqual([2, 2, 2, 2, 2, 0]);
    // Neither an item of a list nor a number alone.
    expect(levelsOf(["•木橋"])).toEqual([2, 2, 2, 2, 2, 0, 0]);
    expect(levelsOf(["十一"])).toEqual([2, 2, 2, 2, 2, 0, 0]);
  });

  it("is none where the text is in that style too", () => {
    expect(levelsOf(["村口有一座木橋。", "孩子坐在樹下。"])).toEqual([2, 2, 2, 2, 0, 0, 0, 0]);
  });
});

describe("a title in several pieces", () => {
  const PRINTED = ["目錄", "序◈木橋的來歷……1", "壹◈春之部︱谷中往事", "木橋︱一個牧人的故事……3", "燈塔︱一個水手的故事……4"];
  const build = async (contents: string[], opening: string[]) => {
    const pages = [["谷中小書", "作者甲"], contents, ["序", "木橋的來歷", LINE], opening, ["木橋", "一個牧人的故事", LINE], ["燈塔", "一個水手的故事", LINE]];
    const sizes = (page: number, i: number): number => (!page ? 24 - i * 10 : page > 1 ? (pages[page]![i] === LINE ? 10 : page < 4 ? 18 : 16) : contents[i]!.includes("部") ? 12 : 11);
    const idml = await makeIdml({
      pages: pages.length, stories: Object.fromEntries(pages.map((own, page) => [`s${page}`, own.map((text, i) => para(text, { size: sizes(page, i) })).join("")])),
      items: pages.map((_, page) => ({ page, story: `s${page}`, box: [40, 60, 360, 540] as [number, number, number, number] })),
    });
    const pdf = fakePdf(pages.map((own) => own.map((text, i): [number, number, string] => [40, 80 + i * 30, text])));
    const book = await readIdml({ idml, pdf });
    const built = await buildIdmlWith({ book, pdf, meta, options: { splitLevels: [1, 2] } }, await nodeImageProcessor());
    const zip = await JSZip.loadAsync(built.epub);
    const html = (await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).sort().map((one) => zip.file(one)!.async("string")))).join("");
    expect(find(built, "conservation-failed")).toBeUndefined();
    return { listed: titleInfos(book).filter(({ headingLevel }) => headingLevel).map(({ headingLevel, text }) => `${headingLevel} ${text}`), titles: [...html.matchAll(/<h(\d)[^>]*>(.*?)<\/h\d>/g)].map(([, level, text]) => `${level} ${text!.replace(/<[^>]*>/g, "")}`), outline: built.outline.map(({ title }) => title) };
  };

  it("is one where the printed contents has it as one, its subtitle after a dash", async () => {
    const { listed, titles, outline } = await build(PRINTED, ["壹", "◈", "春之部", "谷中往事"]);
    expect(titles).toEqual(["1 序\u3000木橋的來歷", "1 壹\u3000春之部——谷中往事", "2 木橋——一個牧人的故事", "2 燈塔——一個水手的故事"]);
    expect(listed).toEqual(titles);
    expect(outline).toEqual(titles.map((one) => one.slice(2)));
  });
  it("is parted by a space where the contents has no line in it", async () => {
    const { titles } = await build(PRINTED.map((one) => one.replace("︱", "\u3000")), ["壹", "◈", "春之部", "谷中往事"]);
    expect(titles).toContain("2 木橋\u3000一個牧人的故事");
    expect(titles).toContain("1 壹\u3000春之部\u3000谷中往事");
  });
});

describe("a name over a date", () => {
  const BOLD = ["木橋", "鐘聲", "細雨", "作者甲"];
  const levelsOf = (after: string[]): number[] => {
    const lines = ["目錄", "山谷……1", "燈塔……3", "山谷", ...BOLD.slice(0, 3).flatMap((one) => [one, LINE]), "作者甲", "二〇二二年四月二十七日", ...after, "燈塔", LINE.repeat(9)];
    const pages = lines.map((one, at) => (at < 3 ? "1" : at < lines.length - 2 ? "2" : "3"));
    const infos = lines.map((text, index) => ({ index, text, styleName: "", headingLevel: 0, fontSizePt: ["山谷", "燈塔"].includes(text) ? 18 : 10, bold: BOLD.includes(text), centered: false, inTable: false, pageBreakBefore: index > 0 && pages[index] !== pages[index - 1] }) as unknown as Parameters<typeof suggestTitles>[0][number]);
    suggestTitles(infos, pages);
    return infos.filter(({ text }) => BOLD.includes(text)).map(({ headingLevel }) => headingLevel);
  };

  it("signs what ends there, and is a title where text follows", () => {
    expect(levelsOf([])).toEqual([2, 2, 2, 0]);
    expect(levelsOf([LINE])).toEqual([2, 2, 2, 2]);
  });
  it("signs in a style of titles too, where the title page has the name", () => {
    const lines = ["山谷的書", "作者甲", "序", LINE, "作者甲", "二〇二二年四月", "後記", LINE.repeat(9)];
    const infos = lines.map((text, index) => ({ index, text, styleName: ["序", "後記"].includes(text) || index === 4 ? "Heading 1" : "body", headingLevel: 0, fontSizePt: 10, bold: false, centered: false, inTable: false, pageBreakBefore: [0, 2, 6].includes(index) }) as unknown as Parameters<typeof suggestTitles>[0][number]);
    suggestTitles(infos, ["1", "1", "2", "2", "2", "2", "3", "3"]);
    expect(infos.map(({ headingLevel }) => headingLevel)).toEqual([0, 0, 1, 0, 0, 0, 1, 0]);
  });
  it("is a title still where it opens the page or its style says so", () => {
    const styles = (own: string, isOpening: boolean): number[] => {
      const lines = ["出發", "二〇二二年四月", "歸來", "二〇二二年五月", "重遊", "二〇二二年六月", LINE.repeat(9)];
      const infos = lines.map((text, index) => ({ index, text, styleName: index % 2 || index > 5 ? "body" : own, headingLevel: 0, fontSizePt: index % 2 || index > 5 ? 10 : 18, bold: false, centered: false, inTable: false, pageBreakBefore: isOpening && index % 2 === 0 }) as unknown as Parameters<typeof suggestTitles>[0][number]);
      suggestTitles(infos, infos.map((_, index) => `${Math.floor(index / 2)}`));
      return infos.map(({ headingLevel }) => headingLevel);
    };
    expect(styles("Heading 1", false)).toEqual([1, 0, 1, 0, 1, 0, 0]);
    expect(styles("name", true)).toEqual([1, 0, 1, 0, 1, 0, 0]);
  });
});
