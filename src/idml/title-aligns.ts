import type { ReportItem } from "../types.js";
import { holds } from "./layout.js";
import { append, mainOf } from "./lists.js";
import { lettersOf } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import { pageIn, told } from "./structure.js";
import type { TextFrame } from "./types.js";

type Align = BookPara["align"];
type Printed = Pick<IdmlBook, "paragraphs" | "print" | "match" | "layout" | "isVertical">;
type Span = [from: number, to: number];

/** A title that takes up more of its line than this stands nowhere in it. */
const FULL = 0.9;
/** Room, in letters of the title: less than one is none, and one that ends its line has two or more before it. */
const NONE = 1;
const MUCH = 2;
/** So large a share of a group set otherwise is meant, and no slip of a hand. */
const MEANT = 0.2;
/** One in the middle may be off it by this share of the room on both its sides, as frames are not all set to one width. */
const OFF = 0.1;
const HALF = 0.5;
/** Lines that begin or end this far apart, in letters, do not together. */
const STEP = 0.25;
/** Lines this far apart, in letters, are not the same. */
const NEXT_LINE = 0.7;
/** A page with fewer letters than this under its titles has the ends of those like it. */
const ENOUGH = 100;

const isWide = (letter: string): boolean => letter.charCodeAt(0) >= 0x2e80;
/** How wide what stands on one side of the letters of a line is, as its brackets. */
const widthOf = (text: string): number => [...text.trim()].reduce((sum, letter) => sum + (isWide(letter) || /[“”‘’—…]/.test(letter) ? 1 : 0.5), 0);

/** Whether a paragraph has a line for each letter, as one down the side of a page with lines across it. */
function isAcross(para: BookPara, book: Printed): boolean {
  const letters = lettersOf(textOf(para)).length;
  return letters > 1 && linesOf(para, book).length === letters;
}

/** Where the ink of each line of a title begins and ends on its page. */
function linesOf(para: BookPara, { print, isVertical }: Printed): Span[] {
  const { place, size } = para;
  if (!place || !size) return [];
  const page = print[place.page]!;
  const [along, across] = isVertical ? [page.y, page.x] : [page.x, page.y];
  const text = textOf(para).trim();
  const letters = lettersOf(text);
  const end = place.at + letters.length;
  if (!letters || end > page.letters.length) return [];
  const lines: Span[] = [];
  const wideAt = (at: number): number => (isWide(page.letters[at]!) ? size : size * HALF);
  for (let at = place.at; at < end; at += 1) {
    const last = lines.at(-1);
    if (last && Math.abs(across[at]! - across[at - 1]!) <= NEXT_LINE * size) last[1] = Math.max(last[1], along[at]! + wideAt(at));
    else lines.push([along[at]!, along[at]! + wideAt(at)]);
  }
  const [before, after] = [/^[^\p{L}\p{N}]*/u.exec(text)![0], /[^\p{L}\p{N}]*$/u.exec(text)![0]];
  lines[0]![0] -= widthOf(before) * size;
  lines.at(-1)![1] += widthOf(after) * size;
  return lines;
}

