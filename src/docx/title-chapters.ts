import { chapterNumber } from "../rules/chapter-numbers.js";
import { opensPart } from "../rules/unnumbered-headings.js";
import { styleHeadingKind, type StyleResolver } from "./styles.js";
import { ancestor, paraStyleId } from "./xml.js";
import type { Element } from "@xmldom/xmldom";

const TITLE_MAX_CHARS = 40;

/**
 * The positions of paragraphs in Word's Title style that open a chapter, as Heading 1 does, and do not name the book:
 * those worded as a preface or a numbered chapter, and any new one after the chapters have begun.
 */
export function titleChapters(elements: Element[], styles: StyleResolver, textOf: (p: Element, index: number) => string): number[] {
  const kinds = elements.map((p) => (ancestor(p, "tbl") ? null : styleHeadingKind(styles, paraStyleId(p))));
  if (!kinds.includes("title")) return [];
  const names = new Set<string>();
  let hasBegun = false;
  return elements.flatMap((p, index) => {
    const kind = kinds[index]!;
    const text = kind === null ? "" : textOf(p, index).trim();
    if (!text) return [];
    if (kind !== "title") {
      // The book's own title may come after a preface.
      hasBegun ||= !opensPart(text);
      return [];
    }
    const isNew = !names.has(text) && Array.from(text).length <= TITLE_MAX_CHARS;
    names.add(text);
    return opensPart(text) || chapterNumber(text) !== null || (hasBegun && isNew) ? [index] : [];
  });
}
