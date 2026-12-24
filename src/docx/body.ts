import type { Element } from "@xmldom/xmldom";
import type { DocxPackage } from "../types.js";
import { stripContents } from "./contents.js";
import { stripDirectionMarks } from "./direction.js";
import { unwrapFrames } from "./frames.js";
import { stripHidden } from "./hidden.js";
import { unwrapSdt } from "./sdt.js";
import type { StyleResolver } from "./styles.js";
import { W, ancestor, childElements, inOutsideContent, isW, wAttr, wChild } from "./xml.js";

/** The name, less its number, of the bookmark mergeDocx puts in the first paragraph of each file. */
export const FILE_START = "_MergedFile";

export const startsFile = (p: Element): boolean =>
  childElements(p).some((child) => isW(child, "bookmarkStart") && !!wAttr(child, "name")?.startsWith(FILE_START));

export function docxBody(pkg: Pick<DocxPackage, "document">): Element {
  const body = wChild(pkg.document.documentElement, "body");
  if (!body) throw new Error("Not a Word document: the body is missing");
  return body;
}

/**
 * The body and footnotes root, through stripContents, stripDirectionMarks, unwrapSdt, unwrapFrames and stripHidden in place.
 * All are idempotent, so a package analyze already prepared is unchanged.
 */
export function prepareParts(pkg: DocxPackage, styles: StyleResolver): { body: Element; noteRoot: Element | null } {
  const body = docxBody(pkg);
  const noteRoot = pkg.footnotes?.documentElement ?? null;
  prepareBody(body, styles);
  if (noteRoot) {
    unwrapSdt(noteRoot);
    stripDirectionMarks(noteRoot);
    stripHidden(noteRoot, styles);
  }
  return { body, noteRoot };
}

/** The body alone, as prepareParts leaves it. */
export function prepareBody(body: Element, styles: StyleResolver): void {
  stripContents(body, styles, startsFile);
  stripDirectionMarks(body);
  unwrapSdt(body);
  unwrapFrames(body, styles);
  stripHidden(body, styles);
}

/** The body's tables, but for those within others, in text boxes, removed or in unread alternate content. */
export const outerTables = (body: Element): Element[] =>
  Array.from(body.getElementsByTagNameNS(W, "tbl")).filter((table) => !ancestor(table, "tbl") && !ancestor(table, "p") && !inOutsideContent(table));

/**
 * The body's paragraphs in document order, tables included,
 * text boxes, tracked removals and unread alternate content left out.
 * Positions here are `ParaInfo.index`,
 * given a body already through stripContents, unwrapSdt, unwrapFrames and stripHidden.
 */
export const bodyParagraphs = (body: Element): Element[] =>
  Array.from(body.getElementsByTagNameNS(W, "p")).filter((p) => !ancestor(p, "p") && !inOutsideContent(p));
