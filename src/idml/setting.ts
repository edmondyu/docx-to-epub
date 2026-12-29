import { ANSWER_SPACE, answered } from "./answers.js";
import { PROSE, TITLE_CHARS } from "./headings.js";
import { areaOf, holds, overlap } from "./layout.js";
import { append, mainOf, middleOf } from "./lists.js";
import { lettersOf, nearestPage, reachIn, type PrintedPage } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { labelsIn, wideOf, type Label } from "./rows.js";
import { textOf } from "./stories.js";
import type { PrintFont, StoryPara, TextFrame } from "./types.js";

/** How the running text of a book is set in print, which other paragraphs are told apart from. Widths are in letters of its size. */
export interface Usual {
  size: number;
  left: number;
  right: number;
  /** How far in the first lines begin. */
  first: number;
  /** How much further apart its paragraphs are than its lines. */
  gap: number;
  /** From one line to the next. */
  pitch: number;
  colour: string;
  /** How much further in the first lines of a style begin than the file says, as some are set in by their punctuation. */
  extra: Map<string, number>;
  /** The short lines that print has at the end of a line, as a date after a letter, where the file does not say so. */
  ends: Set<BookPara>;
  /** How far in the other lines of those begin that are set in to a letter of the first. */
  hangs: Map<BookPara, number>;
  /** Those of one line in print, which their first line alone sets in. */
  alone: Set<BookPara>;
  /** The lines of poems, told by their letters or by a frame of their own, each with how far in print sets it, in letters. */
  verses?: Map<BookPara, number>;
  /** How much further than its lines print has a paragraph from the one before it. */
  gaps?: Map<BookPara, number>;
}

/** What tells a paragraph from the running text. */
export interface Setting {
  classes: string[];
  /** How far in its first line begins, in letters, where nothing else sets it in. */
  first: number;
  /** The spaces its first line began with, which its place stands for; those of its other lines are more than these. */
  spaces: number;
  /** Whether a line is drawn beside it. */
  isRuled: boolean;
  /** Set in or aligned, so that blank lines around it are of its own. */
  isApart: boolean;
  /** What it begins with that is apart from the rest of it, as the name of whoever says it. */
  label?: Label;
  /** Whether the space above it is room for an answer. */
  isAnswered?: boolean;
}

/** Set in by this many letters or more, a paragraph is no longer running text; as sizes are rounded, a little under one. */
const SET_IN = 0.9;
const HALF = 0.5;
/** A first line set in this far, in letters, is no usual one. */
const FAR_IN = 2.5;
/** Letters this much larger than those of the text tell the lines of a poem. */
const VERSE_SIZE = 1.08;
/** A frame set in further than this, in letters, stands beside the text and not in it. */
const VERSE_IN = 6;
/** So much of a frame is beside a line that is along it. */
const BARRED = 0.8;
/** Lines this far apart, in letters, are not the same. */
const NEXT_LINE = 0.7;
/** So many paragraphs of a style tell how print sets it. */
const MEASURED = 3;
/** Of the running text's size, more than this is no smaller print. */
export const SMALL = 0.92;
/** Gaps this much alike, in letters, are the same. */
const SAME_GAP = 0.3;
/** First lines set in by less than this take one letter, and others two. */
const TWO_LETTERS = 1.5;
/** Letters this far from the next, in letters, are of other words. */
const APART = 3;
/** A line at the end begins this far or further into its frame. */
const END_SHARE = 0.4;
/** A blank line, in letters of the EPUB's text. */
const BLANK_LINE = 1.7;

const keyOf = ({ look, size }: BookPara): string => [look.left, look.right, look.first, size].join();
/** The spaces a paragraph is typed with before its first word, in letters. */
const spacesOf = (para: BookPara): number => /^[\u3000\u2003]*/.exec(textOf(para).replace(/^\n+/, ""))![0].length;
const isText = (para: BookPara): boolean => para.table === null && !para.isPicture && !para.isCaption;
const isRunning = (para: BookPara): boolean => para.align === null && isText(para) && para.look.mark === null;

/** How long a text is to read: its Chinese letters and the words of any other script. */
const wordsOf = (text: string): number => text.match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu)?.length ?? 0;

const pairOf = (before: BookPara, para: BookPara, blanks = para.blanks): string => [keyOf(before), before.look.after, keyOf(para), para.look.before, blanks].join("|");
/** The lowest of so many letters at either end of a paragraph tells where its line stands, whatever is raised among them. */
const LINE_END = 7;
/** Gaps between paragraphs set alike are the same where they differ by less than this, as print moves them a little to fill its pages. */
const ALIKE = 0.75;
/** What the last sentence of a paragraph ends with. */
const ENDED = /[。！？!?」』”）)⋯…]\s*$/;
/** Two paragraphs further apart than this, in letters, have something else between them. */
const GAP_MOST = 8;
/** So few letters off the line before a text are its number or a large initial. */
const INITIAL_MOST = 3;

