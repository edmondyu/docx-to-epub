import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml, type IdmlBook } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const REST = "黃昏時分，遠處傳來悠長的鐘聲。";

/** A page of lines in a frame that ends at `edge`, the first paragraph broken by hand; `gap` is how wide a letter is printed. */
async function make(lines: string[], { edge = 360, size = 10, widths = {} as Record<string, number> } = {}): Promise<{ read: IdmlBook; texts: string[]; codes: string[] }> {
  const pdf = fakePdf([[
    ...lines.flatMap((line, i) => [...line].map((letter, at): [number, number, string] => [40 + [...line.slice(0, at)].reduce((sum, one) => sum + (widths[one] ?? 1), 0) * size, 80 + i * 20, letter])),
    [40, 300, REST],
  ]]);
  const spec = { pages: 1, stories: { body: para(lines.join("\u2028"), { size }) + para(REST.repeat(9), { size: 10 }) }, items: [{ page: 0, box: [40, 60, edge, 400] as [number, number, number, number], story: "body" }] };
  const read = await readIdml({ idml: await makeIdml(spec), pdf });
  const { report } = await buildIdmlWith({ book: read, pdf, meta }, await nodeImageProcessor());
  return { read, texts: read.paragraphs.map((one) => textOf(one)), codes: report.map(({ code }) => code) };
}

/** A paragraph as its file has it and as its lines are printed, on one page or over two. */
async function printed(text: string, pages: string[][], edge: number): Promise<string> {
  const pdf = fakePdf(pages.map((lines, page) => [
    ...lines.flatMap((line, i) => [...line].map((letter, at): [number, number, string] => [40 + at * 10, 80 + i * 20, letter])),
    ...(page === pages.length - 1 ? [[40, 300, REST] as [number, number, string]] : []),
  ]));
  const items = pages.map((_, page) => ({ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < pages.length - 1 ? `f${page + 1}` : "n", box: [40, 60, edge, 400] as [number, number, number, number], story: "body" }));
  const read = await readIdml({ idml: await makeIdml({ pages: pages.length, stories: { body: para(text, { size: 10 }) + para(REST.repeat(9), { size: 10 }) }, items }), pdf });
  return textOf(read.paragraphs[0]!);
}

