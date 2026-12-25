import type { Element } from "@xmldom/xmldom";
import { CHAPTER_WORDING, chapterNumber, isEndMark } from "../rules/chapter-numbers.js";
import { opensPart } from "../rules/unnumbered-headings.js";
import { withoutTitleMarks } from "../text/title-marks.js";
import { hasBreak } from "./breaks.js";
import { styleHeadingKind, type HeadingKind, type StyleResolver } from "./styles.js";
import { isTabName } from "./tab-names.js";
import { A, VML, ancestor, contentElements, isNs, isPageBreak, paraStyleId } from "./xml.js";

const TITLE_MAX_CHARS = 40;
/** Counters of chapters, while a lone other, as 「第一集」 by itself, may number the book in a series. */
const CHAPTER_UNITS = new Set(["章", "回", "話", "话"]);

const holdsPageBreak = (p: Element): boolean => [...contentElements(p)].some(isPageBreak);

const isPicture = (element: Element): boolean => isNs(element, A, "blip") || isNs(element, VML, "imagedata");

const showsPicture = (p: Element): boolean => [...contentElements(p)].some(isPicture);

export interface TitleChapters {
  /** Those that open a chapter, as Heading 1 does. */
  chapters: number[];
  /** Those that may, or are the book's title after other pages, or a second line of the heading above. */
  unsure: number[];
}

/**
 * The positions of paragraphs in Word's Title style that open a chapter and do not name the book:
 * those worded as a preface or a numbered chapter, and any new one after the chapters have begun.
 */
export function titleChapters(elements: Element[], styles: StyleResolver, textOf: (p: Element, index: number) => string): TitleChapters {
  const found: TitleChapters = { chapters: [], unsure: [] };
  const kinds = elements.map((p) => (ancestor(p, "tbl") ? null : styleHeadingKind(styles, paraStyleId(p))));
  if (!kinds.includes("title")) return found;
  const breaksPage = (p: Element): boolean => styles.pageBreakBefore(p) || holdsPageBreak(p);
  const lines = elements.flatMap((p, index) => {
    const text = textOf(p, index).trim();
    const name = withoutTitleMarks(text);
    if (!text || (kinds[index] === "title" && (isTabName(p, styles) || isEndMark(name)))) return [];
    return [{ index, kind: kinds[index]!, text, name, number: kinds[index] === null ? null : chapterNumber(name) }];
  });
  const isNumbered = ({ name, number }: (typeof lines)[number]): boolean =>
    number !== null &&
    (CHAPTER_UNITS.has(number.unit) ||
      name.replace(CHAPTER_WORDING, "").trim() !== "" ||
      lines.some((other) => other.kind === "title" && other.number?.unit === number.unit && other.number.n !== number.n));
  const names = new Set<string>();
  let hasHeading = false;
  let hasNumbered = false;
  let last: { index: number; kind: HeadingKind } | null = null;
  for (const line of lines) {
    const { index, kind, text, name, number } = line;
    // Two together, with no picture or new page between them, are lines of one title.
    const isNext: boolean =
      last !== null &&
      !styles.pageBreakBefore(elements[index]!) &&
      !hasBreak(elements[index]!, "before", isPicture) &&
      !showsPicture(elements[last.index]!) &&
      !hasBreak(elements[last.index]!, "after", isPicture) &&
      !elements.slice(last.index + 1, index).some((p) => breaksPage(p) || showsPicture(p));
    const isSecondLine = isNext && last!.kind === "title";
    const isUnderHeading = isNext && last!.kind !== null && last!.kind !== "title";
    last = line;
    if (kind === null) continue;
    if (kind !== "title") {
      // The book's own title may come after a preface.
      hasHeading ||= !opensPart(name);
      hasNumbered ||= number !== null;
      continue;
    }
    if (opensPart(name) || isNumbered(line)) {
      found.chapters.push(index);
      hasHeading ||= number !== null;
      hasNumbered ||= number !== null;
      continue;
    }
    const isNew = !names.has(name) && Array.from(text).length <= TITLE_MAX_CHARS;
    if (hasHeading && isNew && !isSecondLine) ((hasNumbered || names.size) && !isUnderHeading ? found.chapters : found.unsure).push(index);
    names.add(name);
  }
  return found;
}