/** Measures how far print has paragraphs from those before them, as a blank line may be of any height, and what is usual for those set alike. */
function gapsIn(paragraphs: BookPara[], print: PrintedPage[], isVertical: boolean, size: number): { gaps: Map<BookPara, number>; usualGaps: Map<string, number> } {
  const pitches = new Map<string, number[]>();
  const apart = new Map<BookPara, { pair: string; far: number; line: number | null; hasBlank: boolean; isSpaced: boolean }>();
  const isDown = (from: number, to: number): number => (isVertical ? from - to : to - from);
  paragraphs.forEach((para, i) => {
    if (!para.place || !para.size || !isText(para)) return;
    const page = print[para.place.page]!;
    const across = isVertical ? page.x : page.y;
    // The number of a note stands on either side of a line that runs down.
    const lowest = (letters: number[]): number => (isVertical ? middleOf(letters.filter((one) => one - Math.min(...letters) <= NEXT_LINE * para.size!)) : Math.max(...letters));
    const { at: start } = para.place;
    const end = start + lettersOf(textOf(para)).length;
    const along = isVertical ? page.y : page.x;
    const nextFrom = (from: number): number | undefined => linesOf(para, page, isVertical, end - from, from)[1]?.from;
    // The number of a verse stands raised before its first letter, as a large initial may stand lower than it.
    const beside = nextFrom(start);
    const from = beside !== undefined && beside - start <= INITIAL_MOST && along[beside]! > along[beside - 1]! ? beside : start;
    const next = nextFrom(from);
    const first = lowest(across.slice(from, Math.min(from + LINE_END, end, next ?? Infinity)));
    const second = next === undefined ? null : lowest(across.slice(next, next + LINE_END).filter((one) => Math.abs(one - across[next]!) <= NEXT_LINE * para.size!));
    const line = second !== null && isDown(first, second) > 0 ? isDown(first, second) : null;
    if (line !== null) for (const kind of [keyOf(para), `${para.size}`]) append(pitches, kind, line);
    const before = paragraphs[i - 1];
    if (!before?.place || before.story !== para.story || !isText(before)) return;
    // A paragraph may go on over the page, and the number of a note may stand after it.
    const said = lettersOf(textOf(before)).slice(-LINE_END);
    const at = said ? page.letters.lastIndexOf(said, start - said.length) : -1;
    const isFound = at >= 0 && start - said.length >= at && start - at - said.length <= LINE_END;
    if (!isFound && (before.place.page !== para.place.page || before.place.at >= start)) return;
    const far = isDown(lowest(isFound ? across.slice(at, at + said.length) : across.slice(Math.max(before.place.at, start - LINE_END), start)), first);
    const hasBlank = !!para.blanks || /^\s*\n/.test(textOf(para));
    const isSpaced = before.look.after + para.look.before > 0;
    if (far > 0 && far < GAP_MOST * size) apart.set(para, { pair: pairOf(before, para), far, line, hasBlank, isSpaced });
  });
  const gaps = new Map<BookPara, number>();
  const alike = new Map<string, number[]>();
  for (const [para, { pair, far, line, hasBlank, isSpaced }] of apart) {
    const own = pitches.get(keyOf(para));
    const isKnown = line !== null || (own?.length ?? 0) >= MEASURED;
    const lines = isKnown ? own : pitches.get(`${para.size}`);
    // The pitch of others may not be that of one of a line: with no blank line the file tells better, unless it has no space for its style at all.
    if (!lines || (line === null && !hasBlank && (isSpaced || !isKnown))) continue;
    const usual = middleOf(lines);
    // Two lines far from as usual have something else between them.
    const gap = Math.max(0, (far - (line !== null && Math.abs(line - usual) < HALF * size ? line : usual)) / size);
    // Print moves paragraphs apart by less than a line where the file has no space: a picture is between them.
    if (!hasBlank && !isSpaced && gap > usual / size + HALF) continue;
    gaps.set(para, gap);
    append(alike, pair, gap);
  }
  const usualGaps = new Map([...alike].filter(([, all]) => all.length >= MEASURED).map(([pair, all]) => [pair, middleOf(all)]));
  for (const [para, gap] of gaps) {
    const usual = usualGaps.get(apart.get(para)!.pair);
    // Those that print has right under each other, as in a list, stay so.
    if (usual !== undefined && gap >= SAME_GAP && Math.abs(gap - usual) < ALIKE) gaps.set(para, usual);
  }
  // Those that a page or a column parts are as far apart as the others.
  paragraphs.forEach((para, i) => {
    const before = paragraphs[i - 1];
    if (!before || gaps.has(para) || before.story !== para.story || !isText(before) || !isText(para) || !(para.blanks || before.look.after + para.look.before > 0)) return;
    const usual = usualGaps.get(pairOf(before, para));
    if (usual !== undefined) gaps.set(para, usual);
  });
  return { gaps, usualGaps };
}

