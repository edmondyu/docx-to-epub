import type { Element } from "@xmldom/xmldom";
import type { StyleResolver } from "../docx/styles.js";
import { paraStyleId } from "../docx/xml.js";
import type { DocxPackage } from "../types.js";
import { paragraphImages } from "./images.js";
import { parseMarker } from "./markers.js";
import { paragraphText } from "./runs.js";

/** Names of files and of pictures without one. */
const FILE_NAMES = [
  /\.(?:jpe?g|png|gif|webp|heic|tiff?|bmp|svg|emf|wmf)$/i,
  /^(?:IMG|DSC|DCIM|PXL|P|image|picture|photo|screenshot|圖片|圖像|图片|相片|照片|螢幕擷取畫面)[\s_-]*[\d\s_.()-]*$/i,
];

/** What Word, Google Docs and cameras write by themselves rather than the author. */
const AUTOMATIC = [
  /自動產生|自动生成|AI\s*產生|AI\s*生成|^一張含有|^一张含有/i,
  /automatically generated|AI[- ]generated|^A (?:picture|close-?up|screenshot) (?:containing|of)\b/i,
  ...FILE_NAMES,
  /^https?:\/\//i,
];

/** Descriptions Word writes, in full, unlike an author's own words about a picture made by AI. */
const MACHINE_ALT = [
  /自動產生的|自动生成的|AI\s*(?:產生|生成|产生)的(?:內容|内容)可能/i,
  /automatically generated|AI[- ]generated content may be/i,
  ...FILE_NAMES,
];

/** A picture's alt text, "" for one that Word or a camera wrote. */
export const writtenAlt = (text: string): string => (MACHINE_ALT.some((pattern) => pattern.test(text)) ? "" : text);

const isWritten = (text: string): boolean => /[\p{L}\p{N}]/u.test(text) && !AUTOMATIC.some((pattern) => pattern.test(text));

/** Whether a paragraph carries Word's Caption style, which LibreOffice may save as caption1. */
export const hasCaptionStyle = (p: Element, styles: StyleResolver): boolean =>
  /^(?:caption|圖說|標號)\s*\d*$/i.test(styles.nameOf(paraStyleId(p)));

/**
 * The pictures' alt texts that read as captions the author wrote, one per picture, in order.
 * None when the manuscript has captions of its own; one that also stands in the text needs no showing.
 */
export function captionAlts(elements: Element[], inTable: boolean[], pkg: DocxPackage, styles: StyleResolver): string[] {
  const shown = new Set<string>();
  const alts: string[] = [];
  for (const [i, p] of elements.entries()) {
    if (inTable[i]) continue;
    const text = paragraphText(p).trim();
    const { marker } = parseMarker(text);
    if (text && (hasCaptionStyle(p, styles) || (marker?.kind === "prefix" && marker.prefix === "cap"))) return [];
    if (text) shown.add(text);
    alts.push(...paragraphImages(p, pkg).map(({ description }) => description));
  }
  return alts.filter((alt) => isWritten(alt) && !shown.has(alt));
}
