import type { ReportItem } from "../types.js";

/** Two body paragraphs in a row and the blank ones Word has between them. */
export interface Spacing {
  blanks: number;
  /** The second paragraph's index, place and text. */
  paragraph: number;
  at: string;
  text: string;
}

/** Spacing used this often is how the manuscript sets paragraphs apart, not a break in the story. */
const HABIT_SHARE = 0.2;
const LISTED_MAX = 10;
const PREVIEW_CHARS = 20;

/** Reports blank lines that stand out from the manuscript's own spacing, as the EPUB drops them all. */
export function droppedBlankLines(spacings: Spacing[]): ReportItem[] {
  const tally = new Map<number, number>();
  for (const { blanks } of spacings) tally.set(blanks, (tally.get(blanks) ?? 0) + 1);
  const usual = Math.max(0, ...[...tally].filter(([, n]) => n >= spacings.length * HABIT_SHARE).map(([blanks]) => blanks));
  const found = spacings.filter(({ blanks }) => blanks > usual);
  if (!found.length) return [];
  const lines = found.slice(0, LISTED_MAX).map(({ blanks, at, text }) => {
    const chars = Array.from(text.replace(/\s+/g, " "));
    return `${at}之前空 ${blanks} 行：${chars.slice(0, PREVIEW_CHARS).join("")}${chars.length > PREVIEW_CHARS ? "⋯⋯" : ""}`;
  });
  if (found.length > LISTED_MAX) lines.push(`另有 ${found.length - LISTED_MAX} 處`);
  return [
    {
      level: "yellow",
      code: "blank-lines-dropped",
      message: `有 ${found.length} 處空行可能用來分隔場景，EPUB 不會保留；如要分隔，請在該處加入一行「＊＊＊」`,
      paragraph: found[0]!.paragraph,
      detail: lines.join("\n"),
    },
  ];
}