describe("lines broken by hand", () => {
  const LINES = ["牧人趕着羊群慢慢走過村口的老木", "橋，孩子圍坐聽故事。"];

  it("are joined where only signs fill the end of the line", async () => {
    const lines = ["牧人趕着羊群慢慢走過村口的老木橋", "孩子圍坐在樹下聽老人說（故事〉），", "黃昏時分才慢慢回家去。"];
    expect(await printed(`${lines[0]}${lines[1]}\u2028${lines[2]}`, [lines], 204)).toBe(lines.join(""));
    const short = ["牧人趕着羊群慢慢走過村口的老木橋", "孩子圍坐在樹下聽，", "黃昏時分才慢慢回家去。"];
    expect(await printed(`${short[0]}${short[1]}\u2028${short[2]}`, [short], 204)).toBe(`${short[0]}${short[1]}\n${short[2]}`);
  });

  it("are joined where two of them only send the rest to the next page, and not where they leave a line blank", async () => {
    const lines = ["牧人趕着羊群慢慢走過村口的老木橋", "孩子圍坐在樹下聽老人慢慢地說故事", "黃昏時分才慢慢回家去。"];
    const text = `${lines[0]}${lines[1]}\u2028\u2028${lines[2]}`;
    expect(await printed(text, [lines.slice(0, 2), lines.slice(2)], 200)).toBe(lines.join(""));
    expect(await printed(text, [[lines[0]!, lines[1]!, "", lines[2]!]], 200)).toContain("\n");
  });

  it("are joined where the line is full, and told of", async () => {
    const { texts, codes } = await make(LINES, { edge: 192 });
    expect(texts[0]).toBe(LINES.join(""));
    expect(codes).toContain("lines-joined");
    expect(codes).not.toContain("conservation-failed");
  });

  it("stay where there is room left, a sentence ends, or the text is of another size", async () => {
    expect((await make(LINES)).texts[0]).toBe(LINES.join("\n"));
    const whole = ["牧人趕着羊群慢慢走過村口老木橋。", LINES[1]!];
    expect((await make(whole, { edge: 200 })).texts[0]).toBe(whole.join("\n"));
    expect((await make(LINES, { edge: 40 + 15 * 16, size: 16 })).texts[0]).toBe(LINES.join("\n"));
  });

  it("are joined in smaller print where the paragraph shows by itself how long a line is", async () => {
    const lines = ["牧人趕着羊群慢慢走過村口的老木", "橋，孩子圍坐在樹下聽老人說起從", "前山谷的故事。"];
    const makeSmall = async (breaks: string): Promise<string> => {
      const pdf = fakePdf([[...lines.flatMap((line, i) => [...line].map((letter, at): [number, number, string] => [60 + at * 8, 80 + i * 16, letter])), [40, 300, REST]]]);
      const text = lines[0]! + "\u2028" + lines[1]! + breaks + lines[2]!;
      const spec = { pages: 1, stories: { body: para(text, { size: 8 }) + para(REST.repeat(9), { size: 10 }) }, items: [{ page: 0, box: [40, 60, 360, 400] as [number, number, number, number], story: "body" }] };
      return textOf((await readIdml({ idml: await makeIdml(spec), pdf })).paragraphs[0]!);
    };
    expect(await makeSmall("")).toBe(lines.join(""));
    // With each line broken by hand it may be a poem.
    expect(await makeSmall("\u2028")).toBe(lines.join("\n"));
  });

  it("are joined before what a word is in another language, where the sentence goes on after it", async () => {
    expect((await make(["牧人名叫阿蘭", " （Alain）走過木橋。"])).texts[0]).toBe("牧人名叫阿蘭（Alain）走過木橋。");
    const title = ["牧人名叫阿蘭", "（Alain）"];
    expect((await make(title)).texts[0]).toBe(title.join("\n"));
  });

  it("keep words of Latin script apart where the next line begins with a space", async () => {
    const lines = ["we walked along the old", "wooden bridge near this", " village at night."];
    const pdf = fakePdf([[...lines.flatMap((line, i) => [...line].map((letter, at): [number, number, string] => [60 + at * 8, 80 + i * 16, letter])), [40, 300, REST]]]);
    const spec = { pages: 1, stories: { body: para(`${lines[0]} ${lines[1]}\u2028${lines[2]}`, { size: 8 }) + para(REST.repeat(9), { size: 10 }) }, items: [{ page: 0, box: [40, 60, 360, 400] as [number, number, number, number], story: "body" }] };
    expect(textOf((await readIdml({ idml: await makeIdml(spec), pdf })).paragraphs[0]!)).toBe("we walked along the old wooden bridge near this village at night.");
  });

  it("are told of in a text of Latin script with a break after each", async () => {
    const lines = ["the bridge over the old river", "was no longer what", "it was."];
    const { texts, codes } = await make(lines);
    expect(texts[0]).toBe(lines.join("\n"));
    expect(codes).toContain("lines-unsure");
  });

  it("are joined after words that are quoted, but not where each line is a sentence", async () => {
    const quoted = ["牧人說：「走過村口的老木橋。」", LINES[1]!];
    expect((await make(quoted, { edge: 192 })).texts[0]).toBe(quoted.join(""));
    const verse = [quoted[0]!, quoted[0]!, LINES[1]!];
    expect((await make(verse, { edge: 192 })).texts[0]).toBe(verse.join("\n"));
  });
});

