import { areaOf, around, joinedBy, overlap, shifted, type Layout } from "./layout.js";
import { letteringIn, type Drawn } from "./lettering.js";
import { append } from "./lists.js";
import { PROBE_MIN, lettersOf } from "./print.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { ReportItem } from "../types.js";
import type { Box, StoryPara } from "./types.js";

/** Something on a page of the PDF that no file of the book tells of. */
export interface Mark {
  /** The page of the PDF, counted from 1. */
  number: number;
  /** On the PDF's page, from its top left. */
  box: Box;
}

/** Where on its page of the PDF something is that is known by its page in the InDesign file. */
export function printedAt({ print, match }: Pick<IdmlBook, "print" | "match">, { page, box }: { page: number; box: Box }): Mark {
  const { number, left, top } = print[page + match.offset]!;
  return { number, box: shifted(box, left, top) };
}

/** Whether most of something is in one of others. */
export const isWithin = ({ number, box }: Mark, others: Mark[]): boolean => others.some((own) => own.number === number && overlap(own.box, box) > 0.5 * areaOf(box));

/** What a page prints that is not yet accounted for, by its trimmed page's top left. */
export interface Leftovers {
  number: number;
  left: number;
  top: number;
  area: number;
  /** Shapes with no letters over them. */
  bare: Drawn[];
  /** Shapes with letters over them, less those of placed pictures. */
  lettered: Box[];
  /** Images too small to be told of by their size alone. */
  images: Box[];
  /** Lines and plain boxes. */
  plain: Box[];
  /** The frames of words that the InDesign file has and print has only as shapes. */
  said: Box[];
  /** Whether a placed picture has it. */
  isStray: (box: Box) => boolean;
  hasLetters: (box: Box) => boolean;
}

/** The same on this many pages dresses them. */
export const REPEATED = 3;
/** An image narrower than this is the edge of one on the next page. */
const BLEED = 3;
/** A shape smaller than this on either side, in points, is a mark or a line. */
const MARK = 24;
/** What takes more of its page than this lies under the rest. */
const GROUND = 0.6;
/** Shapes that fill less than this of what they span stand around something. */
const HOLLOW = 0.3;
/** Plain boxes and lines make a picture only by their number, as a code to scan does. */
const PLAIN = 10;

export const sizeOf = (box: Box): string => `${Math.round(box.x1 - box.x0)}×${Math.round(box.y1 - box.y0)}`;
const placeOf = (box: Box): string => `${sizeOf(box)}@${Math.round(box.x0)},${Math.round(box.y0)}`;
const isThin = (box: Box): boolean => Math.min(box.x1 - box.x0, box.y1 - box.y0) <= BLEED;

/** Sets apart those in each list, which are of one size, that are not the same. */
export type Split = (lists: Mark[][]) => Promise<Mark[][][]>;

/** Marks by what may tell them alike, and what to do with one that is not on several pages. */
export interface Named {
  byName: Map<string, Mark[]>;
  once: (one: Mark) => void;
}

/** Tells what is alike on several pages from the rest; without `split` those that go by one name are alike. */
async function sift(all: Named[], often: (one: Mark) => void, split?: Split): Promise<void> {
  const isRepeated = (own: Mark[]): boolean => new Set(own.map(({ number }) => number)).size >= REPEATED;
  const repeated = all.flatMap(({ byName }) => [...byName.values()].filter(isRepeated));
  const parted = new Map((split && repeated.length ? await split(repeated) : []).map((parts, i) => [repeated[i]!, parts]));
  for (const { byName, once } of all) for (const named of byName.values()) for (const own of parted.get(named) ?? [named]) own.forEach(isRepeated(own) ? often : once);
}

/**
 * The pages on which words of each story may stand that are not found in print: from the last found before them to the next after.
 * `lettersOn` gives what a page prints, as words too short to be looked for may be there all the same.
 */
export function unfoundPages(paragraphs: { page: number; story: string; place: unknown; inlines: StoryPara["inlines"] }[], frames: Layout["frames"], lettersOn: (page: number) => string): (story: string, page: number) => boolean {
  const stories = new Map<string, typeof paragraphs>();
  for (const para of paragraphs) append(stories, para.story, para);
  const spans = new Map<string, [number, number][]>();
  const pagesOfStory = new Map<string, number[]>();
  for (const { story, page } of frames) append(pagesOfStory, story, page);
  for (const [story, own] of stories) {
    let from = -Infinity;
    own.forEach((para, i) => {
      if (para.place) {
        from = para.page;
        return;
      }
      const letters = lettersOf(textOf(para));
      if (!letters) return;
      const to = own.slice(i).find(({ place }) => place)?.page ?? Infinity;
      const isPrinted = letters.length < PROBE_MIN && pagesOfStory.get(story)?.some((page) => page >= from && page <= to && lettersOn(page).includes(letters));
      if (!isPrinted) append(spans, story, [from, to]);
    });
  }
  return (story, page) => !!spans.get(story)?.some(([from, to]) => page >= from && page <= to);
}

interface Group {
  box: Box;
  area: number;
  count: number;
}
export const groupsOf = (boxes: Box[]): Group[] =>
  joinedBy(boxes.map((box) => ({ box, area: areaOf(box), count: 1 })), (a, b) => ({ box: around(a.box, b.box), area: a.area + b.area, count: a.count + b.count }));

