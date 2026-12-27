import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import type { PdfSource } from "../../src/tables/pdf.js";
import { fakePdf, makeIdml, paintedRender, para, run } from "../helpers/make-idml.js";

const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const [SPACE, HYPHEN] = ["\u00a0", "\u00ad"];
const inFont = (font: string, text: string): string => `</CharacterStyleRange><CharacterStyleRange><Properties><AppliedFont type="string">${font}</AppliedFont></Properties><Content>${text}</Content>`;
const zapf = (text: string): string => inFont("Zapf Dingbats", text);
const LINE = "村口的老榕樹下，孩子圍坐聽故事。";
/** Two halves of a line with room for a letter between them, from 40 to 80 and from 90 on. */
const HALVES: [number, number, string][] = [[40, 80, "晨霧籠罩"], [90, 80, "山谷小鎮"], [40, 140, LINE]];

/** The pages with black boxes drawn on them, each as [x0, y0, x1, y1] in points from the top left; `ground` is the colour of what lies under all. */
function inked(pdf: PdfSource, boxes: number[][], { isText = true, ground = (_x: number, _y: number): number => 255 } = {}): PdfSource {
  const draw = (hasBoxes: boolean): PdfSource["render"] => (number, scale) => paintedRender((across, down) => {
    const [x, y] = [across / scale, down / scale];
    const shade = hasBoxes && boxes.some(([x0, y0, x1, y1]) => x >= x0! && x < x1! && y >= y0! && y < y1!) ? 0 : ground(x, y);
    return [shade, shade, shade];
  })(number, scale);
  return { ...pdf, render: draw(true), renderWithout: draw(!isText) };
}

async function make(body: string, pdf: PdfSource, extra: { styles?: string; map?: string } = {}) {
  const idml = await makeIdml({ pages: 1, stories: { body }, items: [{ page: 0, story: "body", box: [40, 60, 360, 540] }], ...extra });
  const built = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const pages = await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).map((one) => zip.file(one)!.async("string")));
  expect(built.report.map(({ code }) => code)).not.toContain("conservation-failed");
  return { html: pages.join(""), item: (code: string) => built.report.find((one) => one.code === code) };
}
const between = (letter: string): string => para(`<Content>晨霧籠罩</Content>${zapf(letter)}${run("山谷小鎮")}`) + para(LINE);
const SIGN = [82, 72, 88, 80];

