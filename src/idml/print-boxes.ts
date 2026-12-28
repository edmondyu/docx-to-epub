import { likeness, onTrimmed, type Layout } from "./layout.js";
import { append } from "./lists.js";
import type { PrintedPage } from "./print.js";
import type { Box } from "./types.js";

/** What print has around a box: a ground, lines on all sides, one on the left, or one above and one below. */
export type BoxKind = "ground" | "lines" | "left" | "rows";

export interface PrintedBox {
  /** Its page in the InDesign file, counted from 0. */
  page: number;
  /** As far as the text beside the lines goes, which may fade out before it. */
  box: Box;
  kind: BoxKind;
}

/** A line is no wider than this, in points, and a bar beside a text no wider than that. */
const [LINE, BAR] = [3, 8];
/** The corner that two lines leave between them, round or cut off, is no larger than this, in points. */
const CORNER = 20;
/** Two lines as alike as this in where they begin and end, in points, belong together. */
const PAIRED = 6;
/** How far a bar stands from its text, in letters of that, and how far off any other is on its other side. */
const [NEAREST, FURTHEST, CLEAR] = [0.4, 2.3, 4];
const LINES = 2;
/** Of a frame of text, a line right beside it is this long at least. */
const BESIDE = 0.8;
/** On more than this share of the pages, the same shape is of their design, which may be on the left or the right ones only. */
export const DESIGN_SHARE = 0.4;

const near = (a: number, b: number, by: number): boolean => Math.abs(a - b) <= by;

/**
 * The boxes that the PDF has as lines beside or around its text, which the file may have in ways that tell nothing of a box,
 * as a border that fades out on one side does. `drawnOn` gives the lines of a page of the PDF, `size` is that of the text.
 */
export function printedBoxes({ layout, print, offset, size }: { layout: Pick<Layout, "pages" | "frames">; print: PrintedPage[]; offset: number; size: number }, drawnOn: (page: number) => number[][]): PrintedBox[] {
  if (!size) return [];
  const found: PrintedBox[] = [];
  let textPages = 0;
  print.forEach((printed, at) => {
    const page = at - offset;
    const own = layout.pages[page];
    if (!own) return;
    const frames = layout.frames.filter((one) => one.page === page).map(({ box }) => box);
    /** Where the lines of the text stand and begin, among the letters right of `from`. */
    const linesIn = (top: number, bottom: number, from: number): number[] => {
      const lines = new Map<number, number>();
      printed.y.forEach((y, i) => {
        const middle = y - size * 0.35;
        const x = printed.x[i]!;
        if (middle < top || middle > bottom || x < from) return;
        const line = [...lines.keys()].find((one) => near(one, y, size / 2)) ?? y;
        lines.set(line, Math.min(lines.get(line) ?? Infinity, x));
      });
      return [...lines.values()];
    };
    if (linesIn(0, own.height, 0).length > LINES) textPages += 1;
    const seen = new Set<string>();
    const drawn = drawnOn(at).map((one) => onTrimmed(one, printed)).filter((box) => {
      const key = [box.x0, box.y0, box.x1, box.y1].map(Math.round).join();
      const isWithin = box.x0 > -LINE && box.y0 > -LINE && box.x1 < own.width + LINE && box.y1 < own.height + LINE;
      return isWithin && !seen.has(key) && !!seen.add(key);
    });
    const across = drawn.filter(({ x0, y0, x1, y1 }) => y1 - y0 <= LINE && x1 - x0 >= 3 * size);
    const upright = drawn.filter(({ x0, y0, x1, y1 }) => x1 - x0 <= BAR && y1 - y0 >= LINES * size && y1 - y0 > 2 * (x1 - x0));
    const isAlike = (a: Box, b: Box): boolean => near(a.y0, b.y0, PAIRED) && near(a.y1, b.y1, PAIRED);
    /** How far to the right the text beside a line goes. */
    const reach = ({ x1, y0, y1 }: Box): number => Math.max(x1, ...frames.filter((one) => one.x0 < x1 + FURTHEST * size && one.x1 > x1 + CLEAR * size && one.y0 < (y0 + y1) / 2 && one.y1 > (y0 + y1) / 2).map((one) => one.x1));
    for (const line of upright) {
      const [top, bottom] = [line.y0, line.y1].map((y) => across.find((one) => near(one.y0, y, CORNER) && near(one.x0, line.x0, CORNER)));
      if (top && bottom && top !== bottom && near(top.x1, bottom.x1, CORNER)) {
        const box = { x0: line.x0, y0: top.y0, x1: Math.max(top.x1, bottom.x1, reach(line)), y1: bottom.y1 };
        const isTable = across.some((one) => one.y0 > top.y1 + PAIRED && one.y1 < bottom.y0 - PAIRED && near(one.x0, top.x0, CORNER) && near(one.x1, top.x1, CORNER))
          || upright.some((one) => one.x0 > line.x1 + CORNER && one.x1 < Math.min(top.x1, bottom.x1) - CORNER && isAlike(one, line));
        if (!isTable && linesIn(box.y0, box.y1, line.x1).length >= LINES) found.push({ page, box, kind: "lines" });
        continue;
      }
      // One of several alike is of a table.
      if (upright.some((one) => one !== line && isAlike(one, line))) continue;
      const starts = linesIn(line.y0, line.y1, line.x1);
      const beside = printed.y.filter((y, i) => printed.x[i]! < line.x0 && printed.x[i]! > line.x0 - CLEAR * size && y - size * 0.35 > line.y0 && y - size * 0.35 < line.y1);
      // One between two columns has lines on both sides.
      if (new Set(beside.map((y) => Math.round(y / size))).size >= LINES) continue;
      // One along a frame of its own is of a quotation, though a line may lead from its end to where the words are from.
      const quoted = frames.find((one) => one.x0 >= line.x1 - LINE && one.x0 - line.x1 <= FURTHEST * size && one.x1 > line.x1 + CLEAR * size && near(one.y0, line.y0, size) && line.y1 <= one.y1 + LINE && line.y1 - line.y0 >= Math.min(BESIDE * (one.y1 - one.y0), one.y1 - one.y0 - 2 * size));
      const ends = across.filter((one) => one.y0 > line.y0 - CORNER / 2 && one.y1 < line.y1 + CORNER / 2 && one.x0 <= line.x1 + CORNER / 2 && one.x1 >= line.x0 - LINE);
      if (quoted && starts.length >= LINES && ends.every((one) => near(one.y0, line.y1, CORNER / 2) && one.x1 < quoted.x1 - CLEAR * size)) {
        found.push({ page, box: { ...line, x1: quoted.x1, y1: Math.max(line.y1, quoted.y1) }, kind: "left" });
        continue;
      }
      // One that others end at is of a table too.
      if (across.some((one) => [line.y0, line.y1].some((y) => near(one.y0, y, CORNER / 2)) && one.x0 <= line.x1 + CORNER / 2 && one.x1 >= line.x0 - LINE)) continue;
      const gap = Math.min(...starts) - line.x1;
      if (starts.length >= LINES && gap >= NEAREST * size && gap <= FURTHEST * size && !beside.length) found.push({ page, box: { ...line, x1: reach(line) }, kind: "left" });
    }
  });
  const kinds = new Map<BoxKind, PrintedBox[]>();
  for (const one of found) append(kinds, one.kind, one);
  return [...kinds.values()].flatMap((own) => own.filter(({ box }) => new Set(own.filter((one) => likeness(one.box, box) > 0.5).map(({ page }) => page)).size <= Math.max(1, DESIGN_SHARE * textPages)));
}
