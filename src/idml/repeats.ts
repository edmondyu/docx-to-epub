import type { PdfSource } from "../tables/pdf.js";
import { cropped, scaled, squaresOf } from "./capture.js";
import type { Mark, Split } from "./untold.js";

/** Drawn at so many pixels to the point, and told by the colours of so many squares across and down. */
const SCALE = 1;
const SQUARES = 16;
/** A square is the same when no colour of it is further off, of 255. */
const COLOUR = 24;
/** So many of the squares must be the same, as a line on the edge of two may fall in either. */
const SAME = 0.95;

function isAlike(a: Float64Array, b: Float64Array, isTurned: boolean): boolean {
  let same = 0;
  for (let at = 0; at < SQUARES * SQUARES; at += 1) {
    const other = isTurned ? at - (at % SQUARES) + SQUARES - 1 - (at % SQUARES) : at;
    if ([0, 1, 2].every((c) => Math.abs(a[at * 3 + c]! - b[other * 3 + c]!) <= COLOUR)) same += 1;
  }
  return same >= SAME * SQUARES * SQUARES;
}

/** Sets apart places alike in size by what the PDF draws there; what dresses the outer edge of the pages is turned over on every other one. */
export function byLook(pdf: PdfSource): Split {
  return async (marks) => {
    const groups: { look: Float64Array; own: Mark[] }[] = [];
    // One page at a time, as each takes much memory.
    for (const number of new Set(marks.map((one) => one.number))) {
      const page = await (pdf.renderWithout ? pdf.renderWithout(number, SCALE, "text") : pdf.render(number, SCALE));
      for (const mark of marks.filter((one) => one.number === number)) {
        const look = squaresOf(cropped(page, scaled(mark.box, SCALE)), SQUARES, SQUARES);
        const known = groups.find((one) => isAlike(one.look, look, false) || isAlike(one.look, look, true));
        if (known) known.own.push(mark);
        else groups.push({ look, own: [mark] });
      }
    }
    return groups.map(({ own }) => own);
  };
}
