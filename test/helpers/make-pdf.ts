import type { PdfPage, PdfSource, Raster } from "../../src/tables/pdf.js";

type Box = [number, number, number, number];

/** What a page shows, in points from its top left: text by its baseline, and black or grey boxes. */
export interface PageSpec {
  texts: { x: number; y: number; text: string; size?: number }[];
  /** Where images stand, and shapes with curves, both left to `boxes` to draw. */
  images?: Box[];
  drawings?: Box[];
  boxes?: { box: Box; grey?: number }[];
  /** The turn the page is stored with; what it shows stands as given all the same. */
  rotate?: 0 | 90 | 180 | 270;
}

export const PAGE = { width: 400, height: 560 };
export const SIZE = 12;

/** As ImageData, whose fields are not its own and so are lost when it is spread. */
class BrowserImage implements Raster {
  readonly #fields: Raster;
  constructor(data: Uint8Array, width: number, height: number) {
    this.#fields = { data, width, height };
  }
  get data(): Raster["data"] {
    return this.#fields.data;
  }
  get width(): number {
    return this.#fields.width;
  }
  get height(): number {
    return this.#fields.height;
  }
}

/** The transform a page turned so holds for text read at a point, from its top left. */
const storedOn = (rotate: NonNullable<PageSpec["rotate"]>) => {
  const { width: w, height: h } = PAGE;
  return (x: number, y: number, s: number): number[] =>
    ({ 0: [s, 0, 0, s, x, h - y], 90: [0, s, -s, 0, y, x], 180: [-s, 0, 0, -s, w - x, y], 270: [0, -s, s, 0, h - y, w - x] })[rotate];
};

/** A made-up PDF whose letters are small blocks, enough to tell ink from paper. */
export function makePdf(pages: PageSpec[]): PdfSource & { drawn: { page: number; scale: number }[] } {
  const drawn: { page: number; scale: number }[] = [];
  return {
    drawn,
    numPages: pages.length,
    page: async (number): Promise<PdfPage> => {
      const { texts, rotate = 0 } = pages[number - 1]!;
      const { width: w, height: h } = PAGE;
      const stored = storedOn(rotate);
      return {
        view: rotate % 180 ? [0, 0, h, w] : [0, 0, w, h],
        ...(rotate && { rotate }),
        items: texts.map(({ x, y, text, size = SIZE }) => ({ str: text, transform: stored(x, y, size), width: Array.from(text).length * size })),
      };
    },
    pictures: async (number) => {
      const { images = [], drawings = [], rotate = 0 } = pages[number - 1]!;
      const stored = storedOn(rotate);
      const boxOf = ([x0, y0, x1, y1]: Box): number[] => {
        const [p, q] = [stored(x0, y0, 0).slice(4), stored(x1, y1, 0).slice(4)];
        return [Math.min(p[0]!, q[0]!), Math.min(p[1]!, q[1]!), Math.max(p[0]!, q[0]!), Math.max(p[1]!, q[1]!)];
      };
      return { images: images.map(boxOf), drawings: drawings.map(boxOf) };
    },
    render: async (number, scale): Promise<Raster> => {
      drawn.push({ page: number, scale });
      const width = Math.ceil(PAGE.width * scale);
      const height = Math.ceil(PAGE.height * scale);
      const data = new Uint8Array(width * height * 4).fill(255);
      const fill = ([x0, y0, x1, y1]: [number, number, number, number], grey: number): void => {
        for (let y = Math.max(0, Math.round(y0 * scale)); y < Math.min(height, Math.round(y1 * scale)); y += 1) {
          for (let x = Math.max(0, Math.round(x0 * scale)); x < Math.min(width, Math.round(x1 * scale)); x += 1) data.fill(grey, (y * width + x) * 4, (y * width + x) * 4 + 3);
        }
      };
      for (const { box, grey = 0 } of pages[number - 1]!.boxes ?? []) fill(box, grey);
      for (const { x, y, text, size = SIZE } of pages[number - 1]!.texts) {
        Array.from(text).forEach((c, i) => {
          if (c.trim()) fill([x + (i + 0.3) * size, y - size * 0.7, x + (i + 0.7) * size, y], 40);
        });
      }
      return new BrowserImage(data, width, height);
    },
  };
}

const LINE = 1;

/** A table's text and lines, `at` its top left. */
export function tableOn(
  rows: string[][],
  { at: [left, top], widths, rowHeight = 24, size = SIZE, isRuled = true }: { at: [number, number]; widths: number[]; rowHeight?: number; size?: number; isRuled?: boolean },
): PageSpec & { bottom: number } {
  const edges = widths.reduce((all, width) => [...all, all.at(-1)! + width], [left]);
  const bottom = top + rows.length * rowHeight;
  const right = edges.at(-1)!;
  return {
    bottom,
    texts: rows.flatMap((cells, row) => cells.flatMap((text, col) => (text ? [{ x: edges[col]! + 6, y: top + row * rowHeight + rowHeight / 2 + size * 0.35, text, size }] : []))),
    boxes: isRuled
      ? [
          ...Array.from({ length: rows.length + 1 }, (_, i): PageSpec["boxes"] => [{ box: [left, top + i * rowHeight, right + LINE, top + i * rowHeight + LINE] }]),
          ...edges.map((x): PageSpec["boxes"] => [{ box: [x, top, x + LINE, bottom + LINE] }]),
        ].flatMap((boxes) => boxes!)
      : [],
  };
}

export const together = (...parts: PageSpec[]): PageSpec => ({ texts: parts.flatMap(({ texts }) => texts), boxes: parts.flatMap(({ boxes }) => boxes ?? []), images: parts.flatMap(({ images }) => images ?? []), drawings: parts.flatMap(({ drawings }) => drawings ?? []) });
export const line = (text: string, y: number, x = 40): PageSpec => ({ texts: [{ x, y, text }] });
