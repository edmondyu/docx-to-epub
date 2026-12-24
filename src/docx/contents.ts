import type { Element } from "@xmldom/xmldom";
import type { StyleResolver } from "./styles.js";
import { W, ancestor, contentElements, isPageBreak, isW, leafText, wAttr, wChild } from "./xml.js";

/** The line above a list of contents, spaces and marks aside. */
export const isContentsTitle = (text: string): boolean =>
  /^(?:目[錄录次]|contents|tableofcontents)$/i.test(text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, ""));

interface Field {
  code: string;
  isRead: boolean;
  leaves: Element[];
}

// \c and \a list figures or tables, which the EPUB's own table of contents does not.
const isContentsField = (code: string): boolean => /^\s*TOC\b/i.test(code) && !/\\[ac]\b/i.test(code);

/** The text of the TOC fields under `body`, begun and ended, whatever other fields are in them. */
function fieldLeaves(body: Element): Element[] {
  const found = Array.from(body.getElementsByTagNameNS(W, "fldSimple"))
    .filter((field) => isContentsField(wAttr(field, "instr") ?? ""))
    .flatMap((field) => [...contentElements(field)].filter((element) => leafText(element) !== null));
  const open: Field[] = [];
  for (const element of contentElements(body)) {
    if (isW(element, "fldChar")) {
      const type = wAttr(element, "fldCharType");
      if (type === "begin") open.push({ code: "", isRead: false, leaves: [] });
      else if (type === "separate" && open.length) open.at(-1)!.isRead = true;
      else if (type === "end") {
        const field = open.pop();
        if (field && isContentsField(field.code)) found.push(...field.leaves);
      }
    } else if (isW(element, "instrText")) {
      const field = open.at(-1);
      if (field && !field.isRead) field.code += element.textContent ?? "";
    } else if (open.length && leafText(element) !== null && ancestor(element, "r")) {
      for (const field of open) field.leaves.push(element);
    }
  }
  return found;
}

/** The text of the content controls Word marks as a table of contents, its title included. */
const controlLeaves = (body: Element): Element[] =>
  Array.from(body.getElementsByTagNameNS(W, "docPartGallery"))
    .filter((gallery) => /^table of contents$/i.test(wAttr(gallery, "val") ?? ""))
    .flatMap((gallery) => {
      const control = ancestor(gallery, "sdt");
      const content = control && wChild(control, "sdtContent");
      return content ? [...contentElements(content)].filter((element) => leafText(element) !== null && ancestor(element, "r")) : [];
    });

const textOf = (p: Element): string => [...contentElements(p)].map((element) => (ancestor(element, "r") && leafText(element)) || "").join("");

/** Whether a paragraph without text still does something: a picture, a note, a break, a section or a bookmark of merging. */
const isNeeded = (p: Element, styles: StyleResolver, isFileStart: (p: Element) => boolean): boolean =>
  isFileStart(p) ||
  !!wChild(wChild(p, "pPr"), "sectPr") ||
  styles.pageBreakBefore(p) ||
  [...contentElements(p)].some((element) => isPageBreak(element) || ["drawing", "pict", "object", "footnoteReference"].some((name) => isW(element, name)));

/**
 * Takes out the tables of contents Word made, by the marks Word gives them, and returns their lines.
 * The EPUB has one of its own, without page numbers. Run it before unwrapSdt, which drops the content controls.
 */
export function stripContents(body: Element, styles: StyleResolver, isFileStart: (p: Element) => boolean): string[] {
  const leaves = new Set([...controlLeaves(body), ...fieldLeaves(body)]);
  if (!leaves.size) return [];
  const paragraphs = new Set([...leaves].flatMap((leaf) => ancestor(leaf, "p") ?? []));
  // In document order, whichever way each was found.
  const all = [...contentElements(body)].filter((element) => isW(element, "p"));
  // A book joined from several files may have a table in each.
  let above: Element | undefined;
  for (const p of all) {
    if (paragraphs.has(p)) {
      if (above && !paragraphs.has(above) && isContentsTitle(textOf(above))) {
        paragraphs.add(above);
        for (const element of contentElements(above)) if (leafText(element) !== null && ancestor(element, "r")) leaves.add(element);
      }
      above = p;
    } else if (textOf(p).trim()) above = p;
  }

  const lines = all
    .filter((p) => paragraphs.has(p))
    .map((p) => [...contentElements(p)].map((element) => (leaves.has(element) ? leafText(element) : "")).join("").trim());
  for (const leaf of leaves) leaf.parentNode!.removeChild(leaf);
  for (const p of paragraphs) {
    if (!textOf(p).trim() && !isNeeded(p, styles, isFileStart) && !ancestor(p, "tc")) p.parentNode!.removeChild(p);
  }
  return lines.filter(Boolean);
}