/** The first two lines of a paragraph on its first page, by where each begins and where it stands. */
function linesOf(para: BookPara, page: PrintedPage, isVertical: boolean, count = lettersOf(textOf(para)).length, at = para.place!.at): { from: number; start: number; at: number }[] {
  const [along, across] = isVertical ? [page.y, page.x] : [page.x, page.y];
  const end = Math.min(page.letters.length, at + count);
  const lines = [{ from: at, start: along[at]!, at: across[at]! }];
  for (let i = at + 1; i < end && lines.length < 2; i += 1) if (Math.abs(across[i]! - across[i - 1]!) > NEXT_LINE * (para.size ?? 0)) lines.push({ from: i, start: along[i]!, at: across[i]! });
  return lines;
}

/** Whether a paragraph is one short line that ends where its frame does, and begins well within it. */
function isAtEnd(para: BookPara, { letters, x, y }: PrintedPage, frames: TextFrame[], isVertical: boolean): boolean {
  const [along, across] = isVertical ? [y, x] : [x, y];
  const { at } = para.place!;
  const last = at + lettersOf(textOf(para)).length - 1;
  const size = para.size ?? 0;
  if (last <= at || last >= letters.length || Math.abs(across[last]! - across[at]!) > HALF * size) return false;
  // Right after other letters of its line it is the end of another paragraph with the same words.
  if (at > 0 && Math.abs(across[at - 1]! - across[at]!) <= HALF * size && along[at - 1]! < along[at]! && along[at]! - along[at - 1]! < APART * size) return false;
  const frame = frames.find(({ box }) => holds(box, x[at]!, y[at]!, size));
  if (!frame || (frame.columns ?? 1) > 1) return false;
  const [from, to] = isVertical ? [frame.box.y0, frame.box.y1] : [frame.box.x0, frame.box.x1];
  return along[at]! - from > END_SHARE * (to - from) && Math.abs(to - along[last]! - size) < size;
}

