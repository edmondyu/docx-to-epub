import { clean } from "./word.js";

/** A page's picture, four bytes a pixel. */
export interface Raster {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/** A run of text as pdf.js gives it. */
export interface PdfText {
  str: string;
  transform: number[];
  width: number;
}

export interface PdfPage {
  /** The corners of the page, in points. */
  view: number[];
  items: PdfText[];
}

/** A PDF opened by the caller, as this package brings no PDF reader. */
export interface PdfSource {
  numPages: number;
  /** Counts from 1. */
  page(number: number): Promise<PdfPage>;
  /** Draws a page on white, `scale` pixels to the point. */
  render(number: number, scale: number): Promise<Raster>;
}

/** A character and where it stands, from the top left of its page, in points. */
export interface PdfChar {
  c: string;
  page: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  size: number;
}

export interface PdfRead {
  chars: PdfChar[];
  /** One UTF-16 unit for each of `chars`, so that their positions agree. */
  text: string;
  pages: { start: number; end: number; width: number; height: number }[];
}

/** Stands for a character beyond the basic plane, one unit long. */
export const oneUnit = (c: string): string => (c.length === 1 ? c : "\ufffc");

const ASCENT = 0.88;
export const DESCENT = 0.14;
/** pdf.js gives a run's width only, so it is shared out, Latin letters taking about half a CJK one. */
const LATIN_WIDTH = 0.55;

export async function readPdf(source: PdfSource): Promise<PdfRead> {
  const chars: PdfChar[] = [];
  const pages: PdfRead["pages"] = [];
  for (let number = 1; number <= source.numPages; number += 1) {
    const { view, items } = await source.page(number);
    const [left, bottom, right, top] = view as [number, number, number, number];
    const start = chars.length;
    for (const { str, transform, width } of items) {
      const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
      const size = Math.hypot(c, d) || Math.hypot(a, b);
      const letters = Array.from(str);
      const widths = letters.map((letter) => (letter.codePointAt(0)! < 0x250 ? LATIN_WIDTH : 1));
      const total = widths.reduce((sum, one) => sum + one, 0);
      let x = e - left;
      letters.forEach((letter, i) => {
        const own = (width * widths[i]!) / total;
        for (const one of clean(letter)) {
          chars.push({ c: one, page: number, x0: x, x1: x + own, y0: top - f - size * ASCENT, y1: top - f + size * DESCENT, size });
        }
        x += own;
      });
    }
    pages.push({ start, end: chars.length, width: right - left, height: top - bottom });
  }
  return { chars, pages, text: chars.map(({ c }) => oneUnit(c)).join("") };
}
