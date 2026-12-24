import type { ReportItem } from "../types.js";

/** Two body paragraphs in a row and the blank ones Word has between them. */
export interface Spacing {
  blanks: number;
  /** The second paragraph's place, as an author would look it up. */
  at: string;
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

/** Reports blank lines that stand out from the manuscript's own spacing, as the EPUB drops them all. */
export function droppedBlankLines(spacings: Spacing[]): ReportItem[] {
  const chapters = new Map<number, Spacing[]>();
  for (const spacing of spacings) {
    const own = chapters.get(spacing.chapter);
    if (own) own.push(spacing);
    else chapters.set(spacing.chapter, [spacing]);
  }
  const usualInBook = gapAt(spacings, 1 - HABIT_SHARE);
  // The gap between most paragraphs of a chapter is how it is set, not a break in the story.
  const usual = new Map([...chapters].map(([chapter, own]) => [chapter, Math.max(usualInBook, gapAt(own, 0.5))]));
  const found = spacings.filter(({ blanks, chapter }) => blanks > usual.get(chapter)!);
  if (!found.length) return [];
  return [
    {
      level: "yellow",
      code: "blank-lines-dropped",
      message: `有 ${found.length} 處空行可能用來分隔場景，EPUB 不會保留；如要分隔，請在該處加入一行「＊＊＊」`,
      detail: found.map(({ blanks, at }) => `${at}之前空 ${blanks} 行`).join("\n"),
    },
  ];
}
