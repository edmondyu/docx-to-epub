import { areaOf, around, overlap } from "./layout.js";
import type { Box } from "./types.js";

/** A shape the PDF draws, with how many outlines it has: 1 when not known, 0 for a plain box or line. */
export interface Drawn {
  box: Box;
  parts: number;
}

/** A line of lettering along either way: its letters are about as large as it is high, and stand this near, to its height. */
const GAP = 1;
const HEIGHT_MIN = 3;
const HEIGHT_MAX = 90;
const LETTERS_MIN = 3;
/** Letters are often narrower than the line is high, and wider only in display type. */
const WIDE = 1.8;
/** A line drawn as one shape is this many times as long as high, with an outline or more to each letter. */
const LONG = 3;
/** Marks in a row that differ less than this in size, in points, are one ornament said again. */
const ALIKE = 0.3;
/** A page of more shapes than this is a drawing, in which to look for lines takes long. */
const SHAPES_MAX = 4000;
/** What letters set tight or slanted share, of the narrower. */
const KERNED = 0.3;
/** What of a line may stand out from the tallest of its letters. */
const OUT = 0.2;

interface Way {
  from: "x0" | "y0";
  to: "x1" | "y1";
  low: "x0" | "y0";
  high: "x1" | "y1";
}
const ACROSS: Way = { from: "x0", to: "x1", low: "y0", high: "y1" };
const DOWN: Way = { from: "y0", to: "y1", low: "x0", high: "x1" };

const boxOf = (own: Drawn[]): Box => own.map(({ box }) => box).reduce(around);

/** The line `seed` is the highest letter of, from shapes in the order they come along it. */
function lineFrom(seed: Drawn, drawn: Drawn[], { from, to, low, high }: Way): Drawn[] {
  const size = seed.box[high] - seed.box[low];
  // No line it is of would do for lettering.
  if (size > HEIGHT_MAX || size * (1 + 2 * OUT) < HEIGHT_MIN) return [];
  const near = drawn.filter(({ box, parts }) => box[low] >= seed.box[low] - OUT * size && box[high] <= seed.box[high] + OUT * size && (parts > 0 || box[to] - box[from] <= WIDE * size));
  const at = near.indexOf(seed);
  let [start, end] = [at, at + 1];
  let last = seed.box[to];
  while (start > 0 && near[start]!.box[from] - near[start - 1]!.box[to] <= GAP * size) start -= 1;
  while (end < near.length && near[end]!.box[from] - last <= GAP * size) last = Math.max(last, near[end++]!.box[to]);
  return near.slice(start, end);
}

/** Whether shapes in a line read as letters: several apart, none too wide, and not one mark over and over. */
function isLettering(line: Drawn[], { from, to, low, high }: Way): boolean {
  if (!line.length) return false;
  const own = boxOf(line);
  const size = own[high] - own[low];
  if (size < HEIGHT_MIN || size > HEIGHT_MAX) return false;
  // Words in one shape, which may have a sign after them in another.
  const isWords = ({ box, parts }: Drawn): boolean => {
    const [length, height] = [box[to] - box[from], box[high] - box[low]];
    return height >= HEIGHT_MIN && length >= LONG * height && parts >= length / height;
  };
  if (line.some(isWords)) return true;
  if (line.length === 1) return false;
  const letters: Box[] = [];
  for (const { box } of line) {
    const last = letters.at(-1);
    // The strokes of one letter overlap.
    if (last && last[to] - box[from] > KERNED * Math.min(last[to] - last[from], box[to] - box[from])) letters[letters.length - 1] = around(last, box);
    else letters.push(box);
  }
  if (letters.length < LETTERS_MIN || letters.some((one) => one[to] - one[from] > WIDE * size)) return false;
  const [width, height] = [letters[0]![to] - letters[0]![from], letters[0]![high] - letters[0]![low]];
  return letters.some((one) => Math.abs(one[to] - one[from] - width) > ALIKE || Math.abs(one[high] - one[low] - height) > ALIKE);
}

/** The lines of lettering among the shapes of a page, which a PDF may have drawn, and the shapes that are in none. */
export function letteringIn(drawn: Drawn[]): { lines: { box: Box; letters: Drawn[] }[]; rest: Drawn[] } {
  if (drawn.length > SHAPES_MAX) return { lines: [], rest: drawn };
  const lines: { box: Box; letters: Drawn[] }[] = [];
  const rest = new Set(drawn);
  const ways = [ACROSS, DOWN].map((way) => ({ way, sorted: [...drawn].sort((a, b) => a.box[way.from] - b.box[way.from]) }));
  const sizeOf = ({ box }: Drawn): number => Math.max(box.x1 - box.x0, box.y1 - box.y0);
  // Plain strokes are letters only among others, as those of a table are none.
  for (const seed of drawn.filter(({ parts }) => parts > 0).sort((a, b) => sizeOf(b) - sizeOf(a))) {
    if (!rest.has(seed)) continue;
    const found = ways
      .map(({ way, sorted }) => ({ way, line: lineFrom(seed, sorted, way) }))
      .filter(({ way, line }) => isLettering(line, way))
      .sort((a, b) => b.line.length - a.line.length)[0];
    if (!found) continue;
    lines.push({ box: boxOf(found.line), letters: found.line });
    for (const one of found.line) rest.delete(one);
    for (const one of ways) one.sorted = one.sorted.filter((other) => rest.has(other));
  }
  return { lines, rest: [...rest] };
}

/** Whether lettering takes up a box, rather than standing somewhere in it. */
export const isLetteringAt = (box: Box, lines: Box[]): boolean => lines.reduce((sum, line) => sum + overlap(line, box), 0) > 0.5 * areaOf(box);
