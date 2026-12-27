import { describe, expect, it } from "vitest";
import { levelOf } from "../../src/idml/weights.js";
import { LINES, make, plain } from "../helpers/make-book.js";
import { para } from "../helpers/make-idml.js";

const run = (text: string, attributes = ""): string => `<CharacterStyleRange AppliedCharacterStyle="CharacterStyle/$ID/[No character style]" ${attributes}><Content>${text}</Content></CharacterStyleRange>`;
const line = (...runs: string[]): string => `<ParagraphStyleRange AppliedParagraphStyle="ParagraphStyle/body">${runs.join("")}</ParagraphStyleRange>`;
const entry = (style: string): string => `<CompositeFontEntry FontStyle="${style}"><Properties><AppliedFont type="string">MSungHK</AppliedFont></Properties></CompositeFontEntry>`;
const fonts = `<Fonts>${[["text", "Light"], ["stress", "Medium"]].map(([name, style]) => `<CompositeFont Self="CompositeFont/${name}" Name="${name}">${entry(style!)}</CompositeFont>`).join("")}</Fonts>`;

/** A book mostly set in one font, with a word in another among it. */
async function bookOf(usual: string, other: string, heavier = 0, letters = 1200): Promise<string> {
  const long = LINES[0].repeat(Math.ceil(letters / LINES[0].length));
  const story = line(run(long, usual)) + (heavier ? line(run(LINES[2].repeat(Math.ceil(heavier / LINES[2].length)), other)) : "") + line(run("村口的", usual), run("燈籠", other), run("亮了整夜。", usual));
  return (await make([{ story, print: [plain(long), plain("村口的燈籠亮了整夜。", 1)] }], { fonts })).html;
}
const isBold = (html: string): boolean => /<span class="bold">燈籠/.test(html);
const [text, stress] = ["text", "stress"].map((name) => `AppliedFont="CompositeFont/${name}"`) as [string, string];
const styled = (style: string): string => `AppliedFont="MSungHK" FontStyle="${style}"`;

describe("the weight of a font", () => {
  it("is told by the name of its style", () => {
    expect(["Light", "$ID/Regular", "", "Medium", "W3", "W5", "DB", "Bold", "細明"].map(levelOf)).toEqual([300, 400, 400, 500, 300, 500, 600, 700, null]);
  });

  it("makes bold what is two steps heavier than the text", async () => {
    expect(isBold(await bookOf(text, stress))).toBe(true);
    expect(isBold(await bookOf(styled("W3"), styled("W5")))).toBe(true);
    expect(isBold(await bookOf(styled("Regular"), styled("Medium")))).toBe(false);
  });

  it("tells nothing where much of the text is as heavy, or where there is little text", async () => {
    expect(isBold(await bookOf(text, stress, 900))).toBe(false);
    expect(isBold(await bookOf(text, stress, 0, 300))).toBe(false);
  });
});

describe("Chinese letters leant over", () => {
  it("are slanted as those of any other way are", async () => {
    const { html } = await make([{ story: line(run("村口的"), run("燈籠", 'ShataiMagnification="20"'), run("亮了整夜。")) + para(LINES[1]), print: [plain("村口的燈籠亮了整夜。"), plain(LINES[1], 1)] }]);
    expect(html).toContain('<span class="kfont">燈籠</span>');
  });
});
