import type { PdfPictures, PdfSource, PdfText } from "../tables/pdf.js";
import { HAS_LETTERS, lettersOf } from "../text/letters.js";
import type { ReportItem } from "../types.js";
import { imprintOf, imprintRows } from "./imprint.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box, LayoutPage, StoryPara } from "./types.js";
import { lettersAndUnnamed, namedBy, UNNAMED } from "./unnamed.js";

export { lettersOf };

/** What a letter takes of its page, told of by where it stands. */
export const letterBox = (x: number, y: number, em: number, isVertical: boolean): Box =>
  isVertical ? { x0: x - 0.6 * em, y0: y - em, x1: x + 0.6 * em, y1: y + 1.1 * em } : { x0: x, y0: y - em, x1: x + em, y1: y + 0.3 * em };

/** One page of the book as the PDF prints it, one half where the PDF has spreads. */
export interface PrintedPage {
  /** The letters printed on it, in the order the PDF has them. */
  letters: string;
  /** The same with `UNNAMED` for each letter that it does not name, where there is any. */
  marked?: string;
  /** For each unit of `letters`, where it stands from the top left of the trimmed page, its run shared out evenly. */
  x: number[];
  y: number[];
  /** How many letters the PDF's page draws before each of them. */
  before?: number[];
  /** How many letters the PDF's page has in all. */
  drawn?: number;
  /** The page of the PDF, counted from 1. */
  number: number;
  /** The PDF's page, as its [x0, y0, x1, y1]. */
  view: number[];
  /** The trimmed page's top left within the PDF's page, in points. */
  left: number;
  top: number;
  /** The dashes of one sign on it. */
  dashes?: PrintedDash[];
  /** Whether any of the PDF's page lies on its side. */
  hasTurned?: boolean;
}

/** A PDF page this many times as wide as the book's is a spread; one with bleed and marks is far narrower. */
const SPREAD_WIDTHS = 1.9;
/** Text further out than this is a printer's mark. */
const MARGIN = 3;

/** The size most pages have. */
export function usualSize(pages: LayoutPage[]): { width: number; height: number } {
  const counts = new Map<string, { count: number; page: LayoutPage }>();
  for (const page of pages) {
    const key = `${Math.round(page.width)}×${Math.round(page.height)}`;
    counts.set(key, { count: (counts.get(key)?.count ?? 0) + 1, page });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]!.page;
}

/** What a text says in Han script, as the same name in two languages may have either first. */
export const hanOf = (text: string): string => (text.match(/\p{Script=Han}/gu) ?? []).join("");
/** How high the letters of a run are: what it is stretched to along its line leaves that as it is. */
export function heightOf({ transform, dir }: PdfText): number {
  const [a, b, c, d] = transform as [number, number, number, number];
  return (dir === "ttb" ? Math.hypot(a, b) : Math.hypot(c, d)) || 1;
}

/** How far a run of text goes across and down its page; pdf.js gives one set vertically its length as its height. */
function lengthOf({ transform, width, height = 0, dir }: PdfText): [across: number, down: number] {
  const [a, b, c, d] = transform as [number, number, number, number];
  const [x, y, length] = dir === "ttb" ? [-c, -d, height] : [a, b, width];
  const unit = Math.hypot(x, y) || 1;
  return [(x / unit) * length, (-y / unit) * length];
}

/** A dash of one sign and how many letters of its page are drawn before it. */
export interface PrintedDash {
  at: number;
  /** How many letters beside it it is as long as; none for one in a run with other signs, whose length is that of them all. */
  length: number | null;
  /** How high the letters of its run are, in points. */
  height: number;
  /** Whether there is room left beside it in its run. */
  hasGap: boolean;
}

const DASHES = /[─—―︱]+/g;
/** Letters further apart than this in their height have a sign or a line break between them. */
const SPREAD = 1.5;

