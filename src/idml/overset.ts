import { PROBE_MIN, lettersOf, reachIn, type Place, type PrintedPage } from "./print.js";
import { textOf } from "./stories.js";
import type { StoryPara, TextFrame } from "./types.js";

/** How many letters wide a text is, Latin ones being half as wide as the rest at the most. */
const widthOf = (letters: string): number => letters.length - (letters.match(/[\p{Script=Latin}\d]/gu)?.length ?? 0) * 0.6;

/** So many letters at the head of a paragraph tell it from others. */
const HEAD = 16;

/** A letter may stand this far out of its frame, in points. */
const OUT = 12;

/**
 * From which paragraph on a story runs past the end of its last frame, where InDesign keeps what no page shows; null when it does not.
 * What is not found in print may be there as outlines, so only what the rest of the frames has no room for counts.
 */
export function oversetFrom(paragraphs: (StoryPara & { place: Place | null })[], frames: TextFrame[], print: PrintedPage[], offset: number, isVertical: boolean): number | null {
  const last = paragraphs.map(({ place }) => !!place).lastIndexOf(true);
  const end = paragraphs[last];
  if (!end?.place) return null;
  const { place } = end;
  const { letters, x, y } = print[place.page]!;
  const final = place.at + reachIn(print, place, end) - 1;
  const isHere = ({ page, box }: TextFrame): boolean => page + offset === place.page && x[final]! >= box.x0 - OUT && x[final]! <= box.x1 + OUT && y[final]! >= box.y0 - OUT && y[final]! <= box.y1 + OUT;
  // Of several on the page, the one its last letter is in.
  const at = frames.findIndex(isHere);
  // A frame on a page that is not printed may hold the rest.
  if (at < 0 || frames.slice(at).some(({ page }) => !print[page + offset])) return null;
  const rest = paragraphs.slice(last + 1).map((para) => ({ letters: lettersOf(textOf(para)), size: para.size }));
  // One too short is never looked for.
  if (!rest.some(({ letters }) => letters.length >= PROBE_MIN)) return null;
  const size = Math.min(...rest.flatMap((one) => (one.letters && one.size ? [one.size] : [])));
  if (!Number.isFinite(size)) return null;

  const { box, columns = 1 } = frames[at]!;
  // Its lines set as close as can be, after the one the last letter found is on.
  const lines = Math.floor(Math.max(0, isVertical ? x[final]! - box.x0 : box.y1 - y[final]!) / size);
  const length = ({ x0, y0, x1, y1 }: TextFrame["box"]): number => (isVertical ? y1 - y0 : x1 - x0) / size;
  // Which of its columns that is in is not known, so the others may all be free.
  const room = lines * length(box) + (columns > 1 ? ((box.x1 - box.x0) * (box.y1 - box.y0)) / (size * size) : 0) + frames.slice(at + 1).reduce((sum, { box: own }) => sum + ((own.x1 - own.x0) * (own.y1 - own.y0)) / (size * size), 0);
  if (rest.reduce((sum, one) => sum + widthOf(one.letters), 0) <= room) return null;
  // Short ones that go right after are printed when the page has them there.
  let from = last + 1;
  for (let seen = final + 1; from < paragraphs.length; from += 1) {
    const own = rest[from - last - 1]!.letters;
    if (own.length >= PROBE_MIN || !letters.startsWith(own, seen)) break;
    seen += own.length;
  }
  // What there is still room for may be printed as outlines, unless the book has it in print elsewhere.
  const isElsewhere = (own: string): boolean => own.length >= PROBE_MIN && print.some((page) => page.letters.includes(own.slice(0, HEAD)));
  for (let taken = 0; from < paragraphs.length; from += 1) {
    const own = rest[from - last - 1]!.letters;
    taken += widthOf(own);
    if (taken > room || isElsewhere(own)) break;
  }
  return from;
}