/** Works out how the running text is set, from the style with the most words and from where print has them. */
export function usualOf(paragraphs: BookPara[], { print, layout, match, isVertical, framed }: Pick<IdmlBook, "print" | "layout" | "match" | "isVertical" | "framed">): Usual {
  const styles = new Map<string, BookPara[]>();
  for (const para of paragraphs) if (isRunning(para)) append(styles, keyOf(para), para);
  // A list of sources in English has more letters than a text in Chinese that is longer to read.
  const words = new Map([...styles].map(([key, same]) => [key, same.reduce((sum, para) => sum + wordsOf(textOf(para)), 0)]));
  const own = styles.get(mainOf(words) ?? "") ?? [];
  const extra = new Map<string, number>();
  const pitches: number[] = [];
  for (const [key, same] of styles) {
    const found: number[] = [];
    for (const para of same) {
      if (!para.place || !para.size) continue;
      const [first, second] = linesOf(para, print[para.place.page]!, isVertical);
      if (!second) continue;
      found.push((first!.start - second.start) / para.size - para.look.first / para.size - spacesOf(para));
      if (same === own) pitches.push(Math.abs(second.at - first!.at));
    }
    const more = middleOf(found);
    if (found.length >= MEASURED && Math.abs(more) >= HALF) extra.set(key, more);
  }
  const ends = new Set(paragraphs.filter((para) => isRunning(para) && para.place && isAtEnd(para, print[para.place.page]!, layout.frames.filter(({ story, page }) => story === para.story && page === para.place!.page - match.offset), isVertical)));
  const hangs = new Map<BookPara, number>();
  const alone = new Set<BookPara>();
  for (const para of paragraphs) {
    // Where its letters are not found in print, what stands before the sign tells.
    if (!para.place && para.setInHere?.trim()) hangs.set(para, wideOf(para.setInHere));
    if (!para.place || !para.size || !(para.setInHere !== undefined || para.look.first >= FAR_IN * para.size)) continue;
    const [first, second] = linesOf(para, print[para.place.page]!, isVertical);
    if (!second) {
      // One of a line hangs as the others do that are like it.
      if (para.setInHere?.trim()) hangs.set(para, wideOf(para.setInHere));
      // The rest may be on the next page.
      else if (nearestPage(print, lettersOf(textOf(para)), para.place.page) === para.place.page) alone.add(para);
    }
    else if (para.setInHere !== undefined && second.start - first!.start >= HALF * para.size) hangs.set(para, (second.start - first!.start) / para.size);
  }
  const { look, size } = own[0] ?? { look: null, size: null };
  const letter = size || 10;
  // The numbers of its notes stand among its letters in print, by which its end is not found, nor all of it where it is short.
  const isOneLine = (para: BookPara): boolean => {
    const hasNotes = para.inlines.some(({ kind }) => kind === "note");
    if (!para.place) return hasNotes && textOf(para).trim().length <= VERSE_CHARS;
    return linesOf(para, print[para.place.page]!, isVertical).length < 2 && (hasNotes || nearestPage(print, lettersOf(textOf(para)), para.place.page) === para.place.page);
  };
  /** Where the lines of a paragraph begin, whatever its first is set in by. */
  const beginsAt = (para: BookPara): number => Math.min(...linesOf(para, print[para.place!.page]!, isVertical, reachIn(print, para.place!, para)).map(({ start }) => start));
  // What has a line beside it is set in by that.
  const barred = new Set(framed.filter(({ kind }) => kind === "left").flatMap((one) => layout.frames.filter(({ page, box }) => page === one.page && overlap(box, one.box) >= BARRED * areaOf(box)).map(({ story, page }) => `${page}|${story}`)));
  const isBarred = ({ story, page }: BookPara): boolean => barred.has(`${page}|${story}`);
  const verses = new Map([...versesOf(paragraphs, own, letter, isOneLine), ...framedVersesOf(paragraphs.filter((para) => !isBarred(para)), letter, isOneLine, beginsAt)]);
  const colours = new Map<string, number>();
  for (const para of own) colours.set(para.look.colour, (colours.get(para.look.colour) ?? 0) + textOf(para).length);
  const pitch = (middleOf(pitches) || BLANK_LINE * letter) / letter;
  const blanks = middleOf(own.map((para) => para.blanks));
  const { gaps, usualGaps } = gapsIn(paragraphs, print, isVertical, letter);
  const measured = { size: letter, pitch, gaps };
  const isOwn = new Set(own);
  const pairs = new Map<string, number>();
  paragraphs.forEach((para, i) => {
    const before = paragraphs[i - 1];
    if (before && isOwn.has(before) && isOwn.has(para) && para.blanks === blanks) pairs.set(pairOf(before, para), (pairs.get(pairOf(before, para)) ?? 0) + 1);
  });
  const gap = usualGaps.get(mainOf(pairs) ?? "") ?? middleOf(own.map(({ look: { before, after } }) => before + after)) / letter + blanks * pitch;
  // The blank line between two paragraphs of the text is left out where a page ends between them, unless those about it have none either.
  const isTight = (at: number): boolean => {
    const [before, para] = [paragraphs[at - 1], paragraphs[at]];
    return !!before?.place && !!para?.place && before.story === para.story && before.place.page === para.place.page && gapBetween(before, para, measured) < SAME_GAP;
  };
  paragraphs.forEach((para, i) => {
    const before = paragraphs[i - 1];
    if (!before?.place || !para.place || !isOwn.has(before) || !isOwn.has(para) || before.story !== para.story || para.place.page !== before.place.page + 1 || gaps.has(para)) return;
    if (gapBetween(before, para, measured) < SAME_GAP && ENDED.test(textOf(before)) && !isTight(i - 1) && !isTight(i + 1)) gaps.set(para, gap);
  });
  return {
    size: letter, left: look?.left ?? 0, right: look?.right ?? 0, pitch, extra, ends, hangs, alone, verses, gaps,
    first: middleOf(own.map((para) => firstOf(para, extra))),
    gap,
    colour: [...colours].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "",
  };
}

/** The font of most of some paragraphs' letters. */
export function fontOfAll(paragraphs: Pick<StoryPara, "inlines">[]): PrintFont | undefined {
  const counts = new Map<PrintFont, number>();
  for (const { inlines } of paragraphs) for (const one of inlines) if (one.kind === "text") counts.set(one.marks.font, (counts.get(one.marks.font) ?? 0) + one.text.length);
  return mainOf(counts);
}

/** The lines of poems, each a paragraph that begins where those of the text do: two or more together in other letters than the text's, and none of more than a line. */
function versesOf(paragraphs: BookPara[], text: BookPara[], size: number, isOneLine: (para: BookPara) => boolean): Map<BookPara, number> {
  const font = fontOfAll(text);
  const isOther = (para: BookPara): boolean => isRunning(para) && para.look.first >= SET_IN * (para.size || size) && textOf(para).trim() !== "" && ((para.size ?? 0) >= VERSE_SIZE * size || fontOfAll([para]) !== font);
  const verses = new Map<BookPara, number>();
  let group: BookPara[] = [];
  const close = (): void => {
    if (group.length > 1 && group.some(({ place }) => place) && group.every((para) => keyOf(para) === keyOf(group[0]!) && isOneLine(para))) for (const para of group) verses.set(para, para.look.first / (para.size || size));
    group = [];
  };
  for (const para of paragraphs) {
    if (!isOther(para) || (group.length && group[0]!.story !== para.story)) close();
    if (isOther(para)) group.push(para);
  }
  close();
  return verses;
}

