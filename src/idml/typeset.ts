import type { ReportItem } from "../types.js";
import { holds, type Layout } from "./layout.js";
import { pagesOf } from "./lists.js";
import { NOTED, lettersOf, reachIn, type PageMatch, type Place, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { isRun, textOf } from "./stories.js";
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
/** What ends a quotation. */
const CLOSES = /[」』”’]\s*$/;

interface Print {
  print: PrintedPage[];
  layout: Layout;
  match: PageMatch;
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
      // What is quoted may well end where the line does, but where there are several lines, each is meant.
      const isQuoted = CLOSES.test(before);
      if ((ENDS.test(before) && !(isQuoted && lines.length === 2)) || ADDRESS.test(before) || /\n\s*$/.test(before) || isListed(lines, before.split("\n").length - 1)) return null;
      const after = textOf({ inlines: inlines.slice(index + 1) });
      if (!after.trim() || /^\s/.test(after) || (isQuoted && /^[「『“‘]/.test(after))) return null;
      const end = endOf(print, place, reach, lettersOf(before));
      if (!end) return null;
      const [x, y] = [print[end.page]!.x[end.at]!, print[end.page]!.y[end.at]!];
      const frame = layout.frames.find((one) => one.story === story && one.page === end.page - match.offset && holds(one.box, x, y, size));
      if (!frame || (frame.columns ?? 1) > 1) return null;
      const signs = isQuoted ? /[\p{P}\p{S}\s]*$/u.exec(before)![0].trim().length : 0;
      return (upright.has(story) ? frame.box.y1 - y : frame.box.x1 - x) <= (FULL + signs) * size ? frame.page : null;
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

/** The signs that a file may have one of for a dash that print draws two letters wide. */
const DASHES = ["─", "—", "―"];
/** A dash that is always two letters wide, which few fonts for reading have. */
const TWO_EM = "\u2e3a";
/** A dash this many times as long as it is high, or longer, takes the room of two letters. */
const WIDE = 1.25;
/** The letter next to a dash is looked for past so many signs. */
const NEAR = 8;
/** So many letters on either side tell which of the printed dashes one is, or as few as this together. */
const BESIDE = 4;
const BESIDE_MIN = 3;
const HAN_NUMERAL = "[〇○零一二三四五六七八九十百]";
/** What a range from one number to another has before its dash, a lone Han numeral being as likely a word, and what it has after. */
const RANGE_FROM = new RegExp(`(?:\\p{N}|${HAN_NUMERAL}{2}|(?:\\p{N}|${HAN_NUMERAL})\\s*[年月日時頁章節回歲])$`, "u");
const RANGE_TO = new RegExp(`^(?:第?(?:\\p{N}|${HAN_NUMERAL})|[)）])`, "u");
const WORD = /[\p{Script=Latin}\p{N}]/u;

/** The text of a paragraph with a sign for whatever else is in it, so that nothing apart seems side by side. */
const spacedText = ({ inlines }: Pick<StoryPara, "inlines">): string => inlines.map((one) => (isRun(one) ? one.text : one.kind === "note" ? "" : "\n")).join("");

/** Where one of a sign stands alone, but for one alone on its line and a pair with a line break between them. */
function dashesIn(text: string, sign: string): number[] {
  return [...text.matchAll(new RegExp(`(?<![─—―]\\n*)${sign}(?!\\n*[─—―])`, "g"))].map(({ index }) => index).filter((index) => !/(?:^|\n)\s*$/.test(text.slice(0, index)) || !/^\s*(?:\n|$)/.test(text.slice(index + 1)));
}

/** What a dash is used for, as a book may well have one of a range, between Latin words or with a space beside it shorter than the others. */
function useOf(text: string, index: number): "spaced" | "range" | "latin" | "other" {
  const [before, after] = [text.slice(0, index), text.slice(index + 1)];
  if (/\S[^\S\n]+$/.test(before) || /^[^\S\n]/.test(after)) return "spaced";
  if (RANGE_FROM.test(before.trimEnd()) && RANGE_TO.test(after.trimStart())) return "range";
  return WORD.test(lettersOf(before.slice(-NEAR)).slice(-1)) && WORD.test(lettersOf(after.slice(0, NEAR)).slice(0, 1)) ? "latin" : "other";
}

/** The letters on either side of a dash, and whether it is drawn two letters wide where that is known. */
interface Beside {
  before: string;
  after: string;
  isWide: boolean | null;
  hasGap: boolean;
  /** Which of the printed pages it is on. */
  page: number;
}

/** Those of the printed dashes that stand between the same letters, on the page nearest to where the text is; or else on one beside it those with as many on one side, as a page may draw its words out of order. */
function printedAt(printed: Beside[], text: string, index: number, page: number | null): Beside[] {
  const before = lettersOf(text.slice(0, index)).slice(-BESIDE);
  const after = lettersOf(text.slice(index + 1)).slice(0, BESIDE);
  if (before.length + after.length < BESIDE_MIN) return [];
  const away = (one: Beside): number => (page === null ? 0 : Math.abs(one.page - page));
  const nearest = (all: Beside[]): Beside[] => {
    const least = Math.min(...all.map(away));
    return all.filter((one) => away(one) === least);
  };
  // At the edge of a page there are fewer to go by.
  const between = printed.filter((one) =>
    one.before.length + one.after.length >= BESIDE_MIN &&
    (one.before.endsWith(before) || (one.before.length < BESIDE && before.endsWith(one.before))) &&
    (one.after.startsWith(after) || (one.after.length < BESIDE && after.startsWith(one.after))));
  if (between.length) return nearest(between);
  return page === null ? [] : nearest(printed.filter((one) => away(one) <= 1 && ((before.length === BESIDE && one.before === before) || (after.length === BESIDE && one.after === after))));
}

/** Writes each dash that print draws two letters wide from one sign as two, as it is wanted on a screen; one that cannot be measured goes by the most of its sign and use. */
export function widenDashes(paragraphs: BookPara[], notes: Map<string, StoryPara[]>, { print, match }: Pick<Print, "print" | "match">): void {
  const printed = print.flatMap(({ letters, dashes = [] }, page) => dashes.map(({ at, length, hasGap }): Beside => ({
    before: letters.slice(Math.max(0, at - BESIDE), at),
    after: letters.slice(at, at + BESIDE),
    isWide: length === null ? null : length >= WIDE,
    hasGap,
    page,
  })));
  const pages = new Map<StoryPara, number>(paragraphs.map((para) => [para, para.page + match.offset]));
  const paras = [...paragraphs, ...[...notes.values()].flat()];
  // What is beside a dash may be in a run of another look, so it is found in the text of them all.
  const alike = new Map<string, { para: StoryPara; index: number; isWide: boolean | null }[]>();
  for (const para of paras) {
    const text = spacedText(para);
    for (const sign of DASHES) {
      for (const index of dashesIn(text, sign)) {
        const own = printedAt(printed, text, index, pages.get(para) ?? null);
        const use = useOf(text, index);
        const isWide = own.length && own.every((one) => one.isWide === own[0]!.isWide) ? own[0]!.isWide : null;
        // Room beside it that the text has no space for is taken up by the dash.
        const isOverGap = use === "other" && own.length > 0 && own.every(({ hasGap }) => hasGap);
        alike.set(sign + use, [...(alike.get(sign + use) ?? []), { para, index, isWide: isWide ?? (isOverGap || null) }]);
      }
    }
  }
  const wide = new Map<StoryPara, Set<number>>();
  for (const dashes of alike.values()) {
    const isMostly = dashes.filter(({ isWide }) => isWide).length > dashes.filter(({ isWide }) => isWide === false).length;
    for (const { para, index, isWide } of dashes) if (isWide ?? isMostly) wide.set(para, (wide.get(para) ?? new Set<number>()).add(index));
  }
  for (const para of paras) {
    let start = 0;
    para.inlines = para.inlines.map((one) => {
      const from = start;
      start += spacedText({ inlines: [one] }).length;
      return isRun(one) ? { ...one, text: one.text.replace(/[─—―\u2e3a]/g, (dash, at: number) => (dash === TWO_EM || wide.get(para)?.has(from + at) ? "——" : dash)) } : one;
    });
  }
}
