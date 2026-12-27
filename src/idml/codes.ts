import type { Raster } from "../tables/pdf.js";
import { trimUrl } from "../text/autolink.js";
import { inLanguage } from "../text/language.js";
import type { ImageRef } from "../types.js";
import { lettersOf } from "./print.js";
import type { IdmlBook } from "./read.js";
import { textOf } from "./stories.js";
import type { Box } from "./types.js";

/** A code is nearly as wide as high, whatever little is printed beside it. */
const SQUARE = 1.4;
/** The dark and the light of the squares in its corners run 1 : 1 : 3 : 1 : 1, each off by no more than this of one. */
const RUNS = [1, 1, 3, 1, 1];
const RUN_OFF = 0.5;
/** Codes have at least 21 squares across, and no more than so many in print. */
const ACROSS = { least: 15, most: 120 } as const;
/** The three corners are as large as each other, and as far apart, but for this share. */
const ALIKE = 0.25;
/** The least share of the picture, along its longer side, that a code takes up: one with a code in its corner is something else. */
const MOST = 0.5;
const ADDRESS = /(?:https?:\/\/|www\.)[\w\-.~:/?#[\]@!$&'()*+,;=%]+/giu;

interface Corner {
  x: number;
  y: number;
  unit: number;
  count: number;
}

/** Whether a picture is a QR code, told by the three squares in its corners. */
export function isCode({ data, width, height }: Raster): boolean {
  if (!width || !height || Math.max(width, height) > SQUARE * Math.min(width, height)) return false;
  const isDark = (x: number, y: number): boolean => {
    const i = (y * width + x) * 4;
    return data[i]! + data[i + 1]! + data[i + 2]! < 384;
  };
  /** Where the runs of a line are those of a corner, as its middle and the width of one square. */
  const cornersIn = (length: number, at: (i: number) => boolean): { middle: number; unit: number }[] => {
    const edges = [0];
    for (let i = 1; i < length; i += 1) if (at(i) !== at(i - 1)) edges.push(i);
    edges.push(length);
    return edges.slice(0, -RUNS.length).flatMap((from, i) => {
      if (!at(from)) return [];
      const unit = (edges[i + RUNS.length]! - from) / 7;
      const fits = unit >= 1 && RUNS.every((run, j) => Math.abs(edges[i + j + 1]! - edges[i + j]! - run * unit) <= RUN_OFF * unit * Math.max(1, run / 2));
      return fits ? [{ middle: (edges[i + 2]! + edges[i + 3]!) / 2, unit }] : [];
    });
  };
  const corners: Corner[] = [];
  const step = Math.max(1, Math.floor(height / 400));
  for (let y = 0; y < height; y += step) {
    for (const { middle, unit } of cornersIn(width, (x) => isDark(x, y))) {
      const x = Math.floor(middle);
      const down = cornersIn(height, (at) => isDark(x, at)).find((one) => Math.abs(one.middle - y) <= 1.5 * unit && Math.abs(one.unit - unit) <= ALIKE * unit + 1);
      if (!down) continue;
      const known = corners.find((one) => Math.hypot(one.x - middle, one.y - down.middle) <= 2 * unit);
      if (known) known.count += 1;
      else corners.push({ x: middle, y: down.middle, unit, count: 1 });
    }
  }
  const sure = corners.filter(({ count }) => count > 1);
  return sure.some((a) => sure.some((b) => sure.some((c) => {
    if (a === b || a === c || b === c) return false;
    const [across, down] = [b.x - a.x, c.y - a.y];
    const [side, unit] = [Math.abs(across), a.unit];
    return Math.abs(b.y - a.y) <= 2 * unit && Math.abs(c.x - a.x) <= 2 * unit && Math.abs(side - Math.abs(down)) <= ALIKE * side
      && side + 7 * unit >= MOST * Math.max(width, height) && side / unit + 7 >= ACROSS.least && side / unit + 7 <= ACROSS.most && [b, c].every((one) => Math.abs(one.unit - unit) <= ALIKE * unit + 1);
  })));
}

/** The paper a code needs around it to be read, as a share of its width. */
const QUIET = 0.15;
/** What a code says, null where it cannot be read. Its reader is large, and is loaded only for a book that has codes. */
export async function codeText({ data, width, height }: Raster): Promise<string | null> {
  const edge = Math.ceil(QUIET * Math.max(width, height));
  const [across, down] = [width + 2 * edge, height + 2 * edge];
  const paper = new Uint8ClampedArray(across * down * 4).fill(255);
  for (let y = 0; y < height; y += 1) paper.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + edge) * across + edge) * 4);
  // The book is as good without what it says.
  try {
    const { default: jsQR } = await import("jsqr");
    return jsQR(paper, across, down, { inversionAttempts: "dontInvert" })?.data.trim() || null;
  } catch {
    return null;
  }
}

/** A picture where its page has it. */
export interface PlacedImage {
  image: ImageRef;
  page: number;
  box: Box;
}

/** The one address printed within the width of a code from it, null where there is none, more, or one broken over lines. */
function addressBy({ paragraphs, print, match }: Pick<IdmlBook, "paragraphs" | "print" | "match">, { page, box }: PlacedImage): string | null {
  const printed = print[page + match.offset];
  if (!printed) return null;
  const reach = box.x1 - box.x0;
  const near = { x0: box.x0 - reach, y0: box.y0 - reach, x1: box.x1 + reach, y1: box.y1 + reach };
  const isNear = (address: string): boolean => {
    const letters = lettersOf(address);
    for (let at = printed.letters.indexOf(letters); at >= 0; at = printed.letters.indexOf(letters, at + 1)) {
      const [x, y] = [printed.x[at]!, printed.y[at]!];
      if (x >= near.x0 && x <= near.x1 && y >= near.y0 && y <= near.y1) return true;
    }
    return false;
  };
  const found = new Map<string, boolean>();
  for (const para of paragraphs) {
    if (para.page !== page) continue;
    const text = textOf(para);
    for (const { 0: match, index } of text.matchAll(ADDRESS)) {
      const address = trimUrl(match);
      if (isNear(address)) found.set(address, /^\s*\n\s*[\w/]/.test(text.slice(index + match.length)));
    }
  }
  const [only] = found;
  return found.size === 1 && !only![1] ? only![0] : null;
}

/** What a code is called, with the address it leads to where that is known. */
export const codeName = (language = "zh", address: string | null = null): string => inLanguage(language, {
  hant: `二維碼${address ? `，連結至 ${address}` : ""}`, hans: `二维码${address ? `，链接至 ${address}` : ""}`, ja: `QRコード${address ? `：${address}` : ""}`, other: `QR code${address ? `, to ${address}` : ""}`,
});

/** What the codes among a book's pictures are called, by their files. Which of two an address is of, nothing tells. */
export function codeNames(book: Pick<IdmlBook, "paragraphs" | "print" | "match">, placed: PlacedImage[], language?: string): Map<string, string> {
  const codes = placed.filter(({ image }) => image.isCode);
  return new Map(codes.map((one) => [one.image.href, codeName(language, codes.some((other) => other !== one && other.page === one.page) ? null : addressBy(book, one))]));
}
