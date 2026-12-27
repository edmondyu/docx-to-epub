import { areaOf, boxOn, fromPdf, overlap, shifted, type Layout } from "./layout.js";
import { append } from "./lists.js";
import { byReading } from "./order.js";
import { lettersOf, pageAt, type PageMatch, type PrintedPage } from "./print.js";
import type { BookPara } from "./read.js";
import { notesOf, textOf } from "./stories.js";
import { groupsOf } from "./untold.js";
import type { PdfPictures } from "../tables/pdf.js";
import type { Box, Graphic, Inline, StoryPara } from "./types.js";

/** A picture has the size InDesign gives it, but for this, in points. */
const OFF = 1.5;
/** One drawn by lines and shapes alone, as a code is, may have so much of its box left white. */
const WHITE = 0.3;
/** How much of a box may be of a picture that is known already. */
const KNOWN = 0.2;

type Placed = Extract<Inline, { kind: "graphic" }> & { placed: NonNullable<Extract<Inline, { kind: "graphic" }>["placed"]> };
const placedIn = (paragraphs: Pick<StoryPara, "inlines">[]): Placed[] =>
  paragraphs.flatMap(({ inlines }) => inlines.flatMap((one) => (one.kind === "graphic" && one.placed && (one.ornament === null || one.isFigure) ? [one as Placed] : [])));

type Size = Placed["placed"] & Pick<Placed, "isFigure">;
const sizeOf = ({ placed, isFigure }: Placed): Size => ({ ...placed, ...(isFigure && { isFigure }) });

/** The boxes that print has of a size, whole images first and else what is drawn close together. */
function ofSize({ images, drawings, rules = [] }: PdfPictures, view: number[], { width, height, isFigure }: Size, isFree: (box: Box) => boolean): Box[] {
  const boxes = (all: number[][], isPart: (box: Box) => boolean): Box[] => all.map((one) => fromPdf(one, view)).filter((box) => isPart(box) && isFree(box));
  const fits = (box: Box, white: number): boolean => {
    const [across, down] = [width - (box.x1 - box.x0), height - (box.y1 - box.y0)];
    // What is left white is so on all sides, but for a scale, which is drawn from one side to the other with room above or below.
    return across >= -OFF && down >= -OFF && across <= OFF + width * white && down <= OFF + height * white && (isFigure || Math.abs(across / width - down / height) <= 0.06);
  };
  const whole: Box[] = [];
  for (const box of boxes(images, (one) => fits(one, 0))) if (!whole.some((one) => overlap(one, box) > 0.9 * areaOf(box))) whole.push(box);
  if (whole.length) return whole;
  // What is larger than the picture, as the ground of the page is, is no part of it.
  const isPart = (box: Box): boolean => box.x1 - box.x0 <= width + OFF && box.y1 - box.y0 <= height + OFF;
  return groupsOf(boxes([...drawings, ...rules], isPart)).flatMap(({ box, count }) => (count > 1 && fits(box, WHITE) ? [box] : []));
}

/** What says from where to where a scale goes, no further before it than this many paragraphs. */
const SCALE = /(\d{1,3})\s*(?:至|到|[-–—~～])\s*(\d{1,3})(?=[^。！？\n]{0,4}(?:評分|评分|打分|計分|计分))/;
const SCALE_NEAR = 12;

/** What to call a scale, by the words before it that say how to mark it. */
function scaleName(paragraphs: Pick<StoryPara, "inlines">[], index: number): string | null {
  for (let i = index - 1; i >= Math.max(0, index - SCALE_NEAR); i -= 1) {
    const [, from, to] = SCALE.exec(textOf(paragraphs[i]!).normalize("NFKC")) ?? [];
    if (from) return `${from} 至 ${to} 量尺`;
  }
  return null;
}

const isSameSize = (a: Box, b: Box): boolean => Math.abs(a.x1 - a.x0 - b.x1 + b.x0) <= OFF && Math.abs(a.y1 - a.y0 - b.y1 + b.y0) <= OFF;

interface Wanted {
  one: Placed;
  alt?: string;
  /** Where in print it may be, as it is counted there, the likeliest first. */
  pages: number[];
}

/** The pages each picture in a paragraph may be on: from that of the letter before it to that of the one after, or the next where no more follow. */
function pagesIn(para: Pick<BookPara, "inlines" | "page" | "place">, print: PrintedPage[], offset: number, around: (number | null)[]): Wanted[] {
  const all = lettersOf(textOf(para)).length;
  // A paragraph with no letters is found in print by those on either side of it, which are on its page or the one beside.
  const near = all ? [] : around.filter((at) => at !== null && Math.abs(at - para.page - offset) <= 1) as number[];
  if (near.length) return placedIn([para]).map((one) => ({ one, pages: [...new Set([...near, para.page + offset, para.page + offset + 1])] }));
  return placedIn([para]).map((one) => {
    const before = lettersOf(textOf({ inlines: para.inlines.slice(0, para.inlines.indexOf(one)) })).length;
    const first = pageAt(print, para, before - 1) ?? para.page + offset;
    const last = before < all ? pageAt(print, para, before + 1) : null;
    return { one, pages: [...new Set([first, last ?? first + 1])] };
  });
}

/**
 * Finds the pictures that stand in the text or in a note, which InDesign has no place for, by their size on the pages where that text may be printed.
 * Only those are taken that a page has as many boxes of the size for as are to be there.
 */
