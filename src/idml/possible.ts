import type { ParaInfo } from "../types.js";
import { DATE, bodyLook, nameAfterNumber } from "./headings.js";
import { append, mainOf } from "./lists.js";
import { lettersOf } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { fontOf } from "./title-groups.js";

/** Lines that may be titles, which nothing sure tells, set alike. */
export interface PossibleTitles {
  /** The place of the first in the book. */
  id: number;
  /** Their positions in `IdmlBook.infos`. */
  own: number[];
}

const MOST = 20;
/** So many lines in a font of their own may be titles, where nearly all that is set so are such lines. */
const [ALIKE, SHARE] = [3, 0.8];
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

/** The lines of a book that may be titles nothing took for one, never to be made such unasked. `isOut` tells what is of no chapter or in a box, and `plain` has those only the name of their style calls titles. */
export function possibleTitles(infos: ParaInfo[], paragraphs: BookPara[], isOut: (at: number) => boolean, plain: ReadonlySet<number> = new Set()): PossibleTitles[] {
  const { size: body } = bodyLook(infos);
  // With no title at all, each such line of the book may be one.
  const from = infos.findIndex(({ headingLevel }) => headingLevel > 0);
  if (!body) return [];
  const isText = (at: number): boolean => !paragraphs[at]!.isPicture && textOf(paragraphs[at]!).trim() !== "";
  const texts = infos.flatMap(({ index }) => ((index > from || plain.has(index)) && isText(index) ? [index] : []));
  const again = titlesAgain(infos);
  const looks = new Map<string, number[]>();
  const fonts = new Map(texts.map((at) => [at, fontOf(paragraphs[at]!)]));
  const letters = new Map<string, number>();
  for (const at of texts) if (!infos[at]!.headingLevel) letters.set(fonts.get(at)!, (letters.get(fonts.get(at)!) ?? 0) + textOf(paragraphs[at]!).length);
  const bodyFont = mainOf(letters);
  const faceOf = (at: number): string => `${paragraphs[at]!.styleName}|${paragraphs[at]!.size}|${fonts.get(at)!}`;
  /** The paragraphs in another font than the text, by how they are set, and the short lines among them that stand alone. */
  const faces = new Map<string, number[]>();
  const alone = new Set<number>();
  for (const [i, at] of texts.entries()) {
    const para = paragraphs[at]!;
    const text = textOf(para).trim();
    const isOther = !infos[at]!.headingLevel && fonts.get(at) !== bodyFont;
    if (isOther) append(faces, faceOf(at), at);
    if (infos[at]!.headingLevel) continue;
    // What was a title by its style is offered whatever it looks like, not to be lost unseen.
    const isPlain = plain.has(at);
    if (!isPlain && (para.isCaption || para.isByline || para.isUnderTitle || para.table !== null || para.look.mark !== null || para.align === "align-right")) continue;
    if (!isPlain && ([...text].length > MOST || text.includes("\n") || ENDS.test(text) || STARTS.test(text) || DATE.test(text) || !/\p{L}/u.test(text))) continue;
    const besides = [texts[i - 1], texts[i + 1]].filter((one) => one !== undefined);
    const isTitleLike = isPlain || (para.bold && besides.every((one) => !paragraphs[one]!.bold)) || (para.size ?? 0) >= LARGER * body || CALLED.test(text);
    // Two together are of a letter or a poem.
    const isAlone = !isTitleLike && isOther && besides.every((one) => infos[one]!.headingLevel || faceOf(one) !== faceOf(at));
    if ((!isTitleLike && !isAlone) || (!isPlain && (again.has(at) || isOut(at)))) continue;
    if (isTitleLike) append(looks, `${para.styleName}|${para.size}|${para.bold}`, at);
    else alone.add(at);
  }
  for (const [face, all] of faces) {
    const own = all.filter((at) => alone.has(at));
    if (own.length >= ALIKE && own.length >= all.length * SHARE) looks.set(face, own);
  }
  return [...looks.values()].map((own) => ({ id: own[0]!, own })).sort((a, b) => a.id - b.id);
}
