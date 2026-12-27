import type { PdfPictures } from "../tables/pdf.js";
import { areaOf, around, onTrimmed, overlap } from "./layout.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box } from "./types.js";

/** What is drawn may stand out of its frame by this much, in points. */
const OUT = 3;
/** Each letter of a line takes this much of its size along it, spaced as titles are. */
const PITCH = [0.85, 1.3] as const;
/** What is drawn this near, in points, is of one pattern. */
const NEAR = 8;
/** A title is in a pattern when this share of it is. */
const INSIDE = 0.7;
/** Of the area of a page, what is left beside a pattern may be no more than this. */
const LITTLE = 0.01;

type Book = Pick<IdmlBook, "paragraphs" | "print" | "match" | "layout">;

const grown = ({ x0, y0, x1, y1 }: Box, by: number): Box => ({ x0: x0 - by, y0: y0 - by, x1: x1 + by, y1: y1 + by });
/** Whether the first box has all of the other. */
const isWithin = (a: Box, b: Box): boolean => b.x0 >= a.x0 && b.x1 <= a.x1 && b.y0 >= a.y0 && b.y1 <= a.y1;
/** Whether two touch, as lines have no area to share. */
const isTouched = (a: Box, b: Box): boolean => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
const framesOf = ({ layout }: Book, story: string, page: number): Box[] => layout.frames.flatMap((one) => (one.story === story && one.page === page ? [one.box] : []));

/** What is drawn on a page, from its top left, no further than its edges. */
function marksOn({ print, match, layout }: Book, page: number, { images, drawings, rules = [] }: PdfPictures): { shapes: Box[]; all: Box[] } {
  const printed = print[page + match.offset]!;
  const { width, height } = layout.pages[page]!;
  const own = (boxes: number[][]): Box[] =>
    boxes.map((one) => onTrimmed(one, printed)).map(({ x0, y0, x1, y1 }) => ({ x0: Math.max(0, x0), y0: Math.max(0, y0), x1: Math.min(width, x1), y1: Math.min(height, y1) })).filter(({ x0, y0, x1, y1 }) => x1 >= x0 && y1 >= y0);
  const shapes = own(drawings);
  return { shapes, all: [...own(images), ...shapes, ...own(rules)] };
}

/** How many letters wide a line is, those of an alphabet taking half as much. */
const widthOf = (text: string): number => [...text.replace(/\s+$/, "")].reduce((sum, letter) => sum + (/[\u0020-\u024f]/.test(letter) ? 0.5 : 1), 0);

/**
 * Where titles are that print has as shapes, told by their frames, which have nothing else, and by lines of shapes in these as long as their words are.
 * None is told of unless all of them are found.
 */
function drawnTitles(book: Book, page: number, titles: number[], shapes: Box[]): Map<number, Box> | null {
  const { paragraphs } = book;
  const out = new Map<number, Box>();
  for (const story of new Set(titles.map((index) => paragraphs[index]!.story))) {
    const own = titles.filter((index) => paragraphs[index]!.story === story);
    const [frame, ...others] = framesOf(book, story, page);
    if (!frame || others.length || paragraphs.some((para, index) => para.story === story && para.page === page && !own.includes(index) && textOf(para).trim())) return null;
    const runsDown = frame.y1 - frame.y0 > frame.x1 - frame.x0;
    const lines: Box[] = [];
    const across = ({ x0, y0, x1, y1 }: Box): [number, number] => (runsDown ? [x0, x1] : [y0, y1]);
    for (const shape of shapes.filter((one) => isWithin(grown(frame, OUT), one))) {
      const [from, to] = across(shape);
      const at = lines.findIndex((line) => from < across(line)[1] && to > across(line)[0]);
      if (at < 0) lines.push(shape);
      else lines[at] = around(lines[at]!, shape);
    }
    lines.sort((a, b) => (runsDown ? b.x0 - a.x0 : a.y0 - b.y0));
    if (lines.length !== own.length) return null;
    for (const [i, index] of own.entries()) {
      const { size } = paragraphs[index]!;
      const line = lines[i]!;
      const pitch = (runsDown ? line.y1 - line.y0 : line.x1 - line.x0) / (widthOf(textOf(paragraphs[index]!)) * (size ?? 0));
      if (!(pitch >= PITCH[0] && pitch <= PITCH[1])) return null;
      out.set(index, line);
    }
  }
  return out;
}

/** The pattern some boxes are in, as all that is drawn from one thing to the next beside it. */
function patternOf(titles: Box[], marks: Box[]): Box | null {
  let pattern = titles.reduce(around);
  let left = marks;
  const parts: Box[] = [];
  for (;;) {
    const near = left.filter((one) => isTouched(grown(pattern, NEAR), one));
    if (!near.length) break;
    parts.push(...near);
    left = left.filter((one) => !near.includes(one));
    pattern = near.reduce(around, pattern);
  }
  if (!parts.length) return null;
  const box = parts.reduce(around);
  return titles.every((one) => overlap(one, box) >= INSIDE * areaOf(one)) ? box : null;
}

export interface DrawnOpener {
  /** Where the titles are that print has as shapes, by their paragraphs. */
  drawn: Map<number, Box>;
  /** The pattern the titles are in where all else that is said is outside it, which stays text. */
  apart: Box | null;
}

/** What tells of a page that has its titles in a pattern, with those that print has as shapes; `at` has where the others are. */
export function drawnOpener(book: Book, page: number, titles: number[], words: number[], at: ReadonlyMap<number, Box>, found: PdfPictures): DrawnOpener {
  const { paragraphs } = book;
  const none: DrawnOpener = { drawn: new Map(), apart: null };
  const { shapes, all } = marksOn(book, page, found);
  const unfound = titles.filter((index) => !at.has(index));
  const drawn = unfound.length ? drawnTitles(book, page, unfound, shapes) : new Map<number, Box>();
  if (!drawn) return none;
  const own = [...drawn.values(), ...titles.flatMap((index) => at.get(index) ?? [])];
  const said = words.flatMap((index) => { const box = at.get(index); return box ? [box] : framesOf(book, paragraphs[index]!.story, page); });
  // What is within the lines of the titles is them, and what is within a frame is its words.
  const marks = all.filter((one) => !own.some((box) => isWithin(grown(box, 1), one)) && !said.some((box) => isWithin(grown(box, OUT), one)));
  const pattern = own.length ? patternOf(own, marks) : null;
  if (!pattern) return none;
  const { width, height } = book.layout.pages[page]!;
  const isApart = words.length > 0 && said.length > 0 && !said.some((box) => overlap(box, pattern) > 0) && marks.every((one) => isWithin(grown(pattern, 1), one) || areaOf(one) <= LITTLE * width * height);
  return { drawn, apart: isApart ? pattern : null };
}
