import type { Element } from "@xmldom/xmldom";
import { W, contentElements, isPageBreak, leafText, wAttr, wChild } from "./xml.js";

/** The paragraphs that end a section after which Word starts a new page: the next section's w:type says so, by default. */
export function sectionEnds(body: Element): Set<Element> {
  const sections = Array.from(body.getElementsByTagNameNS(W, "sectPr"));
  return new Set(
    sections.slice(0, -1).flatMap((section, i) => {
      const type = wAttr(wChild(sections[i + 1]!, "type"), "val");
      const p = section.parentNode?.parentNode as Element | null;
      return p?.localName === "p" && type !== "continuous" && type !== "nextColumn" ? [p] : [];
    }),
  );
}

export type BreakPlace = "before" | "after";

/** Whether a paragraph has a manual page break before or after everything it shows; `isShown` knows its pictures. */
export function hasBreak(p: Element, place: BreakPlace, isShown: (element: Element) => boolean): boolean {
  const marks = [...contentElements(p)].flatMap((element) =>
    isPageBreak(element) ? ["break"] : isShown(element) || leafText(element)?.trim() ? ["shown"] : [],
  );
  return (place === "before" ? marks[0] : marks.at(-1)) === "break";
}