describe("a tab", () => {
  const read = async (first: string, print: [number, number, string][]): Promise<IdmlBook> => {
    const spec = { pages: 1, stories: { body: para(first) + para(REST.repeat(9), { size: 10 }) }, items: [{ page: 0, box: [40, 60, 360, 400] as [number, number, number, number], story: "body" }] };
    return readIdml({ idml: await makeIdml(spec), pdf: fakePdf([[...print, [40, 300, REST]]]) });
  };

  it("that begins a line in print is a line break", async () => {
    expect(textOf((await read("走過木橋，\t聽見鐘聲。", [[40, 80, "走過木橋，"], [40, 100, "聽見鐘聲。"]])).paragraphs[0]!)).toBe("走過木橋，\n聽見鐘聲。");
    expect(textOf((await read("走過木橋，\t聽見鐘聲。", [[40, 80, "走過木橋，"], [200, 80, "聽見鐘聲。"]])).paragraphs[0]!)).toBe("走過木橋， 聽見鐘聲。");
  });

  it("before the name of an author sets it apart at the end of the line", async () => {
    const { paragraphs } = await read("山谷的鐘聲\t文／甲乙丙", [[40, 80, "山谷的鐘聲"], [280, 80, "文／甲乙丙"]]);
    expect(paragraphs.slice(0, 2).map((one) => [textOf(one), one.align])).toEqual([["山谷的鐘聲", null], ["文／甲乙丙", "align-right"]]);
    expect((await read("第一章：鐘聲\t文／甲乙丙", [[40, 80, "第一章：鐘聲"], [280, 80, "文／甲乙丙"]])).paragraphs[1]!.align).toBe("align-right");
    const facts = await read("書名：山谷\t作者：甲乙丙", [[40, 80, "書名：山谷"], [280, 80, "作者：甲乙丙"]]);
    expect(facts.paragraphs[0]!.align).toBeNull();
    expect(textOf(facts.paragraphs[0]!)).toContain("作者：甲乙丙");
  });

  it("leaves the mark of a note before it at the end of the line", async () => {
    const note = "<Footnote><ParagraphStyleRange><CharacterStyleRange><Content>橋在村口。</Content></CharacterStyleRange></ParagraphStyleRange></Footnote>";
    const { paragraphs } = await read(`<Content>走過木橋，</Content>${note}<Content>\t聽見鐘聲。</Content>`, [[40, 80, "走過木橋，"], [40, 100, "聽見鐘聲。"]]);
    expect(paragraphs[0]!.inlines.map(({ kind }) => kind)).toEqual(["text", "note", "break", "text"]);
    expect(textOf(paragraphs[0]!)).toMatch(/聽見鐘聲。$/);
    expect(textOf(paragraphs[0]!)).toContain("\n聽見");
  });
});

describe("a larger line that is no title", () => {
  it("is set bold over the text it heads, but not in a run of such lines", async () => {
    const line = (text: string, size = 10): string => para(text, { size });
    const texts: [string, number][] = [["木橋", 20], [REST.repeat(3), 10], ["渡口地圖↓", 14], [REST, 10], ["燈塔。", 14], ["漁網。", 14], [REST, 10]];
    const pdf = fakePdf([texts.map(([text], i): [number, number, string] => [40, 80 + i * 30, text])]);
    const spec = { pages: 1, stories: { body: texts.map(([text, size]) => line(text, size)).join("") }, items: [{ page: 0, box: [40, 60, 900, 400] as [number, number, number, number], story: "body" }] };
    const read = await readIdml({ idml: await makeIdml(spec), pdf });
    const { epub } = await buildIdmlWith({ book: read, pdf, meta, structure: [{ index: 0, role: "h1" }, ...[2, 4, 5].map((index) => ({ index, role: "body" as const }))] }, await nodeImageProcessor());
    const zip = await JSZip.loadAsync(epub);
    const html = (await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).map((one) => zip.file(one)!.async("string")))).join("");
    expect(html.match(/<span class="bold">[^<]*/g)).toEqual(['<span class="bold">渡口地圖↓']);
  });
});

