import type { Element } from "@xmldom/xmldom";
import { W, contentElements, isPageBreak, leafText, wAttr, wChild } from "./xml.js";

/** The paragraphs that end a section after which Word starts a new page: the next section's w:type says so, by default. */
export function sectionEnds(body: Element): Set<Element> {
  // A w:sectPrChange holds what the section was before a tracked change.
  const sections = Array.from(body.getElementsByTagNameNS(W, "sectPr")).filter((section) => section.parentNode?.localName !== "sectPrChange");
  return new Set(
    sections.slice(0, -1).flatMap((section, i) => {
      const type = wAttr(wChild(sections[i + 1]!, "type"), "val");
      const p = section.parentNode?.parentNode as Element | null;
      return p?.localName === "p" && type !== "continuous" && type !== "nextColumn" ? [p] : [];
    }),
  );
}

export type BreakPlace = "before" | "after";

/** A paragraph's page breaks and what it shows, in order. */
const marksOf = (p: Element, isShown: (element: Element) => boolean): ("break" | "shown")[] =>
  [...contentElements(p)].flatMap((element) => (isPageBreak(element) ? ["break"] : isShown(element) || leafText(element)?.trim() ? ["shown"] : []));

/** Whether a paragraph has a page break between things it shows. */
export function hasInnerBreak(p: Element, isShown: (element: Element) => boolean): boolean {
  const marks = marksOf(p, isShown);
  return marks.slice(marks.indexOf("shown"), marks.lastIndexOf("shown") + 1).includes("break");
}

/** Whether a paragraph has a manual page break before or after everything it shows; `isShown` knows its pictures. */
export function hasBreak(p: Element, place: BreakPlace, isShown: (element: Element) => boolean): boolean {
  const marks = marksOf(p, isShown);
  return (place === "before" ? marks[0] : marks.at(-1)) === "break";
}

/** How many of a paragraph's pictures stand before its last page break, 0 when it has none between them. */
export function picturesBeforeBreak(p: Element, isPicture: (element: Element) => boolean): number {
  let pictures = 0;
  let before = 0;
  for (const element of contentElements(p)) {
    if (isPicture(element)) pictures += 1;
    else if (isPageBreak(element)) before = pictures;
  }
  return before < pictures ? before : 0;
}
