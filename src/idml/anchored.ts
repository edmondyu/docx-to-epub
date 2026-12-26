import { areaOf, boxOn, fromPdf, overlap, shifted, type Layout } from "./layout.js";
import { append } from "./lists.js";
import { byReading } from "./order.js";
import { lettersOf, type PageMatch, type PrintedPage } from "./print.js";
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
  paragraphs.flatMap(({ inlines }) => inlines.flatMap((one) => (one.kind === "graphic" && one.placed && one.ornament === null ? [one as Placed] : [])));

/** The boxes that print has of a size, whole images first and else what is drawn close together. */
function ofSize({ images, drawings, rules = [] }: PdfPictures, view: number[], { width, height }: Placed["placed"], isFree: (box: Box) => boolean): Box[] {
  const boxes = (all: number[][], isPart: (box: Box) => boolean): Box[] => all.map((one) => fromPdf(one, view)).filter((box) => isPart(box) && isFree(box));
  const fits = (box: Box, white: number): boolean => {
    const [across, down] = [width - (box.x1 - box.x0), height - (box.y1 - box.y0)];
    // What is left white is so on all sides.
    return across >= -OFF && down >= -OFF && across <= OFF + width * white && down <= OFF + height * white && Math.abs(across / width - down / height) <= 0.06;
  };
  const whole: Box[] = [];
  for (const box of boxes(images, (one) => fits(one, 0))) if (!whole.some((one) => overlap(one, box) > 0.9 * areaOf(box))) whole.push(box);
  if (whole.length) return whole;
  // What is larger than the picture, as the ground of the page is, is no part of it.
  const isPart = (box: Box): boolean => box.x1 - box.x0 <= width + OFF && box.y1 - box.y0 <= height + OFF;
  return groupsOf(boxes([...drawings, ...rules], isPart)).flatMap(({ box, count }) => (count > 1 && fits(box, WHITE) ? [box] : []));
}

/**
 * Finds the pictures that stand in the text or in a note, which InDesign has no place for, by their size on the pages where that text may be printed.
 * Only those are taken that one of these pages has as many boxes of the size for.
 */
export function anchoredPictures(paragraphs: Pick<BookPara, "inlines" | "page" | "place" | "cells">[], notes: ReadonlyMap<string, StoryPara[]>, { layout, print, match, isVertical }: { layout: Layout; print: PrintedPage[]; match: PageMatch; isVertical: boolean }, found: readonly (PdfPictures | undefined)[]): Graphic[] {
  const wanted = new Map<string, { pages: number[]; own: Placed[] }>();
  const seen = new Set<string>();
  const want = (own: Placed[], all: number[], text: string): void => {
    const there = all.filter((at) => print[at] && layout.pages[at - match.offset]);
    const said = lettersOf(text).slice(0, 12);
    const on = there.find((at) => said && print[at]!.letters.includes(said));
    const pages = on === undefined ? there : [on];
    for (const one of own) {
      if (seen.has(one.id)) continue;
      seen.add(one.id);
      const key = [pages.join(), Math.round(one.placed.width), Math.round(one.placed.height)].join("|");
      wanted.set(key, { pages, own: [...(wanted.get(key)?.own ?? []), one] });
    }
  };
  for (const para of paragraphs) {
    const at = para.place?.page ?? para.page + match.offset;
    const own = placedIn([para, ...(para.cells ?? [])]);
    if (own.length) want(own, [at, at + 1], textOf(para));
    for (const id of notesOf(para)) {
      const note = notes.get(id) ?? [];
      const inNote = placedIn(note);
      if (inNote.length) want(inNote, [at, at + 1, at + 2], note.map(textOf).join(""));
    }
  }
  const taken = new Map<number, Box[]>();
  return [...wanted.values()].flatMap(({ pages, own }) => {
    const matches = pages.flatMap((at) => {
      const { number, view, left, top } = print[at]!;
      const pictures = found[number - 1];
      if (!pictures) return [];
      const page = at - match.offset;
      const known = [...layout.graphics.flatMap((one) => (one.pages.includes(page) ? [shifted(boxOn(layout, one, page), left, top)] : [])), ...(taken.get(at) ?? [])];
      const boxes = ofSize(pictures, view, own[0]!.placed, (box) => !known.some((one) => areaOf(box) > 0 && overlap(one, box) > KNOWN * areaOf(box)));
      return boxes.length === own.length ? [{ at, page, left, top, boxes: boxes.sort((a, b) => byReading(a, b, isVertical)) }] : [];
    });
    if (matches.length !== 1) return [];
    const { at, page, left, top, boxes } = matches[0]!;
    append(taken, at, ...boxes);
    return own.map(({ id, placed }, i): Graphic => ({ id, page, pages: [page], box: shifted(boxes[i]!, -left, -top), file: placed.file, isInText: true }));
  });
}
