import { describe, expect, it } from "vitest";
import { inlinesHtml, type InlineContext } from "../../src/idml/inline.js";
import { PLAIN } from "../../src/idml/marks.js";
import type { Inline } from "../../src/idml/types.js";

const text = (words: string, isSlanted = false, font = PLAIN.font): Inline => ({ kind: "text", text: words, marks: { ...PLAIN, italic: isSlanted, font } });
const html = (inlines: Inline[], ctx: Partial<InlineContext> = {}): string =>
  inlinesHtml(inlines, { dominantFont: "m", isFangsongUsual: false, isBoldUsual: false, note: () => "", ...ctx });

describe("slanted words", () => {
  it("are in 楷體 where they are Chinese, with their signs and numbers", () => {
    expect(html([text("他說："), text("「等了 3 天……」", true)])).toBe('他說：<span class="kfont">「等了 3 天……」</span>');
  });

  it("take along a sign or a number that is set apart from them", () => {
    expect(html([text("「", true), text("……晨霧……"), text("」", true)])).toBe('<span class="kfont">「</span>……晨霧……<span class="kfont">」</span>');
    expect(html([text("1945", true), text("年", true)])).toBe('<span class="kfont">1945</span><span class="kfont">年</span>');
    expect(html([text("1945", true)])).toBe('<span class="italic">1945</span>');
  });

  it("stay slanted where they are foreign, also among Chinese", () => {
    expect(html([text("Amanita muscaria", true)])).toBe('<span class="italic">Amanita muscaria</span>');
    expect(html([text("學名是 A. muscaria var. 1，常見", true)])).toBe('<span class="kfont">學名是</span><span class="italic"> A. muscaria var. 1</span><span class="kfont">，常見</span>');
  });

  it("are so in a title too, which has no other font, nor one for its signs alone", () => {
    const isHeading = true;
    expect(html([text("晨霧 Mist", true)], { isHeading })).toBe('<span class="kfont">晨霧</span><span class="italic"> Mist</span>');
    expect(html([text("晨霧", false, "k")], { isHeading })).toBe('<span class="kfont">晨霧</span>');
    expect(html([text("晨霧", false, "g"), text("！", false, "k")], { isHeading })).toBe("晨霧！");
  });

  it("stay as they are in a book set in 楷體", () => {
    expect(html([text("晨霧", true, "k")], { dominantFont: "k" })).toBe('<span class="italic">晨霧</span>');
  });

  it("have the style of captions in a caption, where only foreign words set apart are slanted", () => {
    const isCaption = true;
    expect(html([text("山谷的 A 圖", true)], { isCaption })).toBe("山谷的 A 圖");
    expect(html([text("山谷的毒菇（"), text("Amanita", true), text("）")], { isCaption })).toBe('山谷的毒菇（<span class="italic">Amanita</span>）');
    expect(html([text("Photo by A. B.", true)], { isCaption })).toBe('<span class="italic">Photo by A. B.</span>');
  });
});