describe("lines that end at the edge of their frame", () => {
  /** What becomes of the breaks of a paragraph, each of its lines printed letter by letter from where it is said to begin. */
  const read = async (raw: string, lines: [number, string][], { isUpright = false } = {}): Promise<string> => {
    const pdf = fakePdf([[...lines.flatMap(([x, line], i) => [...line].map((letter, at): [number, number, string] => [x + at * 10, 80 + i * 20, letter])), [40, 300, REST]]]);
    const spec = { pages: 1, stories: { body: para(raw) + para(REST.repeat(9)) }, items: [{ page: 0, box: [40, 60, 200, isUpright ? 125 : 400] as [number, number, number, number], story: "body" }] };
    let idml = await makeIdml(spec);
    if (isUpright) {
      const zip = await JSZip.loadAsync(idml);
      const path = Object.keys(zip.files).find((one) => one.startsWith("Stories/") && !zip.files[one]!.dir)!;
      zip.file(path, (await zip.file(path)!.async("string")).replace(/<Story /, '<Story StoryOrientation="Vertical" '));
      idml = await zip.generateAsync({ type: "uint8array" });
    }
    return textOf((await readIdml({ idml, pdf })).paragraphs[0]!);
  };
  const FULL = "牧人趕着羊群慢慢走過村口的老木橋";

  it("keep the blank line between them, and the rows of a list", async () => {
    expect(await read(`${FULL}\u2028\u2028孩子圍坐`, [[40, FULL], [40, ""], [40, "孩子圍坐"]])).toBe(`${FULL}\n\n孩子圍坐`);
    const rows = ["第一章晨霧籠罩山谷 12", "第二章黃昏時的鐘聲 30"];
    expect(await read(rows.join("\u2028"), rows.map((row) => [90, row]))).toBe(rows.join("\n"));
  });

  it("are found past the number of a note", async () => {
    const short = "羊群";
    const raw = `<Content>牧人趕着羊群慢慢走過村口的</Content><Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange><Content>註文</Content></CharacterStyleRange></ParagraphStyleRange></Footnote><Content>\u2028${short}\u2028孩子圍坐</Content>`;
    expect(await read(raw, [[44, "牧人趕着羊群慢慢走過村口的123"], [40, short], [40, "孩子圍坐"]])).toContain(`${short}\n孩子圍坐`);
  });

  it("keep a space between words of Latin script", async () => {
    const joined = async (first: string, second: string): Promise<string> => read(`${first}\u2028${second}`, [[196 - first.length * 10, first], [40, second]]);
    expect(await read("Baker and Smith &amp;\u2028Jones", [[44, "Baker and Smith &"], [40, "Jones"]])).toBe("Baker and Smith & Jones");
    expect(await joined("she said", "“Hello")).toBe("she said “Hello");
    expect(await read("the end –\u2028then", [[126, "the end –"], [40, "then"]])).toBe("the end – then");
    expect(await read("the well-\u2028known", [[114, "the well-"], [40, "known"]])).toBe("the well-known");
    // What follows an address may be of it or not.
    expect(await joined("www.example.com", "for details")).toBe("www.example.com\nfor details");
  });

  it("keep their breaks in a frame made to fit them", async () => {
    const lines = ["晨霧籠罩山谷", "牧人走過木橋", "孩子圍坐聽着"];
    const pdf = fakePdf([[...lines.flatMap((line, i) => [...line].map((letter, at): [number, number, string] => [40 + at * 10, 80 + i * 20, letter])), [40, 300, REST]]]);
    const items = [{ page: 0, box: [40, 60, 100, 140] as [number, number, number, number], story: "poem" }, { page: 0, box: [40, 280, 360, 400] as [number, number, number, number], story: "body" }];
    const { paragraphs } = await readIdml({ idml: await makeIdml({ pages: 1, stories: { poem: para(lines.join("\u2028")), body: para(REST.repeat(9)) }, items }), pdf });
    expect(paragraphs.map((one) => textOf(one))).toContain(lines.join("\n"));
  });

  it("go by the way their own story is set", async () => {
    // Across the frame there is no room left, but down it there is.
    expect(await read(`${FULL}\u2028孩子圍坐`, [[40, FULL], [40, "孩子圍坐"]], { isUpright: true })).toBe(`${FULL}\n孩子圍坐`);
  });
});

describe("words that link to an address", () => {
  it("are listed with it, but not an address itself", async () => {
    const text = `${REST}山谷地圖見example.com地圖`;
    const link = (id: string, inner: string): string => `<HyperlinkTextSource Self="${id}"><Content>${inner}</Content></HyperlinkTextSource>`;
    const map = ["a", "b"].map((id) => `<HyperlinkURLDestination Self="to-${id}" DestinationURL="https://example.com/${id}"/><Hyperlink Self="h-${id}" Source="${id}"><Properties><Destination type="object">to-${id}</Destination></Properties></Hyperlink>`).join("");
    const pdf = fakePdf([[[40, 80, text]]]);
    const idml = await makeIdml({ pages: 1, map, stories: { body: para(`<Content>${REST}</Content>${link("a", "山谷地圖")}<Content>見</Content>${link("b", "example.com")}${link("a", "地圖")}`) }, items: [{ page: 0, box: [40, 60, 900, 400], story: "body" }] });
    const { report } = await readIdml({ idml, pdf });
    expect(report.find(({ code }) => code === "links-on-words")).toMatchObject({ level: "yellow", detail: "PDF 第 1 頁：「山谷地圖」連到 https://example.com/a\nPDF 第 1 頁：「地圖」連到 https://example.com/a", pages: [1] });
  });
});

