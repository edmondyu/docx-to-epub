import type { PdfPictures, PdfSource, Raster } from "../tables/pdf.js";
import type { ReportItem } from "../types.js";
import type { readColours } from "./colours.js";
import { areaOf, boxOn, clipped, overlap, shifted, type Layout } from "./layout.js";
import { append } from "./lists.js";
import { shownImages } from "./pictures.js";
import type { PrintedPage } from "./print.js";
import type { Stories } from "./stories.js";
import type { Box, DrawnShape } from "./types.js";

/** Of an image, this much lies on the shape it is the ground of. */
const WITHIN = 0.95;
/** How far from the colour that most of it has a part of a ground may be, in any channel. */
const ALIKE = 6;
const ALIKE_SHARE = 0.7;
/** Two pixels side by side that differ by more than this are of a picture. */
const STEP = 8;
const STEP_SHARE = 0.005;
/** More such steps than this in a square as wide as this, in pixels, are of something drawn there. A thin line across it has 48. */
const [SQUARE, SQUARE_STEPS] = [24, 60];
/** No channel of paper is under this. */
const PAPER = 250;
/** How far the colour of a ground in print may be from the one InDesign names, as neither knows the inks. */
const NAMED = 12;
/** What is no thicker than this, in points, is all edge. */
const EDGES = 4;

/** The colour half of the pixels are under and half above, in each channel. */
function middleColour({ data, width }: Raster, { x0, y0, x1, y1 }: Box): number[] {
  const counts = [0, 1, 2].map(() => new Uint32Array(256));
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) for (let c = 0; c < 3; c += 1) counts[c]![data[(y * width + x) * 4 + c]!]! += 1;
  const half = ((x1 - x0) * (y1 - y0)) / 2;
  return counts.map((own) => {
    let sum = 0;
    return own.findIndex((count) => (sum += count) >= half);
  });
}

/** The colour of a part of a page that is smooth and nearly all of one, null for a picture and for paper. */
export function smoothColour(page: Raster, box: Box): number[] | null {
  const { data, width, height } = page;
  // The edge is mixed with what is beside it.
  const own = clipped({ x0: Math.ceil(box.x0) + 1, y0: Math.ceil(box.y0) + 1, x1: Math.floor(box.x1) - 1, y1: Math.floor(box.y1) - 1 }, { x0: 0, y0: 0, x1: width, y1: height });
  const all = areaOf(own);
  if (!all) return null;
  const colour = middleColour(page, own);
  if (Math.max(...colour) >= PAPER) return null;
  const greyAt = (i: number): number => 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!;
  let [alike, steps, pairs] = [0, 0, 0];
  /** The steps in each square of it, which a small drawing on it has many of. The squares lie half over each other, so that one has most of it. */
  const squares = new Map<number, number>();
  const step = (x: number, y: number): void => {
    steps += 1;
    const half = SQUARE / 2;
    const [column, row] = [Math.floor(x / half), Math.floor(y / half)];
    for (const down of [0, 1]) for (const across of [0, 1]) {
      const square = (row + down) * width + column + across;
      squares.set(square, (squares.get(square) ?? 0) + 1);
    }
  };
  for (let y = own.y0; y < own.y1; y += 1) {
    for (let x = own.x0; x < own.x1; x += 1) {
      const i = (y * width + x) * 4;
      if (Math.abs(data[i]! - colour[0]!) <= ALIKE && Math.abs(data[i + 1]! - colour[1]!) <= ALIKE && Math.abs(data[i + 2]! - colour[2]!) <= ALIKE) alike += 1;
      const grey = greyAt(i);
      if (x + 1 < own.x1) {
        pairs += 1;
        if (Math.abs(greyAt(i + 4) - grey) > STEP) step(x, y);
      }
      if (y + 1 < own.y1) {
        pairs += 1;
        if (Math.abs(greyAt(i + 4 * width) - grey) > STEP) step(x, y);
      }
    }
  }
  return alike >= ALIKE_SHARE * all && steps <= STEP_SHARE * pairs && Math.max(0, ...squares.values()) <= SQUARE_STEPS ? colour : null;
}

export interface Grounds {
  /** What the pages of the PDF with any have, the grounds left out. */
  cleared: Map<number, PdfPictures>;
  /** Those that lie under text, by the pages of the InDesign file. */
  grounds: Pick<DrawnShape, "page" | "box">[];
}

/** What of a box is around another that it shares some of. */
const around = (box: Box, { x0, y0, x1, y1 }: Box): Box[] =>
  [{ ...box, y1: y0 }, { ...box, y0: y1 }, { ...box, x1: x0 }, { ...box, x0: x1 }].map((side) => clipped(side, box)).filter(isLarge);
