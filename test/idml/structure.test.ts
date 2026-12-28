import { describe, expect, it } from "vitest";
import { isNamedBeside, nameAfterNumber, suggestTitles } from "../../src/idml/headings.js";
import { LINES, chapter, make, plain, type Print } from "../helpers/make-book.js";
import { para, type ItemSpec } from "../helpers/make-idml.js";

const STYLES = ["title", "sub", "name"].map((name, i) => `<ParagraphStyle Self="ParagraphStyle/${name}" Name="${name}" PointSize="${[20, 14, 18][i]}"/>`).join("");
const contents = (...lines: string[]): { story: string; print: Print } => ({ story: ["目錄", ...lines].map((line) => para(line)).join(""), print: ["目錄", ...lines].map(plain) });
/** Each chapter of the text begins with the same small title, and has its number and name in a frame of their own over it. */
const framed = (names: string[][]): Parameters<typeof make> => [
  [
    contents(...names.map((name, i) => `${i + 1} ${name.join("")} ${i + 2}`)),
    ...names.map((name, i): { story: string; print: Print } => ({
      story: para("引子", { style: "sub", size: 14 }) + para(LINES[i % 4]!),
      print: [[40, 40, String(i + 1)], ...name.map((line, n): [number, number, string] => [60 + 20 * n, 40, line]), [40, 200, "引子"], [40, 230, LINES[i % 4]!]],
    })),
  ],
  {
    styles: STYLES,
    items: names.map((_, i): ItemSpec => ({ page: i + 1, box: [40, 20, 200, 60], story: `n${i}` })),
    stories: Object.fromEntries(names.map((name, i) => [`n${i}`, para(String(i + 1), { style: "number", size: 16 }) + name.map((line) => para(line, { style: "name", size: 18 })).join("")])),
  },
];

describe("a chapter whose number and name stand in a frame over its text", () => {
  it("has them before the small title that every chapter begins with", async () => {
    const [pages, options] = framed([["山谷"], ["鐘聲"], ["細雨"]]);
    const { html, report } = await make(pages, { ...options, isThread: true });
    expect([...html.matchAll(/<h\d[^>]*>(.*?)<\/h\d>/g)].map(([, title]) => title)).toEqual(["1　山谷", "引子", "2　鐘聲", "引子", "3　細雨", "引子"]);
    expect(report.map(({ code }) => code)).not.toContain("chapter-tail");
  });

  it("is one title however many lines its name is on", async () => {
    const { html, report } = await make(...framed([["山谷"], ["晨霧裡", "的", "鐘聲"], ["細雨", "之夜"]]));
    expect(html).toContain("2　晨霧裡的鐘聲</h1>");
    expect(html).toContain("3　細雨之夜</h1>");
    expect(report.map(({ code }) => code)).not.toContain("contents-unmatched");
  });
});