describe("a dash of one sign", () => {
  const lineOf = (sign: string): string => `牧人走過木橋${sign}孩子圍坐聽故事`;
  /** What becomes of the paragraphs; print has their runs as they are or as given, each of the dashes in turn as long as said. */
  const read = async (texts: string[], lengths: number[], runs = texts.map((text) => text.split(/([─—―])/).filter(Boolean))): Promise<{ texts: string[]; codes: string[] }> => {
    const left = [...lengths];
    const pdf = fakePdf([[
      ...runs.flatMap((line, i) => line.map((run, at): [number, number, string, number] => [40 + line.slice(0, at).join("").length * 10, 80 + i * 20, run, /^[─—―]$/.test(run) ? left.shift()! : run.length])),
      [40, 300, REST],
    ]]);
    const spec = { pages: 1, stories: { body: [...texts, REST.repeat(9)].map((text) => para(text)).join("") }, items: [{ page: 0, box: [40, 60, 360, 400] as [number, number, number, number], story: "body" }] };
    const book = await readIdml({ idml: await makeIdml(spec), pdf });
    const { report } = await buildIdmlWith({ book, pdf, meta }, await nodeImageProcessor());
    return { texts: book.paragraphs.slice(0, -1).map((one) => textOf(one)), codes: report.map(({ code }) => code) };
  };

  it.each(["─", "—", "―"])("is two where print draws %s two letters wide, each by its own length", async (sign) => {
    const lines = [lineOf(sign), `漁火照亮渡口${sign}燈塔守望着海灣`, `編輯 ${sign} 海鳥掠過`, `一九三七${sign}一九八九年`];
    const { texts, codes } = await read(lines, [2, 1, 1.6, 1]);
    expect(texts).toEqual([lineOf("——"), lines[1], "編輯 —— 海鳥掠過", lines[3]]);
    expect(codes).not.toContain("conservation-failed");
  });

  it("is found by its letters where the PDF has another sign for it, or draws the words out of order", async () => {
    const texts = [lineOf("—"), "國際書號 — 海鳥掠過沙灘"];
    expect((await read(texts, [2, 2], [["牧人走過木橋", "―", "孩子圍坐聽故事"], ["國號", "—", "海鳥掠過沙灘"]])).texts).toEqual([lineOf("——"), "國際書號 —— 海鳥掠過沙灘"]);
  });

  it("is two in a run of other signs where print has room beside it that the text has no space for", async () => {
    expect((await read([lineOf("―")], [], [["牧人走過木橋― 孩子圍坐聽故事"]])).texts).toEqual([lineOf("——")]);
    expect((await read([lineOf("―")], [], [[lineOf("―")]])).texts).toEqual([lineOf("―")]);
    expect((await read(["木橋 ― 孩子圍坐"], [], [["木橋 ― 孩子圍坐"]])).texts).toEqual(["木橋 ― 孩子圍坐"]);
  });

  it("is as long as its letters are far apart, and is not told from spaces set between them all", async () => {
    // Runs of seven letters set wider than high, as is the dash.
    const pdf = fakePdf([[[40, 80, "牧人走過木橋", 7.8], [118, 80, "—", 1.3], [131, 80, "孩子圍坐聽故事", 9.1], [40, 300, REST]]]);
    const spec = { pages: 1, stories: { body: para(lineOf("—")) + para(REST.repeat(9)) }, items: [{ page: 0, box: [40, 60, 360, 400] as [number, number, number, number], story: "body" }] };
    expect(textOf((await readIdml({ idml: await makeIdml(spec), pdf })).paragraphs[0]!)).toBe(lineOf("—"));
    expect((await read([lineOf("—")], [1.3], [["牧人走過木橋", "—", "孩子圍坐聽故事"]])).texts).toEqual([lineOf("——")]);
    expect((await read([lineOf("—")], [], [["牧 人 走 過 木 橋 — 孩 子 圍 坐 聽 故 事"]])).texts).toEqual([lineOf("—")]);
    expect((await read(["編輯 — 牧人趕着羊群"], [], [["編輯", "— ", "牧人趕着羊群"]])).texts).toEqual(["編輯 — 牧人趕着羊群"]);
  });

  it("goes by the most of its sign and use where it is not found in print", async () => {
    const rest = ["晨霧籠罩山谷—羊群走上了山坡", "其中之一—一位漁夫", ...["編輯 — 牧人", "3—5月", "第3—第5章", "1937年—1989年", "一九三七—一九八九年", "（一九五八—）", "Smith—Jones", "“Come!”—she"].map((text) => `海鳥，${text}`)];
    const expected = [rest[0]!.replace("—", "——"), rest[1]!.replace("—", "——"), ...rest.slice(2)];
    expect((await read([lineOf("—"), ...rest], [2], [["牧人走過木橋", "—", "孩子圍坐聽故事"]])).texts).toEqual([lineOf("——"), ...expected]);
    expect((await read([lineOf("—"), ...rest], [1], [["牧人走過木橋", "—", "孩子圍坐聽故事"]])).texts).toEqual([lineOf("—"), ...rest]);
    expect((await read(["編輯 — 牧人趕着羊群", "攝影 — 漁火照亮渡口"], [2], [["編輯", "—", "牧人趕着羊群"]])).texts).toEqual(["編輯 —— 牧人趕着羊群", "攝影 —— 漁火照亮渡口"]);
  });

  it("stays alone on its line, and a pair over two lines is one dash", async () => {
    const { texts } = await make([lineOf("—"), "—", "渡口—", "—漁火"], { widths: { "—": 2 } });
    expect(texts[0]!.split("\n").slice(1)).toEqual(["—", "渡口—", "—漁火"]);
  });

  it("of two letters is two signs that fonts have, however it is printed", async () => {
    const { texts, codes } = await read([lineOf("\u2e3a")], []);
    expect(texts).toEqual([lineOf("——")]);
    expect(codes).not.toContain("conservation-failed");
  });
});

