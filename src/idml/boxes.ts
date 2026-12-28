import { areaOf, around, holds, likeness, overlap, turned } from "./layout.js";
import { PROSE, TITLE_CHARS } from "./headings.js";
import { append } from "./lists.js";
import { DESIGN_SHARE, type BoxKind } from "./print-boxes.js";
import { tintedParts, type TintedParts } from "./page-grounds.js";
import { PROBE_MIN, lettersOf, pageAt, reachIn } from "./print.js";
import type { BookPara, IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box, DrawnShape } from "./types.js";

/** Of a frame of text, this much lies on what is drawn as its ground. */
const COVERED = 0.8;
/** Of a page, a ground this large is its colour and no box. */
const WHOLE_PAGE = 0.9;
/** On this share of the pages with text, the grounds that the PDF has as images are so too. */
const GROUND_SHARE = 0.9;
/** Of two boxes told of in two ways, this much is one. */
const SAME_BOX = 0.7;
/** A box of fewer letters is a label. */
const BOX_CHARS = 20;
/** So few letters above the title of a chapter, in the same box, go with it, as the name of a place. */
const ABOVE_CHARS = 40;
/** Text this near to a line on its other side, in points, is parted by it from what is between two lines. */
const NEAR = 20;
/** Two lines as alike as this in where they begin and end, in points, belong together. */
const PAIRED = 6;
/** A letter may stand this far outside what is drawn around it, in points. */
const OUT = 4;
/** A box of more characters than this may go on over the page. */
const LONG_BOX = 200;

/** The boxes print draws around text. */
export interface BookBoxes {
  /** The pages that have any, but for those around pictures with their captions or titles of chapters alone. */
  pages: number[];
  /** The paragraphs of each, which may go on over several pages. */
  made: BookPara[][];
  /** Those with the title of a chapter in them, and what is said under it, which are no boxes of the text. */
  titled: BookPara[][];
  /** What print has around each of these. */
  kinds: Map<BookPara[], BoxKind>;
  /** Those of them that are on grounds the PDF has as images, with the notes printed under these between them. */
  grounded: { own: BookPara[]; notes: BookPara[] }[];
  /** Those of whole pages, which are in `made` too. */
  onTints: TintedParts;
  /** Whether nearly all the text is on such grounds, which are then of the design of its pages. */
  isGroundDesign: boolean;
}

const charsOf = (own: BookPara[]): number => own.reduce((sum, para) => sum + textOf(para).trim().length, 0);

/** Whether two lines are above and below, or on either side of, what is between them. */
const isPair = (a: Box, b: Box): boolean => isAbove(a, b) || isAbove(turned(a), turned(b));
const isAbove = (a: Box, b: Box): boolean => Math.abs(a.x0 - b.x0) < PAIRED && Math.abs(a.x1 - b.x1) < PAIRED && Math.abs(a.y0 - b.y0) > PAIRED;
/** Whether a frame is as wide as a box and right above or below it. */
const isNext = (frame: Box, box: Box): boolean =>
  Math.abs(frame.x0 - box.x0) < NEAR && Math.abs(frame.x1 - box.x1) < NEAR && !overlap(frame, box) && Math.min(Math.abs(frame.y1 - box.y0), Math.abs(frame.y0 - box.y1)) < NEAR;

/** What is drawn on each page as a box around text: a ground or a line around it, or a line on either side. */
function drawnBoxes({ pages, shapes }: IdmlBook["layout"], frames: { page: number; box: Box }[]): { found: Map<number, Box[]>; kinds: Map<Box, BoxKind> } {
  const kinds = new Map<Box, BoxKind>();
  const [framesOn, shapesOn, alike] = [new Map<number, Box[]>(), new Map<number, DrawnShape[]>(), new Map<string, DrawnShape[]>()];
  for (const { page, box } of frames) append(framesOn, page, box);
  for (const shape of shapes) {
    append(shapesOn, shape.page, shape);
    append(alike, shape.colour, shape);
  }
  const isDesign = ({ colour, box }: DrawnShape): boolean => {
    const own = new Set(alike.get(colour)!.filter((one) => likeness(one.box, box) > COVERED).map(({ page }) => page));
    return own.size > 1 && own.size > DESIGN_SHARE * pages.length;
  };
  const found = new Map<number, Box[]>();
  for (const [page, own] of shapesOn) {
    const { width, height } = pages[page]!;
    const isAround = (box: Box): boolean => !!framesOn.get(page)?.some((frame) => overlap(frame, box) >= COVERED * areaOf(frame));
    for (const shape of own) if (!shape.isLine && areaOf(shape.box) < WHOLE_PAGE * width * height && isAround(shape.box) && !isDesign(shape)) {
      append(found, page, shape.box);
      kinds.set(shape.box, shape.isOutline ? "lines" : "ground");
    }
    const lines = own.filter((shape) => shape.isLine && !isDesign(shape)).map(({ box }) => box);
    // Three or more alike part what is between them.
    for (const line of lines) {
      const [other, ...more] = lines.filter((one) => one !== line && isPair(line, one));
      if (!other || more.length || lines.indexOf(other) < lines.indexOf(line)) continue;
      const box = around(line, other);
      // So do two with more of the text right outside them, as under each entry of a list.
      const isRow = isAbove(line, other);
      if (isAround(box) && !framesOn.get(page)!.some((frame) => (isRow ? isNext(frame, box) : isNext(turned(frame), turned(box))))) {
        append(found, page, box);
        kinds.set(box, isRow ? "rows" : "lines");
      }
    }
  }
  return { found, kinds };
}

