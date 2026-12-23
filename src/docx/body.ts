import type { Element } from "@xmldom/xmldom";
import type { DocxPackage } from "../types.js";
import { stripHidden } from "./hidden.js";
import { unwrapSdt } from "./sdt.js";
import type { StyleResolver } from "./styles.js";
import { W, ancestor, inOutsideContent, wChild } from "./xml.js";

export function docxBody(pkg: DocxPackage): Element {
  const body = wChild(pkg.document.documentElement, "body");
  if (!body) throw new Error("Not a Word document: the body is missing");
  return body;
}

/**
 * The body and footnotes root, through unwrapSdt and stripHidden in place.
 * Both are idempotent, so a package analyze already prepared is unchanged.
 */
export function prepareParts(pkg: DocxPackage, styles: StyleResolver): { body: Element; noteRoot: Element | null } {
  const body = docxBody(pkg);
  const noteRoot = pkg.footnotes?.documentElement ?? null;
  for (const root of [body, noteRoot]) {
    if (!root) continue;
    unwrapSdt(root);
    stripHidden(root, styles);
  }
  return { body, noteRoot };
}

/**
 * The body's paragraphs in document order, tables included,
 * text boxes, tracked removals and unread alternate content left out.
 * Positions here are `ParaInfo.index`,
 * given a body already through unwrapSdt and stripHidden.
 */
export const bodyParagraphs = (body: Element): Element[] =>
  Array.from(body.getElementsByTagNameNS(W, "p")).filter((p) => !ancestor(p, "p") && !inOutsideContent(p));
