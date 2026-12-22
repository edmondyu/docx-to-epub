import type { Document, Element } from "@xmldom/xmldom";
import { W, wAttr, wChild } from "../docx/xml.js";

const levelKey = (numId: string | null, ilvl: string | null): string => `${numId}:${ilvl}`;

/** Whether each list level, keyed `numId:ilvl`, is numbered rather than bulleted. */
export function listFormats(numbering: Document | null): Map<string, boolean> {
  const all = (name: string): Element[] =>
    Array.from(numbering?.getElementsByTagNameNS(W, name) ?? []);
  const abstracts = new Map(
    all("abstractNum").map((abstract) => [
      wAttr(abstract, "abstractNumId"),
      Array.from(abstract.getElementsByTagNameNS(W, "lvl"), (lvl) => {
        const format = wAttr(wChild(lvl, "numFmt"), "val") ?? "bullet";
        return [wAttr(lvl, "ilvl"), format !== "bullet" && format !== "none"] as const;
      }),
    ]),
  );
  const formats = new Map<string, boolean>();
  for (const num of all("num")) {
    for (const [ilvl, ordered] of abstracts.get(wAttr(wChild(num, "abstractNumId"), "val")) ?? []) {
      formats.set(levelKey(wAttr(num, "numId"), ilvl), ordered);
    }
  }
  return formats;
}

export function paraListInfo(
  p: Element,
  formats: Map<string, boolean>,
): { ordered: boolean; level: number } | null {
  const numPr = wChild(wChild(p, "pPr"), "numPr");
  const numId = wAttr(wChild(numPr, "numId"), "val");
  // numId 0 is Word's "no list".
  if (!numId || numId === "0") return null;
  const ilvl = wAttr(wChild(numPr, "ilvl"), "val") || "0";
  return { ordered: formats.get(levelKey(numId, ilvl)) ?? false, level: Number(ilvl) };
}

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