/** So many letters further on than it is told to, a paragraph may begin, as some before it are outlines. */
const LATE = 8;

/**
 * The ground under each paragraph that is on one. Where a paragraph begins is not sure to the letter when print has some as outlines,
 * so most of its letters on that page tell. One found in the running head instead, or not at all, is looked for between those before and after it.
 */
function groundsUnder({ paragraphs, layout, print }: Pick<IdmlBook, "paragraphs" | "layout" | "print">, onGround: Map<number, Box[]>): Map<BookPara, Box> {
  /** Each that is known to be on one or on none. */
  const under = new Map<BookPara, Box | null>();
  /** The first of some boxes that most of some letters are in. */
  const mostlyIn = (boxes: Box[], on: number, from: number, to: number): Box | null => {
    const { x, y } = print[on]!;
    const end = Math.min(to, x.length);
    return boxes.find((box) => {
      let within = 0;
      for (let i = from; i < end; i += 1) if (holds(box, x[i]!, y[i]!, OUT)) within += 1;
      return within * 2 > end - from;
    }) ?? null;
  };
  const frames = new Map<string, Box[]>();
  for (const { story, page, box } of layout.frames) if (onGround.has(page)) append(frames, `${page} ${story}`, box);
  /** Tells of a paragraph by where its letters are, unless they are in none of its frames. */
  const isSettled = (para: BookPara, on: number, from: number, to: number): boolean => {
    if (!mostlyIn(frames.get(`${para.page} ${para.story}`) ?? [], on, from, to)) return false;
    under.set(para, mostlyIn(onGround.get(para.page)!, on, from, to));
    return true;
  };
  const stories = new Map<string, BookPara[]>();
  for (const para of paragraphs) if (!para.isPicture && onGround.has(para.page)) append(stories, para.story, para);
  for (const own of stories.values()) {
    const placed = new Set<BookPara>();
    for (const para of own) if (para.place && isSettled(para, para.place.page, para.place.at, para.place.at + reachIn(print, para.place, para))) placed.add(para);
    /** The nearest before and after one that are told of in `of`. */
    const beside = (at: number, of: { has: (para: BookPara) => boolean }): (BookPara | undefined)[] => {
      let [before, after] = [at - 1, at + 1];
      while (own[before] && !of.has(own[before]!)) before -= 1;
      while (own[after] && !of.has(own[after]!)) after += 1;
      return [own[before], own[after]];
    };
    for (const [i, para] of own.entries()) {
      const letters = lettersOf(textOf(para));
      if (placed.has(para) || !letters) continue;
      const [before, after] = beside(i, placed).map((one) => (one?.page === para.page ? one : undefined));
      const on = (before ?? after)?.place!.page;
      if (on === undefined) continue;
      const from = before ? before.place!.at + Math.ceil(lettersOf(textOf(before)).length / 2) : 0;
      const { letters: printed } = print[on]!;
      // One after it that begins right there may have the same words in it.
      const isExact = !!after && printed.startsWith(lettersOf(textOf(after)).slice(0, PROBE_MIN), after.place!.at);
      const between = printed.slice(from, after && after.place!.at + (isExact ? 0 : LATE + letters.length));
      const found = after ? between.lastIndexOf(letters) : between.indexOf(letters);
      if (found >= 0) isSettled(para, on, from + found, from + found + letters.length);
    }
    for (const para of own) {
      if (under.has(para)) continue;
      const [frame, ...more] = frames.get(`${para.page} ${para.story}`) ?? [];
      const box = frame && !more.length ? onGround.get(para.page)!.find((one) => overlap(frame, one) >= COVERED * areaOf(frame)) : undefined;
      if (box) under.set(para, box);
    }
    for (const [i, para] of own.entries()) if (!under.has(para) && beside(i, under).every((one) => one && under.get(one))) under.set(para, onGround.get(para.page)![0]!);
  }
  return new Map([...under].filter((one): one is [BookPara, Box] => one[1] !== null));
}

