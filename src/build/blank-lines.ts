import type { ReportItem } from "../types.js";

/** Two body paragraphs in a row and the blank ones Word has between them. */
export interface Spacing {
  blanks: number;
  /** The second paragraph's index, and its place as an author would look it up. */
  paragraph: number;
  at: string;
}


/** Reports blank lines that stand out from the manuscript's own spacing, as the EPUB drops them all. */
export function droppedBlankLines(spacings: Spacing[]): ReportItem[] {
  // The spacing of most paragraphs is how the manuscript sets them apart, not a break in the story.
  const sorted = spacings.map(({ blanks }) => blanks).sort((a, b) => a - b);
  const usual = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
  const found = spacings.filter(({ blanks }) => blanks > usual);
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
