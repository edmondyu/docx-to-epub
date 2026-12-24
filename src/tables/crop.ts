import { boxOf, raisedIn, type Box, type TableHit } from "./locate.js";
import { DESCENT, type PdfChar, type PdfRead, type Raster } from "./pdf.js";
import type { WordTable } from "./word.js";

/** The part of a table on one page, in points from the page's top left. */
export interface TablePart {
  page: number;
  /** The whole page, in square points. */
  pageArea: number;
  /** What is cut out. */
  crop: Box;
  /** The table itself, its lines included. */
  tight: Box;
  /** The size of the smallest text, notes' marks and raised or lowered characters aside. */
  size: number;
  /** How many of the header's rows it has of its own, and how many it repeats. */
  headerRows: { own: number; repeated: number };
  /** Where the header row the PDF repeats ends and the rows after it begin; null when it repeats none. */
  afterHeader: [number, number] | null;
  isHeaderOnly: boolean;
  /** How many images it has here, and whether something else may be a picture; null where that is not known. */
  pictures: { found: number; mayHaveMore: boolean } | null;
  /** Whether ink beside the text was taken in with no line to show that it is the table's, and whether some is a drawing. */
  guessed: { isAny: boolean; hasDrawing: boolean };
  /** Other text within the cut, ink cut through, or a picture that may be the table's left out; empty when the cut is clean. */
  faults: ("other-text" | "cut-ink" | "picture-out")[];
}

/** Lines count as the table's this far from its text. */
const REACH = 16;
const LINE_MAX = 4;
/** What is kept around an edge with a line, and around one without: sides, then top and bottom. */
const PAD_LINE = 0.6;
const PAD_SIDE = 4;
const PAD_BLOCK = 8;
/** Lighter than this is paper. */
const PAPER = 250;

/** A patch of ink larger than this both ways, in points, may be a picture. */
const PICTURE_MIN = 5;

/** As many pixels as a page may be drawn at, within what browsers on phones allow a canvas. */
const PIXELS_MAX = 16_000_000;
export const scaleWithin = (scale: number, area: number): number => Math.min(scale, Math.sqrt(PIXELS_MAX / area));

const range = (from: number, to: number): number[] => Array.from({ length: to - from }, (_, i) => from + i);

/** A connected patch of ink, its box in pixels. */
interface Patch {
  box: Box;
  isTable: boolean;
}

function patchesOf(isInk: (x: number, y: number) => boolean, width: number, top: number, bottom: number): Patch[] {
  const seen = new Uint8Array(width * Math.max(bottom - top, 0));
  const patches: Patch[] = [];
  for (let y = top; y < bottom; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const first = (y - top) * width + x;
      if (seen[first] || !isInk(x, y)) continue;
      seen[first] = 1;
      const stack = [first];
      let box: Box = [x, y, x + 1, y + 1];
      while (stack.length) {
        const at = stack.pop()!;
        const cx = at % width;
        const cy = top + (at - cx) / width;
        box = [Math.min(box[0], cx), Math.min(box[1], cy), Math.max(box[2], cx + 1), Math.max(box[3], cy + 1)];
        for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]] as const) {
          if (nx < 0 || nx >= width || ny < top || ny >= bottom) continue;
          const next = (ny - top) * width + nx;
          if (seen[next] || !isInk(nx, ny)) continue;
          seen[next] = 1;
          stack.push(next);
        }
      }
      patches.push({ box, isTable: false });
    }
  }
  return patches;
}

/** Text goes off its page past this, in points. */
const OFF_PAGE = 1;

/** Images this close, in points, are parts of one. */
const PICTURE_GAP = 0.5;

/** What a page has besides text and lines, null where the PDF's reader does not say. */
export type PagePictures = { images: Box[]; drawings: Box[] } | null;

const isLargeBox = (box: Box): boolean => Math.min(box[2] - box[0], box[3] - box[1]) > PICTURE_MIN;
const holds = (box: Box, x: number, y: number): boolean => x > box[0] && x < box[2] && y > box[1] && y < box[3];
const isOver = (a: Box, b: Box, gap = 0): boolean => a[0] - gap < b[2] && a[2] + gap > b[0] && a[1] - gap < b[3] && a[3] + gap > b[1];