/** The lines of poems in a frame of their own that is set in from the text of the page, with where they are from at the end of the line under them. */
function framedVersesOf(paragraphs: BookPara[], size: number, isOneLine: (para: BookPara) => boolean, beginsAt: (para: BookPara) => number): Map<BookPara, number> {
  const stories = new Map<string, BookPara[]>();
  for (const para of paragraphs) append(stories, para.story, para);
  const verses = new Map<BookPara, number>();
  for (const all of stories.values()) {
    const lines = all.slice(0, -1);
    const last = all.at(-1)!;
    if (lines.length < 2 || last.align !== "align-right" || textOf(last).length > VERSE_CHARS || !lines.every((para) => isRunning(para) && para.place && textOf(para).trim() && isOneLine(para))) continue;
    const { page } = lines[0]!.place!;
    const around = paragraphs.filter((para) => para.place?.page === page && para.page === lines[0]!.page && para.story !== last.story && isRunning(para) && !isOneLine(para)).map(beginsAt);
    const inset = (Math.min(...lines.filter(({ place }) => place!.page === page).map(beginsAt)) - Math.min(...around)) / size;
    if (around.length && inset >= SET_IN && inset <= VERSE_IN) for (const para of lines) verses.set(para, inset);
  }
  return verses;
}

/** The classes that say how far paragraphs are apart. */
export const SPACE = /^m-(top|bottom)-(\d+)(?:em(\d+)?)?$/;

const isRight = ({ classes }: Setting): boolean => classes.includes("align-right");

/** How far in the first line of a paragraph begins from its others, in its own letters. */
const firstOf = (para: BookPara, extra: Map<string, number>): number => para.look.first / (para.size || 10) + spacesOf(para) + (extra.get(keyOf(para)) ?? 0);

const inSteps = (value: number, step: number, least: number, most: number): number => Math.min(most, Math.max(least, Math.round(value / step) * step));
/** A letter set in takes up this share of the page, as a fixed width would leave little of a phone's. */
const PER_LETTER = 5;
/** A quotation is set in no further than this, but the lines of a poem may be. */
const QUOTE_MOST = 15;
const VERSE_MOST = 40;
/** The lines of a poem are no longer than this, in letters. */
const VERSE_CHARS = 40;
/** The sheet has a third of the page where 35% would be. */
const threeDigits = (share: number): string => String(share === 35 ? 33 : share).padStart(3, "0");
/** A length as the sheet's classes write it, as 1em50. */
export const lengthName = (em: number): string => `${Math.floor(em)}em${em % 1 ? String(Math.round((em % 1) * 100)).padStart(2, "0") : ""}`;

/** The space between two paragraphs of a story, in letters of the running text. */
const gapBetween = (before: BookPara, para: BookPara, usual: Pick<Usual, "size" | "pitch" | "gaps">): number => usual.gaps?.get(para) ?? (before.look.after + para.look.before) / usual.size + para.blanks * usual.pitch;