function dashesOf(item: PdfText): PrintedDash[] {
  const { str } = item;
  const height = heightOf(item);
  return [...str.matchAll(DASHES)].filter(([sign]) => sign.length === 1).map(({ index }) => ({
    at: lettersOf(str.slice(0, index)).length,
    height,
    length: str.length === 1 ? Math.hypot(...lengthOf(item)) / height : null,
    // Letters set apart have room between them all, which pdf.js gives as spaces.
    hasGap: !/[^\s─—―︱]\s+[^\s─—―︱]/.test(str) && (/\S\s$/.test(str.slice(0, index)) || /^\s\S/.test(str.slice(index + 1))),
  }));
}

/** A dash by the letters before or after it where they are set further apart than they are high, as in type set flat. */
function byLetters({ x, y }: PrintedPage, one: PrintedDash): PrintedDash {
  if (one.length === null) return one;
  const apart = [one.at - 2, one.at].flatMap((i) => (x[i] === undefined || x[i + 1] === undefined ? [] : Math.hypot(x[i + 1]! - x[i]!, y[i + 1]! - y[i]!) / one.height)).filter((own) => own <= SPREAD);
  return { ...one, length: one.length / Math.max(1, Math.min(...apart.length ? apart : [1])) };
}

/** How much of the height of its letters stands above the line. */
const MIDDLE = 0.76;
/** Runs of one line further apart than so many letters are of two texts side by side. */
const ASIDE = 6;
/** Runs further apart than so many letters may be of two columns. */
const GUTTER = 0.9;
/** The gaps between letters that are set apart one by one, as those of a short label often are. */
const SPREAD_LABEL = /(?<=(?:^|\t)\p{Script=Han}(?:\t\p{Script=Han})*)\t(?=\p{Script=Han})/gu;
/** A space between two letters that are written without. */
const LOOSE = /(?<=[\p{Script=Han}\p{P}]) (?=[\p{Script=Han}\p{P}])/gu;

/** A run of text, by the middle of where it begins. */
export interface Run {
  text: string;
  x: number;
  y: number;
  /** How long it is, whichever way it goes. */
  length: number;
  height: number;
  isDown: boolean;
}

export function runOf(item: PdfText, x: number, y: number): Run {
  const [, , c, d] = item.transform as [number, number, number, number];
  const [across, down] = lengthOf(item);
  const isDown = Math.abs(down) > Math.abs(across);
  // pdf.js puts what is set down the page by its middle, and the rest by the line it stands on.
  const own = { text: item.str, x, y, length: Math.hypot(across, down), height: heightOf(item), isDown };
  if (item.dir === "ttb") return own;
  return isDown ? { ...own, x: x + (c / 2) * MIDDLE } : { ...own, y: y - (d / 2) * MIDDLE };
}

/** The lines that runs of text make. What runs down a page and what runs across it are of two texts, as a title over lines set down. */
function linesOf(runs: Run[]): string[] {
  const down = runs.filter(({ isDown }) => isDown);
  // A letter that stands upright within a line set down is of it, as a number in a ring.
  const turned = runs.map((run) => {
    const own = { ...run, x: run.x + run.length / 2, y: run.y - run.height / 2, length: run.height, isDown: true };
    const isWithin = (one: Run): boolean => Math.abs(one.x - own.x) < own.height / 2 && Math.max(own.y - one.y - one.length, one.y - own.y - own.length) < own.height;
    return !run.isDown && [...run.text.trim()].length === 1 && down.some(isWithin) ? own : run;
  });
  return [true, false].flatMap((isDown) => linesOfWay(turned.filter((run) => run.isDown === isDown), isDown));
}

