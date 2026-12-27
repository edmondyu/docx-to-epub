import { LARGER, TITLE_CHARS } from "./headings.js";
import { TOUCH } from "./order.js";
import { lettersOf, type PrintedPage } from "./print.js";
import { textOf } from "./stories.js";
import type { Box, StoryPara } from "./types.js";

/** A short text of its own at the edge of a page, beyond the running text. */
export interface EdgeText {
  id: string;
  /** Its letters alone. */
  text: string;
  page: number;
  box: Box;
  size: number;
}

/** Letters no further apart than this are on one line with others across the pages. */
const LEVEL = 3;
/** On so many other pages a head or a folio stands level with it. */
const LEVEL_PAGES = 2;

const isLevel = (one: number, other: number): boolean => Math.abs(one - other) <= LEVEL;

/** Where a text of a frame is printed: along a line across the page, or down one, and how far in that stands. */
function lineOf(text: string, { letters, x, y }: PrintedPage, { x0, y0, x1, y1 }: Box): { axis: "x" | "y"; at: number } | null {
  for (let at = letters.indexOf(text); at >= 0; at = letters.indexOf(text, at + 1)) {
    if (x[at]! < x0 - TOUCH || x[at]! > x1 + TOUCH || y[at]! < y0 - TOUCH || y[at]! > y1 + TOUCH) continue;
    const last = at + text.length - 1;
    if (isLevel(y[at]!, y[last]!)) return { axis: "y", at: y[at]! };
    if (isLevel(x[at]!, x[last]!)) return { axis: "x", at: x[at]! };
  }
  return null;
}

/**
 * Those of the texts at the edges that are running heads though they are said but once or twice: each is the title of a chapter, or how one begins,
 * in small print, level with the heads and folios of other pages. `heads` are the stories of those, on the pages or their masters.
 */
export function titleHeads(edges: EdgeText[], { all, heads, body, print, offset }: { all: Map<string, StoryPara[]>; heads: StoryPara[][]; body: number; print: PrintedPage[]; offset: number }): string[] {
  if (!edges.length) return [];
  const titles = [...all.values()].flat().flatMap((para) => {
    const text = lettersOf(textOf(para));
    return (para.size ?? 0) >= body * LARGER && text.length <= TITLE_CHARS ? [{ text, size: para.size! }] : [];
  });
  const isTitle = ({ text, size }: EdgeText): boolean => text.length > 1 && !/^\p{N}+$/u.test(text) && titles.some((one) => one.size > size && one.text.startsWith(text));
  const known = heads.map((paragraphs) => ({ text: lettersOf(paragraphs.map(textOf).join("")), size: Math.max(0, ...paragraphs.map(({ size }) => size ?? 0)) }));
  return edges.filter(isTitle).flatMap((edge) => {
    const own = print[edge.page + offset];
    const line = own && lineOf(edge.text, own, edge.box);
    if (!line) return [];
    const alike = known.filter(({ size }) => size === edge.size);
    const texts = new Set(alike.map(({ text }) => text).filter(({ length }) => length > 1));
    const hasFolio = alike.some(({ text }) => !text || /^\p{N}+$/u.test(text));
    const level = print.filter((page) => {
      if (page === own) return false;
      const said = page.letters.split("").filter((_, i) => isLevel(page[line.axis][i]!, line.at)).join("");
      const words = said.replace(/^\p{N}+|\p{N}+$/gu, "");
      return texts.has(words) || (hasFolio && said !== "" && !words);
    });
    return level.length >= LEVEL_PAGES ? [edge.id] : [];
  });
}
