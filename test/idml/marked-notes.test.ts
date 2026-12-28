import { describe, expect, it } from "vitest";
import { LINES, make, type Print } from "../helpers/make-book.js";
import { para, run } from "../helpers/make-idml.js";

const ALL = [...LINES, "清晨的渡船靠岸，船夫把繩子繫在石柱上。", "老人推開木窗，看見山上的第一場雪。"];
const signed = (at: number, sign: string): string => `<Content>${ALL[at]!.slice(0, 6)}${sign}${ALL[at]!.slice(6)}</Content>`;
const text = (at: number, sign: string): string => `${ALL[at]!.slice(0, 6)}${sign}${ALL[at]!.slice(6)}`;
const raised = (at: number, n: number): string => `<Content>${ALL[at]!.slice(0, 6)}</Content>${run(String(n), 'Position="Superscript"')}${run("", "")}<Content>${ALL[at]!.slice(6)}</Content>`;
const numbered = (own: string): string => para(own, { size: 7 }).replace("<ParagraphStyleRange ", '<ParagraphStyleRange BulletsAndNumberingListType="NumberedList" LeftIndent="20" FirstLineIndent="-20" ');
const title = (name: string): string => para(name, { style: "title", size: 20 });
const page = (lines: string[]): Print => lines.map((line, i): Print[number] => [40, 80 + 30 * i, line]);
const linksOf = (html: string): number => html.match(/epub:type="noteref"/g)?.length ?? 0;
const WRONG = /conservation-failed|note-mismatch/;

/** A shape as wide and high as `size`, that no font has a letter for. */
const drawn = (id: string, size = 9): string => `<Polygon Self="${id}" FillColor="Color/Black" ItemTransform="1 0 0 1 0 0"><Properties><PathGeometry><GeometryPathType><PathPointArray>${[[0, 0], [2, size], [size, size - 1], [size - 3, 1], [4, 3]].map((at) => `<PathPointType Anchor="${at.join(" ")}"/>`).join("")}</PathPointArray></GeometryPathType></PathGeometry></Properties></Polygon>`;
const shaped = (at: number, id: string, size?: number): string => `<Content>${ALL[at]!.slice(0, 6)}</Content>${drawn(id, size)}<Content>${ALL[at]!.slice(6)}</Content>`;

describe("notes that InDesign numbers, with marks in circles", () => {
  const notes = ["橋在村口。", "鐘在塔上。", "船在湖邊。"];
  /** A chapter with these signs in its lines and, under a title, notes whose numbers InDesign draws. */
  const chapter = (name: string, signs: string[], own = notes, from = 0) => ({
    story: title(name) + signs.map((sign, i) => para(signed(from + i, sign))).join("") + (own.length ? para("註腳") + own.map(numbered).join("") : ""),
    print: page([name, ...signs.map((sign, i) => text(from + i, sign)), ...(own.length ? ["註腳", ...own.map((one, i) => `${i + 1}. ${one}`)] : [])]),
  });

  it("are linked, and none is left in the text", async () => {
    const { html, report } = await make([chapter("第一章　山谷", ["➊", "➋", "➌"]), { story: title("第二章　鐘聲") + para(ALL[4]!), print: page(["第二章　鐘聲", ALL[4]!]) }], { isThread: true });
    expect(linksOf(html)).toBe(3);
    expect(html).not.toMatch(/[➊➋➌]/);
    expect(html.match(/鐘在塔上。/g)).toHaveLength(1);
    expect(report.map(({ code }) => code).join()).not.toMatch(WRONG);
  });

  it("may have one mark that is a plain digit between the others", async () => {
    const { html } = await make([chapter("第一章　山谷", ["➊", "２", "➌"]), { story: title("第二章　鐘聲") + para(ALL[4]!), print: page(["第二章　鐘聲", ALL[4]!]) }], { isThread: true });
    expect(linksOf(html)).toBe(3);
  });

  it("are not those of a chapter before that has such signs and no notes", async () => {
    const { html } = await make([chapter("第一章　山谷", ["➊", "➋"], []), chapter("第二章　鐘聲", ["➊", "➋"], notes.slice(0, 2), 2)], { isThread: true });
    expect(linksOf(html)).toBe(2);
    expect(html).toMatch(/➊[^]*➋[^]*第二章/);
  });
});

