import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { marginItems, readIdml, type IdmlBook } from "../../src/idml/read.js";
import { settingsOf } from "../../src/idml/setting.js";
import { textOf } from "../../src/idml/stories.js";
import { isColour } from "../../src/idml/unkept.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { ReportItem } from "../../src/types.js";
import { fakePdf, makeIdml, para, type ItemSpec } from "../helpers/make-idml.js";

const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const LONG = "黃昏時分，遠處傳來悠長的鐘聲，牧人趕着羊群慢慢走過村口的老木橋，孩子圍坐在樹下聽老人說故事。".repeat(3);
const FRAME: ItemSpec["box"] = [40, 60, 360, 540];

interface Made {
  read: IdmlBook;
  /** What is in the bodies of its pages. */
  html: string;
  css: string;
  report: ReportItem[];
}

interface Extra {
  /** What print has, when not the paragraphs one under another. */
  print?: [number, number, string][];
  styles?: string;
  items?: ItemSpec[];
  options?: Parameters<typeof buildIdmlWith>[0]["options"];
}

/** A page of paragraphs, each of a style named by its attributes. */
async function make(paras: [text: string, attributes?: string, size?: number][], { print, styles = "", items = [], options }: Extra = {}): Promise<Made> {
  const kinds = [...new Set(paras.map(([, attributes = ""]) => attributes))];
  const own = kinds.map((attributes, i) => `<ParagraphStyle Self="ParagraphStyle/k${i}" Name="k${i}" ${attributes}/>`).join("");
  const pdf = fakePdf([print ?? paras.map(([text], i): [number, number, string] => [40, 80 + i * 20, text])]);
  const spec = { pages: 1, styles: styles + own, stories: { body: paras.map(([text, attributes = "", size = 10]) => para(text, { style: `k${kinds.indexOf(attributes)}`, size })).join("") }, items: [{ page: 0, box: FRAME, story: "body" }, ...items] };
  const read = await readIdml({ idml: await makeIdml(spec), pdf });
  const { epub, report } = await buildIdmlWith({ book: read, pdf, meta, options }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(epub);
  const text = (pattern: RegExp): Promise<string[]> => Promise.all(Object.keys(zip.files).filter((one) => pattern.test(one)).map((one) => zip.file(one)!.async("string")));
  const pages = await text(/chapter_\d+\.xhtml$/);
  return { read, html: pages.map((page) => /<body[^>]*>([^]*)<\/body>/.exec(page)![1]!.replace(/\s*\n\s*/g, "")).join(""), css: (await text(/\.css$/)).join("\n"), report };
}

/** Texts of two lines each, one under another, the first line at `top` and each text further from the one before it by its gap. */
const stacked = (texts: string[], top: number, gapBefore: (i: number) => number): [number, number, string][] => {
  let y = top - 30;
  return texts.flatMap((text, i): [number, number, string][] => {
    y += 30 + gapBefore(i);
    return [[40, y, text.slice(0, 30)], [40, y + 15, text.slice(30)]];
  });
};
/** The classes a paragraph with a text is to have, as they are read. */
const settingOf = ({ paragraphs, usual }: IdmlBook, text: string): string | undefined => [...settingsOf([paragraphs], usual)].find(([one]) => textOf(one).startsWith(text))?.[1].classes.join(" ");

const codes = ({ report }: Made): string[] => report.map(({ code }) => code);
const bullet = (left: number, code = 8226): string => `BulletsAndNumberingListType="BulletList" LeftIndent="${left}" FirstLineIndent="-10" BulletCharacterType="UnicodeOnly" BulletCharacterValue="${code}"`;
const number = (more = ""): string => `BulletsAndNumberingListType="NumberedList" LeftIndent="20" FirstLineIndent="-20" ${more}`;
/** The class of the paragraph with a text. */
const classOf = ({ html }: Made, text: string): string | undefined => new RegExp(`<p(?: class="([^"]*)")?>${text}`).exec(html)?.[1];

describe("signs InDesign draws before paragraphs", () => {
  it("make lists, one in another by how far they are set in", async () => {
    const made = await make([[LONG], ["甲", bullet(20)], ["乙", bullet(40)], ["丙", bullet(20)], [LONG]]);
    expect(made.html).toMatch(/<ul>\s*<li>甲\s*<ul>\s*<li>乙<\/li>\s*<\/ul>\s*<\/li>\s*<li>丙<\/li>\s*<\/ul>/);
    expect(codes(made)).not.toContain("conservation-failed");
  });

  it("are kept as they are where they are no round ones", async () => {
    const made = await make([[LONG], ["甲", bullet(20, 0x2192)], ["乙", bullet(20, 0x2192)], [LONG]]);
    expect(made.html).toMatch(/<ul class="unmarked">/);
    expect(made.html.match(/→/g)).toHaveLength(2);
    expect(codes(made)).not.toContain("conservation-failed");
  });

  it("are left out before a title, and told of", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/h" Name="Heading 1" ${bullet(20, 0x2192)}/>`;
    const stories = { body: para("山谷", { style: "h", size: 20 }) + para(LONG) };
    const pdf = fakePdf([[[40, 80, "→山谷"], [40, 120, LONG]]]);
    const read = await readIdml({ idml: await makeIdml({ pages: 1, styles, stories, items: [{ page: 0, box: FRAME, story: "body" }] }), pdf });
    const { report, outline } = await buildIdmlWith({ book: read, pdf, meta }, await nodeImageProcessor());
    expect(outline.map(({ title }) => title)).toEqual(["山谷"]);
    expect(report.find(({ code }) => code === "title-signs-dropped")?.message).toContain("→");
  });
});

describe("numbers InDesign draws before paragraphs", () => {
  it("count on, and begin where they are told to", async () => {
    const made = await make([[LONG], ["山谷的早晨", number('NumberingStartAt="3" NumberingContinue="false"')], ["木橋的黃昏", number()], ["細雨和鐘聲", number()], [LONG]], {
      print: [[40, 80, LONG], [40, 120, "3.山谷的早晨"], [40, 140, "4.木橋的黃昏"], [40, 160, "5.細雨和鐘聲"], [40, 200, LONG]],
    });
    expect(made.html).toMatch(/<ol start="3">\s*<li>山谷的早晨<\/li>\s*<li>木橋的黃昏<\/li>\s*<li>細雨和鐘聲<\/li>\s*<\/ol>/);
    expect(made.report.find(({ code }) => code === "auto-numbers")?.level).toBe("green");
    expect(codes(made)).not.toContain("conservation-failed");
  });

  it("are to be checked where print has others", async () => {
    const made = await make([[LONG], ["山谷的早晨", number()], [LONG]], { print: [[40, 80, LONG], [40, 120, "7.山谷的早晨"], [40, 200, LONG]] });
    expect(made.report.find(({ code }) => code === "auto-numbers")).toMatchObject({ level: "yellow", pages: [1] });
  });

  it("are written out where they are no plain ones", async () => {
    const roman = number('NumberingFormat="I, II, III, IV..." NumberingExpression="(^#)^t"');
    const made = await make([[LONG], ["山谷的早晨", roman], ["木橋的黃昏", roman], [LONG]], { print: [[40, 80, LONG], [40, 120, "(I)山谷的早晨"], [40, 140, "(II)木橋的黃昏"], [40, 200, LONG]] });
    expect(made.html).toMatch(/\(I\)\s*(?:<\/span>)?山谷的早晨/);
    expect(made.html).toMatch(/\(II\)\s*(?:<\/span>)?木橋的黃昏/);
  });
});

