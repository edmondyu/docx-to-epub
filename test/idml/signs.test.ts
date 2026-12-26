import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildIdmlWith } from "../../src/idml/build.js";
import { readIdml } from "../../src/idml/read.js";
import { textOf } from "../../src/idml/stories.js";
import { signOf, withSigns, withoutSigns } from "../../src/idml/signs.js";
import { nodeImageProcessor } from "../../src/image/node.js";
import { fakePdf, makeIdml, para, run } from "../helpers/make-idml.js";

const LINE = "晨霧籠罩山谷，牧人趕着羊群走過木橋。";
const meta = { title: "測試書", author: "作者" } as Parameters<typeof buildIdmlWith>[0]["meta"];
const inFont = (font: string, text: string): string => `</CharacterStyleRange><CharacterStyleRange><Properties><AppliedFont type="string">${font}</AppliedFont></Properties><Content>${text}</Content>`;
const words = (text: string): string => run(text);
const VERTICAL = '<StoryPreference StoryOrientation="Vertical"/>';

async function make(body: string, { styles = "", map = "", titles = [] as number[], printed = [LINE] } = {}) {
  const idml = await makeIdml({ pages: 1, styles, map, stories: { body }, items: [{ page: 0, story: "body", box: [40, 60, 360, 540] }] });
  const pdf = fakePdf([printed.map((text, i): [number, number, string] => [40, 80 + i * 30, text])]);
  const built = await buildIdmlWith({ book: await readIdml({ idml, pdf }), pdf, meta, structure: titles.map((index) => ({ index, role: "h1" as const })) }, await nodeImageProcessor());
  const zip = await JSZip.loadAsync(built.epub);
  const pages = await Promise.all(Object.keys(zip.files).filter((one) => /chapter_\d+\.xhtml$/.test(one)).map((one) => zip.file(one)!.async("string")));
  expect(built.report.flatMap(({ code }) => (["conservation-failed", "note-mismatch"].includes(code) ? [code] : []))).toEqual([]);
  return { html: pages.join(""), built, item: (code: string) => built.report.find((one) => one.code === code) };
}

describe("a sign by its font and code", () => {
  it.each([
    ["²", "Wingdings 2", "◈"], ["\uf0b2", "Wingdings2", "◈"], ["n", "Wingdings", "■"], ["\uf07d", "Wingdings 3", "▶"], ["n", "ITC Zapf Dingbats", "■"], ["a", "Symbol", "α"], ["•", "Wingdings", "➓"],
    ["❖", "Zapf Dingbats", "❖"], ["n", "ZapfDingbats BT", "■"], ["n", "ITC Zapf Dingbats Std", "■"],
    ["×", "Symbol Std", "×"], ["÷", "Symbol", "÷"], ["©", "Symbol", "©"], ["•", "Symbol", "•"], ["\uf0b4", "Symbol", "×"], ["´", "Symbol", "×"],
  ])("%s of %s is %s", (letter, font, sign) => expect(signOf(letter, font)).toBe(sign));
  it.each([["²", "Noto Serif"], ["C", "Apple Symbols"], ["n", "Segoe UI Symbol"]])("%s of %s is a letter", (letter, font) => expect(signOf(letter, font)).toBe(letter));
  it("lies on its side in a line that runs down, unless it is set upright", () => {
    const font = ["AppliedFont", "Wingdings 3"] as const;
    expect(withSigns("}", new Map([font]), true).text).toBe("▼");
    expect(withSigns("}", new Map([font]), false).text).toBe("▶");
    expect(withSigns("}", new Map([font, ["Tatechuyoko", "true"]]), true).text).toBe("▶");
  });
});

describe("a title in the table of contents", () => {
  it.each([["◆山谷", "山谷"], ["◈ 山谷 ◈", "山谷"], ["壹 ◈ 山谷", "壹 山谷"], ["○ 山谷", "山谷"], ["○○事件", "○○事件"], ["①山谷", "①山谷"], ["❶ 山谷", "❶ 山谷"], ["我♥山谷", "我♥山谷"], ["《山谷》", "《山谷》"], ["◆", ""], ["・山谷・", "山谷"], ["・山谷", "・山谷"], ["阿爾・山谷", "阿爾・山谷"]])("of %s is %s", (title, own) => expect(withoutSigns(title)).toBe(own));
});