/** Those of runs that go one way, from the top, or from the right where they run down. */
function linesOfWay(runs: Run[], down: boolean): string[] {
  const line = ({ x, y }: Run): number => (down ? -x : y);
  const along = ({ x, y }: Run): number => (down ? y : x);
  const lines: Run[][] = [];
  for (const run of runs.sort((a, b) => line(a) - line(b))) {
    const last = lines.at(-1);
    if (last && line(run) - line(last[0]!) <= Math.max(run.height, last[0]!.height) / 2) last.push(run);
    else lines.push([run]);
  }
  const parts = lines.flatMap((own) => {
    const out: string[] = [];
    let last: Run | undefined;
    for (const run of own.sort((a, b) => along(a) - along(b))) {
      const gap = last ? (along(run) - along(last) - last.length) / run.height : Infinity;
      const text = run.text.replaceAll("\t", " ");
      // A gap that may be between two columns is kept as a tab.
      if (gap <= ASIDE) out.push(`${out.pop()!}${gap > GUTTER ? "\t" : " "}${text}`);
      else out.push(text);
      last = run;
    }
    return out;
  });
  // eslint-disable-next-line no-control-regex -- What a PDF gives for a letter without a code.
  return parts.map((own) => own.replace(/[\u0000-\u0008\u000a-\u0020]+/g, " ").replace(/ *\t */g, "\t").replace(SPREAD_LABEL, "").replace(LOOSE, "").trim());
}

/** Words drawn again this near, in points, are the same ones made bold. */
const AGAIN = 0.5;

/** Tells of each text of a page, in their order, whether it is drawn over the same one drawn before. */
export function drawnAgain(): (item: PdfText) => boolean {
  const seen = new Map<string, number[][]>();
  return ({ str, transform }) => {
    if (!str.trim()) return false;
    const same = seen.get(str) ?? [];
    if (same.some((one) => one.every((value, i) => Math.abs(value - transform[i]!) <= AGAIN))) return true;
    seen.set(str, [...same, transform]);
    return false;
  };
}

/** The lines of one page as they are written, read again as few pages are wanted so. */
export async function printedLines(source: PdfSource, { number, view, left, top }: PrintedPage, size: { width: number; height: number }): Promise<string[]> {
  const { items } = await source.page(number);
  const isAgain = drawnAgain();
  return linesOf(items.flatMap((item) => {
    if (isAgain(item)) return [];
    if (!HAS_LETTERS.test(item.str) && !item.str.includes(UNNAMED)) return [];
    const x = item.transform[4]! - view[0]! - left;
    const y = view[3]! - item.transform[5]! - top;
    const isOut = x < -MARGIN || x > size.width + MARGIN || y < -MARGIN || y > size.height + MARGIN;
    return isOut ? [] : [runOf(item, x, y)];
  }));
}

/** The pages of the PDF, its spreads halved in the order they are read, with a hole for each that only stands for one it lacks. */
export async function readPrint(source: PdfSource, size: { width: number; height: number }, isRightToLeft: boolean, onPage?: (done: number) => void): Promise<PrintedPage[]> {
  const printed: PrintedPage[] = [];
  for (let number = 1; number <= source.numPages; number += 1) {
    const { view, trim, items, isMissing } = await source.page(number);
    if (isMissing) {
      printed.length += 1;
      onPage?.(number);
      continue;
    }
    const [x0, , , y1] = view as [number, number, number, number];
    const isCut = trim && trim[2]! - trim[0]! >= size.width - MARGIN && trim[3]! - trim[1]! >= size.height - MARGIN;
    const cut = (isCut ? trim : view) as [number, number, number, number];
    const isSpread = cut[2] - cut[0] >= size.width * SPREAD_WIDTHS;
    // What is still more than the page is taken to be alike on all sides.
    const left = cut[0] - x0 + (cut[2] - cut[0] - size.width * (isSpread ? 2 : 1)) / 2;
    const top = y1 - cut[3] + (cut[3] - cut[1] - size.height) / 2;
    const halves = isSpread ? [left, left + size.width] : [left];
    if (isRightToLeft) halves.reverse();
    const pages = halves.map((at): PrintedPage => ({ letters: "", x: [], y: [], before: [], number, view, left: at, top, dashes: [] }));
    const texts: string[][] = pages.map(() => []);
    let drawn = 0;
    let hasTurned = false;
    const isAgain = drawnAgain();
    for (const item of items) {
      const { transform } = item;
      const marked = lettersAndUnnamed(item.str);
      const letters = marked.replaceAll(UNNAMED, "");
      const dashes = dashesOf(item);
      hasTurned ||= !!letters && Math.abs(transform[1]!) > Math.abs(transform[0]!);
      if (!marked && !dashes.length) continue;
      const first = drawn;
      drawn += letters.length;
      if (isAgain(item)) continue;
      const [across, down] = lengthOf(item);
      const x = transform[4]! - x0;
      const y = y1 - transform[5]! - top;
      const at = halves.findIndex((half) => x >= half - MARGIN && x <= half + size.width + MARGIN);
      if (at < 0 || y < -MARGIN || y > size.height + MARGIN) continue;
      pages[at]!.dashes!.push(...dashes.map((one) => ({ ...one, at: pages[at]!.x.length + one.at })));
      texts[at]!.push(marked);
      for (let i = 0; i < letters.length; i += 1) {
        pages[at]!.x.push(x - halves[at]! + (across * i) / letters.length);
        pages[at]!.y.push(y + (down * i) / letters.length);
        pages[at]!.before!.push(first + i);
      }
    }
    pages.forEach((page, i) => {
      const marked = texts[i]!.join("");
      Object.assign(page, { letters: marked.replaceAll(UNNAMED, ""), ...(marked.includes(UNNAMED) && { marked }), drawn, hasTurned, dashes: page.dashes!.map((one) => byLetters(page, one)) });
    });
    printed.push(...pages);
    onPage?.(number);
  }
  return printed;
}