describe("marks that are drawn as shapes", () => {
  const notes = ["1 橋在村口。", "2 鐘在塔上。", "3 船在湖邊。", "4 燈在門前。"];
  const chapter = (lines: string[], printed: string[]) => make([
    { story: title("第一章　山谷") + lines.map((line) => para(line)).join("") + para("註釋") + notes.map((one) => para(one, { size: 7 })).join(""), print: page(["第一章　山谷", ...printed, "註釋", ...notes]) },
    { story: title("第二章　鐘聲") + para(ALL[5]!), print: page(["第二章　鐘聲", ALL[5]!]) },
  ], { isThread: true });
  const told = (report: { code: string; detail?: string }[]) => report.find(({ code }) => code === "typed-notes-drawn");

  it("are the numbers that the text lacks, where they are as many and each comes in its turn", async () => {
    const { html, report } = await chapter([raised(0, 1), raised(1, 2), shaped(2, "a"), shaped(3, "b")], [text(0, "1"), text(1, "2"), ALL[2]!, ALL[3]!]);
    expect(linksOf(html)).toBe(4);
    expect(html).not.toContain("<img");
    expect(told(report)).toMatchObject({ level: "yellow", pages: [1], detail: "PDF 第 1 頁：3\nPDF 第 1 頁：4" });
    expect(report.map(({ code }) => code).join()).not.toMatch(WRONG);
  });

  it("are left as they are where they are more or fewer, out of turn, or larger than a letter", async () => {
    const [one, two] = [raised(0, 1), raised(1, 2)];
    const [first, second] = [text(0, "1"), text(1, "2")];
    for (const [lines, printed, links] of [
      [[one, two, shaped(2, "a")], [first, second, ALL[2]!], 2],
      [[one, two, shaped(2, "a"), shaped(3, "b"), shaped(4, "c")], [first, second, ALL[2]!, ALL[3]!, ALL[4]!], 2],
      [[shaped(2, "a"), one, two, shaped(3, "b")], [ALL[2]!, first, second, ALL[3]!], 2],
      [[one, two, shaped(2, "a", 40), shaped(3, "b", 40)], [first, second, ALL[2]!, ALL[3]!], 2],
    ] as const) {
      const { html, report } = await chapter([...lines], [...printed]);
      expect(linksOf(html)).toBe(links);
      expect(told(report)).toBeUndefined();
    }
  });
});

describe("notes in a frame that is read before the last of the text of its page", () => {
  it("are linked to marks after them", async () => {
    const own = para("註釋", { size: 7 }) + para("1 橋在村口。", { size: 7 }) + para("2 鐘在塔上。", { size: 7 });
    const { html, report } = await make([
      { story: title("第一章　山谷") + para(raised(0, 1)) + para(raised(1, 2)), print: [[40, 80, "第一章　山谷"], [40, 110, text(0, "1")], [40, 300, text(1, "2")], [40, 200, "註釋"], [40, 215, "1 橋在村口。"], [40, 230, "2 鐘在塔上。"]] },
      { story: title("第二章　鐘聲") + para(ALL[3]!), print: page(["第二章　鐘聲", ALL[3]!]) },
    ], { stories: { n: own }, items: [{ page: 0, box: [40, 190, 360, 240], story: "n" }] });
    expect(linksOf(html)).toBe(2);
    expect(report.map(({ code }) => code).join()).not.toMatch(WRONG);
  });
});

describe("the number of a note among those of verses", () => {
  it("is not taken for one of them", async () => {
    const verses = [2, 3, 4, 5, 6].map((n, i) => `${run(String(n), 'Position="Superscript"')}${run("", "")}<Content>${["山谷有霧，", "溪水很冷，", "羊在草上，", "人在橋邊，", "鐘在遠處。"][i]}</Content>`).join("");
    const said = "山谷有霧，溪水很冷，羊在草上，人在橋邊，鐘在遠處。".match(/[^，。]+[，。]/g)!.map((one, i) => `${i + 2}${one}`).join("");
    const { html } = await make([
      { story: title("第一章　山谷") + para(raised(0, 1)) + para(`<Content>經文說：</Content>${verses}`) + para(raised(1, 2)) + para("1 橋在村口。", { size: 7 }) + para("2 船在湖邊。", { size: 7 }), print: page(["第一章　山谷", text(0, "1"), `經文說：${said}`, text(1, "2"), "1 橋在村口。", "2 船在湖邊。"]) },
      { story: title("第二章　鐘聲") + para(ALL[3]!), print: page(["第二章　鐘聲", ALL[3]!]) },
    ], { isThread: true });
    expect(linksOf(html)).toBe(2);
    expect(html).toMatch(new RegExp(`${ALL[1]!.slice(0, 6)} <sup><small><a epub:type="noteref"[^>]*title="2"`));
  });
});

describe("numbers that are of no note", () => {
  it("in circles take no link from the raised marks of a titled list", async () => {
    const { html } = await make([
      { story: title("第一章　山谷") + para(raised(0, 1)) + para(raised(1, 2)) + para("原因有兩個：①天氣變冷；②道路封閉。") + para("註釋") + ["1 橋在村口。", "2 鐘在塔上。"].map((one) => para(one, { size: 7 })).join(""), print: page(["第一章　山谷", text(0, "1"), text(1, "2"), "原因有兩個：①天氣變冷；②道路封閉。", "註釋", "1 橋在村口。", "2 鐘在塔上。"]) },
      { story: title("第二章　鐘聲") + para(ALL[3]!), print: page(["第二章　鐘聲", ALL[3]!]) },
    ], { isThread: true });
    expect(linksOf(html)).toBe(2);
    expect(html).toContain("①天氣變冷；②道路封閉");
  });

  it("of a list as large as the text, which InDesign counts, leave it in the text", async () => {
    const steps = ["走過木橋。", "敲響銅鐘。", "登上渡船。"];
    const made = (size: number) => make([
      { story: title("第一章　山谷") + [0, 1, 2].map((i) => para(raised(i, i + 1))).join("") + steps.map((one) => numbered(one).replace('PointSize="7"', `PointSize="${size}"`)).join(""), print: page(["第一章　山谷", ...[0, 1, 2].map((i) => text(i, String(i + 1))), ...steps.map((one, i) => `${i + 1}. ${one}`)]) },
      { story: title("第二章　鐘聲") + para(ALL[4]!), print: page(["第二章　鐘聲", ALL[4]!]) },
    ], { isThread: true });
    expect(linksOf((await made(10)).html)).toBe(0);
    expect(linksOf((await made(7)).html)).toBe(3);
  });
});
