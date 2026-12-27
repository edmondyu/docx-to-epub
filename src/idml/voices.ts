import { HAS_LETTERS } from "../text/letters.js";
import type { ReportItem } from "../types.js";
import { append, mainOf } from "./lists.js";
import type { BookPara } from "./read.js";
import { joined, textOf } from "./stories.js";
import type { Inline, Marks } from "./types.js";

/** Whole paragraphs that go from one colour to another and back so many times are of two voices. */
const TURNS = 6;

/** How what is said ends, as the names of books and places in a list do not. */
const SAID = /[。！？!?…⋯」』”.]\s*$/;

type Run = Extract<Inline, { kind: "text" }>;
const runsIn = ({ inlines }: BookPara): Run[] => inlines.filter((one): one is Run => one.kind === "text" && !one.isAuto && HAS_LETTERS.test(one.text));
/** The colour of all of a paragraph, "" for black, and none where it has more than one. */
function colourOf(para: BookPara): string | undefined {
  const own = new Set(runsIn(para).map(({ marks }) => marks.fill ?? ""));
  return own.size === 1 ? [...own][0] : undefined;
}

/**
 * Tells by fonts what print tells by colours, which a book on e-paper does not show: another voice by 楷體, or in bold where the text is in 楷體,
 * and a word among others in bold. `text` is the running text of the book as it comes, with no titles. Its runs have no colours after this.
 */
export function settleColours(text: BookPara[], all: BookPara[], body: number, tell: (level: ReportItem["level"], code: string, message: string, own: BookPara[]) => ReportItem[]): ReportItem[] {
  const fonts = new Map<string, number>();
  for (const para of text) for (const { marks, text: said } of runsIn(para)) fonts.set(marks.font, (fonts.get(marks.font) ?? 0) + said.length);
  const isKai = mainOf(fonts) === "k";
  const turns = new Map<string, number>();
  const byColour = new Map<string, BookPara[]>();
  let last: string | undefined;
  for (const para of text) {
    const colour = para.size === body && para.align === null && para.look.mark === null ? colourOf(para) : undefined;
    if (colour === undefined) continue;
    append(byColour, colour, para);
    if (last !== undefined && last !== colour) for (const one of [last, colour]) if (one) turns.set(one, (turns.get(one) ?? 0) + 1);
    last = colour;
  }
  const isSaid = (own: BookPara[]): boolean => own.filter((para) => SAID.test(textOf(para))).length * 2 > own.length;
  // The voice with the most to say is as the text is, whatever its colour.
  const usual = mainOf(new Map([...byColour].map(([colour, own]) => [colour, own.length])));
  const voices = [...turns].filter(([colour, count]) => count >= TURNS && colour !== usual && isSaid(byColour.get(colour)!)).flatMap(([colour]) => byColour.get(colour)!);
  const isVoice = new Set(voices);
  const remark = (para: BookPara, change: (run: Run) => Partial<Marks>): void => {
    para.inlines = para.inlines.map((one) => (one.kind === "text" ? { ...one, marks: { ...one.marks, ...change(one) } } : one));
  };
  for (const para of voices) remark(para, () => (isKai ? { bold: true } : { font: "k" }));
  const stressed = text.filter((para) => {
    if (isVoice.has(para)) return false;
    const runs = runsIn(para);
    const lengthOf = (own: Run[]): number => own.reduce((sum, one) => sum + one.text.trim().length, 0);
    const coloured = new Set<Inline>(runs.filter(({ marks }) => marks.fill && !marks.bold && !marks.link));
    if (!coloured.size || lengthOf(runs.filter(({ marks }) => marks.fill)) * 2 >= lengthOf(runs)) return false;
    remark(para, (run) => (coloured.has(run) ? { bold: true } : {}));
    return true;
  });
  for (const para of all) if (para.inlines.some((one) => one.kind === "text" && one.marks.fill)) {
    para.inlines = joined(para.inlines.map((one) => {
      if (one.kind !== "text" || !one.marks.fill) return one;
      const { fill: _, ...marks } = one.marks;
      return { ...one, marks };
    }));
  }
  return [
    ...tell("yellow", "colour-voices", `有 ${voices.length} 段正文用另一種顏色分辨，可能是另一個人說話，EPUB 改用${isKai ? "粗體" : "楷體"}，請核對`, voices),
    ...tell("green", "colour-stress", `有 ${stressed.length} 段正文有用顏色突出的字，EPUB 改用粗體`, stressed),
  ];
}
