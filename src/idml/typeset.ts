import type { ReportItem } from "../types.js";
import { holds, type Layout } from "./layout.js";
import { pagesOf } from "./lists.js";
import { NOTED, lettersOf, reachIn, type PageMatch, type Place, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { isRun, runsOf, textOf } from "./stories.js";
import type { Inline, StoryPara } from "./types.js";

/** A line that ends no further than this from the edge of its frame, in its own size and from where its last letter begins, is full. */
const FULL = 1.6;
/** What is within this share of the size of the running text is of it. */
const SAME = 0.05;
/** So many letters tell where a line ends on a page the paragraph goes on to, or as few as this where they stand there once. */
const TAIL = 8;
const TAIL_MIN = 3;
/** A long paragraph may go on over so many pages. */
const PAGES = 2;
/** A line that ends in a number apart from its words. */
const NUMBERED = /[\s.．·…⋯_]\d[\d,.]*\s*$/;
/** Letters this many times as long together as the frame go over a line in any script. */
const RUNNING = 2;
/** What a sentence or a line that is whole ends with. */
const ENDS = /[。！？!?；;：:」』”’）)》〉…⋯]\s*$/;

interface Print {
  print: PrintedPage[];
  layout: Layout;
  match: PageMatch;
  isVertical: boolean;
  /** The stories set in vertical lines, whatever the rest is. */
  upright: Set<string>;
  /** The size of the running text. */
  body: number;
}

/** Where the last of the first letters of a paragraph is printed, which begins at `place` and has so many letters on that page. */
function endOf(print: PrintedPage[], { page, at }: Place, reach: number, letters: string): Place | null {
  const [most, least] = [Math.min(TAIL, letters.length), Math.min(TAIL_MIN, letters.length)];
  // Print may have another form of a letter.
  for (let length = most; length >= least && length; length -= 1) {
    const tail = letters.slice(-length);
    if (letters.length <= reach) {
      // The numbers of its notes, which are of print alone, put it off.
      const from = at + letters.length - length;
      const found = print[page]!.letters.indexOf(tail, from);
      if (found >= 0 && found <= from + NOTED) return { page, at: found + length - 1 };
      continue;
    }
    for (let on = page + 1; on <= page + PAGES; on += 1) {
      const printed = print[on]?.letters ?? "";
      const found = printed.indexOf(tail);
      if (found >= 0 && (length === TAIL || printed.indexOf(tail, found + 1) < 0)) return { page: on, at: found + length - 1 };
    }
  }
  return null;
}

/** Whether lines are of a list such as that of the contents, each with its number at the far edge. */
const isListed = (lines: string[], at: number): boolean => NUMBERED.test(lines[at]!) && [at - 1, at + 1].some((near) => NUMBERED.test(lines[near] ?? ""));

/** Whether what a line break stood between are words of Latin script, which need a space for it but after a hyphen. */
const isBetweenWords = (before: string, after: string): boolean => /[!-\u024f–—][“”‘’]*$/.test(before) && /^[“”‘’]*[!-\u024f]/.test(after) && !/(?:\S[-–—]|\/)$|(?:\/\/|www\.)\S*$/.test(before);
/** An address that ends here, or whose next part cannot be told from words after it. */
const ADDRESS = /(?:\/\/|www\.)\S*[^\s/?&=._%-]$/;

/** The stories with text that goes on by itself from line to line, and so shows how long a line is; others may have a frame made to fit them. */
function runningStories(paragraphs: BookPara[], layout: Layout, upright: Set<string>): Set<string> {
  const extents = new Map<string, number>();
  for (const { story, box } of layout.frames) extents.set(story, Math.max(extents.get(story) ?? 0, upright.has(story) ? box.y1 - box.y0 : box.x1 - box.x0));
  return new Set(paragraphs.filter((para) => textOf(para).split("\n").some((line) => lettersOf(line).length * (para.size ?? 0) > RUNNING * (extents.get(para.story) ?? Infinity))).map(({ story }) => story));
}

/**
 * Joins what is broken into lines by hand only because the line is full in print, which a screen has no use for.
 * A break after a line with room left, as in a poem, is meant, and so may be any in a title or in small print.
 */