describe("a paragraph that ends within brackets", () => {
  const read = async (one: string, other: string): Promise<string[]> => {
    const spec = { pages: 1, stories: { body: para(one) + para(other) + para(REST) }, items: [{ page: 0, box: [40, 60, 360, 400] as [number, number, number, number], story: "body" }] };
    const print = [one.replace("\u2028", ""), other, REST].map((line, i): [number, number, string] => [40, 80 + 20 * i, line]);
    return (await readIdml({ idml: await makeIdml(spec), pdf: fakePdf([print]) })).paragraphs.map((one) => textOf(one));
  };

  it("goes on in the next where they close", async () => {
    expect(await read("鐘聲比說話傳得更遠。（Bells \u2028", "are heard far away.）老人這樣說。")).toEqual(["鐘聲比說話傳得更遠。（Bells are heard far away.）老人這樣說。", REST]);
  });

  it.each([["none closes", "鐘聲（一", "老人這樣說。"], ["the next has its own", "鐘聲（一", "老人（這樣）說。"], ["it was closed", "鐘聲（一）", "老人）這樣說。"], ["the next is set in", "鐘聲（一", "　　老人）這樣說。"]])("is apart where %s", async (_, one, other) => {
    expect(await read(one, other)).toHaveLength(3);
  });
});

