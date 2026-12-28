import { clean, clusters, raisedBy, type Raise } from "./word.js";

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
  /** Its length where it is set vertically, which `dir` "ttb" tells. */
  height?: number;
  dir?: string;
  /** What `PdfPictures.fonts` has the name of its font by. */
  fontName?: string;
}

export interface PdfPage {
  /** The corners of the page, in points. */
  view: number[];
  /** Where the page is to be cut, in the same coordinates, as `pdfTrims` finds; without it the bleed is taken to be alike on all sides. */
  trim?: number[];
  /** How far the page is turned to be read, in degrees clockwise, as `render` draws it; 0 unless given. */
  rotate?: number;
  items: PdfText[];
  /** Whether it only stands for a page that the PDF lacks, and so has nothing on it. */
  isMissing?: boolean;
}

/** Where a page's pictures stand, each as [left, bottom, right, top] in the coordinates of its text. */
export interface PdfPictures {
  /** As much of each as shows. */
  images: number[][];
  /** Where all of each of `images` would stand, had nothing cut it; the same as `images` unless given. */
  wholes?: number[][];
  /** The width and height of all of each of `images` in pixels, null where not known. */
  sizes?: (number[] | null)[];
  /** How many letters are drawn before each of `images`, which hides those under it; 0 when it lets them show. */
  hides?: number[];
  /** How many letters the page draws in all, as `hides` counts them. */
  letters?: number;
  /** Shapes with curves or slanted lines, which may be pictures too. */
  drawings: number[][];
  /** How many outlines each of `drawings` has. */
  parts?: number[];
  /** Straight lines and plain boxes, as the lines of a table. */
  rules?: number[][];
  /** Whether leaving out text would not do: some is drawn as shapes, for its pattern or gradient, or is within a mask. */
  hasDrawnText?: boolean;
  /** Whether shapes or text mask something, which goes with them when they are left out. */
  hasDrawnMask?: boolean;
  /** The names of the fonts the page draws with, by `PdfText.fontName`. */
  fonts?: Record<string, string>;
}

/** A PDF opened by the caller, as this package brings no PDF reader. */
export interface PdfSource {
  numPages: number;
  /** Counts from 1. */
  page(number: number): Promise<PdfPage>;
  /** For tables with pictures, to know that none is missing; without it their author is asked to check. */
  pictures?(number: number): Promise<PdfPictures>;
  /** Draws a page on white, `scale` pixels to the point. */
  render(number: number, scale: number): Promise<Raster>;
  /** Draws a page the same less its text, or only its images, and in either case less what `throughLetters` tells of; without it no picture is cut from under text. */
  renderWithout?(number: number, scale: number, what: "text" | "all-but-images"): Promise<Raster>;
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
  /** Which way the character itself stands off the line, as ² does. */
  raised: Raise | null;
}

export interface PdfRead {
  chars: PdfChar[];
  /** One UTF-16 unit for each of `chars`, so that their positions agree. */
  text: string;
  /** The unit that stands for a character, a text's own where it is one long. */
  unit: (c: string) => string;
  /** The characters that units stand for, to show them. */
  shown: (units: string) => string;
  pages: { start: number; end: number; width: number; height: number; place: (point: Point) => Point }[];
}

const UNITS_FROM = 0xdc00;
const UNITS_MAX = 0x400;
/** Past that, for a character of the PDF and for one looked for in it, which so never agree. */
const [UNREAD, UNKNOWN] = ["\ufffe", "\uffff"];

/** Gives each character beyond the basic plane a unit of its own: half of a pair, which no text has alone. */
function unitsOf(): Pick<PdfRead, "unit" | "shown"> & { read: PdfRead["unit"] } {
  const given = new Map<string, string>();
  const unitOr = (none: string) => (c: string): string => {
    if (c.length === 1) return c;
    if (!given.has(c) && given.size < UNITS_MAX) given.set(c, String.fromCharCode(UNITS_FROM + given.size));
    return given.get(c) ?? none;
  };
  const shown = (units: string): string => {
    const characters = new Map([...given].map(([c, own]) => [own, c]));
    return units.split("").map((own) => characters.get(own) ?? own).join("");
  };
  return { read: unitOr(UNREAD), unit: unitOr(UNKNOWN), shown };
}

type Point = [x: number, y: number];

/** Where a point of a page as it is stored stands on it as it is read, from its top left. */
export function placing([left, bottom, right, top]: [number, number, number, number], rotate: number): (point: Point) => Point {
  switch (((rotate % 360) + 360) % 360) {
    case 90: return ([x, y]) => [y - bottom, x - left];
    case 180: return ([x, y]) => [right - x, y - bottom];
    case 270: return ([x, y]) => [top - y, right - x];
    default: return ([x, y]) => [x - left, top - y];
  }
}

const ASCENT = 0.88;
export const DESCENT = 0.14;
/** pdf.js gives a run's width only, so it is shared out, Latin letters taking about half a CJK one. */
const LATIN_WIDTH = 0.55;

export async function readPdf(source: PdfSource): Promise<PdfRead> {
  const { read, ...units } = unitsOf();
  const chars: PdfChar[] = [];
  const pages: PdfRead["pages"] = [];
  for (let number = 1; number <= source.numPages; number += 1) {
    const { view, items, rotate = 0 } = await source.page(number);
    const corners = view as [number, number, number, number];
    const place = placing(corners, rotate);
    const start = chars.length;
    for (const { str, transform, width } of items) {
      const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
      const size = Math.hypot(c, d) || Math.hypot(a, b);
      const letters = clusters(str);
      const widths = letters.map((letter) => (letter.codePointAt(0)! < 0x250 ? LATIN_WIDTH : 1));
      const total = widths.reduce((sum, one) => sum + one, 0);
      // One along the text and one up from its line, each a point long.
      const along = Math.hypot(a, b) || 1;
      const up = Math.hypot(c, d) || 1;
      const corner = (x: number, y: number): Point => place([e + (a / along) * x + (c / up) * y, f + (b / along) * x + (d / up) * y]);
      let x = 0;
      letters.forEach((letter, i) => {
        const own = (width * widths[i]!) / total;
        const [p, q] = [corner(x, -size * DESCENT), corner(x + own, size * ASCENT)];
        const box = { x0: Math.min(p[0], q[0]), y0: Math.min(p[1], q[1]), x1: Math.max(p[0], q[0]), y1: Math.max(p[1], q[1]) };
        for (const one of clean(letter)) chars.push({ c: one, page: number, ...box, size, raised: raisedBy(letter) });
        x += own;
      });
    }
    const [p, q] = [place([corners[0], corners[1]]), place([corners[2], corners[3]])];
    pages.push({ start, end: chars.length, width: Math.abs(p[0] - q[0]), height: Math.abs(p[1] - q[1]), place });
  }
  return { chars, pages, ...units, text: chars.map(({ c }) => read(c)).join("") };
}