/**
 * Which paragraphs of the text print has in boxes, `runs` being those that follow each other with only pictures between them,
 * each with the title of a chapter before it, if any. `isTitle` tells the titles within a chapter.
 */
export function boxesOf({ paragraphs, layout, print, grounds, framed, isVertical, tinted: tints = new Map() }: Pick<IdmlBook, "paragraphs" | "layout" | "print" | "grounds" | "framed" | "isVertical"> & Partial<Pick<IdmlBook, "tinted">>, runs: { title: BookPara | null; own: BookPara[] }[], isTitle: (para: BookPara) => boolean): BookBoxes {
  const chars = new Map<string, number>();
  for (const para of paragraphs) chars.set(para.story, (chars.get(para.story) ?? 0) + textOf(para).trim().length);
  const titled = new Set(runs.flatMap(({ title }) => (title ? [title.story] : [])));
  const isText = ({ story }: { story: string }): boolean => (chars.get(story) ?? 0) >= BOX_CHARS || titled.has(story);
  const { found: drawn, kinds } = drawnBoxes(layout, layout.frames.filter(isText));
  // What the PDF has around a text, where the file told of none.
  const lined = new Map<number, Box[]>();
  for (const { page, box, kind } of framed) if (!drawn.get(page)?.some((one) => likeness(one, box) > SAME_BOX)) {
    append(lined, page, box);
    kinds.set(box, kind);
  }
  const onGround = new Map<number, Box[]>();
  for (const { page, box } of grounds) {
    append(onGround, page, box);
    kinds.set(box, "ground");
    if (drawn.has(page)) drawn.set(page, drawn.get(page)!.filter((one) => likeness(one, box) <= COVERED));
  }
  const groundOf = groundsUnder({ paragraphs, layout, print }, onGround);
  const linedBy = groundsUnder({ paragraphs, layout, print }, lined);
  const text = runs.flatMap(({ own }) => own);
  const textPages = new Set(text.map(({ page }) => page));
  const isGroundDesign = grounds.length > 0 && [...textPages].filter((page) => onGround.has(page)).length >= GROUND_SHARE * textPages.size
    // A small box on each page is of its text.
    && 2 * charsOf(text.filter((para) => groundOf.has(para))) > charsOf(text);
  if (isGroundDesign) groundOf.clear();
  /** Whether each page with text from one to another has a ground. */
  const isUnbroken = (from: number, to: number): boolean => {
    for (let page = from; page <= to; page += 1) if (textPages.has(page) && !onGround.has(page)) return false;
    return true;
  };
  /** The box a paragraph begins in, or the ground that most of it is on. */
  const boxAt = (para: BookPara): Box | undefined => {
    const { place, page, story } = para;
    const sure = groundOf.get(para) ?? linedBy.get(para);
    if (sure) return sure;
    const own = drawn.get(page);
    if (place) {
      const { x, y } = print[place.page]!;
      return own?.find((box) => holds(box, x[place.at]!, y[place.at]!, OUT));
    }
    // Where its letters are not found, its frame tells.
    const [frame, ...more] = layout.frames.filter((one) => one.story === story && one.page === page);
    return frame && !more.length ? own?.find((box) => overlap(frame.box, box) >= COVERED * areaOf(frame.box)) : undefined;
  };
  /** The lines around the frame that a title begins its text in, where the PDF has its page as outlines and tells no place of any letter. */
  const unseenBox = (title: BookPara): Box | undefined => {
    if (title.place || paragraphs.find(({ story }) => story === title.story) !== title) return undefined;
    const from = ({ x1, y0 }: Box): number => (isVertical ? -x1 : y0);
    const [first] = layout.frames.filter(({ story, page }) => story === title.story && page === title.page).sort((a, b) => from(a.box) - from(b.box));
    return first && drawn.get(title.page)?.find((box) => kinds.get(box) === "lines" && overlap(first.box, box) >= COVERED * areaOf(first.box));
  };
  /** The page that the last letters of a paragraph are on. */
  const lastPageOf = (para: BookPara): number => para.page + (para.place ? pageAt(print, para, lettersOf(textOf(para)).length)! - para.place.page : 0);
  const onTints = tintedParts(paragraphs, runs, tints, isTitle, lastPageOf);
  const isTinted = new Set(onTints.parts.flat());
  const notes = new Map<BookPara[], BookPara[]>();
  const made: BookPara[][] = [];
  const adorned = new Set<Box>();
  // What is around the title of a chapter is there to adorn it, with the short lines above it.
  const ofTitles = runs.map(({ title }) => title && boxAt(title));
  for (const box of ofTitles) if (box) adorned.add(box);
  // Lines all around the title and what is under it, as whom it is by, are a box of the two.
  const framedTitles = runs.flatMap(({ title, own }, at) => {
    if (!title) return [];
    const box = ofTitles[at];
    if (box && (kinds.get(box) !== "lines" || runs[at - 1]?.own.some((para) => boxAt(para) === box))) return [];
    const unseen = box ? undefined : unseenBox(title);
    const isIn = (para: BookPara): boolean => {
      if (box) return boxAt(para) === box;
      const words = textOf(para).trim();
      return para.story === title.story && para.page === title.page && words.length <= TITLE_CHARS && !PROSE.test(words) && !/[。！？]$/.test(words);
    };
    const end = box || unseen ? own.findIndex((para) => !isIn(para)) : 0;
    const under = end < 0 ? own : own.slice(0, end);
    if (!under.length) return [];
    if (unseen) adorned.add(unseen);
    return [[title, ...under]];
  });
  for (const [at, { own }] of runs.entries()) {
    const next = ofTitles[at + 1];
    const above = next ? charsOf(own.filter((para) => boxAt(para) === next)) : 0;
    // A ground that has more than such lines on it is that of the text.
    const isOfText = (box: Box | null | undefined): boolean => !!box && charsOf(own.filter((para) => groundOf.get(para) === box)) > ABOVE_CHARS;
    const adorning = [ofTitles[at], ...(above <= ABOVE_CHARS ? [next] : [])].filter((box) => !isOfText(box));
    let last: { para: BookPara; box: Box } | null = null;
    let between: BookPara[] = [];
    for (const para of own) {
      // The box of a whole part has no others in it.
      if (isTinted.has(para)) {
        last = null;
        between = [];
        continue;
      }
      const found = boxAt(para);
      // A note under the ground of a text that goes on over the page does not part it.
      if (!found && last && groundOf.has(last.para) && para.isPlaced && para.story !== last.para.story && isUnbroken(last.para.page, para.page) && !isTitle(para) && para.size !== null && para.size < Math.max(...made.at(-1)!.map(({ size }) => size ?? 0))) {
        between.push(para);
        continue;
      }
      const box = found && adorning.includes(found) ? undefined : found;
      // One goes on in the box of the next page, unless a title begins another there, and a ground until there is text on none.
      if (box && last && (box === last.box || (groundOf.has(para) && groundOf.has(last.para) && isUnbroken(last.para.page, para.page)) || (para.page === last.para.page + 1 && !isTitle(para) && kinds.get(box) === kinds.get(last.box) && (para.story === last.para.story || likeness(box, last.box) > COVERED)))) {
        made.at(-1)!.push(para);
        if (between.length) append(notes, made.at(-1)!, ...between);
      }
      else if (box) made.push([para]);
      last = box ? { para, box } : null;
      between = [];
    }
  }
  const kindOf = ([first]: BookPara[]): BoxKind => kinds.get(boxAt(first!)!)!;
  const isOnGround = ([first]: BookPara[]): boolean => groundOf.has(first!);
  // A few words on one, as on a title page, are a label.
  const boxes = made.filter((own) => !isOnGround(own) || charsOf(own) >= BOX_CHARS);
  const inMade = new Set(made.flat());
  const ofRuns = new Set(runs.map(({ title }) => title));
  const used = new Set([...inMade].map(boxAt));
  for (const para of paragraphs) if (para.isCaption) {
    const own = boxAt(para);
    if (own && !used.has(own)) adorned.add(own);
  }
  return { onTints, titled: framedTitles, kinds: new Map([...onTints.parts.map((own) => [own, "ground"] as const), ...boxes.map((own) => [own, kindOf(own)] as const), ...framedTitles.map((own) => [own, "lines"] as const)]), pages: [...[...drawn].flatMap(([page, own]) => (own.every((box) => adorned.has(box)) ? [] : [page])), ...[...linedBy].flatMap(([para, box]) => (inMade.has(para) || adorned.has(box) || para.table !== null || isTitle(para) || ofRuns.has(para) ? [] : [para.page]))], made: [...boxes, ...onTints.parts], grounded: boxes.filter(isOnGround).map((own) => ({ own, notes: notes.get(own) ?? [] })), isGroundDesign };
}

/** Whether a box is so long that it may go on over the page. */
export const isLongBox = (own: BookPara[]): boolean => own.length > 1 || textOf(own[0]!).length > LONG_BOX;

/** What the boxes other than those on a ground have around them. */
const KINDS: Record<Exclude<BoxKind, "ground">, string> = {
  lines: "background-color: transparent;",
  left: "background-color: transparent; border-width: 0 0 0 4px; padding: 0 0 0 1em;",
  rows: "background-color: transparent; border-width: 1px 0; padding: 1em 0;",
};
export const boxCss = (kinds: BoxKind[]): string => [...new Set(kinds)].sort().map((kind) => (kind === "ground" ? "" : `div.box.box-${kind} { ${KINDS[kind]} }\n`)).join("");