describe("how paragraphs are set", () => {
  it("sets lines of a poem in by no more than the sheet has classes for", async () => {
    expect(classOf(await make([[LONG], ["山谷的早晨", 'LeftIndent="70"'], [LONG]]), "山谷的早晨")).toContain("m-left-033per");
  });

  it("takes what a style is based on, and what is set over it", async () => {
    const base = `<ParagraphStyle Self="ParagraphStyle/base" Name="base" LeftIndent="20"/>`;
    const made = await make([[LONG], ["山谷的早晨", 'BasedOn="base"'], [LONG]], { styles: base });
    expect(classOf(made, "山谷的早晨")).toContain("m-left-010per");
  });

  it("sets in a quotation on both sides, no further than a phone has room for", async () => {
    const made = await make([[LONG], [LONG.replace("黃昏", "清晨"), 'LeftIndent="60" RightIndent="20"'], [LONG]]);
    expect(classOf(made, "清晨")).toMatch(/m-left-015per m-right-010per/);
  });

  it("keeps the steps of a poem, half a letter apart", async () => {
    const made = await make([[LONG], ["晨光", 'LeftIndent="20"'], ["鐘聲", 'LeftIndent="60"'], ["細雨", 'LeftIndent="80"'], [LONG]]);
    expect(["晨光", "鐘聲", "細雨"].map((line) => /m-left-(\d+)per/.exec(classOf(made, line)!)![1])).toEqual(["010", "030", "040"]);
  });

  it("has the lines after the first hang", async () => {
    const made = await make([[LONG], ["作者甲：《山谷》", 'LeftIndent="20" FirstLineIndent="-20"'], [LONG]]);
    expect(classOf(made, "作者甲")).toMatch(/h-indent-2em/);
  });

  it("sets smaller print smaller, but not what is nearly as large", async () => {
    const made = await make([[LONG], ["小字說明", "", 8], ["差不多大", "", 9.5], [LONG]]);
    expect(classOf(made, "小字說明")).toMatch(/font-0em80/);
    expect(classOf(made, "差不多大") ?? "").not.toMatch(/font-/);
  });

  it("sets in all of the lines of a poem that begin as the text does, told by their letters", async () => {
    const first = 'FirstLineIndent="20"';
    const poem = (size: number, second = "鐘聲在遠處"): ReturnType<typeof make> => make([[LONG, first], ["晨光照在橋上", first, size], [second, first, size], [LONG, first]]);
    const made = await poem(11);
    expect(classOf(made, "晨光照在橋上")).toBe("m-left-2em indent-0 m-top-1em");
    expect(classOf(made, "鐘聲在遠處")).toBe("m-left-2em indent-0 m-bottom-1em");
    // Talk in the letters of the text and one line by itself are none.
    expect(classOf(await poem(10), "晨光照在橋上") ?? "").not.toContain("m-left");
    expect(classOf(await make([[LONG, first], ["晨光照在橋上", first, 11], [LONG, first]]), "晨光照在橋上") ?? "").not.toContain("m-left");
  });

  it("sets in a line of a poem by the spaces it begins with, in a paragraph of its own or not", async () => {
    const verse = 'LeftIndent="20"';
    const made = await make([[LONG], ["晨光照在橋上", verse], ["\u2003鐘聲在遠處", verse], ["\u2003細雨\u2028\u2003\u2003落在河邊", verse], [LONG]]);
    expect(classOf(made, "晨光照在橋上")).toContain("m-left-010per");
    expect(classOf(made, "鐘聲在遠處")).toContain("m-left-015per");
    expect(made.html).toMatch(/m-left-015per[^>]*>細雨<br\/>\u3000落在河邊/);
  });

  it("aligns a short line that print has at the end of its frame", async () => {
    const at = (x: number, line = "牧人甲"): [number, number, string][] => [[40, 80, LONG.slice(0, 30)], [40, 100, LONG.slice(30)], [x, 120, line], [40, 140, LONG]];
    expect(classOf(await make([[LONG], ["牧人甲"], [LONG]], { print: at(330) }), "牧人甲")).toContain("align-right m-bottom-1em");
    expect(classOf(await make([[LONG], ["牧人甲"], [LONG]], { print: at(250) }), "牧人甲") ?? "").not.toContain("align-right");
  });

  it("has paragraphs as far apart as print does, however high a blank line is, and alike where they all but are", async () => {
    const names = ["甲村", "乙村", "丙村", "丁村", "戊村"].map((name) => name + LONG);
    const set = (gaps: number[]): Promise<Made> => make(names.flatMap((text, i): [string][] => (i ? [[""], [text]] : [[text]])), { print: stacked(names, 75, (i) => gaps[i - 1] ?? 0) });
    expect((await set([6, 6, 6, 6])).css).toMatch(/margin-bottom: 0\.6em/);
    const made = await set([6, 6, 10, 30]);
    expect(classOf(made, "丁村") ?? "").not.toContain("m-top");
    expect(classOf(made, "戊村")).toContain("m-top-3em");
  });

  it("leaves the items of a list right under each other as they are, though others set alike are apart", async () => {
    const [items, others] = [["甲項", "乙項", "丙項"], ["丁村", "戊村", "己村", "庚村", "辛村"]].map((names) => names.map((name) => name + LONG)) as [string[], string[]];
    const print = stacked([...others, ...items], 55, (i) => (i && i <= others.length ? 6 : 0));
    const made = await make([...others, ...items].map((text): [string] => [text]), { print });
    expect(made.css).toMatch(/margin-bottom: 0\.6em/);
    for (const name of ["甲項", "乙項"]) expect(classOf(made, name)).toContain("m-bottom-0");
  });

  it("keeps two paragraphs apart where a page ends between them, but not in the midst of a sentence", async () => {
    const names = ["甲村", "乙村", "丙村", "丁村", "戊村", "己村"];
    const built = async (end: string): Promise<string | undefined> => {
      const said = names.map((name) => name + LONG.slice(0, -1) + (name === "丙村" ? end : "。"));
      const story = said.map((text, i) => (i % 3 ? para("") : "") + para(text)).join("");
      const at = (i: number): [number, number, string][] => [[40, 80 + (i % 3) * 45, said[i]!.slice(0, 30)], [40, 95 + (i % 3) * 45, said[i]!.slice(30)]];
      const pdf = fakePdf([[0, 1, 2].flatMap(at), [3, 4, 5].flatMap(at)]);
      const items = [0, 1].map((page) => ({ page, id: `f${page}`, previous: page ? "f0" : "n", next: page ? "n" : "f1", box: FRAME, story: "body" }));
      const read = await readIdml({ idml: await makeIdml({ pages: 2, stories: { body: story }, items }), pdf });
      return settingOf(read, "丙村");
    };
    expect(await built("。")).not.toContain("m-bottom-0");
    expect(await built("，")).toContain("m-bottom-0");
  });

  it("measures from the line that a paragraph begins on, and not from the number raised or the large initial before it", async () => {
    const names = ["甲村", "乙村", "丙村", "丁村"].map((name) => name + LONG);
    const set = (raised: number): Promise<Made> => {
      const print = names.flatMap((text, i): [number, number, string][] => {
        const y = 60 + 30 * i + (i > 2 ? 15 : 0);
        return [...(i > 2 ? [[40, y - raised, "8"] as [number, number, string]] : []), [i > 2 ? 46 : 40, y, text.slice(0, 30)], [40, y + 15, text.slice(30)]];
      });
      return make(names.flatMap((text, i): [string][] => (i > 2 ? [[""], [`8${text}`]] : [[text]])), { print });
    };
    // Below zero it is a large initial, on the second line.
    for (const raised of [0, 6, 8, -15]) expect(classOf(await set(raised), "8 丁村")).toContain("m-top-1em50");
  });

  it("measures from the line and not from the number of a note beside it in lines that run down", async () => {
    const names = ["甲村", "乙村", "丙村", "丁村"].map((name) => name + LONG.slice(0, 57));
    const gapBefore = async (mark: string): Promise<string | undefined> => {
      const said = names.map((name, i) => name + (i === 2 ? mark : ""));
      const print = said.flatMap((text, i) => [...text].map((letter, at): [number, number, string] => [340 - 30 * i - (i > 2 ? 10 : 0) - 15 * Math.floor(at / 30) - (letter === mark ? 4 : 0), 80 + 10 * (at % 30), letter]));
      const story = `<StoryPreference StoryOrientation="Vertical"/>${said.map((text, i) => (i > 2 ? para("") : "") + para(text)).join("")}`;
      const read = await readIdml({ idml: await makeIdml({ pages: 1, stories: { body: story }, items: [{ page: 0, box: FRAME, story: "body" }] }), pdf: fakePdf([print]) });
      expect(read.isVertical).toBe(true);
      return settingOf(read, "丁村");
    };
    for (const mark of ["", "8"]) expect(await gapBefore(mark)).toBe("m-top-1em");
  });

  describe("where print cannot be measured as elsewhere", () => {
    const names = ["甲村", "乙村", "丙村", "丁村", "戊村", "己村"].map((name) => name + LONG);
    const gapOf = ({ usual }: IdmlBook, name: string): number | undefined => [...usual.gaps!].find(([one]) => textOf(one).startsWith(name))?.[1];
    /** Two pages of paragraphs with a blank line between them, of 0.6 letters in print. */
    const twoPages = async (pages: [number, number, string][][], story = names.map((name, i) => (i ? para("") : "") + para(name)).join("")): Promise<IdmlBook> => {
      const items = [0, 1].map((page) => ({ page, id: `f${page}`, previous: page ? "f0" : "n", next: page ? "n" : "f1", box: FRAME, story: "body" }));
      return readIdml({ idml: await makeIdml({ pages: 2, stories: { body: story }, items }), pdf: fakePdf(pages) });
    };
    const apart = (i: number): number => (i ? 6 : 0);

    it("has a paragraph after the end of a page as far from the one before it as the others are", async () => {
      const read = await twoPages([stacked(names.slice(0, 3), 80, apart), stacked(names.slice(3), 80, apart)]);
      expect(gapOf(read, "丁村")).toBeCloseTo(0.6);
    });

    it("measures from the end of a paragraph that goes on over the page", async () => {
      const [last] = names.slice(2);
      const story = names.map((name, i) => (i && i !== 3 ? para("") : "") + para(name)).join("");
      const read = await twoPages([[...stacked(names.slice(0, 2), 80, apart), [40, 146, last!.slice(0, 30)], [40, 161, last!.slice(30, 60)]], [[40, 80, last!.slice(60)], ...stacked(names.slice(3), 95, apart)]], story);
      expect(gapOf(read, "丁村")).toBeCloseTo(0);
    });

    it("measures a paragraph of one line by the lines of its style", async () => {
      const texts = [...names.slice(0, 4), "己村有人。", "庚村無人。"];
      const print = stacked(texts, 80, apart).filter(([, , text]) => text).map(([x, y, text]): [number, number, string] => [x, y - (text === "庚村無人。" ? 15 : 0), text]);
      const { read } = await make(texts.map((text): [string] => [text]), { print });
      for (const name of ["乙村", "己村", "庚村"]) expect(gapOf(read, name)).toBeCloseTo(0.6);
    });

    it("takes the space the file has before one of a line, which may be set closer than its style is", async () => {
      const spaced = 'SpaceAfter="5"';
      const print: [number, number, string][] = [...stacked(names.slice(0, 3), 80, apart), [40, 200, "己村有人。"], [40, 215, "庚村無人。"]];
      const { read } = await make([...names.slice(0, 3).map((name): [string] => [name]), ["己村有人。", spaced], ["庚村無人。"]], { print });
      expect(gapOf(read, "庚村")).toBeUndefined();
    });

    it("goes by most paragraphs of the text, whatever the first has before it", async () => {
      const { read } = await make(names.flatMap((name, i): [string, string?][] => (i ? [[""], [name]] : [[name, 'SpaceBefore="20"']])), { print: stacked(names, 80, apart) });
      expect(read.usual.gap).toBeCloseTo(0.6);
    });

    it("takes no picture between two paragraphs for space", async () => {
      const { read } = await make(names.map((name): [string] => [name]), { print: stacked(names, 80, (i) => (i === 3 ? 50 : 0)) });
      expect(gapOf(read, "丙村")).toBeCloseTo(0);
      expect(gapOf(read, "丁村")).toBeUndefined();
    });
  });

  it("tells the text from a list of sources in English, which has more letters but is less to read", async () => {
    const source = "Smithson, Alexandra. Understanding Mountains. ";
    const made = await make([[LONG], [LONG], [source.repeat(8), "", 8]]);
    expect(made.read.usual.size).toBe(10);
    expect(made.html).toContain('class="font-0em80"');
  });

  it("leaves room between scenes, unless a sign is chosen for it", async () => {
    const paras: Parameters<typeof make>[0] = [[LONG], [LONG], ["翌日清晨", 'SpaceBefore="34"'], [LONG]];
    expect(classOf(await make(paras), "翌日清晨")).toMatch(/m-top-/);
    // What every paragraph has is no scene.
    const all = await make(paras.map(([text]) => [text, 'SpaceBefore="34"']));
    expect(classOf(all, "翌日清晨") ?? "").not.toMatch(/m-top-/);
    const blank: Parameters<typeof make>[0] = [[LONG], [""], ["翌日清晨"], [LONG]];
    const kept = await make(blank);
    expect(classOf(kept, "翌日清晨")).toMatch(/m-top-/);
    expect(codes(kept)).toContain("blank-lines-kept");
    const chosen = await make(blank, { options: { sceneBreaks: [kept.read.infos.findIndex(({ text }) => text === "翌日清晨")] } });
    expect(chosen.html).toContain("＊\u3000＊\u3000＊");
    expect(classOf(chosen, "翌日清晨") ?? "").not.toMatch(/m-top-/);
  });

  it("puts what has a line beside it in a quotation, and only once for several", async () => {
    const ruled = 'ParagraphBorderOn="true" ParagraphBorderLeftLineWeight="2" LeftIndent="10"';
    const made = await make([[LONG], ["山谷的早晨", ruled], ["鐘聲", ruled], [LONG]]);
    expect(made.html.match(/<div class="box box-left/g)).toHaveLength(1);
    expect(made.html).toMatch(/<div class="box box-left long-box">\s*<p[^>]*>山谷的早晨<\/p>\s*<p[^>]*>鐘聲<\/p>\s*<\/div>/);
  });

  it("sets first lines as print has them, whatever the file says", async () => {
    const lines = [LONG.slice(0, 28), LONG.slice(28, 58), LONG.slice(58)];
    const print = [0, 1, 2].flatMap((n) => lines.map((line, i): [number, number, string] => [i ? 40 : 60, 80 + n * 100 + i * 20, line]));
    expect((await make([[LONG], [LONG], [LONG]], { print })).css).not.toMatch(/text-indent: 0;\s*\}\s*$/);
    const flush = print.map(([, y, line]): [number, number, string] => [40, y, line]);
    expect((await make([[LONG], [LONG], [LONG]], { print: flush })).css).toMatch(/div > p \{ text-indent: 0;/);
  });

  it("parts a name from what is said by a wide space where print has a tab", async () => {
    const made = await make([[LONG], ["<Content>牧人\t</Content><Content>早晨好。</Content>"], [LONG]], { print: [[40, 80, LONG], [40, 120, "牧人"], [100, 120, "早晨好。"], [40, 200, LONG]] });
    expect(made.html).toContain("牧人\u3000早晨好。");
  });
});

describe("what print has and the EPUB does not", () => {
  const unkept = ({ report }: Made): string | undefined => report.find(({ code }) => code === "format-not-kept")?.detail;
  it("is not told of where it only adorns, as a ground under the title of a chapter", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/h" Name="Heading 1"/>`;
    const stories = { t: para("山谷", { style: "h", size: 20 }) + para("牧人甲在黃昏的木橋旁邊寫下這些故事，獻給遠方的朋友。"), b: para(LONG) };
    const items: ItemSpec[] = [{ page: 0, box: [40, 60, 360, 200], story: "t" }, { page: 0, box: [40, 260, 360, 540], story: "b" }, { page: 0, box: [30, 50, 370, 210], drawn: 'FillColor="Color/grey"' }];
    const pdf = fakePdf([[[40, 80, "山谷"], [40, 120, "牧人甲在黃昏的木橋旁邊寫下這些故事，獻給遠方的朋友。"], [40, 280, LONG]]]);
    const read = await readIdml({ idml: await makeIdml({ pages: 1, styles, stories, items }), pdf });
    const { report } = await buildIdmlWith({ book: read, pdf, meta }, await nodeImageProcessor());
    expect(unkept({ report } as Made)).toBeUndefined();
  });

  it("tells shaded paragraphs and coloured words", async () => {
    const made = await make([[LONG], ["山谷", 'ParagraphShadingOn="true"'], ["鐘聲", 'FillColor="Color/C=0 M=90 Y=100 K=0"'], [LONG]]);
    expect(unkept(made)).toMatch(/段落底色：PDF 第 1 頁\n有顏色的文字/);
    const rows = await make([[LONG], ["村口的木橋\t三座\t木"], ["黃昏的鐘聲\t四次\t銅"], ["清晨的細雨\t五場\t水"], [LONG], ["谷中的晨光\t一道\t光"], [LONG]]);
    expect(unkept(rows)).toBe("表格或分欄的文字（欄與欄之間只有空格）：PDF 第 1 頁");
    // Words with what they mean are a list of pairs, and two rows no table.
    expect(unkept(await make([[LONG], ["村口的木橋\t三座"], ["黃昏的鐘聲\t四次"], ["清晨的細雨\t五場"], [LONG]]))).toBeUndefined();
    expect(unkept(await make([[LONG], ["村口的木橋\t三座\t木"], ["黃昏的鐘聲\t四次\t銅"], [LONG]]))).toBeUndefined();
    expect(["Color/Black", "Color/Paper", "Color/C=0 M=0 Y=0 K=50", "Color/R=9 G=9 B=9", "Swatch/None", ""].map(isColour)).toEqual(Array(6).fill(false));
    expect(["Color/C=0 M=90 Y=100 K=0", "Color/R=9 G=200 B=9"].map(isColour)).toEqual([true, true]);
  });
});

describe("words that adorn the printed contents", () => {
  it("are left out with it and told of, but not a remark in its own frame", async () => {
    const lines = ["目錄", "山谷 3", "鐘聲 9", "細雨 12"];
    const stories = { list: lines.map((line) => para(line)).join(""), adorn: para("in between", { size: 18 }), body: para(LONG) };
    const items: ItemSpec[] = [{ page: 0, box: [40, 60, 360, 300], story: "list" }, { page: 0, box: [40, 400, 360, 440], story: "adorn" }, { page: 1, box: FRAME, story: "body" }];
    const pdf = fakePdf([[...lines.map((line, i): [number, number, string] => [40, 80 + i * 30, line]), [40, 410, "in between"]], [[40, 80, LONG]]]);
    const read = await readIdml({ idml: await makeIdml({ pages: 2, stories, items }), pdf });
    expect(read.contents.size).toBe(5);
    expect(read.report.find(({ code }) => code === "contents-words-dropped")).toMatchObject({ detail: "in between", pages: [1] });
  });

  it("names a chapter by both lines of its entry", async () => {
    const contents = ["目錄", "<Content>第一章山谷\u2028細雨的早晨 3</Content>", "<Content>第二章鐘聲\u2028木橋的黃昏 9</Content>"].map((line) => para(line)).join("");
    const title = (text: string): string => para(text, { size: 20, style: "body" });
    const body = title("第一章山谷") + title("細雨的早晨") + para(LONG) + title("第二章鐘聲") + title("木橋的黃昏") + para(LONG);
    const pdf = fakePdf([[[40, 80, "目錄"], [40, 100, "第一章山谷"], [40, 120, "細雨的早晨 3"], [40, 140, "第二章鐘聲"], [40, 160, "木橋的黃昏 9"]], [[40, 80, "第一章山谷"], [40, 110, "細雨的早晨"], [40, 140, LONG], [40, 200, "第二章鐘聲"], [40, 230, "木橋的黃昏"], [40, 260, LONG]]]);
    const read = await readIdml({ idml: await makeIdml({ pages: 2, stories: { contents, body }, items: [{ page: 0, box: FRAME, story: "contents" }, { page: 1, box: FRAME, story: "body" }] }), pdf });
    const { outline } = await buildIdmlWith({ book: read, pdf, meta }, await nodeImageProcessor());
    expect(outline).toHaveLength(2);
  });
});

describe("numbers and signs InDesign draws, elsewhere than in lists", () => {
  const read = async (stories: Record<string, string>, items: ItemSpec[], print: [number, number, string][][], more: { styles?: string; map?: string } = {}): Promise<{ read: IdmlBook; html: string; report: ReportItem[]; titles: string[] }> => {
    const pdf = fakePdf(print);
    const book = await readIdml({ idml: await makeIdml({ pages: print.length, stories, items, ...more }), pdf });
    const { epub, report, outline } = await buildIdmlWith({ book, pdf, meta }, await nodeImageProcessor());
    const zip = await JSZip.loadAsync(epub);
    const pages = await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).map((one) => zip.file(one)!.async("string")));
    return { read: book, html: pages.join("").replace(/\s*\n\s*/g, ""), report, titles: outline.map(({ title }) => title) };
  };
  const failed = ({ report }: { report: ReportItem[] }): boolean => report.some(({ code }) => code === "conservation-failed");

  it.each(["^#.^t", "(^#)^t", "^#^t"])("are not set again before a note, as %s", async (expression) => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/n" Name="n" ${number(`NumberingExpression="${expression}"`)}/>`;
    const noted = `${LONG}</Content><Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/n"><CharacterStyleRange><Content>山谷在北方的盡頭。</Content></CharacterStyleRange></ParagraphStyleRange></Footnote><Content>`;
    const made = await read({ body: para(`<Content>${noted}${LONG}</Content>`) }, [{ page: 0, box: FRAME, story: "body" }], [[[40, 80, LONG], [40, 120, LONG], [40, 500, "1.山谷在北方的盡頭。"]]], { styles });
    expect(failed(made)).toBe(false);
    expect(made.html).toMatch(/山谷在北方的盡頭/);
    expect(made.html).not.toMatch(/1[.)]?\s*(?:<\/span>)?山谷在北方/);
  });

  it("do not keep a title from being the one the list of contents has", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/h" Name="h" ${number()}/>`;
    const names = ["山谷", "木橋", "鐘聲"];
    const stories = Object.fromEntries([["toc", para("目錄") + names.map((name, i) => para(`${name}\t${i + 2}`)).join("")], ...names.map((name, i) => [`c${i}`, para(name, { style: "h", size: 11 }) + para(LONG)])]) as Record<string, string>;
    const items = ["toc", "c0", "c1", "c2"].map((story, page): ItemSpec => ({ page, box: FRAME, story }));
    const made = await read(stories, items, [[[40, 80, "目錄"], ...names.map((name, i): [number, number, string] => [40, 100 + 20 * i, `${name}${i + 2}`])], ...names.map((name): [number, number, string][] => [[40, 80, `1.${name}`], [40, 120, LONG]])], { styles });
    expect(made.titles.join()).toMatch(/山谷.*木橋.*鐘聲/);
    expect(failed(made)).toBe(false);
  });

  it("count on from story to story as print has them", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/n" Name="n" ${number('AppliedNumberingList="NumberingList/a"')}/>`;
    const own = (text: string): string => para(LONG) + para(text, { style: "n" });
    const made = await read({ z: own("鐘聲響起的黃昏"), a: own("木橋旁邊的早晨") }, [{ page: 1, box: FRAME, story: "z" }, { page: 0, box: FRAME, story: "a" }],
      [[[40, 80, LONG], [40, 120, "1.木橋旁邊的早晨"]], [[40, 80, LONG], [40, 120, "2.鐘聲響起的黃昏"]]], { styles, map: '<NumberingList Self="NumberingList/a" ContinueNumbersAcrossStories="true"/>' });
    expect(made.read.paragraphs.flatMap(({ number: own }) => own ?? [])).toEqual(["1.", "2."]);
    expect(made.report.find(({ code }) => code === "auto-numbers")?.level).toBe("green");
  });

  it("are taken off a note that begins with a break", async () => {
    const noted = `<Content>${LONG}</Content><Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange><Content>\u20281. 山谷在北方的盡頭。</Content></CharacterStyleRange></ParagraphStyleRange></Footnote><Content>${LONG}</Content>`;
    const made = await read({ body: para(noted) }, [{ page: 0, box: FRAME, story: "body" }], [[[40, 80, LONG], [40, 120, LONG], [40, 500, "1.山谷在北方的盡頭。"]]]);
    expect(made.html).toContain("山谷在北方的盡頭");
    expect(failed(made)).toBe(false);
  });

  it("are not needed to tell of a hidden variable", async () => {
    const hidden = `<Content>${LONG}</Content><HiddenText><ParagraphStyleRange><CharacterStyleRange><TextVariableInstance ResultText="舊稿第三版"/></CharacterStyleRange></ParagraphStyleRange></HiddenText>`;
    expect(failed(await read({ body: para(hidden) }, [{ page: 0, box: FRAME, story: "body" }], [[[40, 80, LONG]]]))).toBe(false);
  });

  it("count on through a table, in the order print has the stories", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/n" Name="n" ${number('AppliedNumberingList="NumberingList/a"')}/>`;
    const cell = (at: string, text: string): string => `<Cell Name="${at}"><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/n"><CharacterStyleRange><Content>${text}</Content></CharacterStyleRange></ParagraphStyleRange></Cell>`;
    const z = para(LONG) + para(`<Table>${cell("0:0", "細雨")}${cell("0:1", "晨光")}</Table>`) + para("鐘聲響起的黃昏", { style: "n" });
    const made = await read({ z, a: para(LONG) + para("木橋旁邊的早晨", { style: "n" }) }, [{ page: 1, box: FRAME, story: "z" }, { page: 0, box: FRAME, story: "a" }],
      [[[40, 80, LONG], [40, 120, "1.木橋旁邊的早晨"]], [[40, 80, LONG], [40, 120, "2.細雨"], [40, 140, "3.晨光"], [40, 160, "4.鐘聲響起的黃昏"]]], { styles, map: '<NumberingList Self="NumberingList/a" ContinueNumbersAcrossStories="true"/>' });
    expect(made.html.replace(/<[^>]*>/g, "")).toMatch(/2\.\s*細雨.*3\.\s*晨光/);
    expect(made.read.paragraphs.find(({ inlines }) => JSON.stringify(inlines).includes("鐘聲響起"))?.number).toBe("4.");
    expect(failed(made)).toBe(false);
  });

  it("are not borne out by the end of a longer number", async () => {
    const made = await make([[LONG], ["山谷的早晨", number()], [LONG]], { print: [[40, 80, LONG], [40, 120, "11.山谷的早晨"], [40, 200, LONG]] });
    expect(made.report.find(({ code }) => code === "auto-numbers")?.level).toBe("yellow");
  });

  it("leave the space after a name where it is", async () => {
    const print: [number, number, string][] = [[40, 80, LONG], [40, 120, "1.牧人早晨好，鐘聲響了。"], [40, 200, LONG]];
    expect((await make([[LONG], ["牧人\t早晨好，鐘聲響了。", number()], [LONG]], { print })).html).toContain("<li>牧人\u3000早晨好");
    expect((await make([[LONG], ["牧人\t早晨好，鐘聲響了。", bullet(20, 0x2192)], [LONG]])).html).toMatch(/牧人\u3000早晨好/);
  });
});