describe("the codes of a no-break space and a soft hyphen in a font of signs", () => {
  it("are signs where print has one, as text or as a shape", async () => {
    for (const isText of [true, false]) {
      const { html, item } = await make(between(HYPHEN), inked(fakePdf([HALVES]), [SIGN], { isText }));
      expect(html).toContain("晨霧籠罩②山谷小鎮");
      expect(item("signs-unsure")).toBeUndefined();
    }
    expect((await make(between("&#xAD;"), inked(fakePdf([HALVES]), [SIGN]))).html).toContain("晨霧籠罩②山谷小鎮");
  });

  it("are what they are elsewhere where print has nothing, though a line runs under the words", async () => {
    for (const ink of [[], [[0, 79.4, 400, 80]]]) {
      const pdf = inked(fakePdf([HALVES]), ink, { isText: false });
      const [space, hyphen] = [await make(between(SPACE), pdf), await make(between(HYPHEN), pdf)];
      expect(space.html).toMatch(/晨霧籠罩\s山谷小鎮/);
      expect(hyphen.html).toContain("晨霧籠罩山谷小鎮");
      expect([space, hyphen].map(({ item }) => item("signs-unsure") ?? item("unknown-signs"))).toEqual([undefined, undefined]);
    }
  });

  it("are the hyphen of a word that goes on in the next line, and no sign", async () => {
    const pdf = fakePdf([[[320, 80, "晨霧籠罩"], [40, 110, "山谷小鎮"], [40, 140, LINE]]]);
    const { html, item } = await make(between(HYPHEN), inked(pdf, [[362, 75, 366, 76]]));
    expect(html).toContain("晨霧籠罩山谷小鎮");
    expect(item("signs-unsure")).toBeUndefined();
    expect((await make(between(HYPHEN), inked(pdf, [[362, 72, 368, 80]]))).html).toContain("晨霧籠罩②山谷小鎮");
  });

  it("are told of where print does not have the words, or has a picture under them", async () => {
    const unread = await make(between(HYPHEN), fakePdf([[[40, 140, LINE]]]));
    expect(unread.html).toContain("晨霧籠罩山谷小鎮");
    expect(unread.item("signs-unsure")).toMatchObject({ level: "yellow", pages: [1], detail: "PDF 第 1 頁：「晨霧籠罩」後面可能欠一個符號 ②（Zapf Dingbats U+00AD）" });
    const ground = (x: number, y: number): number => (Math.floor(x) * 67 + Math.floor(y) * 91) % 256;
    expect((await make(between(SPACE), inked(fakePdf([HALVES]), [], { ground }))).item("signs-unsure")).toMatchObject({ pages: [1] });
  });

  it("follow the others of their kind that print shows, and are told of all the same", async () => {
    const body = between(HYPHEN) + para(`<Content>黃昏時分</Content>${zapf(HYPHEN)}${run("遠處鐘聲")}`);
    const { html, item } = await make(body, inked(fakePdf([HALVES]), [SIGN]));
    expect(html).toContain("黃昏時分②遠處鐘聲");
    expect(item("signs-unsure")!.detail).toBe("PDF 第 1 頁：「黃昏時分」後面的符號 ②（Zapf Dingbats U+00AD）是按同類符號補上");
  });

  it("stand beside a sign as a sign, but for the space", async () => {
    const pdf = fakePdf([[[40, 140, LINE]]]);
    const [hyphen, space] = [await make(between(`n${HYPHEN}`), pdf), await make(between(`n${SPACE}n`), pdf)];
    expect(hyphen.html).toContain("晨霧籠罩■②山谷小鎮");
    expect(space.html).toMatch(/晨霧籠罩■\s■山谷小鎮/);
    expect([hyphen, space].map(({ item }) => item("signs-unsure")?.level)).toEqual(["yellow", "yellow"]);
  });

  it("begin a line as signs, and are told of by their font where no one knows the sign", async () => {
    const start = (letter: string): string => para(`${zapf(letter)}${run("山谷小鎮")}`) + para(LINE);
    const pdf = inked(fakePdf([[[52, 80, "山谷小鎮"], [40, 140, LINE]]]), [[41, 72, 48, 80]]);
    expect((await make(start(HYPHEN), pdf)).html).toContain("②山谷小鎮");
    expect((await make(start(SPACE), pdf)).item("unknown-signs")).toMatchObject({ level: "yellow", pages: [1], message: expect.stringContaining("Zapf Dingbats U+F0A0") as string });
  });

  it("are not told by the words of the next column, nor by the same words within a line", async () => {
    const pdf = fakePdf([[[320, 80, "晨霧籠罩"], [370, 80, "次欄的字"], [40, 110, "山谷小鎮"], [40, 140, LINE]]]);
    const crowded = await make(between(SPACE), inked(pdf, [[371, 72, 380, 80]]));
    expect(crowded.html).toMatch(/晨霧籠罩\s山谷小鎮/);
    expect(crowded.item("signs-unsure")).toMatchObject({ pages: [1] });
    const within = inked(fakePdf([[[40, 80, "晨霧籠罩"], [40, 110, "晨霧籠罩山谷"], [40, 140, LINE]]]), [[81, 102, 90, 110]]);
    const { html, item } = await make(para(`<Content>晨霧籠罩</Content>${zapf(SPACE)}`) + para("晨霧籠罩山谷") + para(LINE), within);
    expect(html).not.toContain("\uf0a0");
    expect([item("signs-unsure"), item("unknown-signs")]).toEqual([undefined, undefined]);
  });

  it("are left alone in a font of letters and in what is hidden", async () => {
    const hidden = `</CharacterStyleRange><CharacterStyleRange AppliedConditions="off"><Properties><AppliedFont type="string">Zapf Dingbats</AppliedFont></Properties><Content>隱${HYPHEN}</Content>`;
    const { html, item } = await make(para(`<Content>晨霧${HYPHEN}籠罩${SPACE}山谷</Content>${hidden}`) + para(LINE), fakePdf([HALVES]), { map: `<Condition Self="off" Visible="false"/>` });
    expect(html).toMatch(/晨霧籠罩\s山谷/);
    expect(item("signs-unsure")).toBeUndefined();
  });

  it("are signs by their private codes and as bullets, whatever print has", async () => {
    expect((await make(between("\uf0ad"), fakePdf([[[40, 140, LINE]]]))).html).toContain("晨霧籠罩②山谷小鎮");
    const styles = `<ParagraphStyle Self="ParagraphStyle/item" Name="item" PointSize="10" LeftIndent="20" FirstLineIndent="-10" BulletsAndNumberingListType="BulletList"><Properties><BulletChar BulletCharacterType="UnicodeWithFont" BulletCharacterValue="173"/><BulletsFont type="string">Zapf Dingbats</BulletsFont></Properties></ParagraphStyle>`;
    expect((await make(["橋上的牧人", "橋下的流水", "橋邊的燈塔"].map((text) => para(text, { style: "item" })).join(""), fakePdf([[[40, 140, LINE]]]), { styles })).html).toContain("②");
  });
});