/** Which letters of a page are hidden under a picture that is drawn over them, `shown` being where each does. */
export function hiddenIn({ x, y, before, drawn, left, top }: PrintedPage, shown: Box[], { hides, letters }: Pick<PdfPictures, "hides" | "letters"> = {}): (i: number) => boolean {
  // Where the two count otherwise, which is drawn first is not known.
  if (!before || !hides || drawn !== letters) return () => false;
  const over = shown.flatMap((box, i) => (hides[i] ? [{ box, under: hides[i] }] : []));
  return (i) => {
    const [across, down] = [x[i]! + left, y[i]! + top];
    return over.some(({ box, under }) => before[i]! < under && across >= box.x0 && across <= box.x1 && down >= box.y0 && down <= box.y1);
  };
}

/** Where a paragraph begins in print: the printed page, counted from 0, and the unit of its letters. */
export interface Place {
  page: number;
  at: number;
}

const NEAR = 8;
/** So many letters tell a page from those beside it. */
const NEAREST = 8;
const FAR = 32;
/** The share of a page's height or width at its edges where folios and running heads stand. */
export const EDGE = 0.16;
/** Text with fewer letters is not looked for. */
export const PROBE_MIN = 4;

/** Print adds the numbers of notes to a paragraph, this many letters at most. */
export const NOTED = 12;

/** How many letters of a page, from `at` on, are of the paragraph of these letters that begins there and may go on over the page. */
export function reachOf(printed: string, at: number, letters: string): number {
  const all = Math.min(printed.length - at, letters.length);
  const bare = (text: string): string => text.replace(/\d/g, "");
  if (letters.length < PROBE_MIN || bare(printed.slice(at, at + letters.length + NOTED)).includes(bare(letters.slice(-PROBE_MIN)))) return all;
  // Over the page, the same words may be those of a picture, too far on to be its own.
  const { strangers, notes } = amongIn(printed.slice(at, at + all), letters);
  const more = strangers.size + notes + NOTED;
  let end = all;
  while (end > PROBE_MIN && letters.indexOf(printed.slice(at + end - PROBE_MIN, at + end), Math.max(0, end - PROBE_MIN - more)) < 0) end -= 1;
  // The last word may only be spelt another way.
  return end <= PROBE_MIN || (all === letters.length && all - end < PROBE_MIN) ? all : end;
}

/** How many units of print a paragraph takes from its place on the page. */
export const reachIn = (print: PrintedPage[], { page, at }: Place, para: Pick<StoryPara, "inlines">): number => reachOf(print[page]!.letters, at, lettersOf(textOf(para)));

