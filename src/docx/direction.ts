import type { Element } from "@xmldom/xmldom";
import { W } from "./xml.js";

const MARKS = /[\u200e\u200f]/g;
/** Hebrew, Arabic and the like, their presentation forms included. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/**
 * Takes the invisible marks of direction out of each paragraph under `root` that has no text they could order,
 * where an e-reader may show them as boxes.
 */
export function stripDirectionMarks(root: Element): void {
  for (const p of Array.from(root.getElementsByTagNameNS(W, "p"))) {
    if (RIGHT_TO_LEFT.test(p.textContent ?? "")) continue;
    for (const t of Array.from(p.getElementsByTagNameNS(W, "t"))) {
      const text = t.textContent ?? "";
      const bare = text.replace(MARKS, "");
      if (bare !== text) t.textContent = bare;
    }
  }
}
