import type { BlankLines, ReportItem } from "../types.js";

/** Two body paragraphs in a row and the blank ones Word has between them. */
export interface Spacing extends BlankLines {
  /** Which chapter it is in, as each may be spaced its own way. */
  chapter: number;
}

/** A gap this common in the book is a way of setting paragraphs, wherever it is found. */
const HABIT_SHARE = 0.2;

/** The gap at `share` of the way up from the smallest. */
function gapAt(spacings: Spacing[], share: number): number {
  const sorted = spacings.map(({ blanks }) => blanks).sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) * share)] ?? 0;
}

/** The blank lines that stand out from the manuscript's own spacing, which may be scene breaks. */
export function unusualBlankLines(spacings: Spacing[]): BlankLines[] {
  const chapters = new Map<number, Spacing[]>();
  for (const spacing of spacings) {
    const own = chapters.get(spacing.chapter);
    if (own) own.push(spacing);
    else chapters.set(spacing.chapter, [spacing]);
  }
  const usualInBook = gapAt(spacings, 1 - HABIT_SHARE);
  // The gap between most paragraphs of a chapter is how it is set, not a break in the story.
  const usual = new Map([...chapters].map(([chapter, own]) => [chapter, Math.max(usualInBook, gapAt(own, 0.5))]));
  return spacings
    .filter(({ blanks, chapter }) => blanks > usual.get(chapter)!)
    .map(({ paragraph, blanks, at }) => ({ paragraph, blanks, at }));
}

/** Where the blank lines are, one to a line. */
export const blankLinesDetail = (found: BlankLines[]): string => found.map(({ blanks, at }) => `${at}之前空 ${blanks} 行`).join("\n");

/** Reports unusual blank lines, as the EPUB drops them all until the author chooses. */
export function droppedBlankLines(found: BlankLines[]): ReportItem[] {
  if (!found.length) return [];
  return [
    {
      level: "yellow",
      code: "blank-lines-dropped",
      message: `有 ${found.length} 處空行可能用來分隔場景，EPUB 不會保留；如要分隔，請選擇保留，或在 Word 該處加入一行「＊＊＊」`,
      detail: blankLinesDetail(found),
    },
  ];
}
