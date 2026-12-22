import type { Document, Element } from "@xmldom/xmldom";
import type { StyleResolver } from "../docx/styles.js";
import { W, wAttr, wChild } from "../docx/xml.js";

const levelKey = (numId: string | null, ilvl: string | null): string => `${numId}:${ilvl}`;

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
  const pPr = wChild(p, "pPr");
  const styleId = wAttr(wChild(pPr, "pStyle"), "val") ?? "";
  const own = wChild(pPr, "numPr");
  const inherited = styles.paragraphProperty(null, styleId, "numPr");
  const read = (name: string): string | null =>
    wAttr(wChild(own, name), "val") ?? wAttr(wChild(inherited, name), "val");
  const numId = read("numId");
  // numId 0 is Word's "no list".
  if (!numId || numId === "0") return null;
  return { numId, ilvl: read("ilvl") || "0" };
}

export interface ListItemInfo {
  ordered: boolean;
  level: number;
  numId: string;
  /** Undefined when numbering.xml does not define the level. */
  def?: ListLevel;
}

export function paraListInfo(p: Element, formats: Map<string, ListLevel>, styles: StyleResolver): ListItemInfo | null {
  const numbering = paraNumbering(p, styles);
  if (!numbering) return null;
  const def = formats.get(levelKey(numbering.numId, numbering.ilvl));
  return { ordered: def?.ordered ?? false, level: Number(numbering.ilvl), numId: numbering.numId, def };
}

/**
 * Whether the EPUB's list markers lose the level's label: only bullets and a plain 1. survive,
 * as an <ol> numbers 1. 2. 3. whatever Word showed.
 */
export const labelDropped = ({ format, text }: ListLevel): boolean =>
  format === "none" ? text.trim() !== "" : format !== "bullet" && !(format === "decimal" && /^%\d\.$/.test(text));

/**
 * Builds nested lists item by item, returning the markup each step adds.
 * An item stays open so that a deeper one nests inside it.
 */
export class ListBuilder {
  private readonly open: ("ol" | "ul")[] = [];

  get isEmpty(): boolean {
    return this.open.length === 0;
  }

  push(level: number, ordered: boolean, liHtml: string): string {
    const parts: string[] = [];
    const tag = ordered ? "ol" : "ul";
    // Going more than one level deeper would put a list directly in a list.
    const depth = Math.min(level, this.open.length);
    while (this.open.length > depth + 1) parts.push(this.pop());
    if (this.open.length === depth + 1) {
      if (this.open[depth] === tag) parts.push("</li>");
      else parts.push(this.pop());
    }
    if (this.open.length === depth) {
      parts.push(`<${tag}>`);
      this.open.push(tag);
    }
    parts.push(`<li>${liHtml}`);
    return parts.join("\n");
  }

  /** Ends every open list. */
  close(): string {
    const parts: string[] = [];
    while (this.open.length) parts.push(this.pop());
    return parts.join("\n");
  }

  private pop(): string {
    return `</li></${this.open.pop()}>`;
  }
}