describe("lists of several levels", () => {
  it("write each level its own way", async () => {
    const [outer, inner] = [number(), number('NumberingLevel="2" NumberingFormat="a, b, c, d..." NumberingExpression="^1.^2^t"')];
    const made = await make([[LONG], ["山谷的早晨", outer], ["木橋的黃昏", outer], ["細雨和鐘聲", inner], [LONG]]);
    expect(made.read.paragraphs.flatMap(({ number: own }) => own ?? [])).toEqual(["1.", "2.", "2.a"]);
  });

  it("go on as one after the items of the level below", async () => {
    const [outer, inner] = [number(), number('NumberingLevel="2"')];
    const made = await make([[LONG], ["甲處的山谷", outer], ["乙處的木橋", inner], ["丙處的鐘聲", outer], ["丁處的細雨", outer], [LONG]]);
    expect(made.html.match(/<ol/g)).toHaveLength(2);
  });

  it("have a plain sign where theirs is of a font of signs", async () => {
    const made = await make([[LONG], ["甲", bullet(20, 0xf0b7)], ["乙", bullet(20, 0xf0b7)], [LONG]]);
    expect(made.html).toMatch(/<ul>\s*<li>甲<\/li>/);
  });
});

describe("the colour of a title", () => {
  it.each([["71 67 0 0", "#5c58b1"], ["0 25 78 0", undefined], ["0 0 0 60", undefined]])("is kept where %s can be read on white and is no grey", async (value, expected) => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/h" Name="Heading 1" FillColor="Color/u1"/>`;
    const stories = { body: para("山谷", { style: "h", size: 20 }) + para(LONG) };
    const idml = await makeIdml({ pages: 1, styles, graphic: `<Graphic><Color Self="Color/u1" Space="CMYK" ColorValue="${value}"/></Graphic>`, stories, items: [{ page: 0, box: FRAME, story: "body" }] });
    const pdf = fakePdf([[[40, 80, "山谷"], [40, 120, LONG]]]);
    const { epub } = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta }, await nodeImageProcessor());
    const zip = await JSZip.loadAsync(epub);
    const css = (await Promise.all(Object.keys(zip.files).filter((one) => one.endsWith(".css")).map((one) => zip.file(one)!.async("string")))).join("");
    expect(/\.title-colour-1 \{ color: (#\w+); \}/.exec(css)?.[1]).toBe(expected);
    const html = await zip.file(Object.keys(zip.files).find((one) => /chapter_\d+\.xhtml$/.test(one))!)!.async("string");
    expect(html.includes('<h1 class="title-colour-1">山谷')).toBe(!!expected);
  });
});