describe("what the list of contents says", () => {
  it("goes with the name of a part at the foot of its page", async () => {
    const list = (...lines: string[]): { story: string; print: Print } => ({ story: lines.map((line) => para(line)).join(""), print: lines.map(plain) });
    const { html } = await make([list("目錄", "1 山谷 3", "2 鐘聲 4", "～II～"), list("3 細雨 5", "4 榕樹 6"), ...["1 山谷", "2 鐘聲", "3 細雨", "4 榕樹"].map((name, i) => chapter(name, LINES[i]!))]);
    expect(html).not.toContain("II");
  });

  it("is told of where no title is a chapter it numbers", async () => {
    const pages = [contents("1 山谷 2", "2 鐘聲 3", "3 細雨 4"), chapter("1 山谷", LINES[0]), { story: para(LINES[1]), print: [plain(LINES[1])] }, chapter("3 細雨", LINES[2])];
    const { report } = await make(pages);
    expect(report[0]).toMatchObject({ level: "yellow", detail: "PDF 第 1 頁「第 2 章 鐘聲」", pages: [1] });
    expect(report.map(({ code }) => code)).not.toContain("contents-differs");
  });

  it("is found where the book says more of it, and the list has its author", async () => {
    const signed = (title: string, author: string, line: string) => ({ story: para(title, { style: "title", size: 20 }) + para(author) + para(line), print: [title, author, line].map(plain) });
    const { report } = await make([contents("1 山谷　林溪 2", "2 鐘聲　周岸 3", "3 細雨　何遠 4"), signed("1 山谷", "林溪", LINES[0]!), signed("2 鐘聲　與漁網", "周岸", LINES[1]!), signed("3 細雨", "何遠", LINES[2]!)]);
    expect(report.filter(({ code, level }) => code.startsWith("contents-") && level !== "green")).toEqual([]);
  });

  it("may go on under the number of its page, on a line of the entry or in the next one, as the title does in the book", async () => {
    const titles = [["山谷的燈", "常誤會它的光"], ["鐘聲響起", "逆風回家的人"], ["清晨、渡口 ──", "漁網的更新"], ["細雨", ""]];
    const writers = ["林溪", "周岸", "何遠", "林溪"];
    const list = para("目錄") + para(`1 山谷的燈  ${writers[0]}  2\n  常誤會它的光`) + para(`2 鐘聲響起  ${writers[1]}  3\n  逆風回家的人`) + para(`3 清晨、渡口  ${writers[2]}  4`) + para("──漁網的更新") + para(`4 細雨  ${writers[3]}  5`);
    const lines = ["目錄", "1 山谷的燈 林溪 2", "常誤會它的光", "2 鐘聲響起 周岸 3", "逆風回家的人", "3 清晨、渡口 何遠 4", "──漁網的更新", "4 細雨 林溪 5"];
    const big = { style: "title", size: 20 };
    // The second has its name in two paragraphs.
    const piece = ([one, more]: string[], i: number) => ({ story: (i === 1 ? para(one!, big) + para(more!, big) : para(more ? `${one}\n${more}` : one!, big)) + para(writers[i]!) + para(LINES[i]!), print: [one!, ...(more ? [more] : []), writers[i]!, LINES[i]!].map(plain) });
    const { read, contents } = await make([{ story: list, print: lines.map(plain) }, ...titles.map(piece)]);
    expect(read.infos.filter(({ headingLevel }) => headingLevel).map(({ headingLevel }) => headingLevel)).toEqual([1, 1, 1, 1, 1]);
    expect(contents.map(({ title }) => title)).toEqual(["1\u3000山谷的燈\u3000常誤會它的光\u3000林溪", "2\u3000鐘聲響起\u3000逆風回家的人\u3000周岸", "3\u3000清晨、渡口──漁網的更新\u3000何遠", "4\u3000細雨\u3000林溪"]);
  });

  it("is told of though another title begins with its first word", async () => {
    const { report } = await make([contents("1 The Storm 2", "2 The Lamp 3", "3 The Bell 4"), { story: para(LINES[0]!), print: [plain(LINES[0]!)] }, chapter("2 The Lamp", LINES[1]!), chapter("3 The Bell", LINES[2]!)]);
    expect(report.find(({ code }) => code === "contents-unmatched")?.detail).toContain("The Storm");
  });

  it("is told of where the book has the name another way", async () => {
    const { report } = await make([contents("1 山谷 2", "2 沉睡的鐘聲 3", "3 細雨 4"), chapter("1 山谷", LINES[0]), chapter("2 睡的鐘聲", LINES[1]), chapter("3 細雨", LINES[2])]);
    expect(report.find(({ code }) => code === "contents-differs")).toMatchObject({ level: "yellow", detail: "PDF 第 1 頁「2 沉睡的鐘聲」，正文是「2 睡的鐘聲」" });
    expect(report.map(({ code }) => code)).not.toContain("contents-unmatched");
  });
});

