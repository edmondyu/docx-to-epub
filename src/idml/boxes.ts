import { areaOf, around, holds, likeness, overlap, turned } from "./layout.js";
import { append } from "./lists.js";
import type { BookPara, IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box, DrawnShape } from "./types.js";

/** Of a frame of text, this much lies on what is drawn as its ground. */
const COVERED = 0.8;
/** Of a page, a ground this large is its colour and no box. */
const WHOLE_PAGE = 0.9;
/** On this share of the pages, the same shape is of their design, which may be on the left or the right ones only. */
const DESIGN_SHARE = 0.4;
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
}

/** Whether two lines are above and below, or on either side of, what is between them. */
const isPair = (a: Box, b: Box): boolean => isAbove(a, b) || isAbove(turned(a), turned(b));
const isAbove = (a: Box, b: Box): boolean => Math.abs(a.x0 - b.x0) < PAIRED && Math.abs(a.x1 - b.x1) < PAIRED && Math.abs(a.y0 - b.y0) > PAIRED;
/** Whether a frame is as wide as a box and right above or below it. */
const isNext = (frame: Box, box: Box): boolean =>
  Math.abs(frame.x0 - box.x0) < NEAR && Math.abs(frame.x1 - box.x1) < NEAR && !overlap(frame, box) && Math.min(Math.abs(frame.y1 - box.y0), Math.abs(frame.y0 - box.y1)) < NEAR;

/** What is drawn on each page as a box around text: a ground or a line around it, or a line on either side. */
function drawnBoxes({ pages, shapes }: IdmlBook["layout"], frames: { page: number; box: Box }[]): Map<number, Box[]> {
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
    for (const shape of own) if (!shape.isLine && areaOf(shape.box) < WHOLE_PAGE * width * height && isAround(shape.box) && !isDesign(shape)) append(found, page, shape.box);
    const lines = own.filter((shape) => shape.isLine && !isDesign(shape)).map(({ box }) => box);
    // Three or more alike part what is between them.
    for (const line of lines) {
      const [other, ...more] = lines.filter((one) => one !== line && isPair(line, one));
      if (!other || more.length || lines.indexOf(other) < lines.indexOf(line)) continue;
      const box = around(line, other);
      // So do two with more of the text right outside them, as under each entry of a list.
      const isRow = isAbove(line, other);
      if (isAround(box) && !framesOn.get(page)!.some((frame) => (isRow ? isNext(frame, box) : isNext(turned(frame), turned(box))))) append(found, page, box);
    }
  }
  return found;
}

/**
 * Which paragraphs of the text print has in boxes, `runs` being those that follow each other with only pictures between them,
 * each with the title of a chapter before it, if any. `isTitle` tells the titles within a chapter.
 */
export function boxesOf({ paragraphs, layout, print }: Pick<IdmlBook, "paragraphs" | "layout" | "print">, runs: { title: BookPara | null; own: BookPara[] }[], isTitle: (para: BookPara) => boolean): BookBoxes {
  const chars = new Map<string, number>();
  for (const para of paragraphs) chars.set(para.story, (chars.get(para.story) ?? 0) + textOf(para).trim().length);
  const isText = ({ story }: { story: string }): boolean => (chars.get(story) ?? 0) >= BOX_CHARS;
  const drawn = drawnBoxes(layout, layout.frames.filter(isText));
  /** The box a paragraph begins in. */
  const boxAt = (para: BookPara): Box | undefined => {
    const { place, page, story } = para;
    const own = drawn.get(page);
    if (place) {
      const { x, y } = print[place.page]!;
      return own?.find((box) => holds(box, x[place.at]!, y[place.at]!, OUT));
    }
    // Where its letters are not found, its frame tells.
    const [frame, ...more] = layout.frames.filter((one) => one.story === story && one.page === page);
    return frame && !more.length ? own?.find((box) => overlap(frame.box, box) >= COVERED * areaOf(frame.box)) : undefined;
  };
  const made: BookPara[][] = [];
  const adorned = new Set<Box>();
  // What is around the title of a chapter is there to adorn it, with the short lines above it.
  const ofTitles = runs.map(({ title }) => title && boxAt(title));
  for (const box of ofTitles) if (box) adorned.add(box);
  for (const [at, { own }] of runs.entries()) {
    const next = ofTitles[at + 1];
    const above = next ? own.filter((para) => boxAt(para) === next).reduce((sum, para) => sum + textOf(para).trim().length, 0) : 0;
    const adorning = [ofTitles[at], ...(above <= ABOVE_CHARS ? [next] : [])];
    let last: { para: BookPara; box: Box } | null = null;
    for (const para of own) {
      const found = boxAt(para);
      const box = found && adorning.includes(found) ? undefined : found;
      // One goes on in the box of the next page, unless a title begins another there.
      if (box && last && (box === last.box || (para.page === last.para.page + 1 && !isTitle(para) && (para.story === last.para.story || likeness(box, last.box) > COVERED)))) made.at(-1)!.push(para);
      else if (box) made.push([para]);
      last = box ? { para, box } : null;
    }
  }
  for (const para of paragraphs) if (para.isCaption) {
    const own = boxAt(para);
    if (own && !made.some((paras) => paras.some((one) => boxAt(one) === own))) adorned.add(own);
  }
  return { pages: [...drawn].flatMap(([page, own]) => (own.every((box) => adorned.has(box)) ? [] : [page])), made };
}

/** Whether a box is so long that it may go on over the page. */
export const isLongBox = (own: BookPara[]): boolean => own.length > 1 || textOf(own[0]!).length > LONG_BOX;
