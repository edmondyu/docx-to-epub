import { LARGER, TITLE_CHARS } from "./headings.js";
import { holds } from "./layout.js";
import { TOUCH } from "./order.js";
import { lettersOf, type PrintedPage } from "./print.js";
import { textOf } from "./stories.js";
import type { Box, StoryPara } from "./types.js";

/** A short text of its own at the edge of a page, beyond the running text. */
export interface EdgeText {
  id: string;
  /** Its letters alone. */
  text: string;
  /** Those of the title it has after a number. */
  named?: string;
  page: number;
  box: Box;
  size: number;
}

/** Letters no further apart than this are on one line with others across the pages. */
const LEVEL = 3;
/** On so many other pages a head or a folio stands level with it. */
const LEVEL_PAGES = 2;

const FOLIO = /^\p{N}+$/u;
const isLevel = (one: number, other: number): boolean => Math.abs(one - other) <= LEVEL;

/** Where a text of a frame is printed: along a line across the page, or down one, and how far in that stands. */
function lineOf(text: string, { letters, x, y }: PrintedPage, box: Box): { axis: "x" | "y"; at: number } | null {
  for (let at = letters.indexOf(text); at >= 0; at = letters.indexOf(text, at + 1)) {
    if (!holds(box, x[at]!, y[at]!, TOUCH)) continue;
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
  const isTitle = ({ text, size }: EdgeText): boolean => text.length > 1 && !FOLIO.test(text) && titles.some((one) => one.size > size && one.text.startsWith(text));
  const withoutNumbers = (text: string): string => text.replace(/^\p{N}+|\p{N}+$/gu, "");
  const known = heads.map((paragraphs) => ({ text: withoutNumbers(lettersOf(paragraphs.map(textOf).join(""))), size: Math.max(0, ...paragraphs.map(({ size }) => size ?? 0)) }));
  /** What each page has level with a line, which most heads share. */
  const rows = new Map<string, string[]>();
  const levelWith = ({ axis, at }: { axis: "x" | "y"; at: number }): string[] => {
    const key = `${axis}|${at}`;
    if (!rows.has(key)) rows.set(key, print.map((page) => {
      let said = "";
      for (let i = 0; i < page.letters.length; i += 1) if (isLevel(page[axis][i]!, at)) said += page.letters[i];
      return said;
    }));
    return rows.get(key)!;
  };
  return edges.filter(isTitle).flatMap((edge) => {
    const own = print[edge.page + offset];
    const line = own && lineOf(edge.text, own, edge.box);
    if (!line) return [];
    const alike = known.filter(({ size }) => size === edge.size);
    const texts = new Set(alike.map(({ text }) => text).filter(({ length }) => length > 1));
    const hasFolio = alike.some(({ text }) => !text);
    const level = levelWith(line).filter((said, at) => {
      if (print[at] === own) return false;
      const words = withoutNumbers(said);
      return texts.has(words) || (hasFolio && said !== "" && !words);
    });
    return level.length >= LEVEL_PAGES ? [edge.id] : [];
  });
}