describe("the colours of a title of two parts", () => {
  it("are each its own", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/a" Name="a" FillColor="Color/u1"/><ParagraphStyle Self="ParagraphStyle/b" Name="b"/>`;
    const stories = { body: para("第一章", { style: "a", size: 20 }) + para("山谷", { style: "b", size: 20 }) + para(LONG) };
    const graphic = `<Graphic><Color Self="Color/u1" Space="CMYK" ColorValue="71 67 0 0"/></Graphic>`;
    const pdf = fakePdf([[[40, 80, "第一章"], [40, 110, "山谷"], [40, 160, LONG]]]);
    const read = await readIdml({ idml: await makeIdml({ pages: 1, styles, graphic, stories, items: [{ page: 0, box: FRAME, story: "body" }] }), pdf });
    const { epub } = await buildIdmlWith({ book: read, pdf, meta, structure: [{ index: 0, role: "h1" }, { index: 1, role: "h1" }] }, await nodeImageProcessor());
    const zip = await JSZip.loadAsync(epub);
    const html = (await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).map((one) => zip.file(one)!.async("string")))).join("");
    expect(html).toMatch(/<h1><span class="title-colour-1">第一章<\/span>[^<]*山谷<\/h1>/);
  });
});

describe("a note in the margin", () => {
  it("is told of where it has no number, but not a label of a picture", async () => {
    const told = async (text: string): Promise<string | undefined> => {
      const items = [0, 1, 2].map((page): ItemSpec => ({ page, box: [40, 60, 280, 540], story: "body", id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 2 ? `f${page + 1}` : "n" }));
      const idml = await makeIdml({ pages: 3, stories: { body: para(LONG) + para(LONG) + para(LONG), side: para(text, { size: 7 }) }, items: [...items, { page: 1, box: [300, 200, 380, 260], story: "side" }] });
      const pdf = fakePdf([[[40, 80, LONG]], [[40, 80, LONG], [300, 210, text]], [[40, 80, LONG]]]);
      return (await readIdml({ idml, pdf })).report.find(({ code }) => code === "margin-notes")?.detail;
    };
    expect(await told("山谷在村子的北面。")).toBe("PDF 第 2 頁：山谷在村子的北面。");
    expect(await told("圖一　山谷")).toBeUndefined();
    expect(await told("圖書館在村子的北面。")).toBeDefined();
  });

  it("is told of once the book is built, but not where it went into a picture", async () => {
    const text = "山谷在村子的北面。";
    // Only a story over several frames is the running text, beside which a margin is.
    const items = [0, 1, 2].map((page): ItemSpec => ({ page, box: [40, 60, 280, 540], story: "body", id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < 2 ? `f${page + 1}` : "n" })).concat({ page: 1, box: [300, 200, 380, 260], story: "side" });
    const pdf = fakePdf([[[40, 80, LONG]], [[40, 80, LONG], [300, 210, text]], [[40, 80, LONG]]]);
    const read = await readIdml({ idml: await makeIdml({ pages: 3, stories: { body: para(LONG) + para(LONG) + para(LONG), side: para(text, { size: 7 }) }, items }), pdf });
    const { report } = await buildIdmlWith({ book: read, pdf, meta }, await nodeImageProcessor());
    expect(report.filter(({ code }) => code === "margin-notes")).toMatchObject([{ pages: [2], detail: `PDF 第 2 頁：${text}` }]);
    const at = read.paragraphs.findIndex(({ story }) => story === "side");
    expect(marginItems(read, read.contents, () => 2)).toHaveLength(1);
    expect(marginItems(read, read.contents, () => 2, new Set([at]))).toEqual([]);
  });
});