describe("a chapter that ends in a title or a number", () => {
  const labels = (...indexes: number[]): NonNullable<Parameters<typeof make>[1]> => ({ structure: indexes.map((index) => ({ index, role: "h1" as const })) });

  it("is told of", async () => {
    const pages = [chapter("山谷", LINES[0], LINES[1], "二"), chapter("鐘聲", LINES[2])];
    const { report } = await make(pages, labels(0, 4));
    expect(report.find(({ code }) => code === "chapter-tail")).toMatchObject({ level: "yellow", detail: "PDF 第 1 頁「二」", pages: [1] });
  });

  it("is a part where it has nothing else, and is none where it ends in text", async () => {
    const { report } = await make([chapter("上部"), chapter("山谷", LINES[0]), chapter("鐘聲", LINES[1])], labels(0, 1, 3));
    expect(report.map(({ code }) => code)).not.toContain("chapter-tail");
  });
});

describe("a line drawn within the text", () => {
  const line = (width: number, height = 0): string => `<GraphicLine Self="l${width}" StrokeWeight="0.5" StrokeColor="Color/Black" ItemTransform="1 0 0 1 0 0"><Properties><PathGeometry><GeometryPathType PathOpen="true"><PathPointArray><PathPointType Anchor="0 0"/><PathPointType Anchor="${width} ${height}"/></PathPointArray></GeometryPathType></PathGeometry></Properties></GraphicLine>`;
  const written = (item: string): ReturnType<typeof make> => make([{ story: para(`<Content>心中有</Content>${item}<Content>。</Content>`) + para(LINES[0]), print: [plain("心中有。"), plain(LINES[0], 1)] }]);

  const words = (html: string): string => html.replace(/<[^>]*>/g, "");

  it("is a blank as long as it, up to what a small screen holds", async () => {
    const { html, report } = await written(line(40));
    expect(words(html)).toContain("心中有＿＿＿＿。");
    // The file has no such letters, which is no mistake of the book.
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
    expect(words((await written(line(400))).html)).toContain(`心中有${"＿".repeat(15)}。`);
  });

  it("is no blank where it is all there is of its paragraph", async () => {
    const { html } = await make([{ story: para(LINES[0]) + para(line(40)) + para(LINES[1]), print: LINES.slice(0, 2).map(plain) }]);
    expect(html).not.toContain("＿");
  });

  it("may end a line that asks for something, on however many pages", async () => {
    const { html } = await make(LINES.map((text) => ({ story: para(`<Content>姓名：</Content>${line(40)}`) + para(text), print: [plain("姓名："), plain(text, 1)] })));
    expect(words(html).match(/姓名：＿＿＿＿/g)).toHaveLength(4);
  });

  it("goes with the space before it, where a table is set by tabs", async () => {
    const rows = ["姓名", "住址", "電話"].map((name) => para(`<Content>${name} </Content>${line(40)}<Content>\t備註\t日期</Content>`));
    const { html, report } = await make([{ story: rows.join("") + para(LINES[0]), print: [plain("姓名備註日期"), plain("住址備註日期", 1), plain("電話備註日期", 2), plain(LINES[0], 3)] }]);
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
    expect(words(html)).toMatch(/姓名 ＿＿＿＿\s*備註\s*日期/);
  });

  it("has what is said under its two ends as far apart as it is long", async () => {
    const { html } = await make([{ story: para(`<Content>*</Content>${line(60)}<Content>*</Content>`) + para("A\tB") + para(LINES[0]), print: [plain("**"), plain("AB", 1), plain(LINES[0], 2)] }]);
    expect(words(html)).toContain("*＿＿＿＿＿＿*");
    expect(html).toContain(`A${"\u3000".repeat(6)}B`);
  });

  it("is none at either end of a line, where it dresses the words, nor set apart from them", async () => {
    const title = await make([{ story: para(`<Content>山谷</Content>${line(200)}`, { style: "title", size: 20 }) + para(LINES[0]), print: [[40, 80, "山谷"], plain(LINES[0])] }], { structure: [{ index: 0, role: "h1" }] });
    expect(title.html).toContain(">山谷</h1>");
    const apart = await written(line(40).replace("</GraphicLine>", '<AnchoredObjectSetting AnchoredPosition="Anchored"/></GraphicLine>'));
    expect(apart.html).toContain("心中有。");
  });

  it("goes before a tab with the word it is after", async () => {
    const row = `<Content>姓名</Content>${line(40)}<Content>\t電話</Content>`;
    const { html } = await make([{ story: para(row) + para(LINES[0]), print: [plain("姓名電話"), plain(LINES[0], 1)] }]);
    expect(html.replace(/<[^>]*>/g, "")).toMatch(/姓名＿＿＿＿\s*電話/);
  });

  it("is told of where it is no blank", async () => {
    const { html, report } = await written(line(30, 30));
    expect(html).toContain("心中有。");
    expect(report.find(({ code }) => code === "picture-in-text")).toMatchObject({ detail: "PDF 第 1 頁「〔圖〕心中有。」" });
  });
});