/** What tells a paragraph apart by itself, without those around it. */
function settingOf(para: BookPara, usual: Usual): Setting {
  const { look, size } = para;
  const align = para.align ?? (usual.ends.has(para) ? "align-right" : null);
  const letter = size || usual.size;
  const classes: string[] = align ? [align] : [];
  // The first line of a paragraph of one is all of it.
  const isVerse = !!usual.verses?.has(para);
  const isWhole = isVerse || (usual.alone.has(para) && look.first >= FAR_IN * letter && look.first - usual.first * usual.size >= SET_IN * usual.size);
  const own = isWhole ? 0 : firstOf(para, usual.extra);
  const here = usual.hangs.get(para);
  const isHanging = here !== undefined || (look.first <= -HALF * letter && look.left >= HALF * letter);
  const hanging = here ?? -look.first / letter;
  // What a line is set in by spaces counts once, and the spaces go.
  const isVerseLine = isVerse && Math.abs(look.left - usual.left) < HALF * usual.size;
  const inset = isVerseLine ? 0 : (look.left + (here === undefined && (isHanging || isWhole) ? look.first : 0) - usual.left) / usual.size;
  const isSetIn = !align && inset >= SET_IN;
  if (isVerseLine) classes.push(`m-left-${inSteps(usual.verses!.get(para)!, 1, 1, 4)}em`);
  if (isSetIn) {
    const left = inset + (look.first === 0 ? spacesOf(para) : 0);
    const hasShortLines = textOf(para).split("\n").every((line) => line.trim().length <= VERSE_CHARS);
    classes.push(`m-left-${threeDigits(inSteps(left * PER_LETTER, PER_LETTER, PER_LETTER, hasShortLines ? VERSE_MOST : QUOTE_MOST))}per`);
    const right = (look.right - usual.right) / usual.size;
    if (right >= SET_IN) classes.push(`m-right-${threeDigits(inSteps(right * PER_LETTER, PER_LETTER, PER_LETTER, QUOTE_MOST))}per`);
  }
  if (!align) {
    if (isHanging) classes.push(`h-indent-${Math.min(3, Math.max(1, Math.round(hanging)))}em`);
    else if ((isSetIn && (isWhole || look.first === 0)) || (own < HALF && usual.first >= HALF)) classes.push("indent-0");
    else if (own >= HALF && usual.first < HALF) classes.push(own < TWO_LETTERS ? "indent-1em" : "indent-2em");
  }
  if (letter <= SMALL * usual.size) classes.push(`font-0em${inSteps((100 * letter) / usual.size, 5, 80, 90)}`);
  return { classes, first: align || isWhole || isHanging ? 0 : own, spaces: isSetIn && look.first === 0 ? spacesOf(para) : 0, isRuled: look.rules.left, isApart: isSetIn || isVerseLine || look.rules.left || align !== null };
}

const LEFT = /^m-left-(\d+)per$/;
/** The class of what stays on the page of what is under it. */
export const KEPT = "with-next";
/** A line set in this far, as a share of the page, is as one at its end beside another there. */
const FAR_LEFT = 30;
/** So few letters are a name with what its bearer does, or a date. */
const SIGNED_CHARS = 30;
/** What begins with a dash is no signature, whether it tells of a source or is but a line. */
const DASHED = /^\s*[—–―─]/;
/** Where a quotation is from, or who said it: a dash with a name or a title after it, and no sentence but as the title has one. */
const SOURCE = /^\s*[—–―─]+\s*(?=[\p{L}\p{N}\p{Ps}\p{Pi}＜])(?:[《〈「『“][^》〉」』”。]*[》〉」』”]|[^。！？《〈「『“])*$/u;

/** So many letters signed at the end of their line have the others that are set alike signed there. */
const SIGNED = 2;
interface Signed {
  own: BookPara[];
  /** What stands above them. */
  before: BookPara;
  /** Whether any is surely at the end of its line. */
  isSure: boolean;
}
/** The names and dates that end a run, if any do. */
function signedIn(run: BookPara[], settings: Map<BookPara, Setting>): Signed | null {
  const isShort = (para: BookPara): boolean => para.look.mark === null && textOf(para).trim().length <= SIGNED_CHARS && !PROSE.test(textOf(para));
  const isFarIn = ({ classes }: Setting): boolean => classes.some((name) => Number(LEFT.exec(name)?.[1] ?? 0) >= FAR_LEFT);
  let from = run.length;
  while (from > 0 && isShort(run[from - 1]!) && (isRight(settings.get(run[from - 1]!)!) || isFarIn(settings.get(run[from - 1]!)!))) from -= 1;
  const own = run.slice(from);
  const isSure = own.some((para) => isRight(settings.get(para)!));
  // Lines of a poem are set far in too, with whoever wrote it under them.
  const isPoem = own.filter((para) => !isRight(settings.get(para)!)).length > (isSure ? 1 : 2);
  const before = run[from - 1];
  return !own.length || !before || isPoem || DASHED.test(textOf(own.at(-1)!)) ? null : { own, before, isSure };
}

/** Sets the names and dates that end a run alike, as one block apart from the text above it. */
function settleSigned({ own, before }: Signed, settings: Map<BookPara, Setting>): void {
  for (const [i, para] of own.entries()) {
    const one = settings.get(para)!;
    if (!isRight(one)) one.classes = ["align-right", ...one.classes.filter((name) => !LEFT.test(name) && !name.includes("indent-"))];
    if (i < own.length - 1) one.classes.push(KEPT);
  }
  // The file tells how far it is only from what is in the same story. What is on another page may go with the title under it.
  const [first] = own;
  if (before.story !== first!.story && before.page === first!.page && !settings.get(before)!.classes.some((name) => name.startsWith("m-bottom"))) settings.get(first!)!.classes.push("m-top-1em50");
}

const SOURCE_MAX = 60;
/** Whether a line tells where what stands before it is from. */
export const isSource = (para: BookPara, own: Setting): boolean => {
  if (!isRight(own)) return false;
  const said = textOf(para);
  return said.length <= SOURCE_MAX && SOURCE.test(said);
};