describe("what is set in by other means", () => {
  it("hangs from the sign for it, as far as print has it", async () => {
    const text = "＊編按：" + LONG;
    const made = await make([[LONG], [`<Content>＊編按：<?ACE 7?></Content><Content>${LONG}</Content>`], [LONG]], { print: [[40, 80, LONG], [40, 200, text.slice(0, 30)], [60, 216, text.slice(30)], [40, 400, LONG]] });
    expect(classOf(made, "＊編按")).toContain("h-indent-2em");
    // One of a line has no second to measure by.
    const short = await make([[LONG], ["<Content>紅色類　<?ACE 7?></Content><Content>木橋和鐘聲</Content>"], [LONG]], { print: [[40, 80, LONG], [40, 200, "紅色類　木橋和鐘聲"], [40, 400, LONG]] });
    expect(classOf(short, "紅色類")).toContain("h-indent-3em");
  });

  it("is so as a whole where it is of one line, but only its first line where it goes on", async () => {
    const [one, more] = ["木橋和鐘聲", LONG];
    const made = await make([[LONG], [one, 'FirstLineIndent="33"'], [more, 'FirstLineIndent="33"'], [LONG]], { print: [[40, 80, LONG], [73, 120, one], [73, 160, more.slice(0, 20)], [40, 176, more.slice(20)], [40, 300, LONG]] });
    expect(classOf(made, one)).toMatch(/m-left-\d+per indent-0/);
    expect(classOf(made, more) ?? "").not.toContain("m-left");
  });
});