/** Whether there is anything to see of a part but its edges. */
const isLarge = ({ x0, y0, x1, y1 }: Box): boolean => Math.min(x1 - x0, y1 - y0) >= EDGES;

/**
 * Tells the grounds under text from pictures, which the PDF has as images where InDesign gave them soft edges or a shadow.
 * It takes both files: InDesign has a shape of that colour there with nothing in it, and what print shows is as smooth.
 */
export async function findGrounds(pdf: PdfSource, found: PdfPictures[], { layout, print, offset, stories, colours }: { layout: Layout; print: PrintedPage[]; offset: number; stories: Stories; colours: ReturnType<typeof readColours> }): Promise<Grounds> {
  const grounds = new Set<DrawnShape>();
  const cleared: Grounds["cleared"] = new Map();
  if (!pdf.renderWithout || !found.length) return { cleared, grounds: [] };
  const filled = new Map<number, { shape: DrawnShape; colour: number[]; box: Box; pictures: Box[] }[]>();
  for (const shape of layout.shapes) {
    const { page, fill } = shape;
    const printed = print[page + offset];
    const ink = colours.get(shape.colour);
    if (!printed || !ink || !fill || (fill.story !== null && stories.paragraphs.get(fill.story)?.length)) continue;
    const here = (box: Box): Box => shifted(box, printed.left, printed.top);
    append(filled, printed.number, {
      shape, colour: ink.map((value) => 255 - (255 - value) * fill.tint), box: here(shape.box),
      pictures: layout.graphics.filter(({ pages }) => pages.includes(page)).map((graphic) => here(boxOn(layout, graphic, page))),
    });
  }
  for (const [number, own] of filled) {
    const { images, sizes, hides } = found[number - 1]!;
    const likely = shownImages({ layout, print, offset }, number, images).flatMap((box, at) => {
      const under = isLarge(box) ? own.filter((one) => overlap(one.box, box) >= WITHIN * areaOf(box)) : [];
      return under.length ? [{ at, box, under }] : [];
    });
    if (!likely.length) continue;
    // At 1 a point of the page is a pixel.
    const page = await pdf.renderWithout(number, 1, "all-but-images");
    /** What is left of each image that has a ground: the pictures on it. */
    const left = new Map<number, Box[]>();
    for (const { at, box, under } of likely) {
      // One that goes on under a picture has a part of it in it.
      const over = under[0]!.pictures.filter((picture) => overlap(picture, box) > 0);
      const parts = over.reduce((rest, picture) => rest.flatMap((part) => (overlap(picture, part) > 0 ? around(part, picture) : [part])), [box]);
      const seen = parts.map((part) => smoothColour(page, part));
      const same = parts.length ? under.filter(({ colour }) => seen.every((one) => one && colour.every((value, c) => Math.abs(value - one[c]!) <= NAMED))) : [];
      if (!same.length) continue;
      left.set(at, over.map((picture) => clipped(picture, box)));
      for (const { shape } of same) grounds.add(shape);
    }
    if (!left.size) continue;
    const { view } = print.find((one) => one.number === number)!;
    const kept = images.flatMap((image, at) => {
      if (!left.has(at)) return [{ at, image, share: [1, 1] }];
      return left.get(at)!.map((part) => {
        const shown = [view[0]! + part.x0, view[3]! - part.y1, view[0]! + part.x1, view[3]! - part.y0];
        return { at, image: shown, share: [0, 1].map((i) => (shown[i + 2]! - shown[i]!) / (image[i + 2]! - image[i]!)) };
      });
    });
    cleared.set(number, {
      ...found[number - 1]!, images: kept.map(({ image }) => image),
      ...(sizes && { sizes: kept.map(({ at, share }) => sizes[at]?.map((size, i) => size * share[i]!) ?? null) }),
      ...(hides && { hides: kept.map(({ at }) => hides[at]!) }),
    });
  }
  return { cleared, grounds: [...grounds] };
}

/** Tells of the text whose ground the book has as boxes, by the page of the PDF each begins on, and of the notes that went after it, by theirs. */
export function groundItems({ count, pages, notes, notePages }: { count: number; pages: number[]; notes: number; notePages: number[] }, isDesign: boolean): ReportItem[] {
  if (isDesign) return [{ level: "green", code: "grounds-design", message: "幾乎每頁都有的底色是版面設計，沒有放入 EPUB" }];
  if (!count) return [];
  return [
    { level: "green", code: "grounds-boxed", message: `有 ${count} 段有底色的文字已放入淺底框`, detail: `起始頁：PDF 第 ${pages.join("、")} 頁`, pages },
    ...(notes ? [{ level: "yellow" as const, code: "grounds-notes", message: `有 ${notes} 段印在底色以外的註文，已按次序移到淺底框之後，請核對`, pages: notePages }] : []),
  ];
}