/**
 * How the paragraphs of the text are set apart from the usual, `runs` being those that follow each other
 * with nothing between them, and `designed` the pages kept as pictures.
 */
export function settingsOf(runs: BookPara[][], usual: Usual, designed = new Set<number>()): Map<BookPara, Setting> {
  const settings = new Map<BookPara, Setting>();
  const afterAnswers = answered(runs);
  for (const run of runs) {
    run.forEach((para, at) => {
      const own = settingOf(para, usual);
      settings.set(para, own);
      const before = run[at - 1];
      if (!before || before.story !== para.story) return;
      const last = settings.get(before)!;
      const gap = gapBetween(before, para, usual);
      if (Math.abs(gap - usual.gap) < SAME_GAP) return;
      if (gap > usual.gap && afterAnswers.has(para)) {
        // Items of a list have no room of their own above them.
        if (para.look.mark && !before.look.mark) last.classes.push(ANSWER_SPACE.replace("top", "bottom"));
        else own.classes.push(ANSWER_SPACE);
        own.isAnswered = true;
        return;
      }
      // The larger of the two margins is what a reader shows.
      if (gap > usual.gap && para.look.mark && !before.look.mark) last.classes.push(`m-bottom-${lengthName(inSteps(gap, 0.25, 0.25, 2))}`);
      else if (gap > usual.gap) own.classes.push(gap >= 2.5 ? "m-top-3em" : `m-top-${lengthName(inSteps(gap, 0.25, 0.25, 2))}`);
      else last.classes.push(gap < SAME_GAP ? "m-bottom-0" : `m-bottom-${lengthName(inSteps(gap, 0.25, 0.25, 2))}`);
    });
  }
  for (const run of runs) run.forEach((para, at) => {
    if (!usual.verses?.has(para)) return;
    const { classes } = settings.get(para)!;
    const isNear = (other: BookPara | undefined): boolean => other !== undefined && usual.verses!.has(other) && other.story === para.story;
    const has = (side: string, own: string[]): boolean => own.some((name) => name.startsWith(side));
    const [before, after] = [run[at - 1], run[at + 1]];
    if (!isNear(before)) { if (before && !has("m-top", classes)) classes.push("m-top-1em"); }
    else if (usual.gap >= SAME_GAP && !has("m-bottom", settings.get(before!)!.classes)) settings.get(before!)!.classes.push("m-bottom-0");
    // Who wrote it, or where it is from, stands right under it.
    const isSigned = after !== undefined && after.story === para.story && isRight(settings.get(after)!);
    if (isSigned) classes.push(KEPT);
    if (!isNear(after) && after && !has("m-bottom", classes) && !(isSigned && usual.gap < SAME_GAP)) classes.push(isSigned ? "m-bottom-0" : "m-bottom-1em");
  });
  for (const [para, label] of labelsIn(runs)) Object.assign(settings.get(para)!, { label });
  for (const run of runs) run.forEach((para, at) => setLabelled(para, run[at - 1], settings, usual));
  const signed = runs.flatMap((run) => signedIn(run, settings) ?? []);
  const lookOf = (para: BookPara): string => `${para.styleName}|${para.size}`;
  const sure = signed.filter(({ isSure }) => isSure).map(({ own }) => lookOf(own.at(-1)!));
  // What its bearer does, or a date, in letters smaller than the name as in the others tells the two from lines of a poem.
  const isAsOthers = ({ own, before }: Signed): boolean => {
    const last = own.at(-1)!;
    return (last.size ?? 0) < Math.min(own[0]!.size ?? 0, before.size ?? 0) && sure.filter((look) => look === lookOf(last)).length >= SIGNED;
  };
  for (const one of signed) if (one.isSure || isAsOthers(one)) settleSigned(one, settings);
  for (const run of runs) {
    // A name or a date at the end of a letter would stick to the text after it where nothing else parts paragraphs.
    if (usual.gap < SAME_GAP) run.forEach((para, at) => {
      const own = settings.get(para)!;
      const next = run[at + 1];
      if (isRight(own) && next && !next.align && !isRight(settings.get(next)!) && !next.look.mark && ![...own.classes, ...settings.get(next)!.classes].some((name) => SPACE.test(name))) own.classes.push("m-bottom-1em");
    });
    run.forEach((para, at) => {
      const next = run[at + 1];
      if (!next) return;
      const own = settings.get(para)!;
      // Under the picture of its page, an epigraph would else read as the first of the text, which print has on the next.
      if (designed.has(para.page) && !designed.has(next.page)) own.classes = [...own.classes.filter((name) => !name.startsWith("m-bottom-")), "m-bottom-2em"];
    });
  }
  return settings;
}

