import type { ParaInfo } from "../types.js";
import { TITLE_CHARS, type Level } from "./headings.js";
import { lettersOf, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { textOf } from "./stories.js";
import { DEEPEST } from "./title-groups.js";

/** So many letters at the end of a paragraph tell the page that has them. */
const TAIL = 8;
/** The text of a piece has a sentence at least so long. */
const TEXT_CHARS = 20;
/** Who wrote a piece, before the name or after it. */
const [BEFORE, AFTER] = [/^(?:撰?文|撰|作者|文字|採訪|整理|口述|[編翻]?譯)\s*[／/｜|:：]\s*\S/, /^[\p{L}·‧・．.、\s]{2,24}[\s／/｜|](?:著|撰文?|文|作|[編翻]?譯)$/u];
const DOTTED = /^◎\s*[\p{L}·‧・．.、]{2,12}(?:\s*[（(][^（）()]+[）)])?$/u;
/** A line of a quotation, of where it is from, or of a dedication. */
const NO_TITLE = /[。，、；：,;:…⋯]$|^[—–―─]|^(?:謹?獻給|謹以|謹此|僅以)/;

/**
 * Finds the titles of pieces within a chapter, as a report or a letter: first on a page, with a line of who wrote it right under, and its text after that.
 * Each becomes a title under that of its chapter, set on `infos`. Gives them, and those signed so that are not first on a page or have no text there, which may be titles.
 */
export function settleSignedTitles(infos: ParaInfo[], paragraphs: BookPara[], { print, offset, listed, sections, isOut }: { print: Pick<PrintedPage, "letters">[]; offset: number; listed: ReadonlySet<number>; sections: ReadonlySet<number>; isOut: (at: number) => boolean }): { signed: Set<number>; maybe: Set<number> } {
  const texts = infos.filter(({ text, index }) => text || paragraphs[index]!.isPicture).map(({ index }) => index);
  const saidOf = (at: number | undefined): string => (at === undefined ? "" : textOf(paragraphs[at]!).trim());
  const dotted = new Map<string, number>();
  for (const at of texts) if (DOTTED.test(saidOf(at))) dotted.set(saidOf(at), (dotted.get(saidOf(at)) ?? 0) + 1);
  // What many pieces have after such a sign, as ◎材料, is no name.
  const isSignature = (text: string): boolean => text.length <= TITLE_CHARS && (BEFORE.test(text) || AFTER.test(text) || dotted.get(text) === 1);
  const isFirst = (i: number): boolean => {
    const [at, before] = [texts[i]!, texts[i - 1]];
    const { page } = paragraphs[at]!;
    if (before === undefined) return true;
    // The paragraph before may go on to this page.
    const tail = lettersOf(saidOf(before)).slice(-TAIL);
    return paragraphs[before]!.page < page && (paragraphs[before]!.isPicture || !tail || !print[page + offset]?.letters.includes(tail));
  };
  const signed = new Set<number>();
  const maybe = new Set<number>();
  /** The level of the chapter that a line is in: of a title the printed contents has, or that is first on its page. */
  let chapter = 0;
  for (const [i, at] of texts.entries()) {
    const { headingLevel } = infos[at]!;
    if (headingLevel) {
      if (!sections.has(at) && (listed.has(at) || !chapter || headingLevel <= chapter || isFirst(i))) chapter = headingLevel;
      continue;
    }
    const [para, text, by, next] = [paragraphs[at]!, saidOf(at), texts[i + 1], texts[i + 2]];
    if (!chapter || by === undefined || !isSignature(saidOf(by)) || infos[by]!.headingLevel || paragraphs[by]!.page !== para.page) continue;
    if (para.isPicture || para.isCaption || para.isByline || para.table !== null || para.look.mark !== null || text.length > TITLE_CHARS || NO_TITLE.test(text) || isSignature(text) || !/\p{L}/u.test(text) || isOut(at)) continue;
    const hasText = next !== undefined && paragraphs[next]!.page === para.page && !infos[next]!.headingLevel && !paragraphs[next]!.isPicture && saidOf(next).length >= TEXT_CHARS && /[。！？]/.test(saidOf(next));
    if (!hasText || !isFirst(i)) {
      maybe.add(at);
      continue;
    }
    infos[at]!.headingLevel = Math.min(DEEPEST, chapter + 1) as Level;
    signed.add(at);
  }
  return { signed, maybe };
}
