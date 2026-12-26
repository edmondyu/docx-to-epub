import { describe, expect, it } from "vitest";
import { readIdml } from "../../src/idml/index.js";
import { FRAME, LINES, TITLE, plain } from "../helpers/make-book.js";
import { fakePdf, makeIdml, para } from "../helpers/make-idml.js";

const [A, B, C] = LINES;
const content = (text: string): string => `<Content>${text}</Content>`;

/** The words of each paragraph, and the blank lines before it. */
async function read(story: string): Promise<[string, number][]> {
  const idml = await makeIdml({ pages: 1, styles: TITLE, stories: { s: story + para(C) }, items: [{ page: 0, box: FRAME, story: "s" }] });
  const { paragraphs } = await readIdml({ idml, pdf: fakePdf([[A, B, C].map(plain)]) });
  return paragraphs.map(({ inlines, blanks }) => [inlines.map((one) => (one.kind === "text" ? one.text : "")).join(""), blanks]);
}

// InDesign may write the end of a paragraph into the text, as U+2029, where indd-utils writes <Br/>.
describe("U+2029 in the text of an IDML that InDesign exported", () => {
  it("leaves a blank line where <Br/> follows it", async () => {
    expect(await read(para(`${content(`${A}\u2029`)}<Br/>${content(B)}`))).toEqual([[A, 0], [B, 1], [C, 0]]);
  });

  it("ends a paragraph in the middle of the text", async () => {
    expect(await read(para(content(`${A}\u2029${B}`)))).toEqual([[A, 0], [B, 0], [C, 0]]);
    // An instruction to InDesign may stand among the words.
    expect(await read(para(content(`<?ACE 7?>${A}\u2029${B}`)))).toEqual([[A, 0], [B, 0], [C, 0]]);
  });

  it("ends a paragraph in words that are kept from the parser", async () => {
    expect(await read(para(content(`<![CDATA[${A}\u2029${B}]]>`)))).toEqual([[A, 0], [B, 0], [C, 0]]);
    // There, what looks like the sign's number is words.
    expect(await read(para(content("<![CDATA[甲&#x2029;乙]]>")))).toEqual([["甲&#x2029;乙", 0], [C, 0]]);
  });

  it("is what <Br/> is", async () => {
    expect(await read(para(`${content(A)}<Br/><Br/>${content(B)}`))).toEqual([[A, 0], [B, 1], [C, 0]]);
  });
});