export function anchoredPictures(paragraphs: Pick<BookPara, "inlines" | "page" | "place" | "cells">[], notes: ReadonlyMap<string, StoryPara[]>, { layout, print, match, isVertical }: { layout: Layout; print: PrintedPage[]; match: PageMatch; isVertical: boolean }, found: readonly (PdfPictures | undefined)[]): Graphic[] {
  const wanted = new Map<string, Wanted>();
  const want = ({ one, pages, alt }: Wanted): void => {
    if (!wanted.has(one.id)) wanted.set(one.id, { one, ...(alt && { alt }), pages: pages.filter((at) => print[at] && layout.pages[at - match.offset]) });
  };
  /** Where the last or the first letter is printed of the nearest paragraph before or after that has any. */
  const besides = (index: number, step: 1 | -1): number | null => {
    for (let i = index + step; paragraphs[i]; i += step) {
      const { length } = lettersOf(textOf(paragraphs[i]!));
      if (length) return pageAt(print, paragraphs[i]!, step < 0 ? length - 1 : 0);
    }
    return null;
  };
  for (const [index, para] of paragraphs.entries()) {
    const at = para.place?.page ?? para.page + match.offset;
    pagesIn(para, print, match.offset, placedIn([para]).length ? [besides(index, -1), besides(index, 1)] : []).forEach((own) => want({ ...own, alt: (own.one.isFigure && scaleName(paragraphs, index)) || undefined }));
    for (const one of placedIn(para.cells ?? [])) want({ one, pages: [at, at + 1] });
    for (const id of notesOf(para)) {
      const note = notes.get(id) ?? [];
      const said = lettersOf(note.map(textOf).join("")).slice(0, 12);
      const pages = [at, at + 1, at + 2];
      const on = pages.find((page) => said && print[page]?.letters.includes(said));
      for (const one of placedIn(note)) want({ one, pages: on === undefined ? pages : [on] });
    }
  }

  const out: Graphic[] = [];
  // A spread has the pictures of two pages.
  const sides = new Map<number, number>();
  for (const { number } of print) sides.set(number, (sides.get(number) ?? 0) + 1);
  const taken = new Map<number, Box[]>();
  const boxesOn = (at: number, size: Size): Box[] => {
    const { number, view, left, top } = print[at]!;
    const pictures = found[number - 1];
    if (!pictures) return [];
    const page = at - match.offset;
    const { width } = layout.pages[page]!;
    const isHere = ({ x0, x1 }: Box): boolean => sides.get(number) === 1 || ((x0 + x1) / 2 >= left && (x0 + x1) / 2 < left + width);
    const known = [...layout.graphics.flatMap((one) => (one.pages.includes(page) ? [shifted(boxOn(layout, one, page), left, top)] : [])), ...(taken.get(at) ?? [])];
    return ofSize(pictures, view, size, (box) => isHere(box) && !known.some((one) => areaOf(box) > 0 && overlap(one, box) > KNOWN * areaOf(box)));
  };
  const alike: { size: Size; own: Wanted[] }[] = [];
  for (const one of wanted.values()) {
    const { width, height } = one.one.placed;
    const same = alike.find(({ size }) => Math.abs(size.width - width) <= OFF && Math.abs(size.height - height) <= OFF);
    if (same) same.own.push(one);
    else alike.push({ size: sizeOf(one.one), own: [one] });
  }
  for (const { size, own } of alike) {
    let left = own;
    // Looked for once on each page, until some are taken there.
    const seen = new Map<number, Box[]>();
    const boxesAt = (at: number): Box[] => {
      const boxes = seen.get(at) ?? boxesOn(at, size);
      seen.set(at, boxes);
      return boxes;
    };
    // Those that can be on one page alone are settled first, which leaves fewer for the others, and then those on the likeliest.
    const settle = (isOn: (pages: number[], at: number) => boolean): boolean => {
      for (const at of new Set(left.flatMap(({ pages }) => pages))) {
        const here = left.filter(({ pages }) => isOn(pages, at));
        const boxes = here.length ? [...boxesAt(at)] : [];
        if (!here.length || boxes.length !== here.length) continue;
        const { left: x, top: y } = print[at]!;
        const page = at - match.offset;
        append(taken, at, ...boxes);
        seen.delete(at);
        boxes.sort((a, b) => byReading(a, b, isVertical)).forEach((box, i) => {
          const { one: { id, placed, isFigure }, alt } = here[i]!;
          out.push({ id, page, pages: [page], box: shifted(box, -x, -y), file: placed.file, ...(placed.source && { source: placed.source }), isInText: true, ...(isFigure && { isFigure }), ...(alt && { alt }) });
        });
        left = left.filter((one) => !here.includes(one));
        return true;
      }
      return false;
    };
    for (let isMore = true; isMore && left.length; ) {
      left = left.map(({ pages, ...own }) => ({ ...own, pages: pages.filter((at) => boxesAt(at).length) }));
      isMore = settle((pages, at) => pages.length === 1 && pages[0] === at) || settle((pages, at) => pages[0] === at);
    }
  }
  // A scale is the same wherever its file is placed, though only the first may be told how to mark.
  for (const one of out) if (one.isFigure && !one.alt) one.alt = out.find((other) => other.alt && other.isFigure && other.file === one.file && other.source === one.source && isSameSize(other.box, one.box))?.alt;
  return out;
}