/** The text of each box of an EPUB. */
async function boxes(epub: Uint8Array): Promise<string[]> {
  const zip = await JSZip.loadAsync(epub);
  const pages = await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).sort().map((one) => zip.file(one)!.async("string")));
  return pages.flatMap((page) => [...page.matchAll(/<div class="box[^"]*">([^]*?)<\/div>/g)].map(([, inner]) => inner!.replace(/<[^>]*>/g, "").replace(/\s+/g, "")));
}

describe("boxes print draws around text", () => {
  const ground = 'FillColor="Color/grey"';
  const line = 'StrokeColor="Color/Black" StrokeWeight="1"';
  /** Paragraphs, each on its page, and what is drawn there. */
  const boxed = async (paras: [page: number, y: number, text: string, story?: string][], drawn: ItemSpec[], pages = 5): Promise<{ boxes: string[]; report: ReportItem[] }> => {
    const own = new Map<string, [number, number, string][]>();
    for (const [page, y, text, story = `s${page}`] of paras) own.set(story, [...(own.get(story) ?? []), [page, y, text]]);
    const stories = Object.fromEntries([...own].map(([story, texts]) => [story, texts.map(([, , text]) => para(text)).join("")]));
    const items = [...own].map(([story, texts]): ItemSpec => ({ page: texts[0]![0], box: [40, texts[0]![1] - 12, 360, texts.at(-1)![1] + 30], story }));
    const pdf = fakePdf(Array.from({ length: pages }, (_, at) => paras.filter(([page]) => page === at).map(([, y, text]): [number, number, string] => [40, y, text])));
    const book = await readIdml({ idml: await makeIdml({ pages, stories, items: [...items, ...drawn] }), pdf });
    const { epub, report } = await buildIdmlWith({ book, pdf, meta }, await nodeImageProcessor());
    return { boxes: await boxes(epub), report };
  };
  const [A, B, C, D] = ["山谷的早晨十分安靜，只有牧人和羊群經過木橋。", "黃昏的鐘聲由遠處傳來，孩子坐在樹下聽故事。", "細雨落在村口的老橋上，沒有人急着趕路回家。", "晨光照進窗內，老人把舊信逐封放回木盒裏面。"] as const;

  it("go on over the page, and end where the ground does", async () => {
    const made = await boxed([[0, 100, A, "a"], [0, 300, B, "b"], [1, 100, C, "c"], [1, 300, D, "d"]], [{ page: 0, box: [30, 250, 370, 560], drawn: ground }, { page: 1, box: [30, 80, 370, 260], drawn: ground }]);
    // They are not alike, so each is one of its own.
    expect(made.boxes).toEqual([B, C]);
    const alike = await boxed([[0, 100, A, "a"], [1, 100, B, "b"], [2, 100, C, "c"], [3, 100, D, "d"]], [1, 2].map((page) => ({ page, box: [30, 80, 370, 560], drawn: ground })), 8);
    expect(alike.boxes).toEqual([B + C]);
    expect(alike.report.map(({ code }) => code)).not.toContain("format-not-kept");
  });

  it("are between two lines, but not between those that part the entries of a list", async () => {
    const at = (...ys: number[]): ItemSpec[] => ys.map((y) => ({ page: 0, box: [40, y, 360, y], drawn: line, isLine: true }));
    expect((await boxed([[0, 100, A, "a"], [0, 300, B, "b"], [1, 100, C]], at(270, 350))).boxes).toEqual([B]);
    expect((await boxed([[0, 240, A, "a"], [0, 300, B, "b"], [1, 100, C]], at(275, 350))).boxes).toEqual([]);
    expect((await boxed([[0, 100, A, "a"], [0, 300, B, "b"], [1, 100, C]], at(200, 270, 350))).boxes).toEqual([]);
  });

  it("are none where the ground is of the paper's colour, or on every page", async () => {
    const paras: [number, number, string][] = [A, B, C, D, A].map((text, page) => [page, 100, text]);
    const on = (page: number, colour: string): ItemSpec => ({ page, box: [30, 80, 370, 560], drawn: `FillColor="${colour}"` });
    expect((await boxed(paras, [on(1, "Color/Paper")])).boxes).toEqual([]);
    expect((await boxed(paras, [0, 1, 2, 3, 4].map((page) => on(page, "Color/grey")))).boxes).toEqual([]);
    expect((await boxed(paras, [on(1, "Color/grey")])).boxes).toEqual([B]);
  });

  it("are none where the whole page has a ground", async () => {
    expect((await boxed([[0, 100, A], [1, 100, B]], [{ page: 0, box: [0, 0, 400, 600], drawn: ground }])).boxes).toEqual([]);
  });
});

describe("what surrounds a paragraph", () => {
  it("is no box where every page has the same two lines", async () => {
    const lines = (page: number): ItemSpec[] => [50, 550].map((y) => ({ page, box: [40, y, 360, y], drawn: 'StrokeColor="Color/Black" StrokeWeight="1"', isLine: true }));
    const pages = ["a", "b", "c"];
    const pdf = fakePdf(pages.map(() => [[40, 80, LONG]]));
    const book = await readIdml({ idml: await makeIdml({ pages: 3, stories: Object.fromEntries(pages.map((one) => [one, para(LONG)])), items: pages.flatMap((story, page) => [{ page, box: FRAME, story }, ...lines(page)]) }), pdf });
    const { report } = await buildIdmlWith({ book, pdf, meta }, await nodeImageProcessor());
    expect(report.map(({ code }) => code)).not.toContain("format-not-kept");
  });

  it("has a line beside it though it is not set in", async () => {
    const made = await make([[LONG], ["山谷的早晨", 'ParagraphBorderOn="true" ParagraphBorderLeftLineWeight="2"'], [LONG]]);
    expect(made.html).toMatch(/<div class="box box-left">\s*<p[^>]*>山谷的早晨<\/p>\s*<\/div>/);
  });

  it("has the space of a blank line before a list, and is told of where there is none", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/b" Name="b" ${bullet(0)}/>`;
    const body = para(LONG).repeat(12) + para("") + para("甲", { style: "b" }) + para("乙", { style: "b" }) + para("") + para("丙", { style: "b" }) + para(LONG).repeat(12);
    const pdf = fakePdf([[...Array<string>(12).fill(LONG), "甲", "乙", "丙", ...Array<string>(12).fill(LONG)].map((text, i): [number, number, string] => [40, 80 + i * 16, text])]);
    const book = await readIdml({ idml: await makeIdml({ pages: 1, styles, stories: { body }, items: [{ page: 0, box: FRAME, story: "body" }] }), pdf });
    const { report } = await buildIdmlWith({ book, pdf, meta }, await nodeImageProcessor());
    expect(report.find(({ code }) => code === "blank-lines-kept")?.message).toContain("1 處");
    expect(report.find(({ code }) => code === "blank-lines-dropped")).toMatchObject({ level: "yellow" });
  });

  it("is a box where the frame of the text has a ground of its own", async () => {
    const pdf = fakePdf([[[40, 80, LONG]], [[40, 80, LONG]], [[40, 80, LONG]]]);
    const box = await readIdml({ idml: await makeIdml({ pages: 3, stories: { a: para(LONG), b: para(LONG), c: para(LONG) }, items: ["a", "b", "c"].map((story, page) => ({ page, box: FRAME, story, ...(page === 1 && { drawn: 'FillColor="Color/C=0 M=20 Y=0 K=0"' }) })) }), pdf });
    const { epub, report } = await buildIdmlWith({ book: box, pdf, meta }, await nodeImageProcessor());
    expect(report.map(({ code }) => code)).not.toContain("format-not-kept");
    expect(await boxes(epub)).toEqual([LONG]);
  });

  it.each([["0 0 0 0", []], ["0 20 0 0", [LONG]]])("is one on a ground in an ink without a name, unless that is none: %s", async (value, expected) => {
    const pdf = fakePdf([[[40, 80, LONG]], [[40, 80, LONG]], [[40, 80, LONG]]]);
    const graphic = `<Graphic><Color Self="Color/u101" Name="" Space="CMYK" ColorValue="${value}"/></Graphic>`;
    const book = await readIdml({ idml: await makeIdml({ pages: 3, graphic, stories: { a: para(LONG), b: para(LONG), c: para(LONG) }, items: ["a", "b", "c"].map((story, page) => ({ page, box: FRAME, story, ...(page === 1 && { drawn: 'FillColor="Color/u101"' }) })) }), pdf });
    expect(await boxes((await buildIdmlWith({ book, pdf, meta }, await nodeImageProcessor())).epub)).toEqual(expected);
  });

  it("is a box in a book of one page too", async () => {
    const made = await make([[LONG]], { items: [{ page: 0, box: [30, 50, 370, 550], drawn: 'FillColor="Color/C=0 M=20 Y=0 K=0"' }] });
    expect(made.html).toMatch(/<div class="box"><p[^>]*>/);
  });

  it("is none where it has none of its colour, which is white", async () => {
    const boxed = async (tint: number) => (await make([[LONG]], { items: [{ page: 0, box: [30, 50, 370, 550], drawn: `FillColor="Color/Black" FillTint="${tint}"` }] })).html.includes('<div class="box');
    expect(await Promise.all([20, 0].map(boxed))).toEqual([true, false]);
  });

  it("is told of for words of another colour where the text has one of its own", async () => {
    const [blue, red] = ['FillColor="Color/C=100 M=50 Y=0 K=0"', 'FillColor="Color/C=0 M=100 Y=100 K=0"'];
    const detail = (await make([[LONG, blue], [LONG, blue], ["山谷的早晨", red], [LONG, blue]])).report.find(({ code }) => code === "format-not-kept")?.detail;
    expect(detail).toContain("有顏色的文字");
    expect(detail).toContain("整本書正文的顏色");
  });

  it("is black where so much of it is that no other ink shows", () => {
    expect(isColour("Color/C=60 M=40 Y=40 K=100")).toBe(false);
    expect(isColour("Color/C=60 M=0 Y=40 K=20")).toBe(true);
  });
});