describe("a sentence that is cut by hand where its line is full", () => {
  const LINES = ["　　牧人趕着羊群慢慢走過村口的橋", "孩子圍坐在樹下聽老人慢慢說故事，", "黃昏時分才慢慢回家去。"];
  const read = async (story: string, lines: string[]): Promise<string[]> => {
    const print = [...lines, REST].map((line, i): [number, number, string][] => [...line].flatMap((letter, at): [number, number, string][] => (/\s/.test(letter) ? [] : [[40 + at * 10, 80 + i * 20, letter]])));
    const spec = { pages: 1, stories: { body: story + para(REST) }, items: [{ page: 0, box: [40, 60, 204, 400] as [number, number, number, number], story: "body" }] };
    return (await readIdml({ idml: await makeIdml(spec), pdf: fakePdf([print.flat()]) })).paragraphs.map((one) => textOf(one));
  };

  it("goes on in the next paragraph, which is not set in", async () => {
    expect(await read(para(LINES[0]! + LINES[1]!) + para(LINES[2]!), LINES)).toEqual([LINES.join(""), REST]);
  });

  it("ends there where the next is set in, or its last line has room", async () => {
    expect(await read(para(LINES[0]! + LINES[1]!) + para(`　　${LINES[2]}`), [LINES[0]!, LINES[1]!, `　　${LINES[2]}`])).toHaveLength(3);
    expect(await read(para(`${LINES[0]}孩子圍坐，`) + para(LINES[2]!), [LINES[0]!, "孩子圍坐，", LINES[2]!])).toHaveLength(3);
    // Or is a block set in as a whole.
    expect(await read(para(LINES[0]! + LINES[1]!) + para(LINES[2]!).replace("<ParagraphStyleRange ", '<ParagraphStyleRange LeftIndent="20" '), LINES)).toHaveLength(3);
  });

  it("has no spaces that were typed only to fill the line, and keeps those within one", async () => {
    const line = "孩子圍坐在樹下聽故事。";
    expect((await read(para(`${LINES[0]}   ${line}`), [LINES[0]!, line]))[0]).toBe(LINES[0] + line);
    const within = "孩子圍坐   在樹下聽故事。";
    expect((await read(para(LINES[0]! + within), [LINES[0]!, within]))[0]).toBe(LINES[0] + within);
    // Names in a list stay apart, whichever line they are in.
    const twice = ["孩子圍坐在樹下聽老人慢慢說", "故事"];
    expect((await read(para([LINES[0], ...twice, "黃昏   時分回家去。"].join("   ")), [LINES[0]!, ...twice, "黃昏   時分回家去。"]))[0]).toBe(`${LINES[0]}${twice.join("")}黃昏   時分回家去。`);
    const names = ["　　感謝陳大文   李小明   王小華，以及", "林溪   周山"];
    expect((await read(para(names.join("   ")), names))[0]).toBe(names.join("   "));
    // Two labels in one frame stand far apart.
    expect((await read(para(`${LINES[0]}   ${line}`), [LINES[0]!, "", "", line]))[0]).toBe(`${LINES[0]}   ${line}`);
  });
});

