import { describe, expect, it } from "vitest";
import { LINES, make, type Print } from "../helpers/make-book.js";
import { para, type ItemSpec } from "../helpers/make-idml.js";

const upright = (xml: string): string => xml.replace("<ParagraphStyleRange", '<StoryPreference StoryOrientation="Vertical"/><ParagraphStyleRange');
const ROWS = [["作　　者", "甲乙"], ["責任編輯", "丙丁"], ["出　　版", "山谷出版社"], ["國際書號", "ISBN 978-988-00000-0-2"]] as const;
const REST = "版權所有　翻印必究";
interface Options { isUpright?: boolean; isBookUpright?: boolean; isBroken?: boolean; head?: string; credits?: string[]; more?: string; isOneFrame?: boolean; notice?: string }

/** A book whose imprint has its labels in one frame and what they are of in another. */
async function imprint({ isUpright = false, isBookUpright = false, isBroken = false, head, credits, more, isOneFrame = false, notice }: Options = {}) {
  const said = [...(head ? [head] : []), ...ROWS.flatMap(([, text], i) => [text, ...(more && i === 2 ? [more] : [])]), REST];
  const line = (i: number): number => (isUpright ? 330 - 22 * i : 100 + 22 * i);
  const spot = (i: number, isLabel: boolean): [number, number] => (isUpright ? [line(i), isLabel ? 80 : 260] : [isLabel ? 60 : 240, line(i)]);
  const labels = ROWS.map(([label], i): Print[number] => [...spot(said.indexOf(ROWS[i]![1]), true), label]);
  const set = (lines: readonly string[]): string => { const xml = isBroken ? para(lines.join("&#x2028;")) : lines.map((text) => para(text)).join(""); return (isUpright ? upright(xml) : xml) + (notice && lines.includes(REST) ? para(notice) : ""); };
  const body = (text: string): string => (isBookUpright ? upright(para(text)) : para(text));
  const boxes: ItemSpec["box"][] = isUpright ? [[40, 60, 350, 200], [40, 240, 350, 560]] : [[50, 80, 150, 400], [230, 80, 380, 400]];
  const pages = [
    { story: body(LINES[0]), print: [[60, 80, LINES[0]]] as Print }, { story: body(LINES[1]), print: [[60, 80, LINES[1]]] as Print },
    ...(credits ? [{ story: credits.map((text) => para(text)).join(""), print: credits.map((text, i): Print[number] => [60, 80 + 20 * i, text]) }] : []),
  ];
  const page = pages.length;
  const { html, report, files } = await make([...pages, { story: "", print: [...labels, ...(notice?.split("&#x2028;") ?? []).map((text, i): Print[number] => [240, 420 + 20 * i, text]), ...said.map((text, i): Print[number] => [...spot(i, false), text])] }], {
    ...(isOneFrame
      ? { stories: { one: set([...ROWS.map(([label]) => label), ...said]) }, items: [{ page, story: "one", box: [40, 60, 390, 560] }] }
      : { stories: { labels: set(ROWS.map(([label]) => label)), said: set(said) }, items: [{ page, story: "labels", box: boxes[0]! }, { page, story: "said", box: boxes[1]! }] }),
  });
  return { html, text: html.replace(/<br\s*\/>/g, "｜").replace(/<\/p>/g, "｜").replace(/<[^>]+>/g, ""), codes: report.map(({ code }) => code), files };
}
const JOINED = ["作　　者　甲乙", "責任編輯　丙丁", "出　　版　山谷出版社", "國際書號　ISBN 978-988-00000-0-2"];

