import type { PdfPictures } from "../tables/pdf.js";
import { isRunningLine } from "./capture.js";
import { areaOf, around, clipped, grown, isBeside, isWithin, onTrimmed, overlap } from "./layout.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box } from "./types.js";

/** What is drawn may stand out of its frame by this much, in points. */
const OUT = 3;
/** Each letter of a line takes this much of its size along it, spaced as titles are, but for the white at the ends of the line. */
const PITCH = [0.85, 1.3] as const;
const WHITE = 0.4;
/** Lines are further apart than this share of the size of their letters; the strokes of one letter, as of 二, may be too, but are no higher together than it is. */
const PARTED = 0.2;
const HIGH = 1.1;
/** What is drawn this near, in points, is of one pattern. */
const NEAR = 8;
/** A title is in a pattern when this share of it is. */
const INSIDE = 0.7;

type Book = Pick<IdmlBook, "paragraphs" | "print" | "match" | "layout" | "running">;

const framesOf = ({ layout }: Book, story: string, page: number): Box[] => layout.frames.flatMap((one) => (one.story === story && one.page === page ? [one.box] : []));

/** How many letters wide a line is, those of an alphabet taking half as much. */
const widthOf = (line: string): number => [...line.trim()].reduce((sum, letter) => sum + (/[\u0020-\u024f]/.test(letter) ? 0.5 : 1), 0);

/** Puts shapes together as lines that run down or across the page, one for each of `sizes`, in the order they are read. */
function linesIn(shapes: Box[], runsDown: boolean, sizes: number[]): Box[] {
  const from = ({ x0, y0 }: Box): number => (runsDown ? x0 : y0);
  const to = ({ x1, y1 }: Box): number => (runsDown ? x1 : y1);
  const parts: Box[] = [];
  for (const shape of [...shapes].sort((a, b) => from(a) - from(b))) {
    const last = parts.at(-1);
    if (last && from(shape) < to(last) + PARTED * Math.min(...sizes)) parts[parts.length - 1] = around(last, shape);
    else parts.push(shape);
  }
  if (runsDown) parts.reverse();
  if (parts.length <= sizes.length) return parts;
  const lines: Box[] = [];
  for (const part of parts) {
    const last = lines.at(-1);
    const joined = last && around(last, part);
    if (joined && to(joined) - from(joined) <= HIGH * sizes[Math.min(lines.length, sizes.length) - 1]!) lines[lines.length - 1] = joined;
    else lines.push(part);
  }
  return lines;
}

/** Where some paragraphs are among the shapes of their frame, null where these are no lines as long as theirs. */
function fitted({ paragraphs }: Book, own: number[], shapes: Box[], runsDown: boolean): [number, Box][] | null {
  const said = own.flatMap((index) => textOf(paragraphs[index]!).split("\n").filter((line) => line.trim()).map((line) => ({ index, size: paragraphs[index]!.size ?? 0, width: widthOf(line) })));
  if (!said.length) return null;
  const lines = linesIn(shapes, runsDown, said.map(({ size }) => size));
  if (lines.length !== said.length) return null;
  const isAsLong = said.every(({ size, width }, i) => {
    const { x0, y0, x1, y1 } = lines[i]!;
    const long = runsDown ? y1 - y0 : x1 - x0;
    return size > 0 && long >= (PITCH[0] * width - WHITE) * size && long <= PITCH[1] * width * size;
  });
  return isAsLong ? own.map((index) => [index, lines.filter((_, i) => said[i]!.index === index).reduce(around)]) : null;
}

/** Where titles are that print has as shapes, told by their frames, which have nothing else, and by how long they are; null unless all are found. */
function drawnTitles(book: Book, page: number, titles: number[], shapes: Box[], rules: Box[]): Map<number, Box> | null {
  const { paragraphs } = book;
  const out = new Map<number, Box>();
  for (const story of new Set(titles.map((index) => paragraphs[index]!.story))) {
    const own = titles.filter((index) => paragraphs[index]!.story === story);
    const [frame, ...others] = framesOf(book, story, page);
    if (!frame || others.length || paragraphs.some((para, index) => para.story === story && para.page === page && !own.includes(index) && textOf(para).trim())) return null;
    const inFrame = (all: Box[]): Box[] => all.filter((one) => isWithin(one, grown(frame, OUT)));
    const isTall = frame.y1 - frame.y0 > frame.x1 - frame.x0;
    const drawn = inFrame(shapes);
    // A letter of straight strokes is told of as the lines of a table are, which may be there too.
    const found = [drawn, [...drawn, ...inFrame(rules)]].flatMap((all) => [isTall, !isTall].flatMap((runsDown) => fitted(book, own, all, runsDown) ?? []));
    if (!found.length) return null;
    for (const [index, box] of found.slice(0, own.length)) out.set(index, box);
  }
  return out;
}