describe("a sentence that a new paragraph parts at the foot of a page", () => {
  // Two lines of 19.
  const WIDE = 19;
  const FULL = "牧人趕着羊群，慢慢走過村口的老木橋上又走過山谷裏的石路，一直走到湖邊的渡口旁";
  const NEXT = "孩子圍坐在樹下，聽老人說故事。";
  const LEAD = "黃昏時分，遠處傳來悠長的鐘聲。";
  /** One line above the foot of the first page and the next at the head of the second, or all on one. */
  const read = async (first: string, next: string, { width = WIDE, isOnePage = false, isLost = false, lead = LEAD, story = para(lead) + para(first) + para(next) + para(REST) } = {}) => {
    const line = (said: string, y: number): [number, number, string][] => [...said].map((letter, at) => [40 + (at % WIDE) * 10, y + Math.floor(at / WIDE) * 16, letter]);
    const pages = isOnePage ? [[...line(lead, 80), ...line(first, 100), ...line(next, 132), ...line(REST, 300)]] : [[...line(lead, 340), ...line(first, 360)], [...(isLost ? [] : line(next, 80)), ...line(REST, 300)]];
    const items = pages.map((_, page) => ({ page, id: `f${page}`, previous: page ? `f${page - 1}` : "n", next: page < pages.length - 1 ? `f${page + 1}` : "n", box: [40, 60, 42 + width * 10, 400] as [number, number, number, number], story: "body" }));
    const pdf = fakePdf(pages);
    const book = await readIdml({ idml: await makeIdml({ pages: pages.length, stories: { body: story }, items }), pdf });
    const { report } = await buildIdmlWith({ book, pdf, meta }, await nodeImageProcessor());
    return { texts: book.paragraphs.map((one) => textOf(one)), told: report.filter(({ code }) => code.startsWith("sentences-")).map(({ code, level }) => `${level} ${code}`), codes: report.map(({ code }) => code) };
  };

  it("is one again where its line is full, and told of", async () => {
    const { texts, told, codes } = await read(FULL, NEXT);
    expect(texts).toEqual([LEAD, FULL + NEXT, REST]);
    expect(told).toEqual(["green sentences-joined"]);
    expect(codes).not.toContain("conservation-failed");
    expect((await read(FULL, NEXT, { isOnePage: true })).texts).toEqual([LEAD, FULL + NEXT, REST]);
  });

  it("stays in two where the line has room", async () => {
    const { texts, told } = await read(FULL, NEXT, { width: WIDE + 6 });
    expect(texts).toHaveLength(4);
    expect(told).toEqual([]);
  });

  it("is two items where InDesign draws the sign of a list before the next", async () => {
    const item = (own: string): string => para(own).replace("<ParagraphStyleRange ", '<ParagraphStyleRange BulletsAndNumberingListType="BulletList" BulletCharacterType="UnicodeOnly" BulletCharacterValue="8226" ');
    const { texts, told } = await read(FULL, NEXT, { story: para(LEAD) + item(FULL) + item(NEXT) + para(REST) });
    expect(texts).toHaveLength(4);
    expect(told).toEqual([]);
  });

  it("is told of where print has not the rest, which leaves that in doubt", async () => {
    const { texts, told } = await read(FULL, NEXT, { isLost: true });
    expect(texts).toHaveLength(4);
    expect(told).toEqual(["yellow sentences-parted"]);
  });

  it("is of verse where it takes but a line, or is one of several", async () => {
    const line = "羊群走過木橋，慢慢走向湖邊的渡口旁邊去";
    expect((await read(line, NEXT)).texts).toHaveLength(4);
    const { texts, told } = await read(FULL, NEXT, { lead: `${LEAD.slice(0, -1)}，` });
    expect(texts).toHaveLength(4);
    expect(told).toEqual([]);
  });

  /** The lines of whoever speaks hang from a tab after the name. */
  const hung = (text: string): string => para(text).replace("<ParagraphStyleRange ", '<ParagraphStyleRange LeftIndent="30" FirstLineIndent="-30" ');
  const SPEAKER = `牧人：\t${FULL.slice(0, -4)}`;
  const spoken = (next: string) => read(SPEAKER.replace("\t", ""), next.replace("\t", ""), { story: para(LEAD) + hung(SPEAKER) + hung(next) + para(REST) });

  it("is one again where whoever speaks goes on after a tab, and not where another does", async () => {
    const { texts, told } = await spoken(`\t${NEXT}`);
    expect(texts).toHaveLength(3);
    expect(texts[1]).toContain(`${FULL.slice(-8, -4)}${NEXT}`);
    expect(told).toEqual(["green sentences-joined"]);
    expect((await spoken(`孩子：\t${NEXT}`)).texts).toHaveLength(4);
    expect((await spoken(NEXT)).texts).toHaveLength(4);
  });

  it("is one again in a note at the foot of a page, but not where its line has room", async () => {
    const made = async (width: number, ...before: string[]) => {
      const own = para(LEAD).replace("</Content>", `</Content><Footnote>${[...before, FULL, NEXT].map((one) => para(one)).join("")}</Footnote>`);
      const line = (said: string, y: number): [number, number, string][] => [...said].map((letter, at) => [40 + (at % WIDE) * 10, y + Math.floor(at / WIDE) * 16, letter]);
      const pdf = fakePdf([[...line(LEAD, 80), ...before.flatMap((one) => line(one, 268)), ...line(FULL, 300), ...line(NEXT, 332)]]);
      const book = await readIdml({ idml: await makeIdml({ pages: 1, stories: { body: own }, items: [{ page: 0, box: [40, 60, 42 + width * 10, 400], story: "body" }] }), pdf });
      return [...book.notes.values()].map((all) => all.map((one) => textOf(one)));
    };
    expect(await made(WIDE)).toEqual([[FULL + NEXT]]);
    expect(await made(WIDE + 6)).toEqual([[FULL, NEXT]]);
    // Beside a line that ends short, as of verse, it stays as it is, as in the text.
    expect(await made(WIDE, "月亮，照着湖邊")).toEqual([["月亮，照着湖邊", FULL, NEXT]]);
  });

  it.each([["the first ends", `${FULL.slice(0, -1)}。`, NEXT], ["the next is of a list", FULL, `1.${NEXT}`], ["the next has a name before it", FULL, `作者：${NEXT}`], ["neither has a sign of a sentence", FULL.replaceAll("，", "地"), NEXT]])("is none where %s", async (_, first, next) => {
    const { texts, told } = await read(first, next, { width: WIDE });
    expect(texts).toHaveLength(4);
    expect(told).toEqual([]);
  });
});
