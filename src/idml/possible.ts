import type { ParaInfo } from "../types.js";
import { DATE, bodyLook, nameAfterNumber } from "./headings.js";
import { append } from "./lists.js";
import { lettersOf } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";

/** Lines that may be titles, which nothing sure tells, set alike. */
export interface PossibleTitles {
  /** The place of the first in the book. */
  id: number;
  /** Their positions in `IdmlBook.infos`. */
  own: number[];
}

const MOST = 20;
/** So much larger than the text a line may be a title. */
const LARGER = 1.08;
const ENDS = /[。，、；：！？,;:!?.…⋯」』”’]$/;
/** A dash before whoever is quoted, or the dot of a list. */
const STARTS = /^(?:[—–―─]|[•·●○▪■◆])/;
/** What a small part of a book is called, with or without a name after it. */
const CALLED = /^(?:番外|後記|尾聲|楔子|附錄|編按)(?:篇|[〇零一二三四五六七八九十\d]+)?(?=$|[\s：:・·—─–\-｜|])/;

/** The lines that only say again the title of the chapter they are in, or that of another with its number, unlike what many chapters call a part. */
function titlesAgain(infos: ParaInfo[]): Set<number> {
  const top = Math.min(...infos.flatMap(({ headingLevel }) => headingLevel || []));
  const numbered = new Set(infos.flatMap(({ headingLevel, text }) => (headingLevel === top && nameAfterNumber(text) ? [lettersOf(text)] : [])));
  const over: { level: number; letters: string }[] = [];
  const again = new Set<number>();
  for (const { index, headingLevel: level, text } of infos) {
    const letters = lettersOf(text);
    if (!level) {
      if (numbered.has(letters) || over.some((title) => title.letters === letters)) again.add(index);
      continue;
    }
    while (over.length && over.at(-1)!.level >= level) over.pop();
    over.push({ level, letters });
  }
  return again;
}

/** The lines of a book that may be titles nothing took for one, never to be made such unasked. `isOut` tells what is of no chapter or in a box. */
export function possibleTitles(infos: ParaInfo[], paragraphs: BookPara[], isOut: (at: number) => boolean): PossibleTitles[] {
  const { size: body } = bodyLook(infos);
  // With no title at all, each such line of the book may be one.
  const from = infos.findIndex(({ headingLevel }) => headingLevel > 0);
  if (!body) return [];
  const isText = (at: number): boolean => !paragraphs[at]!.isPicture && textOf(paragraphs[at]!).trim() !== "";
  const texts = infos.flatMap(({ index }) => (index > from && isText(index) ? [index] : []));
  const again = titlesAgain(infos);
  const looks = new Map<string, number[]>();
  for (const [i, at] of texts.entries()) {
    const para = paragraphs[at]!;
    const text = textOf(para).trim();
    if (infos[at]!.headingLevel || para.isCaption || para.isByline || para.isUnderTitle || para.table !== null || para.look.mark !== null || para.align === "align-right") continue;
    if ([...text].length > MOST || text.includes("\n") || ENDS.test(text) || STARTS.test(text) || DATE.test(text) || !/\p{L}/u.test(text)) continue;
    const isApart = para.bold && [texts[i - 1], texts[i + 1]].every((beside) => beside === undefined || !paragraphs[beside]!.bold);
    if ((isApart || (para.size ?? 0) >= LARGER * body || CALLED.test(text)) && !again.has(at) && !isOut(at)) append(looks, `${para.styleName}|${para.size}|${para.bold}`, at);
  }
  return [...looks.values()].map((own) => ({ id: own[0]!, own }));
}