export function joinFullLines(paragraphs: BookPara[], { print, layout, match, upright, body }: Print, numberOf: (page: number) => number | null): ReportItem[] {
  const pages: number[] = [];
  const running = runningStories(paragraphs, layout, upright);
  for (const para of paragraphs) {
    const { size, place, inlines, story } = para;
    if (para.align || para.table !== null || para.isPicture || !running.has(story) || !size || !place || Math.abs(size - body) > SAME * body || !inlines.some(({ kind }) => kind === "break")) continue;
    const reach = reachIn(print, place, para);
    const lines = textOf(para).split("\n");
    /** The page the line before a break is on, where it is full. */
    const fullOn = (index: number): number | null => {
      const before = textOf({ inlines: inlines.slice(0, index) });
      if (ENDS.test(before) || ADDRESS.test(before) || /\n\s*$/.test(before) || isListed(lines, before.split("\n").length - 1)) return null;
      const after = textOf({ inlines: inlines.slice(index + 1) });
      if (!after.trim() || /^\s/.test(after)) return null;
      const end = endOf(print, place, reach, lettersOf(before));
      if (!end) return null;
      const [x, y] = [print[end.page]!.x[end.at]!, print[end.page]!.y[end.at]!];
      const frame = layout.frames.find((one) => one.story === story && one.page === end.page - match.offset && holds(one.box, x, y, size));
      if (!frame || (frame.columns ?? 1) > 1) return null;
      return (upright.has(story) ? frame.box.y1 - y : frame.box.x1 - x) <= FULL * size ? frame.page : null;
    };
    para.inlines = inlines.flatMap((one, index): Inline[] => {
      const page = one.kind === "break" ? fullOn(index) : null;
      if (page === null) return [one];
      pages.push(page);
      const near = inlines.slice(0, index).filter(isRun).at(-1);
      return near && isBetweenWords(near.text, textOf({ inlines: inlines.slice(index + 1) })) ? [{ ...near, text: " " }] : [];
    });
  }
  if (!pages.length) return [];
  return [{ level: "green", code: "lines-joined", message: `有 ${pages.length} 處句子因排滿一行而手動換行，已接回同一段`, pages: pagesOf(pages.flatMap((page) => numberOf(page) ?? [])) }];
}

/** A dash of one sign, as print may draw it two letters wide; one between numbers or Latin words is of another kind. */
const ONE_DASH = /(?<![─\p{Script=Latin}\p{N}])(?<![\p{Script=Latin}\p{N}]\s+(?=─\s+[\p{Script=Latin}\p{N}]))─(?![─\p{Script=Latin}\p{N}])/gu;
const BETWEEN_WORDS = /(?<=\p{Script=Han})─(?=\p{Script=Han})/gu;
/** From a letter before it to the one after, a dash two letters wide takes this many times their size, and one of one letter less. */
const WIDE = 2.7;

/** Writes the dash that print draws two letters wide from one sign as two signs, as it is wanted on a screen. */
export function widenDashes(paragraphs: BookPara[], notes: Map<string, StoryPara[]>, { print, isVertical }: Pick<Print, "print" | "isVertical">): void {
  const widths: number[] = [];
  for (const para of paragraphs) {
    const { place, size } = para;
    if (!place || !size) continue;
    const text = textOf(para);
    const { letters, x, y } = print[place.page]!;
    const [line, along] = isVertical ? [x, y] : [y, x];
    for (const { index } of text.matchAll(BETWEEN_WORDS)) {
      const at = place.at + lettersOf(text.slice(0, index)).length;
      if (letters.slice(at - 1, at + 1) === lettersOf(text[index - 1]! + text[index + 1]!) && Math.abs(line[at]! - line[at - 1]!) < 1) widths.push((along[at]! - along[at - 1]!) / size);
    }
  }
  if (!widths.length || widths.filter((width) => width >= WIDE).length * 2 <= widths.length) return;
  for (const para of [...paragraphs, ...[...notes.values()].flat()]) {
    const text = runsOf(para);
    // What is beside a dash may be in a run of another look.
    const dashes = new Set([...text.matchAll(ONE_DASH)].map(({ index }) => index));
    if (!dashes.size) continue;
    let start = 0;
    para.inlines = para.inlines.map((one) => {
      if (!isRun(one)) return one;
      const from = start;
      start += one.text.length;
      return { ...one, text: one.text.replace(/─/g, (dash, at: number) => (dashes.has(from + at) ? "——" : dash)) };
    });
  }
}