/** The pattern some boxes are in, as all that is drawn from one thing to the next beside it, with these, and what is not of it. */
function patternOf(titles: Box[], marks: Box[]): { box: Box; rest: Box[] } | null {
  let reach = titles.reduce(around);
  let box: Box | null = null;
  let rest = marks;
  for (;;) {
    const far: Box[] = [];
    let taken: Box | null = null;
    for (const one of rest) {
      if (isBeside(reach, one, NEAR)) taken = taken ? around(taken, one) : one;
      else far.push(one);
    }
    if (!taken) break;
    box = box ? around(box, taken) : taken;
    reach = around(reach, taken);
    rest = far;
  }
  const pattern = box;
  return pattern && titles.every((one) => overlap(one, pattern) >= INSIDE * areaOf(one)) ? { box: titles.reduce(around, pattern), rest } : null;
}

export interface DrawnOpener {
  /** The titles that print has as shapes, known to be there. */
  drawn: ReadonlySet<number>;
  /** The pattern the titles are in, where all else on the page is words outside it, which stay text. */
  apart: Box | null;
  /** Where the rest of what is drawn on the page may be, as words that print has as shapes, and the lines that many pages have. */
  others: Box[];
}

/**
 * What tells of a page that has its titles in a pattern, with those that print has as shapes.
 * `at` has where the other paragraphs are, and `loose` the letters that are of none.
 */
export function drawnOpener(book: Book, page: number, titles: number[], words: number[], at: ReadonlyMap<number, Box>, loose: Box[], found: PdfPictures | undefined): DrawnOpener {
  const none: DrawnOpener = { drawn: new Set(), apart: null, others: [] };
  const unfound = titles.filter((index) => !at.has(index));
  if (!found || (!words.length && !unfound.length)) return none;
  const { paragraphs, print, match, layout } = book;
  const { width, height } = layout.pages[page]!;
  const trim = { x0: 0, y0: 0, x1: width, y1: height };
  const own = (boxes: number[][]): Box[] => boxes.flatMap((one) => {
    const whole = onTrimmed(one, print[page + match.offset]!);
    const box = clipped(whole, trim);
    // Lines have no area, but what has none left is of the facing page.
    return box.x1 >= box.x0 && box.y1 >= box.y0 && (areaOf(box) > 0 || !areaOf(whole)) ? [box] : [];
  });
  const [images, shapes, rules] = [found.images, found.drawings, found.rules ?? []].map(own) as [Box[], Box[], Box[]];
  const drawn = unfound.length ? drawnTitles(book, page, unfound, shapes, rules) : new Map<number, Box>();
  if (!drawn) return none;
  const names = titles.flatMap((index) => drawn.get(index) ?? at.get(index) ?? []);
  const framed = words.flatMap((index) => (at.has(index) ? [] : [framesOf(book, paragraphs[index]!.story, page).map((box) => grown(box, OUT))]));
  const said = [...framed, ...words.flatMap((index) => (at.has(index) ? [[at.get(index)!]] : []))];
  // What is within the lines of the titles is them, and shapes within the frame of words not found are these.
  const isTitle = (one: Box): boolean => names.some((box) => isWithin(one, grown(box, 1)));
  const isSaid = (one: Box): boolean => framed.flat().some((box) => isWithin(one, box));
  const marks = [...images, ...[...shapes, ...rules].filter((one) => !isSaid(one))].filter((one) => !isTitle(one));
  const pattern = names.length ? patternOf(names, marks) : null;
  if (!pattern) return none;
  const { box, rest } = pattern;
  const running = own((found.rules ?? []).filter((rule) => isRunningLine(book.running, rule)));
  const isRunning = (one: Box): boolean => running.some((line) => isWithin(one, line));
  const isApart = words.length > 0 && rest.every(isRunning) && said.every((boxes) => boxes.length > 0 && boxes.every((one) => !overlap(one, box))) && loose.every((one) => isWithin(one, box));
  return { drawn: new Set(drawn.keys()), apart: isApart ? box : null, others: isApart ? [...framed.flat(), ...running] : [] };
}