/** What the PDF has on the page of this number, the first half of it for a spread; print may have holes, which `find` gives too. */
export const printedPage = (print: PrintedPage[], number: number): PrintedPage => print.find((one) => one?.number === number)!;

/** The page a letter of a paragraph is printed on, which may go on over the page; null when it was not found in print. */
export function pageAt(print: PrintedPage[], para: Pick<StoryPara, "inlines"> & { place: Place | null }, letter: number): number | null {
  if (!para.place) return null;
  const { page } = para.place;
  // What stands right at the turn of the page is on either.
  return letter > reachIn(print, para.place, para) && print[page + 1] ? page + 1 : page;
}

/** The page nearest to `page`, or that one, with the last of some letters, which a paragraph there may go on to. */
export function nearestPage(print: PrintedPage[], letters: string, page: number): number {
  const tail = letters.slice(-NEAREST);
  return [0, 1, -1, 2].map((by) => page + by).find((on) => print[on]?.letters.includes(tail)) ?? page;
}

/** A paragraph with where it is printed, or where each of its cells is. */
type Spot = Pick<StoryPara, "inlines"> & { place: Place | null; cells?: Spot[] };

/** This many letters in a row on either side of what print has among those of a paragraph, as the labels of a picture, show that it goes on there. */
const RESUMES = 6;

/** Which of these printed letters break into a paragraph that goes on after them. */
const strangersIn = (printed: string, letters: string): Set<number> => amongIn(printed, letters).strangers;

/** The same, with how many letters the numbers of notes among those of the paragraph have. */
function amongIn(printed: string, letters: string): { strangers: Set<number>; notes: number } {
  const strangers = new Set<number>();
  let notes = 0;
  if (letters.startsWith(printed)) return { strangers, notes };
  let [i, at] = [0, 0];
  while (i < printed.length && at < letters.length) {
    if (printed[i] === letters[at]) {
      [i, at] = [i + 1, at + 1];
      continue;
    }
    const next = letters.slice(at, at + RESUMES);
    const resumed = next.length === RESUMES ? printed.indexOf(next, i) : -1;
    if (resumed < 0) break;
    // The numbers of notes stand among its letters as its own.
    const isNote = /^\d*$/.test(printed.slice(i, resumed));
    if (isNote) notes += resumed - i;
    for (; i < resumed; i += 1) if (!isNote) strangers.add(i);
  }
  return { strangers, notes };
}

/** For each page as printed, which of the paragraphs each of its letters is of, where that begins on it. */
export function ownersOf(paragraphs: Spot[], print: PrintedPage[]): Map<number, Map<number, number>> {
  const owners = new Map<number, Map<number, number>>();
  paragraphs.forEach((para, index) => {
    for (const one of para.cells ?? [para]) {
      const { place } = one;
      if (!place) continue;
      const own = owners.get(place.page) ?? new Map<number, number>();
      owners.set(place.page, own);
      const length = reachIn(print, place, one);
      const apart = strangersIn(print[place.page]!.letters.slice(place.at, place.at + length), lettersOf(textOf(one)));
      for (let i = 0; i < length; i += 1) if (!apart.has(i)) own.set(place.at + i, index);
    }
  });
  return owners;
}
const SURE = 12;
/** Far off, a piece this long is looked for. */
const LONG = 16;
/** A piece this long, tried from each of this many letters on, finds a paragraph on this page or the two after. */
const WINDOW = 7;
const SHIFTS = 60;
const OUTLINED = 2;

/**
 * Where a paragraph is printed, looked for from `from` on.
 * `isOwn` tells the pages its story has frames on. Near there a short piece of it is enough; far off only a long one that is printed once, as a wrong leap would drag all after it along.
 */
