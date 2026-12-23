import type { Document, Element } from "@xmldom/xmldom";
import type { StyleResolver } from "./styles.js";
import { W, paraStyleId, wAttr, wChild } from "./xml.js";

export const levelKey = (numId: string | null, ilvl: string | null): string => `${numId}:${ilvl}`;

/** A list level as numbering.xml defines it. */
export interface ListLevel {
  /** Numbered rather than bulleted. */
  ordered: boolean;
  /** The w:numFmt, such as decimal or lowerRoman. */
  format: string;
  /** The w:lvlText template, such as %1. */
  text: string;
}

/** Every list level, keyed `numId:ilvl`. */
export function listFormats(numbering: Document | null): Map<string, ListLevel> {
  const all = (name: string): Element[] =>
    Array.from(numbering?.getElementsByTagNameNS(W, name) ?? []);
  const abstracts = new Map(
    all("abstractNum").map((abstract) => [
      wAttr(abstract, "abstractNumId"),
      Array.from(abstract.getElementsByTagNameNS(W, "lvl"), (lvl) => {
        const format = wAttr(wChild(lvl, "numFmt"), "val") ?? "bullet";
        const text = wAttr(wChild(lvl, "lvlText"), "val") ?? "";
        return [wAttr(lvl, "ilvl"), { ordered: format !== "bullet" && format !== "none", format, text }] as const;
      }),
    ]),
  );
  const formats = new Map<string, ListLevel>();
  for (const num of all("num")) {
    for (const [ilvl, level] of abstracts.get(wAttr(wChild(num, "abstractNumId"), "val")) ?? []) {
      formats.set(levelKey(wAttr(num, "numId"), ilvl), level);
    }
  }
  return formats;
}

/** The paragraph's list and level, set on it or through its style chain; null when none. */
export function paraNumbering(p: Element, styles: StyleResolver): { numId: string; ilvl: string } | null {
  const own = wChild(wChild(p, "pPr"), "numPr");
  const inherited = styles.paragraphProperty(null, paraStyleId(p), "numPr");
  const read = (name: string): string | null =>
    wAttr(wChild(own, name), "val") ?? wAttr(wChild(inherited, name), "val");
  const numId = read("numId");
  // numId 0 is Word's "no list".
  if (!numId || numId === "0") return null;
  return { numId, ilvl: read("ilvl") || "0" };
}

/**
 * Whether the EPUB's list markers lose the level's label: only bullets and a plain 1. survive,
 * as an <ol> numbers 1. 2. 3. whatever Word showed.
 */
export const labelDropped = ({ format, text }: ListLevel): boolean =>
  format === "none" ? text.trim() !== "" : format !== "bullet" && !(format === "decimal" && /^%\d\.$/.test(text));