describe("a plain shape drawn in the text", () => {
  const shape = (width: number, height: number): string => `<Rectangle Self="r" FillColor="Color/Black"><Properties><PathGeometry><GeometryPathType><PathPointArray><PathPointType Anchor="0 0"/><PathPointType Anchor="${width} ${height}"/></PathPointArray></GeometryPathType></PathGeometry></Properties></Rectangle>`;

  it("leaves a running head what it is", async () => {
    const pages = LINES.map((text) => ({ story: para(text), print: [[40, 20, "山谷來信"], plain(text)] as Print }));
    const { html } = await make(pages, {
      items: pages.map((_, page): ItemSpec => ({ page, box: [40, 10, 200, 26], story: `h${page}` })),
      stories: Object.fromEntries(pages.map((_, page) => [`h${page}`, para(`<Content>山谷來信</Content>${shape(3, 10)}`, { size: 7 })])),
    });
    expect(html).not.toContain("山谷來信");
  });

  it("does not open the page in place of the number of a chapter after it", async () => {
    const { html } = await make(["一", "二", "三"].map((name, i) => ({ story: para(shape(200, 6)) + chapter(name, LINES[i]!).story, print: chapter(name, LINES[i]!).print })));
    expect(html.match(/<h1/g)).toHaveLength(3);
  });

  it("leaves the space before the text after it as it would be", async () => {
    const text = (own: string): Promise<string> => make([{ story: own + para(`\u3000\u3000${LINES[0]}`), print: [plain(LINES[0])] }]).then(({ html }) => html);
    expect(await text(para(shape(50, 6)))).toBe(await text(""));
  });

  it("is told of in a cell of a table, and in a note", async () => {
    const note = `<Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange><Content>山谷的註</Content><Br/></CharacterStyleRange></ParagraphStyleRange><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange>${shape(9, 9)}</CharacterStyleRange></ParagraphStyleRange></Footnote>`;
    const { report } = await make([{ story: para(`<Content>${LINES[0]}</Content>${note}`) + para(LINES[1]), print: [plain(LINES[0]), plain(LINES[1], 1)] }]);
    expect(report.map(({ code }) => code)).toContain("picture-in-text");
  });

  it("is told of where it is on a page or two, and not where it is on more", async () => {
    const book = (count: number): ReturnType<typeof make> => make(LINES.slice(0, count).map((text) => ({ story: para(shape(3, 10)) + para(text), print: [plain(text)] })));
    expect((await book(2)).report.find(({ code }) => code === "picture-in-text")).toMatchObject({ pages: [1, 2] });
    expect((await book(4)).report.map(({ code }) => code)).not.toContain("picture-in-text");
  });
});

describe("the title of the book on the pages between its parts", () => {
  it("is left out, but stays on the title page", async () => {
    const title = (own: string): { story: string; print: Print } => ({ story: para(own, { size: 24 }), print: [[200, 300, own], [40, 200, "山谷來信"]] });
    const pages = [{ story: para("林晚晴"), print: [[40, 60, "林晚晴"], [40, 200, "山谷來信"]] as Print }, ...["山林", "木橋"].flatMap((name, i) => [title(name), { story: para(LINES[i]!.repeat(4)), print: [plain(LINES[i]!.repeat(4))] }])];
    const { html, report } = await make(pages, { items: [0, 1, 3].map((page): ItemSpec => ({ page, box: [40, 180, 200, 240], story: `t${page}` })), stories: Object.fromEntries([0, 1, 3].map((page) => [`t${page}`, para("山谷來信", { size: 40 })])) });
    expect(html.match(/山谷來信/g)).toHaveLength(1);
    expect(report.map(({ code }) => code)).toContain("left-out-running-head");
  });
});