export function findPlace(print: PrintedPage[], text: string, from: Place, near = NEAR, isOwn: (page: number) => boolean = () => true): Place | null {
  const letters = lettersOf(text);
  if (letters.length < PROBE_MIN) return null;
  // A piece from further on in it is printed as much further on, but for a letter or two that print has as outlines.
  const search = (probe: string, page: number, shift: number): number => print[page]?.letters.indexOf(probe, page === from.page ? from.at + Math.max(0, shift - OUTLINED) : 0) ?? -1;
  const startOf = (page: number, at: number, shift: number): Place => ({ page, at: Math.max(page === from.page ? from.at : 0, at - Math.max(0, shift)) });
  const probes: [string, number][] = [[letters.slice(0, SURE), 0], [letters.slice(0, 8), 0], [letters.slice(2, 10), 2], [letters.slice(-10), letters.length - 10]];
  const start = Math.max(0, from.page);
  for (const [probe, shift] of probes) {
    if (probe.length < PROBE_MIN) continue;
    for (let page = start; page < Math.min(print.length, start + near); page += 1) {
      if (!isOwn(page)) continue;
      const at = search(probe, page, shift);
      if (at >= 0) return startOf(page, at, shift);
    }
  }
  // Numbers of notes may break up every stretch of it in print.
  for (let shift = 1; shift + WINDOW <= Math.min(letters.length, SHIFTS); shift += 1) {
    for (let page = start; page < Math.min(print.length, start + 3); page += 1) {
      const at = isOwn(page) ? search(letters.slice(shift, shift + WINDOW), page, shift) : -1;
      if (at >= 0) return startOf(page, at, shift);
    }
  }
  for (const shift of [0, Math.max(0, letters.length - LONG)]) {
    const probe = letters.slice(shift, shift + LONG);
    if (probe.length < SURE) continue;
    const hits: Place[] = [];
    for (let page = start + near; page < Math.min(print.length, start + near + FAR); page += 1) {
      const at = isOwn(page) ? (print[page]?.letters.indexOf(probe) ?? -1) : -1;
      if (at >= 0) hits.push({ page, at: Math.max(0, at - shift) });
    }
    if (hits.length === 1) return hits[0]!;
  }
  return null;
}

export interface PageMatch {
  /** What to add to a page of the InDesign file, counted from 0, for its page in print. */
  offset: number;
  /** How many stories speak for it, and how many for any. */
  votes: number;
  cast: number;
  /** How many speak for the next likeliest. */
  against: number;
}

export const VOTE_CHARS = 16;

/** The page that alone has the first words of a story, null when none or several do. */
export function printedOnce(print: PrintedPage[], text: string): number | null {
  const probe = lettersOf(text).slice(0, VOTE_CHARS);
  if (probe.length < SURE) return null;
  const hits = print.flatMap(({ letters }, page) => (letters.includes(probe) ? [page] : []));
  return hits.length === 1 ? hits[0]! : null;
}

/** How many pages the two files are apart, by the stories whose first words are printed only once. */
export function matchPages(stories: { page: number; at: number | null }[]): PageMatch {
  const votes = new Map<number, number>();
  let cast = 0;
  for (const { page, at } of stories) {
    if (at === null) continue;
    votes.set(at - page, (votes.get(at - page) ?? 0) + 1);
    cast += 1;
  }
  const [first, second] = [...votes].sort((a, b) => b[1] - a[1] || Math.abs(a[0]) - Math.abs(b[0]));
  return { offset: first?.[0] ?? 0, votes: first?.[1] ?? 0, cast, against: second?.[1] ?? 0 };
}

export const GRAM = 8;
const EXCERPT = 30;
const LISTED = 60;
/** A piece of text this long that one side lacks is told of. */
const GAP = 10;

export const gramsOf = (text: string): Set<string> => {
  const grams = new Set<string>();
  for (let i = 0; i + GRAM <= text.length; i += 1) grams.add(text.slice(i, i + GRAM));
  return grams;
};

/** The stretches of `letters` that no piece of the other side covers. */
export function uncovered(letters: string, grams: { has: (gram: string) => boolean }): string[] {
  const covered = new Uint8Array(letters.length);
  for (let i = 0; i + GRAM <= letters.length; i += 1) if (grams.has(letters.slice(i, i + GRAM))) covered.fill(1, i, i + GRAM);
  const gaps: string[] = [];
  let start = -1;
  for (let i = 0; i <= letters.length; i += 1) {
    if (i < letters.length && !covered[i]) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start >= GAP) gaps.push(letters.slice(start, i));
      start = -1;
    }
  }
  return gaps;
}