describe("an imprint with its labels in a frame of their own", () => {
  it.each<[string, Options]>([
    ["across the page", {}], ["in upright lines", { isUpright: true, isBookUpright: true }], ["across the page in an upright book", { isBookUpright: true }],
    ["with its lines parted by breaks", { isBroken: true }], ["in upright lines parted by breaks", { isBroken: true, isUpright: true, isBookUpright: true }],
    ["with a line above them all", { head: "山谷的故事" }], ["in the two columns of a frame", { isOneFrame: true }],
    ["in the two columns of a frame, in upright lines", { isOneFrame: true, isUpright: true, isBookUpright: true }], ["in the two columns of a frame, with a line above", { isOneFrame: true, head: "山谷的故事" }],
  ])("has each with what it is of, %s", async (_, options) => {
    const { text, codes } = await imprint(options);
    let last = -1;
    for (const line of [...(options.head ? [options.head] : []), ...JOINED, REST]) {
      expect(text).toContain(`${line}｜`);
      expect(text.indexOf(line)).toBeGreaterThan(last);
      last = text.indexOf(line);
    }
    expect(codes).not.toContain("conservation-failed");
    expect(codes).toContain("imprint-chapter");
  });

  it("keeps a line of signs, and what is in no column as it was", async () => {
    const { text, html, codes } = await imprint({ isBroken: true, more: "————" });
    expect(text).toContain("出　　版　山谷出版社｜————｜國際書號");
    expect(codes).not.toContain("conservation-failed");
    const NOTICE = "本書由山谷出版社出版&#x2028;燈塔街四號二樓全層&#x2028;電話二三四五六七八九";
    const apart = await imprint({ notice: NOTICE });
    expect(apart.html).toMatch(/出版<br\/>燈塔街四號二樓全層<br\/>電話/);
    expect(html).not.toContain("undefined");
  });

  it("keeps a second line of what one is of under it", async () => {
    expect((await imprint({ more: "燈塔街四號" })).text).toContain("出　　版　山谷出版社｜燈塔街四號｜國際書號　ISBN");
  });
});

describe("a page before the imprint", () => {
  const pageOf = (files: Map<string, string>, text: string): string => [...files].find(([name, html]) => name.startsWith("chapter_") && html.includes(text))![0];
  it("is of it where it only names who designed the book, and not of the last chapter", async () => {
    const { files } = await imprint({ credits: ["封面設計：戊己", "插圖　庚辛"] });
    expect(pageOf(files, "封面設計")).toBe(pageOf(files, "山谷出版社"));
    expect(pageOf(files, "封面設計")).not.toBe(pageOf(files, LINES[1]));
  });
  it("is of the text where it says something else", async () => {
    const { files } = await imprint({ credits: ["封面設計：戊己", "夜裡下起細雨，屋簷滴滴答答作響。"] });
    expect(pageOf(files, "封面設計")).not.toBe(pageOf(files, "山谷出版社"));
  });
});

describe("an imprint with a tab after each of its labels", () => {
  it("has each with what it is of, whatever lines with a tab before them are under it", async () => {
    const rows = [["發行人", "甲乙"], ["承印", "山谷印刷公司"], ["Author", "A. Valley"], ["Translators", "B. Bridge"]];
    const under = ["電話：2345 6789", "傳真：2345 6780", "電郵：a@example.com", "ISBN 978-988-00000-0-2"];
    const story = para("山谷的故事") + rows.map(([label, text], i) => para(`<Content>${label}</Content><Content>\t</Content><Content>${text}</Content>`) + para(`<Content>\t</Content><Content>${under[i]}</Content>`)).join("");
    const print = [[60, 80, "山谷的故事"], ...rows.flatMap(([label, text], i): Print => [[60, 120 + 40 * i, label!], [140, 120 + 40 * i, text!], [140, 140 + 40 * i, under[i]!]])] as Print;
    const { html, report } = await make([{ story: para(LINES[0]), print: [[60, 80, LINES[0]]] }, { story, print }]);
    const lines = html.split("</p>").map((line) => line.replace(/<[^>]+>/g, ""));
    for (const [label, text] of rows) expect(lines.some((line) => line.replace(/\s/g, "") === `${label}${text}`.replace(/\s/g, ""))).toBe(true);
    expect(report.map(({ code }) => code)).not.toContain("conservation-failed");
  });
});