/** What the lines of each page run between: the column of its frame with the most text, or of most pages on its side where it has hardly any. */
function columnsOf({ paragraphs, print, match, layout, isVertical }: Printed, isTitle: (para: BookPara) => boolean): (para: BookPara) => Span | null {
  const framesOn = new Map<number, TextFrame[]>();
  for (const frame of layout.frames) append(framesOn, frame.page, frame);
  const words = new Map<number, Map<TextFrame, number>>();
  const frameOf = (para: BookPara): TextFrame | undefined => {
    const { page, at } = para.place!;
    const { x, y } = print[page]!;
    return framesOn.get(page - match.offset)?.find(({ story, box }) => story === para.story && holds(box, x[at]!, y[at]!, para.size ?? 0));
  };
  for (const para of paragraphs) {
    if (!para.place || isTitle(para) || para.isPicture || para.isCaption) continue;
    const frame = frameOf(para);
    if (!frame) continue;
    const own = words.get(para.place.page) ?? new Map<TextFrame, number>();
    words.set(para.place.page, own.set(frame, (own.get(frame) ?? 0) + textOf(para).length));
  }
  const mains = new Map([...words].flatMap(([page, own]) => {
    const frame = mainOf(own)!;
    return own.get(frame)! >= ENOUGH ? [[page, frame] as const] : [];
  }));
  const usual = [0, 1].map((side) => {
    const counts = new Map<string, number>();
    const byKey = new Map<string, TextFrame>();
    for (const [page, frame] of mains) {
      if (page % 2 !== side) continue;
      const { x0, x1, y0, y1 } = frame.box;
      const key = [...(isVertical ? [y0, y1] : [x0, x1]).map(Math.round), frame.columns ?? 1].join();
      byKey.set(key, frame);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return byKey.get(mainOf(counts) ?? "");
  });
  return (para) => {
    const { page, at } = para.place!;
    const frame = mains.get(page) ?? usual[page % 2];
    if (!frame) return null;
    const [from, to] = isVertical ? [frame.box.y0, frame.box.y1] : [frame.box.x0, frame.box.x1];
    const wide = (to - from) / (frame.columns ?? 1);
    const begin = (isVertical ? print[page]!.y : print[page]!.x)[at]!;
    const column = Math.min((frame.columns ?? 1) - 1, Math.max(0, Math.floor((begin - from) / wide)));
    return [from + column * wide, from + (column + 1) * wide];
  };
}

/** Where a title stands, `null` for one at the start of its line, and none where that cannot be told. */
function placeOf(lines: Span[], column: Span | null, size: number): Align | undefined {
  const [first, second] = lines;
  if (!first) return undefined;
  // Lines of a title tell by each other, wherever it is on its page, unless all are as long.
  if (second) {
    const isSame = (of: (line: Span) => number): boolean => lines.every((line) => Math.abs(of(line) - of(first)) < STEP * size);
    const [starts, ends] = [isSame(([from]) => from), isSame(([, to]) => to)];
    return starts && ends ? undefined : starts ? null : ends ? "align-right" : isSame(([from, to]) => (from + to) / 2) ? "align-center" : undefined;
  }
  if (!column) return undefined;
  const [from, to] = first;
  const [start, end] = column;
  if (to - from > FULL * (end - start)) return undefined;
  const [before, after] = [(from - start) / size, (end - to) / size];
  if (before > NONE && after > NONE && Math.abs(before - after) < Math.max(NONE, OFF * (before + after))) return "align-center";
  if (before <= MUCH) return null;
  return Math.abs(after) < NONE ? "align-right" : undefined;
}

/** How print sets each title, by the paragraphs of each: as most of those set alike are, unless enough of them are not. */
export function titleAligns(book: Pick<IdmlBook, "titleGroups" | "possible"> & Printed, titles: number[][]): { aligns: Map<number, Align>; report: ReportItem[] } {
  const { paragraphs, titleGroups, possible } = book;
  const isTitle = new Set(titles.flat().map((at) => paragraphs[at]!));
  const columnOf = columnsOf(book, (para) => isTitle.has(para));
  const inPrint = new Map<number, Align>();
  /** Those that run otherwise than the text of the book, which the file alone tells of. */
  const across = new Set<number>();
  for (const [at, ...more] of titles) {
    const para = paragraphs[at!]!;
    // A number stands with its name, which may run down the page.
    if ([at!, ...more].some((one) => isAcross(paragraphs[one]!, book))) {
      across.add(at!);
      continue;
    }
    const align = para.place ? placeOf(linesOf(para, book), columnOf(para), para.size ?? 0) : undefined;
    if (align !== undefined) inPrint.set(at!, align);
  }
  const aligns = new Map<number, Align>();
  const others: number[] = [];
  const upright = new Set(titles.flatMap(([at]) => (across.has(at!) ? [] : [at!])));
  const grouped = [...titleGroups, ...possible].map((group) => group.own.filter((at) => upright.has(at)));
  const known = new Set(grouped.flat());
  for (const group of [...grouped, ...[...upright].filter((at) => !known.has(at)).map((at) => [at])]) {
    const counts = new Map<Align, number>();
    for (const at of group) if (inPrint.has(at)) counts.set(inPrint.get(at)!, (counts.get(inPrint.get(at)!) ?? 0) + 1);
    if (!counts.size) continue;
    const measured = [...counts.values()].reduce((sum, count) => sum + count, 0);
    const most = mainOf(counts) ?? null;
    const isMixed = 1 - counts.get(most)! / measured >= MEANT;
    for (const at of group) {
      const own = inPrint.get(at);
      // What the file and print both say is no slip.
      const isOwn = own !== undefined && (isMixed || own === paragraphs[at]!.align);
      aligns.set(at, isOwn ? own : most);
      if (isMixed && isOwn && own !== most) others.push(at);
    }
  }
  const NAMES = { "align-center": "置中", "align-right": "靠右", null: "靠左" };
  return { aligns, report: told("title-aligns", `有 ${others.length} 個標題的對齊和同類標題不同，已按印刷逐個設定，請核對`, others.map((at) => ({ number: pageIn(book, at), said: `「${textOf(paragraphs[at]!).trim()}」${NAMES[String(aligns.get(at)) as keyof typeof NAMES]}` }))) };
}