const listed = (lines: string[]): string => [...lines.slice(0, LISTED), ...(lines.length > LISTED ? [`⋯⋯另有 ${lines.length - LISTED} 處`] : [])].join("\n");
const excerpt = (text: string): string => `「${text.slice(0, EXCERPT).replaceAll(UNNAMED, "□")}${text.length > EXCERPT ? "⋯⋯" : ""}」`;

/** What the running heads and the masters say, by its letters. */
export const repeatedWords = (leftOut: Pick<IdmlBook["leftOut"][number], "reason" | "text">[]): Set<string> => new Set(leftOut.filter(({ reason }) => reason === "running-head" || reason === "master").map(({ text }) => lettersOf(text)));

/** What the file and the PDF say differently, `there` being the lines of the printed imprint. */
export function compareWithPrint({ paragraphs, notes, leftOut, layout, print, match, noteTitles = new Map() }: Pick<IdmlBook, "paragraphs" | "notes" | "leftOut" | "layout" | "print" | "match"> & Partial<Pick<IdmlBook, "noteTitles">>, there: string[] = []): ReportItem[] {
  const items: ReportItem[] = [];
  const printedOf = (page: number): number => print[page + match.offset]?.number ?? 0;
  const pageOf = (page: number): string => (printedOf(page) ? `PDF 第 ${printedOf(page)} 頁` : `INDD 第 ${layout.pages[page]?.label ?? "?"} 頁`);
  // What is kept apart in one paragraph is printed apart.
  const own = paragraphs.flatMap((para) => (para.cells ?? [para]).map((one) => ({ para, letters: lettersOf(textOf(one)) })));
  const bodies = [...notes.values()].flat().map((para) => lettersOf(textOf(para)));
  const texts = [...own.map(({ letters }) => letters), ...bodies, ...[...leftOut, ...new Set(noteTitles.values())].map(({ text }) => lettersOf(text))];
  const words = texts.join("");
  const printed = namedBy(print.map(({ letters, marked }) => marked ?? letters), words);
  // Text may run on over a page, with a folio in between.
  const all = gramsOf(printed.join(""));

  // An imprint is often changed in one file and not in the other, and there it matters which.
  const imprintParas = [...imprintOf({ paragraphs })].map((index) => paragraphs[index]!);
  // By the pages of the book, as one of the PDF may be a spread with another beside it.
  const imprint = new Set(imprintParas.flatMap(({ page }) => (printedOf(page) ? [page + match.offset] : [])));
  const unproved: string[] = [];
  const unprovedPages = new Set<number>();
  let missing = 0;
  let total = 0;
  for (const { para, letters } of own) {
    total += letters.length;
    const isShort = letters.length < GRAM + 4;
    const near = [para.page - 1, para.page, para.page + 1].map((page) => printed[page + match.offset] ?? "").join("");
    // So short a line may have no more around it to tell what is not named.
    const gaps = isShort ? ([near, near.replaceAll(UNNAMED, "")].some((one) => one.includes(letters)) ? [] : [letters]) : uncovered(letters, all);
    for (const gap of gaps.filter(Boolean)) {
      missing += gap.length;
      if (imprint.has(para.page + match.offset)) continue;
      unprovedPages.add(printedOf(para.page));
      unproved.push(`${pageOf(para.page)}${excerpt(gap)}`);
    }
  }
  for (const letters of bodies) for (const gap of uncovered(letters, all)) unproved.push(`註釋${excerpt(gap)}`);
  if (total && missing * 2 > total) {
    items.push({ level: "red", code: "pdf-differs", message: "INDD 和 PDF 的文字大部分不同，請確認兩個檔案是同一本書、同一版本" });
  }
  if (unproved.length) {
    items.push({
      level: "yellow", code: "pdf-unproved",
      message: `有 ${unproved.length} 處文字在 PDF 找不到，無法核對；多數是印刷時轉了外框，EPUB 已按 INDD 輸出`,
      detail: listed(unproved),
      pages: [...unprovedPages].filter(Boolean).sort((a, b) => a - b),
    });
  }

  const written = gramsOf(words);
  const short = [...new Set(texts)].filter(({ length }) => length > 1 && length < 60).sort((a, b) => b.length - a.length);
  // Short lines follow each other in another order in print, with the numbers of notes and pages between.
  const isWritten = (gap: string): boolean => {
    let rest = gap;
    for (const text of short) rest = rest.replaceAll(text, "\n");
    return rest.split(/[\p{N}\n]+/u).every((piece) => words.includes(piece));
  };
  const extra = print.flatMap(({ number }, at) => uncovered(printed[at]!, written).filter((gap) => !isWritten(gap)).map((gap) => ({ gap, key: gap.replace(/\p{N}/gu, ""), number, at })));
  // Numbers aside, running heads are alike on every page.
  const repeats = new Map<string, number>();
  for (const { key } of extra) repeats.set(key, (repeats.get(key) ?? 0) + 1);
  // Rows of letters that are all not named may be the dots that lead to a page number, so they are told of as one.
  const isNamed = (key: string): boolean => key.replaceAll(UNNAMED, "") !== "";
  const differing = extra.filter(({ key }) => isNamed(key) && repeats.get(key)! < 3);
  const only = differing.filter(({ at }) => !imprint.has(at));
  if (imprint.size) {
    const heads = repeatedWords(leftOut);
    const rows = imprintRows(imprintParas.flatMap((para) => textOf(para).split("\n")), there, heads);
    const pages = [...new Set([...imprint].map((at) => print[at]!.number))].sort((a, b) => a - b);
    if (rows === null) {
      items.push({ level: "yellow", code: "imprint-unread", message: "PDF 的版權頁沒有可讀的文字（多數是轉了外框），未能和 INDD 對照；EPUB 用 INDD 的文字，請對照 PDF 核對", pages });
    } else if (rows.length) {
      items.push({ level: "yellow", code: "imprint-differs", message: "版權頁的文字在 INDD 和 PDF 不同，EPUB 用 INDD 的文字，只在 PDF 的沒有放入，請逐行決定", detail: listed(rows), pages });
    }
  }
  if (only.length) {
    items.push({
      level: "yellow", code: "pdf-only-text",
      message: `PDF 有 ${only.length} 處文字在 INDD 找不到，EPUB 沒有這些字，請核對`,
      detail: listed(only.map(({ gap, number }) => `PDF 第 ${number} 頁${excerpt(gap)}`)),
      pages: [...new Set(only.map(({ number }) => number))],
    });
  }

  const count = (pages: string[]): number => pages.join("").split(UNNAMED).length - 1;
  const unnamed = count(print.map(({ marked }) => marked ?? ""));
  if (unnamed) {
    const left = count(printed);
    const pages = [...new Set(extra.flatMap(({ key, number }) => (key && !isNamed(key) ? [number] : [])))];
    items.push({
      level: pages.length ? "yellow" : "green", code: "pdf-unnamed",
      message: `PDF 有 ${unnamed} 個字或符號只有字形、沒有註明是甚麼；${left ? `其中 ${unnamed - left} 個` : ""}已按前後文字和 INDD 對上，EPUB 用 INDD 的字${pages.length ? `。有 ${pages.length} 頁連續多個未能對上，請核對` : ""}`,
      ...(pages.length && { pages }),
    });
  }

  // One story's word will do where both files have as many pages.
  if (match.votes < match.against * 2 || match.votes < (print.length === layout.pages.length ? 1 : 2)) {
    items.push({ level: "yellow", code: "pages-unsure", message: "INDD 和 PDF 的頁碼對應未能完全確定，請核對章題和獨立文字的位置", detail: `相差 ${match.offset} 頁；${match.votes}／${match.cast}` });
  }
  return items;
}