/** Sets the lines with a label: no line of theirs hangs, and those of one who speaks are nearer than those of two. */
function setLabelled(para: BookPara, before: BookPara | undefined, settings: Map<BookPara, Setting>, usual: Usual): void {
  const own = settings.get(para)!;
  if (!own.label || own.label.kind === "beside") return;
  const { kind, isOther } = own.label;
  const isAfterOne = before !== undefined && settings.get(before)!.label?.kind === kind;
  own.classes = own.classes.filter((name) => !/^(?:h-indent|indent)-/.test(name) && !(name.startsWith("m-top") && (kind === "name" || isAfterOne)));
  if (usual.first >= HALF) own.classes.push("indent-0");
  own.first = 0;
  if (kind === "above" && !isAfterOne) return;
  own.classes.push(kind === "above" ? "m-top-0em75" : isOther ? "m-top-0em50" : "m-top-0em25");
  if (isAfterOne) settings.get(before)!.classes = settings.get(before)!.classes.filter((name) => !name.startsWith("m-bottom"));
}

/** The first lines in a box, which the sheet has begin where the others do, set in as in print. */
const boxFirst = (em: number): string => `box-first-${em}em`;

/** Sets the paragraphs of a box within it: as far in as they are from each other, and each small title with what is under it. */
export function setInBox(own: BookPara[], settings: Map<BookPara, Setting>, isTitle: (para: BookPara) => boolean): void {
  const all = own.flatMap((para) => settings.get(para) ?? []);
  const leftOf = ({ classes }: Setting): number => Math.max(0, ...classes.map((name) => Number(LEFT.exec(name)?.[1] ?? 0)));
  const least = Math.min(...all.filter((one) => !isRight(one) && !one.classes.includes("align-center")).map(leftOf));
  if (least > 0 && Number.isFinite(least)) for (const one of all) {
    const left = leftOf(one);
    one.classes = one.classes.flatMap((name) => (!LEFT.test(name) ? [name] : left > least ? [`m-left-${threeDigits(left - least)}per`] : []));
  }
  own.forEach((para, at) => {
    const one = settings.get(para);
    if (!one) return;
    // The sheet has none in a box begin further in.
    one.classes = one.classes.filter((name) => !name.startsWith("indent-"));
    const next = own[at + 1];
    const text = textOf(para).trim();
    if (para.bold && next && !next.bold && !next.isPicture && text.length <= TITLE_CHARS && !PROSE.test(text) && !isTitle(para)) one.classes.push(KEPT);
    else if (one.first >= HALF) one.classes.push(boxFirst(one.first < TWO_LETTERS ? 1 : 2));
  });
}

/** What a class for the space between paragraphs says, "" for any other. */
const spaceRule = (name: string): string => {
  const [, side, whole, part] = SPACE.exec(name) ?? [];
  return side ? `margin-${side}: ${whole}${part ? `.${part}` : ""}em;` : "";
};

/** The rules of the paragraphs that have no class of their own to say so, and of those in a box, which has its own. */
export function usualCss({ first, gap }: Usual, settings: Iterable<Setting>, inBoxes: Setting[]): string {
  const rules = [
    ...(first < TWO_LETTERS ? [`text-indent: ${first < HALF ? "0" : "1em"};`] : []),
    ...(gap >= SAME_GAP ? [`margin-bottom: ${Math.min(BLANK_LINE, Math.round(gap * 20) / 20)}em;`] : []),
  ];
  const spaces = new Set([...settings].flatMap(({ isRuled, classes }) => (isRuled ? classes.filter((name) => SPACE.test(name)) : [])));
  const boxed = [...spaces].map((name) => `div.quote > p.${name} { ${spaceRule(name)} }\n`);
  // In a box the sheet sets every paragraph alike, so what is set in there has to say so again.
  for (const name of new Set(inBoxes.flatMap(({ classes }) => classes))) {
    const [, side, share] = /^m-(left|right)-(\d+)per$/.exec(name) ?? [];
    const inset = /^m-left-(\d)em$/.exec(name)?.[1];
    const rule = side ? `margin-${side}: ${Number(share)}%;` : inset ? `margin-left: ${inset}em;` : spaceRule(name);
    const first = /^box-first-(\d)em$/.exec(name)?.[1];
    if (first) boxed.push(`div.box > p.${name} { text-indent: ${first}em; }\n`);
    if (rule) boxed.push(`div.box > p.${name} { ${rule} }\n`);
  }
  return `\n${rules.length ? `/* 內文段落照印刷：首行和段距 */\nbody > p,\ndiv > p { ${rules.join(" ")} }\n` : ""}${boxed.join("")}`;
}

