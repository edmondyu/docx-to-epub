import type { PdfSource } from "../tables/pdf.js";
import { cropped, scaled, squaresOf, withoutText } from "./capture.js";
import { append } from "./lists.js";
import type { Mark, Split } from "./untold.js";

/** Drawn at so many pixels to the point, and told by the colours of so many squares across and down. */
const SCALE = 1;
const SQUARES = 16;
/** A square is the same when no colour of it is further off, of 255. */
const COLOUR = 24;
/** So many of the squares must be the same, as a line on the edge of two may fall in either. */
const SAME = 0.95;

function isAlike(a: Float64Array, b: Float64Array, isTurned: boolean): boolean {
  let [same, seen] = [0, 0];
  for (let at = 0; at < SQUARES * SQUARES; at += 1) {
    const other = isTurned ? at - (at % SQUARES) + SQUARES - 1 - (at % SQUARES) : at;
    // Where the place is smaller than so many squares, some have nothing of it.
    if (Number.isNaN(a[at * 3]!) || Number.isNaN(b[other * 3]!)) continue;
    seen += 1;
    if ([0, 1, 2].every((c) => Math.abs(a[at * 3 + c]! - b[other * 3 + c]!) <= COLOUR)) same += 1;
  }
  return same >= SAME * seen;
}

/** Sets apart places alike in size by what the PDF draws there; what dresses the outer edge of the pages is turned over on every other one. */
export function byLook(pdf: PdfSource): Split {
  return async (lists) => {
    const onPage = new Map<number, Mark[]>();
    for (const mark of lists.flat()) append(onPage, mark.number, mark);
    const looks = new Map<Mark, Float64Array>();
    // One page at a time, as each takes much memory, and each only once.
    for (const [number, own] of onPage) {
      const page = await withoutText(pdf, number, SCALE);
      for (const mark of own) looks.set(mark, squaresOf(cropped(page, scaled(mark.box, SCALE)), SQUARES, SQUARES));
    }
    return lists.map((marks) => {
      const groups: { look: Float64Array; own: Mark[] }[] = [];
      for (const mark of marks) {
        const look = looks.get(mark)!;
        const known = groups.find((one) => isAlike(one.look, look, false) || isAlike(one.look, look, true));
        if (known) known.own.push(mark);
        else groups.push({ look, own: [mark] });
      }
      return groups.map(({ own }) => own);
    });
  };
}
