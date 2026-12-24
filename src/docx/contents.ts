import type { Element } from "@xmldom/xmldom";
import { hasBreak, sectionEnds } from "./breaks.js";
import { styleHeadingKind, type StyleResolver } from "./styles.js";
import { W, ancestor, contentElements, isPageBreak, isW, leafText, paraStyleId, wAttr, wChild } from "./xml.js";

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

/** What a line would take with it if it went: a picture, an object, a formula or a note. */
const CARRIED = ["drawing", "pict", "object", "oMath", "footnoteReference", "endnoteReference"];
export const carriesMore = (p: Element): boolean => [...contentElements(p)].some(({ localName }) => CARRIED.includes(localName ?? ""));

const LEFT_TITLE_MAX_CHARS = 20;
/** Marks the paragraph, so that a second reading of the same document still knows it. */
const LEFT_TITLE = "data-contents-title";

/** Whether a line stood over a table of contents Word made, alone with it on its page, but does not say so. */
export const isLeftTitle = (p: Element): boolean => p.hasAttribute(LEFT_TITLE);

/** Marks such a line; the first line of the book is its title. */
function markLeftTitle(all: Element[], at: number, body: Element, styles: StyleResolver): void {
  const p = all[at]!;
  const text = textOf(p).trim();
  if (Array.from(text).length > LEFT_TITLE_MAX_CHARS || /[，。！？；,;!?]$/.test(text) || styleHeadingKind(styles, paraStyleId(p)) !== null || ancestor(p, "tbl")) return;
  if (carriesMore(p)) return;
  let before = at - 1;
  while (before >= 0 && !textOf(all[before]!).trim()) before -= 1;
  if (before < 0) return;
  const ends = sectionEnds(body);
  const isShown = (element: Element): boolean => ["drawing", "pict", "object"].some((name) => isW(element, name));
  const opensPage =
    styles.pageBreakBefore(p) ||
    hasBreak(p, "before", isShown) ||
    all.slice(before, at).some((one, i) => ends.has(one) || (i ? [...contentElements(one)].some(isPageBreak) || styles.pageBreakBefore(one) : hasBreak(one, "after", isShown)));
  if (opensPage) p.setAttribute(LEFT_TITLE, "1");
}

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
      else if (above && !paragraphs.has(above)) markLeftTitle(all, all.indexOf(above), body, styles);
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

/** Text with its marks and digits in one form each; a fullwidth full stop after a letter ends a sentence as 。 does. */
export const plainMarks = (text: string): string => text.replace(/(?<=\p{L})．/gu, "。").normalize("NFKC");

/** Dots that led to a page number, longer than an ellipsis. */
export const LEADERS = /(?:[…⋯]{3,}|[.．·]{7,})\s*$/u;

/** A note's number, or several. */
export const NOTE_NUMBERS = "[1-9]\\d{0,3}(?:[、,–~-][1-9]\\d{0,3})*";