/** Sorts what is left on all pages into lettering, small pictures to be looked at, and what only dresses a page, as some of `more` may do. */
export async function sortLeftovers(pages: Leftovers[], split?: Split, more: Named[] = []): Promise<{ lettering: Mark[]; slight: Mark[]; ornaments: Mark[] }> {
  const [lettering, slight, ornaments]: [Mark[], Mark[], Mark[]] = [[], [], []];
  const lines = new Map<string, Mark[]>();
  const single = new Map<string, Mark[]>();
  const loose: { page: Leftovers; boxes: Box[]; plain: Box[] }[] = [];
  const markOf = ({ number, left, top }: Leftovers, box: Box): Mark => ({ number, box: shifted(box, left, top) });

  for (const page of pages) {
    const { bare, images, plain, said, isStray, area } = page;
    const isSaid = ({ box }: Drawn): boolean => said.some((frame) => overlap(frame, box) > 0.5 * areaOf(box));
    const found = letteringIn([...bare, ...plain.map((box): Drawn => ({ box, parts: 0 }))].filter((one) => !isSaid(one)));
    // Among words the book has, what is no line of them is told of at the least.
    const among = letteringIn(bare.filter((one) => isSaid(one) && isStray(one.box))).rest.map(({ box }) => box);
    for (const { box } of groupsOf(among)) if (Math.min(box.x1 - box.x0, box.y1 - box.y0) >= MARK) ornaments.push(markOf(page, box));
    // Titles alike in size differ in their letters.
    for (const line of found.lines) append(lines, [placeOf(line.box), ...line.letters.map(({ box, parts }) => `${sizeOf(box)}/${parts}`)].join(" "), markOf(page, line.box));
    const boxes: Box[] = [];
    for (const { box } of found.rest.filter((one) => one.parts > 0 && isStray(one.box))) if (areaOf(box) < GROUND * area) boxes.push(box); else ornaments.push(markOf(page, box));
    boxes.push(...images.filter((box) => !isThin(box)));
    for (const box of boxes) append(single, placeOf(box), markOf(page, box));
    for (const box of page.lettered) ornaments.push(markOf(page, box));
    loose.push({ page, boxes, plain: found.rest.filter((one) => one.parts === 0 && areaOf(one.box) < GROUND * area).map(({ box }) => box) });
  }

  // What stands in one place on several pages is no part of what is near it on one of them.
  const often = new Set<string>();
  for (const [look, own] of single) if (new Set(own.map(({ number }) => number)).size >= REPEATED) often.add(look);
  const groups = new Map<string, Mark[]>();
  for (const { page, boxes, plain } of loose) {
    const { said, isStray, hasLetters } = page;
    /** Whether shapes only stand around words, or lie under them. */
    const isAroundWords = ({ box, area }: Group): boolean => area < HOLLOW * areaOf(box) && (hasLetters(box) || said.some((frame) => overlap(frame, box) > 0));
    for (const box of boxes.filter((one) => often.has(placeOf(one)))) ornaments.push(markOf(page, box));
    const own = groupsOf(plain).filter(({ box }) => !isThin(box) && isStray(box) && !hasLetters(box));
    for (const { box } of own.filter(({ count }) => count < PLAIN)) ornaments.push(markOf(page, box));
    for (const group of [...groupsOf(boxes.filter((one) => !often.has(placeOf(one)))), ...own.filter(({ count }) => count >= PLAIN)]) {
      const { box } = group;
      if (Math.min(box.x1 - box.x0, box.y1 - box.y0) >= MARK && !isAroundWords(group)) append(groups, sizeOf(box), markOf(page, box));
      else ornaments.push(markOf(page, box));
    }
  }
  const dresses = (one: Mark): void => void ornaments.push(one);
  await sift([{ byName: lines, once: (one): void => void lettering.push(one) }], dresses);
  await sift([{ byName: groups, once: (one): void => void slight.push(one) }, ...more], dresses, split);
  return { lettering: lettering.sort((a, b) => a.number - b.number), slight, ornaments };
}

/** So many lines of lettering this much longer than high are words of a picture, where shorter ones may be the signs of a formula or a map. */
const LINES_MIN = 3;
const LINE_LONG = 6;

/** Those of `placed` with words that are drawn as shapes, which no one can read out of them. */
export function letteredAmong<T extends { page: number; box: Box }>(book: Pick<IdmlBook, "print" | "match" | "lettering">, placed: T[]): T[] {
  return placed.filter((one) => {
    const { number, box } = printedAt(book, one);
    return book.lettering.filter(({ number: on, box: line }) => on === number && overlap(line, box) > 0.5 * areaOf(line) && line.x1 - line.x0 >= LINE_LONG * (line.y1 - line.y0)).length >= LINES_MIN;
  });
}

const pagesOf = (marks: Mark[]): number[] => [...new Set(marks.map(({ number }) => number))].sort((a, b) => a - b);

/** Lettering no text says, and what was taken for no picture. */
export function untoldItems(lettering: Mark[], ornaments: Mark[]): ReportItem[] {
  const [worded, dressed] = [pagesOf(lettering), pagesOf(ornaments)];
  return [
    ...(worded.length ? [{ level: "yellow" as const, code: "pdf-only-lettering", message: `有 ${worded.length} 頁的圖形可能是文字，EPUB 沒有這些字，請核對`, detail: worded.map((number) => `PDF 第 ${number} 頁`).join("\n"), pages: worded }] : []),
    ...(dressed.length ? [{ level: "green" as const, code: "pdf-only-ornament", message: `有 ${dressed.length} 頁的線框、花紋或細小圖案沒有放入 EPUB`, pages: dressed }] : []),
  ];
}