/** The table's pictures in a cut: images apart from those behind its text, an image in parts taken for one. */
function picturesIn({ images, drawings }: NonNullable<PagePictures>, crop: Box, chars: PdfChar[]): NonNullable<TablePart["pictures"]> {
  const isHere = (box: Box): boolean => isLargeBox(box) && holds(crop, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
  const isBehind = (box: Box): boolean => chars.some(({ x0, y0, x1, y1 }) => holds(box, (x0 + x1) / 2, (y0 + y1) / 2));
  let found = images.filter((box) => isHere(box) && !isBehind(box));
  for (let count = -1; count !== found.length; ) {
    count = found.length;
    found = found.reduce<Box[]>((all, box) => {
      const near = all.findIndex((one) => isOver(one, box, PICTURE_GAP));
      if (near < 0) return [...all, box];
      const one = all[near]!;
      all[near] = [Math.min(one[0], box[0]), Math.min(one[1], box[1]), Math.max(one[2], box[2]), Math.max(one[3], box[3])];
      return all;
    }, []);
  }
  return {
    found: found.length,
    mayHaveMore: images.some((box) => isHere(box) && isBehind(box)) || drawings.some((box) => isHere(box) && !isBehind(box)),
  };
}

/**
 * Cuts the table out of each page it is on, by the ink on the page rather than the lines the PDF draws.
 * The cut never passes the nearest text above and below that is not the table's.
 */
export async function cropTable(
  pdf: PdfRead,
  hit: TableHit,
  { headerRows, pictures }: Pick<WordTable, "headerRows" | "pictures">,
  ink: (page: number) => Promise<Raster & { scale: number }>,
  picturesOn: (page: number) => Promise<PagePictures>,
): Promise<TablePart[]> {
  const cellChars = hit.spans.flatMap(({ at }) => at.filter((i) => i >= 0));
  const own = new Set([...cellChars, ...hit.extras.flatMap(({ from, to }) => range(from, to))]);
  const pageOf = (i: number): number => pdf.chars[i]!.page;
  const onLine = hit.spans.flatMap(({ at }) => {
    const here = at.filter((i) => i >= 0);
    const chars = here.map((i) => pdf.chars[i]!);
    return here.filter((_, i) => !raisedIn(chars, chars[i]!));
  });
  const sizes = onLine.map((i) => pdf.chars[i]!.size);
  // A repeated header has sizes its own cells have, so that a mark in it is known by its size.
  const isRead = (size: number): boolean => sizes.some((one) => Math.abs(one - size) < 0.1);
  const readable = new Set([...onLine, ...hit.extras.filter(({ kind }) => kind !== "note").flatMap(({ kind, from, to }) => range(from, to).filter((i) => kind === "number" || isRead(pdf.chars[i]!.size)))]);
  const parts: TablePart[] = [];
  const pagesOn = [...new Set([...own].map(pageOf))].sort((a, b) => a - b);
  for (const page of pagesOn) {
    const here = [...own].filter((i) => pageOf(i) === page);
    const text = boxOf(pdf, here);
    const { start, end, width, height } = pdf.pages[page - 1]!;
    const others = range(start, end).filter((i) => !own.has(i)).map((i) => pdf.chars[i]!);
    const ceiling = Math.max(0, ...others.filter(({ y1 }) => y1 <= text[1] + 3).map(({ y1, size }) => y1 - size * DESCENT));
    const floor = Math.min(height, ...others.filter(({ y0 }) => y0 >= text[3] - 3).map(({ y0, size }) => y0 + size * 0.04));

    const { data, width: W, height: H, scale } = await ink(page);
    const top = Math.ceil(ceiling * scale);
    const bottom = Math.min(H, Math.floor(floor * scale));
    const isInk = (x: number, y: number): boolean => {
      const at = (y * W + x) * 4;
      return data[at]! < PAPER || data[at + 1]! < PAPER || data[at + 2]! < PAPER;
    };
    const patches = patchesOf(isInk, W, top, bottom);
    let table = text.map((value) => value * scale) as Box;
    const isLarge = ({ box: [x0, y0, x1, y1] }: Patch): boolean => Math.min(x1 - x0, y1 - y0) > PICTURE_MIN * scale;
    const wide = (text[2] - text[0]) * scale * 0.5;
    const guessed: Box[] = [];
    for (let grew = true; grew; ) {
      grew = false;
      for (const patch of patches) {
        if (patch.isTable) continue;
        const [x0, y0, x1, y1] = patch.box;
        const overlaps = y0 < table[3] && y1 > table[1] && x0 < table[2] && x1 > table[0];
        const isLineNear = x0 < table[2] && x1 > table[0] && x1 - x0 >= wide && y1 - y0 <= LINE_MAX * scale && y0 - table[3] <= REACH * scale && table[1] - y1 <= REACH * scale;
        const isPictureBeside = pictures.isAny && isLarge(patch) && y0 < table[3] && y1 > table[1];
        if (!overlaps && !isLineNear && !isPictureBeside) continue;
        if (!overlaps && isPictureBeside) guessed.push(patch.box.map((value) => value / scale) as Box);
        patch.isTable = true;
        grew = true;
        table = [Math.min(table[0], x0), Math.min(table[1], y0), Math.max(table[2], x1), Math.max(table[3], y1)];
      }
    }

    const [left, up, right, down] = table;
    const isLineAcross = (y: number): boolean => range(Math.ceil(left), Math.floor(right)).filter((x) => isInk(x, y)).length >= (right - left) / 2;
    const isLineDown = (x: number): boolean => range(Math.ceil(up), Math.floor(down)).filter((y) => isInk(x, y)).length >= (down - up) / 2;
    const pad = (hasLine: boolean, open: number): number => (hasLine ? PAD_LINE : open) * scale;
    const padLeft = pad(isLineDown(Math.min(W - 1, Math.round(left) + 1)), PAD_SIDE);
    const padTop = pad(isLineAcross(Math.min(H - 1, Math.round(up) + 1)), PAD_BLOCK);
    const padRight = pad(isLineDown(Math.max(0, Math.round(right) - 2)), PAD_SIDE);
    const padBottom = pad(isLineAcross(Math.max(0, Math.round(down) - 2)), PAD_BLOCK);
    const rest = patches.filter(({ isTable }) => !isTable).map(({ box }) => box);
    const beside = rest.filter((box) => box[1] < down && box[3] > up);
    const over = rest.filter((box) => box[0] < right + padRight && box[2] > left - padLeft);
    const crop = [
      Math.max(0, left - padLeft, ...beside.filter((box) => box[2] <= left).map((box) => box[2])),
      Math.max(top, up - padTop, ...over.filter((box) => box[3] <= up).map((box) => box[3])),
      Math.min(W, right + padRight, ...beside.filter((box) => box[0] >= right).map((box) => box[0])),
      Math.min(bottom, down + padBottom, ...over.filter((box) => box[1] >= down).map((box) => box[1])),
    ].map((value) => value / scale) as Box;

    const faults: TablePart["faults"] = [];
    const isWithin = ({ x0, y0, x1, y1 }: (typeof others)[number]): boolean => {
      const x = (x0 + x1) / 2;
      const y = (y0 + y1) / 2;
      return x > crop[0] && x < crop[2] && y > crop[1] && y < crop[3];
    };
    if (others.some(isWithin)) faults.push("other-text");
    // A picture in a row without text shows only as ink above or below; one that is on another page shows not at all.
    const isPictureOut =
      (pictures.isAny && patches.some((patch) => !patch.isTable && isLarge(patch))) ||
      (pictures.isFirstRow && page === pagesOn[0] && text[1] * scale - table[1] < REACH * scale) ||
      (pictures.isLastRow && page === pagesOn.at(-1) && table[3] - text[3] * scale < REACH * scale);
    if (isPictureOut) faults.push("picture-out");
    const [cx0, cy0, cx1, cy1] = crop.map((value) => Math.round(value * scale)) as Box;
    const isCutAcross = (y: number): boolean => y > 0 && y < H && range(cx0, cx1).some((x) => isInk(x, y - 1) && isInk(x, y));
    const isCutDown = (x: number): boolean => x > 0 && x < W && range(cy0, cy1).some((y) => isInk(x - 1, y) && isInk(x, y));
    if (isCutAcross(cy0) || isCutAcross(cy1) || isCutDown(cx0) || isCutDown(cx1)) faults.push("cut-ink");
    // The PDF has the text, but no picture of its page shows what is off it.
    else if (text[0] < -OFF_PAGE || text[1] < -OFF_PAGE || text[2] > width + OFF_PAGE || text[3] > height + OFF_PAGE) faults.push("cut-ink");

    const seen = pictures.isAny ? await picturesOn(page) : null;

    const header = hit.extras.find(({ kind, from }) => kind === "header" && pageOf(from) === page);
    const cellsHere = cellChars.filter((i) => pageOf(i) === page);
    parts.push({
      page,
      pageArea: width * height,
      pictures: seen && picturesIn(seen, crop, here.map((i) => pdf.chars[i]!)),
      guessed: { isAny: guessed.length > 0, hasDrawing: !!seen && guessed.some((box) => seen.drawings.some((one) => isOver(one, box)) && !seen.images.some((one) => isOver(one, box))) },
      crop,
      tight: table.map((value) => value / scale) as Box,
      size: Math.min(...(here.some((i) => readable.has(i)) ? here.filter((i) => readable.has(i)) : here).map((i) => pdf.chars[i]!.size)),
      afterHeader: header ? [boxOf(pdf, range(header.from, header.to))[3], boxOf(pdf, cellsHere)[1]] : null,
      headerRows: { own: Math.max(0, ...hit.spans.filter(({ cell, at }) => cell.row < headerRows && at.some((i) => i >= 0 && pageOf(i) === page)).map(({ cell }) => cell.row + 1)), repeated: header?.rows ?? 0 },
      isHeaderOnly: hit.spans.every(({ cell, at }) => cell.row < headerRows || !at.some((i) => i >= 0 && pageOf(i) === page)),
      faults,
    });
  }
  return parts;
}

/** The width of a phone's text column, in CSS pixels, which a table's picture fills. */
const PHONE_WIDTH = 340;
const widthOf = ({ crop }: TablePart): number => crop[2] - crop[0];
/** How tall the smallest text comes out on a phone, in CSS pixels. */
export const phoneSize = (parts: TablePart[]): number => {
  const width = Math.max(...parts.map(widthOf));
  return Math.min(...parts.map(({ size }) => (size * PHONE_WIDTH) / width));
};

/** A picture taller than this many times its width would shrink to fit a screen. */
const JOIN_MAX = 1.33;
const SAME_WIDTH = 1;

/**
 * The parts that go into one picture each. A part goes on the one before where they are as wide and not too tall together;
 * one with only the header always goes with the next, or is left out where the next repeats all of it.
 */
export function groupParts(parts: TablePart[]): TablePart[][] {
  const heightOf = (part: TablePart, isJoined: boolean): number =>
    part.crop[3] - (isJoined && part.afterHeader ? (part.afterHeader[0] + part.afterHeader[1]) / 2 : part.crop[1]);
  const groups: TablePart[][] = [];
  for (const part of parts) {
    const group = groups.at(-1);
    const isHeaderOnly = group?.every((one) => one.isHeaderOnly) ?? false;
    if (group && isHeaderOnly && part.afterHeader && group.every(({ headerRows }) => headerRows.own <= part.headerRows.repeated)) {
      groups[groups.length - 1] = [part];
      continue;
    }
    const height = group ? group.reduce((sum, one, i) => sum + heightOf(one, i > 0), 0) + heightOf(part, true) : 0;
    const isFit = group && Math.abs(widthOf(group[0]!) - widthOf(part)) <= SAME_WIDTH && height <= widthOf(part) * JOIN_MAX;
    if (group && (isHeaderOnly || isFit)) group.push(part);
    else groups.push([part]);
  }
  return groups;
}

const WIDTH = 1200;
/** For small text, which a reader will want to enlarge. */
const WIDTH_SMALL_TEXT = 1600;
const SMALL_TEXT = 9;
/** What a character with many strokes needs to be read when enlarged, in pixels. */
const TEXT_PIXELS = 26;
/** Stores refuse pictures of four million pixels; rounding keeps this one under 3.9 million. */
const PICTURE_PIXELS_MAX = 3_890_000;
const DARK = 200;
const SOFT = 64;

/** One picture of a group's parts, drawn anew from the PDF at the size wanted, with one line where two meet. */
export async function drawGroup(group: TablePart[], render: (page: number, scale: number) => Promise<Raster>): Promise<Raster> {
  const widest = Math.max(...group.map(widthOf));
  const usual = (phoneSize(group) >= SMALL_TEXT ? WIDTH : WIDTH_SMALL_TEXT) / widest;
  const largest = Math.sqrt(PICTURE_PIXELS_MAX / (widest * group.reduce((sum, { crop }) => sum + crop[3] - crop[1], 0)));
  const wanted = Math.min(largest, Math.max(usual, TEXT_PIXELS / Math.min(...group.map(({ size }) => size))));
  // The whole page is drawn for a table that may be a small part of it.
  const scale = Math.min(...group.map(({ pageArea }) => scaleWithin(wanted, pageArea)));
  const width = Math.round(widest * scale);
  const slices: { image: Raster; x: number; y: number; width: number; height: number; endsInLine: boolean }[] = [];
  for (const [i, part] of group.entries()) {
    const image = await render(part.page, scale);
    const px = (value: number): number => Math.round(value * scale);
    const shade = (y: number): number => {
      const row = range(px(part.tight[0]) + 2, Math.min(image.width, px(part.tight[2]) - 2))
        .map((x) => (y * image.width + x) * 4)
        .map((at) => (image.data[at]! + image.data[at + 1]! + image.data[at + 2]!) / 3)
        .sort((a, b) => a - b);
      return row[row.length >> 1] ?? 255;
    };
    /** Whether a row of pixels is a line or a header's fill: most of it is dark, unlike a row through text. */
    const isLine = (y: number): boolean => shade(y) < DARK;
    const thick = Math.ceil(3 * scale);
    let top = px(part.crop[1]);
    let bottom = Math.min(image.height, px(part.crop[3]));
    if (i) {
      if (part.afterHeader) {
        const [from, to] = part.afterHeader.map(px) as [number, number];
        top = range(from, Math.max(from, to)).find(isLine) ?? Math.round((from + to) / 2);
      } else top = px(part.tight[1]);
      // The part above ends in the line this one begins with.
      if (slices.at(-1)!.endsInLine) {
        const first = range(top, top + thick).find(isLine);
        if (first !== undefined) {
          let last = first;
          while (last - first <= thick && isLine(last)) last += 1;
          if (last - first <= thick) top = last;
        }
      }
    }
    let endsInLine = false;
    if (i < group.length - 1) {
      bottom = Math.min(image.height, px(part.tight[3]));
      const last = range(bottom - thick, bottom).reverse().find(isLine);
      if (last !== undefined) {
        endsInLine = true;
        // Its soft edge would show as a break in the lines down the table.
        bottom = shade(last - 1) < shade(last) - SOFT ? last : last + 1;
      }
    }
    const x = px(part.crop[0]);
    slices.push({ image, x, y: top, width: Math.min(width, image.width - x, px(part.crop[2]) - x), height: bottom - top, endsInLine });
  }
  const height = slices.reduce((sum, slice) => sum + slice.height, 0);
  const data = new Uint8Array(width * height * 4).fill(255);
  let y = 0;
  for (const slice of slices) {
    for (let row = 0; row < slice.height; row += 1) {
      const from = ((slice.y + row) * slice.image.width + slice.x) * 4;
      data.set(slice.image.data.subarray(from, from + slice.width * 4), (y + row) * width * 4);
    }
    y += slice.height;
  }
  return { data, width, height };
}
