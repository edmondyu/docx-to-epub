import { reviewChapterNumbers, type HeadingLevel } from "./rules/chapter-numbers.js";
import { unnumberedLines } from "./rules/unnumbered-headings.js";
import { chapterMark, listLines } from "./report.js";
import type { ParaInfo, ReportItem, StructureLabel } from "./types.js";

/** Fewer headings than this over more text than this is a book whose chapters are not styled. */
const HEADINGS_MIN = 3;
const LONG_TEXT_CHARS = 30_000;
const MISSED_MIN = 3;
const LISTED_MAX = 100;
const TITLE_MAX_CHARS = 40;

/** Bold centred short lines that open a page, likely titles missing a heading style. */
function unstyledTitles(paragraphs: ParaInfo[]): ParaInfo[] {
  return paragraphs.filter((para, i) => {
    const previous = paragraphs[i - 1];
    const chars = Array.from(para.text.trim()).length;
    return (
      para.headingLevel === 0 &&
      para.bold &&
      para.centered &&
      chars > 0 &&
      chars <= TITLE_MAX_CHARS &&
      // The break may sit in an otherwise empty paragraph just above.
      (para.pageBreakBefore || (previous?.pageBreakBefore === true && !previous.text.trim()))
    );
  });
}

/** What the author would find the paragraphs by: the chapter each is in, and its text. */
function listed(found: ParaInfo[], paragraphs: ParaInfo[], headings: HeadingLevel[]): string {
  const top = Math.min(...headings.map(({ level }) => level));
  const chapters = new Set(headings.filter(({ level }) => level === top).map(({ index }) => index));
  const wanted = new Set(found);
  const lines: string[] = [];
  let chapter = "";
  for (const para of paragraphs) {
    const text = para.text.replace(/\s+/g, " ").trim();
    if (chapters.has(para.index) && text) chapter = chapterMark(text);
    if (wanted.has(para)) lines.push(`${chapter}「${text}」`);
  }
  return listLines(lines, LISTED_MAX, "段");
}

/**
 * Whether Word's own headings can be trusted, and the report on lines that read as titles but are no heading.
 * `unsure` are paragraphs in the Title style that may be titles of chapters, and `labels` the calls on paragraphs already made, on which nothing is left to ask.
 */
export function headingReport(
  paragraphs: ParaInfo[],
  unsure: number[],
  labels: StructureLabel[] = [],
): { isConsistent: boolean; items: ReportItem[] } {
  const known = paragraphs.flatMap(({ index, headingLevel, text }) => (headingLevel && text.trim() ? [{ index, level: headingLevel }] : []));
  // Several Heading 2s with no Heading 1 are chapters styled one level down, while a lone one says little.
  const hasChapters = known.some(({ level }) => level === 1) || known.filter(({ level }) => level === 2).length > 1;
  const suspects = unstyledTitles(paragraphs);
  const numbered = reviewChapterNumbers(paragraphs, known).added;
  const missed = numbered.filter(({ level }) => level <= 2);
  const chars = paragraphs.reduce((sum, { text }) => sum + text.trim().length, 0);
  const isTooFew = known.filter(({ level }) => level <= 2).length < HEADINGS_MIN && chars > LONG_TEXT_CHARS;
  const hasMissed = missed.length >= MISSED_MIN;
  const isConsistent = hasChapters && suspects.length === 0 && !hasMissed && !isTooFew;

  const settled = new Set(labels.map(({ index }) => index));
  const levels = new Map(known.map(({ index, level }) => [index, level]));
  for (const { index, role } of labels) {
    if (role === "body") levels.delete(index);
    else levels.set(index, Number(role[1]) as HeadingLevel["level"]);
  }
  const headings = [...levels].map(([index, level]) => ({ index, level }));
  const pick = (lines: { index: number }[]): ParaInfo[] => {
    const indexes = new Set(lines.map(({ index }) => index));
    return paragraphs.filter(({ index }) => indexes.has(index) && !settled.has(index));
  };
  const items: ReportItem[] = [];
  const open = pick([...suspects, ...(hasMissed ? missed : [])]);
  if (!isConsistent) {
    items.push({
      level: "yellow",
      code: "headings-inconsistent",
      message: "章節標題樣式不齊全，請確認目錄",
      paragraph: [...suspects, ...missed].find(({ index }) => !settled.has(index))?.index,
      detail: open.length ? `有 ${open.length} 段像章名，但沒有標題樣式：\n${listed(open, paragraphs, headings)}` : undefined,
    });
  }
  const others = pick([...(hasMissed ? [] : numbered), ...unnumberedLines(paragraphs, [...headings, ...numbered]), ...unsure.map((index) => ({ index }))]).filter((line) => !open.includes(line));
  if (others.length) {
    items.push({
      level: "yellow",
      code: "possible-headings",
      message: `有 ${others.length} 段獨立短句像章名，但沒有「標題 1」至「標題 3」樣式，現時不在目錄；如是章名，請在 Word 套用`,
      paragraph: others[0]!.index,
      detail: listed(others, paragraphs, headings),
    });
  }
  return { isConsistent, items };
}