describe("the names in the list of contents", () => {
  const titlesOf = async (contents: string[], ...pages: string[][]): Promise<string[]> => {
    const { html } = await make([{ story: ["目錄", ...contents].map((line) => para(line)).join(""), print: ["目錄", ...contents].map(plain) },
      ...pages.map((names, i) => ({ story: names.map((name) => para(name, { style: "title", size: 20 })).join("") + para(LINES[i]!), print: [...names.map((name, n): [number, number, string] => [40, 60 + 24 * n, name]), plain(LINES[i]!, 1)] }))]);
    return [...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map(([, title]) => title!.replace(/<[^>]*>/g, ""));
  };

  it("may be Roman numerals alone", async () => {
    const all = ["I", "II", "III", "IV", "V"];
    expect(await titlesOf(all.map((name, i) => `${name} ${i + 2}`), ...all.slice(0, 4).map((name) => [name]))).toEqual(all.slice(0, 4));
  });

  it("may have a part on the line of its first chapter, which those after it are under too, but for what closes the book", async () => {
    const { html } = await make([
      { story: ["目錄", "序一 山谷的聲音 林晚晴 2", "山林 晨霧 4", "木橋 5", "鐘聲 細雨 7", "結語 牧歌 8"].map((line) => para(line)).join(""), print: ["目錄", "序一 山谷的聲音 林晚晴 2", "山林 晨霧 4", "木橋 5", "鐘聲 細雨 7", "結語 牧歌 8"].map(plain) },
      ...[["序一", "山谷的聲音"], ["山林"], ["晨霧"], ["木橋"], ["鐘聲"], ["細雨"], ["結語", "牧歌"]].map((names, i) => {
        const text = names[0] === "山林" || names[0] === "鐘聲" ? [] : [LINES[i % 4]!.replace("。", `${i}。`)];
        return { story: names.map((name) => para(name, { style: "title", size: 20 })).join("") + text.map((one) => para(one)).join(""), print: [...names.map((name, n): [number, number, string] => [40, 60 + 24 * n, name]), ...text.map((one) => plain(one, 1))] };
      }),
    ]);
    expect([...html.matchAll(/<h([1-3])[^>]*>(.*?)<\/h/g)].map(([, level, title]) => level + title!.replace(/<[^>]*>/g, ""))).toEqual(["1序一　山谷的聲音", "1山林", "2晨霧", "2木橋", "1鐘聲", "2細雨", "1結語　牧歌"]);
  });

  it("may have another part on a line of its own after one that stands with its chapter", async () => {
    const own = ["目錄", "第一部 山林 晨霧 3", "木橋 4", "第二部 鐘聲 5", "細雨 6", "牧歌 7"];
    const { html } = await make([
      { story: own.map((line) => para(line)).join(""), print: own.map(plain) },
      ...["第一部 山林", "晨霧", "木橋", "第二部 鐘聲", "細雨", "牧歌"].map((name, i) => {
        const text = name === "第一部 山林" ? [] : [LINES[i % 4]!.replace("。", `${i}。`)];
        return { story: para(name, { style: "title", size: 20 }) + text.map((one) => para(one)).join(""), print: [[40, 60, name] as [number, number, string], ...text.map((one) => plain(one, 1))] };
      }),
    ]);
    expect([...html.matchAll(/<h([1-3])[^>]*>(.*?)<\/h/g)].map(([, level, title]) => level + title!.replace(/<[^>]*>/g, ""))).toEqual(["1第一部 山林", "2晨霧", "2木橋", "1第二部 鐘聲", "2細雨", "2牧歌"]);
  });

  it("have the number of a chapter with its name, though the two are on two pages, as no chapter is a part of others", async () => {
    const own = ["目錄", "第一章 晨霧 3", "第二章 木橋 4", "第三章 細雨 5"];
    const { html } = await make([
      { story: own.map((line) => para(line)).join(""), print: own.map(plain) },
      ...[["第一章"], ["晨霧"], ["第二章", "木橋"], ["第三章", "細雨"]].map((names, i) => {
        const text = i ? [LINES[i % 4]!.replace("。", `${i}。`)] : [];
        return { story: names.map((name) => para(name, { style: "title", size: 20 })).join("") + text.map((one) => para(one)).join(""), print: [...names.map((name, n): [number, number, string] => [40, 60 + 24 * n, name]), ...text.map((one) => plain(one, 1))] };
      }),
    ]);
    expect([...html.matchAll(/<h([1-3])[^>]*>(.*?)<\/h/g)].map(([, level, title]) => level + title!.replace(/<[^>]*>/g, ""))).toEqual(["1第一章　晨霧", "1第二章　木橋", "1第三章　細雨"]);
  });

  it("keep a name in larger letters under what a piece is called, though the list sets it as the authors of others", async () => {
    const own = ["目錄", "前序 林晚晴 2", "後序 陳小雨 3", "對談 山谷鐘聲 4", "木橋 5"];
    const made = (size: number) => make([
      { story: own.map((line) => para(line)).join(""), print: own.map(plain) },
      ...[["前序", "林晚晴"], ["後序", "陳小雨"], ["對談", "山谷鐘聲"], ["木橋"]].map(([name, more], i) => ({
        story: para(name!, { style: "title", size: 14 }) + (more ? para(more, { size: i === 2 ? size : 9 }) : "") + para(LINES[i]!), print: [[40, 60, name!], ...(more ? [[40, 90, more]] : []), plain(LINES[i]!, 1)] as [number, number, string][],
      })),
    ]);
    const titles = ({ html }: { html: string }): string[] => [...html.matchAll(/<h1[^>]*>(.*?)<\/h1/g)].map(([, title]) => title!.replace(/<[^>]*>/g, ""));
    expect(titles(await made(22))[2]).toBe("對談　山谷鐘聲");
    expect(titles(await made(9))[2]).toBe("對談");
  });

  it("drops the authors where the book sets them all larger than its titles, or a title is on two lines", async () => {
    const own = ["目錄", "晨霧 林晚晴 2", "木橋 陳小雨 3", "細雨 周岸 4", "第一章 山谷 許明 5"];
    const { html } = await make([
      { story: own.map((line) => para(line)).join(""), print: own.map(plain) },
      ...[["晨霧", "林晚晴"], ["木橋", "陳小雨"], ["細雨", "周岸"]].map(([name, author], i) => ({ story: para(name!, { style: "title", size: 14 }) + para(author!, { size: 18 }) + para(LINES[i]!), print: [[40, 60, name!], [40, 90, author!], plain(LINES[i]!, 1)] as [number, number, string][] })),
      { story: para("第一章", { size: 12 }) + para("山谷", { style: "title", size: 24 }) + para("許明", { size: 14 }) + para(LINES[3]!), print: [[40, 40, "第一章"], [40, 60, "山谷"], [40, 90, "許明"], plain(LINES[3]!, 1)] },
    ]);
    expect([...html.matchAll(/<h1[^>]*>(.*?)<\/h1/g)].map(([, title]) => title!.replace(/<[^>]*>/g, ""))).toEqual(["晨霧", "木橋", "細雨", "第一章　山谷"]);
  });

  it("has a chapter that has a name of its own over the pieces under it", async () => {
    const own = ["目錄", "第一章 山林 晨霧 3", "木橋 4", "第二章 鐘聲 細雨 6", "牧歌 7"];
    const { html } = await make([
      { story: own.map((line) => para(line)).join(""), print: own.map(plain) },
      ...["第一章 山林", "晨霧", "木橋", "第二章 鐘聲", "細雨", "牧歌"].map((name, i) => {
        const text = name.startsWith("第") ? [] : [LINES[i % 4]!.replace("。", `${i}。`)];
        return { story: para(name, { style: "title", size: 20 }) + text.map((one) => para(one)).join(""), print: [[40, 60, name] as [number, number, string], ...text.map((one) => plain(one, 1))] };
      }),
    ]);
    expect([...html.matchAll(/<h([1-3])[^>]*>(.*?)<\/h/g)].map(([, level, title]) => level + title!.replace(/<[^>]*>/g, ""))).toEqual(["1第一章 山林", "2晨霧", "2木橋", "1第二章 鐘聲", "2細雨", "2牧歌"]);
  });

  it("keep what a preface is called apart from its name", async () => {
    expect((await titlesOf(["推薦序山谷的聲音 2", "鐘聲 3", "細雨 4"], ["推薦序", "山谷的聲音"], ["鐘聲"], ["細雨"]))[0]).toBe("推薦序　山谷的聲音");
    // Its name has begun on the first line here, and print only broke it.
    expect((await titlesOf(["前言：為甚麼我們要在山谷裡寫信 2", "鐘聲 3", "細雨 4"], ["前言：為甚麼我們要在山", "谷裡寫信"], ["鐘聲"], ["細雨"]))[0]).toBe("前言：為甚麼我們要在山谷裡寫信");
  });
});

describe("a title set as a preface is", () => {
  // Those of the first kind are chapters, and those of the second under them.
  const levels = (contents: string[]): number[] => {
    const titles = ["推薦序", "蘇序", "一 山谷", "晨霧", "二 鐘聲", "三 細雨"];
    const lines = [...contents, ...titles.flatMap((title) => [title, LINES.join("").repeat(2)])];
    const infos = lines.map((text, index) => ({ index, text, styleName: "body", headingLevel: 0, fontSizePt: 10, bold: false, centered: false, inTable: false, pageBreakBefore: false, ...(index >= contents.length && titles.includes(text) && { pageBreakBefore: true, fontSizePt: /^[一二三]/.test(text) ? 20 : 14, styleName: /^[一二三]/.test(text) ? "Heading 1" : "Heading 2" }) })) as unknown as Parameters<typeof suggestTitles>[0];
    suggestTitles(infos, infos.map((_, index) => String(index + 1)));
    return titles.map((title) => infos.findLast(({ text }) => text === title)!.headingLevel);
  };

  it("is of the front matter too, before the first that is listed", () => {
    expect(levels(["目錄", "一 山谷 9", "二 鐘聲 13", "三 細雨 15"])).toEqual([1, 1, 1, 2, 1, 1]);
  });

  it("stays as it is where nothing tells where the front matter ends", () => {
    expect(levels([]).slice(1)).toEqual([2, 1, 2, 1, 1]);
  });
});

describe("whoever wrote a piece", () => {
  const isNamed = (...lines: [text: string, level?: number][]): boolean => isNamedBeside({ infos: lines.map(([text, headingLevel = 0], index) => ({ index, text, headingLevel })), contents: new Set() }, [0], "王小明");
  const text = Array.from({ length: 6 }, (): [string] => [LINES[0]!]);
  it("is found past a subtitle or the numbers of sections, up to the next piece", () => {
    expect(isNamed(["山谷的燈", 1], ["燈下的人", 2], ["王小明"])).toBe(true);
    expect(isNamed(["山谷的燈", 1], ["1", 2], ...text, ["2", 2], ...text, ["王小明 二〇二〇年三月"])).toBe(true);
    expect(isNamed(["山谷的燈", 1], ...text, ["石塔", 1], ["王小明"])).toBe(false);
  });
  it("is not whoever the text speaks of", () => {
    expect(isNamed(["山谷的燈", 1], ...text, ["他遇見了王小明。"])).toBe(false);
  });
});

describe("nameAfterNumber", () => {
  it("gives what follows the number of a chapter, and nothing for a line that only has a number in it", () => {
    expect(["第三章 山谷", "3 山谷", "三、山谷", "第三章山谷", "Chapter", "1.2 山谷", "第三章", "3", "30歲那年", "山谷"].map(nameAfterNumber)).toEqual(["山谷", "山谷", "山谷", "山谷", "", "", "", "", "", ""]);
  });
});
