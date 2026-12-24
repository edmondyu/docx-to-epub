import type { Element } from "@xmldom/xmldom";
import type { DocxPackage } from "../types.js";
import { unwrapFrames } from "./frames.js";
import { stripHidden } from "./hidden.js";
import { unwrapSdt } from "./sdt.js";
import type { StyleResolver } from "./styles.js";
import { W, ancestor, inOutsideContent, wChild } from "./xml.js";

export function docxBody(pkg: Pick<DocxPackage, "document">): Element {
  const body = wChild(pkg.document.documentElement, "body");
  if (!body) throw new Error("Not a Word document: the body is missing");
  return body;
}

/**
 * The body and footnotes root, through unwrapSdt, unwrapFrames and stripHidden in place.
 * All are idempotent, so a package analyze already prepared is unchanged.
 */
export function prepareParts(pkg: DocxPackage, styles: StyleResolver): { body: Element; noteRoot: Element | null } {
  const body = docxBody(pkg);
  const noteRoot = pkg.footnotes?.documentElement ?? null;
  for (const root of [body, noteRoot]) {
    if (!root) continue;
    unwrapSdt(root);
    if (root === body) unwrapFrames(body, styles);
    stripHidden(root, styles);
  }
  return { body, noteRoot };
}

/**
 * The body's paragraphs in document order, tables included,
 * text boxes, tracked removals and unread alternate content left out.
 * Positions here are `ParaInfo.index`,
 * given a body already through unwrapSdt, unwrapFrames and stripHidden.
 */
export const bodyParagraphs = (body: Element): Element[] =>
  Array.from(body.getElementsByTagNameNS(W, "p")).filter((p) => !ancestor(p, "p") && !inOutsideContent(p));