describe("a book with signs", () => {
  const wing = (text: string): string => inFont("Wingdings 2", text);
  it("has them in its text, its captions and its notes", async () => {
    const caption = `<ParagraphStyle Self="ParagraphStyle/caption" Name="圖說" PointSize="8"/>`;
    const note = `</CharacterStyleRange><CharacterStyleRange><Footnote><ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body"><CharacterStyleRange>${wing("²").slice("</CharacterStyleRange>".length + "<CharacterStyleRange>".length)}</CharacterStyleRange><CharacterStyleRange><Content>橋名</Content></CharacterStyleRange></ParagraphStyleRange></Footnote>`;
    const { html } = await make(para(`${wing("²")}${words(" 木橋舊貌")}`, { style: "caption", size: 8 }) + para(`${words("晨霧")}${wing("²")}${words("籠罩山谷")}${note}`), { styles: caption });
    expect(html).toContain("◈ 木橋舊貌");
    expect(html).toContain("晨霧◈籠罩山谷");
    expect(html).toContain("◈橋名");
    expect(html).not.toMatch(/²|2 木橋/);
  });
  it("keeps what is really set higher", async () => {
    const { html } = await make(para(`${words("牧場有五百m²")}${words("大")}`));
    expect(html).toContain("m²");
  });
  it("takes the font from the styles too", async () => {
    const { html } = await make(para(`</CharacterStyleRange><CharacterStyleRange AppliedCharacterStyle="CharacterStyle/sign"><Content>²</Content>${words(LINE)}`), { styles: `<CharacterStyle Self="CharacterStyle/sign" Name="sign"><Properties><AppliedFont type="string">Wingdings 2</AppliedFont></Properties></CharacterStyle>` });
    expect(html).toContain(`◈${LINE}`);
  });
  it("has the sign of its bullets", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/item" Name="item" PointSize="10" LeftIndent="20" FirstLineIndent="-10" BulletsAndNumberingListType="BulletList"><Properties><BulletChar BulletCharacterType="UnicodeWithFont" BulletCharacterValue="178"/><BulletsFont type="string">Wingdings 2</BulletsFont></Properties></ParagraphStyle>`;
    const { html } = await make(["橋上的牧人", "橋下的流水", "橋邊的燈塔"].map((text) => para(text, { style: "item" })).join(""), { styles });
    expect(html).toContain("◈");
    expect(html).not.toContain("²");
  });
  it("has a dot for the bullets of fonts whose signs no one has listed", async () => {
    const styles = `<ParagraphStyle Self="ParagraphStyle/item" Name="item" PointSize="10" LeftIndent="20" FirstLineIndent="-10" BulletsAndNumberingListType="BulletList"><Properties><BulletChar BulletCharacterType="UnicodeWithFont" BulletCharacterValue="110"/><BulletsFont type="string">Village Dingbats</BulletsFont></Properties></ParagraphStyle>`;
    const { html } = await make(["橋上的牧人", "橋下的流水", "橋邊的燈塔"].map((text) => para(text, { style: "item" })).join(""), { styles });
    expect(html).toContain("<li>橋上的牧人");
    expect(html).not.toMatch(/n橋|>n/);
  });
  it("has them in what is hidden too, so that nothing seems lost", async () => {
    const hidden = `</CharacterStyleRange><CharacterStyleRange AppliedConditions="off"><Properties><AppliedFont type="string">Wingdings 2</AppliedFont></Properties><Content>²</Content>`;
    const { html, item } = await make(para(`${words(LINE)}${hidden}`), { map: `<Condition Self="off" Visible="false"/>` });
    expect(html).not.toContain("◈");
    expect(item("left-out-hidden")).toMatchObject({ detail: expect.stringContaining("◈") });
  });
  it("counts where a tab stands after them", async () => {
    const lines = ["北岸燈塔街", "二二三四五", "村口木橋旁"].map((text) => `${inFont("Wingdings", "*\t")}${words(text)}`);
    const read = await readIdml({ idml: await makeIdml({ pages: 1, stories: { body: lines.map((one) => para(one)).join("") }, items: [{ page: 0, story: "body", box: [40, 60, 360, 540] }] }), pdf: fakePdf([[[40, 80, "北岸燈塔街"]]]) });
    expect(read.paragraphs.map(({ tab, inlines }) => [tab, textOf({ inlines }).slice(0, tab)])).toEqual(Array.from({ length: 3 }, () => ["🖂".length, "🖂"]));
  });
  it("leaves out one that no one knows, and tells its page and font", async () => {
    const { html, item } = await make(para(`${wing("ÿ")}${words(LINE)}`));
    expect(html).toContain(LINE);
    expect(html).not.toContain("ÿ");
    expect(item("unknown-signs")).toMatchObject({ level: "yellow", message: expect.stringContaining("Wingdings 2 U+00FF"), pages: [1] });
  });
  it("tells of one no reader may have", async () => {
    expect((await make(para(`${inFont("Wingdings", "\uf096")}${words(LINE)}`))).item("rare-signs")).toMatchObject({ level: "yellow", pages: [1] });
  });
  it("turns the pointing ones with a line that runs down", async () => {
    expect((await make(VERTICAL + para(`${inFont("Wingdings 3", "\uf07d")}${words(LINE)}`))).html).toContain(`▼${LINE}`);
  });
  it("keeps those of a title in the text alone", async () => {
    const { html, built } = await make(para(`${wing("¿")}${words("山谷")}`, { size: 20 }) + para(LINE), { titles: [0], printed: ["山谷", LINE] });
    expect(html).toMatch(/<h1[^>]*>◆山谷<\/h1>/);
    expect(built.outline.map(({ title }) => title)).toEqual(["山谷"]);
  });
});
